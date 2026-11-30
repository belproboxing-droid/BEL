import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import { pool } from '../db.js'
import {
  SESSION_COOKIE_NAME,
  buildClearSessionCookie,
  buildSessionCookie,
  generateSessionToken,
  getStaffFromRequest,
  hashSessionToken,
  isAllowedOrigin,
  parseCookies,
  verifyPassword,
  type DbQuery,
  type StaffRole,
} from '../lib/auth.js'

const LoginBody = z.object({
  username: z.string().trim().min(1).max(64),
  password: z.string().min(1).max(256),
})

// Constant dummy hash used when username is unknown so scrypt work stays consistent.
const DUMMY_PASSWORD_HASH =
  '00000000000000000000000000000000:' + '0'.repeat(128)

export interface AuthRouteDeps {
  db?: DbQuery
}

export const authRoutes: FastifyPluginAsync<AuthRouteDeps> = async (app, opts) => {
  const db = opts.db ?? pool

  app.post(
    '/auth/login',
    {
      config: {
        rateLimit: { max: 10, timeWindow: '1 minute' },
      },
    },
    async (request, reply) => {
      if (!isAllowedOrigin(request)) {
        return reply.code(403).send({ error: 'INVALID_ORIGIN', message: 'Request origin is not allowed' })
      }

      const parsed = LoginBody.safeParse(request.body)
      if (!parsed.success) {
        return reply.code(400).send({ error: 'INVALID_BODY', message: 'Username and password are required' })
      }

      const { username, password } = parsed.data
      const { rows } = await db.query<{
        id: string
        username: string
        password_hash: string
        role: StaffRole
        active: boolean
      }>(
        `select id, username, password_hash, role, active
           from staff
          where lower(username) = lower($1)
          limit 1`,
        [username],
      )

      const staff = rows[0]
      if (!staff || !staff.active) {
        await verifyPassword(password, DUMMY_PASSWORD_HASH)
        return reply.code(401).send({ error: 'INVALID_CREDENTIALS', message: 'Invalid username or password' })
      }

      const valid = await verifyPassword(password, staff.password_hash)
      if (!valid) {
        return reply.code(401).send({ error: 'INVALID_CREDENTIALS', message: 'Invalid username or password' })
      }

      const token = generateSessionToken()
      const tokenHash = hashSessionToken(token)

      await db.query(
        `insert into staff_sessions (token_hash, staff_id, expires_at)
         values ($1, $2, now() + interval '12 hours')`,
        [tokenHash, staff.id],
      )

      reply.header('set-cookie', buildSessionCookie(token))
      reply.header('cache-control', 'no-store')
      return {
        id: staff.id,
        username: staff.username,
        role: staff.role,
      }
    },
  )

  app.post('/auth/logout', async (request, reply) => {
    if (!isAllowedOrigin(request)) {
      return reply.code(403).send({ error: 'INVALID_ORIGIN', message: 'Request origin is not allowed' })
    }

    const cookies = parseCookies(request.headers.cookie)
    const token = cookies[SESSION_COOKIE_NAME]
    if (token) {
      const tokenHash = hashSessionToken(token)
      await db.query(`delete from staff_sessions where token_hash = $1`, [tokenHash])
    }

    reply.header('set-cookie', buildClearSessionCookie())
    reply.header('cache-control', 'no-store')
    return { ok: true }
  })

  app.get('/auth/me', async (request, reply) => {
    const staff = await getStaffFromRequest(request, db)
    reply.header('cache-control', 'no-store')
    if (!staff) {
      return reply.code(401).send({ error: 'UNAUTHORIZED', message: 'Not signed in' })
    }
    return staff
  })
}
