import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import type { FastifyReply, FastifyRequest, preHandlerHookHandler } from 'fastify'
import { pool } from '../db.js'
import { env } from '../env.js'

const scryptAsync = promisify(scrypt)
const SCRYPT_KEYLEN = 64

export const SESSION_COOKIE_NAME = 'bel_session'
export const SESSION_TTL_SECONDS = 12 * 60 * 60 // 12 hours

export type StaffRole = 'admin' | 'scanner'

export interface StaffSessionUser {
  id: string
  username: string
  role: StaffRole
}

export type DbQuery = Pick<typeof pool, 'query'>

declare module 'fastify' {
  interface FastifyRequest {
    staff?: StaffSessionUser
  }
}

/** Hash a password with scrypt + 16-byte random salt, stored as `salt:hash`. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString('hex')
  const derived = (await scryptAsync(password, salt, SCRYPT_KEYLEN)) as Buffer
  return `${salt}:${derived.toString('hex')}`
}

/** Timing-safe verification against a `salt:hash` string produced by `hashPassword`. */
export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split(':')
  if (parts.length !== 2) return false
  const [salt, expectedHex] = parts
  if (!salt || !expectedHex || expectedHex.length % 2 !== 0) return false
  if (!/^[0-9a-f]+$/i.test(expectedHex)) return false

  const expected = Buffer.from(expectedHex, 'hex')
  if (expected.length === 0) return false

  const derived = (await scryptAsync(password, salt, expected.length)) as Buffer
  if (derived.length !== expected.length) return false
  return timingSafeEqual(derived, expected)
}

/** Generate a 32-byte cryptographically random session token (hex-encoded). */
export function generateSessionToken(): string {
  return randomBytes(32).toString('hex')
}

/** Store only the SHA-256 digest of session tokens in the database. */
export function hashSessionToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

/** Parse a Cookie request header into a key/value map without external packages. */
export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const result: Record<string, string> = {}
  if (!cookieHeader) return result
  for (const part of cookieHeader.split(';')) {
    const eqIndex = part.indexOf('=')
    if (eqIndex <= 0) continue
    const key = part.slice(0, eqIndex).trim()
    const val = part.slice(eqIndex + 1).trim()
    if (!key) continue
    try {
      result[key] = decodeURIComponent(val)
    } catch {
      result[key] = val
    }
  }
  return result
}

export function buildSessionCookie(token: string, isProd = process.env.NODE_ENV === 'production'): string {
  const attrs = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${SESSION_TTL_SECONDS}`,
  ]
  if (isProd) attrs.push('Secure')
  return attrs.join('; ')
}

export function buildClearSessionCookie(isProd = process.env.NODE_ENV === 'production'): string {
  const attrs = [
    `${SESSION_COOKIE_NAME}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
  ]
  if (isProd) attrs.push('Secure')
  return attrs.join('; ')
}

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

/**
 * CSRF protection for cookie-authenticated mutating requests.
 * Checks Origin (or Referer origin fallback) against `env.allowedOrigins`.
 */
export function isAllowedOrigin(request: FastifyRequest): boolean {
  const originHeader = request.headers.origin
  const origin = Array.isArray(originHeader) ? originHeader[0] : originHeader
  if (origin) {
    const normalized = origin.trim().replace(/\/+$/, '')
    return env.allowedOrigins.includes(normalized)
  }

  const refererHeader = request.headers.referer
  const referer = Array.isArray(refererHeader) ? refererHeader[0] : refererHeader
  if (referer) {
    try {
      const refOrigin = new URL(referer).origin
      return env.allowedOrigins.includes(refOrigin)
    } catch {
      return false
    }
  }

  const fetchSite = request.headers['sec-fetch-site']
  const site = Array.isArray(fetchSite) ? fetchSite[0] : fetchSite
  if (site && site !== 'same-origin' && site !== 'same-site' && site !== 'none') {
    return false
  }

  return true
}

/** Read `bel_session` cookie, hash it, and look up an active staff + unexpired session. */
export async function getStaffFromRequest(
  request: FastifyRequest,
  db: DbQuery = pool,
): Promise<StaffSessionUser | null> {
  const cookies = parseCookies(request.headers.cookie)
  const token = cookies[SESSION_COOKIE_NAME]
  if (!token || token.length < 16) return null

  const tokenHash = hashSessionToken(token)
  const { rows } = await db.query<{ id: string; username: string; role: StaffRole }>(
    `select s.id, s.username, s.role
       from staff_sessions ss
       join staff s on s.id = ss.staff_id
      where ss.token_hash = $1
        and ss.expires_at > now()
        and s.active = true`,
    [tokenHash],
  )
  const row = rows[0]
  if (!row) return null
  return { id: row.id, username: row.username, role: row.role }
}

/** Factory for role-checking preHandlers with an injectable DB (used in tests). */
export function createRequireRole(db: DbQuery = pool) {
  return function requireRoleWithDb(...roles: StaffRole[]): preHandlerHookHandler {
    return async (request: FastifyRequest, reply: FastifyReply) => {
      if (MUTATING_METHODS.has(request.method.toUpperCase()) && !isAllowedOrigin(request)) {
        return reply.code(403).send({ error: 'INVALID_ORIGIN', message: 'Request origin is not allowed' })
      }

      const staff = await getStaffFromRequest(request, db)
      if (!staff) {
        return reply.code(401).send({ error: 'UNAUTHORIZED', message: 'Authentication required' })
      }

      if (!roles.includes(staff.role)) {
        return reply.code(403).send({ error: 'FORBIDDEN', message: 'Insufficient permissions' })
      }

      request.staff = staff
    }
  }
}

/** Fastify preHandler enforcing cookie session + allowed origin on mutations + staff role. */
export const requireRole = createRequireRole(pool)

export interface AuditLogEntry {
  actorId: string
  action: string
  entity: string
  entityId: string | null
  meta?: Record<string, unknown> | null
  ip: string
}

/** Record an admin/staff mutation in `audit_log`. Caller must never pass secrets in `meta`. */
export async function writeAuditLog(db: DbQuery, entry: AuditLogEntry): Promise<void> {
  await db.query(
    `insert into audit_log (actor, action, entity, entity_id, meta, ip)
     values ($1, $2, $3, $4, $5::jsonb, $6)`,
    [
      entry.actorId,
      entry.action,
      entry.entity,
      entry.entityId,
      entry.meta ? JSON.stringify(entry.meta) : null,
      entry.ip,
    ],
  )
}
