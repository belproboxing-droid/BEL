import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import { pool, withTransaction } from '../db.js'
import { env } from '../env.js'
import { razorpay } from '../lib/razorpay.js'

const OrderBody = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().email().max(160),
  phone: z.string().trim().regex(/^[6-9]\d{9}$/, 'Enter a valid 10-digit Indian mobile number'),
  items: z
    .array(
      z.object({
        ticketTypeId: z.string().uuid(),
        qty: z.number().int().min(1).max(10),
      }),
    )
    .min(1)
    .max(6),
})

const OrderIdParam = z.string().uuid()

class SoldOutError extends Error {
  constructor(public readonly ticketTypeId: string) {
    super('SOLD_OUT')
  }
}

export const orderRoutes: FastifyPluginAsync = async (app) => {
  /**
   * Creates the hold AND the Razorpay order in one round trip.
   *
   * The seat maths happen in a short transaction with zero external calls
   * inside it: acquire counter locks in a stable order, then talk to Razorpay.
   */
  app.post(
    '/orders',
    {
      config: {
        // Tight limit: this is the endpoint an abuser would hammer.
        rateLimit: { max: 10, timeWindow: '1 minute' },
      },
    },
    async (request, reply) => {
      const parsed = OrderBody.safeParse(request.body)
      if (!parsed.success) {
        return reply.code(400).send({ error: 'INVALID_BODY', issues: parsed.error.issues })
      }
      const { name, email, phone, items } = parsed.data

      // Merge duplicates, then sort by id so every concurrent transaction
      // takes the same locks in the same order (no deadlocks).
      const merged = new Map<string, number>()
      for (const item of items) {
        merged.set(item.ticketTypeId, (merged.get(item.ticketTypeId) ?? 0) + item.qty)
      }
      const lines = [...merged.entries()]
        .map(([ticketTypeId, qty]) => ({ ticketTypeId, qty }))
        .sort((a, b) => a.ticketTypeId.localeCompare(b.ticketTypeId))

      const exceeded = lines.find((line) => line.qty > 10)
      if (exceeded) {
        return reply.code(400).send({
          error: 'QTY_LIMIT_EXCEEDED',
          ticketTypeId: exceeded.ticketTypeId,
          maxQty: 10,
        })
      }

      let created: { orderId: string; amountPaise: number; expiresAt: string } | null = null

      try {
        created = await withTransaction(async (client) => {
          let amountPaise = 0

          for (const line of lines) {
            // The single statement that makes double-selling impossible.
            const { rows } = await client.query<{ price_paise: number }>(
              `update ticket_types
                  set held = held + $2
                where id = $1
                  and active
                  and exists (
                    select 1 from events e
                     where e.id = ticket_types.event_id
                       and e.status = 'on_sale'
                  )
                  and (sale_start is null or sale_start <= now())
                  and (sale_end   is null or sale_end   >= now())
                  and capacity - sold - held >= $2
                returning price_paise`,
              [line.ticketTypeId, line.qty],
            )
            const hit = rows[0]
            if (!hit) throw new SoldOutError(line.ticketTypeId)
            amountPaise += hit.price_paise * line.qty
          }

          const order = await client.query<{ id: string; hold_expires_at: string }>(
            `insert into orders (buyer_name, buyer_email, buyer_phone, amount_paise, status, hold_expires_at)
             values ($1, $2, $3, $4, 'held', now() + ($5 || ' minutes')::interval)
             returning id, hold_expires_at`,
            [name, email, phone, amountPaise, String(env.holdMinutes)],
          )
          const orderRow = order.rows[0]!

          for (const line of lines) {
            await client.query(
              `insert into order_items (order_id, ticket_type_id, qty, unit_price_paise)
               select $1, id, $3, price_paise from ticket_types where id = $2`,
              [orderRow.id, line.ticketTypeId, line.qty],
            )
          }

          return { orderId: orderRow.id, amountPaise, expiresAt: orderRow.hold_expires_at }
        })
      } catch (error) {
        if (error instanceof SoldOutError) {
          return reply.code(409).send({ error: 'SOLD_OUT', ticketTypeId: error.ticketTypeId })
        }
        throw error
      }

      if (!created) throw new Error('hold creation produced no order')

      // Razorpay is called OUTSIDE the transaction. Never hold a DB lock on a network call.
      let rzpOrder: { id: string }
      try {
        rzpOrder = await razorpay.orders.create({
          amount: created.amountPaise,
          currency: 'INR',
          receipt: created.orderId,
          notes: { orderId: created.orderId, email },
        })

        await pool.query(`update orders set razorpay_order_id = $2 where id = $1`, [
          created.orderId,
          rzpOrder.id,
        ])
      } catch (error) {
        request.log.error(
          { err: error, orderId: created.orderId },
          'razorpay order creation failed; releasing held capacity',
        )
        try {
          await withTransaction(async (client) => {
            const flipped = await client.query<{ id: string }>(
              `update orders
                  set status = 'failed'
                where id = $1
                  and status = 'held'
                returning id`,
              [created.orderId],
            )
            if (flipped.rowCount === 0) return

            for (const line of lines) {
              await client.query(
                `update ticket_types
                    set held = greatest(held - $2, 0)
                  where id = $1`,
                [line.ticketTypeId, line.qty],
              )
            }
          })
        } catch (releaseError) {
          request.log.error(
            { err: releaseError, orderId: created.orderId },
            'compensating hold release failed; expiry job will reclaim',
          )
        }
        return reply.code(502).send({ error: 'PAYMENT_GATEWAY_ERROR' })
      }

      return reply.code(201).send({
        orderId: created.orderId,
        razorpayOrderId: rzpOrder.id,
        razorpayKeyId: env.razorpayKeyId,
        amountPaise: created.amountPaise,
        currency: 'INR',
        holdExpiresAt: created.expiresAt,
        prefill: { name, email, contact: phone },
      })
    },
  )

  /** Polled by the checkout page while the webhook confirms payment. */
  app.get<{ Params: { id: string } }>('/orders/:id', async (request, reply) => {
    const parsedId = OrderIdParam.safeParse(request.params.id)
    if (!parsedId.success) {
      return reply.code(400).send({ error: 'INVALID_ORDER_ID' })
    }

    const order = await pool.query<{
      id: string
      status: string
      amount_paise: number
      hold_expires_at: string
      buyer_name: string
      buyer_email: string
    }>(`select id, status, amount_paise, hold_expires_at, buyer_name, buyer_email from orders where id = $1`, [
      parsedId.data,
    ])
    const row = order.rows[0]
    if (!row) return reply.code(404).send({ error: 'ORDER_NOT_FOUND' })

    const tickets = await pool.query<{ code: string; ticket_type_id: string; status: string }>(
      `select code, ticket_type_id, status from tickets where order_id = $1 order by created_at`,
      [row.id],
    )

    reply.header('cache-control', 'no-store')
    return {
      id: row.id,
      status: row.status,
      amountPaise: row.amount_paise,
      holdExpiresAt: row.hold_expires_at,
      buyer: { name: row.buyer_name, email: row.buyer_email },
      tickets: tickets.rows.map((ticket) => ({
        code: ticket.code,
        ticketTypeId: ticket.ticket_type_id,
        status: ticket.status,
        ticketUrl: `${env.publicAppUrl}/t/${ticket.code}`,
      })),
    }
  })
}
