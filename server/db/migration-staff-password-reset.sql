-- Idempotent migration: staff email and single-use password reset token columns.
-- Safe to run repeatedly on existing or fresh databases.
-- Apply manually when ready: cd server && npm run db:apply -- db/migration-staff-password-reset.sql

alter table staff add column if not exists email text;
alter table staff add column if not exists reset_token_hash text;
alter table staff add column if not exists reset_expires_at timestamptz;

create index if not exists staff_email_lower_idx
  on staff (lower(email))
  where email is not null;

create index if not exists staff_reset_token_hash_idx
  on staff (reset_token_hash)
  where reset_token_hash is not null;
