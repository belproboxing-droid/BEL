import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import { isUniqueViolation, pool, withTransaction, type TxClient } from '../db.js'
import { env } from '../env.js'
import { createRequireRole, hashPassword, writeAuditLog, type DbQuery, type StaffRole } from '../lib/auth.js'
import { sendTicketEmail, type EmailDeliveryResult } from '../lib/email.js'
import { refundInFull } from '../lib/razorpay.js'

const UuidParam = z.string().uuid()
const ScanBody = z.object({ code: z.string().trim().min(6).max(24) })

const EventStatusEnum = z.enum(['draft', 'on_sale', 'sold_out', 'closed'])
const OrderStatusEnum = z.enum(['held', 'paid', 'expired', 'failed', 'refund_pending', 'refunded'])

const IsoDateString = z
  .string()
  .trim()
  .refine((v) => !Number.isNaN(Date.parse(v)), 'Must be a valid ISO date/time')
  .transform((v) => new Date(v).toISOString())

const NullableIsoDate = z.union([IsoDateString, z.null()]).optional()

const CreateEventBody = z.object({
  slug: z
    .string()
    .trim()
    .min(2)
    .max(80)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Slug must contain only lowercase letters, numbers, and hyphens'),
  title: z.string().trim().min(2).max(160),
  venue: z.string().trim().min(2).max(200),
  city: z.string().trim().min(2).max(80),
  startsAt: IsoDateString,
  status: EventStatusEnum.default('draft'),
  season: z.number().int().min(1).max(100).default(1),
  heroImage: z.string().trim().max(500).nullable().optional(),
})

const UpdateEventBody = CreateEventBody.partial().refine(
  (data) => Object.keys(data).length > 0,
  'Provide at least one field to update',
)

const CreateTicketTypeBody = z
  .object({
    eventId: z.string().uuid(),
    name: z.string().trim().min(1).max(120),
    pricePaise: z.number().int().min(0).max(100_000_000),
    originalPricePaise: z.number().int().min(0).max(100_000_000).nullable().optional(),
    capacity: z.number().int().min(1).max(1_000_000),
    active: z.boolean().default(true),
    saleStart: NullableIsoDate,
    saleEnd: NullableIsoDate,
  })
  .refine(
    (d) => d.originalPricePaise == null || d.originalPricePaise >= d.pricePaise,
    { message: 'originalPricePaise must be greater than or equal to pricePaise', path: ['originalPricePaise'] },
  )
  .refine(
    (d) => !d.saleStart || !d.saleEnd || Date.parse(d.saleEnd) > Date.parse(d.saleStart),
    { message: 'saleEnd must be after saleStart', path: ['saleEnd'] },
  )

const UpdateTicketTypeBody = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    pricePaise: z.number().int().min(0).max(100_000_000).optional(),
    originalPricePaise: z.number().int().min(0).max(100_000_000).nullable().optional(),
    capacity: z.number().int().min(1).max(1_000_000).optional(),
    active: z.boolean().optional(),
    saleStart: NullableIsoDate,
    saleEnd: NullableIsoDate,
  })
  .refine((data) => Object.keys(data).length > 0, 'Provide at least one field to update')

const TicketTypesQuery = z.object({
  eventId: z.preprocess(
    (v) => (v === undefined || v === '' ? undefined : v),
    z.string().uuid().optional(),
  ),
})

const OrdersQuery = z.object({
  limit: z.preprocess(
    (v) => (v === undefined || v === '' ? undefined : v),
    z.coerce.number().int().min(1).max(200).default(50),
  ),
  phone: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined),
    z.string().max(20).optional(),
  ),
  email: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined),
    z.string().max(160).optional(),
  ),
  status: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined),
    OrderStatusEnum.optional(),
  ),
  orderId: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined),
    z.string().max(64).optional(),
  ),
})

const AuditQuery = z.object({
  limit: z.preprocess(
    (v) => (v === undefined || v === '' ? undefined : v),
    z.coerce.number().int().min(1).max(200).default(50),
  ),
})

const RefundBody = z.object({
  reason: z.string().trim().min(3, 'Refund reason must be at least 3 characters').max(300),
})

function pgCode(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null ? (error as { code?: string }).code : undefined
}

class RefundRuleError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
  ) {
    super(message)
  }
}

const StaffRoleEnum = z.enum(['admin', 'scanner'])

const StaffUsernameSchema = z
  .string()
  .trim()
  .min(3, 'Username must be at least 3 characters')
  .max(40, 'Username must be at most 40 characters')
  .regex(/^[a-zA-Z0-9._-]+$/, 'Username may contain only letters, numbers, dots, underscores, and hyphens')

const StaffPasswordSchema = z
  .string()
  .min(12, 'Password must be at least 12 characters')
  .max(256, 'Password must be at most 256 characters')

const StaffEmailSchema = z
  .union([
    z.string().trim().email('Enter a valid email address').max(160, 'Email must be at most 160 characters'),
    z.literal(''),
    z.null(),
  ])
  .transform((value) => (value && value.trim().length > 0 ? value.trim() : null))

const CreateStaffBody = z.object({
  username: StaffUsernameSchema,
  email: StaffEmailSchema.optional().default(null),
  password: StaffPasswordSchema,
  role: StaffRoleEnum,
  active: z.boolean().default(true),
})

const UpdateStaffBody = z
  .object({
    username: StaffUsernameSchema.optional(),
    email: StaffEmailSchema.optional(),
    password: StaffPasswordSchema.optional(),
    role: StaffRoleEnum.optional(),
    active: z.boolean().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, 'Provide at least one field to update')

class StaffRuleError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
  ) {
    super(message)
  }
}

function sanitizeZodIssues(issues: z.ZodIssue[]): { path: (string | number)[]; message: string }[] {
  return issues.map((issue) => ({ path: issue.path, message: issue.message }))
}

export interface AdminRouteDeps {
  db?: DbQuery
  runInTransaction?: <T>(fn: (client: TxClient) => Promise<T>) => Promise<T>
  refundInFull?: typeof refundInFull
  sendTicketEmail?: (orderId: string, purpose?: string) => Promise<EmailDeliveryResult>
  publicAppUrl?: string
}

