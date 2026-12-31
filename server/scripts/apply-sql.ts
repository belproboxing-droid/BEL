import 'dotenv/config'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import pg from 'pg'
import { connectionOptions } from '../src/connection.js'

/**
 * Migration runner. Deliberately does NOT import src/env.ts or src/db.ts:
 * applying schema must not require Razorpay keys or an admin token.
 * Only DATABASE_URL matters here.
 */
const file = process.argv[2]
if (!file) {
  console.error('Usage: npm run db:apply -- db/schema.sql')
  process.exit(1)
}

const connectionString = process.env.DATABASE_URL
if (!connectionString) {
  console.error('DATABASE_URL is not set in server/.env')
  process.exit(1)
}

const pool = new pg.Pool({
  ...connectionOptions(connectionString),
  max: 1,
  // DDL on a cold database can take a few seconds; the app's 5s timeout is too tight here.
  statement_timeout: 60_000,
  lock_timeout: 3000,
})

// Fixed list for Supabase. Never glob db/ because it includes destructive cleanup.
const releaseFiles = [
  'schema.sql',
  'migration-admin-staff.sql',
  'migration-staff-password-reset.sql',
  'migration-staff-lower-username.sql',
  'migration-orders-refund-pending.sql',
  'migration-recovery-otp-email.sql',
  'migration-order-access-token.sql',
]

try {
  if (file === '--release-check' || file === '--release-apply') {
    const scripts = await Promise.all(releaseFiles.map((name) => readFile(resolve('db', name), 'utf8')))
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      await client.query('SET LOCAL search_path = public')
      for (const [i, sql] of scripts.entries()) {
        console.log('Checking', releaseFiles[i])
        await client.query(sql)
      }
      const checks = await client.query(`
        select exists (select from pg_constraint where conrelid = 'ticket_types'::regclass
                      and conname = 'ticket_types_never_oversold' and convalidated) as capacity,
               not exists (select from ticket_types where original_price_paise < price_paise) as prices,
               not exists (select from information_schema.table_privileges
                           where table_schema = 'public' and grantee in ('anon','authenticated','PUBLIC')
                           and table_name in ('events','ticket_types','orders','order_items','tickets',
                             'staff','staff_sessions','payment_events','recovery_otps','email_deliveries',
                             'audit_log','v_pass_inventory')) as grants`)
      console.log(checks.rows[0])
      if (!Object.values(checks.rows[0]).every((value) => value === true)) {
        throw new Error('Release checks failed')
      }
      const commit = file === '--release-apply'
      await client.query(commit ? 'COMMIT' : 'ROLLBACK')
      console.log(commit ? 'Release applied' : 'Rehearsal rolled back')
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    } finally {
      client.release()
    }
  } else {
    const sql = await readFile(resolve(process.cwd(), file), 'utf8')
    await pool.query(sql)
    console.log(`applied ${file}`)
  }
} catch (error) {
  // Database errors can contain customer rows or connection strings.
  const code = (error as { code?: string }).code
  console.error('Database operation failed', code ?? 'Check SQL and configuration')
  process.exitCode = 1
} finally {
  await pool.end()
}
