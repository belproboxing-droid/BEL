import type { FastifyPluginAsync } from 'fastify'
import { pool } from '../db.js'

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
  ticket_types: TicketTypeJson[]
}

interface TicketTypeJson {
  id: string
  name: string
  pricePaise: number
  remaining: number
  capacity: number
}

const CACHE_HEADER = 'public, s-maxage=10, stale-while-revalidate=30'

function eventsSql(filter: string): string {
  return `
    select
      e.id, e.slug, e.title, e.venue, e.city, e.starts_at, e.status, e.season, e.hero_image,
      coalesce(
        json_agg(
          json_build_object(
            'id', t.id,
            'name', t.name,
            'pricePaise', t.price_paise,
            'originalPricePaise', t.original_price_paise,
            'remaining', greatest(t.capacity - t.sold - t.held, 0),
            'capacity', t.capacity
          ) order by t.price_paise
        ) filter (where t.id is not null),
        '[]'
      ) as ticket_types
    from events e
    left join ticket_types t
           on t.event_id = e.id
          and t.active
          and (t.sale_start is null or t.sale_start <= now())
          and (t.sale_end   is null or t.sale_end   >= now())
    where e.status in ('on_sale', 'sold_out') ${filter}
    group by e.id
    order by e.starts_at asc
  `
}

function toApi(row: EventRow) {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    venue: row.venue,
    city: row.city,
    startsAt: row.starts_at,
    status: row.status,
    season: row.season,
    heroImage: row.hero_image,
    ticketTypes: row.ticket_types,
  }
}

export const eventRoutes: FastifyPluginAsync = async (app) => {
  /**
   * Public catalogue, CDN-cached for a few seconds. 1,000 concurrent browsers
   * collapsing onto one cached response is what keeps this cheap.
   * Availability is deliberately stale-tolerant: the authoritative capacity
   * check happens inside the order transaction.
   */
  app.get('/events', async (_request, reply) => {
    const { rows } = await pool.query<EventRow>(eventsSql(''))
    reply.header('cache-control', CACHE_HEADER)
    return rows.map(toApi)
  })

  app.get<{ Params: { slug: string } }>('/events/:slug', async (request, reply) => {
    const { rows } = await pool.query<EventRow>(eventsSql('and e.slug = $1'), [request.params.slug])
    const event = rows[0]
    if (!event) return reply.code(404).send({ error: 'EVENT_NOT_FOUND' })
    reply.header('cache-control', CACHE_HEADER)
    return toApi(event)
  })
}
