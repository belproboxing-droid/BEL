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

## Deployment

Read the [release notes](../RELEASE-NOTES.md) and follow the release procedure below. Install dependencies with `npm ci --include=dev`, run
`npm run build` and then `npm start`. Use `/health` for process liveness
and `/ready` for the database check. The API runs expiry and pending refund
checks every minute unless `DISABLE_CRON=1`.

The client uses `VITE_API_URL=https://api.belofficial.in` for production.
Razorpay posts signed events to `https://api.belofficial.in/webhooks/razorpay`.
The browser callback returns the buyer to the saved checkout session.
Resend delivers pass links and the browser renders each QR code.

## Endpoints

| Method | Path | Notes |
|---|---|---|
| GET | `/api/events` | Catalogue + remaining counts, CDN-cached 10s |
| GET | `/api/events/:slug` | Single event |
| POST | `/api/orders` | Creates hold + Razorpay order. Body: `{name,email,phone,items:[{ticketTypeId,qty}]}` |
| GET | `/api/orders/:id` | Requires X-Order-Access-Token and returns ticket codes when paid |
| GET | `/api/t/:code` | Public ticket view behind the emailed link |
| POST | `/api/admin/scan` | Scanner or admin session cookie. Body `{code}` |
| GET | `/api/admin/sales` | Capacity / sold / held / revenue per tier |
| GET | `/api/admin/orders` | Recent orders |
| POST | `/webhooks/razorpay` | Signature-verified, idempotent |

## Release procedure

Run commands from the repository root.

1. Record both current deployment IDs and environment versions. In Supabase confirm a restorable backup and timestamp. Use the [project CA](https://supabase.com/docs/guides/platform/ssl-enforcement) and session pooler on 5432. Inject DATABASE_URL and DATABASE_CA_CERT privately. For an extra restricted backup use matching PostgreSQL tools with PGSERVICE=bel and PGSSLROOTCERT pointing to the downloaded PEM. Keep credentials in a protected service file. Verify restoration on an isolated database.
2. Review existing constraints, grants, duplicate staff usernames, capacities, sale windows and integer paise prices. Rehearse on a restored copy first. The check takes DDL locks and rolls back. The apply command commits the same allowlist in one transaction and revokes BEL table/view access from anon and authenticated. Stop on errors or unexpected schema differences.

```bash
export PGSERVICE=bel
export PGSSLROOTCERT="$HOME/.postgresql/prod-ca-2021.crt"
umask 077
backup="$HOME/bel-$(date +%Y%m%d-%H%M%S).dump"
PGSSLMODE=verify-full pg_dump -Fc -n public -f "$backup" && pg_restore -l "$backup" >/dev/null
(cd server && npm run db:apply -- --release-check)
# Only on the reviewed target after backup, rehearsal and approval
(cd server && npm run db:apply -- --release-apply)
```

## Dashboard checklist

- [ ] Railway root `server`, install `npm ci --include=dev`, build `npm run build`, start `npm start` (node dist/src/index.js). Use injected PORT on 0.0.0.0 and [health check](https://docs.railway.com/deployments/healthchecks) /ready. Leave DISABLE_CRON unset. Set NODE_ENV=production, PG_POOL_MAX=10 subject to connection budget, HOLD_MINUTES=10 and TRUST_PROXY_HOPS=1 after confirming the proxy path. Set both DB variables above.
- [ ] PUBLIC_APP_URL=https://www.belofficial.in and ALLOWED_ORIGINS=https://www.belofficial.in,https://belofficial.in. Verify HTTPS for apex, www and api, apex redirect and valid certificates. Vercel root `client`, Vite, output `dist`, VITE_API_URL=https://api.belofficial.in. Clear conflicting dashboard overrides. Deploy the reviewed revision including vercel.json.
- [ ] On isolated staging set RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET and a separate RAZORPAY_WEBHOOK_SECRET. Verify automatic capture, approved domains and signed payment.captured and order.paid deliveries to /webhooks/razorpay. Replay one delivery and verify one ticket per attendee. Check RESEND_API_KEY, verified EMAIL_FROM, inbox link, OTP, admin login, camera and second scan rejection. After explicit approval configure matching live settings at https://api.belofficial.in/webhooks/razorpay. Never mix test and live orders.
- [ ] After deployment run the checks below and open an issued /t/ link. Monitor uptime, latency, pool waits, 429/5xx, webhook retries, paid orders without passes, expiry, failed email and refund_pending. Reconcile uncertain refunds in Razorpay before retrying. A cooldown cannot guarantee provider idempotency.

```bash
for path in health ready api/events; do curl -fsS "https://api.belofficial.in/$path" -o /dev/null || break; done
for path in tickets scan admin recover reset-password api/events; do curl -fsS "https://www.belofficial.in/$path" -o /dev/null || break; done
```

**Rollback** Pause new sales, keep webhook intake running, restore the previous compatible Railway and Vercel deployments and their settings. Leave additive columns intact. Reconcile captured payments, tickets and refunds before reopening. Restore backups only into an isolated database for comparison. Never overwrite newer orders.
