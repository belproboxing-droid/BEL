/**
 * Local in-process verification test for staff auth, admin CRUD, refunds,
 * Resend email deliveries, and phone-based OTP recovery.
 * Zero live DB connections, zero real Razorpay/Resend network calls.
 *
 * Run: cd server && npx tsx scripts/test-admin.ts
 */
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import type { QueryResult, QueryResultRow } from 'pg'

// Provide dummy env vars before importing modules that validate env at boot.
process.env.TICKET_SALES_OPEN = 'true' // This isolated suite exercises successful reservations.
process.env.DATABASE_URL = 'postgresql://localhost:5432/bel_test'
process.env.RAZORPAY_KEY_ID = 'rzp_test_stub'
process.env.RAZORPAY_KEY_SECRET = 'stub_key_secret'
process.env.RAZORPAY_WEBHOOK_SECRET = 'stub_webhook_secret'
process.env.ADMIN_TOKEN = 'stub_admin_token'
process.env.PUBLIC_APP_URL = 'https://www.belofficial.in'
process.env.ALLOWED_ORIGINS = 'https://www.belofficial.in,https://belofficial.in'
process.env.RESEND_API_KEY = 're_test_stub_key'
process.env.EMAIL_FROM = 'BEL Tickets <tickets@belofficial.in>'

const { default: Fastify } = await import('fastify')
const { parseAllowedOrigins } = await import('../src/env.js')
const { hashPassword, verifyPassword } = await import('../src/lib/auth.js')
const { sendTicketEmail } = await import('../src/lib/email.js')
const { authRoutes } = await import('../src/routes/auth.js')
const { adminRoutes } = await import('../src/routes/admin.js')
const { orderRoutes } = await import('../src/routes/orders.js')
const { recoverRoutes } = await import('../src/routes/recover.js')
import type { TxClient } from '../src/db.js'

interface StaffRow {
  id: string
  username: string
  email: string | null
  password_hash: string
  role: 'admin' | 'scanner'
  active: boolean
  reset_token_hash: string | null
  reset_expires_at: number | null
  created_at: string
}

interface SessionRow {
  token_hash: string
  staff_id: string
  expires_at: number
}

interface EventRow {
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
}

interface TicketTypeRow {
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
}

interface OrderRow {
  id: string
  buyer_name: string
  buyer_email: string
  buyer_phone: string
  amount_paise: number
  status: 'held' | 'paid' | 'expired' | 'failed' | 'refund_pending' | 'refunded'
  hold_expires_at: string
  razorpay_order_id: string | null
  razorpay_payment_id: string | null
  access_token_hash: string | null
  created_at: string
  paid_at: string | null
}

interface TicketRow {
  id: string
  order_id: string
  ticket_type_id: string
  code: string
  holder_name: string
  status: 'valid' | 'used' | 'void'
  used_at: string | null
  scanned_by: string | null
  created_at: string
}

interface EmailDeliveryRow {
  id: string
  order_id: string
  purpose: string
  status: 'pending' | 'sent' | 'failed'
  attempts: number
  provider_id: string | null
  error: string | null
  created_at: string
}

interface RecoveryOtpRow {
  id: string
  phone: string
  email: string
  code_hash: string
  expires_at: number
  attempts: number
  consumed_at: number | null
  created_at: number
}

interface AuditLogRow {
  id: number
  actor: string
  action: string
  entity: string | null
  entity_id: string | null
  meta: Record<string, unknown> | null
  ip: string | null
  at: string
}

class StubDb {
  staff: StaffRow[] = []
  sessions = new Map<string, SessionRow>()
  events = new Map<string, EventRow>()
  ticketTypes = new Map<string, TicketTypeRow>()
  orders = new Map<string, OrderRow>()
  tickets: TicketRow[] = []
  emailDeliveries: EmailDeliveryRow[] = []
  recoveryOtps: RecoveryOtpRow[] = []
  auditLogs: AuditLogRow[] = []
  onStaffLock?: () => void

  private res<T extends QueryResultRow>(rows: T[], rowCount = rows.length): QueryResult<T> {
    return { command: 'SQL', oid: 0, fields: [], rows, rowCount }
  }

  query = async <T extends QueryResultRow = QueryResultRow>(
    text: string,
    params: unknown[] = [],
  ): Promise<QueryResult<T>> => {
    const sql = text.replace(/\s+/g, ' ').trim().toLowerCase()

    // Auth: lookup staff by username
    if (sql.startsWith('select id, username, password_hash, role, active from staff')) {
      const username = String(params[0]).toLowerCase()
      const hit = this.staff.find((s) => s.username.toLowerCase() === username)
      return this.res<T>(hit ? ([{ ...hit }] as unknown as T[]) : [])
    }

    // Auth: forgot-password lookup by username or email (active staff with non-empty email)
    if (sql.startsWith('select id, username, email from staff where (lower(username) = lower($1) or lower(email) = lower($1))')) {
      const ident = String(params[0]).toLowerCase()
      const hit = this.staff.find(
        (s) =>
          s.active &&
          s.email &&
          s.email.trim().length > 0 &&
          (s.username.toLowerCase() === ident || s.email.toLowerCase() === ident),
      )
      return this.res<T>(hit ? ([{ id: hit.id, username: hit.username, email: hit.email }] as unknown as T[]) : [])
    }

    // Auth: store password reset token hash + 30-minute expiry
    if (sql.startsWith("update staff set reset_token_hash = $1, reset_expires_at = now() + interval '30 minutes' where id = $2")) {
      const tokenHash = String(params[0])
      const id = String(params[1])
      const hit = this.staff.find((s) => s.id === id)
      if (!hit) return this.res<T>([], 0)
      hit.reset_token_hash = tokenHash
      hit.reset_expires_at = Date.now() + 30 * 60 * 1000
      return this.res<T>([], 1)
    }

    // Auth: consume single-use reset token atomically and update password
    if (
      sql.startsWith(
        'update staff set password_hash = $1, reset_token_hash = null, reset_expires_at = null where reset_token_hash = $2 and reset_expires_at > now() and active = true returning id, username',
      )
    ) {
      const newPasswordHash = String(params[0])
      const tokenHash = String(params[1])
      const hit = this.staff.find(
        (s) =>
          s.active &&
          s.reset_token_hash === tokenHash &&
          s.reset_expires_at !== null &&
          s.reset_expires_at > Date.now(),
      )
      if (!hit) return this.res<T>([], 0)
      hit.password_hash = newPasswordHash
      hit.reset_token_hash = null
      hit.reset_expires_at = null
      return this.res<T>([{ id: hit.id, username: hit.username } as unknown as T], 1)
    }

    // Auth: create session
    if (sql.startsWith('insert into staff_sessions')) {
      const tokenHash = String(params[0])
      const staffId = String(params[1])
      this.sessions.set(tokenHash, {
        token_hash: tokenHash,
        staff_id: staffId,
        expires_at: Date.now() + 12 * 60 * 60 * 1000,
      })
      return this.res<T>([], 1)
    }

    // Auth: delete session
    if (sql.startsWith('delete from staff_sessions where token_hash = $1')) {
      const deleted = this.sessions.delete(String(params[0]))
      return this.res<T>([], deleted ? 1 : 0)
    }

    // Staff management: list staff with unexpired session counts
    if (sql.startsWith('select s.id, s.username, s.email, s.role, s.active, s.created_at, count(ss.token_hash)')) {
      const now = Date.now()
      const rows = [...this.staff]
        .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.username.localeCompare(b.username))
        .map((s) => {
          let sessionCount = 0
          for (const sess of this.sessions.values()) {
            if (sess.staff_id === s.id && sess.expires_at > now) sessionCount += 1
          }
          return {
            id: s.id,
            username: s.username,
            email: s.email,
            role: s.role,
            active: s.active,
            created_at: s.created_at,
            session_count: sessionCount,
          }
        })
      return this.res<T>(rows as unknown as T[])
    }

    // Staff management: case-insensitive username uniqueness checks
    if (sql === 'select 1 from staff where lower(username) = lower($1) limit 1') {
      const username = String(params[0]).toLowerCase()
      const exists = this.staff.some((s) => s.username.toLowerCase() === username)
      return this.res<T>(exists ? ([{ '?column?': 1 }] as unknown as T[]) : [], exists ? 1 : 0)
    }
    if (sql === 'select 1 from staff where lower(username) = lower($1) and id <> $2 limit 1') {
      const username = String(params[0]).toLowerCase()
      const excludeId = String(params[1])
      const exists = this.staff.some((s) => s.username.toLowerCase() === username && s.id !== excludeId)
      return this.res<T>(exists ? ([{ '?column?': 1 }] as unknown as T[]) : [], exists ? 1 : 0)
    }

