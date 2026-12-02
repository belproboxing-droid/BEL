import { createHmac, timingSafeEqual } from 'node:crypto'
import Razorpay from 'razorpay'
import { env } from '../env.js'

export const razorpay = new Razorpay({
  key_id: env.razorpayKeyId,
  key_secret: env.razorpayKeySecret,
})

/**
 * Razorpay signs `X-Razorpay-Signature` with HMAC-SHA256 over the **raw**
 * request body. If you re-serialise the JSON first, this will never match.
 */
export function isValidWebhookSignature(rawBody: string, signature: string | undefined): boolean {
  if (!signature) return false
  const expected = createHmac('sha256', env.razorpayWebhookSecret).update(rawBody).digest('hex')
  const a = Buffer.from(expected, 'utf8')
  const b = Buffer.from(signature, 'utf8')
  return a.length === b.length && timingSafeEqual(a, b)
}

/**
 * Razorpay Checkout callback_url signs `${razorpay_order_id}|${razorpay_payment_id}`
 * with HMAC-SHA256 using RAZORPAY_KEY_SECRET (not the webhook secret).
 */
export function isValidCheckoutSignature(
  razorpayOrderId: string,
  razorpayPaymentId: string,
  signature: string | undefined,
): boolean {
  if (!razorpayOrderId || !razorpayPaymentId || !signature) return false
  const expected = createHmac('sha256', env.razorpayKeySecret)
    .update(`${razorpayOrderId}|${razorpayPaymentId}`)
    .digest('hex')
  const a = Buffer.from(expected, 'utf8')
  const b = Buffer.from(signature.trim(), 'utf8')
  return a.length === b.length && timingSafeEqual(a, b)
}

export interface RazorpayPaymentEntity {
  id: string
  order_id: string
  amount: number
  currency: string
  status: string
  email?: string
  contact?: string
}

export interface RazorpayWebhookPayload {
  event: string
  payload?: {
    payment?: { entity: RazorpayPaymentEntity }
  }
}

/** Refund in full. Used when a payment lands after the seats were resold. */
export async function refundInFull(paymentId: string, amountPaise: number, reason: string): Promise<void> {
  await razorpay.payments.refund(paymentId, {
    amount: amountPaise,
    notes: { reason },
    speed: 'normal',
  })
}
