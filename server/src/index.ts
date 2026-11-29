import 'dotenv/config'
import Fastify from 'fastify'
import cors from '@fastify/cors'
import helmet from '@fastify/helmet'
import rateLimit from '@fastify/rate-limit'
import { env } from './env.js'
import { pool } from './db.js'
import { eventRoutes } from './routes/events.js'
import { orderRoutes } from './routes/orders.js'
import { webhookRoutes } from './routes/webhooks.js'
import { ticketRoutes } from './routes/tickets.js'
import { adminRoutes } from './routes/admin.js'
import { startExpiryJob } from './jobs/expiry.js'

const app = Fastify({
  logger: { level: process.env.LOG_LEVEL ?? 'info' },
  // Behind Railway/Cloudflare/Vercel, so client IPs come from X-Forwarded-For.
  trustProxy: true,
  bodyLimit: 256 * 1024,
})

await app.register(helmet)
await app.register(cors, {
  origin: env.allowedOrigins,
  credentials: true,
  methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
})

// Global ceiling. Individual routes tighten this further.
await app.register(rateLimit, {
  max: 300,
  timeWindow: '1 minute',
  allowList: [],
})

// Never leak stack traces or driver messages to the public.
app.setErrorHandler((error, request, reply) => {
  request.log.error(error)
  const err = error as { statusCode?: number; code?: string; message?: string }
  const statusCode = err.statusCode ?? 500
  if (statusCode < 500) {
    return reply.code(statusCode).send({ error: err.code ?? 'BAD_REQUEST', message: err.message })
  }
  return reply.code(500).send({ error: 'INTERNAL_ERROR' })
})

app.get('/health', async () => ({ ok: true, uptime: process.uptime() }))

await app.register(eventRoutes, { prefix: '/api' })
await app.register(orderRoutes, { prefix: '/api' })
await app.register(ticketRoutes, { prefix: '/api' })
await app.register(adminRoutes, { prefix: '/api' })
await app.register(webhookRoutes)

if (process.env.DISABLE_CRON !== '1') startExpiryJob()

const shutdown = async (signal: string) => {
  app.log.info(`${signal} received, shutting down`)
  await app.close()
  await pool.end()
  process.exit(0)
}
process.on('SIGTERM', () => void shutdown('SIGTERM'))
process.on('SIGINT', () => void shutdown('SIGINT'))

await app.listen({ port: env.port, host: '0.0.0.0' })
app.log.info(`BEL ticketing API listening on :${env.port}`)
