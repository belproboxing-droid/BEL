# Antigravity Prompt — Admin Dashboard, Resend Email & Phone Recovery

**Model: Gemini 4 Neon — High thinking** (or your best available model; if unavailable, run BACKEND and FRONTEND as two separate conversations).

Open a **new** conversation at `/home/iron_stark/Projects/BEL`, then paste everything below.

---

```
Build the admin dashboard, ticket email automation, and phone-based ticket
recovery for BEL. This is a NEW feature layer. Do NOT redo the audit fixes in
bfd7bf2. Read AGENTS.md, AUDIT_REPORT.md, and existing code first.

## Fixed decisions from the owner (do not re-decide these)

- Roles: exactly 1 `admin` (full CRUD, orders, refunds, resend, audit log) and
  2 `scanner` staff (ONLY gate scan + their own shift scan list).
- "Ticket CRUD" means `ticket_types` (pass tiers): add / edit / delete tiers,
  change price, capacity, active flag, sale window. Individual issued tickets
  are system-generated ONLY; staff never invent ticket codes.
- Refund rule: admin may refund ONLY when
  (a) order.status = 'paid' AND ticket count = 0, OR
  (b) order.status = 'refund_pending'.
  If tickets already exist, the refund button MUST be disabled with the message
  "Tickets already issued — resend the email instead". Every refund requires a
  reason string, written to audit_log.
- Ticket recovery = phone number -> EMAIL OTP -> show tickets. No SMS provider.
- Domain `belofficial.in` is on Vercel. Resend DNS verification will be done by
  the owner later. Build with env vars and a stub-safe email layer; DO NOT
  attempt DNS changes or real sends.
- No new npm packages. Use Node crypto + global fetch (Resend HTTP API).

## BACKEND

### 1. Migration + auth core
Create `server/db/migration-admin-staff.sql` (idempotent, NOT applied):
- `staff` (id uuid pk, username text unique, password_hash text, role text check
  in ('admin','scanner'), active bool, created_at timestamptz)
- `staff_sessions` (token_hash text pk, staff_id uuid fk, expires_at, created_at)
- `email_deliveries` (id uuid pk, order_id uuid fk, purpose text, status text,
  attempts int, provider_id text, error text, created_at; unique(order_id,purpose))
- `recovery_otps` (id uuid pk, phone text, code_hash text, expires_at,
  attempts int, consumed_at, created_at; index on phone)

Create `server/src/lib/auth.ts`:
- scrypt password hashing with random salt, stored as `salt:hash`; verify with
  timingSafeEqual.
- random 32-byte session token; store only sha256(token) in `staff_sessions`.
- `getStaffFromRequest(request)` reads HttpOnly cookie `bel_session`, hashes it,
  joins active staff + unexpired session.
- `requireRole(...roles)` Fastify preHandler: 401 if no session, 403 if wrong
  role. Add a mutating-request Origin check against `env.allowedOrigins`.

Create `server/src/routes/auth.ts` with prefix `/api`:
- POST `/auth/login` {username,password} -> sets cookie `bel_session`
  (HttpOnly, Secure when NODE_ENV=production, SameSite=Lax, 12h), returns
  {id, username, role}. Generic 401 on bad credentials.
- POST `/auth/logout` -> deletes session row, clears cookie.
- GET `/auth/me` -> current staff or 401.
- Login must be rate limited (10/min/IP).

Create `server/scripts/create-staff.ts` + npm script `staff:create`:
- `STAFF_PASSWORD=<password> npm run staff:create -- <username> <admin|scanner>`
- refuses passwords under 12 chars; upsert by username; prints only username
  and role, never the password.

### 2. Extend `server/src/routes/admin.ts`
Keep the existing single-UPDATE `/admin/scan` unchanged in logic. Add auth via
`requireRole('admin','scanner')` for scan and `requireRole('admin')` for everything else.
Add these routes:
- GET `/admin/overview` — totals, sales by event, and a prominent
  `refund_pending` order list.
- GET `/admin/events` — include ALL statuses (draft/on_sale/sold_out/closed),
  with ticket_types and sale windows.
- POST `/admin/events`, PATCH `/admin/events/:id`, DELETE `/admin/events/:id`.
  DELETE returns 409 if any order_items/tickets reference the event; otherwise
  deletes. Validate all input with Zod. Slug must be URL-safe and unique.
- GET `/admin/ticket-types?eventId=`, POST `/admin/ticket-types`,
  PATCH `/admin/ticket-types/:id`, DELETE `/admin/ticket-types/:id`.
  PATCH may change name, price_paise, original_price_paise, capacity, active,
  sale_start, sale_end. Price changes never rewrite historical order_items.
  DELETE returns 409 if any order_items/tickets reference the tier.
- Extend GET `/admin/orders` with optional `phone`, `email`, `status`,
  `orderId` filters; return tickets + email_delivery status.
- GET `/admin/orders/:id` — full order detail including tickets.
- POST `/admin/orders/:id/resend-email` — calls the email layer; records attempt.
- POST `/admin/orders/:id/refund` {reason} — enforce the refund rule above,
  call existing `refundInFull()`, set status refunded, write audit_log.
- GET `/admin/audit-log?limit=` — newest first, no secrets in meta.
Write an audit_log row for every mutation: actor id, action, entity, entity_id,
meta, ip. Never log passwords, tokens, card data, or full webhook bodies.

### 3. Email layer
Create `server/src/lib/email.ts`:
- `sendTicketEmail(orderId, purpose='ticket')` loads order + tickets + event,
  renders HTML + text with `${env.publicAppUrl}/#/t/<CODE>` links, posts to
  `https://api.resend.com/emails` via global fetch with `RESEND_API_KEY`.