export const adminRoutes: FastifyPluginAsync<AdminRouteDeps> = async (app, opts) => {
  const db = opts.db ?? pool
  const runInTransaction = opts.runInTransaction ?? withTransaction
  const refund = opts.refundInFull ?? refundInFull
  const sendEmail =
    opts.sendTicketEmail ?? ((orderId: string, purpose = 'ticket') => sendTicketEmail(orderId, purpose, { db }))
  const publicAppUrl = (opts.publicAppUrl ?? env.publicAppUrl).replace(/\/+$/, '')

  const requireRole = createRequireRole(db)
  const requireAdmin = requireRole('admin')
  const requireScannerOrAdmin = requireRole('admin', 'scanner')

  /**
   * Gate scanner. One conditional UPDATE decides everything:
   *  - 1 row  → VALID (marked used atomically, first scan wins)
   *  - 0 rows → already used, void, or fake
   */
  app.post(
    '/admin/scan',
    {
      preHandler: [requireScannerOrAdmin],
      config: { rateLimit: { max: 120, timeWindow: '1 minute' } },
    },
    async (request, reply) => {
      const parsed = ScanBody.safeParse(request.body)
      if (!parsed.success) return reply.code(400).send({ error: 'INVALID_BODY' })

      const code = parsed.data.code.toUpperCase()
      const staffUser = request.staff!
      const staff = staffUser.username

      const used = await db.query<{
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
        try {
          await writeAuditLog(db, {
            actorId: staffUser.id,
            action: 'ticket.scan',
            entity: 'ticket',
            entityId: ticket.id,
            meta: {
              code,
              ticketType: ticket.ticket_name,
              event: ticket.event_title,
              scannedBy: staff,
            },
            ip: request.ip,
          })
        } catch (auditErr) {
          request.log.error({ err: auditErr, ticketId: ticket.id }, 'failed to write scan audit log')
        }
        return {
          result: 'VALID',
          holderName: ticket.holder_name,
          ticketType: ticket.ticket_name,
          event: ticket.event_title,
        }
      }

      const existing = await db.query<{ status: string; used_at: string | null; holder_name: string }>(
        `select status, used_at, holder_name from tickets where code = $1`,
        [code],
      )
      const ticket = existing.rows[0]

      if (!ticket) return { result: 'INVALID', reason: 'NO_SUCH_TICKET' }
      if (ticket.status === 'used') {
        return { result: 'ALREADY_USED', usedAt: ticket.used_at, holderName: ticket.holder_name }
      }
      return { result: 'VOID', holderName: ticket.holder_name }
    },
  )

  /** Scanner's own shift scan list (available to scanner + admin; no sales data). */
  app.get(
    '/admin/scans/mine',
    { preHandler: [requireScannerOrAdmin] },
    async (request, reply) => {
      reply.header('cache-control', 'no-store')
      const staff = request.staff!
      const { rows } = await db.query<{
        code: string
        holder_name: string
        used_at: string
        ticket_type: string
        event_title: string
      }>(
        `select t.code, t.holder_name, t.used_at,
                tt.name as ticket_type, e.title as event_title
           from tickets t
           join ticket_types tt on tt.id = t.ticket_type_id
           join events e on e.id = tt.event_id
          where t.scanned_by = $1
            and t.status = 'used'
          order by t.used_at desc
          limit 50`,
        [staff.username],
      )
      return rows.map((row) => ({
        code: row.code,
        holderName: row.holder_name,
        usedAt: row.used_at,
        ticketType: row.ticket_type,
        eventTitle: row.event_title,
      }))
    },
  )

  /** Overview: totals, sales by event/tier, and prominent refund_pending orders. */
  app.get('/admin/overview', { preHandler: [requireAdmin] }, async (_request, reply) => {
    reply.header('cache-control', 'no-store')

    const [orderTotalsRes, ticketTotalsRes, salesRes, refundPendingRes] = await Promise.all([
      db.query<{
        paid_orders: number
        refund_pending_orders: number
        refunded_orders: number
        held_orders: number
        gross_revenue_paise: string
      }>(
        `select
           count(*) filter (where status = 'paid')::int as paid_orders,
           count(*) filter (where status = 'refund_pending')::int as refund_pending_orders,
           count(*) filter (where status = 'refunded')::int as refunded_orders,
           count(*) filter (where status = 'held')::int as held_orders,
           coalesce(sum(amount_paise::bigint) filter (where status = 'paid'), 0)::text as gross_revenue_paise
          from orders`,
      ),
      db.query<{ tickets_issued: number; tickets_scanned: number }>(
        `select
           count(*)::int as tickets_issued,
           count(*) filter (where status = 'used')::int as tickets_scanned
          from tickets`,
      ),
      db.query<{
        event_id: string
        slug: string
        title: string
        city: string
        starts_at: string
        status: string
        season: number
        ticket_type_id: string
        ticket_type_name: string
        price_paise: number
        capacity: number
        sold: number
        held: number
        remaining: number
        active: boolean
        revenue_paise: string
      }>(
        `select
           e.id as event_id, e.slug, e.title, e.city, e.starts_at, e.status, e.season,
           tt.id as ticket_type_id, tt.name as ticket_type_name, tt.price_paise,
           tt.capacity, tt.sold, tt.held,
           greatest(tt.capacity - tt.sold - tt.held, 0) as remaining,
           tt.active,
           coalesce(rev.revenue_paise, 0)::text as revenue_paise
          from events e
          join ticket_types tt on tt.event_id = e.id
          left join (
            select oi.ticket_type_id, sum(oi.qty::bigint * oi.unit_price_paise) as revenue_paise
              from order_items oi
              join orders o on o.id = oi.order_id
             where o.status = 'paid'
             group by oi.ticket_type_id
          ) rev on rev.ticket_type_id = tt.id
         order by e.season asc, e.starts_at asc, tt.price_paise asc`,
      ),
      db.query<{
        id: string
        buyer_name: string
        buyer_email: string
        buyer_phone: string
        amount_paise: number
        razorpay_payment_id: string | null
        created_at: string
        ticket_count: number
      }>(
        `select o.id, o.buyer_name, o.buyer_email, o.buyer_phone, o.amount_paise,
                o.razorpay_payment_id, o.created_at,
                count(t.id)::int as ticket_count
           from orders o
           left join tickets t on t.order_id = o.id
          where o.status = 'refund_pending'
          group by o.id
          order by o.created_at asc`,
      ),
    ])

    const orderTotals = orderTotalsRes.rows[0]
    const ticketTotals = ticketTotalsRes.rows[0]

    // Group pass rows by event for clean dashboard rendering.
    const eventMap = new Map<
      string,
      {
        eventId: string
        slug: string
        title: string
        city: string
        startsAt: string
        status: string
        season: number
        sold: number
        held: number
        capacity: number
        remaining: number
        revenuePaise: number
        tiers: {
          id: string
          name: string
          pricePaise: number
          capacity: number
          sold: number
          held: number
          remaining: number
          active: boolean
          revenuePaise: number
        }[]
      }
    >()

    for (const row of salesRes.rows) {
      const revenuePaise = Number(row.revenue_paise)
      let entry = eventMap.get(row.event_id)
      if (!entry) {
        entry = {
          eventId: row.event_id,
          slug: row.slug,
          title: row.title,
          city: row.city,
          startsAt: row.starts_at,
          status: row.status,
          season: row.season,
          sold: 0,
          held: 0,
          capacity: 0,
          remaining: 0,
          revenuePaise: 0,
          tiers: [],
        }
        eventMap.set(row.event_id, entry)
      }
      entry.sold += row.sold
      entry.held += row.held
      entry.capacity += row.capacity
      entry.remaining += row.remaining
      entry.revenuePaise += revenuePaise
      entry.tiers.push({
        id: row.ticket_type_id,
        name: row.ticket_type_name,
        pricePaise: row.price_paise,
        capacity: row.capacity,
        sold: row.sold,
        held: row.held,
        remaining: row.remaining,
        active: row.active,
        revenuePaise,
      })
    }

    return {
      totals: {
        paidOrders: orderTotals?.paid_orders ?? 0,
        refundPendingOrders: orderTotals?.refund_pending_orders ?? 0,
        refundedOrders: orderTotals?.refunded_orders ?? 0,
        heldOrders: orderTotals?.held_orders ?? 0,
        grossRevenuePaise: Number(orderTotals?.gross_revenue_paise ?? 0),
        ticketsIssued: ticketTotals?.tickets_issued ?? 0,
        ticketsScanned: ticketTotals?.tickets_scanned ?? 0,
      },
      salesByEvent: [...eventMap.values()],
      refundPendingOrders: refundPendingRes.rows.map((r) => ({
        id: r.id,
        buyerName: r.buyer_name,
        buyerEmail: r.buyer_email,
        buyerPhone: r.buyer_phone,
        amountPaise: r.amount_paise,
        razorpayPaymentId: r.razorpay_payment_id,
        createdAt: r.created_at,
        ticketCount: r.ticket_count,
      })),
    }
  })

  /** Live sales board (retained for backwards compatibility). */
  app.get('/admin/sales', { preHandler: [requireAdmin] }, async () => {
    const { rows } = await db.query(
      `select e.id as event_id, e.title, e.starts_at,
              tt.id as ticket_type_id, tt.name, tt.price_paise,
              tt.capacity, tt.sold, tt.held,
              (tt.capacity - tt.sold - tt.held) as remaining,
              (select coalesce(sum(oi.qty::bigint * oi.unit_price_paise), 0)
                 from order_items oi join orders o on o.id = oi.order_id
                where oi.ticket_type_id = tt.id and o.status = 'paid') as revenue_paise
         from events e
         join ticket_types tt on tt.event_id = e.id
        order by e.starts_at, tt.price_paise`,
    )
    return rows
  })

  // ─────────────────────────────────────────────────────────────
  // Events CRUD
  // ─────────────────────────────────────────────────────────────

  app.get('/admin/events', { preHandler: [requireAdmin] }, async (_request, reply) => {
    reply.header('cache-control', 'no-store')
    const { rows } = await db.query<{
      id: string
      slug: string
      title: string
      venue: string
      city: string
      starts_at: string
      status: string
      season: number
      hero_image: string | null
      created_at: string
      has_dependencies: boolean
      ticket_types: unknown[]
    }>(
      `select
         e.id, e.slug, e.title, e.venue, e.city, e.starts_at, e.status, e.season, e.hero_image, e.created_at,
         (
           exists (
             select 1 from order_items oi
               join ticket_types tt2 on tt2.id = oi.ticket_type_id
              where tt2.event_id = e.id
           ) or exists (
             select 1 from tickets tk
               join ticket_types tt2 on tt2.id = tk.ticket_type_id
              where tt2.event_id = e.id
           )
         ) as has_dependencies,
         coalesce(
           json_agg(
             json_build_object(
               'id', t.id,
               'eventId', t.event_id,
               'name', t.name,
               'pricePaise', t.price_paise,
               'originalPricePaise', t.original_price_paise,
               'capacity', t.capacity,
               'sold', t.sold,
               'held', t.held,
               'remaining', greatest(t.capacity - t.sold - t.held, 0),
               'active', t.active,
               'saleStart', t.sale_start,
               'saleEnd', t.sale_end
             ) order by t.price_paise asc, t.name asc
           ) filter (where t.id is not null),
           '[]'
         ) as ticket_types
        from events e
        left join ticket_types t on t.event_id = e.id
       group by e.id
       order by e.season asc, e.starts_at asc`,
    )

    return rows.map((row) => ({
      id: row.id,
      slug: row.slug,
      title: row.title,
      venue: row.venue,
      city: row.city,
      startsAt: row.starts_at,
      status: row.status,
      season: row.season,
      heroImage: row.hero_image,
      createdAt: row.created_at,
      hasDependencies: row.has_dependencies,
      ticketTypes: row.ticket_types,
    }))
  })

  app.post('/admin/events', { preHandler: [requireAdmin] }, async (request, reply) => {
    const parsed = CreateEventBody.safeParse(request.body)
    if (!parsed.success) {
      return reply.code(400).send({ error: 'INVALID_BODY', issues: parsed.error.issues })
    }
    const data = parsed.data
    try {
      const { rows } = await db.query<{
        id: string
        slug: string
        title: string
        venue: string
        city: string
        starts_at: string
        status: string
        season: number
        hero_image: string | null
        created_at: string
      }>(
        `insert into events (slug, title, venue, city, starts_at, status, season, hero_image)
         values ($1, $2, $3, $4, $5, $6, $7, $8)
         returning id, slug, title, venue, city, starts_at, status, season, hero_image, created_at`,
        [
          data.slug,
          data.title,
          data.venue,
          data.city,
          data.startsAt,
          data.status,
          data.season,
          data.heroImage ?? null,
        ],
      )
      const created = rows[0]!
      await writeAuditLog(db, {
        actorId: request.staff!.id,
        action: 'event.create',
        entity: 'event',
        entityId: created.id,
        meta: { slug: created.slug, title: created.title, status: created.status, season: created.season },
        ip: request.ip,
      })

      return reply.code(201).send({
        id: created.id,
        slug: created.slug,
        title: created.title,
        venue: created.venue,
        city: created.city,
        startsAt: created.starts_at,
        status: created.status,
        season: created.season,
        heroImage: created.hero_image,
        createdAt: created.created_at,
      })
    } catch (error) {
      if (isUniqueViolation(error)) {
        return reply
          .code(409)
          .send({ error: 'SLUG_ALREADY_EXISTS', message: 'An event with this slug already exists' })
      }
      throw error
    }
  })

  app.patch<{ Params: { id: string } }>(
    '/admin/events/:id',
    { preHandler: [requireAdmin] },
    async (request, reply) => {
      const parsedId = UuidParam.safeParse(request.params.id)
      if (!parsedId.success) return reply.code(400).send({ error: 'INVALID_ID' })

      const parsed = UpdateEventBody.safeParse(request.body)
      if (!parsed.success) {
        return reply.code(400).send({ error: 'INVALID_BODY', issues: parsed.error.issues })
      }

      const data = parsed.data
      const sets: string[] = []
      const params: unknown[] = []
      const pushSet = (col: string, val: unknown) => {
        params.push(val)
        sets.push(`${col} = $${params.length}`)
      }

      if (data.slug !== undefined) pushSet('slug', data.slug)
      if (data.title !== undefined) pushSet('title', data.title)
      if (data.venue !== undefined) pushSet('venue', data.venue)
      if (data.city !== undefined) pushSet('city', data.city)
      if (data.startsAt !== undefined) pushSet('starts_at', data.startsAt)
      if (data.status !== undefined) pushSet('status', data.status)
      if (data.season !== undefined) pushSet('season', data.season)
      if (data.heroImage !== undefined) pushSet('hero_image', data.heroImage)

      params.push(parsedId.data)

      try {
        const { rows } = await db.query<{
          id: string
          slug: string
          title: string
          venue: string
          city: string
          starts_at: string
          status: string
          season: number
          hero_image: string | null
          created_at: string
        }>(
          `update events
              set ${sets.join(', ')}
            where id = $${params.length}
           returning id, slug, title, venue, city, starts_at, status, season, hero_image, created_at`,
          params,
        )
        const updated = rows[0]
        if (!updated) return reply.code(404).send({ error: 'EVENT_NOT_FOUND' })

        await writeAuditLog(db, {
          actorId: request.staff!.id,
          action: 'event.update',
          entity: 'event',
          entityId: updated.id,
          meta: { updatedFields: Object.keys(data), slug: updated.slug, status: updated.status },
          ip: request.ip,
        })

        return {
          id: updated.id,
          slug: updated.slug,
          title: updated.title,
          venue: updated.venue,
          city: updated.city,
          startsAt: updated.starts_at,
          status: updated.status,
          season: updated.season,
          heroImage: updated.hero_image,
          createdAt: updated.created_at,
        }
      } catch (error) {
        if (isUniqueViolation(error)) {
          return reply
            .code(409)
            .send({ error: 'SLUG_ALREADY_EXISTS', message: 'An event with this slug already exists' })
        }
        throw error
      }
    },
  )

  app.delete<{ Params: { id: string } }>(
    '/admin/events/:id',
    { preHandler: [requireAdmin] },
    async (request, reply) => {
      const parsedId = UuidParam.safeParse(request.params.id)
      if (!parsedId.success) return reply.code(400).send({ error: 'INVALID_ID' })
      const eventId = parsedId.data

      const existing = await db.query<{ id: string; slug: string; title: string }>(
        `select id, slug, title from events where id = $1`,
        [eventId],
      )
      const eventRow = existing.rows[0]
      if (!eventRow) return reply.code(404).send({ error: 'EVENT_NOT_FOUND' })

      const deps = await db.query<{ has_deps: boolean }>(
        `select (
           exists (
             select 1 from order_items oi
               join ticket_types tt on tt.id = oi.ticket_type_id
              where tt.event_id = $1
           ) or exists (
             select 1 from tickets t
               join ticket_types tt on tt.id = t.ticket_type_id
              where tt.event_id = $1
           )
         ) as has_deps`,
        [eventId],
      )
      if (deps.rows[0]?.has_deps) {
        return reply.code(409).send({
          error: 'EVENT_HAS_DEPENDENCIES',
          message: 'Cannot delete this event because orders or tickets reference it.',
        })
      }

      try {
        await db.query(`delete from events where id = $1`, [eventId])
      } catch (error) {
        if (pgCode(error) === '23503') {
          return reply.code(409).send({
            error: 'EVENT_HAS_DEPENDENCIES',
            message: 'Cannot delete this event because orders or tickets reference it.',
          })
        }
        throw error
      }

      await writeAuditLog(db, {
        actorId: request.staff!.id,
        action: 'event.delete',
        entity: 'event',
        entityId: eventId,
        meta: { slug: eventRow.slug, title: eventRow.title },
        ip: request.ip,
      })

      return { ok: true, id: eventId }
    },
  )

  // ─────────────────────────────────────────────────────────────
  // Ticket Types (Pass Tiers) CRUD
  // ─────────────────────────────────────────────────────────────

  app.get('/admin/ticket-types', { preHandler: [requireAdmin] }, async (request, reply) => {
    reply.header('cache-control', 'no-store')
    const parsed = TicketTypesQuery.safeParse(request.query)
    if (!parsed.success) {
      return reply.code(400).send({ error: 'INVALID_QUERY', issues: parsed.error.issues })
    }

    const params: unknown[] = []
    const whereClause = parsed.data.eventId ? (params.push(parsed.data.eventId), 'where tt.event_id = $1') : ''

    const { rows } = await db.query<{
      id: string
      event_id: string
      event_title: string
      event_slug: string
      event_status: string
      name: string
      price_paise: number
      original_price_paise: number | null
      capacity: number
      sold: number
      held: number
      remaining: number
      active: boolean
      sale_start: string | null
      sale_end: string | null
      has_dependencies: boolean
    }>(
      `select
         tt.id, tt.event_id, e.title as event_title, e.slug as event_slug, e.status as event_status,
         tt.name, tt.price_paise, tt.original_price_paise, tt.capacity, tt.sold, tt.held,
         greatest(tt.capacity - tt.sold - tt.held, 0) as remaining,
         tt.active, tt.sale_start, tt.sale_end,
         (
           exists (select 1 from order_items oi where oi.ticket_type_id = tt.id)
           or exists (select 1 from tickets tk where tk.ticket_type_id = tt.id)
         ) as has_dependencies
        from ticket_types tt
        join events e on e.id = tt.event_id
        ${whereClause}
       order by e.season asc, e.starts_at asc, tt.price_paise asc, tt.name asc`,
      params,
    )

    return rows.map((row) => ({
      id: row.id,
      eventId: row.event_id,
      eventTitle: row.event_title,
      eventSlug: row.event_slug,
      eventStatus: row.event_status,
      name: row.name,
      pricePaise: row.price_paise,
      originalPricePaise: row.original_price_paise,
      capacity: row.capacity,
      sold: row.sold,
      held: row.held,
      remaining: row.remaining,
      active: row.active,
      saleStart: row.sale_start,
      saleEnd: row.sale_end,
      hasDependencies: row.has_dependencies,
    }))
  })

  app.post('/admin/ticket-types', { preHandler: [requireAdmin] }, async (request, reply) => {
    const parsed = CreateTicketTypeBody.safeParse(request.body)
    if (!parsed.success) {
      return reply.code(400).send({ error: 'INVALID_BODY', issues: parsed.error.issues })
    }
    const data = parsed.data

    try {
      const { rows } = await db.query<{
        id: string
        event_id: string
        name: string
        price_paise: number
        original_price_paise: number | null
        capacity: number
        sold: number
        held: number
        active: boolean
        sale_start: string | null
        sale_end: string | null
      }>(
        `insert into ticket_types
           (event_id, name, price_paise, original_price_paise, capacity, active, sale_start, sale_end)
         values ($1, $2, $3, $4, $5, $6, $7, $8)
         returning id, event_id, name, price_paise, original_price_paise, capacity, sold, held, active, sale_start, sale_end`,
        [
          data.eventId,
          data.name,
          data.pricePaise,
          data.originalPricePaise ?? null,
          data.capacity,
          data.active,
          data.saleStart ?? null,
          data.saleEnd ?? null,
        ],
      )
      const created = rows[0]!

      await writeAuditLog(db, {
        actorId: request.staff!.id,
        action: 'ticket_type.create',
        entity: 'ticket_type',
        entityId: created.id,
        meta: {
          eventId: created.event_id,
          name: created.name,
          pricePaise: created.price_paise,
          capacity: created.capacity,
          active: created.active,
        },
        ip: request.ip,
      })

      return reply.code(201).send({
        id: created.id,
        eventId: created.event_id,
        name: created.name,
        pricePaise: created.price_paise,
        originalPricePaise: created.original_price_paise,
        capacity: created.capacity,
        sold: created.sold,
        held: created.held,
        remaining: Math.max(created.capacity - created.sold - created.held, 0),
        active: created.active,
        saleStart: created.sale_start,
        saleEnd: created.sale_end,
      })
    } catch (error) {
      if (isUniqueViolation(error)) {
        return reply
          .code(409)
          .send({ error: 'DUPLICATE_TIER_NAME', message: 'A pass tier with this name already exists for this event' })
      }
      if (pgCode(error) === '23503') {
        return reply.code(404).send({ error: 'EVENT_NOT_FOUND', message: 'Selected event does not exist' })
      }
      throw error
    }
  })

  app.patch<{ Params: { id: string } }>(
    '/admin/ticket-types/:id',
    { preHandler: [requireAdmin] },
    async (request, reply) => {
      const parsedId = UuidParam.safeParse(request.params.id)
      if (!parsedId.success) return reply.code(400).send({ error: 'INVALID_ID' })
      const tierId = parsedId.data

      const parsed = UpdateTicketTypeBody.safeParse(request.body)
      if (!parsed.success) {
        return reply.code(400).send({ error: 'INVALID_BODY', issues: parsed.error.issues })
      }
      const data = parsed.data

      const currentRes = await db.query<{
        id: string
        price_paise: number
        original_price_paise: number | null
        capacity: number
        sold: number
        held: number
        sale_start: string | null
        sale_end: string | null
      }>(
        `select id, price_paise, original_price_paise, capacity, sold, held, sale_start, sale_end
           from ticket_types
          where id = $1`,
        [tierId],
      )
      const current = currentRes.rows[0]
      if (!current) return reply.code(404).send({ error: 'TICKET_TYPE_NOT_FOUND' })

      const nextPrice = data.pricePaise ?? current.price_paise
      const nextOriginal =
        data.originalPricePaise !== undefined ? data.originalPricePaise : current.original_price_paise
      if (nextOriginal !== null && nextOriginal < nextPrice) {
        return reply.code(400).send({
          error: 'INVALID_PRICE_RANGE',
          message: 'Original (MRP) price must be greater than or equal to selling price',
        })
      }

      const nextSaleStart = data.saleStart !== undefined ? data.saleStart : current.sale_start
      const nextSaleEnd = data.saleEnd !== undefined ? data.saleEnd : current.sale_end
      if (nextSaleStart && nextSaleEnd && Date.parse(nextSaleEnd) <= Date.parse(nextSaleStart)) {
        return reply.code(400).send({
          error: 'INVALID_SALE_WINDOW',
          message: 'Sale end time must be after sale start time',
        })
      }

      const nextCapacity = data.capacity ?? current.capacity
      if (nextCapacity < current.sold + current.held) {
        return reply.code(409).send({
          error: 'CAPACITY_BELOW_ALLOCATED',
          message: `Capacity cannot be lower than sold + held seats (${current.sold + current.held}).`,
        })
      }

      const sets: string[] = []
      const params: unknown[] = []
      const pushSet = (col: string, val: unknown) => {
        params.push(val)
        sets.push(`${col} = $${params.length}`)
      }

      if (data.name !== undefined) pushSet('name', data.name)
      if (data.pricePaise !== undefined) pushSet('price_paise', data.pricePaise)
      if (data.originalPricePaise !== undefined) pushSet('original_price_paise', data.originalPricePaise)
      if (data.capacity !== undefined) pushSet('capacity', data.capacity)
      if (data.active !== undefined) pushSet('active', data.active)
      if (data.saleStart !== undefined) pushSet('sale_start', data.saleStart)
      if (data.saleEnd !== undefined) pushSet('sale_end', data.saleEnd)

      params.push(tierId)

      try {
        const { rows } = await db.query<{
          id: string
          event_id: string
          name: string
          price_paise: number
          original_price_paise: number | null
          capacity: number
          sold: number
          held: number
          active: boolean
          sale_start: string | null
          sale_end: string | null
        }>(
          `update ticket_types
              set ${sets.join(', ')}
            where id = $${params.length}
           returning id, event_id, name, price_paise, original_price_paise, capacity, sold, held, active, sale_start, sale_end`,
          params,
        )
        const updated = rows[0]
        if (!updated) return reply.code(404).send({ error: 'TICKET_TYPE_NOT_FOUND' })

        await writeAuditLog(db, {
          actorId: request.staff!.id,
          action: 'ticket_type.update',
          entity: 'ticket_type',
          entityId: updated.id,
          meta: {
            updatedFields: Object.keys(data),
            pricePaise: updated.price_paise,
            capacity: updated.capacity,
            active: updated.active,
          },
          ip: request.ip,
        })

        return {
          id: updated.id,
          eventId: updated.event_id,
          name: updated.name,
          pricePaise: updated.price_paise,
          originalPricePaise: updated.original_price_paise,
          capacity: updated.capacity,
          sold: updated.sold,
          held: updated.held,
          remaining: Math.max(updated.capacity - updated.sold - updated.held, 0),
          active: updated.active,
          saleStart: updated.sale_start,
          saleEnd: updated.sale_end,
        }
      } catch (error) {
        if (isUniqueViolation(error)) {
          return reply
            .code(409)
            .send({ error: 'DUPLICATE_TIER_NAME', message: 'A pass tier with this name already exists for this event' })
        }
        if (pgCode(error) === '23514') {
          return reply.code(409).send({
            error: 'CAPACITY_BELOW_ALLOCATED',
            message: 'Capacity cannot be lower than sold + held seats.',
          })
        }
        throw error
      }
    },
  )

  app.delete<{ Params: { id: string } }>(
    '/admin/ticket-types/:id',
    { preHandler: [requireAdmin] },
    async (request, reply) => {
      const parsedId = UuidParam.safeParse(request.params.id)
      if (!parsedId.success) return reply.code(400).send({ error: 'INVALID_ID' })
      const tierId = parsedId.data

      const existing = await db.query<{ id: string; name: string; event_id: string }>(
        `select id, name, event_id from ticket_types where id = $1`,
        [tierId],
      )
      const tier = existing.rows[0]
      if (!tier) return reply.code(404).send({ error: 'TICKET_TYPE_NOT_FOUND' })

      const deps = await db.query<{ has_deps: boolean }>(
        `select (
           exists (select 1 from order_items where ticket_type_id = $1)
           or exists (select 1 from tickets where ticket_type_id = $1)
         ) as has_deps`,
        [tierId],
      )
      if (deps.rows[0]?.has_deps) {
        return reply.code(409).send({
          error: 'TICKET_TYPE_HAS_DEPENDENCIES',
          message: 'Cannot delete this pass tier because orders or tickets reference it.',
        })
      }

      try {
        await db.query(`delete from ticket_types where id = $1`, [tierId])
      } catch (error) {
        if (pgCode(error) === '23503') {
          return reply.code(409).send({
            error: 'TICKET_TYPE_HAS_DEPENDENCIES',
            message: 'Cannot delete this pass tier because orders or tickets reference it.',
          })
        }
        throw error
      }

      await writeAuditLog(db, {
        actorId: request.staff!.id,
        action: 'ticket_type.delete',
        entity: 'ticket_type',
        entityId: tierId,
        meta: { name: tier.name, eventId: tier.event_id },
        ip: request.ip,
      })

      return { ok: true, id: tierId }
    },
  )

  // ─────────────────────────────────────────────────────────────
  // Orders, Email Resend & Controlled Refunds
  // ─────────────────────────────────────────────────────────────

  app.get('/admin/orders', { preHandler: [requireAdmin] }, async (request, reply) => {
    reply.header('cache-control', 'no-store')
    const parsed = OrdersQuery.safeParse(request.query)
    if (!parsed.success) {
      return reply.code(400).send({ error: 'INVALID_QUERY', issues: parsed.error.issues })
    }

    const { limit, phone, email, status, orderId } = parsed.data
    const conditions: string[] = []
    const params: unknown[] = []

    if (phone) {
      params.push(`%${phone}%`)
      conditions.push(`o.buyer_phone ilike $${params.length}`)
    }
    if (email) {
      params.push(`%${email.toLowerCase()}%`)
      conditions.push(`lower(o.buyer_email) like $${params.length}`)
    }
    if (status) {
      params.push(status)
      conditions.push(`o.status = $${params.length}`)
    }
    if (orderId) {
      if (UuidParam.safeParse(orderId).success) {
        params.push(orderId)
        conditions.push(`o.id = $${params.length}`)
      } else {
        params.push(`${orderId}%`)
        conditions.push(`o.id::text ilike $${params.length}`)
      }
    }

    params.push(limit)
    const whereClause = conditions.length > 0 ? `where ${conditions.join(' and ')}` : ''

    const { rows } = await db.query<{
      id: string
      buyer_name: string
      buyer_email: string
      buyer_phone: string
      amount_paise: number
      status: string
      created_at: string
      paid_at: string | null
      razorpay_order_id: string | null
      razorpay_payment_id: string | null
      ticket_count: number
      tickets: {
        id: string
        code: string
        holderName: string
        status: string
        usedAt: string | null
        scannedBy: string | null
        ticketTypeName: string
        eventTitle: string
      }[]
      email_status: string | null
      email_attempts: number | null
      email_provider_id: string | null
      email_error: string | null
      email_created_at: string | null
    }>(
      `select
         o.id, o.buyer_name, o.buyer_email, o.buyer_phone, o.amount_paise,
         o.status, o.created_at, o.paid_at, o.razorpay_order_id, o.razorpay_payment_id,
         count(t.id)::int as ticket_count,
         coalesce(
           json_agg(
             json_build_object(
               'id', t.id,
               'code', t.code,
               'holderName', t.holder_name,
               'status', t.status,
               'usedAt', t.used_at,
               'scannedBy', t.scanned_by,
               'ticketTypeName', tt.name,
               'eventTitle', e.title
             ) order by t.created_at asc
           ) filter (where t.id is not null),
           '[]'
         ) as tickets,
         ed.status as email_status,
         ed.attempts as email_attempts,
         ed.provider_id as email_provider_id,
         ed.error as email_error,
         ed.created_at as email_created_at
        from orders o
        left join tickets t on t.order_id = o.id
        left join ticket_types tt on tt.id = t.ticket_type_id
        left join events e on e.id = tt.event_id
        left join email_deliveries ed on ed.order_id = o.id and ed.purpose = 'ticket'
        ${whereClause}
       group by o.id, ed.id
       order by o.created_at desc
       limit $${params.length}`,
      params,
    )

    return rows.map((row) => ({
      id: row.id,
      buyerName: row.buyer_name,
      buyerEmail: row.buyer_email,
      buyerPhone: row.buyer_phone,
      amountPaise: row.amount_paise,
      status: row.status,
      createdAt: row.created_at,
      paidAt: row.paid_at,
      razorpayOrderId: row.razorpay_order_id,
      razorpayPaymentId: row.razorpay_payment_id,
      ticketCount: row.ticket_count,
      tickets: row.tickets.map((t) => ({
        ...t,
        url: `${publicAppUrl}/#/t/${t.code}`,
      })),
      emailDelivery: row.email_status
        ? {
            status: row.email_status,
            attempts: row.email_attempts ?? 0,
            providerId: row.email_provider_id,
            error: row.email_error,
            createdAt: row.email_created_at,
          }
        : null,
    }))
  })

  app.get<{ Params: { id: string } }>(
    '/admin/orders/:id',
    { preHandler: [requireAdmin] },
    async (request, reply) => {
      reply.header('cache-control', 'no-store')
      const parsedId = UuidParam.safeParse(request.params.id)
      if (!parsedId.success) return reply.code(400).send({ error: 'INVALID_ID' })
      const orderId = parsedId.data

      const orderRes = await db.query<{
        id: string
        buyer_name: string
        buyer_email: string
        buyer_phone: string
        amount_paise: number
        status: string
        hold_expires_at: string
        razorpay_order_id: string | null
        razorpay_payment_id: string | null
        created_at: string
        paid_at: string | null
      }>(
        `select id, buyer_name, buyer_email, buyer_phone, amount_paise, status,
                hold_expires_at, razorpay_order_id, razorpay_payment_id, created_at, paid_at
           from orders
          where id = $1`,
        [orderId],
      )
      const order = orderRes.rows[0]
      if (!order) return reply.code(404).send({ error: 'ORDER_NOT_FOUND' })

      const [itemsRes, ticketsRes, deliveriesRes] = await Promise.all([
        db.query<{
          ticket_type_id: string
          qty: number
          unit_price_paise: number
          ticket_type_name: string
          event_title: string
        }>(
          `select oi.ticket_type_id, oi.qty, oi.unit_price_paise,
                  tt.name as ticket_type_name, e.title as event_title
             from order_items oi
             join ticket_types tt on tt.id = oi.ticket_type_id
             join events e on e.id = tt.event_id
            where oi.order_id = $1`,
          [orderId],
        ),
        db.query<{
          id: string
          code: string
          holder_name: string
          status: string
          used_at: string | null
          scanned_by: string | null
          created_at: string
          ticket_type_name: string
          event_title: string
        }>(
          `select t.id, t.code, t.holder_name, t.status, t.used_at, t.scanned_by, t.created_at,
                  tt.name as ticket_type_name, e.title as event_title
             from tickets t
             join ticket_types tt on tt.id = t.ticket_type_id
             join events e on e.id = tt.event_id
            where t.order_id = $1
            order by t.created_at asc`,
          [orderId],
        ),
        db.query<{
          id: string
          purpose: string
          status: string
          attempts: number
          provider_id: string | null
          error: string | null
          created_at: string
        }>(
          `select id, purpose, status, attempts, provider_id, error, created_at
             from email_deliveries
            where order_id = $1
            order by created_at desc`,
          [orderId],
        ),
      ])

      const ticketCount = ticketsRes.rows.length
      let canRefund = false
      let refundBlockedReason: string | null = null

      if (ticketCount > 0) {
        canRefund = false
        refundBlockedReason = 'Tickets already issued — resend the email instead'
      } else if (order.status === 'refund_pending' || order.status === 'paid') {
        if (!order.razorpay_payment_id) {
          canRefund = false
          refundBlockedReason = 'No captured Razorpay payment ID recorded on this order.'
        } else {
          canRefund = true
        }
      } else {
        canRefund = false
        refundBlockedReason = `Order is in "${order.status}" status and cannot be refunded.`
      }

      return {
        id: order.id,
        buyerName: order.buyer_name,
        buyerEmail: order.buyer_email,
        buyerPhone: order.buyer_phone,
        amountPaise: order.amount_paise,
        status: order.status,
        holdExpiresAt: order.hold_expires_at,
        razorpayOrderId: order.razorpay_order_id,
        razorpayPaymentId: order.razorpay_payment_id,
        createdAt: order.created_at,
        paidAt: order.paid_at,
        canRefund,
        refundBlockedReason,
        items: itemsRes.rows.map((i) => ({
          ticketTypeId: i.ticket_type_id,
          qty: i.qty,
          unitPricePaise: i.unit_price_paise,
          ticketTypeName: i.ticket_type_name,
          eventTitle: i.event_title,
        })),
        tickets: ticketsRes.rows.map((t) => ({
          id: t.id,
          code: t.code,
          holderName: t.holder_name,
          status: t.status,
          usedAt: t.used_at,
          scannedBy: t.scanned_by,
          createdAt: t.created_at,
          ticketTypeName: t.ticket_type_name,
          eventTitle: t.event_title,
          url: `${publicAppUrl}/#/t/${t.code}`,
        })),
        emailDeliveries: deliveriesRes.rows.map((d) => ({
          id: d.id,
          purpose: d.purpose,
          status: d.status,
          attempts: d.attempts,
          providerId: d.provider_id,
          error: d.error,
          createdAt: d.created_at,
        })),
      }
    },
  )

  app.post<{ Params: { id: string } }>(
    '/admin/orders/:id/resend-email',
    { preHandler: [requireAdmin] },
    async (request, reply) => {
      const parsedId = UuidParam.safeParse(request.params.id)
      if (!parsedId.success) return reply.code(400).send({ error: 'INVALID_ID' })
      const orderId = parsedId.data

      const orderRes = await db.query<{ id: string; status: string }>(
        `select id, status from orders where id = $1`,
        [orderId],
      )
      const order = orderRes.rows[0]
      if (!order) return reply.code(404).send({ error: 'ORDER_NOT_FOUND' })

      const ticketCountRes = await db.query<{ cnt: number }>(
        `select count(*)::int as cnt from tickets where order_id = $1`,
        [orderId],
      )
      if ((ticketCountRes.rows[0]?.cnt ?? 0) === 0) {
        return reply.code(400).send({
          error: 'NO_TICKETS_TO_SEND',
          message: 'No tickets have been issued for this order.',
        })
      }

      // Network call runs outside any DB transaction.
      const delivery = await sendEmail(orderId, 'ticket')

      await writeAuditLog(db, {
        actorId: request.staff!.id,
        action: 'order.resend_email',
        entity: 'order',
        entityId: orderId,
        meta: {
          status: delivery.status,
          attempts: delivery.attempts,
          providerId: delivery.providerId,
        },
        ip: request.ip,
      })

      if (delivery.status === 'failed') {
        return reply.code(502).send({
          error: 'EMAIL_SEND_FAILED',
          message: delivery.error ?? 'Failed to send pass email',
          delivery,
        })
      }

      return { ok: true, delivery }
    },
  )

  /**
   * Controlled admin refund:
   *  - Allowed ONLY when (status = 'paid' AND ticket_count = 0) OR status = 'refund_pending'.
   *  - Blocked whenever tickets already exist ("Tickets already issued — resend the email instead").
   *  - Persists refund_pending inside a transaction BEFORE calling Razorpay outside the transaction.
   *  - Writes audit_log with required reason string.
   */
  app.post<{ Params: { id: string } }>(
    '/admin/orders/:id/refund',
    { preHandler: [requireAdmin] },
    async (request, reply) => {
      const parsedId = UuidParam.safeParse(request.params.id)
      if (!parsedId.success) return reply.code(400).send({ error: 'INVALID_ID' })
      const orderId = parsedId.data

      const parsed = RefundBody.safeParse(request.body)
      if (!parsed.success) {
        return reply.code(400).send({
          error: 'INVALID_BODY',
          message: parsed.error.issues[0]?.message ?? 'Refund reason is required',
        })
      }
      const { reason } = parsed.data

      let intent: {
        orderId: string
        paymentId: string
        amountPaise: number
        previousStatus: string
      }

      try {
        intent = await runInTransaction(async (client) => {
          const orderRes = await client.query<{
            id: string
            status: string
            amount_paise: number
            razorpay_payment_id: string | null
          }>(
            `select id, status, amount_paise, razorpay_payment_id
               from orders
              where id = $1
              for update`,
            [orderId],
          )
          const order = orderRes.rows[0]
          if (!order) {
            throw new RefundRuleError(404, 'ORDER_NOT_FOUND', 'Order not found')
          }

          const ticketCountRes = await client.query<{ cnt: number }>(
            `select count(*)::int as cnt from tickets where order_id = $1`,
            [orderId],
          )
          const ticketCount = ticketCountRes.rows[0]?.cnt ?? 0

          if (ticketCount > 0) {
            throw new RefundRuleError(
              409,
              'TICKETS_ALREADY_ISSUED',
              'Tickets already issued — resend the email instead',
            )
          }

          const eligible =
            order.status === 'refund_pending' || (order.status === 'paid' && ticketCount === 0)
          if (!eligible) {
            throw new RefundRuleError(
              409,
              'ORDER_NOT_REFUNDABLE',
              `Orders in "${order.status}" status cannot be refunded`,
            )
          }

          if (!order.razorpay_payment_id) {
            throw new RefundRuleError(
              409,
              'NO_PAYMENT_ID',
              'Cannot refund: no Razorpay payment ID recorded on this order',
            )
          }

          // Durably record refund intent before calling Razorpay outside the transaction.
          const claim = await client.query(
            `update orders set status = 'refund_pending', refund_attempted_at = now()
              where id = $1 and (refund_attempted_at is null
                or refund_attempted_at < now() - interval '10 minutes')`,
            [order.id],
          )
          if (!claim.rowCount) {
            throw new RefundRuleError(409, 'REFUND_IN_PROGRESS', 'A refund was recently attempted. Check Razorpay before retrying.')
          }

          return {
            orderId: order.id,
            paymentId: order.razorpay_payment_id,
            amountPaise: order.amount_paise,
            previousStatus: order.status,
          }
        })
      } catch (error) {
        if (error instanceof RefundRuleError) {
          return reply.code(error.statusCode).send({ error: error.code, message: error.message })
        }
        throw error
      }

      // Razorpay refund MUST run outside any DB transaction.
      try {
        await refund(intent.paymentId, intent.amountPaise, reason)
      } catch (refundErr) {
        request.log.error(
          { err: refundErr, orderId: intent.orderId, paymentId: intent.paymentId },
          'admin refund call to Razorpay failed; order stays in refund_pending',
        )
        await writeAuditLog(db, {
          actorId: request.staff!.id,
          action: 'order.refund_failed',
          entity: 'order',
          entityId: intent.orderId,
          meta: {
            reason,
            amountPaise: intent.amountPaise,
            previousStatus: intent.previousStatus,
          },
          ip: request.ip,
        })
        return reply.code(502).send({
          error: 'REFUND_FAILED',
          message: 'Razorpay refund request failed. Order remains in refund_pending for retry.',
        })
      }

      await db.query(
        `update orders set status = 'refunded'
          where id = $1 and status = 'refund_pending'`,
        [intent.orderId],
      )

      await writeAuditLog(db, {
        actorId: request.staff!.id,
        action: 'order.refund',
        entity: 'order',
        entityId: intent.orderId,
        meta: {
          reason,
          amountPaise: intent.amountPaise,
          previousStatus: intent.previousStatus,
          razorpayPaymentId: intent.paymentId,
        },
        ip: request.ip,
      })

      return {
        ok: true,
        orderId: intent.orderId,
        status: 'refunded',
        amountPaise: intent.amountPaise,
      }
    },
  )

  // ─────────────────────────────────────────────────────────────
  // Audit Log
  // ─────────────────────────────────────────────────────────────

  app.get('/admin/audit-log', { preHandler: [requireAdmin] }, async (request, reply) => {
    reply.header('cache-control', 'no-store')
    const parsed = AuditQuery.safeParse(request.query)
    if (!parsed.success) {
      return reply.code(400).send({ error: 'INVALID_QUERY', issues: parsed.error.issues })
    }

    const { rows } = await db.query<{
      id: string
      actor: string
      actor_username: string | null
      action: string
      entity: string | null
      entity_id: string | null
      meta: Record<string, unknown> | null
      ip: string | null
      at: string
    }>(
      `select a.id::text, a.actor, s.username as actor_username,
              a.action, a.entity, a.entity_id, a.meta, a.ip, a.at
         from audit_log a
         left join staff s on s.id::text = a.actor
        order by a.at desc, a.id desc
        limit $1`,
      [parsed.data.limit],
    )

    return rows.map((row) => ({
      id: row.id,
      actor: row.actor,
      actorUsername: row.actor_username,
      action: row.action,
      entity: row.entity,
      entityId: row.entity_id,
      meta: row.meta,
      ip: row.ip,
      at: row.at,
    }))
  })

  // ─────────────────────────────────────────────────────────────
  // Staff Management
  // ─────────────────────────────────────────────────────────────

  interface StaffRowDb {
    id: string
    username: string
    email: string | null
    role: StaffRole
    active: boolean
    created_at: string
  }

  async function lockStaffForMutation(
    tx: TxClient,
    targetId: string,
  ): Promise<{ target: StaffRowDb; activeAdmins: number }> {
    const { rows: lockedRows } = await tx.query<StaffRowDb>(
      `select id, username, email, role, active, created_at
         from staff
        where id = $1 or (role = 'admin' and active = true)
        order by id
          for update`,
      [targetId],
    )
    const target = lockedRows.find((r) => r.id === targetId)
    if (!target) {
      throw new StaffRuleError(404, 'STAFF_NOT_FOUND', 'Staff account not found')
    }
    const activeAdmins = lockedRows.filter((r) => r.role === 'admin' && r.active).length
    return { target, activeAdmins }
  }

  function assertLastActiveAdminRemains(
    target: StaffRowDb,
    activeAdmins: number,
    staysActiveAdmin: boolean,
  ): void {
    const wasActiveAdmin = target.role === 'admin' && target.active
    if (wasActiveAdmin && !staysActiveAdmin && activeAdmins <= 1) {
      throw new StaffRuleError(409, 'LAST_ACTIVE_ADMIN', 'At least one active admin must remain')
    }
  }

  app.get('/admin/staff', { preHandler: [requireAdmin] }, async (_request, reply) => {
    reply.header('cache-control', 'no-store')

    const { rows } = await db.query<StaffRowDb & { session_count: number }>(
      `select s.id, s.username, s.email, s.role, s.active, s.created_at,
              count(ss.token_hash) filter (where ss.expires_at > now())::int as session_count
         from staff s
         left join staff_sessions ss on ss.staff_id = s.id
        group by s.id
        order by s.created_at asc, s.username asc`,
    )

    return rows.map((row) => ({
      id: row.id,
      username: row.username,
      email: row.email ?? null,
      role: row.role,
      active: row.active,
      created_at: row.created_at,
      session_count: row.session_count,
    }))
  })

  app.post('/admin/staff', { preHandler: [requireAdmin] }, async (request, reply) => {
    const parsed = CreateStaffBody.safeParse(request.body)
    if (!parsed.success) {
      return reply.code(400).send({ error: 'INVALID_BODY', issues: sanitizeZodIssues(parsed.error.issues) })
    }

    const { username, email, password, role, active } = parsed.data
    const actor = request.staff!
    const passwordHash = await hashPassword(password)

    try {
      const created = await runInTransaction(async (tx) => {
        const dup = await tx.query('select 1 from staff where lower(username) = lower($1) limit 1', [username])
        if ((dup.rowCount ?? 0) > 0) {
          throw new StaffRuleError(409, 'USERNAME_TAKEN', 'Username is already taken')
        }

        const { rows } = await tx.query<StaffRowDb>(
          `insert into staff (username, email, password_hash, role, active)
           values ($1, $2, $3, $4, $5)
           returning id, username, email, role, active, created_at`,
          [username, email, passwordHash, role, active],
        )
        const row = rows[0]!

        await writeAuditLog(tx, {
          actorId: actor.id,
          action: 'staff.create',
          entity: 'staff',
          entityId: row.id,
          meta: {
            username: row.username,
            email: row.email,
            role: row.role,
            active: row.active,
          },
          ip: request.ip,
        })

        return row
      })

      return reply.code(201).send({
        id: created.id,
        username: created.username,
        email: created.email ?? null,
        role: created.role,
        active: created.active,
        created_at: created.created_at,
        session_count: 0,
      })
    } catch (err) {
      if (err instanceof StaffRuleError) {
        return reply.code(err.statusCode).send({ error: err.code, message: err.message })
      }
      if (isUniqueViolation(err)) {
        return reply.code(409).send({ error: 'USERNAME_TAKEN', message: 'Username is already taken' })
      }
      throw err
    }
  })

  app.patch<{ Params: { id: string } }>(
    '/admin/staff/:id',
    { preHandler: [requireAdmin] },
    async (request, reply) => {
      const idParsed = UuidParam.safeParse(request.params.id)
      if (!idParsed.success) {
        return reply.code(400).send({ error: 'INVALID_ID', message: 'Staff id must be a UUID' })
      }

      const bodyParsed = UpdateStaffBody.safeParse(request.body)
      if (!bodyParsed.success) {
        return reply.code(400).send({
          error: 'INVALID_BODY',
          issues: sanitizeZodIssues(bodyParsed.error.issues),
        })
      }

      const targetId = idParsed.data
      const body = bodyParsed.data
      const actor = request.staff!
      const passwordHash = body.password !== undefined ? await hashPassword(body.password) : undefined

      try {
        const result = await runInTransaction(async (tx) => {
          const { target, activeAdmins } = await lockStaffForMutation(tx, targetId)

          if (target.id === actor.id) {
            if (body.active === false) {
              throw new StaffRuleError(409, 'SELF_ACTION_FORBIDDEN', 'Cannot deactivate your own account')
            }
            if (body.role !== undefined && body.role !== 'admin') {
              throw new StaffRuleError(409, 'SELF_ACTION_FORBIDDEN', 'Cannot downgrade your own role')
            }
          }

          const staysActiveAdmin = (body.role ?? target.role) === 'admin' && (body.active ?? target.active)
          assertLastActiveAdminRemains(target, activeAdmins, staysActiveAdmin)

          if (body.username !== undefined) {
            const dup = await tx.query(
              'select 1 from staff where lower(username) = lower($1) and id <> $2 limit 1',
              [body.username, target.id],
            )
            if ((dup.rowCount ?? 0) > 0) {
              throw new StaffRuleError(409, 'USERNAME_TAKEN', 'Username is already taken')
            }
          }

          const nextUsername = body.username ?? target.username
          const nextEmail = body.email !== undefined ? body.email : target.email
          const nextRole = body.role ?? target.role
          const nextActive = body.active ?? target.active

          const updateRes =
            passwordHash !== undefined
              ? await tx.query<StaffRowDb>(
                  `update staff
                      set username = $1, email = $2, role = $3, active = $4, password_hash = $5,
                          reset_token_hash = null, reset_expires_at = null
                    where id = $6
                    returning id, username, email, role, active, created_at`,
                  [nextUsername, nextEmail, nextRole, nextActive, passwordHash, target.id],
                )
              : await tx.query<StaffRowDb>(
                  `update staff
                      set username = $1, email = $2, role = $3, active = $4
                    where id = $5
                    returning id, username, email, role, active, created_at`,
                  [nextUsername, nextEmail, nextRole, nextActive, target.id],
                )

          const updated = updateRes.rows[0]!

          const invalidateSessions =
            body.password !== undefined ||
            (body.role !== undefined && body.role !== target.role) ||
            (body.active !== undefined && body.active !== target.active)

          if (invalidateSessions) {
            await tx.query('delete from staff_sessions where staff_id = $1', [target.id])
          }

          let sessionCount = 0
          if (!invalidateSessions) {
            const countRes = await tx.query<{ cnt: number }>(
              'select count(*)::int as cnt from staff_sessions where staff_id = $1 and expires_at > now()',
              [target.id],
            )
            sessionCount = countRes.rows[0]?.cnt ?? 0
          }

          await writeAuditLog(tx, {
            actorId: actor.id,
            action: 'staff.update',
            entity: 'staff',
            entityId: updated.id,
            meta: {
              username: updated.username,
              email: updated.email,
              role: updated.role,
              active: updated.active,
              passwordReset: Boolean(body.password),
              sessionsRevoked: invalidateSessions,
            },
            ip: request.ip,
          })

          return {
            id: updated.id,
            username: updated.username,
            email: updated.email ?? null,
            role: updated.role,
            active: updated.active,
            created_at: updated.created_at,
            session_count: sessionCount,
          }
        })

        return result
      } catch (err) {
        if (err instanceof StaffRuleError) {
          return reply.code(err.statusCode).send({ error: err.code, message: err.message })
        }
        if (isUniqueViolation(err)) {
          return reply.code(409).send({ error: 'USERNAME_TAKEN', message: 'Username is already taken' })
        }
        throw err
      }
    },
  )

  app.delete<{ Params: { id: string } }>(
    '/admin/staff/:id',
    { preHandler: [requireAdmin] },
    async (request, reply) => {
      const idParsed = UuidParam.safeParse(request.params.id)
      if (!idParsed.success) {
        return reply.code(400).send({ error: 'INVALID_ID', message: 'Staff id must be a UUID' })
      }

      const targetId = idParsed.data
      const actor = request.staff!

      try {
        await runInTransaction(async (tx) => {
          const { target, activeAdmins } = await lockStaffForMutation(tx, targetId)

          if (target.id === actor.id) {
            throw new StaffRuleError(409, 'SELF_ACTION_FORBIDDEN', 'Cannot delete your own account')
          }

          assertLastActiveAdminRemains(target, activeAdmins, false)

          await tx.query('delete from staff where id = $1', [target.id])

          await writeAuditLog(tx, {
            actorId: actor.id,
            action: 'staff.delete',
            entity: 'staff',
            entityId: target.id,
            meta: {
              username: target.username,
              role: target.role,
              active: target.active,
            },
            ip: request.ip,
          })
        })

        return { ok: true, id: targetId }
      } catch (err) {
        if (err instanceof StaffRuleError) {
          return reply.code(err.statusCode).send({ error: err.code, message: err.message })
        }
        throw err
      }
    },
  )
}
