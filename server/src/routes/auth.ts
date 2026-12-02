import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import { pool, withTransaction, type TxClient } from '../db.js'
import { env } from '../env.js'
import {
  SESSION_COOKIE_NAME,
  buildClearSessionCookie,
  buildSessionCookie,
  generateSessionToken,
  getStaffFromRequest,
  hashPassword,
  hashSessionToken,
  isAllowedOrigin,
  parseCookies,
  verifyPassword,
  writeAuditLog,
  type DbQuery,
  type StaffRole,
} from '../lib/auth.js'
import {
  sendTransactionalEmail,
  type TransactionalEmailInput,
  type TransactionalEmailResult,
} from '../lib/email.js'

const LoginBody = z.object({
  username: z.string().trim().min(1).max(64),
  password: z.string().min(1).max(256),
})

const ForgotPasswordBody = z.object({
  identifier: z.string().trim().min(1).max(160),
})

const ResetPasswordBody = z.object({
  token: z.string().trim().min(1).max(256),
  password: z
    .string()
    .min(12, 'Password must be at least 12 characters')
    .max(256, 'Password must be at most 256 characters'),
})

const GENERIC_FORGOT_RESPONSE = {
  ok: true,
  message:
    'If an active staff account with an email address matches that username or email, a password reset link has been sent.',
} as const

const GENERIC_INVALID_RESET_MESSAGE =
  'Reset link is invalid or has expired. Please request a new password reset.'

// Constant dummy hash used when username is unknown so scrypt work stays consistent.
const DUMMY_PASSWORD_HASH =
  '00000000000000000000000000000000:' + '0'.repeat(128)

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export interface AuthRouteDeps {
  db?: DbQuery
  runInTransaction?: <T>(fn: (client: TxClient) => Promise<T>) => Promise<T>
  sendEmail?: (input: TransactionalEmailInput) => Promise<TransactionalEmailResult>
  generateResetToken?: () => string
  publicAppUrl?: string
}