    // Staff management: insert
    if (sql.startsWith('insert into staff (username, email, password_hash, role, active)')) {
      const username = String(params[0])
      if (this.staff.some((s) => s.username.toLowerCase() === username.toLowerCase())) {
        throw Object.assign(new Error('duplicate username'), { code: '23505' })
      }
      const row: StaffRow = {
        id: randomUUID(),
        username,
        email: params[1] == null ? null : String(params[1]),
        password_hash: String(params[2]),
        role: params[3] as 'admin' | 'scanner',
        active: Boolean(params[4]),
        reset_token_hash: null,
        reset_expires_at: null,
        created_at: new Date().toISOString(),
      }
      this.staff.push(row)
      return this.res<T>(
        [
          {
            id: row.id,
            username: row.username,
            email: row.email,
            role: row.role,
            active: row.active,
            created_at: row.created_at,
          } as unknown as T,
        ],
        1,
      )
    }

    // Staff management: lock target + active admins FOR UPDATE
    if (sql.startsWith('select id, username, email, role, active, created_at from staff where id = $1 or')) {
      this.onStaffLock?.()
      const targetId = String(params[0])
      const rows = this.staff
        .filter((s) => s.id === targetId || (s.role === 'admin' && s.active))
        .sort((a, b) => a.id.localeCompare(b.id))
        .map((s) => ({
          id: s.id,
          username: s.username,
          email: s.email,
          role: s.role,
          active: s.active,
          created_at: s.created_at,
        }))
      return this.res<T>(rows as unknown as T[])
    }

    // Staff management: update with password
    if (
      sql.startsWith(
        'update staff set username = $1, email = $2, role = $3, active = $4, password_hash = $5, reset_token_hash = null, reset_expires_at = null where id = $6',
      )
    ) {
      const username = String(params[0])
      const id = String(params[5])
      if (this.staff.some((s) => s.username.toLowerCase() === username.toLowerCase() && s.id !== id)) {
        throw Object.assign(new Error('duplicate username'), { code: '23505' })
      }
      const row = this.staff.find((s) => s.id === id)
      if (!row) return this.res<T>([], 0)
      row.username = username
      row.email = params[1] == null ? null : String(params[1])
      row.role = params[2] as 'admin' | 'scanner'
      row.active = Boolean(params[3])
      row.password_hash = String(params[4])
      row.reset_token_hash = null
      row.reset_expires_at = null
      return this.res<T>(
        [
          {
            id: row.id,
            username: row.username,
            email: row.email,
            role: row.role,
            active: row.active,
            created_at: row.created_at,
          } as unknown as T,
        ],
        1,
      )
    }

    // Staff management: update without password
    if (sql.startsWith('update staff set username = $1, email = $2, role = $3, active = $4 where id = $5')) {
      const username = String(params[0])
      const id = String(params[4])
      if (this.staff.some((s) => s.username.toLowerCase() === username.toLowerCase() && s.id !== id)) {
        throw Object.assign(new Error('duplicate username'), { code: '23505' })
      }
      const row = this.staff.find((s) => s.id === id)
      if (!row) return this.res<T>([], 0)
      row.username = username
      row.email = params[1] == null ? null : String(params[1])
      row.role = params[2] as 'admin' | 'scanner'
      row.active = Boolean(params[3])
      return this.res<T>(
        [
          {
            id: row.id,
            username: row.username,
            email: row.email,
            role: row.role,
            active: row.active,
            created_at: row.created_at,
          } as unknown as T,
        ],
        1,
      )
    }

    // Staff management: revoke sessions for staff_id
    if (sql === 'delete from staff_sessions where staff_id = $1') {
      const staffId = String(params[0])
      let deleted = 0
      for (const [tokenHash, sess] of this.sessions.entries()) {
        if (sess.staff_id === staffId) {
          this.sessions.delete(tokenHash)
          deleted += 1
        }
      }
      return this.res<T>([], deleted)
    }

    // Staff management: count unexpired sessions for staff_id
    if (sql === 'select count(*)::int as cnt from staff_sessions where staff_id = $1 and expires_at > now()') {
      const staffId = String(params[0])
      const now = Date.now()
      let cnt = 0
      for (const sess of this.sessions.values()) {
        if (sess.staff_id === staffId && sess.expires_at > now) cnt += 1
      }
      return this.res<T>([{ cnt } as unknown as T])
    }

    // Staff management: delete staff (cascades staff_sessions)
    if (sql === 'delete from staff where id = $1') {
      const staffId = String(params[0])
      const idx = this.staff.findIndex((s) => s.id === staffId)
      if (idx === -1) return this.res<T>([], 0)
      this.staff.splice(idx, 1)
      for (const [tokenHash, sess] of this.sessions.entries()) {
        if (sess.staff_id === staffId) this.sessions.delete(tokenHash)
      }
      return this.res<T>([], 1)
    }

    // Auth: getStaffFromRequest
    if (sql.startsWith('select s.id, s.username, s.role from staff_sessions ss join staff s')) {
      const tokenHash = String(params[0])
      const sess = this.sessions.get(tokenHash)
      if (!sess || sess.expires_at <= Date.now()) return this.res<T>([])
      const user = this.staff.find((s) => s.id === sess.staff_id && s.active)
      if (!user) return this.res<T>([])
      return this.res<T>([{ id: user.id, username: user.username, role: user.role } as unknown as T])
    }

    // Audit log insert
    if (sql.startsWith('insert into audit_log')) {
      const entry: AuditLogRow = {
        id: this.auditLogs.length + 1,
        actor: String(params[0]),
        action: String(params[1]),
        entity: params[2] == null ? null : String(params[2]),
        entity_id: params[3] == null ? null : String(params[3]),
        meta: params[4] ? (JSON.parse(String(params[4])) as Record<string, unknown>) : null,
        ip: params[5] == null ? null : String(params[5]),
        at: new Date().toISOString(),
      }
      this.auditLogs.push(entry)
      return this.res<T>([], 1)
    }

    // Ticket types: create
    if (sql.startsWith('insert into ticket_types')) {
      const eventId = String(params[0])
      if (!this.events.has(eventId)) {
        const fkErr = Object.assign(new Error('fk violation'), { code: '23503' })
        throw fkErr
      }
      const name = String(params[1])
      for (const existing of this.ticketTypes.values()) {
        if (existing.event_id === eventId && existing.name === name) {
          throw Object.assign(new Error('duplicate'), { code: '23505' })
        }
      }
      const row: TicketTypeRow = {
        id: randomUUID(),
        event_id: eventId,
        name,
        price_paise: Number(params[2]),
        original_price_paise: params[3] == null ? null : Number(params[3]),
        capacity: Number(params[4]),
        sold: 0,
        held: 0,
        active: Boolean(params[5]),
        sale_start: params[6] == null ? null : String(params[6]),
        sale_end: params[7] == null ? null : String(params[7]),
      }
      this.ticketTypes.set(row.id, row)
      return this.res<T>([{ ...row } as unknown as T], 1)
    }

    // Gate scan: atomic update
    if (sql.startsWith("update tickets t set status = 'used'")) {
      const code = String(params[0])
      const staff = String(params[1])
      const t = this.tickets.find((tk) => tk.code === code && tk.status === 'valid')
      if (!t) return this.res<T>([], 0)
      const tt = this.ticketTypes.get(t.ticket_type_id)
      const ev = tt ? this.events.get(tt.event_id) : undefined
      if (!tt || !ev) return this.res<T>([], 0)
      t.status = 'used'
      t.used_at = new Date().toISOString()
      t.scanned_by = staff
      return this.res<T>(
        [{ id: t.id, holder_name: t.holder_name, ticket_name: tt.name, event_title: ev.title } as unknown as T],
        1,
      )
    }

    // Orders: select for refund tx
    if (sql.startsWith('select id, status, amount_paise, razorpay_payment_id from orders where id = $1')) {
      const ord = this.orders.get(String(params[0]))
      return this.res<T>(ord ? ([{ ...ord }] as unknown as T[]) : [])
    }

    // Orders: select for resend email check
    if (sql.startsWith('select id, status from orders where id = $1')) {
      const ord = this.orders.get(String(params[0]))
      return this.res<T>(ord ? ([{ id: ord.id, status: ord.status }] as unknown as T[]) : [])
    }

    // Orders: select for email template
    if (sql.startsWith('select id, buyer_name, buyer_email, amount_paise, status from orders where id = $1')) {
      const ord = this.orders.get(String(params[0]))
      return this.res<T>(ord ? ([{ ...ord }] as unknown as T[]) : [])
    }

    // Ticket count for order
    if (sql.startsWith('select count(*)::int as cnt from tickets where order_id = $1')) {
      const orderId = String(params[0])
      const cnt = this.tickets.filter((t) => t.order_id === orderId).length
      return this.res<T>([{ cnt } as unknown as T])
    }

    // Tickets for email template
    if (sql.startsWith('select t.code, t.holder_name, tt.name as ticket_type, e.title as event_title')) {
      const orderId = String(params[0])
      const rows = this.tickets
        .filter((t) => t.order_id === orderId)
        .map((t) => {
          const tt = this.ticketTypes.get(t.ticket_type_id)!
          const ev = this.events.get(tt.event_id)!
          return {
            code: t.code,
            holder_name: t.holder_name,
            ticket_type: tt.name,
            event_title: ev.title,
            venue: ev.venue,
            city: ev.city,
            starts_at: ev.starts_at,
          }
        })
      return this.res<T>(rows as unknown as T[])
    }

