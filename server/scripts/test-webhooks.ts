/**
 * Local in-process webhook verification test (no real keys, no Razorpay network calls, no live DB).
 * Run: cd server && npx tsx scripts/test-webhooks.ts
 */
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import type { QueryResult, QueryResultRow } from 'pg'

const TEST_WEBHOOK_SECRET = 'test_webhook_secret_local_only'

// Provide dummy env vars before importing modules that validate env at boot.
process.env.DATABASE_URL = 'postgresql://localhost:5432/bel_test'
process.env.RAZORPAY_KEY_ID = 'rzp_test_stub'
process.env.RAZORPAY_KEY_SECRET = 'stub_key_secret'
process.env.RAZORPAY_WEBHOOK_SECRET = TEST_WEBHOOK_SECRET
process.env.ADMIN_TOKEN = 'stub_admin_token'
process.env.PUBLIC_APP_URL = 'https://www.belofficial.in/'
process.env.HOLD_MINUTES = '10'
process.env.PG_POOL_MAX = '5'
process.env.TRUST_PROXY_HOPS = '1'

const { default: Fastify } = await import('fastify')
const { webhookRoutes } = await import('../src/routes/webhooks.js')
const { env } = await import('../src/env.js')
import type { TxClient } from '../src/db.js'

// Quick sanity checks for A3 env normalization & defaults.
assert.equal(env.publicAppUrl, 'https://www.belofficial.in', 'PUBLIC_APP_URL trailing slash stripped')
assert.ok(env.allowedOrigins.includes('https://belofficial.in'), 'apex origin included by default')
assert.equal(env.trustProxyHops, 1)

interface OrderRecord {
  id: string
  status: 'held' | 'paid' | 'expired' | 'failed' | 'refund_pending' | 'refunded'
  buyer_name: string
  amount_paise: number
  razorpay_order_id: string
  razorpay_payment_id: string | null
  paid_at: string | null
}

interface OrderItemRecord {
  order_id: string
  ticket_type_id: string
  qty: number
}

interface TicketTypeRecord {
  id: string
  capacity: number
  sold: number
  held: number
}

interface TicketRecord {
  order_id: string
  ticket_type_id: string
  code: string
  holder_name: string
}

interface DbSnapshot {
  paymentEvents: Map<string, { id: string; type: string }>
  orders: Map<string, OrderRecord>
  ticketTypes: Map<string, TicketTypeRecord>
  tickets: TicketRecord[]
}

class InMemoryDb {
  paymentEvents = new Map<string, { id: string; type: string }>()
  orders = new Map<string, OrderRecord>()
  orderItems: OrderItemRecord[] = []
  ticketTypes = new Map<string, TicketTypeRecord>()
  tickets: TicketRecord[] = []
  failNextConfirmSelect = false

  private cloneState(): DbSnapshot {
    return {
      paymentEvents: new Map(this.paymentEvents),
      orders: new Map([...this.orders.entries()].map(([k, v]) => [k, { ...v }])),
      ticketTypes: new Map([...this.ticketTypes.entries()].map(([k, v]) => [k, { ...v }])),
      tickets: this.tickets.map((t) => ({ ...t })),
    }
  }

  private restoreState(snap: DbSnapshot): void {
    this.paymentEvents = snap.paymentEvents
    this.orders = snap.orders
    this.ticketTypes = snap.ticketTypes
    this.tickets = snap.tickets
  }

  private result<T extends QueryResultRow>(rows: T[], rowCount = rows.length): QueryResult<T> {
    return {
      command: 'SQL',
      oid: 0,
      fields: [],
      rows,
      rowCount,
    }
  }