export const authRoutes: FastifyPluginAsync<AuthRouteDeps> = async (app, opts) => {
  const db = opts.db ?? pool
  const runInTransaction = opts.runInTransaction ?? withTransaction
  const sendEmail = opts.sendEmail ?? ((input: TransactionalEmailInput) => sendTransactionalEmail(input))
  const generateResetToken = opts.generateResetToken ?? generateSessionToken
  const publicAppUrl = (opts.publicAppUrl ?? env.publicAppUrl).replace(/\/+$/, '')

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

  app.post(
    '/auth/forgot-password',
    {
      config: {
        rateLimit: { max: 5, timeWindow: '15 minutes' },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', 'no-store')
      if (!isAllowedOrigin(request)) {
        return reply.code(403).send({ error: 'INVALID_ORIGIN', message: 'Request origin is not allowed' })
      }

      const parsed = ForgotPasswordBody.safeParse(request.body)
      if (!parsed.success) {
        return reply.code(400).send({
          error: 'INVALID_BODY',
          message: 'Enter your staff username or email address.',
        })
      }

      const { identifier } = parsed.data
      const { rows } = await db.query<{
        id: string
        username: string
        email: string | null
      }>(
        `select id, username, email
           from staff
          where (lower(username) = lower($1) or lower(email) = lower($1))
            and active = true
            and email is not null
            and trim(email) <> ''
          limit 1`,
        [identifier],
      )

      const staff = rows[0]
      if (!staff || !staff.email) {
        return reply.code(200).send(GENERIC_FORGOT_RESPONSE)
      }

      const rawToken = generateResetToken()
      const tokenHash = hashSessionToken(rawToken)

      await db.query(
        `update staff
            set reset_token_hash = $1,
                reset_expires_at = now() + interval '30 minutes'
          where id = $2`,
        [tokenHash, staff.id],
      )

      const resetUrl = `${publicAppUrl}/#/reset-password?token=${encodeURIComponent(rawToken)}`
      const subject = 'BEL Staff Password Reset'
      const text = [
        `Hi ${staff.username},`,
        '',
        'A password reset was requested for your Boxing Entertainment League (BEL) staff account.',
        '',
        `Reset your password using this link (expires in 30 minutes, single-use):`,
        resetUrl,
        '',
        'If you did not request this reset, you can safely ignore this email — your password will not change.',
        '',
        '— Boxing Entertainment League (BEL)',
      ].join('\n')

      const html = `
        <div style="background:#0B0B0A;color:#F2E9D7;font-family:Arial,Helvetica,sans-serif;padding:28px 20px;">
          <div style="max-width:520px;margin:0 auto;border:1px solid #C5A15A;background:#191816;padding:24px;">
            <div style="font-size:11px;letter-spacing:3px;text-transform:uppercase;color:#C5A15A;font-weight:bold;">
              BOXING ENTERTAINMENT LEAGUE
            </div>
            <h1 style="margin:10px 0 8px;font-size:22px;color:#F2E9D7;">Staff Password Reset</h1>
            <p style="margin:0 0 18px;font-size:14px;color:#A7A095;">
              Hi <strong style="color:#F2E9D7;">${escapeHtml(staff.username)}</strong>, a password reset was requested for your BEL staff account.
            </p>
            <div style="margin:20px 0;">
              <a href="${escapeHtml(resetUrl)}" style="display:inline-block;background:#C5A15A;color:#0B0B0A;text-decoration:none;font-weight:bold;padding:12px 20px;font-size:13px;letter-spacing:1.5px;text-transform:uppercase;">
                Reset Password &rarr;
              </a>
            </div>
            <p style="margin:18px 0 0;font-size:12px;color:#A7A095;">
              This link expires in 30 minutes and can only be used once. If you did not request a reset, ignore this email.
            </p>
          </div>
        </div>
      `

      // Email dispatch runs strictly outside any DB transaction.
      try {
        const sent = await sendEmail({
          to: staff.email,
          subject,
          html,
          text,
        })
        if (!sent.ok) {
          request.log.warn({ staffId: staff.id, emailError: sent.error }, 'staff password reset email send failed')
        }
      } catch (err) {
        request.log.error({ err, staffId: staff.id }, 'staff password reset email dispatch threw')
      }

      return reply.code(200).send(GENERIC_FORGOT_RESPONSE)
    },
  )

  app.post(
    '/auth/reset-password',
    {
      config: {
        rateLimit: { max: 10, timeWindow: '15 minutes' },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', 'no-store')
      if (!isAllowedOrigin(request)) {
        return reply.code(403).send({ error: 'INVALID_ORIGIN', message: 'Request origin is not allowed' })
      }

      const parsed = ResetPasswordBody.safeParse(request.body)
      if (!parsed.success) {
        const passwordIssue = parsed.error.issues.find((i) => i.path[0] === 'password')
        if (passwordIssue) {
          return reply.code(400).send({ error: 'INVALID_BODY', message: passwordIssue.message })
        }
        return reply.code(400).send({
          error: 'INVALID_OR_EXPIRED_TOKEN',
          message: GENERIC_INVALID_RESET_MESSAGE,
        })
      }

      const { token, password } = parsed.data
      if (token.length < 32) {
        return reply.code(400).send({
          error: 'INVALID_OR_EXPIRED_TOKEN',
          message: GENERIC_INVALID_RESET_MESSAGE,
        })
      }

      const tokenHash = hashSessionToken(token)
      const passwordHash = await hashPassword(password)

      const resetStaff = await runInTransaction(async (tx) => {
        // Atomically consume the single-use reset token and update password_hash.
        const { rows } = await tx.query<{ id: string; username: string }>(
          `update staff
              set password_hash = $1,
                  reset_token_hash = null,
                  reset_expires_at = null
            where reset_token_hash = $2
              and reset_expires_at > now()
              and active = true
           returning id, username`,
          [passwordHash, tokenHash],
        )
        const updated = rows[0]
        if (!updated) return null

        await tx.query('delete from staff_sessions where staff_id = $1', [updated.id])

        await writeAuditLog(tx, {
          actorId: updated.id,
          action: 'staff.password_reset',
          entity: 'staff',
          entityId: updated.id,
          meta: {
            username: updated.username,
            sessionsRevoked: true,
          },
          ip: request.ip,
        })

        return updated
      })

      if (!resetStaff) {
        return reply.code(400).send({
          error: 'INVALID_OR_EXPIRED_TOKEN',
          message: GENERIC_INVALID_RESET_MESSAGE,
        })
      }

      reply.header('set-cookie', buildClearSessionCookie())
      return reply.code(200).send({
        ok: true,
        message: 'Password updated. All active sessions have been signed out — please sign in with your new password.',
      })
    },
  )
}
