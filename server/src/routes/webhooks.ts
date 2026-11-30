import type { FastifyPluginAsync, FastifyRequest } from 'fastify'
import { pool, withTransaction, type TxClient } from '../db.js'
import { generateTicketCodes } from '../lib/codes.js'
import { sendTicketEmail } from '../lib/email.js'
import {
  isValidWebhookSignature,
  refundInFull,
  type RazorpayWebhookPayload,
} from '../lib/razorpay.js'

interface PaymentInfo {
  orderId: string
  paymentId: string
  amountPaise: number
  currency: string
  status: string
}

type ConfirmResult =
  | { outcome: 'confirmed'; orderId: string }
  | { outcome: 'already_confirmed' }
  | { outcome: 'already_refunding' }
  | { outcome: 'unknown_order' }
  | { outcome: 'payment_mismatch'; orderId: string; expectedAmountPaise: number }
  | { outcome: 'refund_needed'; orderId: string; amountPaise: number }

export interface WebhookRouteDeps {
  db?: Pick<typeof pool, 'query'>
  runInTransaction?: <T>(fn: (client: TxClient) => Promise<T>) => Promise<T>
  refundInFull?: typeof refundInFull
  isValidWebhookSignature?: typeof isValidWebhookSignature
  sendTicketEmail?: (orderId: string) => Promise<unknown>
}

/**
 * Turn a paid Razorpay order into tickets, atomically and idempotently.
 *
 * Two paths matter:
 *  - Order still `held`   → normal case; move units from held to sold.
 *  - Order already `expired` → the cron released the seats while the customer
 *    was still paying. Never oversell: sell from genuinely free stock, and if
 *    there is none, atomically mark the order `refund_pending` while holding
 *    the FOR UPDATE lock so the caller refunds outside the transaction.
 */
async function confirmOrder(
  payment: PaymentInfo,
  runInTransaction: <T>(fn: (client: TxClient) => Promise<T>) => Promise<T>,
): Promise<ConfirmResult> {
  return runInTransaction(async (client) => {
    const orderResult = await client.query<{
      id: string
      status: string
      buyer_name: string
      amount_paise: number
    }>(
      `select id, status, buyer_name, amount_paise from orders
        where razorpay_order_id = $1
        for update`,
      [payment.orderId],
    )
    const order = orderResult.rows[0]
    if (!order) return { outcome: 'unknown_order' }

    if (
      payment.status !== 'captured' ||
      payment.currency !== 'INR' ||
      payment.amountPaise !== order.amount_paise
    ) {
      return {
        outcome: 'payment_mismatch',
        orderId: order.id,
        expectedAmountPaise: order.amount_paise,
      }
    }

    if (order.status === 'paid') return { outcome: 'already_confirmed' }
    if (order.status === 'refund_pending' || order.status === 'refunded') {
      return { outcome: 'already_refunding' }
    }
    if (order.status === 'failed') return { outcome: 'unknown_order' }

    const wasHeld = order.status === 'held'

    const items = await client.query<{ ticket_type_id: string; qty: number }>(
      `select ticket_type_id, qty from order_items where order_id = $1 order by ticket_type_id`,
      [order.id],
    )

    await client.query('SAVEPOINT confirm_capacity')
    let soldOut = false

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
      if (updated.rowCount === 0) {
        soldOut = true
        break
      }
    }

    if (soldOut) {
      await client.query('ROLLBACK TO SAVEPOINT confirm_capacity')
      await client.query('RELEASE SAVEPOINT confirm_capacity')

      if (wasHeld) {
        for (const item of items.rows) {
          await client.query(
            `update ticket_types
                set held = greatest(held - $2, 0)
              where id = $1`,
            [item.ticket_type_id, item.qty],
          )
        }
      }

      // Persist refund intent BEFORE calling Razorpay so concurrent events or
      // retries can never double-refund or issue tickets alongside a refund.
      await client.query(
        `update orders
            set status = 'refund_pending', razorpay_payment_id = $2
          where id = $1`,
        [order.id, payment.paymentId],
      )

      return { outcome: 'refund_needed', orderId: order.id, amountPaise: order.amount_paise }
    }

    await client.query('RELEASE SAVEPOINT confirm_capacity')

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
      [order.id, payment.paymentId],
    )

    return { outcome: 'confirmed', orderId: order.id }
  })
}

