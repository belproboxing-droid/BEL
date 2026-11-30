-- Idempotent migration: staff authentication, sessions, email deliveries, and phone recovery OTPs.
-- Safe to run repeatedly on existing or fresh databases.
-- Apply manually when ready: cd server && npm run db:apply -- db/migration-admin-staff.sql

create extension if not exists pgcrypto;

-- ─────────────────────────────────────────────────────────────
-- Staff accounts (admin + gate scanners)
-- ─────────────────────────────────────────────────────────────
create table if not exists staff (
  id            uuid primary key default gen_random_uuid(),
  username      text not null unique,
  password_hash text not null,
  role          text not null
                constraint staff_role_check
                check (role in ('admin', 'scanner')),
  active        boolean not null default true,
  created_at    timestamptz not null default now()
);

-- ─────────────────────────────────────────────────────────────
-- Staff sessions (only SHA-256 hash of session token is stored)
-- ─────────────────────────────────────────────────────────────
create table if not exists staff_sessions (
  token_hash text primary key,
  staff_id   uuid not null references staff(id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists staff_sessions_staff_idx on staff_sessions (staff_id);
create index if not exists staff_sessions_expires_idx on staff_sessions (expires_at);

-- ─────────────────────────────────────────────────────────────
-- Transactional email delivery log (one row per order + purpose)
-- ─────────────────────────────────────────────────────────────
create table if not exists email_deliveries (
  id          uuid primary key default gen_random_uuid(),
  order_id    uuid not null references orders(id) on delete cascade,
  purpose     text not null,
  status      text not null default 'pending'
              constraint email_deliveries_status_check
              check (status in ('pending', 'sent', 'failed')),
  attempts    integer not null default 0 check (attempts >= 0),
  provider_id text,
  error       text,
  created_at  timestamptz not null default now(),
  constraint email_deliveries_order_purpose_unique unique (order_id, purpose)
);

-- ─────────────────────────────────────────────────────────────
-- Phone-based ticket recovery OTPs (only salted hash is stored)
-- ─────────────────────────────────────────────────────────────
create table if not exists recovery_otps (
  id          uuid primary key default gen_random_uuid(),
  phone       text not null,
  code_hash   text not null,
  expires_at  timestamptz not null,
  attempts    integer not null default 0 check (attempts >= 0),
  consumed_at timestamptz,
  created_at  timestamptz not null default now()
);

create index if not exists recovery_otps_phone_idx on recovery_otps (phone, created_at desc);

-- Speeds up phone recovery and admin order phone lookup.
create index if not exists orders_phone_idx on orders (buyer_phone);
