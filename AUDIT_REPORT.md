# Full Codebase Audit Report — BEL (Boxing Entertainment League)

**Audit scope:** Read-only full-codebase audit of `/home/iron_stark/Projects/BEL` (`client/`, `server/`, `server/db/`, config, and docs) covering areas `A*`, `S*`, `C*`, `P*`, and `X*`.  
**Total findings:** 25 (`2 CRITICAL`, `9 HIGH`, `10 MEDIUM`, `4 LOW`, `0 NIT`).

---

## 1. Verdict

**DO NOT SHIP.** Even after Razorpay live keys are plugged in, the payment pipeline cannot complete a single real purchase: `server/src/routes/webhooks.ts` reads the idempotency key from `payload.id` (which does not exist in Razorpay webhook JSON bodies; Razorpay sends it in the `X-Razorpay-Event-Id` HTTP header), causing 100% of real Razorpay webhooks to crash with a Postgres `NOT NULL` violation (`500`) after the customer has already been charged. Compounding this, the client checkout flow in `TicketsPage.tsx` is still a local fake-reservation banner (`setBookingSuccess(true)`), `expireHolds()` permanently leaks held capacity whenever two or more orders for the same ticket type expire in the same minute, and the sold-out auto-refund path can either swallow failed refunds or issue valid tickets alongside a full refund when `payment.captured` and `order.paid` race. Fix the webhook idempotency/refund state machine, the expiry aggregation SQL, and the real checkout wiring before opening sales.

---

## 2. Findings Table

| ID | Severity | Location | Summary |
|---|---|---|---|
| **S1** | `CRITICAL` | `server/src/routes/webhooks.ts:122-127` | Webhook idempotency inserts nonexistent `payload.id` (`NULL`) instead of `x-razorpay-event-id` header, crashing 100% of real Razorpay webhooks |
| **S2** | `CRITICAL` | `server/src/routes/webhooks.ts:82-93, 151-156` | Sold-out refund path leaks `payment_events` on refund failure (permanent money loss) and races `payment.captured` vs `order.paid` (duplicate refund or free tickets + full refund) |
| **S3** | `HIGH` | `server/src/jobs/expiry.ts:21-28` | `UPDATE ticket_types ... FROM order_items` without `GROUP BY` drops all but one expired order's qty per tier, permanently leaking `held` capacity |
| **C1** | `HIGH` | `client/src/pages/TicketsPage.tsx:1718-1770` | Checkout is unwired: `BOOK THIS PASS →` sets local `bookingSuccess` and claims pass is "locked in" without calling `createOrder` or `openRazorpay` |
| **A1** | `HIGH` | `server/src/routes/orders.ts:167`, `client/src/lib/api.ts:1` | Missing `vercel.json` breaks path-based `ticketUrl` (`/t/<code>` returns 404 on Vercel) and leaves unset `VITE_API_URL` falling back to `http://localhost:3001` |
| **A2** | `HIGH` | `server/src/index.ts:18` | `trustProxy: true` trusts arbitrary client-supplied `X-Forwarded-For` headers, enabling trivial bypass of all rate limits including `/orders` and `/admin/*` |
| **S4** | `HIGH` | `server/src/routes/orders.ts:112-122` | Failed `razorpay.orders.create()` or `razorpay_order_id` update leaves committed holds locked for `HOLD_MINUTES` with no compensating release |
| **S5** | `HIGH` | `server/src/routes/webhooks.ts:23-79, 142-150` | `confirmOrder` never verifies `payment.amount === order.amount_paise`, `currency === 'INR'`, or `payment.status === 'captured'` |
| **S6** | `HIGH` | `server/src/routes/orders.ts:69-76` | `POST /api/orders` never checks `events.status = 'on_sale'`, permitting purchases on `draft`, `closed`, or `sold_out` events |
| **S7** | `HIGH` | `server/src/db.ts:9-17` | Missing `pool.on('error')` handler crashes the entire Node.js process on any idle Supavisor/Postgres disconnect |
| **P1** | `HIGH` | `client/src/lib/api.ts:87-90`, `server/src/index.ts:23-27` | Sending `content-type: application/json` on `GET` requests forces uncached CORS `OPTIONS` preflights on every cross-origin catalogue/ticket fetch |
| **S8** | `MEDIUM` | `server/src/routes/orders.ts:52-58, 92-98` | Duplicate `ticketTypeId` merging runs after Zod's `qty <= 10` check, crashing at `order_items` CHECK (`500`) instead of `400` |
| **S9** | `MEDIUM` | `server/src/routes/orders.ts:137-147`, `server/src/routes/admin.ts:91-92` | Unvalidated UUID `:id` on `GET /api/orders/:id` and unvalidated `?limit=` on `GET /api/admin/orders` throw unhandled Postgres `500`s |
| **A3** | `MEDIUM` | `server/src/env.ts:8, 14-19`, `server/src/db.ts:11` | Unvalidated numeric env vars (`NaN`/non-positive `HOLD_MINUTES`, `PORT`, `PG_POOL_MAX`), whitespace-only secrets accepted, and trailing-slash `PUBLIC_APP_URL` hazard |
| **S10** | `MEDIUM` | `server/db/schema.sql:14, 27, 43`, `server/src/routes/admin.ts:83` | `ALTER TABLE` migration omits `original_price_paise >= price_paise` check; `events.status` lacks CHECK; `admin/sales` uses 32-bit int revenue math off current price |
| **C2** | `MEDIUM` | `client/src/pages/ScanPage.tsx:153-169, 186-196, 211-212, 259-299` | Scanner cooldown starts before API response (slow 4G triggers instant false `ALREADY_USED`), unmount during `scanner.start()` leaks camera, bad-length QR fails silently |
| **C3** | `MEDIUM` | `client/src/App.tsx:35, 39`, `client/src/pages/TicketPage.tsx:21, 25`, `client/src/pages/ScanPage.tsx:46` | Unwrapped `decodeURIComponent()` crashes React mount or scan handler on malformed `%` URLs/QRs |
| **C4** | `MEDIUM` | `client/src/components/UpcomingEvents.tsx:380-388`, `Tickets.tsx:6-12`, `Contact.tsx:10` | Home page contradicts live DB: Season 2 blocked as "Coming Soon", Season 1 prices/VIP copy hardcoded, and Contact form fakes submission |
| **P2** | `MEDIUM` | `server/src/index.ts:30-34`, `orders.ts:40`, `admin.ts:33`, `events.ts:25` | In-memory per-IP rate limits choke shared CGNAT/arena Wi-Fi users and break across multi-instance deploys; `/api/events` CDN header has no cache on direct Railway hits |
| **P3** | `MEDIUM` | `server/src/db.ts:15-16` | Startup `statement_timeout` / `idle_in_transaction_session_timeout` options are incompatible/unreliable with Supabase Supavisor Transaction Pooler (port 6543) |
| **X1** | `MEDIUM` | `client/src/lib/api.ts:21`, `client/src/pages/TicketsPage.tsx:26, 317, 323-325, 476-511, 1251` | Hardcoded 2-season types, slug regex, and fallback (`season === 2 ? 2 : 1`) silently misfile Season 3+ events into Season 1 |
| **P4** | `LOW` | `client/src/App.tsx:15-16`, `client/index.html:48`, `client/public/board.png` | `TicketsPage`/`TicketPage` eagerly bundled onto every route, 9 render-blocking Google Fonts (unused `Figtree`), and unused 1.5 MB `public/board.png` shipped in `dist/` |
| **S11** | `LOW` | `server/src/index.ts:55-64`, `server/db/schema.sql:110-121`, `server/src/db.ts:41` | Expiry interval never cleared on shutdown, non-idempotent shutdown handler, `audit_log` never written, and unused `isUniqueViolation` |
| **A4** | `LOW` | `server/README.md:46, 58-64, 102, 108, 110` | Stale/broken ops docs (`npm run start -- src/jobs/expiry.ts` starts API server instead of cron; recommends dual webhook subscription; stale TODOs) |
| **C5** | `LOW` | `client/src/pages/TicketsPage.tsx:327-332, 523, 539, 586-588, 1671` | `formatPaiseToInr` drops trailing zero (`₹499.5`), selection deep-links pick sold-out Chennai, and pass label hardcodes `ticketTypes[0]?.name` |

