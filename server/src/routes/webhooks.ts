import type { FastifyPluginAsync, FastifyRequest } from 'fastify'
import { pool, withTransaction } from '../db.js'
import { generateTicketCodes } from '../lib/codes.js'
import {
  isValidWebhookSignature,
  refundInFull,
  type RazorpayWebhookPayload,
} from '../lib/razorpay.js'

class SoldOutDuringConfirm extends Error {}

type ConfirmOutcome = 'confirmed' | 'already_confirmed' | 'unknown_order'

/**
 * Turn a paid Razorpay order into tickets, atomically and idempotently.
 *
 * Two paths matter:
 *  - Order still `held`   → normal case; move units from held to sold.
 *  - Order already `expired` → the cron released the seats while the customer
 *    was still paying. Never oversell: sell from genuinely free stock, and if
 *    there is none, throw SoldOutDuringConfirm so the caller refunds.
 */
async function confirmOrder(razorpayOrderId: string, paymentId: string): Promise<ConfirmOutcome> {
  return withTransaction(async (client) => {
    const orderResult = await client.query<{
      id: string
      status: string
      buyer_name: string
    }>(
      `select id, status, buyer_name from orders
        where razorpay_order_id = $1
        for update`,
      [razorpayOrderId],
    )
    const order = orderResult.rows[0]
    if (!order) return 'unknown_order'
    if (order.status === 'paid') return 'already_confirmed'
    if (order.status === 'refunded' || order.status === 'failed') return 'unknown_order'

    const wasHeld = order.status === 'held'

    const items = await client.query<{ ticket_type_id: string; qty: number }>(
      `select ticket_type_id, qty from order_items where order_id = $1 order by ticket_type_id`,
      [order.id],
    )

    for (const item of items.rows) {
      const sql = wasHeld
        ? `update ticket_types
              set sold = sold + $2, held = greatest(held - $2, 0)
            where id = $1 and sold + $2 <= capacity
            returning id`
        : `update ticket_types
              set sold = sold + $2
            where id = $1 and capacity - sold - held >= $2
            returning id`

      const updated = await client.query(sql, [item.ticket_type_id, item.qty])
      if (updated.rowCount === 0) throw new SoldOutDuringConfirm()
    }

    // One ticket row per human, each with its own single-use code.
    for (const item of items.rows) {
      const codes = generateTicketCodes(item.qty)
      await client.query(
        `insert into tickets (order_id, ticket_type_id, code, holder_name)
         select $1, $2, c, $4 from unnest($3::text[]) as c`,
        [order.id, item.ticket_type_id, codes, order.buyer_name],
      )
    }

    await client.query(
      `update orders set status = 'paid', razorpay_payment_id = $2, paid_at = now() where id = $1`,
      [order.id, paymentId],
    )

    return 'confirmed'
  })
}

/** Best-effort compensation when a payment landed but the seats were gone. */
async function refundBecauseSoldOut(
  razorpayOrderId: string,
  paymentId: string,
  amountPaise: number,
): Promise<void> {
  await refundInFull(paymentId, amountPaise, 'Seats sold out before payment confirmed')
  await pool.query(
    `update orders set status = 'refunded', razorpay_payment_id = $2
      where razorpay_order_id = $1 and status <> 'paid'`,
    [razorpayOrderId, paymentId],
  )
}

export const webhookRoutes: FastifyPluginAsync = async (app) => {
  // Razorpay signs the raw bytes, so this scope must not JSON-parse the body.
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_request, body, done) => {
    done(null, body)
  })

  app.post(
    '/webhooks/razorpay',
    { config: { rateLimit: false } },
    async (request: FastifyRequest, reply) => {
      const rawBody = typeof request.body === 'string' ? request.body : JSON.stringify(request.body)
      const header = request.headers['x-razorpay-signature']
      const signature = Array.isArray(header) ? header[0] : header

      if (!isValidWebhookSignature(rawBody, signature)) {
        request.log.warn('razorpay webhook: bad signature')
        return reply.code(401).send({ error: 'INVALID_SIGNATURE' })
      }

      let payload: RazorpayWebhookPayload
      try {
        payload = JSON.parse(rawBody) as RazorpayWebhookPayload
      } catch {
        return reply.code(400).send({ error: 'INVALID_JSON' })
      }

      // Idempotency gate. Insert-first, so a concurrent duplicate loses the race.
      const seen = await pool.query(
        `insert into payment_events (id, type) values ($1, $2)
         on conflict (id) do nothing
         returning id`,
        [payload.id, payload.event],
      )
      if (seen.rowCount === 0) {
        return reply.code(200).send({ ok: true, duplicate: true })
      }

      // Everything below can fail; if it does we forget the event id so that
      // Razorpay's retry gets a genuine second attempt instead of a false "duplicate".
      const release = async () => {
        await pool.query(`delete from payment_events where id = $1`, [payload.id])
      }

      if (payload.event !== 'payment.captured' && payload.event !== 'order.paid') {
        return reply.code(200).send({ ok: true, ignored: payload.event })
      }

      const payment = payload.payload?.payment?.entity
      if (!payment?.order_id) {
        return reply.code(200).send({ ok: true, ignored: 'no_payment_entity' })
      }

      try {
        const outcome = await confirmOrder(payment.order_id, payment.id)
        request.log.info({ razorpayOrderId: payment.order_id, outcome }, 'payment handled')
        return reply.code(200).send({ ok: true, outcome })
      } catch (error) {
        if (error instanceof SoldOutDuringConfirm) {
          await refundBecauseSoldOut(payment.order_id, payment.id, payment.amount)
          request.log.warn({ razorpayOrderId: payment.order_id }, 'paid after expiry → auto-refunded')
          return reply.code(200).send({ ok: true, outcome: 'refunded_sold_out' })
        }
        await release()
        request.log.error(error, 'confirming payment failed')
        // 5xx makes Razorpay retry — exactly what we want.
        return reply.code(500).send({ error: 'CONFIRM_FAILED' })
      }
    },
  )
}
