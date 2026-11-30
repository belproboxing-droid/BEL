# Full Codebase Audit Brief — BEL

Give this file to Antigravity. It is a **read-only audit**: no edits, no installs,
no servers, no builds. The deliverable is one Markdown report.

---

## 0. Model to use

| Phase | Model | Thinking |
|---|---|---|
| **Whole audit (default)** | **Gemini 4 Neon** | **High** |
| Final money/race verification only | **Gemini 4 Neon** | **Extra** (`xhigh`) |
| Independent second opinion on server only | **Claude Opus 5.5** | High (separate quota pool — optional, skip if unavailable) |

**Why Neon:** the repo is ~8,900 lines of TS/TSX across ~40 files. Neon's
512K context holds the whole codebase in one conversation; every other model
forces chunked reads, which costs more and loses cross-file reasoning. Use
`Extra` **only** for the last step (payments/races), never for file reading.

**If Neon is not in your picker:** use your best available model but split the
work into separate conversations by phase (one per row in §4), then paste the
phase reports into a new conversation for the final synthesis. Do not try to
audit the whole repo in one chat on a small-context model.

Do **not** use `/swarm` for this. The phases depend on each other, and each
worker would re-read the repo. Do not use `/teamwork`.

---

## 1. Copy-paste this prompt into a NEW conversation

```
You are performing a read-only, full-codebase audit of the BEL project at
/home/iron_stark/Projects/BEL. Follow FULL_CODEBASE_AUDIT_BRIEF.md exactly.

HARD RULES
- Do NOT modify, create, rename, or delete any file. No npm install, no
  npm run build, no dev servers, no database writes.
- NEVER read or print server/.env, client/.env.local, or any key/secret/token.
  If you need to check an env var exists, check only the variable NAME with
  grep -l / grep -o, never its value.
- Ignore node_modules, package-lock.json, *.webp, *.png, *.jpg, .git/ and the
  Antigravity brain directory.
- Read files with targeted reads/grep first. Do not dump whole large files
  "just in case". TicketsPage.tsx is 1855 lines; read only the region needed.
- If a conclusion is not provable from code you actually read, label it
  HYPOTHESIS. Never present a guess as a finding.

CONTEXT (given, do not re-derive)
- client/: React 19 + TS + Vite 8 + Tailwind 4, deployed on Vercel, hash routes.
- server/: Fastify 5 + TS + raw pg + Zod, intended for Railway; Postgres on
  Supabase Tokyo; Razorpay webhook is the payment source of truth.
- 20 events (Season 1 + Season 2), integer paise money, hold→paid→ticket flow.
- Razorpay keys are still placeholders; payments have never been exercised.
- Test ticket code BELTEST1234 exists in the live DB and is currently valid.

AUDIT THE SIX AREAS IN §4, IN ORDER. Then produce the report in §3.
Report only real defects, ranked. Maximum 25 findings.
```

---

## 2. What "very precise" means for the report

Every finding MUST have all six fields. A finding missing any field is noise:

| Field | Requirement |
|---|---|
| ID | `A1`, `S1`, `C1`… stable short id |
| Severity | `CRITICAL` / `HIGH` / `MEDIUM` / `LOW` / `NIT` (rubric below) |
| Location | Exact `path:line` (and symbol/function name) |
| Evidence | Quote the 1–5 lines that prove it |
| Impact | What concretely breaks, for whom, under what condition |
| Repro or proof | The exact request/state/interleaving that triggers it; or "static proof" with reasoning |
| Fix sketch | 1–3 sentences, naming the file and approach (NO code dump) |
| Confidence | `CONFIRMED` (read the code) or `HYPOTHESIS` (needs a runtime test) |

**Severity rubric**
- `CRITICAL` — money lost, tickets duplicated/oversold, customer PII exposed, admin bypassed.
- `HIGH` — checkout blocked, payment never confirms, wrong price charged, data corruption under load.
- `MEDIUM` — broken UI state, wrong data shown, request fails under realistic load.
- `LOW` — accessibility, stale docs, dead code, inconsistent naming.
- `NIT` — style, formatting, wording.

**Report structure**

