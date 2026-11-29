import { pool, withTransaction } from '../db.js'

/**
 * Releases capacity from holds that were never paid.
 * Runs every minute; the work is a few indexed UPDATEs even at scale, because
 * `orders (status, hold_expires_at)` and `order_items (order_id)` are indexed.
 */
export async function expireHolds(): Promise<number> {
  return withTransaction(async (client) => {
    const expired = await client.query<{ id: string }>(
      `update orders
          set status = 'expired'
        where status = 'held'
          and hold_expires_at < now()
        returning id`,
    )
    if (expired.rowCount === 0) return 0

    const ids = expired.rows.map((row) => row.id)

    await client.query(
      `update ticket_types t
          set held = greatest(t.held - x.qty, 0)
         from order_items x
        where x.order_id = any($1::uuid[])
          and t.id = x.ticket_type_id`,
      [ids],
    )

    return expired.rowCount ?? 0
  })
}

export function startExpiryJob(intervalMs = 60_000): NodeJS.Timeout {
  const timer = setInterval(() => {
    expireHolds()
      .then((count) => {
        if (count > 0) console.log(`[expiry] released ${count} expired hold(s)`)
      })
      .catch((error) => console.error('[expiry] failed', error))
  }, intervalMs)

  // Do not keep the process alive just for the timer.
  timer.unref()
  return timer
}

// Allow `tsx src/jobs/expiry.ts` as a one-shot cron entrypoint (Railway/Fly cron).
if (process.argv[1]?.endsWith('expiry.ts')) {
  const released = await expireHolds()
  console.log(`[expiry] released ${released} hold(s)`)
  await pool.end()
}
