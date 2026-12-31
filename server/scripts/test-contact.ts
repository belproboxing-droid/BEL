import assert from 'node:assert/strict'
import Fastify from 'fastify'
import rateLimit from '@fastify/rate-limit'

Object.assign(process.env, {
  DATABASE_URL: 'postgresql://localhost/bel_test',
  RAZORPAY_KEY_ID: 'stub',
  RAZORPAY_KEY_SECRET: 'stub',
  RAZORPAY_WEBHOOK_SECRET: 'stub',
  RESEND_API_KEY: 'stub',
})
const { contactRoutes } = await import('../src/routes/contact.js')
const app = Fastify()
await app.register(rateLimit)
const deliveryKeys = new Set<string>()
let attempts = 0
let mode = 'success'
const visitor = {
  name: 'A & B', email: 'visitor@example.com', category: 'MEDIA',
  message: '<script>alert("test")</script>\nInterview request', website: '',
}
await app.register(contactRoutes, {
  prefix: '/api',
  fetchFn: async (url, init) => {
    attempts++
    assert.equal(url, 'https://api.resend.com/emails')
    const mail = JSON.parse(String(init?.body))
    assert.equal(mail.from, 'BEL Enquiries <contact@belofficial.in>')
    assert.deepEqual(mail.to, ['boxingentertainmentleague@gmail.com'])
    assert.equal(mail.reply_to, visitor.email)
    assert.equal(mail.subject, 'BEL Enquiry — MEDIA')
    assert.match(mail.html, /A &amp; B/)
    assert.match(mail.html, /&lt;script&gt;/)
    assert(!mail.html.includes('<script>'))
    assert(mail.text.includes(visitor.message))
    const key = new Headers(init?.headers).get('Idempotency-Key')
    assert(key && /^bel-contact\/[a-f0-9]{64}$/.test(key))
    if (mode === 'offline') throw new Error('offline')
    if (mode === 'failure') return Response.json({ message: 'private detail' }, { status: 503 })
    if (mode === 'missing-id') return Response.json({})
    deliveryKeys.add(key)
    return Response.json({ id: 'mock_message' })
  },
})
const submit = (changes: Record<string, unknown> = {}, ip = 1) =>
  app.inject({ method: 'POST', url: '/api/contact', remoteAddress: `192.0.2.${ip}`, payload: { ...visitor, ...changes } })
for (const [i, changes] of [
  { name: ' ' }, { name: 'a'.repeat(81) }, { email: undefined }, { email: 'bad' },
  { email: 'a@example.com\r\nBcc:b@example.com' }, { category: 'OTHER' },
  { message: '  ' }, { message: 'x'.repeat(1001) }, { website: 'bot' },
  { to: 'elsewhere@example.com' }, { replyTo: 'elsewhere@example.com' },
].entries()) assert.equal((await submit(changes, i + 10)).statusCode, 400)
assert.equal(attempts, 0)
for (mode of ['failure', 'offline', 'missing-id']) {
  const res = await submit({}, 2)
  assert.equal(res.statusCode, 502)
  assert.deepEqual(res.json(), { error: 'CONTACT_DELIVERY_FAILED' })
}
mode = 'success'
const retry = await submit({}, 2)
assert.equal(retry.statusCode, 202)
assert.deepEqual(retry.json(), { accepted: true })
for (let i = 0; i < 5; i++) assert.equal((await submit()).statusCode, 202)
assert.equal((await submit()).statusCode, 429)
assert.equal(attempts, 9)
assert.equal(deliveryKeys.size, 1)
assert.equal((await submit({ message: visitor.message + '!' }, 3)).statusCode, 202)
assert.equal(deliveryKeys.size, 2)
await app.close()
console.log('Mock contact validation, routing, escaping, retries, deduplication key and rate limit passed')
