/**
 * Local in-process verification tests for Razorpay Checkout callback_url return
 * handling and client resume/polling logic.
 * Zero live DB connections, zero real Razorpay network calls.
 *
 * Run: cd server && npx tsx scripts/test-checkout-return.ts
 */
import assert from 'node:assert/strict'
import { createHmac, randomUUID } from 'node:crypto'
import type { QueryResult, QueryResultRow } from 'pg'

const TEST_KEY_SECRET = 'stub_key_secret'
const TEST_WEBHOOK_SECRET = 'stub_webhook_secret'

// Provide dummy env vars before importing modules that validate env at boot.
process.env.DATABASE_URL = 'postgresql://localhost:5432/bel_test'
process.env.RAZORPAY_KEY_ID = 'rzp_test_stub'
process.env.RAZORPAY_KEY_SECRET = TEST_KEY_SECRET
process.env.RAZORPAY_WEBHOOK_SECRET = TEST_WEBHOOK_SECRET
process.env.ADMIN_TOKEN = 'stub_admin_token'
process.env.PUBLIC_APP_URL = 'https://www.belofficial.in/'
process.env.ALLOWED_ORIGINS = 'https://www.belofficial.in,https://belofficial.in'

const salesOpen = process.argv.includes('--open')
if (salesOpen) process.env.TICKET_SALES_OPEN = 'true'
else delete process.env.TICKET_SALES_OPEN

const { default: Fastify } = await import('fastify')
const { orderRoutes } = await import('../src/routes/orders.js')
import type { DbQuery } from '../src/lib/auth.js'
import type { TxClient } from '../src/db.js'

// Dynamically import pure browser-safe helpers from client/src/lib/api.ts
// so server tsconfig (ES2023, no DOM lib) does not pull DOM files into tsc.
const clientApiPath = ['..', '..', 'client', 'src', 'lib', 'api.ts'].join('/')
const clientApiHref = new URL(clientApiPath, import.meta.url).href
const clientApi = (await import(clientApiHref)) as {
  ApiError: new (status: number, code: string, payload: unknown) => Error & {
    status: number
    code: string
  }
  buildRazorpayOptions: (
    order: {
      orderId: string
      orderAccessToken: string
      razorpayOrderId: string
      razorpayKeyId: string
      amountPaise: number
      currency: 'INR'
      holdExpiresAt: string
      prefill: { name: string; email: string; contact: string }
    },
    onSuccess: () => void,
    onDismiss: () => void,
  ) => Record<string, unknown>
  parseCheckoutReturn: (location: { pathname: string; search: string; hash: string }) => {
    isReturn: boolean
    orderId: string | null
    status: 'success' | 'failed' | null
  }
  resolveCheckoutCredentials: (
    parsedOrderId: string | null,
    stored: { orderId: string; orderAccessToken: string } | null,
  ) =>
    | { kind: 'resume'; orderId: string; orderAccessToken: string }
    | { kind: 'missing_session' }
    | { kind: 'token_mismatch' }
  saveCheckoutSession: (
    data: { orderId: string; orderAccessToken: string },
    storage?: { getItem: (k: string) => string | null; setItem: (k: string, v: string) => void; removeItem: (k: string) => void } | null,
  ) => void
  clearCheckoutSession: (
    storage?: { getItem: (k: string) => string | null; setItem: (k: string, v: string) => void; removeItem: (k: string) => void } | null,
  ) => void
  createOrderPoller: (handlers: {
    getOrder: (
      orderId: string,
      token: string,
    ) => Promise<{
      id: string
      status: 'held' | 'paid' | 'expired' | 'failed' | 'refund_pending' | 'refunded'
      amountPaise: number
      holdExpiresAt: string
      tickets: { code: string; status: string; ticketUrl: string }[]
    }>
    onPaid: (ticketCode: string) => void
    onTerminalError: (reason: 'expired' | 'failed' | 'refund' | 'not_found') => void
    onTimeout: () => void
    clearSession: () => void
    schedule: (fn: () => void, delayMs: number) => unknown
    cancelSchedule: (handle: unknown) => void
    intervalMs?: number
    maxAttempts?: number
  }) => { start: (orderId: string, token: string, maxAttemptsOverride?: number) => void; stop: () => void }
}

