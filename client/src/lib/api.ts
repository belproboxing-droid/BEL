const API_URL =
  (import.meta.env.VITE_API_URL as string | undefined) ??
  (import.meta.env.DEV ? 'http://localhost:3001' : '')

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
  orderAccessToken: string
  razorpayOrderId: string
  razorpayKeyId: string
  amountPaise: number
  currency: 'INR'
  holdExpiresAt: string
  prefill: { name: string; email: string; contact: string }
}

export interface OrderStatus {
  id: string
  status: 'held' | 'paid' | 'expired' | 'failed' | 'refund_pending' | 'refunded'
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

export type StaffRole = 'admin' | 'scanner'

export interface StaffUser {
  id: string
  username: string
  role: StaffRole
}

export interface AdminStaffMember {
  id: string
  username: string
  role: StaffRole
  active: boolean
  created_at: string
  session_count: number
}

export interface CreateAdminStaffInput {
  username: string
  password: string
  role: StaffRole
  active?: boolean
}

export type UpdateAdminStaffInput = Partial<CreateAdminStaffInput>

export interface StaffScanEntry {
  code: string
  holderName: string
  usedAt: string
  ticketType: string
  eventTitle: string
}

export type EventStatus = 'draft' | 'on_sale' | 'sold_out' | 'closed'
export type OrderStatusKind = 'held' | 'paid' | 'expired' | 'failed' | 'refund_pending' | 'refunded'

export interface AdminTicketType {
  id: string
  eventId: string
  eventTitle?: string
  eventSlug?: string
  eventStatus?: EventStatus
  name: string
  pricePaise: number
  originalPricePaise: number | null
  capacity: number
  sold: number
  held: number
  remaining: number
  active: boolean
  saleStart: string | null
  saleEnd: string | null
  hasDependencies?: boolean
}

export interface AdminEvent {
  id: string
  slug: string
  title: string
  venue: string
  city: string
  startsAt: string
  status: EventStatus
  season: number
  heroImage: string | null
  createdAt: string
  hasDependencies: boolean
  ticketTypes: AdminTicketType[]
}

export interface CreateAdminEventInput {
  slug: string
  title: string
  venue: string
  city: string
  startsAt: string
  status: EventStatus
  season: number
  heroImage?: string | null
}

export type UpdateAdminEventInput = Partial<CreateAdminEventInput>

export interface CreateAdminTicketTypeInput {
  eventId: string
  name: string
  pricePaise: number
  originalPricePaise?: number | null
  capacity: number
  active: boolean
  saleStart?: string | null
  saleEnd?: string | null
}

export interface UpdateAdminTicketTypeInput {
  name?: string
  pricePaise?: number
  originalPricePaise?: number | null
  capacity?: number
  active?: boolean
  saleStart?: string | null
  saleEnd?: string | null
}

export interface AdminOverview {
  totals: {
    paidOrders: number
    refundPendingOrders: number
    refundedOrders: number
    heldOrders: number
    grossRevenuePaise: number
    ticketsIssued: number
    ticketsScanned: number
  }
  salesByEvent: {
    eventId: string
    slug: string
    title: string
    city: string
    startsAt: string
    status: EventStatus
    season: number
    sold: number
    held: number
    capacity: number
    remaining: number
    revenuePaise: number
    tiers: {
      id: string
      name: string
      pricePaise: number
      capacity: number
      sold: number
      held: number
      remaining: number
      active: boolean
      revenuePaise: number
    }[]
  }[]
  refundPendingOrders: {
    id: string
    buyerName: string
    buyerEmail: string
    buyerPhone: string
    amountPaise: number
    razorpayPaymentId: string | null
    createdAt: string
    ticketCount: number
  }[]
}

export interface AdminOrderTicket {
  id: string
  code: string
  holderName: string
  status: 'valid' | 'used' | 'void'
  usedAt: string | null
  scannedBy: string | null
  createdAt?: string
  ticketTypeName: string
  eventTitle: string
  url: string
}

export interface EmailDeliveryDto {
  id?: string
  purpose?: string
  status: 'pending' | 'sent' | 'failed'
  attempts: number
  providerId: string | null
  error: string | null
  createdAt: string | null
}

export interface AdminOrderSummary {
  id: string
  buyerName: string
  buyerEmail: string
  buyerPhone: string
  amountPaise: number
  status: OrderStatusKind
  createdAt: string
  paidAt: string | null
  razorpayOrderId: string | null
  razorpayPaymentId: string | null
  ticketCount: number
  tickets: AdminOrderTicket[]
  emailDelivery: EmailDeliveryDto | null
}

export interface AdminOrderDetail {
  id: string
  buyerName: string
  buyerEmail: string
  buyerPhone: string
  amountPaise: number
  status: OrderStatusKind
  holdExpiresAt: string
  razorpayOrderId: string | null
  razorpayPaymentId: string | null
  createdAt: string
  paidAt: string | null
  canRefund: boolean
  refundBlockedReason: string | null
  items: {
    ticketTypeId: string
    qty: number
    unitPricePaise: number
    ticketTypeName: string
    eventTitle: string
  }[]
  tickets: AdminOrderTicket[]
  emailDeliveries: EmailDeliveryDto[]
}

export interface AdminOrderFilters {
  limit?: number
  phone?: string
  email?: string
  status?: OrderStatusKind | ''
  orderId?: string
}

export interface AuditLogDto {
  id: string
  actor: string
  actorUsername: string | null
  action: string
  entity: string | null
  entityId: string | null
  meta: Record<string, unknown> | null
  ip: string | null
  at: string
}

export interface RecoveredTicket {
  code: string
  url: string
  eventTitle: string
  venue: string
  city: string
  startsAt: string
  status: 'valid' | 'used' | 'void'
  ticketType: string
  holderName: string
}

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
    credentials: 'include',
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