  private execQuery<T extends QueryResultRow>(
    text: string,
    params: unknown[] = [],
    savepoints?: Map<string, DbSnapshot>,
  ): QueryResult<T> {
    const sql = text.replace(/\s+/g, ' ').trim().toLowerCase()

    if (sql.startsWith('savepoint ')) {
      const name = sql.slice('savepoint '.length)
      savepoints?.set(name, this.cloneState())
      return this.result<T>([])
    }
    if (sql.startsWith('rollback to savepoint ')) {
      const name = sql.slice('rollback to savepoint '.length)
      const snap = savepoints?.get(name)
      if (snap) this.restoreState(snap)
      return this.result<T>([])
    }
    if (sql.startsWith('release savepoint ')) {
      const name = sql.slice('release savepoint '.length)
      savepoints?.delete(name)
      return this.result<T>([])
    }

    if (sql.startsWith('insert into payment_events')) {
      assert.ok(savepoints, 'event receipt must share the confirmation transaction')
      const id = params[0] as string
      const type = params[1] as string
      if (!id || !type) throw new Error('null value in column violates not-null constraint')
      if (this.paymentEvents.has(id)) return this.result<T>([], 0)
      this.paymentEvents.set(id, { id, type })
      return this.result<T>([{ id } as unknown as T], 1)
    }

    if (sql.startsWith('select id, status, buyer_name, amount_paise from orders')) {
      if (this.failNextConfirmSelect) {
        this.failNextConfirmSelect = false
        throw new Error('simulated transient DB failure before refund')
      }
      const rzpOrderId = params[0] as string
      const found = [...this.orders.values()].find((o) => o.razorpay_order_id === rzpOrderId)
      return this.result<T>(found ? ([{ ...found }] as unknown as T[]) : [])
    }

    if (sql.startsWith('select ticket_type_id, qty from order_items')) {
      const orderId = params[0] as string
      const rows = this.orderItems
        .filter((i) => i.order_id === orderId)
        .sort((a, b) => a.ticket_type_id.localeCompare(b.ticket_type_id))
        .map((i) => ({ ticket_type_id: i.ticket_type_id, qty: i.qty }))
      return this.result<T>(rows as unknown as T[])
    }

    if (sql.startsWith('update ticket_types set sold = sold + $2, held = greatest(held - $2, 0)')) {
      const id = params[0] as string
      const qty = params[1] as number
      const tt = this.ticketTypes.get(id)
      if (!tt || tt.sold + qty > tt.capacity) return this.result<T>([], 0)
      tt.sold += qty
      tt.held = Math.max(tt.held - qty, 0)
      return this.result<T>([{ id } as unknown as T], 1)
    }

    if (sql.startsWith('update ticket_types set sold = sold + $2 where id = $1')) {
      const id = params[0] as string
      const qty = params[1] as number
      const tt = this.ticketTypes.get(id)
      if (!tt || tt.capacity - tt.sold - tt.held < qty) return this.result<T>([], 0)
      tt.sold += qty
      return this.result<T>([{ id } as unknown as T], 1)
    }

    if (sql.startsWith('update ticket_types set held = greatest(held - $2, 0)')) {
      const id = params[0] as string
      const qty = params[1] as number
      const tt = this.ticketTypes.get(id)
      if (!tt) return this.result<T>([], 0)
      tt.held = Math.max(tt.held - qty, 0)
      return this.result<T>([], 1)
    }

    if (sql.startsWith('insert into tickets')) {
      const orderId = params[0] as string
      const ticketTypeId = params[1] as string
      const codes = params[2] as string[]
      const holderName = params[3] as string
      for (const code of codes) {
        this.tickets.push({ order_id: orderId, ticket_type_id: ticketTypeId, code, holder_name: holderName })
      }
      return this.result<T>([], codes.length)
    }

    if (sql.startsWith("update orders set status = 'refund_pending'")) {
      const id = params[0] as string
      const paymentId = params[1] as string
      const order = this.orders.get(id)
      if (!order) return this.result<T>([], 0)
      order.status = 'refund_pending'
      order.razorpay_payment_id = paymentId
      return this.result<T>([], 1)
    }

    if (sql.startsWith("update orders set status = 'paid'")) {
      const id = params[0] as string
      const paymentId = params[1] as string
      const order = this.orders.get(id)
      if (!order) return this.result<T>([], 0)
      order.status = 'paid'
      order.razorpay_payment_id = paymentId
      order.paid_at = new Date().toISOString()
      return this.result<T>([], 1)
    }

    if (sql.startsWith("update orders set status = 'refunded'")) {
      const id = params[0] as string
      const order = this.orders.get(id)
      if (!order || order.status !== 'refund_pending') return this.result<T>([], 0)
      order.status = 'refunded'
      return this.result<T>([], 1)
    }

    throw new Error(`Unhandled SQL in test stub: ${text}`)
  }