    // Orders: set refund_pending
    if (sql.startsWith("update orders set status = 'refund_pending', refund_attempted_at = now()")) {
      const ord = this.orders.get(String(params[0]))
      if (!ord) return this.res<T>([], 0)
      ord.status = 'refund_pending'
      return this.res<T>([], 1)
    }

    // Orders: set refunded
    if (sql.startsWith("update orders set status = 'refunded' where id = $1 and status = 'refund_pending'")) {
      const ord = this.orders.get(String(params[0]))
      if (!ord || ord.status !== 'refund_pending') return this.res<T>([], 0)
      ord.status = 'refunded'
      return this.res<T>([], 1)
    }

    // Email deliveries: upsert unique(order_id, purpose)
    if (sql.startsWith('insert into email_deliveries (order_id, purpose, status, attempts, error)')) {
      const orderId = String(params[0])
      const purpose = String(params[1])
      let row = this.emailDeliveries.find((d) => d.order_id === orderId && d.purpose === purpose)
      if (row) {
        row.attempts += 1
        row.status = 'pending'
        row.error = null
      } else {
        row = {
          id: randomUUID(),
          order_id: orderId,
          purpose,
          status: 'pending',
          attempts: 1,
          provider_id: null,
          error: null,
          created_at: new Date().toISOString(),
        }
        this.emailDeliveries.push(row)
      }
      return this.res<T>([{ id: row.id, attempts: row.attempts } as unknown as T], 1)
    }

    // Email deliveries: update sent
    if (sql.startsWith("update email_deliveries set status = 'sent'")) {
      const id = String(params[0])
      const providerId = params[1] == null ? null : String(params[1])
      const row = this.emailDeliveries.find((d) => d.id === id)
      if (!row) return this.res<T>([], 0)
      row.status = 'sent'
      row.provider_id = providerId
      row.error = null
      return this.res<T>([], 1)
    }

    // Email deliveries: update failed
    if (sql.startsWith("update email_deliveries set status = 'failed'")) {
      const id = String(params[0])
      const errMsg = params[1] == null ? null : String(params[1])
      const row = this.emailDeliveries.find((d) => d.id === id)
      if (!row) return this.res<T>([], 0)
      row.status = 'failed'
      row.error = errMsg
      return this.res<T>([], 1)
    }

    // Recovery: hourly rate limit count
    if (sql.startsWith('select count(*)::int as cnt from recovery_otps')) {
      const phone = String(params[0])
      const email = String(params[1])
      const cutoff = Date.now() - 60 * 60 * 1000
      const cnt = this.recoveryOtps.filter(
        (r) => (r.phone === phone || r.email === email) && r.created_at > cutoff,
      ).length
      return this.res<T>([{ cnt } as unknown as T])
    }

    // Recovery: distinct emails for paid orders by phone
    if (sql.startsWith('select distinct lower(trim(buyer_email)) as email from orders')) {
      const phone = String(params[0])
      const wantEmail = String(params[1])
      const set = new Set<string>()
      for (const ord of this.orders.values()) {
        if (
          ord.buyer_phone === phone &&
          ord.buyer_email.trim().toLowerCase() === wantEmail &&
          ord.status === 'paid'
        ) {
          set.add(ord.buyer_email.trim().toLowerCase())
        }
      }
      return this.res<T>([...set].map((email) => ({ email })) as unknown as T[])
    }

    // Recovery: insert OTP
    if (sql.startsWith('insert into recovery_otps')) {
      const row: RecoveryOtpRow = {
        id: randomUUID(),
        phone: String(params[0]),
        email: String(params[1]),
        code_hash: String(params[2]),
        expires_at: Date.now() + 10 * 60 * 1000,
        attempts: 0,
        consumed_at: null,
        created_at: Date.now(),
      }
      this.recoveryOtps.push(row)
      return this.res<T>([], 1)
    }

    // Recovery: lookup latest unconsumed unexpired OTP
    if (sql.startsWith('select id, code_hash, attempts from recovery_otps')) {
      const phone = String(params[0])
      const email = String(params[1])
      const now = Date.now()
      const matches = this.recoveryOtps
        .filter((r) => r.phone === phone && r.email === email && r.consumed_at === null && r.expires_at > now)
        .sort((a, b) => b.created_at - a.created_at)
      const latest = matches[0]
      return this.res<T>(
        latest ? ([{ id: latest.id, code_hash: latest.code_hash, attempts: latest.attempts }] as unknown as T[]) : [],
      )
    }

    // Recovery: increment failed attempts
    if (sql.startsWith('update recovery_otps set attempts = attempts + 1')) {
      const max = Number(params[1])
      const now = Date.now()
      const row = this.recoveryOtps.find(
        (r) => r.id === String(params[0]) && r.consumed_at === null && r.expires_at > now && r.attempts < max,
      )
      if (row) row.attempts += 1
      return this.res<T>(row ? ([{ id: row.id }] as unknown as T[]) : [], row ? 1 : 0)
    }

    // Recovery: consume OTP atomically
    if (sql.startsWith('update recovery_otps set consumed_at = now()')) {
      const id = String(params[0])
      const now = Date.now()
      const row = this.recoveryOtps.find((r) => r.id === id && r.consumed_at === null && r.expires_at > now)
      if (!row) return this.res<T>([], 0)
      row.consumed_at = now
      return this.res<T>([{ id: row.id } as unknown as T], 1)
    }

    // Recovery: fetch recovered tickets
    if (sql.startsWith('select t.code, t.status, t.holder_name, tt.name as ticket_type, e.title as event_title')) {
      const phone = String(params[0])
      const email = String(params[1])
      const rows = this.tickets
        .filter((t) => {
          const ord = this.orders.get(t.order_id)
          return (
            ord?.buyer_phone === phone && ord.buyer_email.trim().toLowerCase() === email && ord.status === 'paid'
          )
        })
        .map((t) => {
          const tt = this.ticketTypes.get(t.ticket_type_id)!
          const ev = this.events.get(tt.event_id)!
          return {
            code: t.code,
            status: t.status,
            holder_name: t.holder_name,
            ticket_type: tt.name,
            event_title: ev.title,
            venue: ev.venue,
            city: ev.city,
            starts_at: ev.starts_at,
          }
        })
      return this.res<T>(rows as unknown as T[])
    }

    // Orders: reserve capacity atomically
    if (sql.startsWith('update ticket_types set held = held + $2')) {
      const tierId = String(params[0])
      const qty = Number(params[1])
      const tt = this.ticketTypes.get(tierId)
      if (!tt || !tt.active) return this.res<T>([], 0)
      const ev = this.events.get(tt.event_id)
      if (!ev || ev.status !== 'on_sale') return this.res<T>([], 0)
      if (tt.capacity - tt.sold - tt.held < qty) return this.res<T>([], 0)
      tt.held += qty
      return this.res<T>([{ price_paise: tt.price_paise } as unknown as T], 1)
    }

    // Orders: create held order with access_token_hash
    // Orders: open-hold cap per phone/email
    if (sql.startsWith("select count(*)::int as cnt from orders where status = 'held'")) {
      const phone = String(params[0])
      const email = String(params[1]).toLowerCase()
      const cnt = [...this.orders.values()].filter(
        (o) =>
          o.status === 'held' && (o.buyer_phone === phone || o.buyer_email.toLowerCase() === email),
      ).length
      return this.res<T>([{ cnt } as unknown as T])
    }

    if (sql.startsWith('insert into orders (buyer_name, buyer_email, buyer_phone, amount_paise, status, hold_expires_at, access_token_hash)')) {
      const id = randomUUID()
      const holdMinutes = Number(params[4])
      const holdExpiresAt = new Date(Date.now() + holdMinutes * 60 * 1000).toISOString()
      const row: OrderRow = {
        id,
        buyer_name: String(params[0]),
        buyer_email: String(params[1]),
        buyer_phone: String(params[2]),
        amount_paise: Number(params[3]),
        status: 'held',
        hold_expires_at: holdExpiresAt,
        razorpay_order_id: null,
        razorpay_payment_id: null,
        access_token_hash: params[5] == null ? null : String(params[5]),
        created_at: new Date().toISOString(),
        paid_at: null,
      }
      this.orders.set(id, row)
      return this.res<T>([{ id: row.id, hold_expires_at: row.hold_expires_at } as unknown as T], 1)
    }

    // Orders: insert order_items
    if (sql.startsWith('insert into order_items')) {
      return this.res<T>([], 1)
    }

    // Orders: attach razorpay_order_id
    if (sql.startsWith('update orders set razorpay_order_id = $2 where id = $1')) {
      const ord = this.orders.get(String(params[0]))
      if (!ord) return this.res<T>([], 0)
      ord.razorpay_order_id = String(params[1])
      return this.res<T>([], 1)
    }