interface StubOrder {
  id: string
  status: string
  amount_paise: number
  hold_expires_at: string
  buyer_name: string
  buyer_email: string
  access_token_hash: string | null
  razorpay_order_id: string | null
}

const ordersById = new Map<string, StubOrder>()

const stubDb: DbQuery = {
  query: (async <T extends QueryResultRow = QueryResultRow>(
    text: string,
    params: unknown[] = [],
  ): Promise<QueryResult<T>> => {
    const sql = text.replace(/\s+/g, ' ').trim().toLowerCase()
    if (sql.startsWith('select id from orders where razorpay_order_id = $1')) {
      const rzpOrderId = String(params[0] ?? '')
      const hit = [...ordersById.values()].find((o) => o.razorpay_order_id === rzpOrderId)
      return {
        command: 'SELECT',
        rowCount: hit ? 1 : 0,
        oid: 0,
        fields: [],
        rows: hit ? ([{ id: hit.id }] as unknown as T[]) : [],
      }
    }
    throw new Error(`Unexpected SQL in test-checkout-return stub: ${sql}`)
  }) as DbQuery['query'],
}

const unusedTx = async <T>(_fn: (client: TxClient) => Promise<T>): Promise<T> => {
  throw new Error('Unexpected transaction in test-checkout-return')
}

const app = Fastify({ logger: false })
await app.register(orderRoutes, {
  prefix: '/api',
  db: stubDb,
  runInTransaction: unusedTx,
  createRazorpayOrder: async (input) => ({ id: `order_rzp_${input.receipt.slice(0, 8)}` }),
  publicAppUrl: 'https://www.belofficial.in',
})

const status = await app.inject({ method: 'GET', url: '/api/sales-status' })
assert.deepEqual(status.json(), { open: salesOpen })
assert.equal(status.headers['cache-control'], 'no-store')
const attempt = await app.inject({
  method: 'POST',
  url: '/api/orders',
  payload: salesOpen ? {} : {
    name: 'Test Buyer', phone: '9000000000', email: 'test@example.com',
    items: [{ ticketTypeId: randomUUID(), qty: 1 }],
  },
})
assert.equal(attempt.statusCode, salesOpen ? 400 : 403)
assert.equal(attempt.json().error, salesOpen ? 'INVALID_BODY' : 'SALES_CLOSED')
assert.equal((await app.inject({ method: 'GET', url: '/api/orders/' + randomUUID() })).statusCode, 404)
console.log('Sales gate passed', salesOpen ? 'enabled' : 'default closed')

const orderUuid = randomUUID()
const rzpOrderId = 'order_RzpReturnTest01'
const rzpPaymentId = 'pay_RzpReturnTest01'
const secretAccessToken = 'a'.repeat(64)

ordersById.set(orderUuid, {
  id: orderUuid,
  status: 'held',
  amount_paise: 99900,
  hold_expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
  buyer_name: 'Vikram Rao',
  buyer_email: 'vikram@example.com',
  access_token_hash: 'hash_placeholder',
  razorpay_order_id: rzpOrderId,
})

function signCheckout(rzpOrdId: string, rzpPayId: string, secret: string): string {
  return createHmac('sha256', secret).update(`${rzpOrdId}|${rzpPayId}`).digest('hex')
}

