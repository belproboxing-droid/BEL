import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import { pool, withTransaction } from '../db.js'
import { env } from '../env.js'
import type { DbQuery } from '../lib/auth.js'
import { isValidCheckoutSignature, razorpay } from '../lib/razorpay.js'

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

const MAX_OPEN_HOLDS = 2

class SoldOutError extends Error {
  constructor(public readonly ticketTypeId: string) {
    super('SOLD_OUT')
  }
}

export interface OrderRouteDeps {
  db?: DbQuery
  runInTransaction?: typeof withTransaction
  createRazorpayOrder?: (input: {
    amount: number
    currency: string
    receipt: string
    notes: Record<string, string>
  }) => Promise<{ id: string }>
  isValidCheckoutSignature?: (
    razorpayOrderId: string,
    razorpayPaymentId: string,
    signature: string | undefined,
  ) => boolean
  publicAppUrl?: string
}

function generateOrderAccessToken(): string {
  return randomBytes(32).toString('hex')
}

function hashOrderAccessToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

function verifyOrderAccessToken(rawToken: string, storedHash: string | null): boolean {
  if (!rawToken || !storedHash) return false
  if (storedHash.length !== 64 || !/^[0-9a-f]{64}$/i.test(storedHash)) return false
  const actual = createHash('sha256').update(rawToken).digest()
  const expected = Buffer.from(storedHash, 'hex')
  if (actual.length !== expected.length) return false
  return timingSafeEqual(actual, expected)
}

function readBodyString(body: Record<string, unknown>, key: string): string {
  const val = body[key]
  return typeof val === 'string' ? val.trim() : ''
}

function hasCheckoutErrorPayload(body: Record<string, unknown>): boolean {
  if (
    readBodyString(body, 'error[code]') ||
    readBodyString(body, 'error[description]') ||
    readBodyString(body, 'error[reason]')
  ) {
    return true
  }
  return Boolean(body.error && typeof body.error === 'object')
}

function extractFailedRazorpayOrderId(body: Record<string, unknown>): string {
  const direct = readBodyString(body, 'razorpay_order_id')
  if (direct) return direct

  const nestedKey = readBodyString(body, 'error[metadata][order_id]')
  if (nestedKey) return nestedKey

  const metadataRaw = readBodyString(body, 'error[metadata]')
  if (metadataRaw) {
    try {
      const parsed = JSON.parse(metadataRaw) as { order_id?: unknown } | null
      if (parsed && typeof parsed.order_id === 'string' && parsed.order_id.trim()) {
        return parsed.order_id.trim()
      }
    } catch {
      // ignore malformed metadata JSON
    }
  }

  if (body.error && typeof body.error === 'object') {
    const metadata = (body.error as { metadata?: unknown }).metadata
    if (metadata && typeof metadata === 'object') {
      const orderId = (metadata as { order_id?: unknown }).order_id
      if (typeof orderId === 'string' && orderId.trim()) return orderId.trim()
    }
  }

  return ''
}

function buildCheckoutReturnRedirectUrl(
  publicAppUrl: string,
  orderId: string | null,
  status: 'success' | 'failed',
): string {
  const params = new URLSearchParams()
  if (orderId) params.set('order', orderId)
  params.set('status', status)
  return `${publicAppUrl}/#/checkout/return?${params.toString()}`
}

