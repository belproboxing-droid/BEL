-- Idempotent migration: add 'refund_pending' to orders.status check constraint.
-- Supports durable refund intent persistence before calling Razorpay (S2).
-- Safe to run repeatedly on existing or fresh databases.

do $$
declare
  c_name text;
begin
  -- Drop any existing check constraint on orders.status that does not yet allow 'refund_pending'.
  for c_name in
    select con.conname
      from pg_constraint con
      join pg_class rel on rel.oid = con.conrelid
      join pg_namespace nsp on nsp.oid = rel.relnamespace
     where nsp.nspname = current_schema()
       and rel.relname = 'orders'
       and con.contype = 'c'
       and pg_get_constraintdef(con.oid) ilike '%status%'
       and pg_get_constraintdef(con.oid) not ilike '%refund_pending%'
  loop
    execute format('alter table orders drop constraint %I', c_name);
  end loop;

  if not exists (
    select 1
      from pg_constraint con
      join pg_class rel on rel.oid = con.conrelid
      join pg_namespace nsp on nsp.oid = rel.relnamespace
     where nsp.nspname = current_schema()
       and rel.relname = 'orders'
       and con.contype = 'c'
       and con.conname = 'orders_status_check'
  ) then
    alter table orders
      add constraint orders_status_check
      check (status in ('held', 'paid', 'expired', 'failed', 'refund_pending', 'refunded'));
  end if;
end $$;
