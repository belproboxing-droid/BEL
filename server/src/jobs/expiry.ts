import { pool, withTransaction } from '../db.js'

/**
 * Releases capacity from holds that were never paid.
 * Runs every minute; the work is a few indexed UPDATEs even at scale, because
 * `orders (status, hold_expires_at)` and `order_items (order_id)` are indexed.
 */
export async function expireHolds(): Promise<number> {
  return withTransaction(async (client) => {
    const expired = await client.query<{ id: string }>(
      `with doomed as (
         select id
           from orders
          where status = 'held'
            and hold_expires_at < now()
          order by id
          for update skip locked
       )
       update orders o
          set status = 'expired'
         from doomed
        where o.id = doomed.id
       returning o.id`,
    )
    if (expired.rowCount === 0) return 0

    const ids = expired.rows.map((row) => row.id)

    // Aggregate across all expired orders per tier and lock ticket_types in
    // deterministic ascending ticket_type_id order to match orders.ts/webhooks.ts.
    const toRelease = await client.query<{ ticket_type_id: string; qty: number }>(
      `select ticket_type_id, sum(qty)::int as qty
         from order_items
        where order_id = any($1::uuid[])
        group by ticket_type_id
        order by ticket_type_id`,
      [ids],
    )

    for (const row of toRelease.rows) {
      await client.query(
        `update ticket_types
            set held = greatest(held - $2, 0)
          where id = $1`,
        [row.ticket_type_id, row.qty],
      )
    }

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
