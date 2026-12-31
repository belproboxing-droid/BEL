import { pool, withTransaction } from '../db.js'
import { refundInFull } from '../lib/razorpay.js'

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

/**
 * Safety net for refunds that failed after a payment landed on a sold-out order.
 * Claims a few stale `refund_pending` orders (stamping refund_attempted_at in the
 * same statement so concurrent instances skip them), then calls Razorpay OUTSIDE
 * any transaction. Records intent first: status stays refund_pending until the
 * refund call succeeds.
 */
export async function retryPendingRefunds(limit = 5): Promise<number> {
  const claimed = await pool.query<{ id: string; razorpay_payment_id: string; amount_paise: number }>(
    `update orders o
        set refund_attempted_at = now()
      where o.id in (
        select id from orders
         where status = 'refund_pending'
           and razorpay_payment_id is not null
           and created_at < now() - interval '30 minutes'
           and (refund_attempted_at is null or refund_attempted_at < now() - interval '10 minutes')
         order by created_at
         limit $1
         for update skip locked
      )
      returning o.id, o.razorpay_payment_id, o.amount_paise`,
    [limit],
  )

  let done = 0
  for (const order of claimed.rows) {
    try {
      await refundInFull(order.razorpay_payment_id, order.amount_paise, 'Automatic retry: seats unavailable at payment confirmation')
      await pool.query(`update orders set status = 'refunded' where id = $1 and status = 'refund_pending'`, [order.id])
      done += 1
    } catch (error) {
      console.error(`[refund-retry] ALERT: refund failed for order ${order.id}`, error)
    }
  }
  return done
}

export function startExpiryJob(intervalMs = 60_000): NodeJS.Timeout {
  const timer = setInterval(() => {
    retryPendingRefunds()
      .then((count) => {
        if (count > 0) console.log(`[refund-retry] refunded ${count} pending order(s)`)
      })
      .catch((error) => console.error('[refund-retry] failed', error))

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