---

## 3. Full Findings

### `S1` — Webhook idempotency reads nonexistent `payload.id`, crashing 100% of real Razorpay webhooks
- **Severity:** `CRITICAL`
- **Location:** `server/src/routes/webhooks.ts:122-127` (`webhookRoutes`) and `server/src/lib/razorpay.ts:32-38` (`RazorpayWebhookPayload`)
- **Evidence:**
  ```ts
  // server/src/lib/razorpay.ts:32-35
  export interface RazorpayWebhookPayload {
    id: string
    event: string
  // server/src/routes/webhooks.ts:122-127
  const seen = await pool.query(
    `insert into payment_events (id, type) values ($1, $2)
     on conflict (id) do nothing
     returning id`,
    [payload.id, payload.event],
  )
  ```
- **Impact:** Every single real Razorpay payment webhook crashes with `500 INTERNAL_ERROR` after the customer's money has already been captured. No order can ever transition to `paid`, no tickets are ever issued, and no sold-out auto-refund ever runs.
- **Repro or proof:** Per Razorpay's webhook specification, the JSON body contains `entity`, `account_id`, `event`, `contains`, `payload`, and `created_at` — there is no top-level `id` field. Razorpay sends the event ID in the `X-Razorpay-Event-Id` HTTP header. Therefore `payload.id` evaluates to `undefined`, `pg` binds `NULL` to `$1`, and Postgres rejects the insert into `payment_events.id text primary key` with SQLSTATE `23502` (`not_null_violation`), triggering Fastify's `500` error handler on every attempt and retry.
- **Fix sketch:** Read the `x-razorpay-event-id` request header in `server/src/routes/webhooks.ts` (reject with `400` if absent, or fall back to `${payload.event}:${payment.id}` only for local dev tools), and remove `id: string` from `RazorpayWebhookPayload` in `server/src/lib/razorpay.ts`.
- **Confidence:** `CONFIRMED`

---

### `S2` — Sold-out auto-refund path leaks `payment_events` on error and races `payment.captured` vs `order.paid`
- **Severity:** `CRITICAL`
- **Location:** `server/src/routes/webhooks.ts:82-93, 151-156` (`refundBecauseSoldOut`, `webhookRoutes`)
- **Evidence:**
  ```ts
  // server/src/routes/webhooks.ts:87-92
  await refundInFull(paymentId, amountPaise, 'Seats sold out before payment confirmed')
  await pool.query(
    `update orders set status = 'refunded', razorpay_payment_id = $2
      where razorpay_order_id = $1 and status <> 'paid'`,
    [razorpayOrderId, paymentId],
  )
  // server/src/routes/webhooks.ts:151-156
  if (error instanceof SoldOutDuringConfirm) {
    await refundBecauseSoldOut(payment.order_id, payment.id, payment.amount)
    request.log.warn({ razorpayOrderId: payment.order_id }, 'paid after expiry → auto-refunded')
    return reply.code(200).send({ ok: true, outcome: 'refunded_sold_out' })
  }
  ```
