import { createHash } from 'node:crypto'
import type { FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import { escapeHtml, sendTransactionalEmail } from '../lib/email.js'

const enquiry = z.object({
  name: z.string().trim().min(1).max(80).regex(/^[^\r\n]+$/),
  email: z.string().trim().max(254).email(),
  category: z.enum(['FRANCHISE', 'SPONSORSHIP', 'SCOUTING', 'MEDIA', 'VIP HOSPITALITY']),
  message: z.string().trim().min(1).max(1000),
  // Offscreen honeypot. Never acknowledge a rejected submission as sent.
  website: z.literal('').optional(),
}).strict()

export const contactRoutes: FastifyPluginAsync<{ fetchFn?: typeof fetch }> = async (app, opts) => {
  app.post('/contact', {
    bodyLimit: 12 * 1024,
    config: { rateLimit: { max: 5, timeWindow: '1 minute' } },
  }, async (request, reply) => {
    reply.header('cache-control', 'no-store')
    const parsed = enquiry.safeParse(request.body)
    if (!parsed.success) return reply.code(400).send({ error: 'INVALID_ENQUIRY' })

    const { name, email, category, message } = parsed.data
    const text = `Category: ${category}\nName: ${name}\nEmail: ${email}\n\n${message}`
    // Keep the same provider key on a retry even if the first response was lost.
    const digest = createHash('sha256').update(JSON.stringify([category, name, email, message])).digest('hex')
    const result = await sendTransactionalEmail({
      to: 'boxingentertainmentleague@gmail.com',
      replyTo: email,
      subject: `BEL Enquiry — ${category}`,
      text,
      html: `<p>${escapeHtml(text).replace(/\r?\n/g, '<br>')}</p>`,
      idempotencyKey: `bel-contact/${digest}`,
    }, {
      emailFrom: 'BEL Enquiries <contact@belofficial.in>',
      fetchFn: opts.fetchFn,
      signal: AbortSignal.timeout(10_000),
    })

    if (!result.ok || !result.providerId?.trim()) {
      request.log.warn('Contact email acceptance unconfirmed')
      return reply.code(502).send({ error: 'CONTACT_DELIVERY_FAILED' })
    }
    return reply.code(202).send({ accepted: true })
  })
}
