# AGENTS.md — BEL (Boxing Entertainment League)

Monorepo: `client/` (React 19 + TS + Vite 8 + Tailwind 4) and `server/` (Fastify 5 + TS + Postgres + Razorpay).

## Commands
- client: `cd client && npm run dev` / `npm run build` (tsc -b && vite build) / `npm run lint`
- server: `cd server && npm run dev` / `npm run typecheck` / `npm run db:apply -- db/schema.sql`

## Non-negotiables
- Money is always integer **paise** (`price_paise`, `amount_paise`). Never floats, never rupees.
- Prices are read from the database server-side. Never accept a price or amount from the client.
- The Razorpay webhook is the source of truth for payment. The browser callback is a UX hint only.
- Capacity is enforced by `sold + held <= capacity` in SQL. Never compute availability in JS.
- Razorpay / email / any network call must never run inside a DB transaction.
- Ticket codes are random, single-use, and encode no PII.
- `service_role` keys, `RAZORPAY_KEY_SECRET`, and `ADMIN_TOKEN` never reach `client/`.
- Anything exposed to the browser must be prefixed `VITE_` and treated as public.

## Style
- Match the existing file: no new state libraries, no new CSS frameworks, no ORM.
- Server: raw SQL via `pg`, Zod for input validation, `withTransaction()` from `src/db.ts`.
- Client: functional components, Tailwind classes, existing `#C5A15A` gold / `#0B0B0A` ink palette.

## Do not
- Do not create new files when editing an existing one is enough.
- Do not run `npm run build` or start dev servers to "check" work; run `npm run typecheck` / `tsc --noEmit` only.
- Do not rewrite `TicketsPage.tsx` wholesale; make targeted edits.
