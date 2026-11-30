const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? 'http://localhost:3001'

export interface TicketType {
  id: string
  name: string
  pricePaise: number
  /** Strike-through MRP in paise, or null when there is no discount. */
  originalPricePaise: number | null
  remaining: number
  capacity: number
}

export interface EventDto {
  id: string
  slug: string
  title: string
  venue: string
  city: string
  startsAt: string
  status: string
  season: 1 | 2
  heroImage: string | null
  ticketTypes: TicketType[]
}

export interface CreateOrderInput {
  name: string
  email: string
  phone: string
  items: { ticketTypeId: string; qty: number }[]
}

export interface CreateOrderResult {
  orderId: string
  razorpayOrderId: string
  razorpayKeyId: string
  amountPaise: number
  currency: 'INR'
  holdExpiresAt: string
  prefill: { name: string; email: string; contact: string }
}

export interface OrderStatus {
  id: string
  status: 'held' | 'paid' | 'expired' | 'failed' | 'refunded'
  amountPaise: number
  holdExpiresAt: string
  tickets: { code: string; status: string; ticketUrl: string }[]
}

export interface TicketView {
  code: string
  status: 'valid' | 'used' | 'void'
  holderName: string
  usedAt: string | null
  ticketType: string
  event: {
    title: string
    venue: string
    city: string
    startsAt: string
    heroImage: string | null
  }
}

export type ScanResult =
  | { result: 'VALID'; holderName: string; ticketType: string; event: string }
  | { result: 'ALREADY_USED'; usedAt: string | null; holderName: string }
  | { result: 'INVALID'; reason: 'NO_SUCH_TICKET' }
  | { result: 'VOID'; holderName: string }

class ApiError extends Error {
  status: number
  code: string
  payload: unknown

  constructor(status: number, code: string, payload: unknown) {
    super(code)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.payload = payload
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers)
  if (init?.body !== undefined && !headers.has('content-type')) {
    headers.set('content-type', 'application/json')
  }
  const response = await fetch(`${API_URL}/api${path}`, {
    ...init,
    headers,
  })
  const body: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    const code = (body as { error?: string } | null)?.error ?? 'REQUEST_FAILED'
    throw new ApiError(response.status, code, body)
  }
  return body as T
}

export const api = {
  getEvents: () => request<EventDto[]>('/events'),
  getEvent: (slug: string) => request<EventDto>(`/events/${encodeURIComponent(slug)}`),

  createOrder: (input: CreateOrderInput) =>
    request<CreateOrderResult>('/orders', { method: 'POST', body: JSON.stringify(input) }),

  getOrder: (id: string) => request<OrderStatus>(`/orders/${encodeURIComponent(id)}`),

  getTicket: (code: string) => request<TicketView>(`/t/${encodeURIComponent(code)}`),

  scanTicket: (code: string, token: string, staffId = 'gate') => {
    const trimmedStaff = staffId.trim() || 'gate'
    return request<ScanResult>('/admin/scan', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'x-staff-id': trimmedStaff,
      },
      body: JSON.stringify({ code }),
    })
  },
}

export { ApiError }

/**
 * Razorpay Checkout loader — no npm package needed.
 * Usage:
 *   const order = await api.createOrder({...})
 *   await openRazorpay(order, () => startPolling(order.orderId))
 */
export function openRazorpay(
  order: CreateOrderResult,
  onSuccess: () => void,
  onDismiss: () => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const load = () => {
      if (!window.Razorpay) return reject(new Error('Razorpay SDK failed to load'))
      const checkout = new window.Razorpay({
        key: order.razorpayKeyId,
        order_id: order.razorpayOrderId,
        amount: order.amountPaise,
        currency: order.currency,
        name: 'Boxing Entertainment League',
        description: 'Official Event Pass',
        prefill: order.prefill,
        theme: { color: '#C5A15A' },
        // This callback is a UX hint only. The webhook is the source of truth,
        // so we always hand control back to the server poller.
        handler: () => onSuccess(),
        modal: { ondismiss: () => onDismiss() },
      })
      checkout.open()
      resolve()
    }

    if (window.Razorpay) return load()
    const script = document.createElement('script')
    script.src = 'https://checkout.razorpay.com/v1/checkout.js'
    script.onload = load
    script.onerror = () => reject(new Error('Could not load Razorpay checkout'))
    document.body.appendChild(script)
  })
}

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => { open: () => void }
  }
}
