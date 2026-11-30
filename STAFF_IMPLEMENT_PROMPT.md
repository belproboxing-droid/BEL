# Staff Management — Implementation Prompt

**Model: Gemini 4 Hydrogen → High thinking**
**New conversation at `/home/iron_stark/Projects/BEL`**

Paste everything below, then paste the approved plan text at the marked line.

---

```
Implement the approved staff-management plan exactly. Change only the files
listed in the plan. Targeted edits only.

Hard rules:
- Do NOT apply the migration to the live database. Report its path only.
- Do NOT run dev servers, do NOT run npm run build, do NOT commit.
- Do NOT install packages.
- Do NOT read or print .env values.
- Do NOT touch audit fixes, BelTicket, TicketsPage, Navbar, Footer, or styling.

Corrections to the plan — apply these too:
1. In §H use `cd client && npx tsc -b --noEmit` (per AGENTS.md), not plain
   `npx tsc --noEmit`.
2. Import `isUniqueViolation` from server/src/db.ts and map any Postgres 23505
   from staff INSERT/UPDATE to `409 USERNAME_TAKEN`, in addition to the
   explicit lower(username) pre-check. Never let it become a 500.
3. Keep the migration unapplied and report its path. I will apply it.

Verification commands (run these, nothing else):
  cd server && npm run typecheck
  cd client && npx tsc -b --noEmit

Report: files changed, migration path, both typecheck outputs, and the result
of the 7 stubbed staff tests. Stop after that.

--- PASTE THE APPROVED PLAN TEXT BELOW THIS LINE ---
```