    // Orders: public GET /orders/:id lookup (with access_token_hash)
    if (
      sql.startsWith(
        'select id, status, amount_paise, hold_expires_at, buyer_name, buyer_email, access_token_hash from orders where id = $1',
      )
    ) {
      const ord = this.orders.get(String(params[0]))
      return this.res<T>(
        ord
          ? ([
              {
                id: ord.id,
                status: ord.status,
                amount_paise: ord.amount_paise,
                hold_expires_at: ord.hold_expires_at,
                buyer_name: ord.buyer_name,
                buyer_email: ord.buyer_email,
                access_token_hash: ord.access_token_hash,
              },
            ] as unknown as T[])
          : [],
      )
    }

    // Orders: fetch tickets for GET /orders/:id
    if (sql.startsWith('select code, ticket_type_id, status from tickets where order_id = $1')) {
      const orderId = String(params[0])
      const rows = this.tickets
        .filter((t) => t.order_id === orderId)
        .sort((a, b) => a.created_at.localeCompare(b.created_at))
        .map((t) => ({ code: t.code, ticket_type_id: t.ticket_type_id, status: t.status }))
      return this.res<T>(rows as unknown as T[])
    }

    throw new Error(`Unhandled SQL in test-admin stub: ${text}`)
  }

  runInTransaction = async <T>(fn: (client: TxClient) => Promise<T>): Promise<T> => {
    const txClient = { query: this.query } as unknown as TxClient
    return fn(txClient)
  }
}

const db = new StubDb()

// Seed staff: 1 admin + 1 scanner
const adminId = randomUUID()
const scannerId = randomUUID()
db.staff.push(
  {
    id: adminId,
    username: 'beladmin',
    email: 'admin@belofficial.in',
    password_hash: await hashPassword('SuperStrongAdminPass123!'),
    role: 'admin',
    active: true,
    reset_token_hash: null,
    reset_expires_at: null,
    created_at: '2026-11-01T00:00:00.000Z',
  },
  {
    id: scannerId,
    username: 'gate1',
    email: 'gate1@belofficial.in',
    password_hash: await hashPassword('GateScannerPass123!'),
    role: 'scanner',
    active: true,
    reset_token_hash: null,
    reset_expires_at: null,
    created_at: '2026-11-01T00:01:00.000Z',
  },
)

// Seed event, tier, orders, and a ticket
const eventId = randomUUID()
db.events.set(eventId, {
  id: eventId,
  slug: 'chennai-finale',
  title: 'BEL Season 1 Grand Finale',
  venue: 'Nehru Indoor Stadium',
  city: 'Chennai',
  starts_at: '2027-02-28T13:30:00.000Z',
  status: 'on_sale',
  season: 1,
  hero_image: null,
  created_at: new Date().toISOString(),
})

const existingTierId = randomUUID()
db.ticketTypes.set(existingTierId, {
  id: existingTierId,
  event_id: eventId,
  name: 'General Arena Pass',
  price_paise: 49900,
  original_price_paise: 79900,
  capacity: 500,
  sold: 1,
  held: 0,
  active: true,
  sale_start: null,
  sale_end: null,
})

// Order 1: paid WITH issued ticket (refund MUST be blocked; resend + recovery work)
const paidOrderWithTicketId = randomUUID()
db.orders.set(paidOrderWithTicketId, {
  id: paidOrderWithTicketId,
  buyer_name: 'Arjun Kumar',
  buyer_email: 'arjun@example.com',
  buyer_phone: '9876543210',
  amount_paise: 49900,
  status: 'paid',
  hold_expires_at: new Date().toISOString(),
  razorpay_order_id: 'order_paid_1',
  razorpay_payment_id: 'pay_paid_1',
  access_token_hash: null,
  created_at: new Date().toISOString(),
  paid_at: new Date().toISOString(),
})
db.tickets.push({
  id: randomUUID(),
  order_id: paidOrderWithTicketId,
  ticket_type_id: existingTierId,
  code: 'BELPASS12345',
  holder_name: 'Arjun Kumar',
  status: 'valid',
  used_at: null,
  scanned_by: null,
  created_at: new Date().toISOString(),
})

// Order 2: refund_pending with 0 tickets (refund MUST succeed)
const refundPendingOrderId = randomUUID()
db.orders.set(refundPendingOrderId, {
  id: refundPendingOrderId,
  buyer_name: 'Meera Sundar',
  buyer_email: 'meera@example.com',
  buyer_phone: '9876500001',
  amount_paise: 49900,
  status: 'refund_pending',
  hold_expires_at: new Date().toISOString(),
  razorpay_order_id: 'order_rp_1',
  razorpay_payment_id: 'pay_rp_1',
  access_token_hash: null,
  created_at: new Date().toISOString(),
  paid_at: null,
})

// Stubbed fetch for Resend HTTP API
const resendFetchCalls: { url: string; body: Record<string, unknown> }[] = []
let providerCounter = 0
const stubFetch: typeof fetch = async (input, init) => {
  providerCounter += 1
  const url = typeof input === 'string' ? input : input.toString()
  const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {}
  resendFetchCalls.push({ url, body })
  return new Response(JSON.stringify({ id: `re_msg_${providerCounter}` }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })
}

const refundCalls: { paymentId: string; amountPaise: number; reason: string }[] = []
const otpEmailsSent: { to: string | string[]; subject: string; text: string }[] = []
const resetEmailsSent: { to: string | string[]; subject: string; html: string; text: string }[] = []

const dbQuery = {
  query: db.query as unknown as typeof import('../src/db.js').pool.query,
}

const app = Fastify({ logger: false })
await app.register(authRoutes, {
  prefix: '/api',
  db: dbQuery,
  runInTransaction: db.runInTransaction,
  sendEmail: async (input) => {
    resetEmailsSent.push({ to: input.to, subject: input.subject, html: input.html, text: input.text })
    return { ok: true, providerId: `re_reset_${resetEmailsSent.length}`, error: null }
  },
  publicAppUrl: 'https://www.belofficial.in',
})
await app.register(adminRoutes, {
  prefix: '/api',
  db: dbQuery,
  runInTransaction: db.runInTransaction,
  refundInFull: async (paymentId, amountPaise, reason) => {
    refundCalls.push({ paymentId, amountPaise, reason })
  },
  sendTicketEmail: (orderId, purpose = 'ticket') =>
    sendTicketEmail(orderId, purpose, {
      db: dbQuery,
      fetchFn: stubFetch,
      apiKey: 're_test_stub_key',
      emailFrom: 'BEL Tickets <tickets@belofficial.in>',
      publicAppUrl: 'https://www.belofficial.in',
    }),
})
await app.register(orderRoutes, {
  prefix: '/api',
  db: dbQuery,
  runInTransaction: db.runInTransaction,
  createRazorpayOrder: async (input) => ({ id: `order_rzp_${input.receipt.slice(0, 8)}` }),
  publicAppUrl: 'https://www.belofficial.in',
})
await app.register(recoverRoutes, {
  prefix: '/api',
  db: dbQuery,
  generateOtp: () => '482913',
  sendEmail: async (input) => {
    otpEmailsSent.push({ to: input.to, subject: input.subject, text: input.text })
    return { ok: true, providerId: 're_otp_1', error: null }
  },
})

const VALID_ORIGIN = 'https://www.belofficial.in'

function extractCookie(setCookieHeader: string | string[] | undefined): string {
  const first = Array.isArray(setCookieHeader) ? setCookieHeader[0] : setCookieHeader
  assert.ok(first, 'expected Set-Cookie header')
  return first.split(';')[0]!
}

// Login as admin and scanner
const adminLogin = await app.inject({
  method: 'POST',
  url: '/api/auth/login',
  headers: { origin: VALID_ORIGIN },
  payload: { username: 'beladmin', password: 'SuperStrongAdminPass123!' },
})
assert.equal(adminLogin.statusCode, 200)
assert.deepEqual(adminLogin.json(), { id: adminId, username: 'beladmin', role: 'admin' })
const adminCookie = extractCookie(adminLogin.headers['set-cookie'])

const scannerLogin = await app.inject({
  method: 'POST',
  url: '/api/auth/login',
  headers: { origin: VALID_ORIGIN },
  payload: { username: 'gate1', password: 'GateScannerPass123!' },
})
assert.equal(scannerLogin.statusCode, 200)
assert.deepEqual(scannerLogin.json(), { id: scannerId, username: 'gate1', role: 'scanner' })
const scannerCookie = extractCookie(scannerLogin.headers['set-cookie'])

// --- Test 1: Admin can create a pass tier (ticket_type) ---
{
  const res = await app.inject({
    method: 'POST',
    url: '/api/admin/ticket-types',
    headers: { cookie: adminCookie, origin: VALID_ORIGIN },
    payload: {
      eventId,
      name: 'Ringside VIP Pass',
      pricePaise: 249900,
      originalPricePaise: 299900,
      capacity: 150,
      active: true,
    },
  })
  assert.equal(res.statusCode, 201, `expected 201, got ${res.statusCode}: ${res.body}`)
  const body = res.json() as { id: string; name: string; pricePaise: number; remaining: number }
  assert.equal(body.name, 'Ringside VIP Pass')
  assert.equal(body.pricePaise, 249900)
  assert.equal(body.remaining, 150)
  assert.ok(db.auditLogs.some((a) => a.action === 'ticket_type.create' && a.entity_id === body.id))
}

