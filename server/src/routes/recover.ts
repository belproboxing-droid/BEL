import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import { pool } from '../db.js'
import { env } from '../env.js'
import type { DbQuery } from '../lib/auth.js'
import { sendTransactionalEmail, type TransactionalEmailInput, type TransactionalEmailResult } from '../lib/email.js'

const PHONE_REGEX = /^[6-9]\d{9}$/

const EmailField = z.string().trim().toLowerCase().email().max(160)

const RequestOtpBody = z.object({
  phone: z.string().trim().regex(PHONE_REGEX, 'Enter a valid 10-digit Indian mobile number'),
  email: EmailField,
})

const VerifyOtpBody = z.object({
  phone: z.string().trim().regex(PHONE_REGEX),
  email: EmailField,
  otp: z.string().trim().regex(/^\d{6}$/),
})

const MAX_REQUESTS_PER_HOUR = 3
const MAX_VERIFY_ATTEMPTS = 5

const GENERIC_REQUEST_RESPONSE = {
  ok: true,
  message:
    'If passes exist for this mobile number and email, a 6-digit verification code has been sent to that email address.',
} as const

const GENERIC_INVALID_OTP_MESSAGE = 'Invalid or expired verification code. Please check your email or request a new code.'

export interface RecoverRouteDeps {
  db?: DbQuery
  sendEmail?: (input: TransactionalEmailInput) => Promise<TransactionalEmailResult>
  generateOtp?: () => string
  publicAppUrl?: string
}

function hashOtp(phone: string, email: string, otp: string): string {
  const salt = randomBytes(16).toString('hex')
  const digest = createHmac('sha256', salt).update(`${phone}:${email}:${otp}`).digest('hex')
  return `${salt}:${digest}`
}

function verifyOtpHash(phone: string, email: string, otp: string, storedHash: string): boolean {
  const parts = storedHash.split(':')
  if (parts.length !== 2) return false
  const [salt, expectedHex] = parts
  if (!salt || !expectedHex || expectedHex.length % 2 !== 0) return false
  if (!/^[0-9a-f]+$/i.test(expectedHex)) return false

  const expected = Buffer.from(expectedHex, 'hex')
  const actual = createHmac('sha256', salt).update(`${phone}:${email}:${otp}`).digest()
  if (actual.length !== expected.length) return false
  return timingSafeEqual(actual, expected)
}

