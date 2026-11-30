# Antigravity Prompt — Plan Staff Management (Admin Only)

**Model for planning: Gemini 4 Carbon — High thinking.**
**Model for execution (next conversation): Gemini 4 Hydrogen — High.**

Open a **new** conversation at `/home/iron_stark/Projects/BEL`, select **Carbon / High**, and paste:

```
PLAN ONLY. Do not edit files, do not install packages, do not run builds or dev
servers, do not apply migrations, do not commit. Produce a plan I can approve.

Goal: let the single admin manage staff accounts from the existing admin
dashboard: create staff, change passwords, change roles, deactivate/reactivate,
and delete staff. Gate scanners must never reach any of this.

Read only these files (plus AGENTS.md and payments.md if needed):
- server/src/lib/auth.ts
- server/src/routes/auth.ts
- server/src/routes/admin.ts
- server/scripts/create-staff.ts
- server/db/migration-admin-staff.sql
- client/src/pages/AdminPage.tsx
- client/src/lib/api.ts

Fixed rules — do not re-decide them:
1. Every staff endpoint is admin-only; scanner role gets 403.
2. An admin cannot delete, deactivate, or downgrade their OWN account.
3. The system must never end up with zero active admins: block deleting,
   deactivating, or downgrading the last active admin.
4. Deleting a staff row cascades their sessions (FK already does this).
5. Changing a password, role, or active flag invalidates ALL sessions for that
   staff member: delete from staff_sessions where staff_id = $1.
6. Passwords: min 12 chars, hashed with existing scrypt hashPassword(). Never
   return password_hash in any response. Never log a password.
7. Username uniqueness must be case-insensitive: add an idempotent unique index
   on lower(username) plus an application-level check on create/rename.
8. Every mutation writes audit_log (actor id, action, entity, entity_id, meta,
   ip). Meta must never contain passwords or session tokens.
9. GET /staff must return only id, username, role, active, created_at,
   session_count. No password_hash.
10. Keep existing login/logout/me, HttpOnly cookie, Origin/CSRF checks untouched.

Output a precise plan containing:
A. Endpoint table: method, path, role, request body, response shape, error codes.
   Use: GET /api/admin/staff, POST /api/admin/staff,
   PATCH /api/admin/staff/:id, DELETE /api/admin/staff/:id.
B. Exact files and symbols to change, with line ranges (no whole-file dumps).
C. Guard logic in pseudocode for: self-protection, last-active-admin protection,
   session invalidation, case-insensitive username check, audit writes.
D. New idempotent migration file name and the SQL it must contain (summary is
   fine, no code block longer than 15 lines). Do NOT apply it.
E. AdminPage changes: a "Staff" tab with table, Add Staff form, edit role,
   activate/deactivate, change password, delete with confirmation. Plain
   language, no new component library, no styling system changes.
F. client/src/lib/api.ts typed helpers to add.
G. Stubbed test cases for server/scripts/test-admin.ts: admin can create staff;
   scanner gets 403; cannot delete self; cannot remove last active admin;
   password change invalidates sessions; audit row written without secrets;
   case-insensitive duplicate username rejected.
H. Verification commands (tsc only, no build, no dev servers).

Number the steps 1..N (max 20). No code blocks longer than 15 lines.
Stop after producing the plan. Do not implement.
```

After the plan appears, **do not approve immediately** — paste it here. I'll check the self-protection and last-admin guards before you let it write code.

Then open a **new** conversation, model **Hydrogen / High**, and paste:

```
Implement this plan exactly. Change only the files listed. Do not apply the
migration, do not run dev servers, do not run npm run build, do not commit.
Run: cd server && npx tsc -p tsconfig.json --noEmit
and: cd client && npx tsc -b --noEmit
Report files changed and both tsc outputs.
<paste the approved plan here>
```