// --- Test 2: Scanner gets 403 on admin CRUD (and bad origin gets 403) ---
{
  const forbiddenCrud = await app.inject({
    method: 'POST',
    url: '/api/admin/ticket-types',
    headers: { cookie: scannerCookie, origin: VALID_ORIGIN },
    payload: {
      eventId,
      name: 'Unauthorized Tier',
      pricePaise: 10000,
      capacity: 50,
      active: true,
    },
  })
  assert.equal(forbiddenCrud.statusCode, 403)
  assert.equal((forbiddenCrud.json() as { error: string }).error, 'FORBIDDEN')

  const badOrigin = await app.inject({
    method: 'POST',
    url: '/api/admin/ticket-types',
    headers: { cookie: adminCookie, origin: 'https://evil.example' },
    payload: {
      eventId,
      name: 'CSRF Tier',
      pricePaise: 10000,
      capacity: 50,
      active: true,
    },
  })
  assert.equal(badOrigin.statusCode, 403)
  assert.equal((badOrigin.json() as { error: string }).error, 'INVALID_ORIGIN')

  // Scanner CAN still perform gate scans
  const scanRes = await app.inject({
    method: 'POST',
    url: '/api/admin/scan',
    headers: { cookie: scannerCookie, origin: VALID_ORIGIN },
    payload: { code: 'BELPASS12345' },
  })
  assert.equal(scanRes.statusCode, 200)
  assert.equal((scanRes.json() as { result: string }).result, 'VALID')
}

// --- Test 3: Refund is BLOCKED when tickets already exist ---
{
  const res = await app.inject({
    method: 'POST',
    url: `/api/admin/orders/${paidOrderWithTicketId}/refund`,
    headers: { cookie: adminCookie, origin: VALID_ORIGIN },
    payload: { reason: 'Customer asked for refund after receiving ticket' },
  })
  assert.equal(res.statusCode, 409)
  const body = res.json() as { error: string; message: string }
  assert.equal(body.error, 'TICKETS_ALREADY_ISSUED')
  assert.equal(body.message, 'Tickets already issued — resend the email instead')
  assert.equal(refundCalls.length, 0, 'Razorpay refund must NOT be called when tickets exist')
  assert.equal(db.orders.get(paidOrderWithTicketId)?.status, 'paid')
}

// --- Test 4: Refund WORKS for refund_pending orders and writes audit_log ---
{
  const res = await app.inject({
    method: 'POST',
    url: `/api/admin/orders/${refundPendingOrderId}/refund`,
    headers: { cookie: adminCookie, origin: VALID_ORIGIN },
    payload: { reason: 'Sold out after hold expired — manual retry' },
  })
  assert.equal(res.statusCode, 200, `expected 200, got ${res.statusCode}: ${res.body}`)
  assert.deepEqual(res.json(), {
    ok: true,
    orderId: refundPendingOrderId,
    status: 'refunded',
    amountPaise: 49900,
  })
  assert.equal(refundCalls.length, 1)
  assert.equal(refundCalls[0]?.paymentId, 'pay_rp_1')
  assert.equal(refundCalls[0]?.amountPaise, 49900)
  assert.equal(db.orders.get(refundPendingOrderId)?.status, 'refunded')
  assert.ok(
    db.auditLogs.some(
      (a) =>
        a.action === 'order.refund' &&
        a.entity_id === refundPendingOrderId &&
        a.meta?.reason === 'Sold out after hold expired — manual retry',
    ),
  )
}

// --- Test 5: Phone recovery OTP verify consumes code and CANNOT be reused ---
{
  // Unknown phone returns the exact same generic 200 (no enumeration)
  const unknownReq = await app.inject({
    method: 'POST',
    url: '/api/recover/request',
    payload: { phone: '9999999999', email: 'nobody@example.com' },
  })
  assert.equal(unknownReq.statusCode, 200)
  assert.equal(otpEmailsSent.length, 0)

  // Known phone sends OTP email and returns identical 200 body
  const knownReq = await app.inject({
    method: 'POST',
    url: '/api/recover/request',
    payload: { phone: '9876543210', email: 'arjun@example.com' },
  })
  assert.equal(knownReq.statusCode, 200)
  assert.deepEqual(knownReq.json(), unknownReq.json(), 'response must not leak phone existence')
  assert.equal(otpEmailsSent.length, 1)
  assert.equal(otpEmailsSent[0]?.to, 'arjun@example.com')

  // Right phone, wrong email: same generic 200, no OTP email sent (ticket-hijack guard)
  const wrongEmailReq = await app.inject({
    method: 'POST',
    url: '/api/recover/request',
    payload: { phone: '9876543210', email: 'attacker@example.com' },
  })
  assert.equal(wrongEmailReq.statusCode, 200)
  assert.equal(otpEmailsSent.length, 1, 'no OTP may be sent to an email not on the order')

  // Wrong OTP returns 400
  const wrongVerify = await app.inject({
    method: 'POST',
    url: '/api/recover/verify',
    payload: { phone: '9876543210', email: 'arjun@example.com', otp: '000000' },
  })
  assert.equal(wrongVerify.statusCode, 400)

  // Correct OTP succeeds, returns ticket links, and consumes code
  const firstVerify = await app.inject({
    method: 'POST',
    url: '/api/recover/verify',
    payload: { phone: '9876543210', email: 'arjun@example.com', otp: '482913' },
  })
  assert.equal(firstVerify.statusCode, 200)
  const verifyBody = firstVerify.json() as {
    tickets: { code: string; url: string; eventTitle: string; venue: string; startsAt: string; status: string }[]
  }
  assert.equal(verifyBody.tickets.length, 1)
  assert.equal(verifyBody.tickets[0]?.code, 'BELPASS12345')
  assert.equal(verifyBody.tickets[0]?.url, 'https://www.belofficial.in/#/t/BELPASS12345')

  // Reusing the SAME OTP MUST fail with 400
  const reuseVerify = await app.inject({
    method: 'POST',
    url: '/api/recover/verify',
    payload: { phone: '9876543210', email: 'arjun@example.com', otp: '482913' },
  })
  assert.equal(reuseVerify.statusCode, 400, 'consumed OTP must not be reusable')
}

// --- Test 6: Resend email records ONE delivery row per (order_id, purpose) ---
{
  const firstResend = await app.inject({
    method: 'POST',
    url: `/api/admin/orders/${paidOrderWithTicketId}/resend-email`,
    headers: { cookie: adminCookie, origin: VALID_ORIGIN },
  })
  assert.equal(firstResend.statusCode, 200)
  const body1 = firstResend.json() as { ok: boolean; delivery: { status: string; attempts: number; providerId: string } }
  assert.equal(body1.ok, true)
  assert.equal(body1.delivery.status, 'sent')
  assert.equal(body1.delivery.attempts, 1)
  assert.equal(body1.delivery.providerId, 're_msg_1')

  const secondResend = await app.inject({
    method: 'POST',
    url: `/api/admin/orders/${paidOrderWithTicketId}/resend-email`,
    headers: { cookie: adminCookie, origin: VALID_ORIGIN },
  })
  assert.equal(secondResend.statusCode, 200)
  const body2 = secondResend.json() as { ok: boolean; delivery: { status: string; attempts: number; providerId: string } }
  assert.equal(body2.delivery.attempts, 2)
  assert.equal(body2.delivery.providerId, 're_msg_2')

  // Exactly ONE email_deliveries row exists for (order_id, 'ticket')
  const matchingDeliveries = db.emailDeliveries.filter(
    (d) => d.order_id === paidOrderWithTicketId && d.purpose === 'ticket',
  )
  assert.equal(matchingDeliveries.length, 1, 'must maintain exactly one delivery row per order+purpose')
  assert.equal(matchingDeliveries[0]?.attempts, 2)
  assert.equal(resendFetchCalls.length, 2)
  assert.equal(resendFetchCalls[0]?.url, 'https://api.resend.com/emails')

  // Missing RESEND_API_KEY fails gracefully without throwing
  const missingKeyResult = await sendTicketEmail(paidOrderWithTicketId, 'ticket_missing_key_test', {
    db: dbQuery,
    fetchFn: stubFetch,
    apiKey: '',
    emailFrom: 'BEL Tickets <tickets@belofficial.in>',
    publicAppUrl: 'https://www.belofficial.in',
  })
  assert.equal(missingKeyResult.status, 'failed')
  assert.match(missingKeyResult.error ?? '', /RESEND_API_KEY/)
}

