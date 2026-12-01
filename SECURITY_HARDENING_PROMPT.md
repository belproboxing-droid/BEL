# Security Hardening Prompt — BEL

**Model: Gemini 4 Neon — High thinking** (or Claude Opus 5.5 High if available, for review only).

New conversation at `/home/iron_stark/Projects/BEL`. Paste everything below.

---

```
Read-only security findings already verified by me (do NOT re-derive these):
- No real secret is in any tracked file or git history. Only a harmless
  placeholder `rzp_live_xxxxxxxx` exists in server/.env.example.
- No .env is tracked by git. Client source contains no server secret names.
- No `dangerouslySetInnerHTML` in client. No SQL string interpolation in
  server/src: every query uses $1/$2 parameters.
- Supabase Postgres: RLS is enabled on ALL 11 public tables and there are
  ZERO policies. anon/authenticated have default broad grants, but with RLS on
  and no policies they cannot read any row through the Data API.
- CORS origins are exact (no wildcard), but ALLOWED_ORIGINS currently includes
  http://localhost:5173 and must not in production.

Fix ONLY the following. Do not run builds/dev servers, do not apply migrations
to the live DB, do not install packages, do not commit, do not read .env values.

## 1. CRITICAL — IDOR on GET /api/orders/:id (must fix)

Current code in server/src/routes/orders.ts has no auth and returns
buyer name + email + ticket codes to anyone who knows/guesses an order UUID.
This is customer PII and the tickets themselves.

Implement an order access token:
- Add idempotent migration server/db/migration-order-access-token.sql adding
  `access_token_hash text` to orders (nullable for legacy rows).
- In POST /api/orders, generate a random 32-byte token, store ONLY its SHA-256
  hash on the order in the same transaction that creates the hold, and return
  the raw token in the 201 response as `orderAccessToken`. Never log it.
- In GET /api/orders/:id require header `x-order-access-token`; hash it and
  compare with timingSafeEqual against orders.access_token_hash. On mismatch
  or missing header return 404 ORDER_NOT_FOUND (do not reveal existence).
- Remove buyer email/name and ticket codes from the response unless the token
  matches. Keep the response shape unchanged for the checkout page.
- Update client/src/lib/api.ts getOrder(id, token) to send the header, and any
  caller (checkout wiring does not exist yet — just the client helper).
- Add stubbed test cases proving: no token -> 404, wrong token -> 404,
  correct token -> 200 with tickets, and token hash never appears in responses.

## 2. CORS production hygiene
- Change server/src/env.ts so ALLOWED_ORIGINS never defaults to or includes
  localhost when NODE_ENV=production. Keep localhost only when NODE_ENV!==production.
- Update server/.env.example with a production-safe example and a comment.

## 3. Read-only verification script (no writes)
Belt-and-braces DB hardening: add to the same migration a
`revoke all on all tables in schema public from anon, authenticated;` so a
future accidental RLS policy cannot expose PII. Do not revoke service_role or
postgres. Document that Supabase may re-grant on NEW tables, so re-run the
migration after adding tables.

Create server/scripts/security-check.ts that prints a PASS/FAIL report for:
- tracked files: regex scan for rzp_live_<real>, sk_<real>, re_<real>,
  postgres://user:pass@, service_role
- client/src: no KEY_SECRET / WEBHOOK_SECRET / DATABASE_URL / ADMIN_TOKEN
- client/src: no dangerouslySetInnerHTML
- server/src: no `query(\`...\${` interpolated SQL
It must not read .env contents. Use git ls-files only.

## 4. Supabase dashboard checklist (output as text only, do not attempt)
List the exact UI checks I must perform in Supabase to confirm Data API and
auto-expose are off, and how to test with the anon key that /rest/v1/orders
returns 401/empty.

## Verification
- cd server && npm run typecheck
- cd client && npx tsc -b --noEmit
- cd server && npx tsx scripts/test-admin.ts
- cd server && npx tsx scripts/security-check.ts
Report files changed, migration path, and all outputs. Stop after that.
```