// --- Test 1: buildRazorpayOptions includes callback_url without redirect:true and keeps handler ---
{
  let successCalled = 0
  let dismissCalled = 0
  const options = clientApi.buildRazorpayOptions(
    {
      orderId: orderUuid,
      orderAccessToken: secretAccessToken,
      razorpayOrderId: rzpOrderId,
      razorpayKeyId: 'rzp_test_stub',
      amountPaise: 99900,
      currency: 'INR',
      holdExpiresAt: new Date().toISOString(),
      prefill: { name: 'Vikram Rao', email: 'vikram@example.com', contact: '9876543210' },
    },
    () => {
      successCalled += 1
    },
    () => {
      dismissCalled += 1
    },
  )

  assert.equal(options.callback_url, 'https://api.belofficial.in/api/checkout/return')
  assert.equal('redirect' in options, false, 'redirect: true must NOT be set')
  assert.equal(typeof options.handler, 'function')
  ;(options.handler as () => void)()
  assert.equal(successCalled, 1)
  ;((options.modal as { ondismiss: () => void }).ondismiss)()
  assert.equal(dismissCalled, 1)
}

// --- Test 2: Valid signature -> 302 redirect with order UUID + status=success, no secrets in URL ---
{
  const signature = signCheckout(rzpOrderId, rzpPaymentId, TEST_KEY_SECRET)
  const form = new URLSearchParams({
    razorpay_order_id: rzpOrderId,
    razorpay_payment_id: rzpPaymentId,
    razorpay_signature: signature,
  })

  const res = await app.inject({
    method: 'POST',
    url: '/api/checkout/return',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    payload: form.toString(),
  })

  assert.equal(res.statusCode, 302, `expected 302, got ${res.statusCode}: ${res.body}`)
  assert.equal(res.headers['cache-control'], 'no-store')
  const location = String(res.headers.location ?? '')
  assert.equal(location, `https://www.belofficial.in/#/checkout/return?order=${orderUuid}&status=success`)
  assert.equal(location.includes(signature), false, 'signature must not leak in redirect URL')
  assert.equal(location.includes(rzpPaymentId), false, 'payment id must not leak in redirect URL')
  assert.equal(location.includes(rzpOrderId), false, 'razorpay order id must not leak in redirect URL')
  assert.equal(location.includes(secretAccessToken), false, 'access token must not leak in redirect URL')
  assert.equal(
    ordersById.get(orderUuid)?.status,
    'held',
    'callback must NOT mark the order paid; webhook is sole source of truth',
  )
}

// --- Test 3: Invalid signature (wrong secret / webhook secret / tampered / missing) -> 401 ---
{
  const badSignatures = [
    signCheckout(rzpOrderId, rzpPaymentId, TEST_WEBHOOK_SECRET),
    signCheckout(rzpOrderId, rzpPaymentId, 'wrong_secret'),
    '0'.repeat(64),
    '',
  ]

  for (const badSig of badSignatures) {
    const form = new URLSearchParams({
      razorpay_order_id: rzpOrderId,
      razorpay_payment_id: rzpPaymentId,
    })
    if (badSig) form.set('razorpay_signature', badSig)

    const res = await app.inject({
      method: 'POST',
      url: '/api/checkout/return',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: form.toString(),
    })

    assert.equal(res.statusCode, 401, `expected 401 for bad signature "${badSig}", got ${res.statusCode}`)
    assert.equal(res.headers['cache-control'], 'no-store')
    assert.deepEqual(res.json(), { error: 'INVALID_SIGNATURE' })
  }
}

// --- Test 4: Failure payload -> 302 redirect with status=failed, no secrets in URL ---
{
  const failWithMetadata = new URLSearchParams({
    'error[code]': 'BAD_REQUEST_ERROR',
    'error[description]': 'Payment failed',
    'error[reason]': 'payment_failed',
    'error[metadata]': JSON.stringify({ order_id: rzpOrderId, payment_id: rzpPaymentId }),
  })

  const res1 = await app.inject({
    method: 'POST',
    url: '/api/checkout/return',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    payload: failWithMetadata.toString(),
  })

  assert.equal(res1.statusCode, 302)
  assert.equal(res1.headers['cache-control'], 'no-store')
  const loc1 = String(res1.headers.location ?? '')
  assert.equal(loc1, `https://www.belofficial.in/#/checkout/return?order=${orderUuid}&status=failed`)
  assert.equal(loc1.includes(rzpPaymentId), false)
  assert.equal(loc1.includes(rzpOrderId), false)

  // Failure without known order -> still redirects cleanly to status=failed
  const failNoOrder = new URLSearchParams({
    'error[code]': 'GATEWAY_ERROR',
    'error[description]': 'Bank cancelled',
  })

  const res2 = await app.inject({
    method: 'POST',
    url: '/api/checkout/return',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    payload: failNoOrder.toString(),
  })

  assert.equal(res2.statusCode, 302)
  assert.equal(res2.headers['cache-control'], 'no-store')
  assert.equal(res2.headers.location, 'https://www.belofficial.in/#/checkout/return?status=failed')
}