- **Impact:** Two distinct money-loss failures when a payment arrives after hold expiry and capacity is sold out: (1) any transient error from `refundInFull()` leaves the customer permanently charged with neither tickets nor a refund; (2) concurrent `payment.captured` and `order.paid` webhooks (both enabled per `server/README.md:46`) can either fire duplicate refund API calls or issue valid tickets while simultaneously refunding the full payment.
- **Repro or proof:**
  - *Failure 1 (swallowed refund):* `evt_1` inserts into `payment_events`, `confirmOrder` throws `SoldOutDuringConfirm`, `refundBecauseSoldOut` calls `refundInFull()` which times out/throws. Because `refundBecauseSoldOut` is not wrapped in a `try/catch` that calls `release()`, Fastify returns `500` while `evt_1` remains committed in `payment_events`. Razorpay retries `evt_1`; line 128 sees `seen.rowCount === 0` and returns `200 { ok: true, duplicate: true }`. Retries stop permanently; customer has no ticket and no refund.
  - *Failure 2 (refund + valid tickets race):* `payment.captured` (`evt_1`) sees `orders.status = 'expired'` and 0 free seats, rolls back `confirmOrder` (leaving `orders.status = 'expired'`), and begins `await refundInFull(...)`. Before `refundInFull` completes, another buyer's hold expires (freeing seats) and `order.paid` (`evt_2`, a different event ID) runs `confirmOrder`, sees `orders.status = 'expired'` with free seats, sets `status = 'paid'`, and inserts valid tickets. `evt_1`'s `refundInFull` completes — customer now holds valid tickets AND a full refund (and line 90's `and status <> 'paid'` silently skips the status update).
- **Fix sketch:** In `server/src/routes/webhooks.ts` (and `schema.sql`), record refund intent atomically inside a DB transaction (e.g., transition `orders.status` from `expired` to `refund_pending` / `refunded` while holding `FOR UPDATE`, matching `.agents/rules/payments.md:44`) before calling `refundInFull`, wrap `refundBecauseSoldOut` so failure before refund calls `release()`, and subscribe to only one capture event (`payment.captured`).
- **Confidence:** `CONFIRMED`

---

### `S3` — `expireHolds()` `UPDATE ... FROM` without `GROUP BY` permanently leaks `held` capacity
- **Severity:** `HIGH`
- **Location:** `server/src/jobs/expiry.ts:21-28` (`expireHolds`)
- **Evidence:**
  ```ts
  await client.query(
    `update ticket_types t
        set held = greatest(t.held - x.qty, 0)
       from order_items x
      where x.order_id = any($1::uuid[])
        and t.id = x.ticket_type_id`,
    [ids],
  )
  ```
- **Impact:** Whenever two or more unpaid holds for the same ticket type expire within the same 60-second cron interval (routine during any on-sale spike), only one order's `qty` is released from `ticket_types.held`. All other expired orders' seats remain permanently trapped in `held`, shrinking sellable inventory toward zero and causing false `SOLD OUT` states while tickets go unsold. Additionally, updating `ticket_types` without a deterministic `ORDER BY ticket_type_id` lock order can deadlock (`40P01`) against `orders.ts` and `webhooks.ts`.
- **Repro or proof:** Static proof from PostgreSQL `UPDATE ... FROM` semantics: when a target row in `ticket_types` joins to multiple rows in `order_items` (e.g., Order A with `qty = 3` and Order B with `qty = 4` for the same `ticket_type_id`, both flipped to `status = 'expired'` at lines 10–16), Postgres applies only one arbitrary joined row (`held = held - 3` or `held - 4`) and discards the other. Because both orders are now `'expired'`, subsequent runs of `expireHolds()` will never touch them again; 3 or 4 seats are permanently leaked in `held`.
- **Fix sketch:** Replace `from order_items x` in `server/src/jobs/expiry.ts` with a subquery/CTE that aggregates `select ticket_type_id, sum(qty) as qty from order_items where order_id = any($1::uuid[]) group by ticket_type_id order by ticket_type_id` before joining to `ticket_types`.
- **Confidence:** `CONFIRMED`

---

### `C1` — Checkout is unwired: `BOOK THIS PASS →` shows a fake reservation banner
- **Severity:** `HIGH`
- **Location:** `client/src/pages/TicketsPage.tsx:1718-1770, 1821-1836` (`TicketsPage`)
- **Evidence:**
  ```tsx
  <button
    disabled={selectedTicket.isSoldOut}
    onClick={() => {
      if (!selectedTicket.isSoldOut) setBookingSuccess(true)
    }}
  ...
  PASS RESERVED: {selectedTicket.name} ({selectedTicket.discountPrice})
  Your pass has been locked in for Boxing Entertainment League Season {activeSeason}
  ```
- **Impact:** Checkout is completely blocked for every buyer. Worse, users who click `BOOK THIS PASS →` are falsely told `"PASS RESERVED ... Your pass has been locked in"` even though zero API requests were made, no hold or order exists in Postgres, no quantity selector or buyer details form exists, and `api.createOrder()` / `openRazorpay()` / `api.getOrder()` are never called anywhere in the codebase.
- **Repro or proof:** Open `#/tickets`, select any non-sold-out pass, click `BOOK THIS PASS →`. No network call is fired; local React state `bookingSuccess` flips to `true` and renders the reservation banner.
- **Fix sketch:** Add a focused checkout modal or subcomponent (buyer name/email/phone, tier/qty selector capped by `Math.min(10, remaining)`, hold countdown, `api.createOrder` → `openRazorpay` → `api.getOrder` polling → link to `#/t/<code>`) and wire the existing `BOOK THIS PASS →` buttons in `TicketsPage.tsx` with targeted edits rather than rewriting `TicketsPage.tsx` or `BelTicket`.
- **Confidence:** `CONFIRMED`

---

### `A1` — Missing `vercel.json` breaks `ticketUrl` (`/t/<code>` 404s) and production `VITE_API_URL` fallback
- **Severity:** `HIGH`
- **Location:** `server/src/routes/orders.ts:167`, `client/src/lib/api.ts:1, 87` (`orderRoutes`, `request`)
- **Evidence:**
  ```ts
  // server/src/routes/orders.ts:167
  ticketUrl: `${env.publicAppUrl}/t/${ticket.code}`,
  // client/src/lib/api.ts:1, 87
  const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'http://localhost:3001'
  const response = await fetch(`${API_URL}/api${path}`, {
  ```
- **Impact:** (1) Every `ticketUrl` returned by `GET /api/orders/:id` (and intended for confirmation emails) points to `https://www.belofficial.in/t/<CODE>`. Because no `vercel.json` exists in the repository to rewrite SPA paths to `/index.html`, Vercel returns `404 NOT_FOUND` when any buyer opens their ticket link (likewise for `/scan` and `/tickets`). (2) Because no `/api/:path*` rewrite exists in `vercel.json` either (contrary to `server/README.md:58-64`), deploying without `VITE_API_URL` configured in Vercel causes the production site to fetch `http://localhost:3001/api/...`; and setting `VITE_API_URL` with a trailing slash produces `//api/...` (Fastify `404`).
- **Repro or proof:** Static proof: directory listing of `/home/iron_stark/Projects/BEL` and `client/` confirms no `vercel.json` exists. Navigating to `https://www.belofficial.in/t/BELTEST1234` requests static file `/t/BELTEST1234` from Vercel instead of `/index.html`.
- **Fix sketch:** Add `client/vercel.json` with `/api/:path*` rewrite to `https://api.belofficial.in/api/:path*` plus SPA fallback `/(.*)` → `/index.html` (or emit `${env.publicAppUrl}/#/t/${ticket.code}` in `orders.ts:167`), and normalize `API_URL` in `client/src/lib/api.ts` by stripping trailing slashes and defaulting to `''` in production (`import.meta.env.PROD`).
- **Confidence:** `CONFIRMED`

---

### `A2` — `trustProxy: true` allows `X-Forwarded-For` spoofing to bypass all rate limits
- **Severity:** `HIGH`
- **Location:** `server/src/index.ts:15-20, 30-34`
- **Evidence:**
  ```ts
  const app = Fastify({
    logger: { level: process.env.LOG_LEVEL ?? 'info' },
    // Behind Railway/Cloudflare/Vercel, so client IPs come from X-Forwarded-For.
    trustProxy: true,
    bodyLimit: 256 * 1024,
  })
  ```
- **Impact:** Any remote attacker can send a random `X-Forwarded-For` header on every request to bypass `@fastify/rate-limit` completely — exhausting all event inventory via rapid `POST /api/orders` holds (bypassing the 10/min cap) and brute-forcing `ADMIN_TOKEN` against `/api/admin/sales` or `/api/admin/scan` with no rate ceiling.
- **Repro or proof:** In Fastify (`proxy-addr`), `trustProxy: true` trusts every hop in `X-Forwarded-For` and derives `request.ip` from the leftmost entry. Sending `POST /api/orders` with `X-Forwarded-For: 198.51.100.<n>` increments `<n>` per request; Railway appends the real IP on the right, but Fastify still reads `198.51.100.<n>` as the rate-limit key.
- **Fix sketch:** Set `trustProxy` in `server/src/index.ts` to the exact hop count (e.g., `1` for Railway direct, or `2` behind Cloudflare/Vercel + Railway, configurable via `TRUST_PROXY_HOPS`) and add a tighter per-IP rate limit on failed admin auth responses.
- **Confidence:** `CONFIRMED`

---

### `S4` — No compensating hold release when Razorpay order creation or ID persistence fails
- **Severity:** `HIGH`
- **Location:** `server/src/routes/orders.ts:111-122` (`orderRoutes`)
- **Evidence:**
  ```ts
  const rzpOrder = await razorpay.orders.create({
    amount: created.amountPaise,
    currency: 'INR',
    receipt: created.orderId,
    notes: { orderId: created.orderId, email },
  })

  await pool.query(`update orders set razorpay_order_id = $2 where id = $1`, [
    created.orderId,
    rzpOrder.id,
  ])
  ```
- **Impact:** If `razorpay.orders.create()` fails (Razorpay outage, network blip, or placeholder keys) or the `UPDATE` fails, the hold transaction from lines 63–101 has already committed. The client receives `500` and cannot pay, yet `qty` seats remain locked in `ticket_types.held` for the entire `HOLD_MINUTES` window (10 minutes). Repeated retries during a Razorpay hiccup rapidly drain sellable capacity.
- **Repro or proof:** Call `POST /api/orders` while Razorpay returns `503` (or with current placeholder keys). Transaction commits (`orders.status = 'held'`, `ticket_types.held += qty`), `razorpay.orders.create` throws, and the route exits with `500` without reversing `held` or expiring the order.
- **Fix sketch:** Wrap lines 112–122 in `server/src/routes/orders.ts` in a `try/catch` that immediately runs a compensating transaction flipping the order from `'held'` to `'failed'` (`where id = $1 and status = 'held'`) and decrementing `ticket_types.held` for its items before returning `502`.
- **Confidence:** `CONFIRMED`

---

### `S5` — Webhook `confirmOrder` never verifies payment amount, currency, or captured status
- **Severity:** `HIGH`
- **Location:** `server/src/routes/webhooks.ts:23-79, 142-150` (`confirmOrder`, `webhookRoutes`)
- **Evidence:**
  ```ts
  const payment = payload.payload?.payment?.entity
  if (!payment?.order_id) {
    return reply.code(200).send({ ok: true, ignored: 'no_payment_entity' })
  }
  try {
    const outcome = await confirmOrder(payment.order_id, payment.id)
  ```
- **Impact:** If Razorpay partial payments are ever enabled on the account or an unexpected payment payload arrives for an order, `confirmOrder` issues full tickets without verifying `payment.amount === order.amount_paise`, `payment.currency === 'INR'`, or `payment.status === 'captured'`. Likewise, `refundBecauseSoldOut` refunds `payment.amount` without cross-checking `order.amount_paise`.
- **Repro or proof:** Static proof: `confirmOrder` (`webhooks.ts:23-35`) selects only `id, status, buyer_name` from `orders` — `amount_paise` is never fetched or compared against `payment.amount`, and `payment.currency` / `payment.status` are never checked anywhere in `webhooks.ts`.
- **Fix sketch:** Pass `payment.amount`, `payment.currency`, and `payment.status` into `confirmOrder` in `server/src/routes/webhooks.ts`, select `amount_paise` in the `FOR UPDATE` query, and reject/flag any mismatch (`payment.status !== 'captured' || payment.currency !== 'INR' || payment.amount !== order.amount_paise`) instead of issuing tickets.
- **Confidence:** `CONFIRMED`

---

### `S6` — `POST /api/orders` ignores `events.status`, allowing holds on `draft`/`closed`/`sold_out` events
- **Severity:** `HIGH`
- **Location:** `server/src/routes/orders.ts:68-78` (`orderRoutes`) and `server/src/routes/events.ts:44-46` (`eventsSql`)
- **Evidence:**
  ```sql
  -- server/src/routes/orders.ts:69-76
  update ticket_types
     set held = held + $2
   where id = $1
     and active
     and (sale_start is null or sale_start <= now())
     and (sale_end   is null or sale_end   >= now())
     and capacity - sold - held >= $2
  returning price_paise
  ```
- **Impact:** Marking an event `status = 'draft'`, `'closed'`, or `'sold_out'` in `events` does not prevent ticket purchases as long as `ticket_types.active` remains `true` and stock exists. Conversely, `events.ts:45` omits `sale_start`/`sale_end` filtering, so future-window tiers display as available in `/api/events` and then fail with `409 SOLD_OUT` at checkout.
- **Repro or proof:** Set an event row to `status = 'closed'` in Supabase while keeping its `ticket_types.active = true`, then `POST /api/orders` with that `ticketTypeId`. The `UPDATE` touches only `ticket_types`, succeeds, and creates a payable Razorpay order.
- **Fix sketch:** Join/filter `exists (select 1 from events e where e.id = ticket_types.event_id and e.status = 'on_sale')` in the `UPDATE` in `server/src/routes/orders.ts`, and mirror the `sale_start`/`sale_end` window check (or expose it) in `server/src/routes/events.ts`.
- **Confidence:** `CONFIRMED`

---

### `S7` — Missing `pool.on('error')` handler crashes the API process on idle DB disconnects
- **Severity:** `HIGH`
- **Location:** `server/src/db.ts:9-17` (`pool`)
- **Evidence:**
  ```ts
  export const pool = new pg.Pool({
    connectionString: env.databaseUrl,
    max: Number(process.env.PG_POOL_MAX ?? 10),
    ssl: /localhost|127\.0\.0\.1/.test(env.databaseUrl) ? undefined : { rejectUnauthorized: false },
    statement_timeout: 5_000,
    idle_in_transaction_session_timeout: 10_000,
  })
  ```
- **Impact:** In `node-postgres`, when an idle client in `pg.Pool` encounters a backend reset or network drop (routine with Supabase Supavisor port 6543 and Railway networking), `pool` emits an `'error'` event. With no listener registered anywhere in `server/src/`, Node.js terminates the entire API server with an uncaught `Unhandled 'error' event`, dropping in-flight checkouts and webhooks.
- **Repro or proof:** Static proof: neither `server/src/db.ts` nor `server/src/index.ts` registers `pool.on('error', ...)`. Any `ECONNRESET` or Supavisor idle termination on an idle pool socket triggers `EventEmitter` unhandled-error termination.
- **Fix sketch:** Register `pool.on('error', (err) => console.error('[pg pool] idle client error', err))` immediately after constructing `pool` in `server/src/db.ts`.
- **Confidence:** `CONFIRMED`

---

### `P1` — `Content-Type: application/json` on `GET` requests triggers uncached CORS preflights on every load
- **Severity:** `HIGH`
- **Location:** `client/src/lib/api.ts:86-90` (`request`) and `server/src/index.ts:23-27`
- **Evidence:**
  ```ts
  // client/src/lib/api.ts:87-90
  const response = await fetch(`${API_URL}/api${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
  })
  // server/src/index.ts:23-27
  await app.register(cors, {
    origin: env.allowedOrigins,
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
  })
  ```
- **Impact:** Without a same-origin Vercel rewrite (`A1`), `GET /api/events`, `GET /api/t/:code`, and `GET /api/orders/:id` are cross-origin (`www.belofficial.in` → `api.belofficial.in`). Sending `content-type: application/json` on bodyless `GET` requests violates CORS simple-request rules, forcing the browser to issue an `OPTIONS` preflight before every `GET`. Because `@fastify/cors` omits `maxAge`, preflights are never cached — doubling origin traffic at 1,000 concurrent users and adding a full extra RTT on mobile networks.
- **Repro or proof:** Static proof per the Fetch/CORS specification: `application/json` is not a CORS-safelisted `Content-Type` header, so every cross-origin `fetch()` using `request()` triggers a preflight `OPTIONS` request.
- **Fix sketch:** In `client/src/lib/api.ts`, attach `'content-type': 'application/json'` only when `init?.body !== undefined`. In `server/src/index.ts`, add `maxAge: 86400` to `@fastify/cors` options.
- **Confidence:** `CONFIRMED`

---

### `S8` — Duplicate `ticketTypeId` merge bypasses Zod `qty <= 10` limit and triggers `500`
- **Severity:** `MEDIUM`
- **Location:** `server/src/routes/orders.ts:11-20, 52-58, 92-98` (`OrderBody`, `orderRoutes`) and `server/db/schema.sql:71`
- **Evidence:**
  ```ts
  // server/src/routes/orders.ts:52-55
  const merged = new Map<string, number>()
  for (const item of items) {
    merged.set(item.ticketTypeId, (merged.get(item.ticketTypeId) ?? 0) + item.qty)
  }
  // server/db/schema.sql:71
  qty integer not null check (qty between 1 and 10),
  ```
- **Impact:** A client submitting repeated `ticketTypeId` entries summing above 10 passes Zod validation, acquires the `ticket_types` lock, and then crashes on `INSERT INTO order_items` with Postgres check violation `23514`, returning `500 INTERNAL_ERROR` and polluting error logs instead of a clean `400`.
- **Repro or proof:** `POST /api/orders` with `items: [{ ticketTypeId: "<valid-uuid>", qty: 6 }, { ticketTypeId: "<valid-uuid>", qty: 6 }]`. Zod accepts (`qty <= 10`, `items.length <= 6`), `merged` produces `qty: 12`, and `order_items_qty_check` rejects the insert with `23514`.
- **Fix sketch:** Validate `line.qty <= 10` after merging duplicates in `server/src/routes/orders.ts` (before opening the transaction) and return `400 { error: 'QTY_LIMIT_EXCEEDED' }`.
- **Confidence:** `CONFIRMED`

---

### `S9` — Unvalidated `:id` UUID and `?limit=` query params cause unhandled `500` errors
- **Severity:** `MEDIUM`
- **Location:** `server/src/routes/orders.ts:137-147` (`orderRoutes`) and `server/src/routes/admin.ts:91-103` (`adminRoutes`)
- **Evidence:**
  ```ts
  // server/src/routes/orders.ts:137-147
  app.get<{ Params: { id: string } }>('/orders/:id', async (request, reply) => {
    const order = await pool.query(..., [request.params.id])
  // server/src/routes/admin.ts:91-92
  app.get<{ Querystring: { limit?: string } }>('/admin/orders', async (request) => {
    const limit = Math.min(Number(request.query.limit ?? 50), 200)
  ```
- **Impact:** Any malformed order ID (`GET /api/orders/not-a-uuid`) crashes with Postgres `22P02` (`500`) instead of `400`/`404`. Any invalid `limit` (`?limit=abc` → `NaN`, `?limit=-5`, `?limit=1.5`) crashes `/api/admin/orders` with Postgres `22P02`/`2201W` (`500`). Additionally, `count(t.id)` in `admin.ts:96` is serialized by `pg` as a string (`"2"`), not a number.
- **Repro or proof:** `GET /api/orders/123` → Postgres `invalid input syntax for type uuid: "123"` → `500`. `GET /api/admin/orders?limit=-1` with valid `ADMIN_TOKEN` → `Math.min(-1, 200) === -1` → Postgres `LIMIT must not be negative` → `500`.
- **Fix sketch:** Validate `request.params.id` with `z.string().uuid()` in `server/src/routes/orders.ts` (return `404` or `400`), parse `limit` with `z.coerce.number().int().min(1).max(200).default(50)` in `server/src/routes/admin.ts`, and cast `count(t.id)::int`.
- **Confidence:** `CONFIRMED`

---

### `A3` — Environment config accepts `NaN`/non-positive numbers, whitespace secrets, and trailing slashes
- **Severity:** `MEDIUM`
- **Location:** `server/src/env.ts:1-20` (`required`, `env`) and `server/src/db.ts:11`
- **Evidence:**
  ```ts
  // server/src/env.ts:8, 14-19
  port: Number(process.env.PORT ?? 3001),
  ...
  publicAppUrl: process.env.PUBLIC_APP_URL ?? 'https://www.belofficial.in',
  allowedOrigins: (process.env.ALLOWED_ORIGINS ?? 'https://www.belofficial.in')
    .split(',').map((origin) => origin.trim()).filter(Boolean),
  holdMinutes: Number(process.env.HOLD_MINUTES ?? 10),
  ```
- **Impact:** Misconfigured env vars do not fail fast on boot: `HOLD_MINUTES=abc` yields `NaN` and breaks every `POST /api/orders` at runtime (`invalid input syntax for type interval: "NaN minutes"`), `HOLD_MINUTES<=0` causes immediate expiry, `PG_POOL_MAX=NaN`/`0` breaks pooling, whitespace-only `ADMIN_TOKEN` passes `required()`, trailing slash in `PUBLIC_APP_URL` generates double-slash `ticketUrl`s, and the fallback `ALLOWED_ORIGINS` omits the apex domain `https://belofficial.in`.
- **Repro or proof:** Static proof: `Number('ten')` is `NaN`; `orders.ts:86-88` passes `String(env.holdMinutes)` (`"NaN"`) into `($5 || ' minutes')::interval`.
- **Fix sketch:** Validate all environment variables at startup in `server/src/env.ts` using a Zod schema (`z.coerce.number().int().min(1)` with sane upper bounds for `PORT`, `HOLD_MINUTES`, `PG_POOL_MAX`; `.trim().min(1)` for secrets; URL validation stripping trailing slashes for `PUBLIC_APP_URL`; include apex origin in default `ALLOWED_ORIGINS`).
- **Confidence:** `CONFIRMED`

---

### `S10` — Schema migration omits `original_price_paise` check; `admin/sales` int32 overflow & stale-price revenue
- **Severity:** `MEDIUM`
- **Location:** `server/db/schema.sql:14, 27, 43` and `server/src/routes/admin.ts:83`
- **Evidence:**
  ```sql
  -- server/db/schema.sql:27, 43
  original_price_paise integer check (original_price_paise >= price_paise),
  ...
  alter table ticket_types add column if not exists original_price_paise integer;
  -- server/src/routes/admin.ts:83
  (tt.sold * tt.price_paise) as revenue_paise
  ```
- **Impact:** (1) Databases created before `original_price_paise` existed (like an early Supabase instance) get the column via `ALTER TABLE` without the `original_price_paise >= price_paise` constraint, and `events.status` (line 14) has no CHECK constraint at all, allowing typoed statuses like `'onsale'` that silently disappear from `/api/events`. (2) `tt.sold * tt.price_paise` multiplies two 32-bit Postgres `integer`s, overflowing at `2,147,483,647` paise (₹2.14 Cr), and misreports historical revenue if a tier's price is ever updated after sales begin.
- **Repro or proof:** Static proof: `8000 * 299900 = 2,399,200,000 > 2^31 - 1` → Postgres `22003: integer out of range`. If a tier sells 100 early-bird passes at ₹499 and price is raised to ₹999, `tt.sold * tt.price_paise` overstates revenue by ₹50,000.
- **Fix sketch:** Add idempotent `DO $$ ... END $$` constraint checks in `server/db/schema.sql` for `events.status` and `original_price_paise >= price_paise`. In `server/src/routes/admin.ts`, compute `revenue_paise` from `coalesce(sum(oi.qty::bigint * oi.unit_price_paise), 0)` over `orders.status = 'paid'` (or at minimum cast `tt.sold::bigint * tt.price_paise`).
- **Confidence:** `CONFIRMED`

---

### `C2` — Gate scanner cooldown starts before network response, leaks camera on unmount, and ignores invalid-length QRs
- **Severity:** `MEDIUM`
- **Location:** `client/src/pages/ScanPage.tsx:153-169, 186-196, 211-212, 259-299` (`ScanPage`, `submitCode`, `startCamera`)
- **Evidence:**
  ```ts
  // client/src/pages/ScanPage.tsx:211-216
  inFlightRef.current = true
  lastScanRef.current = { code, ts: now }
  setSubmitting(true)
  try {
    const res = await api.scanTicket(code, activeToken, staffIdRef.current)
  ```
- **Impact:** (1) On congested indoor-arena mobile networks where `POST /api/admin/scan` takes ≥2.5 s, the 2,500 ms cooldown has already expired by the time `inFlightRef.current = false` runs in `finally`. The very next 10 fps camera frame re-scans the same guest's phone and flashes **`ALREADY_USED — DENY RE-ENTRY`** ~100 ms after admitting them, causing gate confusion. (2) Navigating away while `scanner.start()` is awaiting camera permissions leaks an active camera stream because `instance.isScanning` is still `false` during the unmount cleanup. (3) Scanning any QR code whose normalized length is outside 6–24 chars returns silently with no UI feedback.
- **Repro or proof:** Throttle network to 2.5 s RTT on `#/scan`, hold valid QR in camera view: frame 1 triggers `POST /api/admin/scan` (`VALID`), `lastScanRef.ts` was set 2.5 s earlier, `finally` clears `inFlightRef`, frame 2 (100 ms later) passes `now - lastScanRef.ts < 2500` as `false` and fires a second `POST /api/admin/scan` (`ALREADY_USED`).
- **Fix sketch:** Refresh `lastScanRef.current = { code, ts: Date.now() }` in `finally` in `client/src/pages/ScanPage.tsx`, track an `unmountedRef` to immediately stop `scanner` if `scanner.start()` resolves after unmount, and show a brief error outcome when a camera QR fails length validation.
- **Confidence:** `CONFIRMED`

---

### `C3` — Unwrapped `decodeURIComponent()` crashes React mount or scanner on malformed `%` sequences
- **Severity:** `MEDIUM`
- **Location:** `client/src/App.tsx:35, 39` (`extractTicketCode`), `client/src/pages/TicketPage.tsx:21, 25` (`resolveTicketCode`), `client/src/pages/ScanPage.tsx:46` (`normalizeTicketCode`)
- **Evidence:**
  ```ts
  // client/src/App.tsx:34-36
  if (hash.startsWith('#/t/')) {
    return decodeURIComponent(hash.slice(4).split(/[?#]/)[0] ?? '').trim().toUpperCase()
  }
  ```
- **Impact:** Opening a malformed link such as `#/t/%E0%A4%A` or scanning a malformed QR containing `/t/%ZZ` throws an uncaught `URIError: URI malformed`. Because `extractTicketCode()` runs inside `useState`'s initializer in `App.tsx:59` with no React ErrorBoundary, it white-screens the entire application.
- **Repro or proof:** Navigate to `/#/t/%ZZ`. `extractTicketCode()` executes `decodeURIComponent('%ZZ')` during initial render of `App` → uncaught `URIError` crashes React root mount.
- **Fix sketch:** Wrap `decodeURIComponent` in a small `safeDecode` helper (`try { return decodeURIComponent(s) } catch { return s }`) used by `App.tsx`, `TicketPage.tsx`, and `ScanPage.tsx`.
- **Confidence:** `CONFIRMED`

---

### `C4` — Home page contradicts live DB (Season 2 blocked, hardcoded prices/VIP copy, fake Contact form)
- **Severity:** `MEDIUM`
- **Location:** `client/src/components/UpcomingEvents.tsx:380-388`, `client/src/components/Tickets.tsx:6-12, 103`, `client/src/components/Contact.tsx:10`
- **Evidence:**
  ```tsx
  // client/src/components/UpcomingEvents.tsx:382-388
  href={isSeason2 ? '#events' : `#/tickets?id=${item.id}`}
  onClick={(e) => {
    if (isSeason2) {
      e.preventDefault()
      setComingSoonEvent({ label: item.label, date: item.date })
    }
  }}
  // client/src/components/Contact.tsx:10
  const handleSubmit = (e: React.FormEvent) => { e.preventDefault(); setSubmitted(true) }
  ```
- **Impact:** (1) Users clicking Season 2 quick links in the home calendar are told `"Season 2 passes are not yet open for booking"` even though all 10 Season 2 events are `status = 'on_sale'` in Postgres (`seed-season-2.sql`) and live in `TicketsPage.tsx` (which explicitly defines the `'s2-party'` alias for those links). (2) `Tickets.tsx:6-12` hardcodes Season 1 prices/dates/venues and advertises `"150 RINGSIDE SEATS"` / `"VIP PASSES"` pointing to `#/tickets?id=finale`, whereas no VIP tier exists in `ticket_types` (so DB price changes drift from the landing page). (3) `Contact.tsx` tells franchise/sponsor inquiries `"MESSAGE TRANSMITTED ... Our legal & executive desk will respond within 24 hours"` while silently discarding the form with zero network call.
- **Repro or proof:** Click `SEASON 2 · JUL '27` in `#events` then click `Grand Launch` → `"TICKETS COMING SOON"` modal appears; click `TICKETS` in Navbar → `SEASON 2` tab shows all 10 events live. Submit `#contact` form → no network request in DevTools, yet `"MESSAGE TRANSMITTED"` is shown.
- **Fix sketch:** Link `UpcomingEvents.tsx` Season 2 pills directly to `#/tickets?id=${item.id}` (or set Season 2 `status = 'draft'` in DB if not yet on sale); hydrate `Tickets.tsx` pills from `api.getEvents()` or align copy with real tiers; wire `Contact.tsx` to an API endpoint/form backend or a `mailto:` handoff instead of faking transmission.
- **Confidence:** `CONFIRMED`

---

### `P2` — Per-IP in-memory rate limits fail behind CGNAT/arena Wi-Fi and multi-instance deploys; `/api/events` uncached on direct Railway hits
- **Severity:** `MEDIUM`
- **Location:** `server/src/index.ts:30-34`, `server/src/routes/orders.ts:40`, `server/src/routes/admin.ts:33`, `server/src/routes/events.ts:25`
- **Evidence:**
  ```ts
  // server/src/index.ts:30-34
  await app.register(rateLimit, { max: 300, timeWindow: '1 minute', allowList: [] })
  // server/src/routes/orders.ts:40
  rateLimit: { max: 10, timeWindow: '1 minute' }
  // server/src/routes/events.ts:25
  const CACHE_HEADER = 'public, s-maxage=10, stale-while-revalidate=30'
  ```
- **Impact:** (1) Under 1,000 concurrent Tamil Nadu mobile users on Jio/Airtel CGNAT or college/arena Wi-Fi sharing a single egress IP, `10 POST /api/orders per minute per IP` will return `429` to legitimate buyers during an on-sale drop; similarly, multiple gate scanners sharing arena Wi-Fi share the `120/min` scan cap (2 scans/s total). (2) `@fastify/rate-limit` uses process-local memory, so 2+ Railway instances do not share counters. (3) Railway does not provide a shared HTTP cache in front of `api.belofficial.in`; without Cloudflare proxy or Vercel edge caching, `s-maxage=10` has no effect and all 1,000 concurrent page loads hit Postgres directly.
- **Repro or proof:** Static proof on config (`index.ts:30` passes no Redis store; no Cloudflare/Vercel cache layer exists in repo). Exact 429 threshold under real traffic requires a load test (`HYPOTHESIS` for traffic distribution, `CONFIRMED` for code config).
- **Fix sketch:** Front `api.belofficial.in` with Cloudflare (caching `GET /api/events` via `s-maxage=10`), key `/admin/scan` rate limiting by `x-staff-id` (or raise IP cap for authenticated admin), and raise/key `/orders` limits (e.g., per-IP + per-phone + Cloudflare Turnstile as noted in `server/README.md:111`, backed by Redis if running >1 instance).
- **Confidence:** `CONFIRMED` (code config) / `HYPOTHESIS` (real NAT collision rate without load test)

---

### `P3` — `pg.Pool` startup timeouts against Supabase Supavisor Transaction Pooler (port 6543)
- **Severity:** `MEDIUM`
- **Location:** `server/src/db.ts:9-17` (`pool`) and `server/.env.example:2-6`
- **Evidence:**
  ```ts
  export const pool = new pg.Pool({
    connectionString: env.databaseUrl,
    max: Number(process.env.PG_POOL_MAX ?? 10),
    ssl: /localhost|127\.0\.0\.1/.test(env.databaseUrl) ? undefined : { rejectUnauthorized: false },
    statement_timeout: 5_000,
    idle_in_transaction_session_timeout: 10_000,
  })
  ```
- **Impact:** `.env.example` mandates Supabase Transaction Pooler (Supavisor, port 6543). Session-level startup parameters (`statement_timeout`, `idle_in_transaction_session_timeout`) are unsupported in Supavisor transaction pooling mode and may either be ignored (leaving queries without the intended 5 s / 10 s safety guardrails under load) or cause connection startup errors depending on pooler configuration. Also note pool math: with `PG_POOL_MAX=10`, scaling beyond `floor(supabase_pool_size / 10)` instances exhausts Supavisor slots (safe for 1–2 instances on Supabase Micro/Small, must be tuned before scaling horizontally).
- **Repro or proof:** `HYPOTHESIS` — requires testing an actual query exceeding 5 s against the live Supabase Tokyo port 6543 pooler (`SELECT pg_sleep(6)`) to verify whether Supavisor honors, strips, or rejects the startup parameters.
- **Fix sketch:** Configure defaults at the Postgres role level (`ALTER ROLE ... SET statement_timeout = '5s'`) or apply `SET LOCAL statement_timeout = '5000'` inside `withTransaction()` in `server/src/db.ts`, and verify against the Tokyo pooler.
- **Confidence:** `HYPOTHESIS`

---

### `X1` — Season 3+ events are silently misfiled into Season 1 across the client
- **Severity:** `MEDIUM`
- **Location:** `client/src/lib/api.ts:21`, `client/src/pages/TicketsPage.tsx:26, 317, 323-325, 378, 426, 510, 1152, 1251`
- **Evidence:**
  ```ts
  // client/src/lib/api.ts:21
  season: 1 | 2
  // client/src/pages/TicketsPage.tsx:317, 323-325, 510
  const SELECTION_CITY_SLUG_RE = /^(?:s2-)?selection-.+/
  function getSeasonFromEvent(event: EventDto): Season {
    return event.season === 2 ? 2 : 1
  }
  return { 1: buildForSeason(1), 2: buildForSeason(2) }
  ```
- **Impact:** As soon as Season 3 events (`season = 3`, `s3-selection-*`) are inserted in Postgres, `getSeasonFromEvent()` silently dumps every Season 3 event into the **Season 1** tab, `s3-selection-*` cities fail to group under a Selection Tour summary card (rendering as 6 separate top-level main cards and breaking the 5-column grid), and no `SEASON 3` toggle button ever appears.
- **Repro or proof:** Static proof: for an `EventDto` with `season: 3`, `event.season === 2 ? 2 : 1` evaluates to `1`, and `/^(?:s2-)?selection-.+/.test('s3-selection-chennai')` returns `false`.
- **Fix sketch:** Widen `EventDto.season` to `number` in `client/src/lib/api.ts`, generalize `SELECTION_CITY_SLUG_RE` to `/^(?:s\d+-)?selection-.+/`, derive available seasons dynamically (`new Set(events.map(e => e.season))`) in `groupEventsBySeason()`, and render the season toggle dynamically from those keys in `TicketsPage.tsx`.
- **Confidence:** `CONFIRMED`

---

### `P4` — Eager route bundling, 9 render-blocking Google Fonts (unused `Figtree`), and unused 1.5 MB `public/board.png`
- **Severity:** `LOW`
- **Location:** `client/src/App.tsx:15-16`, `client/index.html:48`, `client/public/board.png`
- **Evidence:**
  ```tsx
  // client/src/App.tsx:15-16
  import TicketsPage from './pages/TicketsPage'
  import TicketPage from './pages/TicketPage'
  ```
  ```html
  <!-- client/index.html:48 -->
  href="https://fonts.googleapis.com/css2?family=Anton&family=Archivo+Black&family=Bebas+Neue&family=Oswald:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500;700&family=Barlow:wght@400;500;600&family=League+Gothic&family=Figtree:wght@400;500;600&family=Archivo:wdth,wght@62..125,100..900&display=swap"
  ```
- **Impact:** (1) Unlike `ScanPage` (which is `React.lazy`), `TicketsPage` (1,855 lines + 18 static `.webp` imports) and `TicketPage` (`qrcode` package) are eagerly bundled into the entry chunk; guests opening `#/t/<code>` on congested arena 4G must download GSAP, Lenis, Framer Motion, and the entire marketing landing page just to display their QR ticket. (2) Zero `<img>` elements use `loading="lazy"`. (3) `index.html` requests unused `Figtree` and fallback-only `League Gothic` in a render-blocking stylesheet. (4) `client/public/board.png` (1.5 MB) is unreferenced anywhere (`RoundSignalTransition.tsx:2` imports `board.webp`) yet Vite copies it into every `dist/` deploy.
- **Repro or proof:** Static proof via grep across `client/src` (`Figtree` and `board.png` have 0 matches; `loading="lazy"` has 0 matches; `App.tsx:15-16` uses static ES imports). Exact bundle KB impact requires a build (`HYPOTHESIS` for exact byte savings, `CONFIRMED` for defects).
- **Fix sketch:** Convert `TicketsPage` and `TicketPage` (and the Home bundle if desired) to `React.lazy` in `client/src/App.tsx`, trim unused font families from `client/index.html`, add `loading="lazy"` to below-the-fold images, and delete unused `client/public/board.png` (and the ~21 MB of unreferenced legacy `.png`/`.jpg` sources in `client/src/assets/images/`).
- **Confidence:** `CONFIRMED`

---

### `S11` — Unclean shutdown of expiry timer, unused `audit_log` table, and dead helper code
- **Severity:** `LOW`
- **Location:** `server/src/index.ts:55-64`, `server/db/schema.sql:110-121`, `server/src/db.ts:41-43`
- **Evidence:**
  ```ts
  // server/src/index.ts:55-64
  if (process.env.DISABLE_CRON !== '1') startExpiryJob()
  const shutdown = async (signal: string) => {
    app.log.info(`${signal} received, shutting down`)
    await app.close()
    await pool.end()
    process.exit(0)
  }
  ```
- **Impact:** (1) `startExpiryJob()`'s returned timer is discarded and never cleared on `SIGTERM`/`SIGINT`; a tick firing during shutdown can query a closing pool, and duplicate signals invoke `pool.end()` twice (throwing `Called end on pool more than once`). (2) `audit_log` is provisioned in `schema.sql` with an index but never written by `/admin/scan` or any other route, leaving no audit trail of gate scans or failed auth attempts. (3) `isUniqueViolation` in `server/src/db.ts:41` and `client/src/data/events.ts` are unused dead code.
- **Repro or proof:** Static proof via grep: `audit_log` appears only in `schema.sql:110,121`; `isUniqueViolation` appears only in `db.ts:41`; `shutdown` has no `shuttingDown` boolean guard or `clearInterval`.
- **Fix sketch:** Store the timer returned by `startExpiryJob()`, guard `shutdown` with a boolean flag, call `clearInterval(timer)` before `pool.end()` in `server/src/index.ts`, and insert scan/admin events into `audit_log` in `server/src/routes/admin.ts`.
- **Confidence:** `CONFIRMED`

---

### `A4` — Operational docs contain broken cron command and stale/conflicting setup steps
- **Severity:** `LOW`
- **Location:** `server/README.md:46, 58-64, 102, 108, 110` and `server/package.json:8`
- **Evidence:**
  ```bash
  # server/README.md:102
  npm run start -- src/jobs/expiry.ts   # or: npx tsx src/jobs/expiry.ts
  ```
  ```json
  // server/package.json:8
  "start": "tsx src/index.ts",
  ```
- **Impact:** Running `npm run start -- src/jobs/expiry.ts` in a Railway cron job actually executes `tsx src/index.ts src/jobs/expiry.ts`, starting a second full Fastify HTTP server that never exits instead of running the one-shot expiry job. Meanwhile, line 46 instructs subscribing to both `payment.captured` and `order.paid` (triggering `S2`), lines 58–64 document a non-existent `vercel.json`, and lines 108/110 still list already-completed QR rendering and WebP conversion as TODO.
- **Repro or proof:** Static proof: npm appends `--` args to `"start": "tsx src/index.ts"`, passing `src/jobs/expiry.ts` as `process.argv[2]` to `src/index.ts`.
- **Fix sketch:** Add a dedicated `"cron:expiry": "tsx src/jobs/expiry.ts"` script in `server/package.json` and update `server/README.md` to match actual webhook events, `vercel.json`, and remaining TODOs.
- **Confidence:** `CONFIRMED`

---

### `C5` — Minor `TicketsPage` formatting, sold-out deep-link, and multi-tier label defects
- **Severity:** `LOW`
- **Location:** `client/src/pages/TicketsPage.tsx:327-332, 523, 539, 586-588, 1671`
- **Evidence:**
  ```ts
  // client/src/pages/TicketsPage.tsx:327-332
  function formatPaiseToInr(paise: number): string {
    const rupees = paise / 100
    return `₹${rupees.toLocaleString('en-IN', {
      maximumFractionDigits: paise % 100 === 0 ? 0 : 2,
    })}`
  }
  // client/src/pages/TicketsPage.tsx:1671
  {selectedTicket.ticketTypes[0]?.name ?? 'PASS'}
  ```
- **Impact:** (1) Non-whole rupee prices ending in a zero paise digit (e.g., `49950` paise) render as `₹499.5` instead of `₹499.50` because `minimumFractionDigits` is omitted. (2) Deep-linking `#/tickets?id=selection` or `#/tickets?id=s2-selection` always selects Chennai (`EVENT_ALIASES:523,539` and `resolveTargetSelection:586-588`), even when Chennai is sold out and other cities are available (inconsistent with `firstCitySlug` at line 1154). (3) If an event ever has multiple tiers and tier 0 sells out, line 1671 still prints `ticketTypes[0]?.name` while the price shows the next available `displayTier`.
- **Repro or proof:** Static proof: `(49950 / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })` evaluates to `"499.5"`.
- **Fix sketch:** Set `minimumFractionDigits: paise % 100 === 0 ? 0 : 2` in `formatPaiseToInr`, prefer `group.selectionCities.find((c) => !c.isSoldOut)` in `resolveTargetSelection` (keeping `'selection'`/`'s2-selection'` mapped to the summary slug), and store `displayTierName` in `toEventTicketView` for line 1671.
- **Confidence:** `CONFIRMED`

---

## 4. Not-Yet-Testable

The following require external infrastructure or runtime execution outside this read-only audit:
1. **End-to-end Razorpay checkout & webhook delivery:** Razorpay keys are currently placeholders; real `razorpay.orders.create`, Razorpay Checkout modal callback, HMAC signature matching against real Razorpay raw payloads, `X-Razorpay-Event-Id` header behavior, and `razorpay.payments.refund` error/idempotency behavior must be verified in Razorpay Test Mode via a tunnel (e.g., `cloudflared`).
2. **Supavisor port 6543 startup parameters & load behavior (`P3`):** Whether Supabase Tokyo's Supavisor transaction pooler honors, ignores, or rejects `statement_timeout` and `idle_in_transaction_session_timeout` startup parameters in `pg.Pool`, and actual `EXPLAIN ANALYZE` plans for `GET /api/admin/orders` (`GROUP BY o.id ORDER BY created_at DESC LIMIT $1`) at 10k+ orders.
3. **1,000-concurrent-user load test (`P2`):** Real connection pool saturation, lock contention on a hot event (`finale`), CGNAT rate-limit false positives, and CDN cache hit ratio on `/api/events`.
4. **Live browser / mobile device verification:** Camera permission lifecycle and `html5-qrcode` scanning performance on iOS Safari / Android Chrome (`ScanPage.tsx`), `RoundSignalTransition` behavior across rapid Back/Forward hash navigation, and exact Vite production bundle chunk sizes.

---

## 5. Strengths (Do Not Break)

1. **Atomic seat reservation & DB invariant:** `orders.ts:68-78` reserves stock in a single conditional `UPDATE ... WHERE capacity - sold - held >= $2`, backed by `constraint ticket_types_never_oversold check (sold + held <= capacity)` (`schema.sql:37`) and ascending `ticketTypeId` lock ordering (`orders.ts:58`, `webhooks.ts:43`), with Razorpay called strictly outside the DB transaction.
2. **Race-free gate scanning:** `admin.ts:41-56` executes a single conditional `UPDATE tickets SET status = 'used' ... WHERE code = $1 AND status = 'valid' RETURNING ...`, guaranteeing first-scan-wins atomicity without read-then-write races.
3. **Integer paise money model & server-side pricing:** Every DB column and API payload uses integer paise (`price_paise`, `amount_paise`, `unit_price_paise`), prices are always read server-side from `ticket_types`, and conversion to rupees is strictly display-only.
4. **Clean cryptographic primitives & QR privacy:** `codes.ts:7-16` generates 12-character human-readable codes from a 32-character alphabet (`256 % 32 === 0`, zero modulo bias, `32^12 ≈ 1.15e18` keyspace), `TicketPage.tsx:411` encodes only the plain code in the QR (zero PII), and `razorpay.ts:14-20` + `webhooks.ts:97-99` verify HMAC-SHA256 over the encapsulated raw body using `timingSafeEqual`.
5. **Secret isolation & cache discipline:** No server secrets (`ADMIN_TOKEN`, `RAZORPAY_KEY_SECRET`, `DATABASE_URL`) reach `client/`, `ScanPage` is `React.lazy`-split so `html5-qrcode` stays off the main bundle, and sensitive dynamic endpoints (`/api/t/:code`, `/api/orders/:id`) set `cache-control: no-store`.

---

## 6. Suggested Fix Order (Dependency-Ordered)

1. **Database & Pool Stability (`S10`, `S7`, `P3`, `A3`)** — Add `pool.on('error')`, fix `env.ts` validation, switch timeouts to role-level or `SET LOCAL`, add missing `schema.sql` CHECK constraints, and add a `refund_pending` (or `refund_intent`) column/status so the webhook state machine has a durable foundation.
2. **Core Money & Capacity Correctness (`S1`, `S2`, `S3`, `S5`, `S6`, `S4`, `S8`)** — Fix `x-razorpay-event-id` header extraction, make the sold-out refund path durable/atomic before calling Razorpay (and subscribe only to `payment.captured`), fix `expireHolds()` `SUM(qty) GROUP BY ticket_type_id ORDER BY ticket_type_id`, enforce `payment.amount`/`currency`/`status` checks, enforce `events.status = 'on_sale'`, release holds on Razorpay creation failure, and validate post-merge `qty <= 10`.
3. **Deployment, Routing & Transport (`A1`, `A2`, `P1`, `S9`, `S11`)** — Add `vercel.json` (`/api` rewrite + SPA fallback) or align `ticketUrl` with hash routes, fix `trustProxy` hop count, stop sending `Content-Type: application/json` on `GET` requests + add CORS `maxAge`, validate `:id` UUID and `?limit=`, clean up graceful shutdown, and wire `audit_log`.
4. **Client Checkout & Scanner Fixes (`C1`, `C2`, `C3`, `C4`, `X1`, `C5`)** — Wire real checkout (`createOrder` → `openRazorpay` → `getOrder` polling → ticket view) into `TicketsPage.tsx` with targeted edits, fix `ScanPage` cooldown/unmount/validation, wrap `decodeURIComponent`, reconcile Home page Season 2 / hardcoded prices / Contact form, and generalize Season 3+ handling.
5. **Load Hardening, Perf & Docs (`P2`, `P4`, `A4`)** — Front `/api/events` with Cloudflare/edge caching, tune rate limits for CGNAT/arena Wi-Fi, lazy-load `TicketsPage`/`TicketPage`, prune unused fonts and `public/board.png`, and fix `server/README.md` + `package.json` cron script.
6. **End-to-End Verification** — Plug in Razorpay Test Mode keys, run the §7 money-path tests + webhook retries, test Supavisor port 6543 timeouts, and run a 1,000-VU load test before launch.
