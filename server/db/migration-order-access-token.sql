-- Idempotent migration:
-- 1. Add orders.access_token_hash for per-order bearer token verification on GET /api/orders/:id.
--    Nullable so existing legacy rows stay valid and fail closed on unauthenticated lookup.
-- 2. Belt-and-braces DB hardening: revoke all privileges on public tables from Supabase
--    Data API roles (`anon`, `authenticated`). Do NOT revoke `service_role` or `postgres`.
--
-- Note: Supabase default privileges may re-grant table access to `anon` / `authenticated`
-- whenever NEW tables are created in schema `public`. Re-run this migration after adding
-- any new table.
--
-- Safe to run repeatedly on existing or fresh databases.
-- Apply manually when ready: cd server && npm run db:apply -- db/migration-order-access-token.sql

alter table orders add column if not exists access_token_hash text;

revoke all on all tables in schema public from anon, authenticated;
