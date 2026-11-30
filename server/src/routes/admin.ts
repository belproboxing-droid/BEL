import { timingSafeEqual } from 'node:crypto'
import type { FastifyPluginAsync, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { env } from '../env.js'
import { pool } from '../db.js'

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

function isAdmin(request: FastifyRequest): boolean {
  const header = request.headers.authorization
  if (!header?.startsWith('Bearer ')) return false
  return safeEqual(header.slice(7), env.adminToken)
}

const ScanBody = z.object({ code: z.string().trim().min(6).max(24) })
const OrdersQuery = z.object({
  limit: z.preprocess(
    (v) => (v === undefined || v === '' ? undefined : v),
    z.coerce.number().int().min(1).max(200).default(50),
  ),
})

export const adminRoutes: FastifyPluginAsync = async (app) => {
  app.addHook('onRequest', async (request, reply) => {
    if (!isAdmin(request)) {
      return reply.code(401).send({ error: 'UNAUTHORIZED' })
    }
  })

  /**
   * Gate scanner. One conditional UPDATE decides everything:
   *  - 1 row  → VALID (marked used atomically, first scan wins)
   *  - 0 rows → already used, void, or fake
   */
  app.post('/admin/scan', { config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (request, reply) => {
    const parsed = ScanBody.safeParse(request.body)
    if (!parsed.success) return reply.code(400).send({ error: 'INVALID_BODY' })

    const code = parsed.data.code.toUpperCase()
    const scannedBy = request.headers['x-staff-id']
    const staff = (Array.isArray(scannedBy) ? scannedBy[0] : scannedBy) ?? 'gate'

    const used = await pool.query<{
      id: string
      holder_name: string
      ticket_name: string
      event_title: string
    }>(
      `update tickets t
          set status = 'used', used_at = now(), scanned_by = $2
        from ticket_types tt, events e
       where t.code = $1
         and t.status = 'valid'
         and tt.id = t.ticket_type_id
         and e.id = tt.event_id
      returning t.id, t.holder_name, tt.name as ticket_name, e.title as event_title`,
      [code, staff],
    )

    if (used.rowCount === 1) {
      const ticket = used.rows[0]!
      return { result: 'VALID', holderName: ticket.holder_name, ticketType: ticket.ticket_name, event: ticket.event_title }
    }

    const existing = await pool.query<{ status: string; used_at: string | null; holder_name: string }>(
      `select status, used_at, holder_name from tickets where code = $1`,
      [code],
    )
    const ticket = existing.rows[0]

    if (!ticket) return { result: 'INVALID', reason: 'NO_SUCH_TICKET' }
    if (ticket.status === 'used') {
      return { result: 'ALREADY_USED', usedAt: ticket.used_at, holderName: ticket.holder_name }
    }
    return { result: 'VOID', holderName: ticket.holder_name }
  })

  /** Live sales board for the dashboard. */
  app.get('/admin/sales', async () => {
    const { rows } = await pool.query(
      `select e.id as event_id, e.title, e.starts_at,
              tt.id as ticket_type_id, tt.name, tt.price_paise,
              tt.capacity, tt.sold, tt.held,
              (tt.capacity - tt.sold - tt.held) as remaining,
              (tt.sold * tt.price_paise) as revenue_paise
         from events e
         join ticket_types tt on tt.event_id = e.id
        order by e.starts_at, tt.price_paise`,
    )
    return rows
  })

  app.get('/admin/orders', async (request, reply) => {
    const parsed = OrdersQuery.safeParse(request.query)
    if (!parsed.success) {
      return reply.code(400).send({ error: 'INVALID_QUERY', issues: parsed.error.issues })
    }
    const { limit } = parsed.data
    const { rows } = await pool.query(
      `select o.id, o.buyer_name, o.buyer_email, o.buyer_phone, o.amount_paise,
              o.status, o.created_at, o.paid_at,
              count(t.id)::int as ticket_count
         from orders o
         left join tickets t on t.order_id = o.id
        group by o.id
        order by o.created_at desc
        limit $1`,
      [limit],
    )
    return rows
  })
}
