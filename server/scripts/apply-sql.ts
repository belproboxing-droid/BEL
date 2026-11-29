import 'dotenv/config'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import pg from 'pg'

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
  connectionString,
  ssl: /localhost|127\.0\.0\.1/.test(connectionString) ? undefined : { rejectUnauthorized: false },
  max: 1,
  // DDL on a cold database can take a few seconds; the app's 5s timeout is too tight here.
  statement_timeout: 60_000,
})

const sql = await readFile(resolve(process.cwd(), file), 'utf8')
await pool.query(sql)
console.log(`applied ${file}`)
await pool.end()
