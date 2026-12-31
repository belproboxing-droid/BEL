-- BEL ticketing schema. Safe to re-run on an empty database.
create extension if not exists pgcrypto;

-- ─────────────────────────────────────────────────────────────
-- Catalogue
-- ─────────────────────────────────────────────────────────────
create table if not exists events (
  id          uuid primary key default gen_random_uuid(),
  slug        text not null unique,
  title       text not null,
  venue       text not null,
  city        text not null,
  starts_at   timestamptz not null,
  status      text not null default 'on_sale',   -- draft | on_sale | sold_out | closed
  season      smallint not null default 1,
  hero_image  text,
  created_at  timestamptz not null default now()
);

-- Idempotent migration for databases created before `season` existed.
alter table events add column if not exists season smallint not null default 1;
create table if not exists ticket_types (
  id           uuid primary key default gen_random_uuid(),
  event_id     uuid not null references events(id) on delete cascade,
  name         text not null,
  price_paise  integer not null check (price_paise >= 0),
  original_price_paise integer check (original_price_paise >= price_paise),
  capacity     integer not null check (capacity > 0),
  sold         integer not null default 0 check (sold >= 0),
  held         integer not null default 0 check (held >= 0),
  active       boolean not null default true,
  sale_start   timestamptz,
  sale_end     timestamptz,
  -- Makes seeding idempotent and stops duplicate tiers per event.
  constraint ticket_types_event_name_unique unique (event_id, name),
  -- The invariant that makes overselling impossible.
  constraint ticket_types_never_oversold check (sold + held <= capacity)
);

create index if not exists ticket_types_event_idx on ticket_types (event_id);

-- Idempotent migration for databases created before `original_price_paise` existed.
alter table ticket_types add column if not exists original_price_paise integer;

-- ─────────────────────────────────────────────────────────────
-- Orders (an order starts life as a "hold", then becomes paid/expired)
-- ─────────────────────────────────────────────────────────────
create table if not exists orders (
  id                  uuid primary key default gen_random_uuid(),
  buyer_name          text not null,
  buyer_email         text not null,
  buyer_phone         text not null,
  amount_paise        integer not null check (amount_paise > 0),
  status              text not null default 'held'
                      constraint orders_status_check
                      check (status in ('held','paid','expired','failed','refund_pending','refunded')),
  hold_expires_at     timestamptz not null,
  razorpay_order_id   text unique,
  razorpay_payment_id text,
  access_token_hash   text,
  created_at          timestamptz not null default now(),
  paid_at             timestamptz
);

-- Idempotent migration for databases created before `access_token_hash` existed.
alter table orders add column if not exists access_token_hash text;
alter table orders add column if not exists refund_attempted_at timestamptz;

create index if not exists orders_status_expiry_idx on orders (status, hold_expires_at);
create index if not exists orders_email_idx on orders (lower(buyer_email));
-- Admin order list does ORDER BY created_at DESC LIMIT n.
create index if not exists orders_created_at_idx on orders (created_at desc);

create table if not exists order_items (
  order_id        uuid not null references orders(id) on delete cascade,
  ticket_type_id  uuid not null references ticket_types(id),
  qty             integer not null check (qty between 1 and 10),
  unit_price_paise integer not null check (unit_price_paise >= 0),
  primary key (order_id, ticket_type_id)
);

create index if not exists order_items_ticket_type_idx on order_items (ticket_type_id);

-- ─────────────────────────────────────────────────────────────
-- Tickets: one row per human, per unique single-use code
-- ─────────────────────────────────────────────────────────────
create table if not exists tickets (
  id             uuid primary key default gen_random_uuid(),
  order_id       uuid not null references orders(id) on delete cascade,
  ticket_type_id uuid not null references ticket_types(id),
  code           text not null unique,
  holder_name    text not null,
  status         text not null default 'valid'
                 check (status in ('valid','used','void')),
  used_at        timestamptz,
  scanned_by     text,
  created_at     timestamptz not null default now()
);

create index if not exists tickets_order_idx on tickets (order_id);
-- Foreign keys are not auto-indexed by Postgres.
create index if not exists tickets_ticket_type_idx on tickets (ticket_type_id);

-- ─────────────────────────────────────────────────────────────
-- Webhook idempotency: Razorpay retries, we must not double-issue
-- ─────────────────────────────────────────────────────────────
create table if not exists payment_events (
  id          text primary key,          -- Razorpay event id, e.g. evt_xxx
  type        text not null,
  received_at timestamptz not null default now()
);

-- ─────────────────────────────────────────────────────────────
-- Admin / audit (scanner + dashboard)
-- ─────────────────────────────────────────────────────────────
create table if not exists audit_log (
  id        bigserial primary key,
  actor     text not null,
  action    text not null,
  entity    text,
  entity_id text,
  meta      jsonb,
  ip        text,
  at        timestamptz not null default now()
);

create index if not exists audit_log_at_idx on audit_log (at desc);

-- ─────────────────────────────────────────────────────────────
-- Staff accounts, sessions, email deliveries, and recovery OTPs
-- ─────────────────────────────────────────────────────────────
create table if not exists staff (
  id               uuid primary key default gen_random_uuid(),
  username         text not null unique,
  email            text,
  password_hash    text not null,
  role             text not null
                   constraint staff_role_check
                   check (role in ('admin', 'scanner')),
  active           boolean not null default true,
  reset_token_hash text,
  reset_expires_at timestamptz,
  created_at       timestamptz not null default now()
);

-- Idempotent migrations for databases created before these columns/indexes existed.
alter table staff add column if not exists email text;
alter table staff add column if not exists reset_token_hash text;
alter table staff add column if not exists reset_expires_at timestamptz;

create unique index if not exists staff_username_lower_uidx
  on staff (lower(username));

create index if not exists staff_email_lower_idx
  on staff (lower(email))
  where email is not null;

create index if not exists staff_reset_token_hash_idx
  on staff (reset_token_hash)
  where reset_token_hash is not null;

create table if not exists staff_sessions (
  token_hash text primary key,
  staff_id   uuid not null references staff(id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists staff_sessions_staff_idx on staff_sessions (staff_id);
create index if not exists staff_sessions_expires_idx on staff_sessions (expires_at);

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

create table if not exists recovery_otps (
  id          uuid primary key default gen_random_uuid(),
  phone       text not null,
  email       text not null default '',
  code_hash   text not null,
  expires_at  timestamptz not null,
  attempts    integer not null default 0 check (attempts >= 0),
  consumed_at timestamptz,
  created_at  timestamptz not null default now()
);

alter table recovery_otps add column if not exists email text not null default '';
create index if not exists recovery_otps_phone_idx on recovery_otps (phone, created_at desc);
create index if not exists orders_phone_idx on orders (buyer_phone);

-- ─────────────────────────────────────────────────────────────
-- Reporting view (read-only, no app code depends on it).
-- Supabase's Table Editor shows ticket_types with only an event_id UUID,
-- which is unreadable. This joins event + pass in one row for humans.
-- It is NOT a source of truth: writes still go to ticket_types.
-- ─────────────────────────────────────────────────────────────
create or replace view v_pass_inventory as
select e.season,
       e.slug                       as event_slug,
       e.title                      as event_title,
       e.starts_at,
       e.venue,
       e.status                     as event_status,
       t.id                         as ticket_type_id,
       t.name                       as pass_name,
       t.price_paise,
       t.original_price_paise,
       t.capacity,
       t.sold,
       t.held,
       (t.capacity - t.sold - t.held) as remaining
  from events e
  join ticket_types t on t.event_id = e.id
 order by e.season, e.starts_at, t.name;
