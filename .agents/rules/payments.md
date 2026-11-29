---
trigger: model_decision
description: "Use when touching payments, orders, ticket issuing, refunds, webhooks, capacity, or the gate scanner."
---

# Payments & ticket invariants

## Order lifecycle
`held` → `paid` → (`refunded`) | `held` → `expired`

## Capacity
Only this statement may reserve stock. It must stay one statement, inside a
transaction, with no external calls around it:

```sql
update ticket_types set held = held + $2
 where id = $1 and capacity - sold - held >= $2
returning price_paise;
```

Zero rows = sold out. Never `select` then `update`.

## Confirming a payment
1. Verify `X-Razorpay-Signature` = HMAC-SHA256 of the **raw** body.
2. Insert the event id into `payment_events`; `on conflict do nothing`. If no row
   was inserted, the event is a duplicate — return 200 and stop.
3. Lock the order `for update`.
4. If order is `held`: `sold += qty, held -= qty`. If `expired`: sell only from
   `capacity - sold - held`. Throw `SoldOutDuringConfirm` if capacity is gone.
5. Insert one `tickets` row per person with a unique code.
6. If step 4 throws, refund in full. Never oversell to keep the money.

## Gate scan
One conditional update; never read-then-write:
```sql
update tickets set status='used', used_at=now(), scanned_by=$2
 where code=$1 and status='valid'
returning id, holder_name;
```
One row = VALID. Zero rows = already used / void / fake.

## Refunds
Always `razorpay.payments.refund` with the exact captured amount and a `notes.reason`.
Record intent before calling: money movement must be traceable.

## Never
- Trust amounts, prices, or "payment succeeded" from the browser.
- Call Razorpay inside a transaction.
- Issue tickets from the frontend success handler.
- Log full webhook payloads containing customer PII.
