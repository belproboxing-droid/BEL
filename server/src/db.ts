import pg from 'pg'
import { connectionOptions } from './connection.js'
import { env } from './env.js'

/**
 * One shared pool for the whole process. Keep `max` small: Postgres spends
 * memory per connection, and a handful of pool clients already saturates a
 * single-row UPDATE. Queueing in the pool is correct behaviour, not a bug.
 */
export const pool = new pg.Pool({
  ...connectionOptions(env.databaseUrl, env.databaseCaCert),
  max: env.pgPoolMax,
  // A stuck transaction must never hold a row lock indefinitely.
  statement_timeout: 5_000,
  idle_in_transaction_session_timeout: 10_000,
})

// Prevent idle Supavisor/Postgres disconnects from crashing the Node process.
pool.on('error', (error) => {
  console.error('[pg pool] idle client error', error)
})

export type TxClient = pg.PoolClient

/** Run `fn` inside a transaction, rolling back on any throw. */
export async function withTransaction<T>(fn: (client: TxClient) => Promise<T>): Promise<T> {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const result = await fn(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    try {
      await client.query('ROLLBACK')
    } catch {
      // connection is already broken; nothing to roll back
    }
    throw error
  } finally {
    client.release()
  }
}

export function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: string }).code === '23505'
}
