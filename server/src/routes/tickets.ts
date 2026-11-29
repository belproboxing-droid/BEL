import type { FastifyPluginAsync } from 'fastify'
import { pool } from '../db.js'

export const ticketRoutes: FastifyPluginAsync = async (app) => {
  /**
   * Public ticket view behind the emailed link: /t/<CODE>
   * Returns no PII beyond the holder name — a leaked URL must not leak an email.
   */
  app.get<{ Params: { code: string } }>('/t/:code', async (request, reply) => {
    const { rows } = await pool.query<{
      code: string
      status: string
      holder_name: string
      used_at: string | null
      ticket_name: string
      event_title: string
      venue: string
      city: string
      starts_at: string
      hero_image: string | null
    }>(
      `select t.code, t.status, t.holder_name, t.used_at,
              tt.name as ticket_name,
              e.title as event_title, e.venue, e.city, e.starts_at, e.hero_image
         from tickets t
         join ticket_types tt on tt.id = t.ticket_type_id
         join events e on e.id = tt.event_id
        where t.code = $1`,
      [request.params.code.toUpperCase()],
    )
    const ticket = rows[0]
    if (!ticket) return reply.code(404).send({ error: 'TICKET_NOT_FOUND' })

    reply.header('cache-control', 'no-store')
    return {
      code: ticket.code,
      status: ticket.status,
      holderName: ticket.holder_name,
      usedAt: ticket.used_at,
      ticketType: ticket.ticket_name,
      event: {
        title: ticket.event_title,
        venue: ticket.venue,
        city: ticket.city,
        startsAt: ticket.starts_at,
        heroImage: ticket.hero_image,
      },
    }
  })
}