export const webhookRoutes: FastifyPluginAsync<WebhookRouteDeps> = async (app, opts) => {
  const db = opts.db ?? pool
  const runInTransaction = opts.runInTransaction ?? withTransaction
  const refund = opts.refundInFull ?? refundInFull
  const verifySignature = opts.isValidWebhookSignature ?? isValidWebhookSignature
  const sendEmail =
    opts.sendTicketEmail ?? ((orderId: string) => sendTicketEmail(orderId, 'ticket', { db }))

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

      if (!verifySignature(rawBody, signature)) {
        request.log.warn('razorpay webhook: bad signature')
        return reply.code(401).send({ error: 'INVALID_SIGNATURE' })
      }

      const eventIdHeader = request.headers['x-razorpay-event-id']
      const eventId = (Array.isArray(eventIdHeader) ? eventIdHeader[0] : eventIdHeader)?.trim()
      if (!eventId) {
        request.log.warn('razorpay webhook: missing x-razorpay-event-id header')
        return reply.code(400).send({ error: 'MISSING_EVENT_ID' })
      }

      let payload: RazorpayWebhookPayload
      try {
        payload = JSON.parse(rawBody) as RazorpayWebhookPayload
      } catch {
        return reply.code(400).send({ error: 'INVALID_JSON' })
      }

      if (typeof payload?.event !== 'string' || !payload.event.trim()) {
        return reply.code(400).send({ error: 'INVALID_EVENT' })
      }

      // Idempotency gate. Insert-first, so a concurrent duplicate loses the race.
      const seen = await db.query(
        `insert into payment_events (id, type) values ($1, $2)
         on conflict (id) do nothing
         returning id`,
        [eventId, payload.event],
      )
      if (seen.rowCount === 0) {
        return reply.code(200).send({ ok: true, duplicate: true })
      }

      // Any failure BEFORE calling Razorpay to refund releases the event id so
      // Razorpay's retry gets a genuine second attempt instead of a false "duplicate".
      const release = async () => {
        try {
          await db.query(`delete from payment_events where id = $1`, [eventId])
        } catch (releaseError) {
          request.log.error({ err: releaseError, eventId }, 'failed to release payment_events row')
        }
      }

      if (payload.event !== 'payment.captured' && payload.event !== 'order.paid') {
        return reply.code(200).send({ ok: true, ignored: payload.event })
      }

      const payment = payload.payload?.payment?.entity
      if (!payment?.order_id || !payment.id) {
        return reply.code(200).send({ ok: true, ignored: 'no_payment_entity' })
      }

      let result: ConfirmResult
      try {
        result = await confirmOrder(
          {
            orderId: payment.order_id,
            paymentId: payment.id,
            amountPaise: payment.amount,
            currency: payment.currency,
            status: payment.status,
          },
          runInTransaction,
        )
      } catch (error) {
        await release()
        request.log.error({ err: error, eventId, razorpayOrderId: payment.order_id }, 'confirming payment failed')
        // 5xx makes Razorpay retry — exactly what we want.
        return reply.code(500).send({ error: 'CONFIRM_FAILED' })
      }

      if (result.outcome === 'payment_mismatch') {
        request.log.error(
          {
            orderId: result.orderId,
            razorpayOrderId: payment.order_id,
            paymentId: payment.id,
            paymentStatus: payment.status,
            paymentCurrency: payment.currency,
            paymentAmountPaise: payment.amount,
            expectedAmountPaise: result.expectedAmountPaise,
          },
          'ALERT: razorpay payment verification mismatch; tickets not issued',
        )
        return reply.code(200).send({ ok: true, outcome: 'payment_mismatch' })
      }

      if (result.outcome === 'refund_needed') {
        // Refund intent (orders.status = 'refund_pending') is durably persisted.
        // Call Razorpay outside the DB transaction; do not release payment_events
        // once we reach the refund call so retries can never double-refund.
        try {
          await refund(payment.id, result.amountPaise, 'Seats sold out before payment confirmed')
        } catch (refundError) {
          request.log.error(
            {
              err: refundError,
              orderId: result.orderId,
              razorpayOrderId: payment.order_id,
              paymentId: payment.id,
              amountPaise: result.amountPaise,
            },
            'ALERT: razorpay auto-refund failed; order remains in refund_pending',
          )
          return reply.code(500).send({ error: 'REFUND_FAILED' })
        }

        try {
          await db.query(
            `update orders set status = 'refunded'
              where id = $1 and status = 'refund_pending'`,
            [result.orderId],
          )
        } catch (markError) {
          request.log.error(
            {
              err: markError,
              orderId: result.orderId,
              razorpayOrderId: payment.order_id,
              paymentId: payment.id,
            },
            'ALERT: razorpay refund succeeded but updating order to refunded failed',
          )
        }

        request.log.warn(
          { orderId: result.orderId, razorpayOrderId: payment.order_id, paymentId: payment.id },
          'paid after expiry → auto-refunded',
        )
        return reply.code(200).send({ ok: true, outcome: 'refunded_sold_out' })
      }

      if (result.outcome === 'confirmed') {
        // Send pass email OUTSIDE the DB transaction. A failed email must never
        // fail the webhook or revoke issued tickets; staff can resend from admin.
        try {
          const emailRes = await sendEmail(result.orderId)
          if (
            emailRes &&
            typeof emailRes === 'object' &&
            'status' in emailRes &&
            (emailRes as { status?: string }).status === 'failed'
          ) {
            request.log.warn(
              { orderId: result.orderId, emailError: (emailRes as { error?: string }).error },
              'ticket email delivery failed; staff can resend from dashboard',
            )
          }
        } catch (emailError) {
          request.log.error(
            { err: emailError, orderId: result.orderId },
            'ticket email dispatch threw; webhook still succeeds',
          )
        }
      }

      request.log.info(
        { razorpayOrderId: payment.order_id, outcome: result.outcome },
        'payment handled',
      )
      return reply.code(200).send({ ok: true, outcome: result.outcome })
    },
  )
}
