-- Idempotent migration:
-- 1. Add orders.access_token_hash for per-order bearer token verification on GET /api/orders/:id.
--    Nullable so existing legacy rows stay valid and fail closed on unauthenticated lookup.
-- 2. Apply last, after the BEL schema. Leave unrelated public tables alone.
alter table orders add column if not exists access_token_hash text;

revoke all on public.events, public.ticket_types, public.orders, public.order_items,
  public.tickets, public.payment_events, public.audit_log, public.staff,
  public.staff_sessions, public.email_deliveries, public.recovery_otps,
  public.v_pass_inventory from anon, authenticated;