  query = async <T extends QueryResultRow = QueryResultRow>(
    text: string,
    params?: unknown[],
  ): Promise<QueryResult<T>> => {
    return this.execQuery<T>(text, params)
  }

  runInTransaction = async <T>(fn: (client: TxClient) => Promise<T>): Promise<T> => {
    const before = this.cloneState()
    const savepoints = new Map<string, DbSnapshot>()
    const txClient = {
      query: async <R extends QueryResultRow = QueryResultRow>(text: string, params?: unknown[]) =>
        this.execQuery<R>(text, params, savepoints),
    } as unknown as TxClient

    try {
      return await fn(txClient)
    } catch (error) {
      this.restoreState(before)
      throw error
    }
  }
}

function sign(rawBody: string): string {
  return createHmac('sha256', TEST_WEBHOOK_SECRET).update(rawBody).digest('hex')
}

function makePayload(overrides: {
  event?: string
  orderId: string
  paymentId: string
  amount: number
  currency?: string
  status?: string
}): string {
  return JSON.stringify({
    entity: 'event',
    event: overrides.event ?? 'payment.captured',
    payload: {
      payment: {
        entity: {
          id: overrides.paymentId,
          order_id: overrides.orderId,
          amount: overrides.amount,
          currency: overrides.currency ?? 'INR',
          status: overrides.status ?? 'captured',
        },
      },
    },
  })
}

const db = new InMemoryDb()

// Seed test data:
// 1. Normal held order (qty 2 @ 49900 paise = 99800 paise)
db.ticketTypes.set('tt-available', { id: 'tt-available', capacity: 10, sold: 0, held: 2 })
db.orders.set('ord-1', {
  id: 'ord-1',
  status: 'held',
  buyer_name: 'Arjun',
  amount_paise: 99800,
  razorpay_order_id: 'order_rzp_1',
  razorpay_payment_id: null,
  paid_at: null,
})
db.orderItems.push({ order_id: 'ord-1', ticket_type_id: 'tt-available', qty: 2 })

// 2. Expired order whose tier is now completely sold out
db.ticketTypes.set('tt-soldout', { id: 'tt-soldout', capacity: 5, sold: 5, held: 0 })
db.orders.set('ord-soldout', {
  id: 'ord-soldout',
  status: 'expired',
  buyer_name: 'Meera',
  amount_paise: 49900,
  razorpay_order_id: 'order_rzp_soldout',
  razorpay_payment_id: null,
  paid_at: null,
})
db.orderItems.push({ order_id: 'ord-soldout', ticket_type_id: 'tt-soldout', qty: 1 })

// 3. Held order for transient-DB-failure retry test
db.ticketTypes.set('tt-retry', { id: 'tt-retry', capacity: 10, sold: 0, held: 1 })
db.orders.set('ord-retry', {
  id: 'ord-retry',
  status: 'held',
  buyer_name: 'Karthik',
  amount_paise: 49900,
  razorpay_order_id: 'order_rzp_retry',
  razorpay_payment_id: null,
  paid_at: null,
})
db.orderItems.push({ order_id: 'ord-retry', ticket_type_id: 'tt-retry', qty: 1 })

// 4. Sold-out expired order for refund-API-failure test
db.orders.set('ord-refund-fail', {
  id: 'ord-refund-fail',
  status: 'expired',
  buyer_name: 'Priya',
  amount_paise: 49900,
  razorpay_order_id: 'order_rzp_refund_fail',
  razorpay_payment_id: null,
  paid_at: null,
})
db.orderItems.push({ order_id: 'ord-refund-fail', ticket_type_id: 'tt-soldout', qty: 1 })

const refundCalls: { paymentId: string; amountPaise: number; reason: string; statusBeforeCall: string }[] = []
let failNextRefund = false

