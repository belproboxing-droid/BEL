# BEL Ticketing API

Backend for `BEL/client` (belofficial.in). General-admission ticketing with
Razorpay, single-use QR tickets and a gate scanner.

**Flow:** hold → pay → webhook confirms → tickets issued → scanned once at the gate.

## Why it is built this way

| Problem | Solution in this repo |
|---|---|
| Selling the same seat twice | Atomic `UPDATE ticket_types ... WHERE capacity - sold - held >= $qty` — one statement, nothing can interleave |
| Paying but never getting a ticket | Razorpay webhook is the source of truth; browser callback is only a UX hint |
| Duplicate tickets from webhook retries | `payment_events` table with the Razorpay event id as primary key |
| Paid after the hold expired | Detected in `confirmOrder()`: sell from free stock or auto-refund |
| Same QR used twice at the gate | Single conditional `UPDATE ... WHERE status = 'valid'` — first scan wins |
| 1,000 concurrent buyers | Short transactions, no network calls inside them, CDN-cached catalogue, connection pool |

## Setup

### 1. Database (Supabase → Connection Pooling string, port 6543)

```bash
cd server
cp .env.example .env      # fill DATABASE_URL, Razorpay keys, ADMIN_TOKEN
npm install
npm run db:apply -- db/schema.sql
npm run db:apply -- db/seed.sql
npm run db:apply -- db/seed-season-2.sql
```

### 2. Run

```bash
npm run dev          # http://localhost:3001
curl localhost:3001/health
curl localhost:3001/api/events
```

### 3. Razorpay webhook

Dashboard → Settings → Webhooks → add:

- URL: `https://api.belofficial.in/webhooks/razorpay`
- Secret: same value as `RAZORPAY_WEBHOOK_SECRET`
- Events: `payment.captured`, `order.paid` (add `payment.failed` if you want failure handling)

Use `cloudflared tunnel --url http://localhost:3001` to test locally.

### 4. Deploy (Railway / Fly — not Vercel)

Vercel is perfect for the static site but wrong for this API: serverless fan-out
exhausts Postgres connections at 1,000 concurrent. Use an always-on small
instance, then:

- Railway: `npm start`, region **Singapore**, env vars from `.env`
- DNS: `api.belofficial.in` → the Railway hostname (CNAME)
- Vercel `vercel.json` rewrite (keeps cookies same-site, hides the API origin):

```json
{ "rewrites": [{ "source": "/api/:path*", "destination": "https://api.belofficial.in/api/:path*" }] }
```

Then the client can use `VITE_API_URL=""` and call `/api/...` on its own origin.

## Endpoints

| Method | Path | Notes |
|---|---|---|
| GET | `/api/events` | Catalogue + remaining counts, CDN-cached 10s |
| GET | `/api/events/:slug` | Single event |
| POST | `/api/orders` | Creates hold + Razorpay order. Body: `{name,email,phone,items:[{ticketTypeId,qty}]}` |
| GET | `/api/orders/:id` | Poll status; returns ticket codes when paid |
| GET | `/api/t/:code` | Public ticket view behind the emailed link |
| POST | `/api/admin/scan` | Bearer `ADMIN_TOKEN`. Body: `{code}` |
| GET | `/api/admin/sales` | Capacity / sold / held / revenue per tier |
| GET | `/api/admin/orders` | Recent orders |
| POST | `/webhooks/razorpay` | Signature-verified, idempotent |

## Wiring the frontend

`client/src/lib/api.ts` is already added. Replace the fake reservation in
`TicketsPage.tsx`:

```ts
// before: onClick={() => setBookingSuccess(true)}
const order = await api.createOrder({
  name, email, phone,
  items: [{ ticketTypeId, qty }],
})
await openRazorpay(order, () => startPolling(order.orderId), () => {})
```

`startPolling` hits `api.getOrder(orderId)` every 2 s until `status === 'paid'`,
then shows the ticket codes/QR. Never show "confirmed" off the Razorpay callback.

## Cron

`src/jobs/expiry.ts` runs in-process every 60 s. For a separate cron entrypoint:

```bash
npm run start -- src/jobs/expiry.ts   # or: npx tsx src/jobs/expiry.ts
```

## Still to do

- [ ] Email delivery of `/t/<code>` links (Resend)
- [ ] QR image rendering (encode only the code, never PII)
- [ ] Admin 2FA (TOTP) — `ADMIN_TOKEN` is a placeholder for the scanner
- [ ] Image optimisation: 14 MB of PNGs → WebP
- [ ] CAPTCHA (Cloudflare Turnstile) on order creation