- Upsert `email_deliveries` unique(order_id,purpose) BEFORE the HTTP call;
  increment attempts, store provider id / error, status 'sent' or 'failed'.
- Injectable fetch function for tests. No network inside a DB transaction.
- Env: add optional `RESEND_API_KEY` and `EMAIL_FROM` (default
  `BEL Tickets <tickets@belofficial.in>`) to `server/src/env.ts` and
  `.env.example`. Missing key => clear error, server still boots.

In `server/src/routes/webhooks.ts`, after `outcome === 'confirmed'`, call
`sendTicketEmail(orderId)` OUTSIDE the transaction, catch and log failures.
A failed email must NOT fail the webhook or revoke tickets; staff resends from
the dashboard.

### 4. Phone recovery
Create `server/src/routes/recover.ts` with prefix `/api` (public, rate limited):
- POST `/recover/request` {phone} (Indian 10-digit regex). Look up orders by
  phone. If any exist, send a 6-digit OTP by email to the distinct email(s) on
  those orders, store only a hash in `recovery_otps` (10 min expiry, max 5
  verify attempts, 3 requests/phone/hour). ALWAYS return the same generic 200
  whether or not the phone exists, to prevent phone enumeration.
- POST `/recover/verify` {phone, otp} -> on success consume the OTP and return
  tickets: {code, url, event title, venue, startsAt, status}. Invalid/expired
  => 400 with a generic message. Use timing-safe hash comparison.

## FRONTEND

### 5. API client
In `client/src/lib/api.ts`, add `credentials: 'include'` to `request()` and
typed helpers for: authLogin/logout/me, all admin endpoints, resend, refund,
recover request/verify. Keep `ApiError` behaviour. No direct fetch in pages.

### 6. Admin page
Create `client/src/pages/AdminPage.tsx`:
- Login form first (username/password). If role != admin after login, show
  "Admin access required" and no data.
- Tabs: Overview / Events / Passes / Orders / Audit.
- Overview shows sales, remaining by pass, and refund_pending orders first.
- Events and Passes tables with Add / Edit / Delete forms. Delete is disabled
  with an explanation when dependencies exist (409 from server).
- Orders search by phone/email/order id, with detail drawer: tickets,
  email status, RESEND EMAIL button, REFUND button with reason prompt. Refund
  disabled when tickets exist.
- Plain language, confirmation dialogs before destructive actions, inline
  success/error messages. Tailwind only, existing gold #C5A15A / ink #0B0B0A.

### 7. Scanner page update
Edit `client/src/pages/ScanPage.tsx`:
- Replace ADMIN_TOKEN / sessionStorage token flow with a username/password
  login using `api.authLogin()`, cookie session via `api.authMe()`.
- Keep camera + manual input, duplicate cooldown, VALID / ALREADY_USED /
  NOT_FOUND / VOID panels and cleanup.
- Scanner role only: no dashboard links, no sales data.

### 8. Recovery page
Create `client/src/pages/RecoverPage.tsx`:
- Step 1 phone input, Step 2 OTP input, then a list of ticket links.
- Clear messages: "Check your email for the code", "Code expired", etc.
- Add `#/recover` route in App.tsx and small, targeted links in Navbar/Footer
  ("Recover ticket") and Navbar ("Admin") so non-technical users can find them.
- Lazy-load AdminPage and RecoverPage. Do not touch BelTicket or TicketsPage
  styling.

## HARD RULES
- Do NOT apply migrations to the live DB, do NOT run dev servers, do NOT run
  `npm run build`, do NOT install packages, do NOT commit.
- Do NOT read or print .env values. Check variable NAMES only.
- Do NOT modify the audit fixes in bfd7bf2, BelTicket, or any styling file.
- Targeted edits only; no new state library, no new CSS framework, no ORM.
- No secret, password, token, or OTP may appear in client bundle or logs.

## VERIFICATION
- `cd server && npx tsc -p tsconfig.json --noEmit`
- `cd client && npx tsc -b --noEmit`
- Create `server/scripts/test-admin.ts` with stubbed DB/email/fetch proving:
  admin can create a tier, scanner gets 403 on CRUD, refund is blocked when
  tickets exist, refund works for refund_pending, OTP verify consumes the code
  and cannot be reused, resend records one delivery per order+purpose.
- Report: files changed, migration path, npm script added, tsc outputs, test
  result, and the exact Resend DNS records the owner must add (do not add them).

Stop after this. Do not continue with other audit findings.
```