export const recoverRoutes: FastifyPluginAsync<RecoverRouteDeps> = async (app, opts) => {
  const db = opts.db ?? pool
  const sendEmail = opts.sendEmail ?? ((input: TransactionalEmailInput) => sendTransactionalEmail(input))
  const generateOtp = opts.generateOtp ?? (() => String(randomInt(100_000, 1_000_000)))
  const publicAppUrl = (opts.publicAppUrl ?? env.publicAppUrl).replace(/\/+$/, '')

  app.post(
    '/recover/request',
    {
      config: {
        rateLimit: { max: 10, timeWindow: '1 minute' },
      },
    },
    async (request, reply) => {
      const parsed = RequestOtpBody.safeParse(request.body)
      if (!parsed.success) {
        return reply.code(400).send({
          error: 'INVALID_PHONE',
          message: 'Enter a valid 10-digit Indian mobile number.',
        })
      }

      const { phone, email } = parsed.data
      reply.header('cache-control', 'no-store')

      // Enforce max 3 OTP requests per phone per hour without leaking whether the phone exists.
      const rateCheck = await db.query<{ cnt: number }>(
        `select count(*)::int as cnt
           from recovery_otps
          where (phone = $1 or email = $2)
            and created_at > now() - interval '1 hour'`,
        [phone, email],
      )
      if ((rateCheck.rows[0]?.cnt ?? 0) >= MAX_REQUESTS_PER_HOUR) {
        return reply.code(200).send(GENERIC_REQUEST_RESPONSE)
      }

      // OTP is bound to the (phone, email) pair so a third party who merely
      // reuses someone's phone number at checkout cannot receive their code.
      const emailRows = await db.query<{ email: string }>(
        `select distinct lower(trim(buyer_email)) as email
           from orders
          where buyer_phone = $1
            and lower(trim(buyer_email)) = $2
            and status = 'paid'`,
        [phone, email],
      )
      const emails = emailRows.rows.map((r) => r.email).filter(Boolean)
      if (emails.length === 0) {
        return reply.code(200).send(GENERIC_REQUEST_RESPONSE)
      }

      const otp = generateOtp()
      const codeHash = hashOtp(phone, email, otp)

      await db.query(
        `insert into recovery_otps (phone, email, code_hash, expires_at)
         values ($1, $2, $3, now() + interval '10 minutes')`,
        [phone, email, codeHash],
      )

      const subject = 'Your BEL Pass Recovery Code'
      const text = [
        'Boxing Entertainment League (BEL) — Ticket Recovery',
        '',
        `Your 6-digit verification code is: ${otp}`,
        '',
        'This code expires in 10 minutes and can only be used once.',
        'If you did not request this code, you can safely ignore this email.',
      ].join('\n')

      const html = `
        <div style="background:#0B0B0A;color:#F2E9D7;font-family:Arial,Helvetica,sans-serif;padding:28px 20px;">
          <div style="max-width:480px;margin:0 auto;border:1px solid #C5A15A;background:#191816;padding:24px;">
            <div style="font-size:11px;letter-spacing:3px;text-transform:uppercase;color:#C5A15A;font-weight:bold;">
              BOXING ENTERTAINMENT LEAGUE
            </div>
            <h1 style="margin:10px 0 8px;font-size:22px;color:#F2E9D7;">Pass Recovery Code</h1>
            <p style="margin:0 0 18px;font-size:14px;color:#A7A095;">
              Enter the 6-digit verification code below to access your official BEL passes.
            </p>
            <div style="background:#0B0B0A;border:1px solid #C5A15A;padding:16px;text-align:center;font-family:monospace;font-size:32px;letter-spacing:8px;font-weight:bold;color:#C5A15A;">
              ${otp}
            </div>
            <p style="margin:18px 0 0;font-size:12px;color:#A7A095;">
              This code expires in 10 minutes and can only be used once. If you did not request it, ignore this email.
            </p>
          </div>
        </div>
      `

      for (const email of emails) {
        try {
          const sent = await sendEmail({ to: email, subject, html, text })
          if (!sent.ok) {
            request.log.warn({ emailError: sent.error }, 'recovery OTP email send failed')
          }
        } catch (err) {
          request.log.error({ err }, 'recovery OTP email dispatch threw')
        }
      }

      return reply.code(200).send(GENERIC_REQUEST_RESPONSE)
    },
  )

  app.post(
    '/recover/verify',
    {
      config: {
        rateLimit: { max: 15, timeWindow: '1 minute' },
      },
    },
    async (request, reply) => {
      reply.header('cache-control', 'no-store')

      const parsed = VerifyOtpBody.safeParse(request.body)
      if (!parsed.success) {
        return reply.code(400).send({
          error: 'INVALID_OR_EXPIRED_OTP',
          message: GENERIC_INVALID_OTP_MESSAGE,
        })
      }

      const { phone, email, otp } = parsed.data

      const otpResult = await db.query<{
        id: string
        code_hash: string
        attempts: number
      }>(
        `select id, code_hash, attempts
           from recovery_otps
          where phone = $1
            and email = $2
            and consumed_at is null
            and expires_at > now()
          order by created_at desc
          limit 1`,
        [phone, email],
      )

      const otpRow = otpResult.rows[0]
      if (!otpRow || otpRow.attempts >= MAX_VERIFY_ATTEMPTS) {
        return reply.code(400).send({
          error: 'INVALID_OR_EXPIRED_OTP',
          message: GENERIC_INVALID_OTP_MESSAGE,
        })
      }

      // Atomically claim one attempt BEFORE comparing, so parallel guesses
      // cannot exceed MAX_VERIFY_ATTEMPTS (no read-then-write race).
      const claimed = await db.query<{ id: string }>(
        `update recovery_otps
            set attempts = attempts + 1
          where id = $1
            and consumed_at is null
            and expires_at > now()
            and attempts < $2
         returning id`,
        [otpRow.id, MAX_VERIFY_ATTEMPTS],
      )
      if (claimed.rowCount === 0) {
        return reply.code(400).send({
          error: 'INVALID_OR_EXPIRED_OTP',
          message: GENERIC_INVALID_OTP_MESSAGE,
        })
      }

      const matches = verifyOtpHash(phone, email, otp, otpRow.code_hash)
      if (!matches) {
        return reply.code(400).send({
          error: 'INVALID_OR_EXPIRED_OTP',
          message: GENERIC_INVALID_OTP_MESSAGE,
        })
      }

      // Atomically consume the OTP so concurrent or repeated submissions fail.
      const consumed = await db.query<{ id: string }>(
        `update recovery_otps
            set consumed_at = now()
          where id = $1
            and consumed_at is null
            and expires_at > now()
         returning id`,
        [otpRow.id],
      )
      if (consumed.rowCount === 0) {
        return reply.code(400).send({
          error: 'INVALID_OR_EXPIRED_OTP',
          message: GENERIC_INVALID_OTP_MESSAGE,
        })
      }

      const ticketsResult = await db.query<{
        code: string
        status: string
        holder_name: string
        ticket_type: string
        event_title: string
        venue: string
        city: string
        starts_at: string
      }>(
        `select t.code, t.status, t.holder_name, tt.name as ticket_type,
                e.title as event_title, e.venue, e.city, e.starts_at
           from tickets t
           join orders o on o.id = t.order_id
           join ticket_types tt on tt.id = t.ticket_type_id
           join events e on e.id = tt.event_id
          where o.buyer_phone = $1
            and lower(trim(o.buyer_email)) = $2
            and o.status = 'paid'
          order by e.starts_at asc, t.created_at asc`,
        [phone, email],
      )

      return {
        tickets: ticketsResult.rows.map((t) => ({
          code: t.code,
          url: `${publicAppUrl}/#/t/${t.code}`,
          eventTitle: t.event_title,
          venue: t.venue,
          city: t.city,
          startsAt: t.starts_at,
          status: t.status,
          ticketType: t.ticket_type,
          holderName: t.holder_name,
        })),
      }
    },
  )
}