// --- Test 5: Client parseCheckoutReturn + resolveCheckoutCredentials ---
{
  const parsedOk = clientApi.parseCheckoutReturn({
    pathname: '/',
    search: '',
    hash: `#/checkout/return?order=${orderUuid}&status=success`,
  })
  assert.deepEqual(parsedOk, { isReturn: true, orderId: orderUuid, status: 'success' })

  const parsedFailed = clientApi.parseCheckoutReturn({
    pathname: '/checkout/return',
    search: `?order=${orderUuid}&status=failed`,
    hash: '',
  })
  assert.deepEqual(parsedFailed, { isReturn: true, orderId: orderUuid, status: 'failed' })

  const parsedInvalidOrder = clientApi.parseCheckoutReturn({
    pathname: '/',
    search: '',
    hash: '#/checkout/return?order=not-a-uuid&status=success',
  })
  assert.deepEqual(parsedInvalidOrder, { isReturn: true, orderId: null, status: 'success' })

  const nonReturn = clientApi.parseCheckoutReturn({
    pathname: '/',
    search: '',
    hash: '#/tickets?id=launch',
  })
  assert.deepEqual(nonReturn, { isReturn: false, orderId: null, status: null })

  assert.deepEqual(
    clientApi.resolveCheckoutCredentials(orderUuid, {
      orderId: orderUuid,
      orderAccessToken: secretAccessToken,
    }),
    { kind: 'resume', orderId: orderUuid, orderAccessToken: secretAccessToken },
  )
  assert.deepEqual(clientApi.resolveCheckoutCredentials(orderUuid, null), {
    kind: 'missing_session',
  })
  assert.deepEqual(
    clientApi.resolveCheckoutCredentials(orderUuid, {
      orderId: randomUUID(),
      orderAccessToken: secretAccessToken,
    }),
    { kind: 'token_mismatch' },
  )
}

