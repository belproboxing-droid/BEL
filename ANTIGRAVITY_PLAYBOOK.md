# Antigravity Playbook — BEL ticketing, maximum output per credit

Goal: top-tier results on this repo while spending the fewest tokens. Written
against the current Antigravity docs (Antigravity 2.x, Google AI Pro/Ultra).

---

## 0. The one idea that saves the most

**You are not paying for thinking. You are paying for context.**

Every message you send re-sends the whole conversation. A 40-turn chat is 40×
the context of turn 1. So the three biggest levers are, in order:

1. **Short conversations, one task each** — not one long chat about the project.
2. **Rules files** so you never re-explain the stack, style, or constraints.
3. **Cheap model for execution, expensive model for judgement** — never the reverse.

Everything below is a refinement of those three.

---

## 1. Model routing table

Pick from this, not from habit.

| Task | Model | Thinking | Why |
|---|---|---|---|
| Rename, formatting, Tailwind tweaks, copy edits | **Gemini 4 Hydrogen** | Low | Cheapest, fast, no reasoning needed |
| New React component, API handler, Zod schema, test file | **Hydrogen** | Medium | Pattern-following work; the patterns already exist in this repo |
| Multi-file feature (checkout page + order wiring) | **Orchestrator** | Default | Planner reads the repo, executor writes files — fewer wasted edit loops than one big model |
| Schema design, SQL, auth flow, state machine | **Gemini 4 Carbon** | High | Reasoning matters; context is still moderate |
| Whole-repo reasoning: "why does the refund path double-fire", 512K-context review | **Gemini 4 Neon** | High | Only model with 512K context + `Extra` tier |
| The 3–4 decisions that are expensive to get wrong | **Neon** | **Extra** (`xhigh`) | Reserve for design, not editing |
| Security review, money-logic audit, "what am I missing" | **Claude Opus 5.5** | High | Best judgement; slowest and priciest — use for review only |
| Cross-model verifier in a swarm | **Claude Sonnet 5.5** | Medium | Audits code written by a different family; catches blind spots |

**Do not use:** Gemini 4 Argon, Gemini 3.8 Flash, GPT-OSS-120b, Claude 4.6 — all
removed **30 Nov 2026**. Don't build habits on them.

**Rule of thumb:** plan on Carbon/Neon/Opus → execute on Hydrogen/Sonnet → verify
on a *different family* than the one that wrote it.

---

## 2. What actually burns your quota

| Habit | Cost | Fix |
|---|---|---|
| Pasting files into chat | Every pasted line is re-sent every turn, forever | `@file` reference, or let the agent read it |
| One long conversation | Quadratic context growth | New conversation per task |
| Re-explaining the stack each session | Pure repeated cost | `AGENTS.md` (done — see §3) |
| Opus for boilerplate | Burns the separate Claude pool on work Hydrogen does identically | Route by table above |
| "Review the whole backend" | Agent reads 15 files to answer one question | Name the file and the question |
| Agent guess-loops on a failing test | 6 attempts × full context each | Demand a *hypothesis* first, then one fix |
| `/swarm` on non-parallel work | Each worker = a full context. 5 workers ≈ 5× | Only when work splits across files |
| Running `npm run build` to "check" | Build output + logs enter context | `tsc --noEmit` only |
| Thinking `Extra` on every message | Max reasoning budget per turn | `Extra` for design decisions only |