// --- Test 7: Admin can create & list staff ---
let admin2Id = ''
{
  const createRes = await app.inject({
    method: 'POST',
    url: '/api/admin/staff',
    headers: { cookie: adminCookie, origin: VALID_ORIGIN },
    payload: {
      username: 'admin2',
      password: 'SecondAdminPassword!99',
      role: 'admin',
      active: true,
    },
  })
  assert.equal(createRes.statusCode, 201, `expected 201, got ${createRes.statusCode}: ${createRes.body}`)
  const created = createRes.json() as Record<string, unknown>
  assert.equal('password_hash' in created, false)
  assert.equal(created.username, 'admin2')
  assert.equal(created.role, 'admin')
  assert.equal(created.active, true)
  assert.equal(created.session_count, 0)
  admin2Id = String(created.id)

  const stored = db.staff.find((s) => s.id === admin2Id)
  assert.ok(stored)
  assert.equal(await verifyPassword('SecondAdminPassword!99', stored.password_hash), true)

  const listRes = await app.inject({
    method: 'GET',
    url: '/api/admin/staff',
    headers: { cookie: adminCookie },
  })
  assert.equal(listRes.statusCode, 200)
  assert.equal(listRes.headers['cache-control'], 'no-store')
  const list = listRes.json() as Record<string, unknown>[]
  assert.equal(list.length, 3)
  for (const row of list) {
    assert.deepEqual(Object.keys(row).sort(), [
      'active',
      'created_at',
      'email',
      'id',
      'role',
      'session_count',
      'username',
    ])
  }
}

// --- Test 8: Scanner gets 403 on all staff endpoints with zero DB writes ---
{
  const staffCountBefore = db.staff.length
  const auditCountBefore = db.auditLogs.length

  const scannerGet = await app.inject({
    method: 'GET',
    url: '/api/admin/staff',
    headers: { cookie: scannerCookie },
  })
  assert.equal(scannerGet.statusCode, 403)
  assert.equal((scannerGet.json() as { error: string }).error, 'FORBIDDEN')

  const scannerPost = await app.inject({
    method: 'POST',
    url: '/api/admin/staff',
    headers: { cookie: scannerCookie, origin: VALID_ORIGIN },
    payload: { username: 'rogue', password: 'RoguePassword123!', role: 'admin' },
  })
  assert.equal(scannerPost.statusCode, 403)
  assert.equal((scannerPost.json() as { error: string }).error, 'FORBIDDEN')

  const scannerPatch = await app.inject({
    method: 'PATCH',
    url: `/api/admin/staff/${admin2Id}`,
    headers: { cookie: scannerCookie, origin: VALID_ORIGIN },
    payload: { active: false },
  })
  assert.equal(scannerPatch.statusCode, 403)
  assert.equal((scannerPatch.json() as { error: string }).error, 'FORBIDDEN')

  const scannerDelete = await app.inject({
    method: 'DELETE',
    url: `/api/admin/staff/${admin2Id}`,
    headers: { cookie: scannerCookie, origin: VALID_ORIGIN },
  })
  assert.equal(scannerDelete.statusCode, 403)
  assert.equal((scannerDelete.json() as { error: string }).error, 'FORBIDDEN')

  assert.equal(db.staff.length, staffCountBefore)
  assert.equal(db.auditLogs.length, auditCountBefore)
}

// --- Test 9: Admin cannot delete, deactivate, or downgrade self ---
{
  const selfDelete = await app.inject({
    method: 'DELETE',
    url: `/api/admin/staff/${adminId}`,
    headers: { cookie: adminCookie, origin: VALID_ORIGIN },
  })
  assert.equal(selfDelete.statusCode, 409)
  assert.equal((selfDelete.json() as { error: string }).error, 'SELF_ACTION_FORBIDDEN')

  const selfDeactivate = await app.inject({
    method: 'PATCH',
    url: `/api/admin/staff/${adminId}`,
    headers: { cookie: adminCookie, origin: VALID_ORIGIN },
    payload: { active: false },
  })
  assert.equal(selfDeactivate.statusCode, 409)
  assert.equal((selfDeactivate.json() as { error: string }).error, 'SELF_ACTION_FORBIDDEN')

  const selfDowngrade = await app.inject({
    method: 'PATCH',
    url: `/api/admin/staff/${adminId}`,
    headers: { cookie: adminCookie, origin: VALID_ORIGIN },
    payload: { role: 'scanner' },
  })
  assert.equal(selfDowngrade.statusCode, 409)
  assert.equal((selfDowngrade.json() as { error: string }).error, 'SELF_ACTION_FORBIDDEN')
}

// --- Test 10: Cannot remove or demote last active admin (FOR UPDATE race check) ---
{
  const admin1Row = db.staff.find((s) => s.id === adminId)!
  // Simulate concurrent deactivation of admin1 occurring between preHandler and FOR UPDATE lock
  db.onStaffLock = () => {
    admin1Row.active = false
  }

  try {
    const delLast = await app.inject({
      method: 'DELETE',
      url: `/api/admin/staff/${admin2Id}`,
      headers: { cookie: adminCookie, origin: VALID_ORIGIN },
    })
    assert.equal(delLast.statusCode, 409)
    assert.equal((delLast.json() as { error: string }).error, 'LAST_ACTIVE_ADMIN')

    admin1Row.active = true
    const deactivateLast = await app.inject({
      method: 'PATCH',
      url: `/api/admin/staff/${admin2Id}`,
      headers: { cookie: adminCookie, origin: VALID_ORIGIN },
      payload: { active: false },
    })
    assert.equal(deactivateLast.statusCode, 409)
    assert.equal((deactivateLast.json() as { error: string }).error, 'LAST_ACTIVE_ADMIN')

    admin1Row.active = true
    const demoteLast = await app.inject({
      method: 'PATCH',
      url: `/api/admin/staff/${admin2Id}`,
      headers: { cookie: adminCookie, origin: VALID_ORIGIN },
      payload: { role: 'scanner' },
    })
    assert.equal(demoteLast.statusCode, 409)
    assert.equal((demoteLast.json() as { error: string }).error, 'LAST_ACTIVE_ADMIN')
  } finally {
    db.onStaffLock = undefined
    admin1Row.active = true
  }
}

// --- Test 11: Password (and role/active) change invalidates sessions ---
{
  const newPass = 'updated-passphrase-99'
  const patchRes = await app.inject({
    method: 'PATCH',
    url: `/api/admin/staff/${scannerId}`,
    headers: { cookie: adminCookie, origin: VALID_ORIGIN },
    payload: { password: newPass },
  })
  assert.equal(patchRes.statusCode, 200, `expected 200, got ${patchRes.statusCode}: ${patchRes.body}`)
  const updated = patchRes.json() as { session_count: number }
  assert.equal(updated.session_count, 0)

  const remainingScannerSessions = [...db.sessions.values()].filter((s) => s.staff_id === scannerId)
  assert.equal(remainingScannerSessions.length, 0)

  const oldScannerCall = await app.inject({
    method: 'POST',
    url: '/api/admin/scan',
    headers: { cookie: scannerCookie, origin: VALID_ORIGIN },
    payload: { code: 'BELPASS12345' },
  })
  assert.equal(oldScannerCall.statusCode, 401)
}

// --- Test 12: Audit rows written for create/update/delete without secrets ---
{
  const tempRes = await app.inject({
    method: 'POST',
    url: '/api/admin/staff',
    headers: { cookie: adminCookie, origin: VALID_ORIGIN },
    payload: {
      username: 'temp.staff',
      password: 'TempSecretPassword!99',
      role: 'scanner',
      active: true,
    },
  })
  assert.equal(tempRes.statusCode, 201)
  const tempId = (tempRes.json() as { id: string }).id

  const updRes = await app.inject({
    method: 'PATCH',
    url: `/api/admin/staff/${tempId}`,
    headers: { cookie: adminCookie, origin: VALID_ORIGIN },
    payload: { password: 'RotatedSecretPassword!88', role: 'admin' },
  })
  assert.equal(updRes.statusCode, 200)

  const delRes = await app.inject({
    method: 'DELETE',
    url: `/api/admin/staff/${tempId}`,
    headers: { cookie: adminCookie, origin: VALID_ORIGIN },
  })
  assert.equal(delRes.statusCode, 200)
  assert.deepEqual(delRes.json(), { ok: true, id: tempId })

  const createAudit = db.auditLogs.find((a) => a.action === 'staff.create' && a.entity_id === tempId)
  const updateAudit = db.auditLogs.find((a) => a.action === 'staff.update' && a.entity_id === tempId)
  const deleteAudit = db.auditLogs.find((a) => a.action === 'staff.delete' && a.entity_id === tempId)

  for (const row of [createAudit, updateAudit, deleteAudit]) {
    assert.ok(row, 'expected audit log row')
    assert.equal(row.actor, adminId)
    assert.equal(row.entity, 'staff')
    assert.equal(row.entity_id, tempId)
    assert.ok(row.ip)
    const serialized = JSON.stringify(row.meta ?? {})
    assert.equal(serialized.includes('TempSecretPassword!99'), false)
    assert.equal(serialized.includes('RotatedSecretPassword!88'), false)
    assert.equal(serialized.includes('password_hash'), false)
    assert.equal(serialized.includes('token'), false)
  }
  assert.equal(updateAudit?.meta?.passwordReset, true)
  assert.equal(updateAudit?.meta?.sessionsRevoked, true)
}