// --- Test 6: Client resume/polling & in-page card handler navigation + terminal cleanup ---
{
  const makeStorage = () => {
    const map = new Map<string, string>()
    return {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => {
        map.set(k, v)
      },
      removeItem: (k: string) => {
        map.delete(k)
      },
      snapshot: () => map,
    }
  }

  // 6a: In-page card handler path -> held -> paid navigates to #/t/<CODE> & clears bel.checkout
  const storageA = makeStorage()
  clientApi.saveCheckoutSession({ orderId: orderUuid, orderAccessToken: secretAccessToken }, storageA)
  assert.ok(storageA.getItem('bel.checkout'))

  let pollCall = 0
  let navigatedHash: string | null = null
  const pendingTimers: (() => void)[] = []

  const pollerA = clientApi.createOrderPoller({
    getOrder: async (id, token) => {
      assert.equal(id, orderUuid)
      assert.equal(token, secretAccessToken)
      pollCall += 1
      if (pollCall === 1) {
        return {
          id: orderUuid,
          status: 'held',
          amountPaise: 99900,
          holdExpiresAt: new Date().toISOString(),
          tickets: [],
        }
      }
      return {
        id: orderUuid,
        status: 'paid',
        amountPaise: 99900,
        holdExpiresAt: new Date().toISOString(),
        tickets: [{ code: 'BELPASS778899', status: 'valid', ticketUrl: 'https://www.belofficial.in/t/BELPASS778899' }],
      }
    },
    onPaid: (code) => {
      navigatedHash = `#/t/${code}`
    },
    onTerminalError: () => {
      assert.fail('unexpected terminal error')
    },
    onTimeout: () => {
      assert.fail('unexpected timeout')
    },
    clearSession: () => clientApi.clearCheckoutSession(storageA),
    schedule: (fn) => {
      pendingTimers.push(fn)
      return pendingTimers.length
    },
    cancelSchedule: () => {},
    intervalMs: 10,
    maxAttempts: 5,
  })

  // Trigger via buildRazorpayOptions handler (card flow without redirect callback)
  const cardOptions = clientApi.buildRazorpayOptions(
    {
      orderId: orderUuid,
      orderAccessToken: secretAccessToken,
      razorpayOrderId: rzpOrderId,
      razorpayKeyId: 'rzp_test_stub',
      amountPaise: 99900,
      currency: 'INR',
      holdExpiresAt: new Date().toISOString(),
      prefill: { name: 'Vikram Rao', email: 'vikram@example.com', contact: '9876543210' },
    },
    () => pollerA.start(orderUuid, secretAccessToken),
    () => {},
  )
  ;(cardOptions.handler as () => void)()
  await new Promise((r) => setTimeout(r, 0))
  assert.equal(pollCall, 1)
  assert.equal(navigatedHash, null)
  assert.equal(pendingTimers.length, 1)

  pendingTimers.shift()!()
  await new Promise((r) => setTimeout(r, 0))
  assert.equal(pollCall, 2)
  assert.equal(navigatedHash, '#/t/BELPASS778899')
  assert.equal(storageA.getItem('bel.checkout'), null, 'bel.checkout must be cleared on paid')

  // 6b: 404 token mismatch stops immediately (1 attempt), clears session, surfaces not_found
  const storageB = makeStorage()
  clientApi.saveCheckoutSession({ orderId: orderUuid, orderAccessToken: secretAccessToken }, storageB)
  let attemptsB = 0
  let terminalReasonB: string | null = null
  const pollerB = clientApi.createOrderPoller({
    getOrder: async () => {
      attemptsB += 1
      throw new clientApi.ApiError(404, 'ORDER_NOT_FOUND', { error: 'ORDER_NOT_FOUND' })
    },
    onPaid: () => assert.fail('unexpected paid'),
    onTerminalError: (reason) => {
      terminalReasonB = reason
    },
    onTimeout: () => assert.fail('unexpected timeout'),
    clearSession: () => clientApi.clearCheckoutSession(storageB),
    schedule: () => assert.fail('404 must not schedule retries'),
    cancelSchedule: () => {},
  })

  pollerB.start(orderUuid, secretAccessToken)
  await new Promise((r) => setTimeout(r, 0))
  assert.equal(attemptsB, 1)
  assert.equal(terminalReasonB, 'not_found')
  assert.equal(storageB.getItem('bel.checkout'), null, 'bel.checkout must be cleared on 404')

  // 6c: Held order timeout (modal closed mid-payment) -> keeps bel.checkout for manual retry
  const storageC = makeStorage()
  clientApi.saveCheckoutSession({ orderId: orderUuid, orderAccessToken: secretAccessToken }, storageC)
  let timedOutC = false
  const pollerC = clientApi.createOrderPoller({
    getOrder: async () => ({
      id: orderUuid,
      status: 'held',
      amountPaise: 99900,
      holdExpiresAt: new Date().toISOString(),
      tickets: [],
    }),
    onPaid: () => assert.fail('unexpected paid'),
    onTerminalError: () => assert.fail('unexpected terminal error'),
    onTimeout: () => {
      timedOutC = true
    },
    clearSession: () => clientApi.clearCheckoutSession(storageC),
    schedule: () => 1,
    cancelSchedule: () => {},
    maxAttempts: 1,
  })
  pollerC.start(orderUuid, secretAccessToken)
  await new Promise((r) => setTimeout(r, 0))
  assert.equal(timedOutC, true)
  assert.ok(storageC.getItem('bel.checkout'), 'bel.checkout preserved on non-terminal held timeout')
}

await app.close()
console.log('ALL CHECKOUT RETURN & RESUME TESTS PASSED (6/6)')
