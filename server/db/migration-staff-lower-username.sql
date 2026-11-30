-- Idempotent migration: case-insensitive uniqueness for staff usernames.
-- Apply manually when ready: cd server && npm run db:apply -- db/migration-staff-lower-username.sql

create unique index if not exists staff_username_lower_uidx
  on staff (lower(username));
