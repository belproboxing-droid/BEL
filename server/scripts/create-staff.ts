import 'dotenv/config'
import { randomBytes, scrypt } from 'node:crypto'
import { promisify } from 'node:util'
import pg from 'pg'

const scryptAsync = promisify(scrypt)
const SCRYPT_KEYLEN = 64

/**
 * Staff provisioning CLI. Deliberately avoids importing src/env.ts so staff
 * accounts can be created with only DATABASE_URL and STAFF_PASSWORD.
 *
 * Usage:
 *   STAFF_PASSWORD=<min-12-char-password> npm run staff:create -- <username> <admin|scanner>
 */
const rawUsername = process.argv[2]
const rawRole = process.argv[3]
const password = process.env.STAFF_PASSWORD

if (!rawUsername || !rawRole) {
  console.error('Usage: STAFF_PASSWORD=<password> npm run staff:create -- <username> <admin|scanner>')
  process.exit(1)
}

const username = rawUsername.trim().toLowerCase()
if (!/^[a-z0-9._-]{3,40}$/.test(username)) {
  console.error('Invalid username: use 3–40 lowercase letters, digits, dots, underscores, or hyphens.')
  process.exit(1)
}

if (rawRole !== 'admin' && rawRole !== 'scanner') {
  console.error('Invalid role: must be "admin" or "scanner".')
  process.exit(1)
}

if (!password || password.length < 12) {
  console.error('Refused: STAFF_PASSWORD must be set and at least 12 characters long.')
  process.exit(1)
}

const connectionString = process.env.DATABASE_URL
if (!connectionString) {
  console.error('DATABASE_URL is not set in server/.env')
  process.exit(1)
}

// Matches hashPassword() format in src/lib/auth.ts (`16-byte-hex-salt:64-byte-hex-scrypt`).
const salt = randomBytes(16).toString('hex')
const derived = (await scryptAsync(password, salt, SCRYPT_KEYLEN)) as Buffer
const passwordHash = `${salt}:${derived.toString('hex')}`

const pool = new pg.Pool({
  connectionString,
  ssl: /localhost|127\.0\.0\.1/.test(connectionString) ? undefined : { rejectUnauthorized: false },
  max: 1,
})

try {
  const { rows } = await pool.query<{ username: string; role: string }>(
    `insert into staff (username, password_hash, role, active)
     values ($1, $2, $3, true)
     on conflict (username) do update
       set password_hash = excluded.password_hash,
           role = excluded.role,
           active = true
     returning username, role`,
    [username, passwordHash, rawRole],
  )
  const created = rows[0]!
  console.log(`Staff account ready: ${created.username} (${created.role})`)
} finally {
  await pool.end()
}
