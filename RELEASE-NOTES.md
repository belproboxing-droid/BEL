# BEL · 31 December 2026 · 17:00 IST

**Hold live sales.** The current www homepage, API health and eight-event catalogue returned 200. Vercel returned 404 for /tickets, /scan, /admin, /recover, /reset-password and /api/events. The deployed API returned 404 for /ready. Confirm the CA configuration and readiness on Railway. No deployment or production writes were made.

## Release candidate

- Supabase passed TLS 1.3 certificate and hostname verification from the local server using the project CA. A read-only transaction confirmed all 11 expected tables, 87 checked columns, required indexes, inventory view, capacity constraint and refund status support. No browser-role grants were found on the checked objects. The transaction rolled back without migrations or data changes.
- Compiled Railway startup, database readiness, verified TLS, Vercel builds from either root, configurable checkout callback, safer ticket links and mobile headline. Contact opens a draft in the buyer’s email app.
- Webhook receipts and ticket issuance now commit together. Refund attempts share a ten-minute cooldown. Sales use purchase prices.
- Both builds and 29 scripted tests passed. Disposable PostgreSQL passed migration rehearsal, repeat application, holds, expiry, duplicate signed events, staff access and single-use scans. Chromium checked 375px routes and 390px checkout. Razorpay captured a test payment. A **locally signed** event using the captured payment led to QR display.
- Pending checks include real webhook delivery, Resend inbox and recovery, device camera, deployed routing and production capacity. The main JS bundle is 595 kB minified. Yesterday’s isolated benchmark hit 429s and cannot size production.

## Before deployment

Review the outgoing commits and deploy only the verified revision. Exclude credentials, local tooling and migration-remove-s2-camp-nye.sql, which deletes orders. Never glob SQL, seed production or apply the price patch automatically.

```bash
git status --short
git diff --check
(cd server && npm ci --include=dev && npm run typecheck && npm run build &&
  node --import tsx scripts/test-webhooks.ts &&
  node --import tsx scripts/test-checkout-return.ts &&
  node --import tsx scripts/test-admin.ts)
(cd client && npm ci --include=dev && VITE_API_URL=https://api.belofficial.in npm run build)
```

Follow the [deployment checklist](server/README.md#release-procedure) for backup, dashboard settings, HTTPS checks, monitoring and rollback. From the repository root, after configuring verified TLS and confirming a restorable backup, rehearse against an isolated restored copy.

```bash
(cd server && npm run db:apply -- --release-check)
```

Keep live keys and DNS unchanged pending approval. Roll back to the previous compatible application versions if checks fail. Preserve orders and keep payment webhooks running.
