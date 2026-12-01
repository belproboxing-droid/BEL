# Vercel Routing + API Base URL — BEL

**Model: Gemini 4 Hydrogen — High thinking.**

New conversation at `/home/iron_stark/Projects/BEL`. Paste everything below.

---

```
This plan is approved. Implement it now.

Read AGENTS.md. Targeted edits only. Do not run npm run build or a dev server.
Verify with typecheck and JSON parsing only.

## Goal

Make direct ticket links work on Vercel and make the frontend call the backend
correctly in production.

## 1. Add Vercel rewrites

Create `vercel.json` with EXACTLY these three rewrite rules, in this order:

{
  "rewrites": [
    { "source": "/api/:path*", "destination": "https://api.belofficial.in/api/:path*" },
    { "source": "/(.*)", "destination": "/index.html" }
  ]
}

Rules:
- The `/api/:path*` rule MUST come before the catch-all rule.
  Otherwise /api/events would be turned into index.html.
- Do NOT add a rewrite for /webhooks/* — Razorpay must call
  https://api.belofficial.in/webhooks/razorpay directly.
- Static files (JS/CSS/images) are served by Vercel before rewrites apply,
  so no extra exclusions are needed.

Create the SAME file in BOTH locations, with identical content:
  - /home/iron_stark/Projects/BEL/vercel.json
  - /home/iron_stark/Projects/BEL/client/vercel.json

Reason: Vercel reads vercel.json from the project's configured Root Directory.
If the project root is the repo, the root file is used; if the Root Directory
is `client`, the client file is used. We cannot see that dashboard setting
from this machine, so identical copies cover both.

## 2. Fix the frontend API base URL

In client/src/lib/api.ts, line 1 currently is:

  const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'http://localhost:3001'

Change it to:

  const API_URL =
    (import.meta.env.VITE_API_URL as string | undefined) ??
    (import.meta.env.DEV ? 'http://localhost:3001' : '')

IMPORTANT: the production fallback MUST be the empty string '', NOT '/api'.
The request() helper at line ~340 already builds `${API_URL}/api${path}`.
Setting the fallback to '/api' would produce '/api/api/events' in production.

So:
- local `npm run dev` still talks to http://localhost:3001
- production uses '' which yields a same-origin '/api/events' and hits the
  Vercel rewrite to Railway
- an explicit VITE_API_URL set to an origin such as
  https://api.belofficial.in still wins and yields
  https://api.belofficial.in/api/events

Do not modify the request() helper. Leave `${API_URL}/api${path}` exactly
as it is.

Do not change any other api.ts logic. The getOrder x-order-access-token header
must stay exactly as it is.

## 3. Server email links (no code change expected)

The server builds ticket links as `${publicAppUrl}/t/${ticket.code}` in
server/src/routes/orders.ts. Confirm that remains the PATH form (not a hash
form). With the SPA rewrite above, that path now works. If you find it was
changed to a hash form, restore the path form.

Report the exact value of PUBLIC_APP_URL that must be set in Railway:
https://www.belofficial.in

## Verification (only these; no build, no dev server)

- node -e "JSON.parse(require('fs').readFileSync('vercel.json','utf8')); JSON.parse(require('fs').readFileSync('client/vercel.json','utf8')); console.log('vercel.json OK')"
- cd server && npm run typecheck
- cd client && npx tsc -b --noEmit
- cd server && npx tsx scripts/security-check.ts

security-check must stay PASS (6/6).

List every file created/changed and paste all four outputs. Stop after that.
```