export const orderRoutes: FastifyPluginAsync<OrderRouteDeps> = async (app, opts) => {
  const db = opts.db ?? pool
  const runInTransaction = opts.runInTransaction ?? withTransaction
  const createRazorpayOrder =
    opts.createRazorpayOrder ??
    ((input: { amount: number; currency: string; receipt: string; notes: Record<string, string> }) =>
      razorpay.orders.create(input))
  const verifyCheckoutSignature = opts.isValidCheckoutSignature ?? isValidCheckoutSignature
  const publicAppUrl = (opts.publicAppUrl ?? env.publicAppUrl).replace(/\/+$/, '')

  app.get('/sales-status', async (_request, reply) => {
    reply.header('cache-control', 'no-store')
    return { open: env.salesOpen }
  })

  // Razorpay Checkout posts application/x-www-form-urlencoded to callback_url.
  app.addContentTypeParser(
    'application/x-www-form-urlencoded',
    { parseAs: 'string' },
    (_request, body, done) => {
      const params = new URLSearchParams(typeof body === 'string' ? body : String(body))
      const parsed: Record<string, string> = {}
      for (const [k, v] of params.entries()) {
        parsed[k] = v
      }
      done(null, parsed)
    },
  )

  /**
   * Creates the hold AND the Razorpay order in one round trip.
   *
   * The seat maths happen in a short transaction with zero external calls
   * inside it: acquire counter locks in a stable order, then talk to Razorpay.
   */
  app.post(
    '/orders',
    {
      // Gate only new bookings, before parsing the buyer or contacting Postgres/Razorpay.
      onRequest: async (_request, reply) => {
        if (!env.salesOpen) {
          return reply.header('cache-control', 'no-store').code(403).send({ error: 'SALES_CLOSED' })
        }
      },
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

      // Anti-hoarding: cap concurrent unpaid holds per phone and per email.
      const openHolds = await db.query<{ cnt: number }>(
        `select count(*)::int as cnt
           from orders
          where status = 'held'
            and hold_expires_at > now()
            and (buyer_phone = $1 or lower(buyer_email) = lower($2))`,
        [phone, email],
      )
      if ((openHolds.rows[0]?.cnt ?? 0) >= MAX_OPEN_HOLDS) {
        return reply.code(429).send({
          error: 'TOO_MANY_OPEN_HOLDS',
          message: 'You already have unpaid bookings in progress. Complete or wait for them to expire.',
        })
      }

      const orderAccessToken = generateOrderAccessToken()
      const accessTokenHash = hashOrderAccessToken(orderAccessToken)

      let created: { orderId: string; amountPaise: number; expiresAt: string } | null = null

      try {
        created = await runInTransaction(async (client) => {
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
            `insert into orders (buyer_name, buyer_email, buyer_phone, amount_paise, status, hold_expires_at, access_token_hash)
             values ($1, $2, $3, $4, 'held', now() + ($5 || ' minutes')::interval, $6)
             returning id, hold_expires_at`,
            [name, email, phone, amountPaise, String(env.holdMinutes), accessTokenHash],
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
        rzpOrder = await createRazorpayOrder({
          amount: created.amountPaise,
          currency: 'INR',
          receipt: created.orderId,
          notes: { orderId: created.orderId, email },
        })

        await db.query(`update orders set razorpay_order_id = $2 where id = $1`, [
          created.orderId,
          rzpOrder.id,
        ])
      } catch (error) {
        request.log.error(
          { err: error, orderId: created.orderId },
          'razorpay order creation failed; releasing held capacity',
        )
        try {
          await runInTransaction(async (client) => {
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

      reply.header('cache-control', 'no-store')
      return reply.code(201).send({
        orderId: created.orderId,
        orderAccessToken,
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

    const rawTokenHeader = request.headers['x-order-access-token']
    const accessToken = typeof rawTokenHeader === 'string' ? rawTokenHeader.trim() : ''
    if (!accessToken) {
      return reply.code(404).send({ error: 'ORDER_NOT_FOUND' })
    }

    const order = await db.query<{
      id: string
      status: string
      amount_paise: number
      hold_expires_at: string
      buyer_name: string
      buyer_email: string
      access_token_hash: string | null
    }>(
      `select id, status, amount_paise, hold_expires_at, buyer_name, buyer_email, access_token_hash
         from orders
        where id = $1`,
      [parsedId.data],
    )
    const row = order.rows[0]
    if (!row || !verifyOrderAccessToken(accessToken, row.access_token_hash)) {
      return reply.code(404).send({ error: 'ORDER_NOT_FOUND' })
    }

    const tickets = await db.query<{ code: string; ticket_type_id: string; status: string }>(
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
        ticketUrl: `${publicAppUrl}/t/${ticket.code}`,
      })),
    }
  })

  /**
   * Razorpay Checkout callback_url target for redirect/UPI/3DS flows.
   * Verifies the checkout HMAC signature (key secret), looks up our internal
   * order UUID, and 302-redirects back to the SPA without marking the order paid
   * (the Razorpay webhook remains the only source of truth).
   */
  app.post(
    '/checkout/return',
    {
      config: {
        rateLimit: { max: 60, timeWindow: '1 minute' },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', 'no-store')
      const body = (
        request.body && typeof request.body === 'object' ? request.body : {}
      ) as Record<string, unknown>

      const razorpayOrderId = readBodyString(body, 'razorpay_order_id')
      const razorpayPaymentId = readBodyString(body, 'razorpay_payment_id')
      const razorpaySignature = readBodyString(body, 'razorpay_signature')

      if (hasCheckoutErrorPayload(body) && !razorpaySignature) {
        const failedRzpOrderId = extractFailedRazorpayOrderId(body)
        let orderId: string | null = null
        if (failedRzpOrderId) {
          const hit = await db.query<{ id: string }>(
            `select id from orders where razorpay_order_id = $1`,
            [failedRzpOrderId],
          )
          orderId = hit.rows[0]?.id ?? null
        }
        return reply.redirect(buildCheckoutReturnRedirectUrl(publicAppUrl, orderId, 'failed'), 302)
      }

      if (!verifyCheckoutSignature(razorpayOrderId, razorpayPaymentId, razorpaySignature)) {
        return reply.code(401).send({ error: 'INVALID_SIGNATURE' })
      }

      const orderLookup = await db.query<{ id: string }>(
        `select id from orders where razorpay_order_id = $1`,
        [razorpayOrderId],
      )
      const orderId = orderLookup.rows[0]?.id ?? null
      return reply.redirect(buildCheckoutReturnRedirectUrl(publicAppUrl, orderId, 'success'), 302)
    },
  )
}