const app = Fastify({ logger: false })
await app.register(webhookRoutes, {
  db: { query: db.query as unknown as typeof import('../src/db.js').pool.query },
  runInTransaction: db.runInTransaction,
  refundInFull: async (paymentId, amountPaise, reason) => {
    const matchingOrder = [...db.orders.values()].find((o) => o.razorpay_payment_id === paymentId)
    const statusBeforeCall = matchingOrder?.status ?? 'MISSING'
    refundCalls.push({ paymentId, amountPaise, reason, statusBeforeCall })
    if (failNextRefund) {
      failNextRefund = false
      throw new Error('simulated Razorpay refund 503')
    }
  },
})

// --- Test 1: S1 missing x-razorpay-event-id rejected with 400 ---
{
  const body = makePayload({ orderId: 'order_rzp_1', paymentId: 'pay_1', amount: 99800 })
  const res = await app.inject({
    method: 'POST',
    url: '/webhooks/razorpay',
    headers: {
      'content-type': 'application/json',
      'x-razorpay-signature': sign(body),
    },
    payload: body,
  })
  assert.equal(res.statusCode, 400)
  assert.deepEqual(res.json(), { error: 'MISSING_EVENT_ID' })
  assert.equal(db.paymentEvents.size, 0)
}

// --- Test 2: S5 payment mismatch (wrong amount / currency / status) => 200, no tickets ---
{
  for (const [idx, bad] of [
    { amount: 100, currency: 'INR', status: 'captured' },
    { amount: 99800, currency: 'USD', status: 'captured' },
    { amount: 99800, currency: 'INR', status: 'authorized' },
  ].entries()) {
    const body = makePayload({
      orderId: 'order_rzp_1',
      paymentId: `pay_bad_${idx}`,
      ...bad,
    })
    const res = await app.inject({
      method: 'POST',
      url: '/webhooks/razorpay',
      headers: {
        'content-type': 'application/json',
        'x-razorpay-signature': sign(body),
        'x-razorpay-event-id': `evt_bad_${idx}`,
      },
      payload: body,
    })
    assert.equal(res.statusCode, 200)
    assert.deepEqual(res.json(), { ok: true, outcome: 'payment_mismatch' })
  }
  assert.equal(db.orders.get('ord-1')?.status, 'held')
  assert.equal(db.tickets.filter((t) => t.order_id === 'ord-1').length, 0)
}

// --- Test 3: S1 + S2 first valid webhook confirms; second identical POST is a duplicate ---
{
  const body = makePayload({ orderId: 'order_rzp_1', paymentId: 'pay_ok_1', amount: 99800 })
  const headers = {
    'content-type': 'application/json',
    'x-razorpay-signature': sign(body),
    'x-razorpay-event-id': 'evt_confirm_1',
  }

  const first = await app.inject({ method: 'POST', url: '/webhooks/razorpay', headers, payload: body })
  assert.equal(first.statusCode, 200)
  assert.deepEqual(first.json(), { ok: true, outcome: 'confirmed' })
  assert.equal(db.orders.get('ord-1')?.status, 'paid')
  assert.equal(db.tickets.filter((t) => t.order_id === 'ord-1').length, 2)
  assert.equal(db.ticketTypes.get('tt-available')?.sold, 2)
  assert.equal(db.ticketTypes.get('tt-available')?.held, 0)

  const second = await app.inject({ method: 'POST', url: '/webhooks/razorpay', headers, payload: body })
  assert.equal(second.statusCode, 200)
  assert.deepEqual(second.json(), { ok: true, duplicate: true })
  assert.equal(db.tickets.filter((t) => t.order_id === 'ord-1').length, 2, 'no duplicate tickets')
}