**Kill stalled agents.** A swarm worker waiting or looping produces nothing but
consumes quota. Quota errors *pause* a member (they don't auto-retry) — remove
workers that have nothing left to do.

---

## 3. Rules — set up once, save on every turn

Antigravity injects rules automatically. Two activation modes matter:

- **`always_on`** (via `AGENTS.md`): full text in **every** prompt. Keep it under
  ~1.5 KB. This is the expensive slot — use it only for invariants.
- **`model_decision`** (via `.agents/rules/*.md`): injects only *path +
  description*, and the agent reads the file **only when the task matches**.
  Free until needed.

Already created for this repo:

```
BEL/AGENTS.md                    always_on  — stack, commands, non-negotiables
BEL/.agents/rules/payments.md    model_decision — order lifecycle, capacity SQL, scan
BEL/.agents/rules/client.md      glob     — React/Tailwind/asset conventions
```

Limits to respect: **24 KB per file**, **20,000-token aggregate** for always-on
rules (exceed it and Antigravity silently demotes the biggest files to pointers).

Add a rule when you correct the agent the *second* time on the same thing. Not
the first time — one-off corrections belong in the prompt.

---

## 4. The BEL build sequence

One conversation per row. Finish, commit, start the next. This is the whole
discipline that keeps spend low.

| # | Task | Command | Model |
|---|---|---|---|
| 1 | Verify schema + seed against Supabase | plain prompt | Carbon High |
| 2 | Wire `/api/events` into the tickets page | `/plan` then execute | Orchestrator |
| 3 | Checkout page + Razorpay handoff | `/plan /grill-me` | Orchestrator, Opus planner |
| 4 | Ticket result page + QR rendering | `/swarm` (3 workers) | Hydrogen + Sonnet verifier |
| 5 | Email delivery (Resend) | plain prompt | Hydrogen Medium |
| 6 | Gate scanner UI `/admin/scan` | plain prompt | Hydrogen Medium |
| 7 | Admin dashboard (sales, orders, refunds) | `/swarm` split by page | Hydrogen + verifier |
| 8 | Race-condition audit of refund/expiry | `/boost` | Orchestrator, Neon Extra |
| 9 | Pre-launch security review | single prompt | **Opus 5.5 High** |
| 10 | Image optimisation (14 MB → WebP) | single prompt | Hydrogen Low |

### Prompt 1 — schema check

```
Read server/db/schema.sql and server/db/seed.sql. I am about to run them against
a fresh Supabase database. List only real defects that would break on first run:
syntax, constraint ordering, missing indexes, anything that breaks idempotency.
Then the exact psql/command sequence to apply them. No refactoring, no new features.
```

### Prompt 2 — events wiring

```
/plan Replace the hardcoded MAIN_EVENTS / SELECTION_SUBTICKETS arrays in
client/src/pages/TicketsPage.tsx with data from api.getEvents() in
client/src/lib/api.ts. Keep the existing BelTicket rendering and visual design
exactly. Map slug -> the existing id system so deep links (#/tickets?id=finale)
still work. Show evals: loading, error, sold-out.

Then implement only the plan. Run tsc --noEmit when done, nothing else.
```

### Prompt 3 — checkout (highest-value conversation)

```
/plan /grill-me Build /checkout for the BEL site: buyer picks qty for one event
ticket type, enters name/email/phone, then pays via Razorpay. Server already
exposes POST /api/orders and GET /api/orders/:id, and openRazorpay() exists in
client/src/lib/api.ts.

Decide with me: hold countdown UX, what the user sees while the webhook confirms,
retry when the hold expires, and how the ticket result screen is reached.
Design must match the existing gold #C5A15A / ink #0B0B0A language.
```

### Prompt 4 — swarm (only genuinely parallel work)

```
/swarm Build three independent files for the ticket result flow:
client/src/pages/TicketPage.tsx (shows api.getTicket(code) data using the
BelTicket visual language), client/src/components/QrCode.tsx (renders a QR from
a plain code string via the qrcode npm package), and a vitest test for the
scan-result reducer. One worker per file, verifier on a different model.
Verifier runs tsc --noEmit and reports only real errors.
```

### Prompt 8 — the hard one

```
/boost The webhook can confirm a payment after the hold has expired and the
ticket was resold. server/src/routes/webhooks.ts attempts to sell from free
capacity and otherwise refunds. Prove whether there is any interleaving where a
customer is charged and gets neither a ticket nor a refund. Do not modify code
until you show the trace.
```

---

## 5. Slash commands: when each one is worth its cost

| Command | Cost | Use when |
|---|---|---|
| plain prompt | 1× | You know the task and the file |
| `/plan` | ~1.2× | Multi-file change; you want approval before edits |
| `/grill-me` | ~1.5× | Requirements are underspecified (pricing rules, refund policy, admin scope) |
| `/plan /grill-me` | ~1.8× | Best value before any new subsystem. **Start here for checkout + admin.** |
| `/swarm` | 3–5× | Work splits across independent files. Never for one file |
| `/boost` | 4–8× | Correctness under concurrency, money, races. Never for UI |
| `/teamwork` | 10×+ | Multi-day migrations. Not needed for BEL |

`/grill-me` is the highest-ROI command you have: 20 questions now prevents an
agent inventing a refund policy that costs you real money later.

---

## 6. Quota facts worth internalising

- **Two separate pools**: Gemini models and Claude/GPT models each have their
  own 5-hour and weekly limits. Spending Opus does not borrow from Gemini.
- **Pro refreshes every 5 hours**; the weekly cap is the real constraint.
- **Extra thinking tiers** (`neon-xhigh`) consume far more than Medium for the
  same task. Use them where answers are expensive to get wrong, not for edits.
- **Overage credits**: keep `Settings → AI Credit Overages` on **Never** while
  learning the routing. Turn it on deliberately, not by accident.
- Claude Sonnet 5.5 / Opus 5.5 require a **paid** Pro plan (not a trial).

---

## 7. Daily loop (copy this)

1. Open the repo, check it's a Git repo with a clean tree. Commit before the agent edits.
2. Start a **new** conversation for the one task.
3. Pick the command from §5 and the model from §1. Don't think about it further.
4. Ask for `tsc --noEmit` as proof, then review the diff yourself.
5. Commit. Close the conversation. Never append "also, while you're here…".
6. Once a week: `/usage` (CLI) or Settings to see which pool you're draining.

---

## 8. What "top level output" actually requires from you

The agent can write the code. It cannot decide these, and it will invent them if
you don't:

- Refund policy when payment lands after expiry
- Whether a hold releases the seat immediately or after a grace period
- Qty limits per order and per phone number
- What staff see when a ticket is already used
- Whether the admin dashboard can refund, and who can do it

Answer those once, in a `/grill-me` conversation, and the code quality follows.
Skip them and you will pay again and again in rework.