  getOrder: (id: string, token: string) =>
    request<OrderStatus>(`/orders/${encodeURIComponent(id)}`, {
      headers: { 'x-order-access-token': token },
    }),

  getTicket: (code: string) => request<TicketView>(`/t/${encodeURIComponent(code)}`),

  // Auth
  authLogin: (username: string, password: string) =>
    request<StaffUser>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),
  authLogout: () => request<{ ok: boolean }>('/auth/logout', { method: 'POST' }),
  authMe: () => request<StaffUser>('/auth/me'),

  // Gate Scanner (admin + scanner)
  scanTicket: (code: string) =>
    request<ScanResult>('/admin/scan', {
      method: 'POST',
      body: JSON.stringify({ code }),
    }),
  getMyScans: () => request<StaffScanEntry[]>('/admin/scans/mine'),

  // Admin Dashboard
  getAdminOverview: () => request<AdminOverview>('/admin/overview'),

  getAdminEvents: () => request<AdminEvent[]>('/admin/events'),
  createAdminEvent: (input: CreateAdminEventInput) =>
    request<AdminEvent>('/admin/events', { method: 'POST', body: JSON.stringify(input) }),
  updateAdminEvent: (id: string, input: UpdateAdminEventInput) =>
    request<AdminEvent>(`/admin/events/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),
  deleteAdminEvent: (id: string) =>
    request<{ ok: boolean; id: string }>(`/admin/events/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  getAdminTicketTypes: (eventId?: string) => {
    const qs = eventId ? `?eventId=${encodeURIComponent(eventId)}` : ''
    return request<AdminTicketType[]>(`/admin/ticket-types${qs}`)
  },
  createAdminTicketType: (input: CreateAdminTicketTypeInput) =>
    request<AdminTicketType>('/admin/ticket-types', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  updateAdminTicketType: (id: string, input: UpdateAdminTicketTypeInput) =>
    request<AdminTicketType>(`/admin/ticket-types/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),
  deleteAdminTicketType: (id: string) =>
    request<{ ok: boolean; id: string }>(`/admin/ticket-types/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  getAdminOrders: (filters: AdminOrderFilters = {}) => {
    const params = new URLSearchParams()
    if (filters.limit) params.set('limit', String(filters.limit))
    if (filters.phone?.trim()) params.set('phone', filters.phone.trim())
    if (filters.email?.trim()) params.set('email', filters.email.trim())
    if (filters.status) params.set('status', filters.status)
    if (filters.orderId?.trim()) params.set('orderId', filters.orderId.trim())
    const qs = params.toString()
    return request<AdminOrderSummary[]>(`/admin/orders${qs ? `?${qs}` : ''}`)
  },
  getAdminOrder: (id: string) =>
    request<AdminOrderDetail>(`/admin/orders/${encodeURIComponent(id)}`),
  resendOrderEmail: (id: string) =>
    request<{ ok: boolean; delivery: EmailDeliveryDto }>(
      `/admin/orders/${encodeURIComponent(id)}/resend-email`,
      { method: 'POST' },
    ),
  refundAdminOrder: (id: string, reason: string) =>
    request<{ ok: boolean; orderId: string; status: 'refunded'; amountPaise: number }>(
      `/admin/orders/${encodeURIComponent(id)}/refund`,
      { method: 'POST', body: JSON.stringify({ reason }) },
    ),

  getAdminAuditLog: (limit = 100) =>
    request<AuditLogDto[]>(`/admin/audit-log?limit=${encodeURIComponent(String(limit))}`),

  getAdminStaff: () => request<AdminStaffMember[]>('/admin/staff'),
  createAdminStaff: (input: CreateAdminStaffInput) =>
    request<AdminStaffMember>('/admin/staff', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  updateAdminStaff: (id: string, input: UpdateAdminStaffInput) =>
    request<AdminStaffMember>(`/admin/staff/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),
  deleteAdminStaff: (id: string) =>
    request<{ ok: boolean; id: string }>(`/admin/staff/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // Phone-based Ticket Recovery
  requestTicketRecovery: (phone: string) =>
    request<{ ok: boolean; message: string }>('/recover/request', {
      method: 'POST',
      body: JSON.stringify({ phone }),
    }),
  verifyTicketRecovery: (phone: string, otp: string) =>
    request<{ tickets: RecoveredTicket[] }>('/recover/verify', {
      method: 'POST',
      body: JSON.stringify({ phone, otp }),
    }),
}

export { ApiError }

/**
 * Razorpay Checkout loader — no npm package needed.
 * Usage:
 *   const order = await api.createOrder({...})
 *   await openRazorpay(order, () => startPolling(order.orderId, order.orderAccessToken))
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