// --- Test 4: S2 sold-out payment persists refund_pending BEFORE Razorpay call, refunds once ---
{
  const body = makePayload({ orderId: 'order_rzp_soldout', paymentId: 'pay_soldout_1', amount: 49900 })
  const headers = {
    'content-type': 'application/json',
    'x-razorpay-signature': sign(body),
    'x-razorpay-event-id': 'evt_soldout_1',
  }

  const first = await app.inject({ method: 'POST', url: '/webhooks/razorpay', headers, payload: body })
  assert.equal(first.statusCode, 200)
  assert.deepEqual(first.json(), { ok: true, outcome: 'refunded_sold_out' })
  assert.equal(refundCalls.length, 1)
  assert.equal(
    refundCalls[0]?.statusBeforeCall,
    'refund_pending',
    'refund_pending must be persisted BEFORE calling Razorpay',
  )
  assert.equal(db.orders.get('ord-soldout')?.status, 'refunded')
  assert.equal(db.tickets.filter((t) => t.order_id === 'ord-soldout').length, 0)

  // Retry exact same event -> duplicate, no second refund
  const retrySame = await app.inject({ method: 'POST', url: '/webhooks/razorpay', headers, payload: body })
  assert.equal(retrySame.statusCode, 200)
  assert.deepEqual(retrySame.json(), { ok: true, duplicate: true })
  assert.equal(refundCalls.length, 1)

  // Distinct concurrent/follow-up event (e.g. order.paid) -> already_refunding, no second refund, no tickets
  const secondEventBody = makePayload({
    event: 'order.paid',
    orderId: 'order_rzp_soldout',
    paymentId: 'pay_soldout_1',
    amount: 49900,
  })
  const retryOtherEvent = await app.inject({
    method: 'POST',
    url: '/webhooks/razorpay',
    headers: {
      'content-type': 'application/json',
      'x-razorpay-signature': sign(secondEventBody),
      'x-razorpay-event-id': 'evt_soldout_order_paid',
    },
    payload: secondEventBody,
  })
  assert.equal(retryOtherEvent.statusCode, 200)
  assert.deepEqual(retryOtherEvent.json(), { ok: true, outcome: 'already_refunding' })
  assert.equal(refundCalls.length, 1)
  assert.equal(db.tickets.filter((t) => t.order_id === 'ord-soldout').length, 0)
}

// --- Test 5: S2 failure BEFORE refund releases payment_events so retry really retries ---
{
  db.failNextConfirmSelect = true
  const body = makePayload({ orderId: 'order_rzp_retry', paymentId: 'pay_retry_1', amount: 49900 })
  const headers = {
    'content-type': 'application/json',
    'x-razorpay-signature': sign(body),
    'x-razorpay-event-id': 'evt_retry_1',
  }

  const failed = await app.inject({ method: 'POST', url: '/webhooks/razorpay', headers, payload: body })
  assert.equal(failed.statusCode, 500)
  assert.equal(db.paymentEvents.has('evt_retry_1'), false, 'payment_events row released on pre-refund error')

  const retried = await app.inject({ method: 'POST', url: '/webhooks/razorpay', headers, payload: body })
  assert.equal(retried.statusCode, 200)
  assert.deepEqual(retried.json(), { ok: true, outcome: 'confirmed' })
  assert.equal(db.orders.get('ord-retry')?.status, 'paid')
}

// --- Test 6: S2 Razorpay refund failure keeps refund_pending & payment_events (never double-refunds) ---
{
  failNextRefund = true
  const beforeCount = refundCalls.length
  const body = makePayload({
    orderId: 'order_rzp_refund_fail',
    paymentId: 'pay_refund_fail_1',
    amount: 49900,
  })
  const headers = {
    'content-type': 'application/json',
    'x-razorpay-signature': sign(body),
    'x-razorpay-event-id': 'evt_refund_fail_1',
  }

  const failed = await app.inject({ method: 'POST', url: '/webhooks/razorpay', headers, payload: body })
  assert.equal(failed.statusCode, 500)
  assert.equal(db.orders.get('ord-refund-fail')?.status, 'refund_pending')
  assert.equal(db.paymentEvents.has('evt_refund_fail_1'), true, 'payment_events kept once refund attempted')
  assert.equal(refundCalls.length, beforeCount + 1)

  const retry = await app.inject({ method: 'POST', url: '/webhooks/razorpay', headers, payload: body })
  assert.equal(retry.statusCode, 200)
  assert.deepEqual(retry.json(), { ok: true, duplicate: true })
  assert.equal(refundCalls.length, beforeCount + 1, 'retry must not double-refund')
}

await app.close()
console.log('ALL WEBHOOK TESTS PASSED (6/6)')
