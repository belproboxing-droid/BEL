import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import {
  ApiError,
  api,
  type AdminEvent,
  type AdminOrderDetail,
  type AdminOrderSummary,
  type AdminOverview,
  type AdminStaffMember,
  type AdminTicketType,
  type AuditLogDto,
  type EventStatus,
  type OrderStatusKind,
  type StaffRole,
  type StaffUser,
} from '../lib/api'
import belLogo from '../assets/images/bel-logo.webp'

interface AdminPageProps {
  onNavigateHome?: () => void
}

type AdminTab = 'overview' | 'events' | 'passes' | 'orders' | 'audit' | 'staff'

interface ConfirmState {
  title: string
  message: string
  confirmLabel: string
  onConfirm: () => Promise<void>
}

function extractErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    const payload = err.payload as { message?: string; issues?: { message?: string }[] } | null
    if (payload?.message) return payload.message
    if (payload?.issues?.[0]?.message) return payload.issues[0].message
    return `${fallback} (${err.code})`
  }
  if (err instanceof Error && err.message) return err.message
  return fallback
}

function formatPaise(paise: number): string {
  const rupees = paise / 100
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: paise % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(rupees)
}

function paiseToRupeeInput(paise: number | null): string {
  if (paise == null) return ''
  const whole = Math.floor(paise / 100)
  const frac = paise % 100
  return frac === 0 ? String(whole) : `${whole}.${String(frac).padStart(2, '0')}`
}

/** Parse rupee string ("499" or "499.50") to exact integer paise without float drift. */
function parseRupeesToPaise(raw: string): number | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (!/^\d+(?:\.\d{1,2})?$/.test(trimmed)) return null
  const [wholePart, fracPart = ''] = trimmed.split('.')
  const whole = Number(wholePart)
  const frac = Number(fracPart.padEnd(2, '0'))
  return whole * 100 + frac
}

function formatDateTime(iso: string | null): string {
  if (!iso) return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
  }).format(date)
}

function toDatetimeLocalValue(iso: string | null): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function fromDatetimeLocalValue(val: string): string | null {
  const trimmed = val.trim()
  if (!trimmed) return null
  const date = new Date(trimmed)
  if (Number.isNaN(date.getTime())) return null
  return date.toISOString()
}

function statusBadgeClass(status: string): string {
  switch (status) {
    case 'paid':
    case 'on_sale':
    case 'sent':
    case 'valid':
      return 'border-[#C5A15A]/40 border-l-2 border-l-[#C5A15A] bg-[#C5A15A]/[0.09] text-[#E8CF96]'
    case 'refund_pending':
    case 'held':
    case 'pending':
    case 'used':
      return 'border-[#B87333]/50 border-l-2 border-l-[#D99B52] bg-[#5C3414]/25 text-[#F0C994]'
    case 'failed':
    case 'void':
    case 'sold_out':
      return 'border-[#8B2424]/60 border-l-2 border-l-[#C93B3B] bg-[#4A1E1B]/45 text-[#F2B5B0]'
    default:
      return 'border-white/15 border-l-2 border-l-[#A7A095]/50 bg-white/[0.04] text-[#A7A095]'
  }
}

function formatStatusLabel(status: string): string {
  switch (status) {
    case 'on_sale':
      return 'On sale'
    case 'sold_out':
      return 'Sold out'
    case 'draft':
      return 'Draft'
    case 'closed':
      return 'Closed'
    case 'refund_pending':
      return 'Refund pending'
    case 'refunded':
      return 'Refunded'
    case 'paid':
      return 'Paid'
    case 'held':
      return 'On hold'
    case 'expired':
      return 'Expired'
    case 'failed':
      return 'Failed'
    case 'sent':
      return 'Sent'
    case 'pending':
      return 'Pending'
    case 'valid':
      return 'Valid'
    case 'used':
      return 'Used'
    case 'void':
      return 'Void'
    default:
      return status.replace(/_/g, ' ')
  }
}

function formatVenueDisplay(venue: string, city: string): string {
  if (!city) return venue
  return venue.toLowerCase().includes(city.toLowerCase()) ? venue : `${venue}, ${city}`
}

function fillPercent(part: number, total: number): number {
  if (total <= 0) return 0
  return Math.min(100, Math.max(0, Math.round((part / total) * 100)))
}

