-- Bind recovery OTPs to a (phone, email) pair. Safe to re-run.
-- Old OTP rows get email '' and can never match a verify request.
alter table recovery_otps add column if not exists email text not null default '';
create index if not exists recovery_otps_email_idx on recovery_otps (email, created_at desc);
-- Supports the per-phone / per-email open-hold cap in POST /orders.
create index if not exists orders_held_phone_idx on orders (buyer_phone) where status = 'held';
create index if not exists orders_held_email_idx on orders (lower(buyer_email)) where status = 'held';
alter table orders add column if not exists refund_attempted_at timestamptz;
