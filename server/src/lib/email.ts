import { pool } from '../db.js'
import { env } from '../env.js'
import type { DbQuery } from './auth.js'

const RESEND_API_URL = 'https://api.resend.com/emails'

export interface EmailSendOptions {
  db?: DbQuery
  fetchFn?: typeof fetch
  apiKey?: string
  emailFrom?: string
  publicAppUrl?: string
}

export interface EmailDeliveryResult {
  id: string
  orderId: string
  purpose: string
  status: 'sent' | 'failed'
  attempts: number
  providerId: string | null
  error: string | null
}

export interface TransactionalEmailInput {
  replyTo?: string
  idempotencyKey?: string
  to: string | string[]
  subject: string
  html: string
  text: string
}

export interface TransactionalEmailResult {
  ok: boolean
  providerId: string | null
  error: string | null
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function formatInr(paise: number): string {
  const rupees = paise / 100
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: paise % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(rupees)
}

function formatIstDate(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return new Intl.DateTimeFormat('en-IN', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
  }).format(date)
}

/**
 * Low-level Resend HTTP API sender. Never throws on missing key or HTTP error;
 * returns a structured result so callers decide how to surface/log errors.
 */
export async function sendTransactionalEmail(
  input: TransactionalEmailInput,
  opts: Pick<EmailSendOptions, 'fetchFn' | 'apiKey' | 'emailFrom'> & { signal?: AbortSignal } = {},
): Promise<TransactionalEmailResult> {
  const apiKey = opts.apiKey !== undefined ? opts.apiKey : env.resendApiKey
  const from = opts.emailFrom ?? env.emailFrom
  const fetchFn = opts.fetchFn ?? globalThis.fetch

  if (!apiKey || !apiKey.trim()) {
    return {
      ok: false,
      providerId: null,
      error: 'RESEND_API_KEY is not configured',
    }
  }

  const recipients = Array.isArray(input.to) ? input.to : [input.to]
  if (recipients.length === 0) {
    return {
      ok: false,
      providerId: null,
      error: 'No recipient email addresses provided',
    }
  }

  try {
    const response = await fetchFn(RESEND_API_URL, {
      method: 'POST',
      signal: opts.signal,
      headers: {
        ...(input.idempotencyKey ? { 'Idempotency-Key': input.idempotencyKey } : {}),
        authorization: `Bearer ${apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: recipients,
        reply_to: input.replyTo,
        subject: input.subject,
        html: input.html,
        text: input.text,
      }),
    })

    const rawBody = await response.text().catch(() => '')
    let parsed: { id?: string; message?: string; error?: string } | null = null
    try {
      parsed = rawBody ? (JSON.parse(rawBody) as { id?: string; message?: string; error?: string }) : null
    } catch {
      parsed = null
    }

    if (!response.ok) {
      const detail = parsed?.message ?? parsed?.error ?? `Resend HTTP ${response.status}`
      return {
        ok: false,
        providerId: null,
        error: String(detail).slice(0, 300),
      }
    }

    return {
      ok: true,
      providerId: typeof parsed?.id === 'string' ? parsed.id : null,
      error: null,
    }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Email network request failed'
    return {
      ok: false,
      providerId: null,
      error: message.slice(0, 300),
    }
  }
}

interface OrderEmailRow {
  id: string
  buyer_name: string
  buyer_email: string
  amount_paise: number
  status: string
}

interface TicketEmailRow {
  code: string
  holder_name: string
  ticket_type: string
  event_title: string
  venue: string
  city: string
  starts_at: string
}

/**
 * Send official pass links for a paid order via Resend.
 * Must NEVER be called inside an open DB transaction.
 * Upserts `email_deliveries` unique(order_id, purpose) BEFORE making the HTTP call.
 */
export async function sendTicketEmail(
  orderId: string,
  purpose = 'ticket',
  opts: EmailSendOptions = {},
): Promise<EmailDeliveryResult> {
  const db = opts.db ?? pool
  const publicAppUrl = (opts.publicAppUrl ?? env.publicAppUrl).replace(/\/+$/, '')

  const orderResult = await db.query<OrderEmailRow>(
    `select id, buyer_name, buyer_email, amount_paise, status
       from orders
      where id = $1`,
    [orderId],
  )
  const order = orderResult.rows[0]
  if (!order) {
    throw new Error('ORDER_NOT_FOUND')
  }

  const ticketsResult = await db.query<TicketEmailRow>(
    `select t.code, t.holder_name, tt.name as ticket_type,
            e.title as event_title, e.venue, e.city, e.starts_at
       from tickets t
       join ticket_types tt on tt.id = t.ticket_type_id
       join events e on e.id = tt.event_id
      where t.order_id = $1
      order by t.created_at asc`,
    [orderId],
  )
  const tickets = ticketsResult.rows
  if (tickets.length === 0) {
    throw new Error('NO_TICKETS_FOR_ORDER')
  }

  // Upsert delivery record BEFORE the HTTP call so every attempt is durably tracked.
  const deliveryUpsert = await db.query<{ id: string; attempts: number }>(
    `insert into email_deliveries (order_id, purpose, status, attempts, error)
     values ($1, $2, 'pending', 1, null)
     on conflict (order_id, purpose) do update
       set attempts = email_deliveries.attempts + 1,
           status = 'pending',
           error = null
     returning id, attempts`,
    [orderId, purpose],
  )
  const delivery = deliveryUpsert.rows[0]!

  const firstEvent = tickets[0]!
  const subject = `Your BEL Official Pass — ${firstEvent.event_title}`

  const ticketLinesText = tickets.map((t, idx) => {
    const url = `${publicAppUrl}/#/t/${t.code}`
    return `${idx + 1}. ${t.event_title} — ${t.ticket_type}\n   Holder: ${t.holder_name}\n   Venue: ${t.venue}, ${t.city}\n   When: ${formatIstDate(t.starts_at)} IST\n   Code: ${t.code}\n   Pass link: ${url}`
  })

  const text = [
    `Hi ${order.buyer_name},`,
    '',
    `Thank you for booking with Boxing Entertainment League (BEL).`,
    `Order total: ${formatInr(order.amount_paise)}`,
    '',
    'Your official digital pass link(s):',
    '',
    ...ticketLinesText,
    '',
    'Show the QR code on your pass link at the arena gate. Each code is single-use.',
    '',
    '— Boxing Entertainment League (BEL)',
  ].join('\n')

  const ticketCardsHtml = tickets
    .map((t) => {
      const url = `${publicAppUrl}/#/t/${encodeURIComponent(t.code)}`
      return `
        <div style="border:1px solid #C5A15A;background:#191816;padding:16px;margin:14px 0;">
          <div style="font-size:12px;letter-spacing:2px;text-transform:uppercase;color:#C5A15A;font-weight:bold;">
            ${escapeHtml(t.ticket_type)}
          </div>
          <div style="font-size:18px;font-weight:bold;color:#F2E9D7;margin-top:4px;">
            ${escapeHtml(t.event_title)}
          </div>
          <div style="font-size:13px;color:#A7A095;margin-top:6px;">
            ${escapeHtml(t.venue)}, ${escapeHtml(t.city)} &middot; ${escapeHtml(formatIstDate(t.starts_at))} IST
          </div>
          <div style="font-size:13px;color:#F2E9D7;margin-top:6px;">
            Holder: <strong>${escapeHtml(t.holder_name)}</strong> &middot; Code: <code style="color:#C5A15A;">${escapeHtml(t.code)}</code>
          </div>
          <div style="margin-top:14px;">
            <a href="${escapeHtml(url)}" style="display:inline-block;background:#C5A15A;color:#0B0B0A;text-decoration:none;font-weight:bold;padding:10px 18px;font-size:13px;letter-spacing:1px;text-transform:uppercase;">
              Open Official Pass &rarr;
            </a>
          </div>
        </div>
      `
    })
    .join('')

  const html = `
    <div style="background:#0B0B0A;color:#F2E9D7;font-family:Arial,Helvetica,sans-serif;padding:28px 20px;">
      <div style="max-width:560px;margin:0 auto;">
        <div style="font-size:11px;letter-spacing:3px;text-transform:uppercase;color:#C5A15A;font-weight:bold;">
          BOXING ENTERTAINMENT LEAGUE
        </div>
        <h1 style="margin:8px 0 4px;font-size:24px;color:#F2E9D7;">Your Official Pass Is Ready</h1>
        <p style="margin:0 0 16px;font-size:14px;color:#A7A095;">
          Hi ${escapeHtml(order.buyer_name)}, your payment of <strong style="color:#F2E9D7;">${escapeHtml(formatInr(order.amount_paise))}</strong> is confirmed.
        </p>
        ${ticketCardsHtml}
        <p style="margin-top:20px;font-size:12px;color:#A7A095;">
          Present the QR code from your pass link at the arena gate. Each ticket code is single-use.
          Lost this email later? Visit ${escapeHtml(publicAppUrl)}/#/recover with your mobile number.
        </p>
      </div>
    </div>
  `

  const sendResult = await sendTransactionalEmail(
    {
      to: order.buyer_email,
      subject,
      html,
      text,
    },
    opts,
  )

  if (sendResult.ok) {
    await db.query(
      `update email_deliveries
          set status = 'sent',
              provider_id = $2,
              error = null
        where id = $1`,
      [delivery.id, sendResult.providerId],
    )
    return {
      id: delivery.id,
      orderId,
      purpose,
      status: 'sent',
      attempts: delivery.attempts,
      providerId: sendResult.providerId,
      error: null,
    }
  }

  await db.query(
    `update email_deliveries
        set status = 'failed',
            error = $2
      where id = $1`,
    [delivery.id, sendResult.error],
  )
  return {
    id: delivery.id,
    orderId,
    purpose,
    status: 'failed',
    attempts: delivery.attempts,
    providerId: null,
    error: sendResult.error,
  }
}