// --- Test 13: Case-insensitive duplicate username rejected ---
{
  const createGateOne = await app.inject({
    method: 'POST',
    url: '/api/admin/staff',
    headers: { cookie: adminCookie, origin: VALID_ORIGIN },
    payload: {
      username: 'GateOne',
      password: 'GateOnePassword!123',
      role: 'scanner',
    },
  })
  assert.equal(createGateOne.statusCode, 201)

  for (const dupName of ['gateone', 'GATEONE']) {
    const dupCreate = await app.inject({
      method: 'POST',
      url: '/api/admin/staff',
      headers: { cookie: adminCookie, origin: VALID_ORIGIN },
      payload: {
        username: dupName,
        password: 'AnotherPassword!123',
        role: 'scanner',
      },
    })
    assert.equal(dupCreate.statusCode, 409)
    assert.equal((dupCreate.json() as { error: string }).error, 'USERNAME_TAKEN')
  }

  const renameDup = await app.inject({
    method: 'PATCH',
    url: `/api/admin/staff/${scannerId}`,
    headers: { cookie: adminCookie, origin: VALID_ORIGIN },
    payload: { username: 'gAtEoNe' },
  })
  assert.equal(renameDup.statusCode, 409)
  assert.equal((renameDup.json() as { error: string }).error, 'USERNAME_TAKEN')
}

// --- Test 14: GET /api/orders/:id requires valid x-order-access-token (IDOR protection) ---
{
  const createRes = await app.inject({
    method: 'POST',
    url: '/api/orders',
    payload: {
      name: 'Priya Nair',
      email: 'priya@example.com',
      phone: '9876512345',
      items: [{ ticketTypeId: existingTierId, qty: 1 }],
    },
  })
  assert.equal(createRes.statusCode, 201, `expected 201, got ${createRes.statusCode}: ${createRes.body}`)
  assert.equal(createRes.headers['cache-control'], 'no-store')
  const created = createRes.json() as {
    orderId: string
    orderAccessToken: string
    razorpayOrderId: string
    amountPaise: number
  }
  assert.match(created.orderAccessToken, /^[0-9a-f]{64}$/, 'expected 32-byte hex access token')

  const storedOrder = db.orders.get(created.orderId)
  assert.ok(storedOrder, 'expected order row to be stored')
  const expectedHash = createHash('sha256').update(created.orderAccessToken).digest('hex')
  assert.equal(storedOrder.access_token_hash, expectedHash, 'only SHA-256 hash should be stored')
  assert.notEqual(storedOrder.access_token_hash, created.orderAccessToken, 'raw token must never be stored')
  assert.equal(createRes.body.includes(expectedHash), false, 'token hash must not appear in POST response')
  assert.equal(createRes.body.includes('access_token_hash'), false)

  // Simulate webhook confirming payment and issuing a ticket for this order
  storedOrder.status = 'paid'
  db.tickets.push({
    id: randomUUID(),
    order_id: created.orderId,
    ticket_type_id: existingTierId,
    code: 'BELSEC998877',
    holder_name: 'Priya Nair',
    status: 'valid',
    used_at: null,
    scanned_by: null,
    created_at: new Date().toISOString(),
  })

  // 1) No token header -> 404 ORDER_NOT_FOUND (no PII, no tickets, no hash)
  const noTokenRes = await app.inject({
    method: 'GET',
    url: `/api/orders/${created.orderId}`,
  })
  assert.equal(noTokenRes.statusCode, 404)
  assert.deepEqual(noTokenRes.json(), { error: 'ORDER_NOT_FOUND' })
  assert.equal(noTokenRes.body.includes('priya@example.com'), false)
  assert.equal(noTokenRes.body.includes('Priya Nair'), false)
  assert.equal(noTokenRes.body.includes('BELSEC998877'), false)
  assert.equal(noTokenRes.body.includes(expectedHash), false)

  // 2) Wrong token header -> 404 ORDER_NOT_FOUND (no PII, no tickets, no hash)
  const wrongTokenRes = await app.inject({
    method: 'GET',
    url: `/api/orders/${created.orderId}`,
    headers: { 'x-order-access-token': '0'.repeat(64) },
  })
  assert.equal(wrongTokenRes.statusCode, 404)
  assert.deepEqual(wrongTokenRes.json(), { error: 'ORDER_NOT_FOUND' })
  assert.equal(wrongTokenRes.body.includes('priya@example.com'), false)
  assert.equal(wrongTokenRes.body.includes('Priya Nair'), false)
  assert.equal(wrongTokenRes.body.includes('BELSEC998877'), false)
  assert.equal(wrongTokenRes.body.includes(expectedHash), false)

  // 3) Legacy order with null access_token_hash -> 404 ORDER_NOT_FOUND even with a header
  const legacyRes = await app.inject({
    method: 'GET',
    url: `/api/orders/${paidOrderWithTicketId}`,
    headers: { 'x-order-access-token': created.orderAccessToken },
  })
  assert.equal(legacyRes.statusCode, 404)
  assert.deepEqual(legacyRes.json(), { error: 'ORDER_NOT_FOUND' })

  // 4) Nonexistent order UUID -> identical 404 ORDER_NOT_FOUND (does not leak existence)
  const missingOrderRes = await app.inject({
    method: 'GET',
    url: `/api/orders/${randomUUID()}`,
    headers: { 'x-order-access-token': created.orderAccessToken },
  })
  assert.equal(missingOrderRes.statusCode, 404)
  assert.deepEqual(missingOrderRes.json(), { error: 'ORDER_NOT_FOUND' })

  // 5) Correct token header -> 200 with buyer + tickets, and token hash NEVER appears in response
  const okRes = await app.inject({
    method: 'GET',
    url: `/api/orders/${created.orderId}`,
    headers: { 'x-order-access-token': created.orderAccessToken },
  })
  assert.equal(okRes.statusCode, 200, `expected 200, got ${okRes.statusCode}: ${okRes.body}`)
  assert.equal(okRes.headers['cache-control'], 'no-store')
  const okBody = okRes.json() as {
    id: string
    status: string
    amountPaise: number
    holdExpiresAt: string
    buyer: { name: string; email: string }
    tickets: { code: string; ticketTypeId: string; status: string; ticketUrl: string }[]
  }
  assert.equal(okBody.id, created.orderId)
  assert.equal(okBody.status, 'paid')
  assert.deepEqual(okBody.buyer, { name: 'Priya Nair', email: 'priya@example.com' })
  assert.equal(okBody.tickets.length, 1)
  assert.equal(okBody.tickets[0]?.code, 'BELSEC998877')
  assert.equal(okBody.tickets[0]?.ticketUrl, 'https://www.belofficial.in/t/BELSEC998877')
  assert.equal(okRes.body.includes(expectedHash), false, 'token hash must never appear in GET response')
  assert.equal(okRes.body.includes('access_token_hash'), false)
  assert.equal(okRes.body.includes('accessTokenHash'), false)
}

// --- Test 15: CORS production hygiene (no localhost when NODE_ENV=production) ---
{
  const prodDefault = parseAllowedOrigins(undefined, 'production')
  assert.deepEqual(prodDefault, ['https://www.belofficial.in', 'https://belofficial.in'])

  const prodStripped = parseAllowedOrigins(
    'https://www.belofficial.in,http://localhost:5173,http://127.0.0.1:5173,https://belofficial.in',
    'production',
  )
  assert.deepEqual(prodStripped, ['https://www.belofficial.in', 'https://belofficial.in'])

  const prodOnlyLocal = parseAllowedOrigins('http://localhost:5173', 'production')
  assert.deepEqual(prodOnlyLocal, [])

  const devDefault = parseAllowedOrigins(undefined, 'development')
  assert.equal(devDefault.includes('http://localhost:5173'), true)

  const devExplicit = parseAllowedOrigins('https://www.belofficial.in,http://localhost:5173', 'development')
  assert.deepEqual(devExplicit, ['https://www.belofficial.in', 'http://localhost:5173'])
}

// --- Test 16: Staff email management via /api/admin/staff ---
{
  const createWithEmail = await app.inject({
    method: 'POST',
    url: '/api/admin/staff',
    headers: { cookie: adminCookie, origin: VALID_ORIGIN },
    payload: {
      username: 'reset.tester',
      email: 'reset.tester@belofficial.in',
      password: 'InitialStaffPass!123',
      role: 'scanner',
      active: true,
    },
  })
  assert.equal(createWithEmail.statusCode, 201, `expected 201, got ${createWithEmail.statusCode}: ${createWithEmail.body}`)
  const created = createWithEmail.json() as { id: string; username: string; email: string | null }
  assert.equal(created.email, 'reset.tester@belofficial.in')

  // Update email
  const patchEmail = await app.inject({
    method: 'PATCH',
    url: `/api/admin/staff/${created.id}`,
    headers: { cookie: adminCookie, origin: VALID_ORIGIN },
    payload: { email: 'updated.tester@belofficial.in' },
  })
  assert.equal(patchEmail.statusCode, 200)
  assert.equal((patchEmail.json() as { email: string | null }).email, 'updated.tester@belofficial.in')

  // List staff includes email
  const listRes = await app.inject({
    method: 'GET',
    url: '/api/admin/staff',
    headers: { cookie: adminCookie },
  })
  assert.equal(listRes.statusCode, 200)
  const listed = (listRes.json() as { id: string; email: string | null }[]).find((s) => s.id === created.id)
  assert.equal(listed?.email, 'updated.tester@belofficial.in')

  // Clear email with null
  const clearEmail = await app.inject({
    method: 'PATCH',
    url: `/api/admin/staff/${created.id}`,
    headers: { cookie: adminCookie, origin: VALID_ORIGIN },
    payload: { email: null },
  })
  assert.equal(clearEmail.statusCode, 200)
  assert.equal((clearEmail.json() as { email: string | null }).email, null)

  // Restore email for Test 17
  const restoreEmail = await app.inject({
    method: 'PATCH',
    url: `/api/admin/staff/${created.id}`,
    headers: { cookie: adminCookie, origin: VALID_ORIGIN },
    payload: { email: 'reset.tester@belofficial.in' },
  })
  assert.equal(restoreEmail.statusCode, 200)
}

