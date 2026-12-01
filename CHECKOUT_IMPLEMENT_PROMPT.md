# Checkout Implementation Prompt — BEL

**Model: Gemini 4 Neon — High thinking.**

New conversation at `/home/iron_stark/Projects/BEL`. Paste everything below.

---

```
This plan is approved. Implement it now.

Read AGENTS.md and obey it, especially: targeted edits only in TicketsPage.tsx
(no wholesale rewrite), money always in integer paise, prices never accepted
from the client, no new state libraries, no new CSS frameworks, no npm build,
no dev server. Verify with typecheck only.

## Goal

Replace the fake booking flow in client/src/pages/TicketsPage.tsx with a real
Razorpay checkout. The site must be able to sell a ticket end to end.

## Existing code to reuse (do NOT reimplement)

- client/src/lib/api.ts already exports:
  - `api.createOrder(input: CreateOrderInput): Promise<CreateOrderResult>`
    where CreateOrderResult includes `orderId`, `orderAccessToken`,
    `razorpayOrderId`, `razorpayKeyId`, `amountPaise`, `currency`,
    `holdExpiresAt`, `prefill`.
  - `api.getOrder(id: string, token: string): Promise<OrderStatus>`
    which sends `x-order-access-token`. OrderStatus has `status`,
    `tickets: { code, status, ticketUrl }[]`.
  - `openRazorpay(order, onSuccess, onDismiss)` — a checkout.js loader that
    already sets key/order_id/amount/currency/prefill/theme and treats the
    browser handler as a UX hint only.
- server POST /api/orders expects `{ name, email, phone, items: [{ticketTypeId, qty}] }`.
  It computes the price server-side. NEVER send a price from the client.
- App.tsx already routes both `#/t/<CODE>` and `/t/<CODE>` to TicketPage.
- `selectedTicket.ticketTypes[0].id` is the ticket type id to order.
  If the selected ticket has no ticket types, disable checkout.

## What to build

1. Replace the two fake `setBookingSuccess(true)` checkout triggers
   (TicketsPage.tsx around lines 1721 and 1824) with a function
   `startCheckout(ticket)` that opens a buyer-details panel.

2. Build a small checkout panel inside TicketsPage.tsx (same existing file,
   existing #C5A15A / #0B0B0A styling). Fields:
   - full name (2-80 chars, trimmed)
   - email (valid email, <=160 chars)
   - 10-digit Indian mobile matching /^[6-9]\d{9}$/
   - quantity (integer 1-10, default 1)
   Validate in the browser with the SAME rules the server uses, and show
   inline error messages. Do not show a price computed in JS; display the
   server's `amountPaise` only AFTER createOrder succeeds (format paise/100).

3. On submit:
   - call `api.createOrder({ name, email, phone, items: [{ ticketTypeId: ticket.ticketTypes[0].id, qty }] })`
   - store `{ orderId, orderAccessToken }` in `sessionStorage` under a key
     like `bel.checkout` (never in localStorage, URL, DOM, console, or logs)
   - call `openRazorpay(order, onSuccess, onDismiss)`
   - disable the button and show "Securing your pass…" while in flight
   - handle these errors explicitly with user-facing messages:
     INVALID_BODY, SOLD_OUT, QTY_LIMIT_EXCEEDED, PAYMENT_GATEWAY_ERROR,
     generic network failure.

4. After the Razorpay success handler fires, poll
   `api.getOrder(orderId, orderAccessToken)` every 3 seconds, max 40 times:
   - `paid` -> clear the sessionStorage entry and navigate to the FIRST
     ticket using the HASH form: `window.location.hash = '#/t/' + code`
     (the path form `/t/...` needs a Vercel rewrite that does not exist yet)
   - `expired` / `failed` -> show "Your hold expired. Please try again."
     and allow a fresh checkout
   - `refund_pending` / `refunded` -> show a support message
   - stop polling on unmount and when the selected ticket changes
   - never poll without the token

5. Handle `onDismiss`: keep the order id + token in sessionStorage and show a
   button "I've completed payment — check status" that resumes polling,
   so a user who closes the modal after paying is not stranded.

6. Remove the misleading "PASS RESERVED" success banner and the
   `bookingSuccess` state if they are no longer used. Do not leave a fake
   success path anywhere.

7. Keep all existing visual design, season toggle, sold-out states and live
   `X LEFT` counters untouched. Touch only checkout-related code.

## Verification (only these; no build, no dev server)

- cd server && npm run typecheck
- cd client && npx tsc -b --noEmit
- cd server && npx tsx scripts/security-check.ts

security-check must remain PASS (6/6). Report exactly which lines you changed
in TicketsPage.tsx and paste the three command outputs. Stop after that.
```