export default function AdminPage({ onNavigateHome }: AdminPageProps) {
  const [user, setUser] = useState<StaffUser | null>(null)
  const [authChecking, setAuthChecking] = useState(true)
  const [usernameDraft, setUsernameDraft] = useState('')
  const [passwordDraft, setPasswordDraft] = useState('')
  const [loggingIn, setLoggingIn] = useState(false)
  const [authError, setAuthError] = useState<string | null>(null)
  const [showForgotForm, setShowForgotForm] = useState(false)
  const [forgotIdentifier, setForgotIdentifier] = useState('')
  const [forgotSubmitting, setForgotSubmitting] = useState(false)
  const [forgotNotice, setForgotNotice] = useState<string | null>(null)
  const [forgotError, setForgotError] = useState<string | null>(null)

  const [tab, setTab] = useState<AdminTab>('overview')
  const [notice, setNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(null)
  const [confirmDialog, setConfirmDialog] = useState<ConfirmState | null>(null)
  const [confirmBusy, setConfirmBusy] = useState(false)

  // Data stores
  const [overview, setOverview] = useState<AdminOverview | null>(null)
  const [events, setEvents] = useState<AdminEvent[]>([])
  const [passes, setPasses] = useState<AdminTicketType[]>([])
  const [orders, setOrders] = useState<AdminOrderSummary[]>([])
  const [auditRows, setAuditRows] = useState<AuditLogDto[]>([])
  const [staffList, setStaffList] = useState<AdminStaffMember[]>([])
  const [loadingTab, setLoadingTab] = useState(false)
  const [eventSearch, setEventSearch] = useState('')
  const [eventStatusFilter, setEventStatusFilter] = useState<EventStatus | ''>('')
  const [busyEventId, setBusyEventId] = useState<string | null>(null)

  // Staff management state
  const [showAddStaffForm, setShowAddStaffForm] = useState(false)
  const [staffForm, setStaffForm] = useState({
    username: '',
    email: '',
    password: '',
    role: 'scanner' as StaffRole,
    active: true,
  })
  const [savingStaff, setSavingStaff] = useState(false)
  const [passwordTarget, setPasswordTarget] = useState<AdminStaffMember | null>(null)
  const [newPasswordDraft, setNewPasswordDraft] = useState('')
  const [savingPassword, setSavingPassword] = useState(false)
  const [emailTarget, setEmailTarget] = useState<AdminStaffMember | null>(null)
  const [emailDraft, setEmailDraft] = useState('')
  const [savingEmail, setSavingEmail] = useState(false)
  const [busyStaffId, setBusyStaffId] = useState<string | null>(null)

  // Event form state
  const [showEventForm, setShowEventForm] = useState(false)
  const [editingEventId, setEditingEventId] = useState<string | null>(null)
  const [eventForm, setEventForm] = useState({
    slug: '',
    title: '',
    venue: '',
    city: '',
    startsAt: '',
    status: 'draft' as EventStatus,
    season: '1',
    heroImage: '',
  })
  const [savingEvent, setSavingEvent] = useState(false)

  // Pass tier form state
  const [passFilterEventId, setPassFilterEventId] = useState('')
  const [showPassForm, setShowPassForm] = useState(false)
  const [editingPassId, setEditingPassId] = useState<string | null>(null)
  const [passForm, setPassForm] = useState({
    eventId: '',
    name: '',
    priceRupees: '',
    originalPriceRupees: '',
    capacity: '',
    active: true,
    saleStart: '',
    saleEnd: '',
  })
  const [savingPass, setSavingPass] = useState(false)

  // Orders filter & detail drawer state
  const [orderFilters, setOrderFilters] = useState({
    phone: '',
    email: '',
    orderId: '',
    status: '' as OrderStatusKind | '',
  })
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null)
  const [selectedOrder, setSelectedOrder] = useState<AdminOrderDetail | null>(null)
  const [loadingOrderDetail, setLoadingOrderDetail] = useState(false)
  const [resendingEmail, setResendingEmail] = useState(false)
  const [refundReason, setRefundReason] = useState('')
  const [showRefundPrompt, setShowRefundPrompt] = useState(false)
  const [refunding, setRefunding] = useState(false)

  const handleUnauthorized = useCallback((err: unknown): boolean => {
    if (err instanceof ApiError && err.status === 401) {
      setUser(null)
      setAuthError('Your session expired. Please sign in again.')
      return true
    }
    return false
  }, [])

  // Check active cookie session on mount.
  useEffect(() => {
    let active = true
    void (async () => {
      try {
        const me = await api.authMe()
        if (active) setUser(me)
      } catch {
        if (active) setUser(null)
      } finally {
        if (active) setAuthChecking(false)
      }
    })()
    return () => {
      active = false
    }
  }, [])

  const loadOverview = useCallback(async () => {
    setLoadingTab(true)
    try {
      const data = await api.getAdminOverview()
      setOverview(data)
    } catch (err) {
      if (!handleUnauthorized(err)) {
        setNotice({ kind: 'error', text: extractErrorMessage(err, 'Failed to load overview.') })
      }
    } finally {
      setLoadingTab(false)
    }
  }, [handleUnauthorized])

  const loadEvents = useCallback(async () => {
    setLoadingTab(true)
    try {
      const data = await api.getAdminEvents()
      setEvents(data)
    } catch (err) {
      if (!handleUnauthorized(err)) {
        setNotice({ kind: 'error', text: extractErrorMessage(err, 'Failed to load events.') })
      }
    } finally {
      setLoadingTab(false)
    }
  }, [handleUnauthorized])

  const passFilterEventIdRef = useRef(passFilterEventId)
  const orderFiltersRef = useRef(orderFilters)
  useEffect(() => {
    passFilterEventIdRef.current = passFilterEventId
  }, [passFilterEventId])
  useEffect(() => {
    orderFiltersRef.current = orderFilters
  }, [orderFilters])

  const loadPasses = useCallback(
    async (eventIdFilter = passFilterEventIdRef.current) => {
      setLoadingTab(true)
      try {
        const [tiers, evts] = await Promise.all([
          api.getAdminTicketTypes(eventIdFilter || undefined),
          api.getAdminEvents(),
        ])
        setPasses(tiers)
        setEvents(evts)
      } catch (err) {
        if (!handleUnauthorized(err)) {
          setNotice({ kind: 'error', text: extractErrorMessage(err, 'Failed to load pass tiers.') })
        }
      } finally {
        setLoadingTab(false)
      }
    },
    [handleUnauthorized],
  )

  const loadOrders = useCallback(
    async (filters = orderFiltersRef.current) => {
      setLoadingTab(true)
      try {
        const data = await api.getAdminOrders({
          limit: 100,
          phone: filters.phone || undefined,
          email: filters.email || undefined,
          orderId: filters.orderId || undefined,
          status: filters.status || undefined,
        })
        setOrders(data)
      } catch (err) {
        if (!handleUnauthorized(err)) {
          setNotice({ kind: 'error', text: extractErrorMessage(err, 'Failed to load orders.') })
        }
      } finally {
        setLoadingTab(false)
      }
    },
    [handleUnauthorized],
  )

  const loadAudit = useCallback(async () => {
    setLoadingTab(true)
    try {
      const data = await api.getAdminAuditLog(100)
      setAuditRows(data)
    } catch (err) {
      if (!handleUnauthorized(err)) {
        setNotice({ kind: 'error', text: extractErrorMessage(err, 'Failed to load audit log.') })
      }
    } finally {
      setLoadingTab(false)
    }
  }, [handleUnauthorized])

  const loadStaff = useCallback(async () => {
    setLoadingTab(true)
    try {
      const data = await api.getAdminStaff()
      setStaffList(data)
    } catch (err) {
      if (!handleUnauthorized(err)) {
        setNotice({ kind: 'error', text: extractErrorMessage(err, 'Failed to load staff accounts.') })
      }
    } finally {
      setLoadingTab(false)
    }
  }, [handleUnauthorized])

  useEffect(() => {
    if (!user || user.role !== 'admin') return
    if (tab === 'overview') void loadOverview()
    else if (tab === 'events') void loadEvents()
    else if (tab === 'passes') void loadPasses()
    else if (tab === 'orders') void loadOrders()
    else if (tab === 'audit') void loadAudit()
    else if (tab === 'staff') void loadStaff()
  }, [tab, user, loadOverview, loadEvents, loadPasses, loadOrders, loadAudit, loadStaff])

  const openOrderDetail = useCallback(
    async (orderId: string) => {
      setSelectedOrderId(orderId)
      setSelectedOrder(null)
      setShowRefundPrompt(false)
      setRefundReason('')
      setLoadingOrderDetail(true)
      try {
        const detail = await api.getAdminOrder(orderId)
        setSelectedOrder(detail)
      } catch (err) {
        if (!handleUnauthorized(err)) {
          setNotice({ kind: 'error', text: extractErrorMessage(err, 'Failed to load order details.') })
        }
        setSelectedOrderId(null)
      } finally {
        setLoadingOrderDetail(false)
      }
    },
    [handleUnauthorized],
  )

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault()
    const username = usernameDraft.trim()
    if (!username || !passwordDraft) {
      setAuthError('Enter your username and password.')
      return
    }
    setLoggingIn(true)
    setAuthError(null)
    try {
      const me = await api.authLogin(username, passwordDraft)
      setUser(me)
      setUsernameDraft('')
      setPasswordDraft('')
    } catch (err) {
      setAuthError(extractErrorMessage(err, 'Invalid username or password.'))
    } finally {
      setLoggingIn(false)
    }
  }

  const handleForgotPassword = async (e: FormEvent) => {
    e.preventDefault()
    const identifier = forgotIdentifier.trim()
    if (!identifier) {
      setForgotError('Enter your staff username or email address.')
      return
    }
    setForgotSubmitting(true)
    setForgotError(null)
    setForgotNotice(null)
    try {
      const res = await api.authForgotPassword(identifier)
      setForgotNotice(
        res.message ||
          'If an active staff account with an email address matches that username or email, a password reset link has been sent.',
      )
      setForgotIdentifier('')
    } catch (err) {
      setForgotError(extractErrorMessage(err, 'Unable to request password reset right now. Please try again.'))
    } finally {
      setForgotSubmitting(false)
    }
  }

  const handleLogout = async () => {
    try {
      await api.authLogout()
    } catch {
      // Clear local state regardless
    }
    setUser(null)
    setOverview(null)
    setEvents([])
    setPasses([])
    setOrders([])
    setAuditRows([])
    setStaffList([])
    setShowAddStaffForm(false)
    setStaffForm({ username: '', email: '', password: '', role: 'scanner', active: true })
    setPasswordTarget(null)
    setEmailTarget(null)
    setEmailDraft('')
    setNewPasswordDraft('')
    setBusyStaffId(null)
    setSelectedOrderId(null)
    setSelectedOrder(null)
    setNotice(null)
  }

  // Event CRUD handlers
  const openAddEventForm = () => {
    setEditingEventId(null)
    setEventForm({
      slug: '',
      title: '',
      venue: '',
      city: '',
      startsAt: '',
      status: 'draft',
      season: '1',
      heroImage: '',
    })
    setShowEventForm(true)
  }

  const openEditEventForm = (ev: AdminEvent) => {
    setEditingEventId(ev.id)
    setEventForm({
      slug: ev.slug,
      title: ev.title,
      venue: ev.venue,
      city: ev.city,
      startsAt: toDatetimeLocalValue(ev.startsAt),
      status: ev.status,
      season: String(ev.season),
      heroImage: ev.heroImage ?? '',
    })
    setShowEventForm(true)
  }

  const handleSaveEvent = async (e: FormEvent) => {
    e.preventDefault()
    const startsAtIso = fromDatetimeLocalValue(eventForm.startsAt)
    if (!startsAtIso) {
      setNotice({ kind: 'error', text: 'Please select a valid event start date and time.' })
      return
    }
    const seasonNum = Number(eventForm.season)
    if (!Number.isInteger(seasonNum) || seasonNum < 1) {
      setNotice({ kind: 'error', text: 'Season must be a positive whole number.' })
      return
    }

    setSavingEvent(true)
    setNotice(null)
    try {
      const payload = {
        slug: eventForm.slug.trim().toLowerCase(),
        title: eventForm.title.trim(),
        venue: eventForm.venue.trim(),
        city: eventForm.city.trim(),
        startsAt: startsAtIso,
        status: eventForm.status,
        season: seasonNum,
        heroImage: eventForm.heroImage.trim() ? eventForm.heroImage.trim() : null,
      }
      if (editingEventId) {
        await api.updateAdminEvent(editingEventId, payload)
        setNotice({ kind: 'success', text: `Event "${payload.title}" updated.` })
      } else {
        await api.createAdminEvent(payload)
        setNotice({ kind: 'success', text: `Event "${payload.title}" created.` })
      }
      setShowEventForm(false)
      setEditingEventId(null)
      await loadEvents()
    } catch (err) {
      if (!handleUnauthorized(err)) {
        setNotice({ kind: 'error', text: extractErrorMessage(err, 'Could not save event.') })
      }
    } finally {
      setSavingEvent(false)
    }
  }

  const requestDeleteEvent = (ev: AdminEvent) => {
    setConfirmDialog({
      title: 'Delete event',
      message: `Permanently delete “${ev.title}” (${ev.slug}) and any unused pass tiers? This cannot be undone.`,
      confirmLabel: 'Delete event',
      onConfirm: async () => {
        await api.deleteAdminEvent(ev.id)
        setNotice({ kind: 'success', text: `Event “${ev.title}” deleted.` })
        await loadEvents()
      },
    })
  }

  const handleQuickEventStatus = async (ev: AdminEvent, nextStatus: EventStatus) => {
    if (nextStatus === ev.status) return
    setBusyEventId(ev.id)
    setNotice(null)
    try {
      await api.updateAdminEvent(ev.id, { status: nextStatus })
      setNotice({
        kind: 'success',
        text: `“${ev.title}” set to ${formatStatusLabel(nextStatus)}.`,
      })
      await loadEvents()
    } catch (err) {
      if (!handleUnauthorized(err)) {
        setNotice({ kind: 'error', text: extractErrorMessage(err, 'Could not update event status.') })
      }
    } finally {
      setBusyEventId(null)
    }
  }

  const jumpToEventPasses = (eventId: string) => {
    setNotice(null)
    setPassFilterEventId(eventId)
    setTab('passes')
    void loadPasses(eventId)
  }

  const refreshActiveTab = () => {
    setNotice(null)
    if (tab === 'overview') void loadOverview()
    else if (tab === 'events') void loadEvents()
    else if (tab === 'passes') void loadPasses()
    else if (tab === 'orders') void loadOrders()
    else if (tab === 'audit') void loadAudit()
    else if (tab === 'staff') void loadStaff()
  }

  const filteredEvents = events.filter((ev) => {
    if (eventStatusFilter && ev.status !== eventStatusFilter) return false
    const q = eventSearch.trim().toLowerCase()
    if (!q) return true
    return (
      ev.title.toLowerCase().includes(q) ||
      ev.slug.toLowerCase().includes(q) ||
      ev.venue.toLowerCase().includes(q) ||
      ev.city.toLowerCase().includes(q)
    )
  })

  // Pass Tier CRUD handlers
  const openAddPassForm = () => {
    setEditingPassId(null)
    setPassForm({
      eventId: passFilterEventId || events[0]?.id || '',
      name: '',
      priceRupees: '',
      originalPriceRupees: '',
      capacity: '',
      active: true,
      saleStart: '',
      saleEnd: '',
    })
    setShowPassForm(true)
  }

  const openEditPassForm = (tier: AdminTicketType) => {
    setEditingPassId(tier.id)
    setPassForm({
      eventId: tier.eventId,
      name: tier.name,
      priceRupees: paiseToRupeeInput(tier.pricePaise),
      originalPriceRupees: paiseToRupeeInput(tier.originalPricePaise),
      capacity: String(tier.capacity),
      active: tier.active,
      saleStart: toDatetimeLocalValue(tier.saleStart),
      saleEnd: toDatetimeLocalValue(tier.saleEnd),
    })
    setShowPassForm(true)
  }

  const handleSavePass = async (e: FormEvent) => {
    e.preventDefault()
    const pricePaise = parseRupeesToPaise(passForm.priceRupees)
    if (pricePaise === null) {
      setNotice({ kind: 'error', text: 'Enter a valid selling price in rupees (e.g. 499 or 499.50).' })
      return
    }
    const originalPricePaise = passForm.originalPriceRupees.trim()
      ? parseRupeesToPaise(passForm.originalPriceRupees)
      : null
    if (passForm.originalPriceRupees.trim() && originalPricePaise === null) {
      setNotice({ kind: 'error', text: 'Enter a valid MRP / original price in rupees, or leave blank.' })
      return
    }
    if (originalPricePaise !== null && originalPricePaise < pricePaise) {
      setNotice({ kind: 'error', text: 'Original (MRP) price must be greater than or equal to selling price.' })
      return
    }
    const capacity = Number(passForm.capacity)
    if (!Number.isInteger(capacity) || capacity < 1) {
      setNotice({ kind: 'error', text: 'Capacity must be a whole number of at least 1.' })
      return
    }

    const saleStart = fromDatetimeLocalValue(passForm.saleStart)
    const saleEnd = fromDatetimeLocalValue(passForm.saleEnd)
    if (saleStart && saleEnd && Date.parse(saleEnd) <= Date.parse(saleStart)) {
      setNotice({ kind: 'error', text: 'Sale end time must be after sale start time.' })
      return
    }

    setSavingPass(true)
    setNotice(null)
    try {
      if (editingPassId) {
        await api.updateAdminTicketType(editingPassId, {
          name: passForm.name.trim(),
          pricePaise,
          originalPricePaise,
          capacity,
          active: passForm.active,
          saleStart,
          saleEnd,
        })
        setNotice({ kind: 'success', text: `Pass tier "${passForm.name.trim()}" updated.` })
      } else {
        if (!passForm.eventId) {
          setNotice({ kind: 'error', text: 'Select an event for this pass tier.' })
          setSavingPass(false)
          return
        }
        await api.createAdminTicketType({
          eventId: passForm.eventId,
          name: passForm.name.trim(),
          pricePaise,
          originalPricePaise,
          capacity,
          active: passForm.active,
          saleStart,
          saleEnd,
        })
        setNotice({ kind: 'success', text: `Pass tier "${passForm.name.trim()}" added.` })
      }
      setShowPassForm(false)
      setEditingPassId(null)
      await loadPasses()
    } catch (err) {
      if (!handleUnauthorized(err)) {
        setNotice({ kind: 'error', text: extractErrorMessage(err, 'Could not save pass tier.') })
      }
    } finally {
      setSavingPass(false)
    }
  }

  const requestDeletePass = (tier: AdminTicketType) => {
    setConfirmDialog({
      title: 'Delete Pass Tier',
      message: `Are you sure you want to delete the pass tier "${tier.name}"? This cannot be undone.`,
      confirmLabel: 'Delete Tier',
      onConfirm: async () => {
        await api.deleteAdminTicketType(tier.id)
        setNotice({ kind: 'success', text: `Pass tier "${tier.name}" deleted.` })
        await loadPasses()
      },
    })
  }

  // Order detail actions
  const handleResendEmail = async () => {
    if (!selectedOrder) return
    setResendingEmail(true)
    setNotice(null)
    try {
      await api.resendOrderEmail(selectedOrder.id)
      setNotice({ kind: 'success', text: `Pass email resent to ${selectedOrder.buyerEmail}.` })
      const refreshed = await api.getAdminOrder(selectedOrder.id)
      setSelectedOrder(refreshed)
      if (tab === 'orders') void loadOrders()
    } catch (err) {
      if (!handleUnauthorized(err)) {
        setNotice({ kind: 'error', text: extractErrorMessage(err, 'Failed to resend pass email.') })
        try {
          const refreshed = await api.getAdminOrder(selectedOrder.id)
          setSelectedOrder(refreshed)
        } catch {
          // ignore refresh failure
        }
      }
    } finally {
      setResendingEmail(false)
    }
  }

  const requestRefundExecution = (e: FormEvent) => {
    e.preventDefault()
    if (!selectedOrder) return
    const trimmedReason = refundReason.trim()
    if (trimmedReason.length < 3) {
      setNotice({ kind: 'error', text: 'Please enter a refund reason (at least 3 characters).' })
      return
    }
    const targetOrder = selectedOrder
    setConfirmDialog({
      title: 'Confirm Full Refund',
      message: `Refund ${formatPaise(targetOrder.amountPaise)} to ${targetOrder.buyerName} (${targetOrder.buyerEmail}) via Razorpay? Reason: "${trimmedReason}"`,
      confirmLabel: 'Process Refund',
      onConfirm: async () => {
        setRefunding(true)
        try {
          await api.refundAdminOrder(targetOrder.id, trimmedReason)
          setNotice({
            kind: 'success',
            text: `Refund of ${formatPaise(targetOrder.amountPaise)} completed for order ${targetOrder.id.slice(0, 8)}.`,
          })
          setShowRefundPrompt(false)
          setRefundReason('')
          const refreshed = await api.getAdminOrder(targetOrder.id)
          setSelectedOrder(refreshed)
          if (tab === 'overview') void loadOverview()
          if (tab === 'orders') void loadOrders()
        } finally {
          setRefunding(false)
        }
      },
    })
  }

  // Staff management handlers
  const handleCreateStaff = async (e: FormEvent) => {
    e.preventDefault()
    const username = staffForm.username.trim()
    const email = staffForm.email.trim()
    const password = staffForm.password
    if (username.length < 3 || username.length > 40 || !/^[a-zA-Z0-9._-]+$/.test(username)) {
      setNotice({
        kind: 'error',
        text: 'Username must be 3–40 characters using only letters, numbers, dots, underscores, and hyphens.',
      })
      return
    }
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setNotice({ kind: 'error', text: 'Enter a valid email address or leave email blank.' })
      return
    }
    if (password.length < 12) {
      setNotice({ kind: 'error', text: 'Password must be at least 12 characters.' })
      return
    }

    setSavingStaff(true)
    setNotice(null)
    setStaffForm((prev) => ({ ...prev, password: '' }))
    try {
      const created = await api.createAdminStaff({
        username,
        email: email || null,
        password,
        role: staffForm.role,
        active: staffForm.active,
      })
      setShowAddStaffForm(false)
      setStaffForm({ username: '', email: '', password: '', role: 'scanner', active: true })
      setNotice({ kind: 'success', text: `Staff account "${created.username}" (${created.role}) created.` })
      await loadStaff()
    } catch (err) {
      if (!handleUnauthorized(err)) {
        setNotice({ kind: 'error', text: extractErrorMessage(err, 'Failed to create staff account.') })
      }
    } finally {
      setSavingStaff(false)
    }
  }

  const requestRoleChange = (member: AdminStaffMember, nextRole: StaffRole) => {
    if (nextRole === member.role) return
    setConfirmDialog({
      title: 'Change Staff Role',
      message: `Change "${member.username}" from ${member.role} to ${nextRole}? All active sessions for this user will be signed out.`,
      confirmLabel: `Switch to ${nextRole}`,
      onConfirm: async () => {
        setBusyStaffId(member.id)
        try {
          await api.updateAdminStaff(member.id, { role: nextRole })
          setNotice({ kind: 'success', text: `Updated "${member.username}" role to ${nextRole}.` })
          await loadStaff()
        } finally {
          setBusyStaffId(null)
        }
      },
    })
  }

  const requestToggleStaffActive = (member: AdminStaffMember) => {
    if (member.active) {
      setConfirmDialog({
        title: 'Deactivate Staff Account',
        message: `Deactivate "${member.username}"? They will no longer be able to sign in and all active sessions will be signed out immediately.`,
        confirmLabel: 'Deactivate',
        onConfirm: async () => {
          setBusyStaffId(member.id)
          try {
            await api.updateAdminStaff(member.id, { active: false })
            setNotice({ kind: 'success', text: `Deactivated "${member.username}".` })
            await loadStaff()
          } finally {
            setBusyStaffId(null)
          }
        },
      })
      return
    }

    void (async () => {
      setBusyStaffId(member.id)
      setNotice(null)
      try {
        await api.updateAdminStaff(member.id, { active: true })
        setNotice({ kind: 'success', text: `Reactivated "${member.username}".` })
        await loadStaff()
      } catch (err) {
        if (!handleUnauthorized(err)) {
          setNotice({ kind: 'error', text: extractErrorMessage(err, 'Failed to reactivate staff account.') })
        }
      } finally {
        setBusyStaffId(null)
      }
    })()
  }

  const handleSavePassword = async (e: FormEvent) => {
    e.preventDefault()
    if (!passwordTarget) return
    const nextPassword = newPasswordDraft
    if (nextPassword.length < 12) {
      setNotice({ kind: 'error', text: 'New password must be at least 12 characters.' })
      return
    }

    const target = passwordTarget
    setSavingPassword(true)
    setNotice(null)
    setNewPasswordDraft('')
    try {
      await api.updateAdminStaff(target.id, { password: nextPassword })
      setPasswordTarget(null)
      setNotice({
        kind: 'success',
        text: `Password updated for "${target.username}". Active sessions have been signed out.`,
      })
      await loadStaff()
    } catch (err) {
      if (!handleUnauthorized(err)) {
        setNotice({ kind: 'error', text: extractErrorMessage(err, 'Failed to update password.') })
      }
    } finally {
      setSavingPassword(false)
    }
  }

  const handleSaveEmail = async (e: FormEvent) => {
    e.preventDefault()
    if (!emailTarget) return
    const nextEmail = emailDraft.trim()
    if (nextEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail)) {
      setNotice({ kind: 'error', text: 'Enter a valid email address or leave blank to clear it.' })
      return
    }

    const target = emailTarget
    setSavingEmail(true)
    setNotice(null)
    try {
      await api.updateAdminStaff(target.id, { email: nextEmail || null })
      setEmailTarget(null)
      setEmailDraft('')
      setNotice({
        kind: 'success',
        text: nextEmail
          ? `Updated recovery email for "${target.username}" to ${nextEmail}.`
          : `Cleared recovery email for "${target.username}".`,
      })
      await loadStaff()
    } catch (err) {
      if (!handleUnauthorized(err)) {
        setNotice({ kind: 'error', text: extractErrorMessage(err, 'Failed to update staff email.') })
      }
    } finally {
      setSavingEmail(false)
    }
  }

  const requestDeleteStaff = (member: AdminStaffMember) => {
    setConfirmDialog({
      title: 'Delete Staff Account',
      message: `Permanently delete "${member.username}" (${member.role})? This revokes all active sessions and cannot be undone.`,
      confirmLabel: 'Delete Staff',
      onConfirm: async () => {
        setBusyStaffId(member.id)
        try {
          await api.deleteAdminStaff(member.id)
          if (passwordTarget?.id === member.id) {
            setPasswordTarget(null)
            setNewPasswordDraft('')
          }
          if (emailTarget?.id === member.id) {
            setEmailTarget(null)
            setEmailDraft('')
          }
          setNotice({ kind: 'success', text: `Deleted staff account "${member.username}".` })
          await loadStaff()
        } finally {
          setBusyStaffId(null)
        }
      },
    })
  }

  const runConfirmAction = async () => {
    if (!confirmDialog) return
    setConfirmBusy(true)
    setNotice(null)
    try {
      await confirmDialog.onConfirm()
      setConfirmDialog(null)
    } catch (err) {
      if (!handleUnauthorized(err)) {
        setNotice({ kind: 'error', text: extractErrorMessage(err, 'Action could not be completed.') })
      }
      setConfirmDialog(null)
    } finally {
      setConfirmBusy(false)
    }
  }

  const handleBackHome = () => {
    if (onNavigateHome) onNavigateHome()
    else window.location.hash = '#top'
  }

  return (
    <div className="relative min-h-screen overflow-x-clip bg-[#070706] text-[#F2E9D7] selection:bg-[#C5A15A] selection:text-[#0B0B0A] flex flex-col">
      <style>{`
        html:has(.bel-admin-shell) {
          scroll-padding-block-start: 84px;
        }
        .bel-admin-shell {
          --bel-void: #070706;
          --bel-ink: #0B0B0A;
          --bel-surface: rgba(20, 17, 15, 0.88);
          --bel-surface-deep: rgba(11, 10, 9, 0.90);
          --bel-gold: #C5A15A;
          --bel-gold-bright: #E5C784;
          --bel-brass: #8C6B37;
          --bel-oxblood: #4A1E1B;
          --bel-crimson: #8B2424;
          --bel-crimson-bright: #C93B3B;
          --bel-ivory: #F2E9D7;
          --bel-stone: #A7A095;
          font-family: "Figtree", system-ui, -apple-system, sans-serif;
        }
        /* Admin typography override: Archivo (wide editorial grotesk) + Figtree (clean UI sans) */
        .bel-admin-shell .font-heading {
          font-family: "Archivo", "Figtree", system-ui, sans-serif;
          font-stretch: 112%;
        }
        .bel-admin-shell .font-body {
          font-family: "Figtree", system-ui, -apple-system, sans-serif;
        }
        .bel-admin-shell .font-mono {
          font-family: "JetBrains Mono", ui-monospace, SFMono-Regular, monospace;
        }
        .bel-admin-shell h1,
        .bel-admin-shell h2 {
          text-box: trim-start cap text;
          letter-spacing: -0.025em;
        }
        .bel-admin-display {
          font-family: "Archivo", system-ui, sans-serif;
          font-stretch: 118%;
          font-weight: 700;
          letter-spacing: -0.02em;
          line-height: 1.05;
        }
        .bel-trim-badge {
          text-box: trim-both cap alphabetic;
        }
        .bel-num {
          font-family: "Figtree", system-ui, sans-serif;
          font-variant-numeric: tabular-nums;
        }
        /* Subtle animated header top seam */
        @keyframes bel-seam-flow {
          0%, 100% { background-position: 0% 50%; }
          50% { background-position: 100% 50%; }
        }
        .bel-header-seam {
          background: linear-gradient(90deg, #4A1E1B 0%, #C5A15A 35%, #E5C784 50%, #8B2424 72%, #4A1E1B 100%);
          background-size: 220% 100%;
          animation: bel-seam-flow 12s ease-in-out infinite;
        }
        /* Header emblem plate */
        .bel-emblem-plate {
          position: relative;
          background: linear-gradient(145deg, rgba(28, 22, 16, 0.96), rgba(11, 10, 9, 0.98));
          border: 1px solid rgba(197, 161, 90, 0.45);
          box-shadow: inset 0 1px 0 rgba(229, 199, 132, 0.25), 0 4px 16px rgba(0, 0, 0, 0.55);
        }
        .bel-emblem-plate::after {
          content: '';
          position: absolute;
          bottom: -1px;
          inset-inline-end: -1px;
          width: 7px;
          height: 7px;
          border-inline-end: 2px solid #C93B3B;
          border-bottom: 2px solid #C93B3B;
          pointer-events: none;
        }
        /* Sharp header nav link */
        .bel-hdr-link {
          display: inline-flex;
          align-items: center;
          gap: 6px;
          padding: 7px 12px;
          font-family: "Figtree", system-ui, sans-serif;
          font-size: 0.8125rem;
          font-weight: 500;
          color: #A7A095;
          white-space: nowrap;
          border: 1px solid transparent;
          transition: color 150ms ease, border-color 150ms ease, background-color 150ms ease;
        }
        @media (hover: hover) {
          .bel-hdr-link:hover {
            color: #F2E9D7;
            border-color: rgba(197, 161, 90, 0.35);
            background-color: rgba(197, 161, 90, 0.06);
          }
        }
        /* Operator chip */
        .bel-operator-chip {
          display: inline-flex;
          align-items: center;
          gap: 10px;
          padding: 5px 12px 5px 5px;
          border: 1px solid rgba(197, 161, 90, 0.24);
          background: linear-gradient(135deg, rgba(22, 18, 15, 0.85), rgba(14, 11, 10, 0.92));
        }
        .bel-operator-avatar {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: 28px;
          height: 28px;
          flex-shrink: 0;
          font-family: "Archivo", system-ui, sans-serif;
          font-stretch: 112%;
          font-weight: 700;
          font-size: 0.8125rem;
          color: #0B0B0A;
          background: linear-gradient(135deg, #E5C784, #C5A15A 65%, #8C6B37);
          clip-path: polygon(0 0, calc(100% - 5px) 0, 100% 5px, 100% 100%, 5px 100%, 0 calc(100% - 5px));
        }
        /* Sharp architectural surface with subtle gold top edge & corner L-brackets */
        .bel-frame {
          position: relative;
          background: linear-gradient(165deg, rgba(26, 22, 19, 0.90) 0%, rgba(14, 12, 11, 0.92) 60%, rgba(22, 11, 11, 0.82) 100%);
          border: 1px solid rgba(197, 161, 90, 0.22);
          border-top: 2px solid rgba(197, 161, 90, 0.55);
          backdrop-filter: blur(10px);
          transition: border-color 180ms ease, transform 180ms cubic-bezier(0.22, 1, 0.36, 1), box-shadow 220ms ease;
        }
        .bel-frame::before,
        .bel-frame::after {
          content: '';
          position: absolute;
          width: 10px;
          height: 10px;
          pointer-events: none;
          border-color: rgba(197, 161, 90, 0.65);
          border-style: solid;
          transition: border-color 180ms ease, width 180ms ease, height 180ms ease;
        }
        .bel-frame::before {
          top: -1px;
          left: -1px;
          border-width: 2px 0 0 2px;
        }
        .bel-frame::after {
          bottom: -1px;
          right: -1px;
          border-width: 0 2px 2px 0;
        }
        .bel-frame-hover:hover {
          border-color: rgba(197, 161, 90, 0.45);
          transform: translateY(-2px);
          box-shadow: 0 14px 36px rgba(0, 0, 0, 0.55), 0 0 0 1px rgba(139, 36, 36, 0.25);
        }
        .bel-frame-hover:hover::before,
        .bel-frame-hover:hover::after {
          border-color: rgba(229, 199, 132, 0.95);
          width: 14px;
          height: 14px;
        }
        .bel-frame-crimson {
          border-color: rgba(139, 36, 36, 0.5);
          border-top-color: rgba(201, 59, 59, 0.85);
          background: linear-gradient(165deg, rgba(44, 17, 16, 0.86) 0%, rgba(16, 10, 10, 0.94) 100%);
        }
        .bel-frame-crimson::before,
        .bel-frame-crimson::after {
          border-color: rgba(201, 59, 59, 0.8);
        }
        /* Subtle crimson-gold interactive row highlight */
        .bel-row {
          position: relative;
          box-shadow: inset 0 0 0 0 #C5A15A;
          transition: background-color 150ms ease, box-shadow 160ms cubic-bezier(0.22, 1, 0.36, 1);
        }
        .bel-row:hover {
          background-color: rgba(197, 161, 90, 0.045);
          box-shadow: inset 3px 0 0 0 #C5A15A;
        }
        .bel-row-crimson:hover {
          background-color: rgba(139, 36, 36, 0.14);
          box-shadow: inset 3px 0 0 0 #C93B3B;
        }
        /* Sharp bevel secondary button */
        .bel-btn-ghost {
          border: 1px solid rgba(197, 161, 90, 0.28);
          background: rgba(14, 12, 11, 0.72);
          transition: border-color 150ms ease, color 150ms ease, background-color 150ms ease, transform 140ms ease;
        }
        .bel-btn-ghost:hover:not(:disabled) {
          border-color: rgba(197, 161, 90, 0.8);
          background: rgba(197, 161, 90, 0.08);
          color: #E8CF96;
        }
        .bel-btn-ghost:active:not(:disabled) {
          transform: scale(0.98);
        }
        .bel-btn-crimson {
          border: 1px solid rgba(168, 44, 44, 0.55);
          background: rgba(74, 30, 27, 0.35);
          color: #F2B5B0;
          transition: background-color 150ms ease, border-color 150ms ease, color 150ms ease, transform 140ms ease;
        }
        .bel-btn-crimson:hover:not(:disabled) {
          background: rgba(139, 36, 36, 0.75);
          border-color: rgba(201, 59, 59, 0.9);
          color: #FFFFFF;
        }
        .bel-btn-crimson:active:not(:disabled) {
          transform: scale(0.98);
        }
        /* Active tab sliding underline glow */
        .bel-tab {
          position: relative;
          transition: color 160ms ease, background-color 160ms ease;
        }
        .bel-tab::after {
          content: '';
          position: absolute;
          left: 0;
          right: 0;
          bottom: -1px;
          height: 2px;
          background: linear-gradient(90deg, #8B2424 0%, #C5A15A 48%, #E5C784 100%);
          transform: scaleX(0);
          transform-origin: center;
          transition: transform 220ms cubic-bezier(0.22, 1, 0.36, 1);
        }
        .bel-tab[data-active='true']::after {
          transform: scaleX(1);
        }
        @keyframes bel-panel-in {
          from { opacity: 0; transform: translateY(8px); }
          to { opacity: 1; transform: translateY(0); }
        }
        @keyframes bel-drawer-in {
          from { opacity: 0.4; transform: translateX(28px); }
          to { opacity: 1; transform: translateX(0); }
        }
        @keyframes bel-dialog-in {
          from { opacity: 0; transform: scale(0.96) translateY(6px); }
          to { opacity: 1; transform: scale(1) translateY(0); }
        }
        @keyframes bel-pulse-dot {
          0%, 100% { opacity: 1; transform: scale(1); }
          50% { opacity: 0.45; transform: scale(0.85); }
        }
        .bel-panel-enter {
          animation: bel-panel-in 240ms cubic-bezier(0.22, 1, 0.36, 1) both;
        }
        .bel-drawer-enter {
          animation: bel-drawer-in 220ms cubic-bezier(0.22, 1, 0.36, 1) both;
        }
        .bel-dialog-enter {
          animation: bel-dialog-in 180ms cubic-bezier(0.22, 1, 0.36, 1) both;
        }
        .bel-live-dot {
          animation: bel-pulse-dot 2s ease-in-out infinite;
        }
        /* Focus ring */
        .bel-admin-shell button:focus-visible,
        .bel-admin-shell a:focus-visible,
        .bel-admin-shell input:focus-visible,
        .bel-admin-shell select:focus-visible,
        .bel-admin-shell textarea:focus-visible {
          outline: 1px solid #E5C784;
          outline-offset: 2px;
        }
        @media (prefers-reduced-motion: reduce) {
          .bel-frame,
          .bel-btn-gold,
          .bel-btn-gold::after,
          .bel-row,
          .bel-tab::after {
            transition: none !important;
          }
          .bel-panel-enter,
          .bel-drawer-enter,
          .bel-dialog-enter,
          .bel-live-dot,
          .bel-header-seam {
            animation: none !important;
          }
          .bel-frame-hover:hover {
            transform: none;
          }
        }
      `}</style>

      {/* Subtle Ambient Arena WebGL Shader Backdrop */}
      <ArenaShaderBackdrop />

      {/* Redesigned Championship Command Header */}
      <header className="bel-admin-shell sticky top-0 z-30 border-b border-[#C5A15A]/22 bg-[#080706]/90 backdrop-blur-md">
        <div aria-hidden="true" className="bel-header-seam h-[2px] w-full" />
        <div className="mx-auto flex min-h-[68px] max-w-7xl items-center justify-between gap-4 px-4 py-2.5 sm:px-6">
          {/* Left: Brand Identity */}
          <div className="flex items-center gap-3.5 min-w-0">
            <a
              href="#/admin"
              className="bel-emblem-plate flex h-11 w-11 shrink-0 items-center justify-center p-1.5"
              aria-label="BEL Admin Console"
            >
              <img src={belLogo} alt="BEL" className="h-full w-full object-contain" />
            </a>
            <div className="min-w-0">
              <div className="flex items-center gap-2.5">
                <span className="bel-admin-display text-base sm:text-lg text-[#F2E9D7] whitespace-nowrap">
                  BEL
                </span>
                <span className="h-3.5 w-[1px] shrink-0 bg-[#C5A15A]/30" aria-hidden="true" />
                <span className="font-heading text-xs sm:text-sm font-medium tracking-[0.04em] text-[#E5C784] truncate">
                  Operations
                </span>
              </div>
              <div className="mt-0.5 flex items-center gap-2 font-body text-xs text-[#A7A095] whitespace-nowrap">
                <span className="bel-live-dot h-1.5 w-1.5 shrink-0 bg-[#C5A15A]" aria-hidden="true" />
                <span>Season 1</span>
                <span className="opacity-40" aria-hidden="true">·</span>
                <span className="text-[#F2E9D7]/70">{user ? 'Authenticated' : 'Sign in'}</span>
              </div>
            </div>
          </div>

          {/* Center: Quick Destination Links (desktop) */}
          <nav
            aria-label="Quick links"
            className="hidden lg:flex items-center gap-1 border border-[#C5A15A]/18 bg-[#0E0C0B]/70 p-1"
          >
            <a href="#/tickets" target="_blank" rel="noopener noreferrer" className="bel-hdr-link">
              <svg
                viewBox="0 0 24 24"
                className="h-3.5 w-3.5 shrink-0"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="square"
                aria-hidden="true"
              >
                <path d="M3 8a2 2 0 0 0 2-2h14a2 2 0 0 0 2 2v8a2 2 0 0 0-2 2H5a2 2 0 0 0-2-2V8Z" />
                <path d="M13 6v12" strokeDasharray="2 2" />
              </svg>
              <span>Live tickets</span>
              <span className="text-[#C5A15A]" aria-hidden="true">↗</span>
            </a>
            {user?.role === 'admin' && (
              <a href="#/scan" className="bel-hdr-link">
                <svg
                  viewBox="0 0 24 24"
                  className="h-3.5 w-3.5 shrink-0"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="square"
                  aria-hidden="true"
                >
                  <path d="M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4" />
                  <path d="M4 12h16" />
                </svg>
                <span>Gate scanner</span>
              </a>
            )}
            <button
              type="button"
              onClick={handleBackHome}
              className="bel-hdr-link cursor-pointer"
            >
              <svg
                viewBox="0 0 24 24"
                className="h-3.5 w-3.5 shrink-0"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="square"
                aria-hidden="true"
              >
                <path d="M19 12H5M11 6l-6 6 6 6" />
              </svg>
              <span>Public site</span>
            </button>
          </nav>

          {/* Right: Operator Chip + Actions */}
          <div className="flex items-center gap-2.5 sm:gap-4 shrink-0">
            {user ? (
              <>
                <div className="bel-operator-chip hidden sm:inline-flex">
                  <span className="bel-operator-avatar" aria-hidden="true">
                    {user.username.charAt(0).toUpperCase()}
                  </span>
                  <div className="min-w-0 leading-[1.2]">
                    <div className="font-heading text-xs font-semibold text-[#F2E9D7] truncate max-w-[120px]">
                      <bdi>{user.username}</bdi>
                    </div>
                    <div className="font-body text-[0.7rem] text-[#C5A15A]">
                      {user.role === 'admin' ? 'Admin' : 'Scanner'}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleLogout()}
                  className="bel-btn-crimson inline-flex items-center gap-1.5 px-3 py-2 font-body text-xs font-medium whitespace-nowrap cursor-pointer"
                >
                  <svg
                    viewBox="0 0 24 24"
                    className="h-3.5 w-3.5 shrink-0"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    strokeLinecap="square"
                    aria-hidden="true"
                  >
                    <path d="M15 4h4v16h-4M10 17l5-5-5-5M15 12H4" />
                  </svg>
                  <span>Sign out</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={handleBackHome}
                className="bel-btn-ghost lg:hidden inline-flex items-center gap-1.5 px-3 py-2 font-body text-xs font-medium text-[#F2E9D7] whitespace-nowrap cursor-pointer"
              >
                ← Site
              </button>
            )}
          </div>
        </div>

        {/* Compact mobile/tablet quick-link bar below header */}
        {user && (
          <div className="flex lg:hidden items-center justify-between gap-2 border-t border-[#C5A15A]/15 bg-[#0A0908]/95 px-4 py-1.5">
            <span className="font-body text-xs text-[#A7A095] truncate">
              <bdi className="font-medium text-[#E5C784]">{user.username}</bdi> ·{' '}
              {user.role === 'admin' ? 'Admin' : 'Scanner'}
            </span>
            <div className="flex items-center gap-3 shrink-0 font-body text-xs">
              {user.role === 'admin' && (
                <a href="#/scan" className="text-[#C5A15A] hover:text-[#E5C784] whitespace-nowrap">
                  Scanner
                </a>
              )}
              <a
                href="#/tickets"
                target="_blank"
                rel="noopener noreferrer"
                className="text-[#A7A095] hover:text-[#F2E9D7] whitespace-nowrap"
              >
                Tickets ↗
              </a>
              <button
                type="button"
                onClick={handleBackHome}
                className="text-[#A7A095] hover:text-[#F2E9D7] whitespace-nowrap cursor-pointer"
              >
                ← Site
              </button>
            </div>
          </div>
        )}
      </header>

      <main className="bel-admin-shell relative z-10 mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 sm:py-8">
        {authChecking ? (
          <div className="bel-frame mx-auto mt-16 max-w-sm p-8 text-center">
            <p className="font-body text-sm text-[#A7A095]">Checking session…</p>
          </div>
        ) : !user ? (
          /* Login / Forgot Password Card */
          <div className="bel-frame bel-panel-enter mx-auto mt-8 sm:mt-14 max-w-md p-7 sm:p-8 shadow-[0_28px_70px_rgba(0,0,0,0.75)]">
            <div className="flex items-center gap-2">
              <span className="h-[2px] w-5 bg-[#8B2424]" aria-hidden="true" />
              <p className="font-heading text-xs font-medium uppercase tracking-[0.1em] text-[#C5A15A]">
                Management console
              </p>
            </div>
            {showForgotForm ? (
              <>
                <h1 className="mt-2.5 font-heading text-2xl sm:text-3xl font-semibold leading-[1.15] tracking-[-0.015em] text-[#F2E9D7] text-balance">
                  Reset your password
                </h1>
                <p className="mt-2 font-body text-sm leading-[1.55] text-[#A7A095] text-pretty">
                  Enter your staff username or recovery email. If an active account matches, we’ll email a single-use reset link valid for 30 minutes.
                </p>

                {forgotError && (
                  <div className="mt-4 border border-[#8B2424]/70 border-l-2 border-l-[#C93B3B] bg-[#4A1E1B]/45 px-3.5 py-2.5 text-sm font-body leading-[1.45] text-[#F2B5B0]">
                    {forgotError}
                  </div>
                )}

                {forgotNotice && (
                  <div className="mt-4 border border-[#C5A15A]/45 border-l-2 border-l-[#C5A15A] bg-[#C5A15A]/10 px-3.5 py-2.5 text-sm font-body leading-[1.45] text-[#F2E9D7]">
                    {forgotNotice}
                  </div>
                )}

                <form onSubmit={(e) => void handleForgotPassword(e)} className="mt-6 space-y-4">
                  <Field label="Username or email" htmlFor="admin-forgot-identifier">
                    <input
                      id="admin-forgot-identifier"
                      type="text"
                      autoComplete="username"
                      maxLength={160}
                      value={forgotIdentifier}
                      onChange={(e) => setForgotIdentifier(e.target.value)}
                      placeholder="admin or you@belofficial.in"
                      className={inputClass}
                    />
                  </Field>

                  <button
                    type="submit"
                    disabled={forgotSubmitting}
                    className={primaryBtnClass + ' w-full py-2.5'}
                  >
                    {forgotSubmitting ? 'Sending reset link…' : 'Send reset link'}
                  </button>
                </form>

                <div className="mt-5 text-center">
                  <button
                    type="button"
                    onClick={() => {
                      setShowForgotForm(false)
                      setForgotError(null)
                      setForgotNotice(null)
                    }}
                    className="font-body text-sm text-[#A7A095] hover:text-[#E5C784] transition-colors cursor-pointer"
                  >
                    ← Back to sign in
                  </button>
                </div>
              </>
            ) : (
              <>
                <h1 className="mt-2.5 font-heading text-2xl sm:text-3xl font-semibold leading-[1.15] tracking-[-0.015em] text-[#F2E9D7] text-balance">
                  Admin sign in
                </h1>
                <p className="mt-2 font-body text-sm leading-[1.55] text-[#A7A095] text-pretty">
                  Sign in with your BEL administrator credentials to manage events, passes, and orders.
                </p>

                {authError && (
                  <div className="mt-4 border border-[#8B2424]/70 border-l-2 border-l-[#C93B3B] bg-[#4A1E1B]/45 px-3.5 py-2.5 text-sm font-body leading-[1.45] text-[#F2B5B0]">
                    {authError}
                  </div>
                )}

                <form onSubmit={(e) => void handleLogin(e)} className="mt-6 space-y-4">
                  <Field label="Username" htmlFor="admin-username">
                    <input
                      id="admin-username"
                      type="text"
                      autoComplete="username"
                      value={usernameDraft}
                      onChange={(e) => setUsernameDraft(e.target.value)}
                      className={inputClass}
                    />
                  </Field>

                  <Field label="Password" htmlFor="admin-password">
                    <input
                      id="admin-password"
                      type="password"
                      autoComplete="current-password"
                      value={passwordDraft}
                      onChange={(e) => setPasswordDraft(e.target.value)}
                      className={inputClass}
                    />
                  </Field>

                  <button
                    type="submit"
                    disabled={loggingIn}
                    className={primaryBtnClass + ' w-full py-2.5'}
                  >
                    {loggingIn ? 'Signing in…' : 'Sign in'}
                  </button>
                </form>

                <div className="mt-5 text-center">
                  <button
                    type="button"
                    onClick={() => {
                      setShowForgotForm(true)
                      setAuthError(null)
                      setForgotError(null)
                      setForgotNotice(null)
                      setForgotIdentifier(usernameDraft.trim())
                    }}
                    className="font-body text-sm text-[#A7A095] hover:text-[#E5C784] transition-colors cursor-pointer"
                  >
                    Forgot password?
                  </button>
                </div>
              </>
            )}
          </div>
        ) : user.role !== 'admin' ? (
          /* Non-admin block */
          <div className="bel-frame bel-frame-crimson bel-panel-enter mx-auto mt-12 max-w-lg p-8 text-center">
            <p className="font-heading text-xs font-medium uppercase tracking-[0.1em] text-[#F2B5B0]">
              Access restricted
            </p>
            <h1 className="mt-2 font-heading text-2xl sm:text-3xl font-semibold leading-[1.15] tracking-[-0.015em] text-[#F2E9D7] text-balance">
              Administrator access required
            </h1>
            <p className="mx-auto mt-3 max-w-md font-body text-sm leading-[1.55] text-[#A7A095] text-pretty">
              Signed in as <strong className="font-medium text-[#F2E9D7]">{user.username}</strong> ({user.role}). Only administrator accounts can manage events, passes, or orders.
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <a href="#/scan" className={primaryBtnClass}>
                Open gate scanner
              </a>
              <button
                type="button"
                onClick={() => void handleLogout()}
                className={secondaryBtnClass}
              >
                Sign out
              </button>
            </div>
          </div>
        ) : (
          /* Admin Workspace */
          <div className="space-y-6">
            {/* Architectural Hairline Tab Rail */}
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between border-b border-[#C5A15A]/22">
              <nav
                aria-label="Admin sections"
                className="flex items-center gap-0.5 overflow-x-auto"
              >
                {(
                  [
                    {
                      id: 'overview',
                      label: 'Overview',
                      badge:
                        overview && overview.totals.refundPendingOrders > 0
                          ? overview.totals.refundPendingOrders
                          : null,
                      badgeTone: 'crimson' as const,
                    },
                    { id: 'events', label: 'Events', badge: events.length > 0 ? events.length : null, badgeTone: 'gold' as const },
                    { id: 'passes', label: 'Passes', badge: passes.length > 0 ? passes.length : null, badgeTone: 'gold' as const },
                    { id: 'orders', label: 'Orders', badge: orders.length > 0 ? orders.length : null, badgeTone: 'gold' as const },
                    { id: 'audit', label: 'Audit', badge: null, badgeTone: 'gold' as const },
                    { id: 'staff', label: 'Staff', badge: staffList.length > 0 ? staffList.length : null, badgeTone: 'gold' as const },
                  ]
                ).map((item) => {
                  const active = tab === item.id
                  return (
                    <button
                      key={item.id}
                      type="button"
                      data-active={active}
                      onClick={() => {
                        setNotice(null)
                        setTab(item.id as AdminTab)
                      }}
                      className={`bel-tab inline-flex items-center gap-2 px-4 py-3 font-heading text-sm font-medium tracking-[0.03em] whitespace-nowrap cursor-pointer ${
                        active
                          ? 'bg-[#C5A15A]/[0.09] text-[#F2E9D7]'
                          : 'text-[#A7A095] hover:bg-white/[0.03] hover:text-[#E5C784]'
                      }`}
                    >
                      <span>{item.label}</span>
                      {item.badge !== null && (
                        <span
                          className={`bel-num bel-trim-badge border px-1.5 py-0.5 text-[0.7rem] font-semibold leading-none ${
                            item.badgeTone === 'crimson'
                              ? 'border-[#C93B3B]/60 bg-[#4A1E1B]/70 text-[#F2B5B0]'
                              : active
                                ? 'border-[#C5A15A]/55 bg-[#C5A15A]/20 text-[#E8CF96]'
                                : 'border-white/15 bg-white/[0.04] text-[#A7A095]'
                          }`}
                        >
                          {item.badge}
                        </span>
                      )}
                    </button>
                  )
                })}
              </nav>

              <div className="flex items-center justify-end gap-3 pb-2.5 shrink-0">
                {loadingTab && (
                  <span className="inline-flex items-center gap-1.5 font-body text-xs text-[#E5C784]" aria-live="polite">
                    <span className="bel-live-dot h-1.5 w-1.5 bg-[#C5A15A]" aria-hidden="true" />
                    Updating…
                  </span>
                )}
                <button
                  type="button"
                  onClick={refreshActiveTab}
                  disabled={loadingTab}
                  className={secondaryBtnClass}
                >
                  Refresh
                </button>
              </div>
            </div>

            {/* Inline Notice Banner */}
            {notice && (
              <div
                role={notice.kind === 'error' ? 'alert' : 'status'}
                className={`bel-panel-enter flex items-start justify-between gap-4 border border-l-4 px-4 py-3 text-sm font-body leading-[1.5] backdrop-blur-sm ${
                  notice.kind === 'success'
                    ? 'border-[#C5A15A]/45 border-l-[#C5A15A] bg-[#1D1810]/90 text-[#F2E9D7]'
                    : 'border-[#8B2424]/70 border-l-[#C93B3B] bg-[#361312]/90 text-[#F5C7C3]'
                }`}
              >
                <span className="text-pretty">{notice.text}</span>
                <button
                  type="button"
                  onClick={() => setNotice(null)}
                  className="shrink-0 font-body text-xs font-medium text-[#E5C784] opacity-80 hover:opacity-100 cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            )}

            {/* ── OVERVIEW TAB ── */}
            {tab === 'overview' && overview && (
              <div key="overview" className="bel-panel-enter space-y-6">
                {overview.refundPendingOrders.length > 0 && (
                  <section className="bel-frame bel-frame-crimson p-5 sm:p-6">
                    <p className="font-heading text-xs font-medium uppercase tracking-[0.08em] text-[#F2B5B0]">
                      Action required · {overview.refundPendingOrders.length} pending
                    </p>
                    <h2 className="mt-1 font-heading text-lg font-semibold leading-[1.25] tracking-[-0.01em] text-[#F2E9D7]">
                      Pending refunds
                    </h2>
                    <p className="mt-1 font-body text-sm leading-[1.5] text-[#F2E9D7]/70 text-pretty">
                      Payments captured after a hold expired or a tier sold out. Review and refund promptly.
                    </p>

                    <div className="mt-4 overflow-x-auto">
                      <table className="w-full text-left text-sm">
                        <thead>
                          <tr className="border-b border-[#C93B3B]/30 text-xs font-medium uppercase tracking-[0.06em] text-[#F2B5B0]/85">
                            <th className="py-2.5 pr-4">Order</th>
                            <th className="py-2.5 pr-4">Buyer</th>
                            <th className="py-2.5 pr-4">Contact</th>
                            <th className="py-2.5 pr-4 text-right">Amount</th>
                            <th className="py-2.5 pr-4">Created</th>
                            <th className="py-2.5 text-right">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#C93B3B]/15">
                          {overview.refundPendingOrders.map((ord) => (
                            <tr key={ord.id} className="bel-row-crimson">
                              <td className="py-3 pr-4 font-mono text-xs text-[#F2E9D7] tabular-nums">
                                {ord.id.slice(0, 8)}
                              </td>
                              <td className="py-3 pr-4 font-body font-medium text-[#F2E9D7]">
                                {ord.buyerName}
                              </td>
                              <td className="py-3 pr-4 font-body text-xs text-[#A7A095]">
                                <bdi>{ord.buyerPhone}</bdi> · <bdi className="break-all">{ord.buyerEmail}</bdi>
                              </td>
                              <td className="py-3 pr-4 text-right bel-num text-xs font-semibold text-[#E5C784]">
                                {formatPaise(ord.amountPaise)}
                              </td>
                              <td className="py-3 pr-4 font-body text-xs text-[#A7A095] whitespace-nowrap tabular-nums">
                                {formatDateTime(ord.createdAt)}
                              </td>
                              <td className="py-3 text-right">
                                <button
                                  type="button"
                                  onClick={() => void openOrderDetail(ord.id)}
                                  className="bel-btn-gold px-3 py-1.5 font-body text-xs font-semibold whitespace-nowrap cursor-pointer"
                                >
                                  Review &amp; refund
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </section>
                )}

                {/* Summary KPIs */}
                <section className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-5">
                  <KpiCard
                    label="Gross revenue"
                    value={formatPaise(overview.totals.grossRevenuePaise)}
                    sub={`${overview.totals.paidOrders} paid ${overview.totals.paidOrders === 1 ? 'order' : 'orders'}`}
                    accent="gold"
                  />
                  <KpiCard
                    label="Paid orders"
                    value={String(overview.totals.paidOrders)}
                    sub={overview.totals.heldOrders > 0 ? `${overview.totals.heldOrders} on hold` : 'No active holds'}
                  />
                  <KpiCard
                    label="Passes issued"
                    value={String(overview.totals.ticketsIssued)}
                    sub={`Across ${overview.salesByEvent.length} ${overview.salesByEvent.length === 1 ? 'event' : 'events'}`}
                  />
                  <KpiCard
                    label="Checked in"
                    value={String(overview.totals.ticketsScanned)}
                    sub={
                      overview.totals.ticketsIssued > 0
                        ? `${fillPercent(overview.totals.ticketsScanned, overview.totals.ticketsIssued)}% of issued`
                        : 'Gate idle'
                    }
                  />
                  <KpiCard
                    label="Pending refunds"
                    value={String(overview.totals.refundPendingOrders)}
                    sub={overview.totals.refundedOrders > 0 ? `${overview.totals.refundedOrders} refunded` : 'All clear'}
                    accent={overview.totals.refundPendingOrders > 0 ? 'crimson' : undefined}
                  />
                </section>

                {/* Sales by Event */}
                <section className="space-y-4">
                  <div className="flex flex-wrap items-end justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="h-[2px] w-4 bg-[#8B2424]" aria-hidden="true" />
                        <h2 className="font-heading text-lg font-semibold leading-[1.2] tracking-[0.01em] text-[#F2E9D7]">
                          Sales &amp; inventory
                        </h2>
                      </div>
                      <p className="mt-1 font-body text-sm text-[#A7A095]">
                        Live sold, held, and remaining seats by event and pass tier.
                      </p>
                    </div>
                  </div>

                  {overview.salesByEvent.length === 0 ? (
                    <div className="bel-frame p-8 text-center">
                      <p className="font-body text-sm text-[#A7A095]">No events found yet.</p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                      {overview.salesByEvent.map((ev) => {
                        const soldPct = fillPercent(ev.sold, ev.capacity)
                        const heldPct = fillPercent(ev.held, ev.capacity)
                        return (
                          <div
                            key={ev.eventId}
                            className="bel-frame bel-frame-hover p-5 flex flex-col gap-4"
                          >
                            <div className="flex items-start justify-between gap-3">
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2.5">
                                  <h3 className="font-heading text-base font-semibold leading-[1.25] text-[#F2E9D7]">
                                    {ev.title}
                                  </h3>
                                  <span
                                    className={`inline-flex items-center gap-1.5 border px-2 py-0.5 font-body text-xs font-medium whitespace-nowrap ${statusBadgeClass(ev.status)}`}
                                  >
                                    {ev.status === 'on_sale' && (
                                      <span className="bel-live-dot h-1.5 w-1.5 bg-[#E5C784]" aria-hidden="true" />
                                    )}
                                    {formatStatusLabel(ev.status)}
                                  </span>
                                </div>
                                <p className="mt-1 font-body text-xs text-[#A7A095] tabular-nums">
                                  {ev.city} · {formatDateTime(ev.startsAt)} IST
                                </p>
                              </div>
                              <div className="text-right shrink-0">
                                <div className="bel-num text-base font-semibold text-[#E5C784]">
                                  {formatPaise(ev.revenuePaise)}
                                </div>
                                <div className="font-body text-xs text-[#A7A095] tabular-nums">
                                  {soldPct}% sold
                                </div>
                              </div>
                            </div>

                            {/* Razor-sharp capacity track */}
                            <div>
                              <div className="h-1.5 w-full overflow-hidden bg-white/[0.08] flex">
                                <div
                                  className="h-full bg-gradient-to-r from-[#8C6B37] via-[#C5A15A] to-[#E5C784] transition-all duration-500"
                                  style={{ width: `${soldPct}%` }}
                                />
                                <div
                                  className="h-full bg-[#C93B3B] transition-all duration-500"
                                  style={{ width: `${heldPct}%` }}
                                />
                              </div>
                              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 font-body text-xs text-[#A7A095] tabular-nums">
                                <span>
                                  <strong className="font-medium text-[#E5C784]">{ev.sold}</strong> sold ·{' '}
                                  <strong className="font-medium text-[#F2B5B0]">{ev.held}</strong> held ·{' '}
                                  <strong className="font-medium text-[#F2E9D7]">{ev.remaining}</strong> left of {ev.capacity}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => jumpToEventPasses(ev.eventId)}
                                  className="font-medium text-[#C5A15A] hover:text-[#E5C784] transition-colors whitespace-nowrap cursor-pointer"
                                >
                                  Manage passes →
                                </button>
                              </div>
                            </div>

                            <div className="border-t border-[#C5A15A]/15 pt-3 space-y-1.5">
                              {ev.tiers.map((tier) => (
                                <div
                                  key={tier.id}
                                  className="flex items-center justify-between gap-3 text-xs"
                                >
                                  <div className="min-w-0 truncate font-body text-[#F2E9D7]/90">
                                    {tier.name}
                                    {!tier.active && (
                                      <span className="ml-2 text-[#A7A095]">(Hidden)</span>
                                    )}
                                  </div>
                                  <div className="flex items-center gap-3 shrink-0 bel-num">
                                    <span className="text-[#A7A095]">{formatPaise(tier.pricePaise)}</span>
                                    <span className="text-[#F2E9D7] font-medium">{tier.remaining} left</span>
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </section>
              </div>
            )}

            {/* ── EVENTS TAB ── */}
            {tab === 'events' && (
              <div key="events" className="bel-panel-enter space-y-5">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="h-[2px] w-4 bg-[#8B2424]" aria-hidden="true" />
                      <h2 className="font-heading text-2xl font-semibold leading-[1.2] tracking-[-0.01em] text-[#F2E9D7] text-balance">
                        Events
                      </h2>
                    </div>
                    <p className="mt-1 max-w-[65ch] font-body text-sm leading-[1.5] text-[#A7A095] text-pretty">
                      Change status right in the table, jump directly into pass tiers, or add a new event.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={openAddEventForm}
                    className={primaryBtnClass + ' self-start sm:self-auto'}
                  >
                    + Add event
                  </button>
                </div>

                {/* Search & Sharp Filter Tabs */}
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        { value: '', label: 'All' },
                        { value: 'on_sale', label: 'On sale' },
                        { value: 'draft', label: 'Draft' },
                        { value: 'sold_out', label: 'Sold out' },
                        { value: 'closed', label: 'Closed' },
                      ] as const
                    ).map((chip) => {
                      const active = eventStatusFilter === chip.value
                      return (
                        <button
                          key={chip.value || 'all'}
                          type="button"
                          onClick={() => setEventStatusFilter(chip.value)}
                          className={`border px-3 py-1.5 font-body text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                            active
                              ? 'border-[#C5A15A] border-l-2 border-l-[#C93B3B] bg-[#C5A15A]/15 text-[#E8CF96]'
                              : 'border-white/12 bg-[#0E0C0B]/80 text-[#A7A095] hover:border-[#C5A15A]/45 hover:text-[#F2E9D7]'
                          }`}
                        >
                          {chip.label}
                        </button>
                      )
                    })}
                  </div>
                  <div className="w-full sm:w-64">
                    <input
                      type="search"
                      value={eventSearch}
                      onChange={(e) => setEventSearch(e.target.value)}
                      placeholder="Filter by title, slug, city…"
                      aria-label="Filter events"
                      className={inputClass}
                    />
                  </div>
                </div>

                {showEventForm && (
                  <form
                    onSubmit={(e) => void handleSaveEvent(e)}
                    className="bel-frame bel-panel-enter p-5 sm:p-6 space-y-5"
                  >
                    <div className="flex items-center justify-between gap-4 border-b border-[#C5A15A]/20 pb-3">
                      <h3 className="font-heading text-lg font-semibold leading-[1.25] text-[#E5C784]">
                        {editingEventId ? 'Edit event' : 'New event'}
                      </h3>
                      <button
                        type="button"
                        onClick={() => setShowEventForm(false)}
                        className="font-body text-sm text-[#A7A095] hover:text-[#F2E9D7] cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                      <Field label="Title *">
                        <input
                          required
                          value={eventForm.title}
                          onChange={(e) => setEventForm({ ...eventForm, title: e.target.value })}
                          placeholder="BEL Season 1 Grand Finale"
                          className={inputClass}
                        />
                      </Field>
                      <Field label="URL slug * (lowercase & hyphens)">
                        <input
                          required
                          value={eventForm.slug}
                          onChange={(e) => setEventForm({ ...eventForm, slug: e.target.value })}
                          placeholder="grand-finale"
                          className={inputClass}
                        />
                      </Field>
                      <Field label="Status *">
                        <select
                          value={eventForm.status}
                          onChange={(e) =>
                            setEventForm({ ...eventForm, status: e.target.value as EventStatus })
                          }
                          className={inputClass}
                        >
                          <option value="draft">Draft (hidden from buyers)</option>
                          <option value="on_sale">On sale (live for booking)</option>
                          <option value="sold_out">Sold out</option>
                          <option value="closed">Closed</option>
                        </select>
                      </Field>
                      <Field label="Venue *">
                        <input
                          required
                          value={eventForm.venue}
                          onChange={(e) => setEventForm({ ...eventForm, venue: e.target.value })}
                          placeholder="Jawaharlal Nehru Indoor Stadium"
                          className={inputClass}
                        />
                      </Field>
                      <Field label="City *">
                        <input
                          required
                          value={eventForm.city}
                          onChange={(e) => setEventForm({ ...eventForm, city: e.target.value })}
                          placeholder="Chennai"
                          className={inputClass}
                        />
                      </Field>
                      <Field label="Start date & time *">
                        <input
                          required
                          type="datetime-local"
                          value={eventForm.startsAt}
                          onChange={(e) => setEventForm({ ...eventForm, startsAt: e.target.value })}
                          className={inputClass}
                        />
                      </Field>
                      <Field label="Season *">
                        <input
                          required
                          type="number"
                          min={1}
                          max={100}
                          value={eventForm.season}
                          onChange={(e) => setEventForm({ ...eventForm, season: e.target.value })}
                          className={inputClass}
                        />
                      </Field>
                      <Field label="Hero image path (optional)">
                        <input
                          value={eventForm.heroImage}
                          onChange={(e) => setEventForm({ ...eventForm, heroImage: e.target.value })}
                          placeholder="/images/event.webp"
                          className={inputClass}
                        />
                      </Field>
                    </div>

                    <div className="flex justify-end gap-2.5 border-t border-[#C5A15A]/15 pt-4">
                      <button
                        type="button"
                        onClick={() => setShowEventForm(false)}
                        className={secondaryBtnClass}
                      >
                        Cancel
                      </button>
                      <button type="submit" disabled={savingEvent} className={primaryBtnClass}>
                        {savingEvent ? 'Saving…' : editingEventId ? 'Save changes' : 'Create event'}
                      </button>
                    </div>
                  </form>
                )}

                <div className="bel-frame overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-[#C5A15A]/22 bg-[#0B0A09]/70 text-xs font-medium uppercase tracking-[0.06em] text-[#C5A15A]">
                        <th className="px-4 py-3.5">Event</th>
                        <th className="px-4 py-3.5">Venue &amp; date</th>
                        <th className="px-4 py-3.5">Status</th>
                        <th className="px-4 py-3.5">Passes</th>
                        <th className="px-4 py-3.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.07]">
                      {filteredEvents.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="px-4 py-10 text-center font-body text-sm text-[#A7A095]">
                            No events match your filter.
                          </td>
                        </tr>
                      ) : (
                        filteredEvents.map((ev) => {
                          const rowBusy = busyEventId === ev.id
                          return (
                            <tr key={ev.id} className="bel-row">
                              <td className="px-4 py-4 align-middle">
                                <div className="font-heading text-base font-medium leading-[1.25] text-[#F2E9D7]">
                                  {ev.title}
                                </div>
                                <div className="mt-0.5 font-mono text-xs text-[#A7A095]">
                                  {ev.slug}
                                </div>
                              </td>
                              <td className="px-4 py-4 align-middle">
                                <div className="font-body text-sm leading-[1.4] text-[#F2E9D7]">
                                  {formatVenueDisplay(ev.venue, ev.city)}
                                </div>
                                <div className="mt-0.5 font-body text-xs text-[#A7A095] whitespace-nowrap tabular-nums">
                                  {formatDateTime(ev.startsAt)} IST
                                </div>
                              </td>
                              <td className="px-4 py-4 align-middle">
                                <select
                                  aria-label={`Status for ${ev.title}`}
                                  value={ev.status}
                                  disabled={rowBusy}
                                  onChange={(e) =>
                                    void handleQuickEventStatus(ev, e.target.value as EventStatus)
                                  }
                                  className={`border px-2.5 py-1 font-body text-xs font-medium focus:outline-none disabled:opacity-50 cursor-pointer ${statusBadgeClass(ev.status)}`}
                                >
                                  <option className="bg-[#12100E] text-[#F2E9D7]" value="on_sale">
                                    On sale
                                  </option>
                                  <option className="bg-[#12100E] text-[#F2E9D7]" value="draft">
                                    Draft
                                  </option>
                                  <option className="bg-[#12100E] text-[#F2E9D7]" value="sold_out">
                                    Sold out
                                  </option>
                                  <option className="bg-[#12100E] text-[#F2E9D7]" value="closed">
                                    Closed
                                  </option>
                                </select>
                              </td>
                              <td className="px-4 py-4 align-middle">
                                <button
                                  type="button"
                                  onClick={() => jumpToEventPasses(ev.id)}
                                  className="inline-flex items-center gap-1.5 font-body text-xs font-medium text-[#C5A15A] hover:text-[#E5C784] transition-colors whitespace-nowrap tabular-nums cursor-pointer"
                                >
                                  <span>
                                    {ev.ticketTypes.length} {ev.ticketTypes.length === 1 ? 'tier' : 'tiers'}
                                  </span>
                                  <span aria-hidden="true">→</span>
                                </button>
                              </td>
                              <td className="px-4 py-4 align-middle text-right">
                                <div className="inline-flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => openEditEventForm(ev)}
                                    className="bel-btn-ghost px-3 py-1.5 font-body text-xs font-medium text-[#E5C784] whitespace-nowrap cursor-pointer"
                                  >
                                    Edit
                                  </button>
                                  <button
                                    type="button"
                                    disabled={ev.hasDependencies}
                                    title={
                                      ev.hasDependencies
                                        ? 'Orders or tickets already exist for this event.'
                                        : 'Delete event'
                                    }
                                    onClick={() => requestDeleteEvent(ev)}
                                    className="bel-btn-crimson px-3 py-1.5 font-body text-xs font-medium whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-35 cursor-pointer"
                                  >
                                    Delete
                                  </button>
                                </div>
                                {ev.hasDependencies && (
                                  <div className="mt-1 font-body text-xs text-[#A7A095]">
                                    Linked orders exist
                                  </div>
                                )}
                              </td>
                            </tr>
                          )
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* ── PASSES TAB ── */}
            {tab === 'passes' && (
              <div key="passes" className="bel-panel-enter space-y-5">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="h-[2px] w-4 bg-[#8B2424]" aria-hidden="true" />
                      <h2 className="font-heading text-2xl font-semibold leading-[1.2] tracking-[-0.01em] text-[#F2E9D7] text-balance">
                        Pass tiers
                      </h2>
                    </div>
                    <p className="mt-1 max-w-[65ch] font-body text-sm leading-[1.5] text-[#A7A095] text-pretty">
                      Ticket codes generate automatically after payment confirmation. Manage pricing, capacity, and sale windows here.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <select
                      aria-label="Filter pass tiers by event"
                      value={passFilterEventId}
                      onChange={(e) => {
                        const next = e.target.value
                        setPassFilterEventId(next)
                        void loadPasses(next)
                      }}
                      className="border border-[#C5A15A]/30 bg-[#0E0C0B]/90 px-3 py-2 font-body text-base sm:text-sm text-[#F2E9D7] focus:border-[#C5A15A] focus:outline-none"
                    >
                      <option value="">All events</option>
                      {events.map((ev) => (
                        <option key={ev.id} value={ev.id}>
                          {ev.title}
                        </option>
                      ))}
                    </select>
                    <button type="button" onClick={openAddPassForm} className={primaryBtnClass}>
                      + Add tier
                    </button>
                  </div>
                </div>

                {showPassForm && (
                  <form
                    onSubmit={(e) => void handleSavePass(e)}
                    className="bel-frame bel-panel-enter p-5 sm:p-6 space-y-5"
                  >
                    <div className="flex items-center justify-between gap-4 border-b border-[#C5A15A]/20 pb-3">
                      <h3 className="font-heading text-lg font-semibold leading-[1.25] text-[#E5C784]">
                        {editingPassId ? 'Edit pass tier' : 'New pass tier'}
                      </h3>
                      <button
                        type="button"
                        onClick={() => setShowPassForm(false)}
                        className="font-body text-sm text-[#A7A095] hover:text-[#F2E9D7] cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>

                    {editingPassId && (
                      <p className="max-w-[65ch] font-body text-sm leading-[1.5] text-[#A7A095] text-pretty">
                        Price edits apply to future checkouts only. Previously paid orders keep their original purchase price.
                      </p>
                    )}

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                      {!editingPassId && (
                        <Field label="Event *">
                          <select
                            required
                            value={passForm.eventId}
                            onChange={(e) => setPassForm({ ...passForm, eventId: e.target.value })}
                            className={inputClass}
                          >
                            <option value="">Select an event…</option>
                            {events.map((ev) => (
                              <option key={ev.id} value={ev.id}>
                                {ev.title} ({formatStatusLabel(ev.status)})
                              </option>
                            ))}
                          </select>
                        </Field>
                      )}
                      <Field label="Pass tier name *">
                        <input
                          required
                          value={passForm.name}
                          onChange={(e) => setPassForm({ ...passForm, name: e.target.value })}
                          placeholder="General Arena Pass"
                          className={inputClass}
                        />
                      </Field>
                      <Field label="Selling price (₹ INR) *">
                        <input
                          required
                          inputMode="decimal"
                          value={passForm.priceRupees}
                          onChange={(e) => setPassForm({ ...passForm, priceRupees: e.target.value })}
                          placeholder="499"
                          className={inputClass + ' tabular-nums'}
                        />
                      </Field>
                      <Field label="Original / MRP price (₹, optional)">
                        <input
                          inputMode="decimal"
                          value={passForm.originalPriceRupees}
                          onChange={(e) =>
                            setPassForm({ ...passForm, originalPriceRupees: e.target.value })
                          }
                          placeholder="999"
                          className={inputClass + ' tabular-nums'}
                        />
                      </Field>
                      <Field label="Total capacity *">
                        <input
                          required
                          type="number"
                          min={1}
                          value={passForm.capacity}
                          onChange={(e) => setPassForm({ ...passForm, capacity: e.target.value })}
                          placeholder="500"
                          className={inputClass + ' tabular-nums'}
                        />
                      </Field>
                      <Field label="Sale starts (optional)">
                        <input
                          type="datetime-local"
                          value={passForm.saleStart}
                          onChange={(e) => setPassForm({ ...passForm, saleStart: e.target.value })}
                          className={inputClass}
                        />
                      </Field>
                      <Field label="Sale ends (optional)">
                        <input
                          type="datetime-local"
                          value={passForm.saleEnd}
                          onChange={(e) => setPassForm({ ...passForm, saleEnd: e.target.value })}
                          className={inputClass}
                        />
                      </Field>
                      <div className="flex items-center gap-2.5 pt-6">
                        <input
                          id="pass-active-toggle"
                          type="checkbox"
                          checked={passForm.active}
                          onChange={(e) => setPassForm({ ...passForm, active: e.target.checked })}
                          className="h-4 w-4 accent-[#C5A15A]"
                        />
                        <label
                          htmlFor="pass-active-toggle"
                          className="font-body text-sm text-[#F2E9D7] cursor-pointer"
                        >
                          Active (visible &amp; bookable)
                        </label>
                      </div>
                    </div>

                    <div className="flex justify-end gap-2.5 border-t border-[#C5A15A]/15 pt-4">
                      <button
                        type="button"
                        onClick={() => setShowPassForm(false)}
                        className={secondaryBtnClass}
                      >
                        Cancel
                      </button>
                      <button type="submit" disabled={savingPass} className={primaryBtnClass}>
                        {savingPass ? 'Saving…' : editingPassId ? 'Save tier' : 'Create tier'}
                      </button>
                    </div>
                  </form>
                )}

                <div className="bel-frame overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-[#C5A15A]/22 bg-[#0B0A09]/70 text-xs font-medium uppercase tracking-[0.06em] text-[#C5A15A]">
                        <th className="px-4 py-3.5">Event &amp; tier</th>
                        <th className="px-4 py-3.5 text-right">Price</th>
                        <th className="px-4 py-3.5">Inventory</th>
                        <th className="px-4 py-3.5">Sale window</th>
                        <th className="px-4 py-3.5">Status</th>
                        <th className="px-4 py-3.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.07]">
                      {passes.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="px-4 py-10 text-center font-body text-sm text-[#A7A095]">
                            No pass tiers found for this filter.
                          </td>
                        </tr>
                      ) : (
                        passes.map((tier) => {
                          const soldPct = fillPercent(tier.sold, tier.capacity)
                          const heldPct = fillPercent(tier.held, tier.capacity)
                          return (
                            <tr key={tier.id} className="bel-row">
                              <td className="px-4 py-4 align-middle">
                                <div className="font-heading text-base font-medium leading-[1.25] text-[#F2E9D7]">
                                  {tier.name}
                                </div>
                                <div className="mt-0.5 font-body text-xs text-[#A7A095]">
                                  {tier.eventTitle ?? tier.eventId}
                                </div>
                              </td>
                              <td className="px-4 py-4 align-middle text-right bel-num whitespace-nowrap">
                                <div className="text-sm font-semibold text-[#E5C784]">
                                  {formatPaise(tier.pricePaise)}
                                </div>
                                {tier.originalPricePaise != null && (
                                  <div className="text-xs text-[#A7A095] line-through">
                                    {formatPaise(tier.originalPricePaise)}
                                  </div>
                                )}
                              </td>
                              <td className="px-4 py-4 align-middle min-w-[190px]">
                                <div className="flex items-baseline justify-between gap-2 text-xs tabular-nums">
                                  <span className="font-medium text-[#F2E9D7]">
                                    {tier.remaining} left
                                  </span>
                                  <span className="text-[#A7A095]">
                                    {tier.sold} sold · {tier.held} held / {tier.capacity}
                                  </span>
                                </div>
                                <div className="mt-1.5 h-1.5 w-full overflow-hidden bg-white/[0.08] flex">
                                  <div
                                    className="h-full bg-gradient-to-r from-[#8C6B37] to-[#E5C784] transition-all duration-500"
                                    style={{ width: `${soldPct}%` }}
                                  />
                                  <div
                                    className="h-full bg-[#C93B3B] transition-all duration-500"
                                    style={{ width: `${heldPct}%` }}
                                  />
                                </div>
                              </td>
                              <td className="px-4 py-4 align-middle font-body text-xs leading-[1.45] text-[#A7A095] whitespace-nowrap tabular-nums">
                                <div>Start: {formatDateTime(tier.saleStart)}</div>
                                <div>End: {formatDateTime(tier.saleEnd)}</div>
                              </td>
                              <td className="px-4 py-4 align-middle">
                                <span
                                  className={`inline-flex items-center border px-2 py-0.5 text-xs font-medium whitespace-nowrap ${
                                    tier.active
                                      ? statusBadgeClass('valid')
                                      : statusBadgeClass('closed')
                                  }`}
                                >
                                  {tier.active ? 'Active' : 'Off'}
                                </span>
                              </td>
                              <td className="px-4 py-4 align-middle text-right">
                                <div className="inline-flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => openEditPassForm(tier)}
                                    className="bel-btn-ghost px-3 py-1.5 font-body text-xs font-medium text-[#E5C784] whitespace-nowrap cursor-pointer"
                                  >
                                    Edit
                                  </button>
                                  <button
                                    type="button"
                                    disabled={Boolean(tier.hasDependencies)}
                                    title={
                                      tier.hasDependencies
                                        ? 'Orders or tickets already reference this tier.'
                                        : 'Delete pass tier'
                                    }
                                    onClick={() => requestDeletePass(tier)}
                                    className="bel-btn-crimson px-3 py-1.5 font-body text-xs font-medium whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-35 cursor-pointer"
                                  >
                                    Delete
                                  </button>
                                </div>
                                {tier.hasDependencies && (
                                  <div className="mt-1 font-body text-xs text-[#A7A095]">
                                    Linked orders exist
                                  </div>
                                )}
                              </td>
                            </tr>
                          )
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* ── ORDERS TAB ── */}
            {tab === 'orders' && (
              <div key="orders" className="bel-panel-enter space-y-5">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="h-[2px] w-4 bg-[#8B2424]" aria-hidden="true" />
                    <h2 className="font-heading text-2xl font-semibold leading-[1.2] tracking-[-0.01em] text-[#F2E9D7]">
                      Orders
                    </h2>
                  </div>
                  <p className="mt-1 max-w-[65ch] font-body text-sm leading-[1.5] text-[#A7A095] text-pretty">
                    Search by buyer phone, email, order ID, or status. Click Inspect to resend passes or review refunds.
                  </p>
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    void loadOrders(orderFilters)
                  }}
                  className="bel-frame grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 lg:grid-cols-6 lg:items-end"
                >
                  <Field label="Phone">
                    <input
                      value={orderFilters.phone}
                      onChange={(e) => setOrderFilters({ ...orderFilters, phone: e.target.value })}
                      placeholder="10-digit mobile"
                      className={inputClass + ' tabular-nums'}
                    />
                  </Field>
                  <Field label="Email">
                    <input
                      value={orderFilters.email}
                      onChange={(e) => setOrderFilters({ ...orderFilters, email: e.target.value })}
                      placeholder="buyer@example.com"
                      className={inputClass}
                    />
                  </Field>
                  <Field label="Order ID">
                    <input
                      value={orderFilters.orderId}
                      onChange={(e) => setOrderFilters({ ...orderFilters, orderId: e.target.value })}
                      placeholder="UUID or prefix"
                      className={inputClass + ' font-mono'}
                    />
                  </Field>
                  <Field label="Status">
                    <select
                      value={orderFilters.status}
                      onChange={(e) =>
                        setOrderFilters({
                          ...orderFilters,
                          status: e.target.value as OrderStatusKind | '',
                        })
                      }
                      className={inputClass}
                    >
                      <option value="">All statuses</option>
                      <option value="refund_pending">Refund pending</option>
                      <option value="paid">Paid</option>
                      <option value="held">On hold</option>
                      <option value="expired">Expired</option>
                      <option value="failed">Failed</option>
                      <option value="refunded">Refunded</option>
                    </select>
                  </Field>
                  <button type="submit" className={primaryBtnClass + ' h-[38px]'}>
                    Search
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const empty = { phone: '', email: '', orderId: '', status: '' as const }
                      setOrderFilters(empty)
                      void loadOrders(empty)
                    }}
                    className={secondaryBtnClass + ' h-[38px]'}
                  >
                    Reset
                  </button>
                </form>

                <div className="bel-frame overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-[#C5A15A]/22 bg-[#0B0A09]/70 text-xs font-medium uppercase tracking-[0.06em] text-[#C5A15A]">
                        <th className="px-4 py-3.5">Order</th>
                        <th className="px-4 py-3.5">Buyer</th>
                        <th className="px-4 py-3.5 text-right">Amount</th>
                        <th className="px-4 py-3.5">Status</th>
                        <th className="px-4 py-3.5 text-right">Passes</th>
                        <th className="px-4 py-3.5">Email</th>
                        <th className="px-4 py-3.5 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.07]">
                      {orders.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="px-4 py-10 text-center font-body text-sm text-[#A7A095]">
                            No orders yet matching this filter.
                          </td>
                        </tr>
                      ) : (
                        orders.map((ord) => (
                          <tr key={ord.id} className="bel-row">
                            <td className="px-4 py-3.5 align-middle">
                              <div className="font-mono text-xs font-medium text-[#F2E9D7] tabular-nums">
                                {ord.id.slice(0, 8)}
                              </div>
                              <div className="mt-0.5 font-body text-xs text-[#A7A095] whitespace-nowrap tabular-nums">
                                {formatDateTime(ord.createdAt)}
                              </div>
                            </td>
                            <td className="px-4 py-3.5 align-middle">
                              <div className="font-body font-medium text-[#F2E9D7]">
                                {ord.buyerName}
                              </div>
                              <div className="mt-0.5 font-body text-xs text-[#A7A095]">
                                <bdi className="tabular-nums">{ord.buyerPhone}</bdi> ·{' '}
                                <bdi className="break-all">{ord.buyerEmail}</bdi>
                              </div>
                            </td>
                            <td className="px-4 py-3.5 align-middle text-right bel-num text-sm font-semibold text-[#E5C784] whitespace-nowrap">
                              {formatPaise(ord.amountPaise)}
                            </td>
                            <td className="px-4 py-3.5 align-middle">
                              <span
                                className={`inline-flex items-center border px-2 py-0.5 text-xs font-medium whitespace-nowrap ${statusBadgeClass(ord.status)}`}
                              >
                                {formatStatusLabel(ord.status)}
                              </span>
                            </td>
                            <td className="px-4 py-3.5 align-middle text-right bel-num text-xs text-[#F2E9D7]">
                              {ord.ticketCount}
                            </td>
                            <td className="px-4 py-3.5 align-middle">
                              {ord.emailDelivery ? (
                                <span
                                  className={`inline-flex items-center border px-2 py-0.5 text-xs font-medium whitespace-nowrap tabular-nums ${statusBadgeClass(ord.emailDelivery.status)}`}
                                >
                                  {formatStatusLabel(ord.emailDelivery.status)} ({ord.emailDelivery.attempts})
                                </span>
                              ) : (
                                <span className="font-body text-xs text-[#A7A095] whitespace-nowrap">
                                  Not sent
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-3.5 align-middle text-right">
                              <button
                                type="button"
                                onClick={() => void openOrderDetail(ord.id)}
                                className="bel-btn-ghost px-3 py-1.5 font-body text-xs font-medium text-[#E5C784] whitespace-nowrap cursor-pointer"
                              >
                                Inspect
                              </button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* ── AUDIT LOG TAB ── */}
            {tab === 'audit' && (
              <div key="audit" className="bel-panel-enter space-y-5">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="h-[2px] w-4 bg-[#8B2424]" aria-hidden="true" />
                    <h2 className="font-heading text-2xl font-semibold leading-[1.2] tracking-[-0.01em] text-[#F2E9D7]">
                      Audit log
                    </h2>
                  </div>
                  <p className="mt-1 font-body text-sm text-[#A7A095]">
                    Newest 100 staff actions recorded across scans, events, passes, refunds, and accounts.
                  </p>
                </div>

                <div className="bel-frame overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-[#C5A15A]/22 bg-[#0B0A09]/70 text-xs font-medium uppercase tracking-[0.06em] text-[#C5A15A]">
                        <th className="px-4 py-3.5">When (IST)</th>
                        <th className="px-4 py-3.5">Staff</th>
                        <th className="px-4 py-3.5">Action</th>
                        <th className="px-4 py-3.5">Target</th>
                        <th className="px-4 py-3.5">Details</th>
                        <th className="px-4 py-3.5">IP</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.07]">
                      {auditRows.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="px-4 py-10 text-center font-body text-sm text-[#A7A095]">
                            No audit entries recorded yet.
                          </td>
                        </tr>
                      ) : (
                        auditRows.map((entry) => (
                          <tr key={entry.id} className="bel-row">
                            <td className="px-4 py-3.5 font-body text-xs text-[#A7A095] whitespace-nowrap tabular-nums">
                              {formatDateTime(entry.at)}
                            </td>
                            <td className="px-4 py-3.5 font-mono text-xs text-[#F2E9D7] whitespace-nowrap">
                              <bdi>{entry.actorUsername ?? entry.actor.slice(0, 8)}</bdi>
                            </td>
                            <td className="px-4 py-3.5 font-mono text-xs font-medium text-[#E5C784] whitespace-nowrap">
                              {entry.action}
                            </td>
                            <td className="px-4 py-3.5 font-mono text-xs text-[#F2E9D7] whitespace-nowrap">
                              {entry.entity ?? '—'}
                              {entry.entityId ? `:${entry.entityId.slice(0, 8)}` : ''}
                            </td>
                            <td className="px-4 py-3.5 font-mono text-xs text-[#A7A095] max-w-md break-words">
                              {entry.meta ? JSON.stringify(entry.meta) : '—'}
                            </td>
                            <td className="px-4 py-3.5 font-mono text-xs text-[#A7A095] whitespace-nowrap tabular-nums">
                              {entry.ip ?? '—'}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* ── STAFF TAB ── */}
            {tab === 'staff' && (
              <div key="staff" className="bel-panel-enter space-y-5">
                <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="h-[2px] w-4 bg-[#8B2424]" aria-hidden="true" />
                      <h2 className="font-heading text-2xl font-semibold leading-[1.2] tracking-[-0.01em] text-[#F2E9D7]">
                        Staff accounts
                      </h2>
                    </div>
                    <p className="mt-1 font-body text-sm text-[#A7A095] tabular-nums">
                      {staffList.length} total ·{' '}
                      {staffList.filter((s) => s.role === 'admin' && s.active).length} active admins ·{' '}
                      {staffList.filter((s) => s.role === 'scanner' && s.active).length} active scanners
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setStaffForm({ username: '', email: '', password: '', role: 'scanner', active: true })
                      setShowAddStaffForm((prev) => !prev)
                    }}
                    className={primaryBtnClass + ' self-start sm:self-auto'}
                  >
                    + Add staff
                  </button>
                </div>

                {showAddStaffForm && (
                  <form
                    onSubmit={(e) => void handleCreateStaff(e)}
                    className="bel-frame bel-panel-enter p-5 sm:p-6 space-y-5"
                  >
                    <div className="flex items-center justify-between gap-4 border-b border-[#C5A15A]/20 pb-3">
                      <h3 className="font-heading text-lg font-semibold leading-[1.25] text-[#E5C784]">
                        New staff account
                      </h3>
                      <button
                        type="button"
                        onClick={() => {
                          setShowAddStaffForm(false)
                          setStaffForm((prev) => ({ ...prev, password: '' }))
                        }}
                        className="font-body text-sm text-[#A7A095] hover:text-[#F2E9D7] cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                      <Field label="Username * (3–40 chars)">
                        <input
                          required
                          minLength={3}
                          maxLength={40}
                          autoComplete="off"
                          value={staffForm.username}
                          onChange={(e) => setStaffForm({ ...staffForm, username: e.target.value })}
                          placeholder="gate2"
                          className={inputClass}
                        />
                      </Field>
                      <Field label="Recovery email (optional)">
                        <input
                          type="email"
                          maxLength={160}
                          autoComplete="email"
                          value={staffForm.email}
                          onChange={(e) => setStaffForm({ ...staffForm, email: e.target.value })}
                          placeholder="staff@belofficial.in"
                          className={inputClass}
                        />
                      </Field>
                      <Field label="Password * (min 12 chars)">
                        <input
                          required
                          type="password"
                          minLength={12}
                          maxLength={256}
                          autoComplete="new-password"
                          value={staffForm.password}
                          onChange={(e) => setStaffForm({ ...staffForm, password: e.target.value })}
                          placeholder="At least 12 characters"
                          className={inputClass}
                        />
                      </Field>
                      <Field label="Role *">
                        <select
                          value={staffForm.role}
                          onChange={(e) => setStaffForm({ ...staffForm, role: e.target.value as StaffRole })}
                          className={inputClass}
                        >
                          <option value="scanner">Scanner (gate only)</option>
                          <option value="admin">Administrator (full access)</option>
                        </select>
                      </Field>
                    </div>

                    <label className="inline-flex items-center gap-2.5 font-body text-sm text-[#F2E9D7] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={staffForm.active}
                        onChange={(e) => setStaffForm({ ...staffForm, active: e.target.checked })}
                        className="h-4 w-4 accent-[#C5A15A]"
                      />
                      Active immediately
                    </label>

                    <div className="flex justify-end gap-2.5 border-t border-[#C5A15A]/15 pt-4">
                      <button
                        type="button"
                        onClick={() => {
                          setShowAddStaffForm(false)
                          setStaffForm((prev) => ({ ...prev, password: '' }))
                        }}
                        className={secondaryBtnClass}
                      >
                        Cancel
                      </button>
                      <button type="submit" disabled={savingStaff} className={primaryBtnClass}>
                        {savingStaff ? 'Creating…' : 'Create staff'}
                      </button>
                    </div>
                  </form>
                )}

                {passwordTarget && (
                  <form
                    onSubmit={(e) => void handleSavePassword(e)}
                    className="bel-frame bel-panel-enter p-5 sm:p-6 space-y-4"
                  >
                    <div className="flex items-start justify-between gap-4 border-b border-[#C5A15A]/20 pb-3">
                      <div>
                        <h3 className="font-heading text-lg font-semibold leading-[1.25] text-[#E5C784]">
                          Change password · {passwordTarget.username}
                        </h3>
                        <p className="mt-1 font-body text-sm text-[#A7A095] text-pretty">
                          Saving signs out all active sessions for this account
                          {passwordTarget.id === user.id ? ' (including yours)' : ''}.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setPasswordTarget(null)
                          setNewPasswordDraft('')
                        }}
                        className="font-body text-sm text-[#A7A095] hover:text-[#F2E9D7] cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>

                    <div className="max-w-md">
                      <Field label="New password (min 12 chars)">
                        <input
                          required
                          type="password"
                          minLength={12}
                          maxLength={256}
                          autoComplete="new-password"
                          value={newPasswordDraft}
                          onChange={(e) => setNewPasswordDraft(e.target.value)}
                          placeholder="Enter new password"
                          className={inputClass}
                        />
                      </Field>
                    </div>

                    <div className="flex justify-end gap-2.5 border-t border-[#C5A15A]/15 pt-4">
                      <button
                        type="button"
                        onClick={() => {
                          setPasswordTarget(null)
                          setNewPasswordDraft('')
                        }}
                        className={secondaryBtnClass}
                      >
                        Cancel
                      </button>
                      <button type="submit" disabled={savingPassword} className={primaryBtnClass}>
                        {savingPassword ? 'Saving…' : 'Save password'}
                      </button>
                    </div>
                  </form>
                )}

                {emailTarget && (
                  <form
                    onSubmit={(e) => void handleSaveEmail(e)}
                    className="bel-frame bel-panel-enter p-5 sm:p-6 space-y-4"
                  >
                    <div className="flex items-start justify-between gap-4 border-b border-[#C5A15A]/20 pb-3">
                      <div>
                        <h3 className="font-heading text-lg font-semibold leading-[1.25] text-[#E5C784]">
                          Recovery email · {emailTarget.username}
                        </h3>
                        <p className="mt-1 font-body text-sm text-[#A7A095] text-pretty">
                          Used for Forgot Password reset links. Leave blank to clear.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setEmailTarget(null)
                          setEmailDraft('')
                        }}
                        className="font-body text-sm text-[#A7A095] hover:text-[#F2E9D7] cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>

                    <div className="max-w-md">
                      <Field label="Recovery email">
                        <input
                          type="email"
                          maxLength={160}
                          autoComplete="email"
                          value={emailDraft}
                          onChange={(e) => setEmailDraft(e.target.value)}
                          placeholder="staff@belofficial.in"
                          className={inputClass}
                        />
                      </Field>
                    </div>

                    <div className="flex justify-end gap-2.5 border-t border-[#C5A15A]/15 pt-4">
                      <button
                        type="button"
                        onClick={() => {
                          setEmailTarget(null)
                          setEmailDraft('')
                        }}
                        className={secondaryBtnClass}
                      >
                        Cancel
                      </button>
                      <button type="submit" disabled={savingEmail} className={primaryBtnClass}>
                        {savingEmail ? 'Saving…' : 'Save email'}
                      </button>
                    </div>
                  </form>
                )}

                <div className="bel-frame overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-[#C5A15A]/22 bg-[#0B0A09]/70 text-xs font-medium uppercase tracking-[0.06em] text-[#C5A15A]">
                        <th className="px-4 py-3.5">Username</th>
                        <th className="px-4 py-3.5">Recovery email</th>
                        <th className="px-4 py-3.5">Role</th>
                        <th className="px-4 py-3.5">Status</th>
                        <th className="px-4 py-3.5 text-right">Sessions</th>
                        <th className="px-4 py-3.5">Created</th>
                        <th className="px-4 py-3.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.07]">
                      {staffList.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="px-4 py-10 text-center font-body text-sm text-[#A7A095]">
                            No staff accounts found.
                          </td>
                        </tr>
                      ) : (
                        (() => {
                          const activeAdminCount = staffList.filter((m) => m.role === 'admin' && m.active).length
                          return staffList.map((member) => {
                            const isSelf = member.id === user.id
                            const isLastActiveAdmin =
                              member.role === 'admin' && member.active && activeAdminCount <= 1
                            const lockReason = isSelf
                              ? 'Cannot modify or delete your own active account'
                              : isLastActiveAdmin
                                ? 'At least one active admin must remain'
                                : undefined
                            const rowBusy = busyStaffId === member.id

                            return (
                              <tr key={member.id} className="bel-row">
                                <td className="px-4 py-3.5 align-middle font-body font-medium text-[#F2E9D7] whitespace-nowrap">
                                  <bdi>{member.username}</bdi>
                                  {isSelf && (
                                    <span className="ml-2 border border-[#C5A15A]/50 bg-[#C5A15A]/15 px-1.5 py-0.5 text-[0.68rem] font-medium text-[#E5C784]">
                                      You
                                    </span>
                                  )}
                                </td>
                                <td className="px-4 py-3.5 align-middle font-body text-xs text-[#A7A095]">
                                  {member.email ? (
                                    <bdi className="break-all">{member.email}</bdi>
                                  ) : (
                                    <span className="text-[#F0C994]">Not set</span>
                                  )}
                                </td>
                                <td className="px-4 py-3.5 align-middle">
                                  <select
                                    aria-label={`Role for ${member.username}`}
                                    value={member.role}
                                    disabled={isSelf || isLastActiveAdmin || rowBusy}
                                    title={lockReason}
                                    onChange={(e) => requestRoleChange(member, e.target.value as StaffRole)}
                                    className="border border-[#C5A15A]/30 bg-[#0B0A09] px-2.5 py-1.5 font-body text-xs text-[#F2E9D7] focus:border-[#C5A15A] focus:outline-none disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                                  >
                                    <option value="admin">Admin</option>
                                    <option value="scanner">Scanner</option>
                                  </select>
                                </td>
                                <td className="px-4 py-3.5 align-middle">
                                  <span
                                    className={`inline-flex items-center border px-2 py-0.5 text-xs font-medium whitespace-nowrap ${
                                      member.active
                                        ? statusBadgeClass('valid')
                                        : statusBadgeClass('failed')
                                    }`}
                                  >
                                    {member.active ? 'Active' : 'Inactive'}
                                  </span>
                                </td>
                                <td className="px-4 py-3.5 align-middle text-right bel-num text-xs text-[#A7A095]">
                                  {member.session_count}
                                </td>
                                <td className="px-4 py-3.5 align-middle font-body text-xs text-[#A7A095] whitespace-nowrap tabular-nums">
                                  {formatDateTime(member.created_at)}
                                </td>
                                <td className="px-4 py-3.5 align-middle text-right">
                                  <div className="inline-flex flex-wrap justify-end gap-1.5">
                                    <button
                                      type="button"
                                      disabled={rowBusy}
                                      onClick={() => {
                                        setEmailTarget(member)
                                        setEmailDraft(member.email ?? '')
                                        setPasswordTarget(null)
                                        setNewPasswordDraft('')
                                      }}
                                      className="bel-btn-ghost px-2.5 py-1 font-body text-xs font-medium text-[#F2E9D7] disabled:opacity-40 cursor-pointer"
                                    >
                                      Email
                                    </button>
                                    <button
                                      type="button"
                                      disabled={rowBusy}
                                      onClick={() => {
                                        setPasswordTarget(member)
                                        setNewPasswordDraft('')
                                        setEmailTarget(null)
                                        setEmailDraft('')
                                      }}
                                      className="bel-btn-ghost px-2.5 py-1 font-body text-xs font-medium text-[#E5C784] disabled:opacity-40 cursor-pointer"
                                    >
                                      Password
                                    </button>
                                    <button
                                      type="button"
                                      disabled={
                                        rowBusy ||
                                        (member.active && (isSelf || isLastActiveAdmin))
                                      }
                                      title={member.active ? lockReason : undefined}
                                      onClick={() => requestToggleStaffActive(member)}
                                      className="bel-btn-ghost px-2.5 py-1 font-body text-xs font-medium text-[#F2E9D7] disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                                    >
                                      {member.active ? 'Deactivate' : 'Activate'}
                                    </button>
                                    <button
                                      type="button"
                                      disabled={rowBusy || isSelf || isLastActiveAdmin}
                                      title={lockReason}
                                      onClick={() => requestDeleteStaff(member)}
                                      className="bel-btn-crimson px-2.5 py-1 font-body text-xs font-medium disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                                    >
                                      Delete
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            )
                          })
                        })()
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )}
      </main>

      {/* ── ORDER DETAIL DRAWER ── */}
      {selectedOrderId && (
        <div className="bel-admin-shell fixed inset-0 z-50 flex justify-end bg-black/75 backdrop-blur-xs">
          <div className="bel-drawer-enter h-full w-full max-w-xl overflow-y-auto overscroll-contain border-l-2 border-l-[#C5A15A]/75 bg-gradient-to-b from-[#171311] via-[#0F0D0C] to-[#1A0D0C] p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-4 border-b border-[#C5A15A]/22 pb-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="h-[2px] w-4 bg-[#8B2424]" aria-hidden="true" />
                  <p className="font-heading text-xs font-medium uppercase tracking-[0.08em] text-[#C5A15A]">
                    Order details
                  </p>
                </div>
                <div className="mt-1 font-mono text-xs text-[#A7A095] break-all">
                  <bdi>{selectedOrderId}</bdi>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedOrderId(null)
                  setSelectedOrder(null)
                  setShowRefundPrompt(false)
                }}
                className={secondaryBtnClass}
              >
                Close
              </button>
            </div>

            {loadingOrderDetail || !selectedOrder ? (
              <p className="mt-8 font-body text-sm text-[#A7A095]">Loading order…</p>
            ) : (
              <div className="mt-5 space-y-6 text-sm">
                <div className="bel-frame grid grid-cols-2 gap-4 p-4">
                  <div>
                    <div className="text-xs text-[#A7A095]">Buyer</div>
                    <div className="mt-0.5 font-medium text-[#F2E9D7]">
                      {selectedOrder.buyerName}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-[#A7A095]">Status</div>
                    <div className="mt-1">
                      <span
                        className={`inline-flex items-center border px-2 py-0.5 text-xs font-medium ${statusBadgeClass(selectedOrder.status)}`}
                      >
                        {formatStatusLabel(selectedOrder.status)}
                      </span>
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-[#A7A095]">Email</div>
                    <div className="mt-0.5 font-body text-xs text-[#F2E9D7] break-all">
                      <bdi>{selectedOrder.buyerEmail}</bdi>
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-[#A7A095]">Phone</div>
                    <div className="mt-0.5 bel-num text-xs text-[#F2E9D7]">
                      <bdi>{selectedOrder.buyerPhone}</bdi>
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-[#A7A095]">Amount</div>
                    <div className="mt-0.5 bel-num text-sm font-semibold text-[#E5C784]">
                      {formatPaise(selectedOrder.amountPaise)}
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-[#A7A095]">Razorpay payment ID</div>
                    <div className="mt-0.5 font-mono text-xs text-[#F2E9D7] break-all">
                      {selectedOrder.razorpayPaymentId ?? '—'}
                    </div>
                  </div>
                </div>

                <div>
                  <h3 className="font-heading text-sm font-semibold text-[#F2E9D7] tabular-nums">
                    Issued passes ({selectedOrder.tickets.length})
                  </h3>
                  {selectedOrder.tickets.length === 0 ? (
                    <p className="mt-2 font-body text-sm text-[#A7A095]">
                      No passes have been issued for this order.
                    </p>
                  ) : (
                    <ul className="mt-2.5 space-y-2">
                      {selectedOrder.tickets.map((t) => (
                        <li
                          key={t.id}
                          className="bel-row flex items-center justify-between gap-3 border border-[#C5A15A]/22 bg-[#0B0A09]/85 p-3"
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-mono text-xs font-semibold text-[#F2E9D7] tabular-nums">
                                {t.code}
                              </span>
                              <span
                                className={`inline-flex items-center border px-1.5 py-0.5 text-[0.7rem] font-medium ${statusBadgeClass(t.status)}`}
                              >
                                {formatStatusLabel(t.status)}
                              </span>
                            </div>
                            <div className="mt-1 font-body text-xs text-[#A7A095] truncate">
                              {t.eventTitle} · {t.ticketTypeName}
                            </div>
                          </div>
                          <a
                            href={`#/t/${encodeURIComponent(t.code)}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="shrink-0 font-body text-xs font-medium text-[#C5A15A] hover:text-[#E5C784] whitespace-nowrap"
                          >
                            Open pass ↗
                          </a>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="bel-frame p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="font-heading text-sm font-semibold text-[#F2E9D7]">
                        Pass email delivery
                      </h3>
                      {selectedOrder.emailDeliveries.length === 0 ? (
                        <p className="mt-1 font-body text-xs text-[#A7A095]">
                          No email delivery attempts recorded yet.
                        </p>
                      ) : (
                        <div className="mt-2 space-y-1.5 text-xs">
                          {selectedOrder.emailDeliveries.map((d, i) => (
                            <div key={d.id ?? i}>
                              <span
                                className={`inline-flex items-center border px-1.5 py-0.5 text-[0.7rem] font-medium ${statusBadgeClass(d.status)}`}
                              >
                                {formatStatusLabel(d.status)}
                              </span>{' '}
                              <span className="font-body text-[#A7A095] tabular-nums">
                                {d.attempts} {d.attempts === 1 ? 'attempt' : 'attempts'}
                                {d.providerId ? ` · ${d.providerId}` : ''}
                              </span>
                              {d.error && (
                                <div className="mt-1 text-[#F2B5B0] break-words">Error: {d.error}</div>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      disabled={resendingEmail || selectedOrder.tickets.length === 0}
                      onClick={() => void handleResendEmail()}
                      className={primaryBtnClass}
                    >
                      {resendingEmail ? 'Sending…' : 'Resend email'}
                    </button>
                  </div>
                </div>

                <div className="bel-frame bel-frame-crimson p-4 space-y-3">
                  <h3 className="font-heading text-sm font-semibold text-[#F2B5B0]">
                    Refund control
                  </h3>

                  {selectedOrder.tickets.length > 0 ? (
                    <div className="space-y-2">
                      <button
                        type="button"
                        disabled
                        className="w-full cursor-not-allowed border border-[#8B2424]/40 bg-[#4A1E1B]/25 py-2.5 font-body text-sm font-medium text-[#F2B5B0]/55"
                      >
                        Refund order
                      </button>
                      <p className="font-body text-xs text-[#F0C994] leading-[1.45]">
                        Tickets already issued — resend the email instead.
                      </p>
                    </div>
                  ) : !selectedOrder.canRefund ? (
                    <div className="space-y-2">
                      <button
                        type="button"
                        disabled
                        className="w-full cursor-not-allowed border border-white/10 bg-white/[0.04] py-2.5 font-body text-sm font-medium text-[#A7A095]"
                      >
                        Refund order
                      </button>
                      <p className="font-body text-xs text-[#A7A095] leading-[1.45]">
                        {selectedOrder.refundBlockedReason ?? 'This order is not eligible for refund.'}
                      </p>
                    </div>
                  ) : !showRefundPrompt ? (
                    <div className="space-y-2.5">
                      <p className="font-body text-xs text-[#A7A095] leading-[1.5]">
                        Eligible for full Razorpay refund ({formatPaise(selectedOrder.amountPaise)}) — no tickets were issued.
                      </p>
                      <button
                        type="button"
                        onClick={() => setShowRefundPrompt(true)}
                        className="bel-btn-crimson w-full py-2.5 font-body text-sm font-medium cursor-pointer"
                      >
                        Refund order
                      </button>
                    </div>
                  ) : (
                    <form onSubmit={requestRefundExecution} className="space-y-3">
                      <Field label="Reason for refund (required, logged to audit log)">
                        <textarea
                          required
                          rows={2}
                          value={refundReason}
                          onChange={(e) => setRefundReason(e.target.value)}
                          placeholder="Payment captured after hold expired and tier sold out"
                          className={inputClass}
                        />
                      </Field>
                      <div className="flex gap-2">
                        <button
                          type="submit"
                          disabled={refunding}
                          className="flex-1 bg-[#8B2424] py-2 font-body text-sm font-medium text-white hover:bg-[#A62C2B] disabled:opacity-50 cursor-pointer"
                        >
                          {refunding ? 'Processing…' : 'Continue to confirm'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setShowRefundPrompt(false)
                            setRefundReason('')
                          }}
                          className={secondaryBtnClass}
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── CONFIRMATION DIALOG ── */}
      {confirmDialog && (
        <div className="bel-admin-shell fixed inset-0 z-[60] flex items-center justify-center bg-black/80 backdrop-blur-xs p-4">
          <div className="bel-frame bel-frame-crimson bel-dialog-enter w-full max-w-md p-6 shadow-2xl">
            <h3 className="font-heading text-lg font-semibold leading-[1.25] text-[#F2E9D7]">
              {confirmDialog.title}
            </h3>
            <p className="mt-2 font-body text-sm leading-[1.55] text-[#A7A095] text-pretty">
              {confirmDialog.message}
            </p>
            <div className="mt-6 flex justify-end gap-2.5">
              <button
                type="button"
                disabled={confirmBusy}
                onClick={() => setConfirmDialog(null)}
                className={secondaryBtnClass}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={confirmBusy}
                onClick={() => void runConfirmAction()}
                className="bg-[#8B2424] px-4 py-2 font-body text-sm font-medium text-white hover:bg-[#A62C2B] disabled:opacity-50 cursor-pointer"
              >
                {confirmBusy ? 'Working…' : confirmDialog.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

/**
 * Lightweight GPU fragment shader rendering slow-drifting obsidian arena smoke,
 * warm antique-gold spotlight glow, and deep oxblood corner light behind the console.
 * Respects prefers-reduced-motion and pauses when the tab is hidden.
 */
function ArenaShaderBackdrop() {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return

    const gl = canvas.getContext('webgl', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'low-power',
    })
    if (!gl) return

    const vertSrc = `
      attribute vec2 a_pos;
      void main() {
        gl_Position = vec4(a_pos, 0.0, 1.0);
      }
    `

    const fragSrc = `
      precision mediump float;
      uniform vec2 u_res;
      uniform float u_time;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        for (int i = 0; i < 4; i++) {
          v += a * noise(p);
          p *= 2.02;
          a *= 0.5;
        }
        return v;
      }

      void main() {
        vec2 uv = gl_FragCoord.xy / u_res.xy;
        vec2 p = (gl_FragCoord.xy - 0.5 * u_res.xy) / min(u_res.x, u_res.y);

        float t = u_time * 0.045;
        float n1 = fbm(p * 1.6 + vec2(t, -t * 0.6));
        float n2 = fbm(p * 2.4 - vec2(t * 0.5, t * 0.8) + n1 * 0.65);

        vec3 baseBlack = vec3(0.027, 0.027, 0.024);
        vec3 gold = vec3(0.773, 0.631, 0.353);
        vec3 crimson = vec3(0.545, 0.141, 0.141);

        // Top-left gold rig spotlight + bottom-right oxblood corner glow
        float goldGlow = exp(-length(uv - vec2(0.14, 0.92)) * 2.2) * (0.55 + 0.45 * n2);
        float redGlow = exp(-length(uv - vec2(0.88, 0.08)) * 2.15) * (0.50 + 0.50 * n1);
        float centerHaze = exp(-length(uv - vec2(0.52, 0.52)) * 1.9) * n2;

        vec3 col = baseBlack;
        col += gold * goldGlow * 0.24;
        col += crimson * redGlow * 0.28;
        col += gold * centerHaze * 0.05;

        // Subtle vignette to anchor focus on dashboard content
        float vig = 1.0 - smoothstep(0.45, 1.28, length(p * vec2(0.78, 1.0)));
        col *= mix(0.65, 1.0, vig);

        // Fine static film grain prevents gradient banding
        float grain = (hash(gl_FragCoord.xy + fract(u_time) * 17.0) - 0.5) * 0.02;
        col = clamp(col + grain, 0.0, 1.0);

        gl_FragColor = vec4(col, 1.0);
      }
    `

    const compile = (type: number, source: string) => {
      const sh = gl.createShader(type)
      if (!sh) return null
      gl.shaderSource(sh, source)
      gl.compileShader(sh)
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        gl.deleteShader(sh)
        return null
      }
      return sh
    }

    const vs = compile(gl.VERTEX_SHADER, vertSrc)
    const fs = compile(gl.FRAGMENT_SHADER, fragSrc)
    if (!vs || !fs) return

    const program = gl.createProgram()
    if (!program) return
    gl.attachShader(program, vs)
    gl.attachShader(program, fs)
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return

    const buf = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, buf)
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
      gl.STATIC_DRAW,
    )

    const posLoc = gl.getAttribLocation(program, 'a_pos')
    const resLoc = gl.getUniformLocation(program, 'u_res')
    const timeLoc = gl.getUniformLocation(program, 'u_time')

    gl.useProgram(program)
    gl.enableVertexAttribArray(posLoc)
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0)

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches

    const resize = () => {
      const scale = Math.min(window.devicePixelRatio || 1, 1.0) * 0.75
      const w = Math.max(1, Math.floor(window.innerWidth * scale))
      const h = Math.max(1, Math.floor(window.innerHeight * scale))
      canvas.width = w
      canvas.height = h
      gl.viewport(0, 0, w, h)
      gl.uniform2f(resLoc, w, h)
    }

    let rafId = 0
    let running = true
    const start = performance.now()

    const drawFrame = (elapsedSec: number) => {
      gl.uniform1f(timeLoc, elapsedSec)
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)
    }

    const tick = (now: number) => {
      if (!running || document.hidden) {
        rafId = 0
        return
      }
      drawFrame((now - start) / 1000)
      rafId = requestAnimationFrame(tick)
    }

    const onVisibility = () => {
      if (reduceMotion) return
      if (!document.hidden && running && rafId === 0) {
        rafId = requestAnimationFrame(tick)
      }
    }

    resize()
    drawFrame(0)
    if (!reduceMotion) {
      rafId = requestAnimationFrame(tick)
    }

    window.addEventListener('resize', resize, { passive: true })
    document.addEventListener('visibilitychange', onVisibility)

    return () => {
      running = false
      if (rafId) cancelAnimationFrame(rafId)
      window.removeEventListener('resize', resize)
      document.removeEventListener('visibilitychange', onVisibility)
      gl.deleteBuffer(buf)
      gl.deleteShader(vs)
      gl.deleteShader(fs)
      gl.deleteProgram(program)
    }
  }, [])

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0"
      style={{
        background:
          'radial-gradient(ellipse 65% 50% at 14% 8%, rgba(197,161,90,0.16), transparent 65%), radial-gradient(ellipse 60% 50% at 88% 92%, rgba(139,36,36,0.22), transparent 65%), #070706',
      }}
    >
      <canvas ref={canvasRef} className="block h-full w-full" />
    </div>
  )
}

const inputClass =
  'w-full border border-[#C5A15A]/28 bg-[#090807]/90 px-3 py-2 font-body text-base sm:text-sm text-[#F2E9D7] placeholder:text-[#A7A095]/50 focus:border-[#E5C784] focus:outline-none transition-colors'

const primaryBtnClass =
  'bel-btn-gold inline-flex items-center justify-center px-4 py-2 font-heading text-sm font-semibold tracking-[0.04em] whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer'

const secondaryBtnClass =
  'bel-btn-ghost inline-flex items-center justify-center px-3.5 py-2 font-body text-sm font-medium text-[#F2E9D7] whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer'

function Field({
  label,
  htmlFor,
  children,
}: {
  label: string
  htmlFor?: string
  children: React.ReactNode
}) {
  return (
    <div>
      <label
        htmlFor={htmlFor}
        className="mb-1.5 block font-body text-xs font-medium text-[#C5A15A]/90"
      >
        {label}
      </label>
      {children}
    </div>
  )
}

function KpiCard({
  label,
  value,
  sub,
  accent,
}: {
  label: string
  value: string
  sub?: string
  accent?: 'gold' | 'crimson'
}) {
  return (
    <div
      className={`bel-frame bel-frame-hover p-4 sm:p-5 ${
        accent === 'crimson' ? 'bel-frame-crimson' : ''
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="font-body text-xs font-medium text-[#A7A095]">{label}</div>
        <span
          aria-hidden="true"
          className={`h-1.5 w-1.5 shrink-0 ${
            accent === 'gold'
              ? 'bg-[#C5A15A]'
              : accent === 'crimson'
                ? 'bg-[#C93B3B] bel-live-dot'
                : 'bg-[#8C6B37]/60'
          }`}
        />
      </div>
      <div
        className={`mt-2.5 bel-num font-heading text-2xl sm:text-[1.7rem] font-semibold leading-[1.1] tracking-[-0.025em] ${
          accent === 'gold'
            ? 'text-[#E5C784]'
            : accent === 'crimson'
              ? 'text-[#F2B5B0]'
              : 'text-[#F2E9D7]'
        }`}
      >
        {value}
      </div>
      {sub && (
        <div className="mt-1.5 font-body text-xs text-[#A7A095] tabular-nums">
          {sub}
        </div>
      )}
    </div>
  )
}