// --- Test 17: Staff forgot-password & reset-password flow (single-use, hashed, 30m TTL, session revocation) ---
{
  // Log in as reset.tester so we have an active session to verify revocation
  const staffLogin = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    headers: { origin: VALID_ORIGIN },
    payload: { username: 'reset.tester', password: 'InitialStaffPass!123' },
  })
  assert.equal(staffLogin.statusCode, 200)
  const staffCookie = extractCookie(staffLogin.headers['set-cookie'])

  const beforeMe = await app.inject({
    method: 'GET',
    url: '/api/auth/me',
    headers: { cookie: staffCookie },
  })
  assert.equal(beforeMe.statusCode, 200)

  // 1) CSRF origin check enforced on forgot-password & reset-password
  const badForgotOrigin = await app.inject({
    method: 'POST',
    url: '/api/auth/forgot-password',
    headers: { origin: 'https://evil.example' },
    payload: { identifier: 'reset.tester' },
  })
  assert.equal(badForgotOrigin.statusCode, 403)
  assert.equal((badForgotOrigin.json() as { error: string }).error, 'INVALID_ORIGIN')

  const badResetOrigin = await app.inject({
    method: 'POST',
    url: '/api/auth/reset-password',
    headers: { origin: 'https://evil.example' },
    payload: { token: 'a'.repeat(64), password: 'BrandNewStrongPassword!99' },
  })
  assert.equal(badResetOrigin.statusCode, 403)
  assert.equal((badResetOrigin.json() as { error: string }).error, 'INVALID_ORIGIN')

  // 2) Unknown account returns identical generic 200 response and sends zero emails
  const countBefore = resetEmailsSent.length
  const unknownRes = await app.inject({
    method: 'POST',
    url: '/api/auth/forgot-password',
    headers: { origin: VALID_ORIGIN },
    payload: { identifier: 'nonexistent.user@belofficial.in' },
  })
  assert.equal(unknownRes.statusCode, 200)
  assert.equal(unknownRes.headers['cache-control'], 'no-store')
  assert.equal(resetEmailsSent.length, countBefore)

  // 3) Known active staff with email returns identical generic 200 and dispatches hashed single-use token
  const knownRes = await app.inject({
    method: 'POST',
    url: '/api/auth/forgot-password',
    headers: { origin: VALID_ORIGIN },
    payload: { identifier: 'RESET.TESTER@belofficial.in' },
  })
  assert.equal(knownRes.statusCode, 200)
  assert.equal(knownRes.headers['cache-control'], 'no-store')
  assert.deepEqual(knownRes.json(), unknownRes.json(), 'response must not reveal account existence')
  assert.equal(resetEmailsSent.length, countBefore + 1)

  const sentEmail = resetEmailsSent[resetEmailsSent.length - 1]!
  assert.equal(sentEmail.to, 'reset.tester@belofficial.in')
  const linkMatch = sentEmail.text.match(/https:\/\/www\.belofficial\.in\/#\/reset-password\?token=([0-9a-f]{64})/i)
  assert.ok(linkMatch, `expected reset link in email text, got: ${sentEmail.text}`)
  const rawToken = linkMatch[1]!
  const expectedTokenHash = createHash('sha256').update(rawToken).digest('hex')

  const staffRow = db.staff.find((s) => s.username === 'reset.tester')!
  assert.equal(staffRow.reset_token_hash, expectedTokenHash, 'only SHA-256 hash of reset token must be stored')
  assert.notEqual(staffRow.reset_token_hash, rawToken, 'raw reset token must never be stored')
  assert.ok(staffRow.reset_expires_at !== null)
  const ttlMs = staffRow.reset_expires_at - Date.now()
  assert.ok(ttlMs > 25 * 60_000 && ttlMs <= 30 * 60_000 + 5_000, `expected ~30m expiry, got ${ttlMs}ms`)

  // 4) Short password rejected
  const shortPassRes = await app.inject({
    method: 'POST',
    url: '/api/auth/reset-password',
    headers: { origin: VALID_ORIGIN },
    payload: { token: rawToken, password: 'short' },
  })
  assert.equal(shortPassRes.statusCode, 400)
  assert.equal((shortPassRes.json() as { error: string }).error, 'INVALID_BODY')

  // 5) Wrong token rejected
  const wrongTokenRes = await app.inject({
    method: 'POST',
    url: '/api/auth/reset-password',
    headers: { origin: VALID_ORIGIN },
    payload: { token: 'f'.repeat(64), password: 'BrandNewStrongPassword!99' },
  })
  assert.equal(wrongTokenRes.statusCode, 400)
  assert.equal((wrongTokenRes.json() as { error: string }).error, 'INVALID_OR_EXPIRED_TOKEN')

  // 6) Expired token rejected
  staffRow.reset_expires_at = Date.now() - 1000
  const expiredTokenRes = await app.inject({
    method: 'POST',
    url: '/api/auth/reset-password',
    headers: { origin: VALID_ORIGIN },
    payload: { token: rawToken, password: 'BrandNewStrongPassword!99' },
  })
  assert.equal(expiredTokenRes.statusCode, 400)
  assert.equal((expiredTokenRes.json() as { error: string }).error, 'INVALID_OR_EXPIRED_TOKEN')

  // Restore unexpired window for valid reset test
  staffRow.reset_expires_at = Date.now() + 20 * 60_000

  // 7) Valid token succeeds, clears reset columns, revokes all sessions, logs audit without secrets
  const validResetRes = await app.inject({
    method: 'POST',
    url: '/api/auth/reset-password',
    headers: { origin: VALID_ORIGIN },
    payload: { token: rawToken, password: 'BrandNewStrongPassword!99' },
  })
  assert.equal(validResetRes.statusCode, 200, `expected 200, got ${validResetRes.statusCode}: ${validResetRes.body}`)
  assert.equal(validResetRes.headers['cache-control'], 'no-store')
  assert.equal((validResetRes.json() as { ok: boolean }).ok, true)
  assert.equal(staffRow.reset_token_hash, null, 'reset_token_hash must be cleared after single use')
  assert.equal(staffRow.reset_expires_at, null, 'reset_expires_at must be cleared after single use')

  // Old session cookie MUST be invalidated
  const afterMe = await app.inject({
    method: 'GET',
    url: '/api/auth/me',
    headers: { cookie: staffCookie },
  })
  assert.equal(afterMe.statusCode, 401, 'existing staff sessions must be revoked on password reset')

  // Audit entry recorded without secrets
  const resetAudit = db.auditLogs.find((a) => a.action === 'staff.password_reset' && a.entity_id === staffRow.id)
  assert.ok(resetAudit, 'expected staff.password_reset audit log')
  const auditSerialized = JSON.stringify(resetAudit.meta ?? {})
  assert.equal(auditSerialized.includes('BrandNewStrongPassword!99'), false)
  assert.equal(auditSerialized.includes(rawToken), false)
  assert.equal(auditSerialized.includes(expectedTokenHash), false)

  // 8) Replaying the same token fails (single-use)
  const replayRes = await app.inject({
    method: 'POST',
    url: '/api/auth/reset-password',
    headers: { origin: VALID_ORIGIN },
    payload: { token: rawToken, password: 'AnotherStrongPassword!88' },
  })
  assert.equal(replayRes.statusCode, 400)
  assert.equal((replayRes.json() as { error: string }).error, 'INVALID_OR_EXPIRED_TOKEN')

  // 9) Old password rejected; new password logs in cleanly
  const oldLoginRes = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    headers: { origin: VALID_ORIGIN },
    payload: { username: 'reset.tester', password: 'InitialStaffPass!123' },
  })
  assert.equal(oldLoginRes.statusCode, 401)

  const newLoginRes = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    headers: { origin: VALID_ORIGIN },
    payload: { username: 'reset.tester', password: 'BrandNewStrongPassword!99' },
  })
  assert.equal(newLoginRes.statusCode, 200)
}

await app.close()
console.log('ALL ADMIN, EMAIL, RECOVERY, STAFF & SECURITY TESTS PASSED (17/17)')
