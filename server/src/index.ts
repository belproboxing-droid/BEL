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
import { authRoutes } from './routes/auth.js'
import { recoverRoutes } from './routes/recover.js'
import { startExpiryJob } from './jobs/expiry.js'

const app = Fastify({
  logger: { level: process.env.LOG_LEVEL ?? 'info' },
  // Trust only the configured proxy hop count (default 1) so clients cannot spoof X-Forwarded-For.
  // Fastify 5 disables bare numeric trustProxy, so enforce the hop bound via a trust function.
  trustProxy: env.trustProxyHops === 0 ? false : (_address, hop) => hop < env.trustProxyHops,
  bodyLimit: 256 * 1024,
})

await app.register(helmet)
await app.register(cors, {
  origin: env.allowedOrigins,
  credentials: true,
  methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
  maxAge: 86400,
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
await app.register(authRoutes, { prefix: '/api' })
await app.register(recoverRoutes, { prefix: '/api' })
await app.register(adminRoutes, { prefix: '/api' })
await app.register(webhookRoutes)

const expiryTimer = process.env.DISABLE_CRON !== '1' ? startExpiryJob() : null

let shuttingDown = false
const shutdown = async (signal: string) => {
  if (shuttingDown) return
  shuttingDown = true
  app.log.info(`${signal} received, shutting down`)
  if (expiryTimer) clearInterval(expiryTimer)
  try {
    await app.close()
    await pool.end()
    process.exit(0)
  } catch (error) {
    app.log.error(error, 'error during shutdown')
    process.exit(1)
  }
}
process.on('SIGTERM', () => void shutdown('SIGTERM'))
process.on('SIGINT', () => void shutdown('SIGINT'))

await app.listen({ port: env.port, host: '0.0.0.0' })
app.log.info(`BEL ticketing API listening on :${env.port}`)