1. Verdict — one paragraph: ship / don't ship, and the one thing that matters most.
2. Findings table — IDs, severity, location, one-line summary (sorted worst first).
3. Full findings — one block per finding, six fields above.
4. Not-yet-testable — list what needs Razorpay keys / a real DB load test / a browser.
5. Strengths — max 5 bullets, things deliberately done right (so they aren't "fixed" by accident).
6. Suggested fix order — dependency-ordered, not severity-ordered.

---

## 3. Output format (exact)

Write the report to a NEW file:

```
/home/iron_stark/Projects/BEL/AUDIT_REPORT.md
```

Then reply with only: the file path, number of findings per severity, and the
top 3 findings. Do NOT paste the whole report into the chat.

---

## 4. Audit areas, in order (one pass, same conversation)

### A. Config, secrets, deployment (`A*`)
- `server/src/env.ts`: are all env vars validated, with sane types and bounds?
- `server/src/index.ts`: CORS origins, `trustProxy`, global/route rate limits,
  error handler leaking driver messages, graceful shutdown, cron registration.
- Vite/Vercel: is there a rewrite from `api.belofficial.in` to the backend?
  Does `VITE_API_URL` point to the right host in production?
- Any secret, token, key or PII reachable from `client/`? (Check names only.)
- Docs vs reality: README, AGENTS.md, playbook, schema comments.

### S. Server correctness and money (`S*`) — highest value, spend most effort here
- `server/db/schema.sql`: constraints, FKs, indexes, the `sold + held <= capacity`
  invariant, idempotency of applies, `original_price_paise` migration.
- `server/src/routes/orders.ts`: qty validation, duplicate merging, atomic hold,
  server-side pricing, Razorpay call outside the transaction, failure after the
  hold is created but before `razorpay_order_id` is saved — what happens?
- `server/src/routes/webhooks.ts`: raw-body signature verification, event-id
  idempotency, `for update` ordering, expired-order re-sell path, refund path,
  release-on-failure, partial multi-item confirmation, retry behaviour.
- `server/src/jobs/expiry.ts`: release correctness, race with the webhook,
  cron running on multiple instances, `unref()` semantics.
- `server/src/routes/admin.ts`: auth comparison, scan atomicity, PII in
  responses, unbounded `limit`, audit-log table written anywhere?
- `server/src/routes/tickets.ts` + `events.ts`: cache headers, PII, stale data,
  sold-out reporting.
- `server/src/lib/codes.ts`: randomness, collision policy, code length.

### C. Client correctness (`C*`)
- `client/src/App.tsx`: route resolution order, hashchange handling, stale
  `ticketCode` when navigating between ticket codes, transition state, lazy load.
- `client/src/lib/api.ts`: `ApiError`, URL construction, headers, 401/404 handling.
- `client/src/pages/TicketsPage.tsx`: season grouping, synthetic selection card
  ordering, sold-out gating, deep links/aliases, mobile select, `remaining === 1`
  vs booking more than 1, price formatting.
- `client/src/pages/TicketPage.tsx`, `ScanPage.tsx`, `components/QrCode.tsx`:
  loading/error/404, token storage, duplicate-scan cooldown, cleanup, QR value.
- Any hardcoded data left that should come from the API.

### P. Performance / load (`P*`)
- Target: ~15,000 daily visitors, ~1,000 concurrent users.
- Bundle weight, image weight, lazy loading, cache lifetimes, DB query counts
  per request, connection pool math (`PG_POOL_MAX × instances ≤ pool size`),
  N+1 queries, rate-limit ceilings vs real traffic behind one NAT IP.
- State clearly which claims are unverified without a load test.

### X. Cross-cutting consistency (`X*`)
- Names/ids/slugs used in client vs server vs DB — any mismatch.
- Money units everywhere (paise vs rupees), rounding, display-only conversion.
- Anything that would break when Season 3 is added, or when two API instances run.

After the six passes, do the final `Neon / Extra` step in §5.

---

## 5. Final step — change model to Neon / Extra

Paste this into the SAME conversation after the first report is written:

```
Now switch to Extra thinking. Re-examine ONLY the money paths from S*.

Prove or disprove, with an explicit step-by-step interleaving:

1. Two buyers race for the last ticket. Can both be charged?
2. A hold expires at the same moment the webhook confirms. Can the customer be
   charged and get neither a ticket nor a refund?
3. A multi-item order (qty 5 + qty 5) partially fails mid-confirmation. Is the
   state atomic, and is the customer refunded exactly once?
4. Razorpay retries a webhook 5 times. Can tickets be double-issued or a refund
   fired twice?
5. The expiry cron runs on 2 API instances simultaneously. Can capacity be
   released twice, inflating availability?

For each: give the interleaving table (transaction A / transaction B / DB row),
then verdict SAFE or BUG, then the exact line that saves or breaks it. Do not
edit code. Append this section to AUDIT_REPORT.md as "§7 Money-path proofs".
```

---

## 6. Token discipline for this audit

- One conversation, read-only. Do not start 5 parallel subagents; they re-read
  the same repo and cost 5×.
- Cap file reads: `TicketsPage.tsx` never more than 300 lines at a time.
- Do not paste file contents into the chat — reference `path:line` instead.
- No `npm run build`, no dev servers, no full `npm run lint` (it has 4 known
  pre-existing errors in untouched files). `npx tsc -b --noEmit` only if a
  finding needs compile confirmation.
- If an investigation stalls after 2 attempts, stop and mark HYPOTHESIS rather
  than drilling further.
- Kill the conversation after the report is written. Do not continue with
  "also, while you're here…".

---

## 7. What I will check when you bring the report back

- At least one finding with a `path:line` and quoted evidence, not just advice.
- Every CRITICAL/HIGH has a repro or an explicit interleaving.
- Payments findings are marked CONFIRMED vs HYPOTHESIS honestly.
- No finding recommends a rewrite of `TicketsPage.tsx` or `BelTicket`.
- "Strengths" does not include anything that is actually broken.
