import { useCallback, useEffect, useState, type FormEvent } from 'react'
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
      return 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
    case 'refund_pending':
    case 'held':
    case 'pending':
    case 'used':
      return 'border-amber-500/40 bg-amber-500/15 text-amber-300'
    case 'failed':
    case 'void':
    case 'sold_out':
      return 'border-red-500/40 bg-red-500/15 text-red-300'
    default:
      return 'border-white/20 bg-white/5 text-[#A7A095]'
  }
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

  const loadPasses = useCallback(
    async (eventIdFilter = passFilterEventId) => {
      setLoadingTab(true)
      try {
        const [tiers, evts] = await Promise.all([
          api.getAdminTicketTypes(eventIdFilter || undefined),
          events.length === 0 ? api.getAdminEvents() : Promise.resolve(events),
        ])
        setPasses(tiers)
        if (events.length === 0) setEvents(evts)
      } catch (err) {
        if (!handleUnauthorized(err)) {
          setNotice({ kind: 'error', text: extractErrorMessage(err, 'Failed to load pass tiers.') })
        }
      } finally {
        setLoadingTab(false)
      }
    },
    [events, handleUnauthorized, passFilterEventId],
  )

  const loadOrders = useCallback(
    async (filters = orderFilters) => {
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
    [handleUnauthorized, orderFilters],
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
      title: 'Delete Event',
      message: `Are you sure you want to permanently delete "${ev.title}" (${ev.slug}) and any unused pass tiers on it? This cannot be undone.`,
      confirmLabel: 'Delete Event',
      onConfirm: async () => {
        await api.deleteAdminEvent(ev.id)
        setNotice({ kind: 'success', text: `Event "${ev.title}" deleted.` })
        await loadEvents()
      },
    })
  }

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
    <div className="min-h-screen bg-[#0B0B0A] text-[#F2E9D7] selection:bg-[#C5A15A] selection:text-[#0B0B0A] flex flex-col">
      {/* Header */}
      <header className="sticky top-0 z-30 border-b border-[#C5A15A]/20 bg-[#0B0B0A]/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-4 sm:px-6">
          <div className="flex items-center gap-3">
            <img src={belLogo} alt="BEL" className="h-8 w-8 object-contain" />
            <div>
              <span className="font-heading text-xs font-bold uppercase tracking-[0.25em] text-[#C5A15A] block">
                BEL ADMIN DASHBOARD
              </span>
              <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-[#A7A095]">
                {user ? `${user.username} · ${user.role}` : 'SIGN IN REQUIRED'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {user?.role === 'admin' && (
              <a
                href="#/scan"
                className="hidden sm:inline-block border border-[#C5A15A]/30 px-3 py-1.5 font-heading text-xs font-bold uppercase tracking-[0.16em] text-[#C5A15A] hover:border-[#C5A15A] transition-colors"
              >
                GATE SCANNER
              </a>
            )}
            {user && (
              <button
                type="button"
                onClick={() => void handleLogout()}
                className="border border-[#4A1E1B] bg-[#4A1E1B]/30 px-3 py-1.5 font-heading text-xs font-bold uppercase tracking-[0.16em] text-[#F2E9D7] hover:bg-[#4A1E1B] transition-colors cursor-pointer"
              >
                SIGN OUT
              </button>
            )}
            <button
              type="button"
              onClick={handleBackHome}
              className="border border-[#C5A15A]/40 px-3 py-1.5 font-heading text-xs font-bold uppercase tracking-[0.18em] text-[#F2E9D7] hover:border-[#C5A15A] hover:text-[#C5A15A] transition-colors cursor-pointer"
            >
              ← HOME
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
        {authChecking ? (
          <div className="mx-auto mt-16 max-w-md border border-[#C5A15A]/30 bg-[#191816] p-8 text-center">
            <p className="font-mono text-xs uppercase tracking-[0.2em] text-[#A7A095]">
              Checking session…
            </p>
          </div>
        ) : !user ? (
          /* Login / Forgot Password Form */
          <div className="mx-auto mt-10 max-w-md border-2 border-[#C5A15A]/50 bg-[#191816] p-7 shadow-[0_24px_60px_rgba(0,0,0,0.85)]">
            <div className="font-heading text-xs font-bold uppercase tracking-[0.25em] text-[#C5A15A]">
              MANAGEMENT CONSOLE
            </div>
            {showForgotForm ? (
              <>
                <h1 className="mt-2 font-display text-4xl uppercase tracking-wider text-[#F2E9D7]">
                  RESET PASSWORD
                </h1>
                <p className="mt-2 font-body text-sm text-[#A7A095]">
                  Enter your staff username or recovery email. If an active account matches, we&apos;ll email a single-use reset link valid for 30 minutes.
                </p>

                {forgotError && (
                  <div className="mt-4 border border-red-500/50 bg-red-950/40 px-3.5 py-2.5 text-xs font-body text-red-200">
                    {forgotError}
                  </div>
                )}

                {forgotNotice && (
                  <div className="mt-4 border border-emerald-500/40 bg-emerald-950/35 px-3.5 py-2.5 text-xs font-body text-emerald-200">
                    {forgotNotice}
                  </div>
                )}

                <form onSubmit={(e) => void handleForgotPassword(e)} className="mt-6 space-y-4">
                  <div>
                    <label
                      htmlFor="admin-forgot-identifier"
                      className="block font-heading text-xs font-bold uppercase tracking-[0.18em] text-[#C5A15A]"
                    >
                      USERNAME OR EMAIL
                    </label>
                    <input
                      id="admin-forgot-identifier"
                      type="text"
                      autoComplete="username"
                      maxLength={160}
                      value={forgotIdentifier}
                      onChange={(e) => setForgotIdentifier(e.target.value)}
                      placeholder="username or you@belofficial.in"
                      className="mt-1.5 w-full border border-[#C5A15A]/35 bg-[#0B0B0A] px-3.5 py-2.5 font-mono text-sm text-[#F2E9D7] focus:border-[#C5A15A] focus:outline-none"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={forgotSubmitting}
                    className="w-full bg-[#C5A15A] py-3 font-heading text-sm font-bold uppercase tracking-[0.2em] text-[#0B0B0A] hover:bg-[#F2E9D7] disabled:opacity-50 transition-colors cursor-pointer"
                  >
                    {forgotSubmitting ? 'SENDING RESET LINK…' : 'SEND RESET LINK'}
                  </button>
                </form>

                <div className="mt-4 text-center">
                  <button
                    type="button"
                    onClick={() => {
                      setShowForgotForm(false)
                      setForgotError(null)
                      setForgotNotice(null)
                    }}
                    className="font-heading text-xs font-semibold uppercase tracking-[0.18em] text-[#A7A095] hover:text-[#C5A15A] transition-colors cursor-pointer"
                  >
                    ← Back to Sign In
                  </button>
                </div>
              </>
            ) : (
              <>
                <h1 className="mt-2 font-display text-4xl uppercase tracking-wider text-[#F2E9D7]">
                  ADMIN SIGN IN
                </h1>
                <p className="mt-2 font-body text-sm text-[#A7A095]">
                  Sign in with your BEL administrator username and password.
                </p>

                {authError && (
                  <div className="mt-4 border border-red-500/50 bg-red-950/40 px-3.5 py-2.5 text-xs font-body text-red-200">
                    {authError}
                  </div>
                )}

                <form onSubmit={(e) => void handleLogin(e)} className="mt-6 space-y-4">
                  <div>
                    <label
                      htmlFor="admin-username"
                      className="block font-heading text-xs font-bold uppercase tracking-[0.18em] text-[#C5A15A]"
                    >
                      USERNAME
                    </label>
                    <input
                      id="admin-username"
                      type="text"
                      autoComplete="username"
                      value={usernameDraft}
                      onChange={(e) => setUsernameDraft(e.target.value)}
                      className="mt-1.5 w-full border border-[#C5A15A]/35 bg-[#0B0B0A] px-3.5 py-2.5 font-mono text-sm text-[#F2E9D7] focus:border-[#C5A15A] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="admin-password"
                      className="block font-heading text-xs font-bold uppercase tracking-[0.18em] text-[#C5A15A]"
                    >
                      PASSWORD
                    </label>
                    <input
                      id="admin-password"
                      type="password"
                      autoComplete="current-password"
                      value={passwordDraft}
                      onChange={(e) => setPasswordDraft(e.target.value)}
                      className="mt-1.5 w-full border border-[#C5A15A]/35 bg-[#0B0B0A] px-3.5 py-2.5 font-mono text-sm text-[#F2E9D7] focus:border-[#C5A15A] focus:outline-none"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={loggingIn}
                    className="w-full bg-[#C5A15A] py-3 font-heading text-sm font-bold uppercase tracking-[0.2em] text-[#0B0B0A] hover:bg-[#F2E9D7] disabled:opacity-50 transition-colors cursor-pointer"
                  >
                    {loggingIn ? 'SIGNING IN…' : 'SIGN IN'}
                  </button>
                </form>

                <div className="mt-4 text-center">
                  <button
                    type="button"
                    onClick={() => {
                      setShowForgotForm(true)
                      setAuthError(null)
                      setForgotError(null)
                      setForgotNotice(null)
                      setForgotIdentifier(usernameDraft.trim())
                    }}
                    className="font-heading text-xs font-semibold uppercase tracking-[0.18em] text-[#A7A095] hover:text-[#C5A15A] transition-colors cursor-pointer"
                  >
                    Forgot password?
                  </button>
                </div>
              </>
            )}
          </div>
        ) : user.role !== 'admin' ? (
          /* Non-admin block */
          <div className="mx-auto mt-12 max-w-lg border-2 border-red-500/50 bg-[#191816] p-8 text-center">
            <div className="font-mono text-xs font-bold uppercase tracking-[0.22em] text-red-400">
              ACCESS RESTRICTED
            </div>
            <h1 className="mt-2 font-display text-4xl uppercase tracking-wider text-[#F2E9D7]">
              Admin access required
            </h1>
            <p className="mt-3 font-body text-sm text-[#A7A095]">
              You are signed in as <strong className="text-[#F2E9D7]">{user.username}</strong> ({user.role}
              ). Only administrator accounts can view sales, edit passes, or manage orders.
            </p>
            <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
              <a
                href="#/scan"
                className="bg-[#C5A15A] px-5 py-2.5 font-heading text-xs font-bold uppercase tracking-[0.18em] text-[#0B0B0A] hover:bg-[#F2E9D7] transition-colors"
              >
                OPEN GATE SCANNER
              </a>
              <button
                type="button"
                onClick={() => void handleLogout()}
                className="border border-white/25 px-5 py-2.5 font-heading text-xs font-bold uppercase tracking-[0.18em] text-[#F2E9D7] hover:border-[#C5A15A] cursor-pointer"
              >
                SIGN OUT
              </button>
            </div>
          </div>
        ) : (
          /* Admin Workspace */
          <div className="space-y-6">
            {/* Navigation Tabs */}
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#C5A15A]/25 pb-3">
              <div className="flex flex-wrap gap-2">
                {(
                  [
                    { id: 'overview', label: 'Overview' },
                    { id: 'events', label: 'Events' },
                    { id: 'passes', label: 'Passes' },
                    { id: 'orders', label: 'Orders' },
                    { id: 'audit', label: 'Audit' },
                    { id: 'staff', label: 'Staff' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setNotice(null)
                      setTab(item.id)
                    }}
                    className={`px-4 py-2 font-heading text-xs font-bold uppercase tracking-[0.18em] transition-colors cursor-pointer ${
                      tab === item.id
                        ? 'bg-[#C5A15A] text-[#0B0B0A]'
                        : 'border border-[#C5A15A]/25 bg-[#191816] text-[#A7A095] hover:border-[#C5A15A]/60 hover:text-[#F2E9D7]'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              {loadingTab && (
                <span className="font-mono text-xs uppercase tracking-wider text-[#C5A15A]">
                  Refreshing…
                </span>
              )}
            </div>

            {/* Inline Success / Error Banner */}
            {notice && (
              <div
                className={`flex items-center justify-between gap-4 border px-4 py-3 text-sm font-body ${
                  notice.kind === 'success'
                    ? 'border-emerald-500/50 bg-emerald-950/40 text-emerald-200'
                    : 'border-red-500/50 bg-red-950/40 text-red-200'
                }`}
              >
                <span>{notice.text}</span>
                <button
                  type="button"
                  onClick={() => setNotice(null)}
                  className="font-mono text-xs uppercase opacity-70 hover:opacity-100 cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            )}

            {/* ── OVERVIEW TAB ── */}
            {tab === 'overview' && overview && (
              <div className="space-y-6">
                {/* Pending Refunds FIRST (high visibility) */}
                {overview.refundPendingOrders.length > 0 && (
                  <section className="border-2 border-amber-500 bg-amber-950/30 p-5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-mono text-xs font-bold uppercase tracking-[0.2em] text-amber-300">
                          ACTION REQUIRED · {overview.refundPendingOrders.length} ORDER(S)
                        </span>
                        <h2 className="mt-1 font-heading text-lg font-bold uppercase tracking-wider text-[#F2E9D7]">
                          Pending Refunds (Sold-Out / Interrupted Payments)
                        </h2>
                      </div>
                    </div>

                    <div className="mt-4 overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-amber-500/30 font-heading uppercase tracking-wider text-amber-200">
                            <th className="py-2 pr-4">Order</th>
                            <th className="py-2 pr-4">Buyer</th>
                            <th className="py-2 pr-4">Contact</th>
                            <th className="py-2 pr-4">Amount</th>
                            <th className="py-2 pr-4">Created</th>
                            <th className="py-2 text-right">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-amber-500/20">
                          {overview.refundPendingOrders.map((ord) => (
                            <tr key={ord.id}>
                              <td className="py-2.5 pr-4 font-mono text-[#F2E9D7]">
                                {ord.id.slice(0, 8)}
                              </td>
                              <td className="py-2.5 pr-4 font-body text-[#F2E9D7]">{ord.buyerName}</td>
                              <td className="py-2.5 pr-4 font-mono text-[#A7A095]">
                                {ord.buyerPhone} · {ord.buyerEmail}
                              </td>
                              <td className="py-2.5 pr-4 font-mono font-bold text-amber-300">
                                {formatPaise(ord.amountPaise)}
                              </td>
                              <td className="py-2.5 pr-4 font-mono text-[#A7A095]">
                                {formatDateTime(ord.createdAt)}
                              </td>
                              <td className="py-2.5 text-right">
                                <button
                                  type="button"
                                  onClick={() => void openOrderDetail(ord.id)}
                                  className="bg-amber-400 px-3 py-1 font-heading text-[11px] font-bold uppercase tracking-wider text-[#0B0B0A] hover:bg-amber-300 cursor-pointer"
                                >
                                  Review &amp; Refund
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
                <section className="grid grid-cols-2 gap-4 md:grid-cols-5">
                  <KpiCard
                    label="Paid Revenue"
                    value={formatPaise(overview.totals.grossRevenuePaise)}
                    accent="gold"
                  />
                  <KpiCard label="Paid Orders" value={String(overview.totals.paidOrders)} />
                  <KpiCard
                    label="Passes Issued"
                    value={String(overview.totals.ticketsIssued)}
                  />
                  <KpiCard
                    label="Gate Scanned"
                    value={String(overview.totals.ticketsScanned)}
                  />
                  <KpiCard
                    label="Refund Pending"
                    value={String(overview.totals.refundPendingOrders)}
                    accent={overview.totals.refundPendingOrders > 0 ? 'amber' : undefined}
                  />
                </section>

                {/* Sales & Remaining by Event / Pass */}
                <section className="border border-[#C5A15A]/30 bg-[#191816] p-5">
                  <div className="flex items-center justify-between gap-3">
                    <h2 className="font-heading text-sm font-bold uppercase tracking-[0.2em] text-[#C5A15A]">
                      Sales &amp; Remaining Inventory by Event
                    </h2>
                    <button
                      type="button"
                      onClick={() => void loadOverview()}
                      className="font-heading text-xs uppercase tracking-wider text-[#A7A095] hover:text-[#F2E9D7] cursor-pointer"
                    >
                      Refresh
                    </button>
                  </div>

                  {overview.salesByEvent.length === 0 ? (
                    <p className="mt-4 font-body text-sm text-[#A7A095]">No events found yet.</p>
                  ) : (
                    <div className="mt-4 space-y-5">
                      {overview.salesByEvent.map((ev) => (
                        <div key={ev.eventId} className="border border-[#C5A15A]/20 bg-[#0B0B0A] p-4">
                          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
                            <div>
                              <div className="flex items-center gap-2">
                                <span className="font-heading text-base font-bold uppercase text-[#F2E9D7]">
                                  {ev.title}
                                </span>
                                <span
                                  className={`border px-2 py-0.5 font-mono text-[10px] uppercase ${statusBadgeClass(ev.status)}`}
                                >
                                  {ev.status}
                                </span>
                              </div>
                              <div className="font-mono text-[11px] text-[#A7A095]">
                                Season {ev.season} · {ev.city} · {formatDateTime(ev.startsAt)} IST
                              </div>
                            </div>
                            <div className="text-right font-mono text-xs">
                              <div className="font-bold text-[#C5A15A]">
                                {formatPaise(ev.revenuePaise)}
                              </div>
                              <div className="text-[#A7A095]">
                                {ev.sold} sold · {ev.held} held · {ev.remaining} left
                              </div>
                            </div>
                          </div>

                          <div className="mt-3 overflow-x-auto">
                            <table className="w-full text-left text-xs">
                              <thead>
                                <tr className="font-heading uppercase tracking-wider text-[#A7A095]">
                                  <th className="py-1.5 pr-4">Pass Tier</th>
                                  <th className="py-1.5 pr-4">Price</th>
                                  <th className="py-1.5 pr-4">Capacity</th>
                                  <th className="py-1.5 pr-4">Sold</th>
                                  <th className="py-1.5 pr-4">Held</th>
                                  <th className="py-1.5 pr-4">Remaining</th>
                                  <th className="py-1.5 text-right">Revenue</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-white/5">
                                {ev.tiers.map((tier) => (
                                  <tr key={tier.id}>
                                    <td className="py-2 pr-4 font-body text-[#F2E9D7]">
                                      {tier.name}
                                      {!tier.active && (
                                        <span className="ml-2 font-mono text-[10px] uppercase text-[#A7A095]">
                                          (inactive)
                                        </span>
                                      )}
                                    </td>
                                    <td className="py-2 pr-4 font-mono text-[#F2E9D7]">
                                      {formatPaise(tier.pricePaise)}
                                    </td>
                                    <td className="py-2 pr-4 font-mono text-[#A7A095]">
                                      {tier.capacity}
                                    </td>
                                    <td className="py-2 pr-4 font-mono text-emerald-300">
                                      {tier.sold}
                                    </td>
                                    <td className="py-2 pr-4 font-mono text-amber-300">
                                      {tier.held}
                                    </td>
                                    <td className="py-2 pr-4 font-mono font-bold text-[#F2E9D7]">
                                      {tier.remaining}
                                    </td>
                                    <td className="py-2 text-right font-mono text-[#C5A15A]">
                                      {formatPaise(tier.revenuePaise)}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </div>
            )}

            {/* ── EVENTS TAB ── */}
            {tab === 'events' && (
              <div className="space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="font-heading text-lg font-bold uppercase tracking-wider text-[#F2E9D7]">
                      Events (All Statuses)
                    </h2>
                    <p className="font-body text-xs text-[#A7A095]">
                      Create or update BEL events across draft, on sale, sold out, and closed statuses.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={openAddEventForm}
                    className="bg-[#C5A15A] px-4 py-2 font-heading text-xs font-bold uppercase tracking-[0.18em] text-[#0B0B0A] hover:bg-[#F2E9D7] transition-colors cursor-pointer"
                  >
                    + Add Event
                  </button>
                </div>

                {showEventForm && (
                  <form
                    onSubmit={(e) => void handleSaveEvent(e)}
                    className="border-2 border-[#C5A15A]/50 bg-[#191816] p-5 space-y-4"
                  >
                    <div className="flex items-center justify-between">
                      <h3 className="font-heading text-sm font-bold uppercase tracking-[0.2em] text-[#C5A15A]">
                        {editingEventId ? 'Edit Event' : 'New Event'}
                      </h3>
                      <button
                        type="button"
                        onClick={() => setShowEventForm(false)}
                        className="font-mono text-xs uppercase text-[#A7A095] hover:text-[#F2E9D7] cursor-pointer"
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
                      <Field label="URL Slug * (lowercase & hyphens)">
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
                          <option value="draft">draft (hidden from buyers)</option>
                          <option value="on_sale">on_sale (live for booking)</option>
                          <option value="sold_out">sold_out</option>
                          <option value="closed">closed</option>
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
                      <Field label="Start Date & Time *">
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
                      <Field label="Hero Image Path (optional)">
                        <input
                          value={eventForm.heroImage}
                          onChange={(e) => setEventForm({ ...eventForm, heroImage: e.target.value })}
                          placeholder="/images/event.webp"
                          className={inputClass}
                        />
                      </Field>
                    </div>

                    <div className="flex justify-end gap-3 pt-2">
                      <button
                        type="button"
                        onClick={() => setShowEventForm(false)}
                        className="border border-white/20 px-4 py-2 font-heading text-xs font-bold uppercase tracking-wider text-[#A7A095] hover:text-[#F2E9D7] cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={savingEvent}
                        className="bg-[#C5A15A] px-5 py-2 font-heading text-xs font-bold uppercase tracking-[0.18em] text-[#0B0B0A] hover:bg-[#F2E9D7] disabled:opacity-50 cursor-pointer"
                      >
                        {savingEvent ? 'Saving…' : editingEventId ? 'Save Changes' : 'Create Event'}
                      </button>
                    </div>
                  </form>
                )}

                <div className="overflow-x-auto border border-[#C5A15A]/25 bg-[#191816]">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-[#C5A15A]/20 font-heading uppercase tracking-wider text-[#C5A15A]">
                        <th className="p-3">Event</th>
                        <th className="p-3">Season</th>
                        <th className="p-3">Venue &amp; Date</th>
                        <th className="p-3">Status</th>
                        <th className="p-3">Pass Tiers</th>
                        <th className="p-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/10">
                      {events.map((ev) => (
                        <tr key={ev.id} className="hover:bg-white/[0.02]">
                          <td className="p-3">
                            <div className="font-heading font-bold text-[#F2E9D7]">{ev.title}</div>
                            <div className="font-mono text-[11px] text-[#A7A095]">{ev.slug}</div>
                          </td>
                          <td className="p-3 font-mono text-[#F2E9D7]">S{ev.season}</td>
                          <td className="p-3">
                            <div className="text-[#F2E9D7]">
                              {ev.venue}, {ev.city}
                            </div>
                            <div className="font-mono text-[11px] text-[#A7A095]">
                              {formatDateTime(ev.startsAt)} IST
                            </div>
                          </td>
                          <td className="p-3">
                            <span
                              className={`border px-2 py-0.5 font-mono text-[10px] uppercase ${statusBadgeClass(ev.status)}`}
                            >
                              {ev.status}
                            </span>
                          </td>
                          <td className="p-3 font-mono text-[#A7A095]">{ev.ticketTypes.length}</td>
                          <td className="p-3 text-right">
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => openEditEventForm(ev)}
                                className="border border-[#C5A15A]/40 px-2.5 py-1 font-heading text-[11px] uppercase tracking-wider text-[#C5A15A] hover:bg-[#C5A15A] hover:text-[#0B0B0A] cursor-pointer"
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                disabled={ev.hasDependencies}
                                title={
                                  ev.hasDependencies
                                    ? 'Cannot delete: orders or tickets already exist for this event.'
                                    : 'Delete event'
                                }
                                onClick={() => requestDeleteEvent(ev)}
                                className="border border-red-500/40 px-2.5 py-1 font-heading text-[11px] uppercase tracking-wider text-red-300 hover:bg-red-500/20 disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
                              >
                                Delete
                              </button>
                            </div>
                            {ev.hasDependencies && (
                              <div className="mt-1 font-body text-[10px] text-[#A7A095]">
                                Has orders/tickets
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* ── PASSES (TICKET TYPES) TAB ── */}
            {tab === 'passes' && (
              <div className="space-y-6">
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div className="flex flex-wrap items-end gap-4">
                    <div>
                      <h2 className="font-heading text-lg font-bold uppercase tracking-wider text-[#F2E9D7]">
                        Pass Tiers (Ticket Types)
                      </h2>
                      <p className="font-body text-xs text-[#A7A095]">
                        Individual ticket codes are generated automatically after payment. Manage pass tiers,
                        pricing, capacity, and sale windows here.
                      </p>
                    </div>
                    <div>
                      <label className="block font-heading text-[10px] uppercase tracking-wider text-[#A7A095]">
                        Filter by Event
                      </label>
                      <select
                        value={passFilterEventId}
                        onChange={(e) => {
                          const next = e.target.value
                          setPassFilterEventId(next)
                          void loadPasses(next)
                        }}
                        className="mt-1 border border-[#C5A15A]/35 bg-[#0B0B0A] px-3 py-1.5 text-xs text-[#F2E9D7]"
                      >
                        <option value="">All Events</option>
                        {events.map((ev) => (
                          <option key={ev.id} value={ev.id}>
                            S{ev.season} · {ev.title}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={openAddPassForm}
                    className="bg-[#C5A15A] px-4 py-2 font-heading text-xs font-bold uppercase tracking-[0.18em] text-[#0B0B0A] hover:bg-[#F2E9D7] transition-colors cursor-pointer"
                  >
                    + Add Pass Tier
                  </button>
                </div>

                {showPassForm && (
                  <form
                    onSubmit={(e) => void handleSavePass(e)}
                    className="border-2 border-[#C5A15A]/50 bg-[#191816] p-5 space-y-4"
                  >
                    <div className="flex items-center justify-between">
                      <h3 className="font-heading text-sm font-bold uppercase tracking-[0.2em] text-[#C5A15A]">
                        {editingPassId ? 'Edit Pass Tier' : 'New Pass Tier'}
                      </h3>
                      <button
                        type="button"
                        onClick={() => setShowPassForm(false)}
                        className="font-mono text-xs uppercase text-[#A7A095] hover:text-[#F2E9D7] cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>

                    {editingPassId && (
                      <p className="font-body text-xs text-[#A7A095]">
                        Price edits apply to future checkouts only. Previously paid orders always retain
                        their historical purchase price.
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
                                S{ev.season} · {ev.title} ({ev.status})
                              </option>
                            ))}
                          </select>
                        </Field>
                      )}
                      <Field label="Pass Tier Name *">
                        <input
                          required
                          value={passForm.name}
                          onChange={(e) => setPassForm({ ...passForm, name: e.target.value })}
                          placeholder="General Arena Pass"
                          className={inputClass}
                        />
                      </Field>
                      <Field label="Selling Price (₹ INR) *">
                        <input
                          required
                          inputMode="decimal"
                          value={passForm.priceRupees}
                          onChange={(e) => setPassForm({ ...passForm, priceRupees: e.target.value })}
                          placeholder="499"
                          className={inputClass}
                        />
                      </Field>
                      <Field label="Original / MRP Price (₹, optional)">
                        <input
                          inputMode="decimal"
                          value={passForm.originalPriceRupees}
                          onChange={(e) =>
                            setPassForm({ ...passForm, originalPriceRupees: e.target.value })
                          }
                          placeholder="799"
                          className={inputClass}
                        />
                      </Field>
                      <Field label="Total Capacity *">
                        <input
                          required
                          type="number"
                          min={1}
                          value={passForm.capacity}
                          onChange={(e) => setPassForm({ ...passForm, capacity: e.target.value })}
                          placeholder="500"
                          className={inputClass}
                        />
                      </Field>
                      <Field label="Sale Starts (optional)">
                        <input
                          type="datetime-local"
                          value={passForm.saleStart}
                          onChange={(e) => setPassForm({ ...passForm, saleStart: e.target.value })}
                          className={inputClass}
                        />
                      </Field>
                      <Field label="Sale Ends (optional)">
                        <input
                          type="datetime-local"
                          value={passForm.saleEnd}
                          onChange={(e) => setPassForm({ ...passForm, saleEnd: e.target.value })}
                          className={inputClass}
                        />
                      </Field>
                      <div className="flex items-center gap-2 pt-5">
                        <input
                          id="pass-active-toggle"
                          type="checkbox"
                          checked={passForm.active}
                          onChange={(e) => setPassForm({ ...passForm, active: e.target.checked })}
                          className="h-4 w-4 accent-[#C5A15A]"
                        />
                        <label
                          htmlFor="pass-active-toggle"
                          className="font-heading text-xs uppercase tracking-wider text-[#F2E9D7]"
                        >
                          Active (visible &amp; bookable)
                        </label>
                      </div>
                    </div>

                    <div className="flex justify-end gap-3 pt-2">
                      <button
                        type="button"
                        onClick={() => setShowPassForm(false)}
                        className="border border-white/20 px-4 py-2 font-heading text-xs font-bold uppercase tracking-wider text-[#A7A095] hover:text-[#F2E9D7] cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={savingPass}
                        className="bg-[#C5A15A] px-5 py-2 font-heading text-xs font-bold uppercase tracking-[0.18em] text-[#0B0B0A] hover:bg-[#F2E9D7] disabled:opacity-50 cursor-pointer"
                      >
                        {savingPass ? 'Saving…' : editingPassId ? 'Save Tier' : 'Create Tier'}
                      </button>
                    </div>
                  </form>
                )}

                <div className="overflow-x-auto border border-[#C5A15A]/25 bg-[#191816]">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-[#C5A15A]/20 font-heading uppercase tracking-wider text-[#C5A15A]">
                        <th className="p-3">Event &amp; Tier</th>
                        <th className="p-3">Price</th>
                        <th className="p-3">Inventory</th>
                        <th className="p-3">Sale Window</th>
                        <th className="p-3">Active</th>
                        <th className="p-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/10">
                      {passes.map((tier) => (
                        <tr key={tier.id} className="hover:bg-white/[0.02]">
                          <td className="p-3">
                            <div className="font-heading font-bold text-[#F2E9D7]">{tier.name}</div>
                            <div className="font-body text-[11px] text-[#A7A095]">
                              {tier.eventTitle ?? tier.eventId}
                            </div>
                          </td>
                          <td className="p-3 font-mono">
                            <div className="font-bold text-[#C5A15A]">
                              {formatPaise(tier.pricePaise)}
                            </div>
                            {tier.originalPricePaise != null && (
                              <div className="text-[11px] text-[#A7A095] line-through">
                                {formatPaise(tier.originalPricePaise)}
                              </div>
                            )}
                          </td>
                          <td className="p-3 font-mono">
                            <div className="text-[#F2E9D7]">{tier.remaining} left</div>
                            <div className="text-[11px] text-[#A7A095]">
                              {tier.sold} sold · {tier.held} held / {tier.capacity}
                            </div>
                          </td>
                          <td className="p-3 font-mono text-[11px] text-[#A7A095]">
                            <div>Start: {formatDateTime(tier.saleStart)}</div>
                            <div>End: {formatDateTime(tier.saleEnd)}</div>
                          </td>
                          <td className="p-3">
                            <span
                              className={`border px-2 py-0.5 font-mono text-[10px] uppercase ${
                                tier.active
                                  ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                                  : 'border-white/20 bg-white/5 text-[#A7A095]'
                              }`}
                            >
                              {tier.active ? 'Active' : 'Off'}
                            </span>
                          </td>
                          <td className="p-3 text-right">
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => openEditPassForm(tier)}
                                className="border border-[#C5A15A]/40 px-2.5 py-1 font-heading text-[11px] uppercase tracking-wider text-[#C5A15A] hover:bg-[#C5A15A] hover:text-[#0B0B0A] cursor-pointer"
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                disabled={Boolean(tier.hasDependencies)}
                                title={
                                  tier.hasDependencies
                                    ? 'Cannot delete: orders or tickets already reference this tier.'
                                    : 'Delete pass tier'
                                }
                                onClick={() => requestDeletePass(tier)}
                                className="border border-red-500/40 px-2.5 py-1 font-heading text-[11px] uppercase tracking-wider text-red-300 hover:bg-red-500/20 disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
                              >
                                Delete
                              </button>
                            </div>
                            {tier.hasDependencies && (
                              <div className="mt-1 font-body text-[10px] text-[#A7A095]">
                                Has orders/tickets
                              </div>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* ── ORDERS TAB ── */}
            {tab === 'orders' && (
              <div className="space-y-5">
                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    void loadOrders(orderFilters)
                  }}
                  className="grid grid-cols-1 gap-3 border border-[#C5A15A]/25 bg-[#191816] p-4 sm:grid-cols-2 lg:grid-cols-6"
                >
                  <input
                    value={orderFilters.phone}
                    onChange={(e) => setOrderFilters({ ...orderFilters, phone: e.target.value })}
                    placeholder="Phone number"
                    className={inputClass}
                  />
                  <input
                    value={orderFilters.email}
                    onChange={(e) => setOrderFilters({ ...orderFilters, email: e.target.value })}
                    placeholder="Buyer email"
                    className={inputClass}
                  />
                  <input
                    value={orderFilters.orderId}
                    onChange={(e) => setOrderFilters({ ...orderFilters, orderId: e.target.value })}
                    placeholder="Order ID"
                    className={inputClass}
                  />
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
                    <option value="">All Statuses</option>
                    <option value="refund_pending">refund_pending</option>
                    <option value="paid">paid</option>
                    <option value="held">held</option>
                    <option value="expired">expired</option>
                    <option value="failed">failed</option>
                    <option value="refunded">refunded</option>
                  </select>
                  <button
                    type="submit"
                    className="bg-[#C5A15A] px-4 py-2 font-heading text-xs font-bold uppercase tracking-[0.18em] text-[#0B0B0A] hover:bg-[#F2E9D7] cursor-pointer"
                  >
                    Search
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const empty = { phone: '', email: '', orderId: '', status: '' as const }
                      setOrderFilters(empty)
                      void loadOrders(empty)
                    }}
                    className="border border-white/20 px-4 py-2 font-heading text-xs font-bold uppercase tracking-wider text-[#A7A095] hover:text-[#F2E9D7] cursor-pointer"
                  >
                    Reset
                  </button>
                </form>

                <div className="overflow-x-auto border border-[#C5A15A]/25 bg-[#191816]">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-[#C5A15A]/20 font-heading uppercase tracking-wider text-[#C5A15A]">
                        <th className="p-3">Order</th>
                        <th className="p-3">Buyer</th>
                        <th className="p-3">Amount</th>
                        <th className="p-3">Status</th>
                        <th className="p-3">Tickets</th>
                        <th className="p-3">Email</th>
                        <th className="p-3 text-right">Details</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/10">
                      {orders.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="p-6 text-center text-[#A7A095]">
                            No orders match the current filter.
                          </td>
                        </tr>
                      ) : (
                        orders.map((ord) => (
                          <tr key={ord.id} className="hover:bg-white/[0.02]">
                            <td className="p-3 font-mono">
                              <div className="text-[#F2E9D7]">{ord.id.slice(0, 8)}</div>
                              <div className="text-[10px] text-[#A7A095]">
                                {formatDateTime(ord.createdAt)}
                              </div>
                            </td>
                            <td className="p-3">
                              <div className="font-body font-semibold text-[#F2E9D7]">
                                {ord.buyerName}
                              </div>
                              <div className="font-mono text-[11px] text-[#A7A095]">
                                {ord.buyerPhone} · {ord.buyerEmail}
                              </div>
                            </td>
                            <td className="p-3 font-mono font-bold text-[#C5A15A]">
                              {formatPaise(ord.amountPaise)}
                            </td>
                            <td className="p-3">
                              <span
                                className={`border px-2 py-0.5 font-mono text-[10px] uppercase ${statusBadgeClass(ord.status)}`}
                              >
                                {ord.status}
                              </span>
                            </td>
                            <td className="p-3 font-mono text-[#F2E9D7]">{ord.ticketCount}</td>
                            <td className="p-3">
                              {ord.emailDelivery ? (
                                <span
                                  className={`border px-2 py-0.5 font-mono text-[10px] uppercase ${statusBadgeClass(ord.emailDelivery.status)}`}
                                >
                                  {ord.emailDelivery.status} ({ord.emailDelivery.attempts})
                                </span>
                              ) : (
                                <span className="font-mono text-[10px] uppercase text-[#A7A095]">
                                  Not sent
                                </span>
                              )}
                            </td>
                            <td className="p-3 text-right">
                              <button
                                type="button"
                                onClick={() => void openOrderDetail(ord.id)}
                                className="border border-[#C5A15A]/45 px-3 py-1 font-heading text-[11px] font-bold uppercase tracking-wider text-[#C5A15A] hover:bg-[#C5A15A] hover:text-[#0B0B0A] cursor-pointer"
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
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="font-heading text-lg font-bold uppercase tracking-wider text-[#F2E9D7]">
                    Audit Trail (Newest First)
                  </h2>
                  <button
                    type="button"
                    onClick={() => void loadAudit()}
                    className="font-heading text-xs uppercase tracking-wider text-[#A7A095] hover:text-[#F2E9D7] cursor-pointer"
                  >
                    Refresh
                  </button>
                </div>

                <div className="overflow-x-auto border border-[#C5A15A]/25 bg-[#191816]">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-[#C5A15A]/20 font-heading uppercase tracking-wider text-[#C5A15A]">
                        <th className="p-3">When (IST)</th>
                        <th className="p-3">Staff</th>
                        <th className="p-3">Action</th>
                        <th className="p-3">Target</th>
                        <th className="p-3">Details</th>
                        <th className="p-3">IP</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/10">
                      {auditRows.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="p-6 text-center text-[#A7A095]">
                            No audit entries recorded yet.
                          </td>
                        </tr>
                      ) : (
                        auditRows.map((entry) => (
                          <tr key={entry.id}>
                            <td className="p-3 font-mono text-[11px] text-[#A7A095] whitespace-nowrap">
                              {formatDateTime(entry.at)}
                            </td>
                            <td className="p-3 font-mono text-[#F2E9D7]">
                              {entry.actorUsername ?? entry.actor.slice(0, 8)}
                            </td>
                            <td className="p-3 font-mono font-bold text-[#C5A15A]">
                              {entry.action}
                            </td>
                            <td className="p-3 font-mono text-[11px] text-[#F2E9D7]">
                              {entry.entity ?? '—'}
                              {entry.entityId ? `:${entry.entityId.slice(0, 8)}` : ''}
                            </td>
                            <td className="p-3 font-mono text-[11px] text-[#A7A095] max-w-md break-all">
                              {entry.meta ? JSON.stringify(entry.meta) : '—'}
                            </td>
                            <td className="p-3 font-mono text-[11px] text-[#A7A095]">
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
              <div className="space-y-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="font-heading text-lg font-bold uppercase tracking-wider text-[#F2E9D7]">
                      Staff Accounts
                    </h2>
                    <p className="font-body text-xs text-[#A7A095]">
                      {staffList.length} total ·{' '}
                      {staffList.filter((s) => s.role === 'admin' && s.active).length} active admins ·{' '}
                      {staffList.filter((s) => s.role === 'scanner' && s.active).length} active scanners
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => void loadStaff()}
                      className="font-heading text-xs uppercase tracking-wider text-[#A7A095] hover:text-[#F2E9D7] cursor-pointer"
                    >
                      Refresh
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setStaffForm({ username: '', email: '', password: '', role: 'scanner', active: true })
                        setShowAddStaffForm((prev) => !prev)
                      }}
                      className="bg-[#C5A15A] px-4 py-2 font-heading text-xs font-bold uppercase tracking-[0.18em] text-[#0B0B0A] hover:bg-[#F2E9D7] transition-colors cursor-pointer"
                    >
                      + Add Staff
                    </button>
                  </div>
                </div>

                {showAddStaffForm && (
                  <form
                    onSubmit={(e) => void handleCreateStaff(e)}
                    className="border-2 border-[#C5A15A]/50 bg-[#191816] p-5 space-y-4"
                  >
                    <div className="flex items-center justify-between">
                      <h3 className="font-heading text-sm font-bold uppercase tracking-[0.2em] text-[#C5A15A]">
                        New Staff Account
                      </h3>
                      <button
                        type="button"
                        onClick={() => {
                          setShowAddStaffForm(false)
                          setStaffForm((prev) => ({ ...prev, password: '' }))
                        }}
                        className="font-mono text-xs uppercase text-[#A7A095] hover:text-[#F2E9D7] cursor-pointer"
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
                      <Field label="Recovery Email (optional)">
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
                          <option value="scanner">scanner (Gate Scanner only)</option>
                          <option value="admin">admin (Full Dashboard)</option>
                        </select>
                      </Field>
                    </div>

                    <label className="inline-flex items-center gap-2 font-body text-xs text-[#F2E9D7] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={staffForm.active}
                        onChange={(e) => setStaffForm({ ...staffForm, active: e.target.checked })}
                        className="accent-[#C5A15A]"
                      />
                      Active immediately
                    </label>

                    <div className="flex justify-end gap-3 pt-2">
                      <button
                        type="button"
                        onClick={() => {
                          setShowAddStaffForm(false)
                          setStaffForm((prev) => ({ ...prev, password: '' }))
                        }}
                        className="border border-white/20 px-4 py-2 font-heading text-xs font-bold uppercase tracking-wider text-[#A7A095] hover:text-[#F2E9D7] cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={savingStaff}
                        className="bg-[#C5A15A] px-5 py-2 font-heading text-xs font-bold uppercase tracking-[0.18em] text-[#0B0B0A] hover:bg-[#F2E9D7] disabled:opacity-50 cursor-pointer"
                      >
                        {savingStaff ? 'Creating…' : 'Create Staff'}
                      </button>
                    </div>
                  </form>
                )}

                {passwordTarget && (
                  <form
                    onSubmit={(e) => void handleSavePassword(e)}
                    className="border-2 border-[#C5A15A]/50 bg-[#191816] p-5 space-y-4"
                  >
                    <div className="flex items-center justify-between">
                      <div>
                        <h3 className="font-heading text-sm font-bold uppercase tracking-[0.2em] text-[#C5A15A]">
                          Change Password · {passwordTarget.username}
                        </h3>
                        <p className="mt-1 font-body text-xs text-[#A7A095]">
                          Saving signs out all active sessions for this user
                          {passwordTarget.id === user.id ? ' (including your current session)' : ''}.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setPasswordTarget(null)
                          setNewPasswordDraft('')
                        }}
                        className="font-mono text-xs uppercase text-[#A7A095] hover:text-[#F2E9D7] cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>

                    <div className="max-w-md">
                      <Field label="New Password (min 12 chars)">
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

                    <div className="flex justify-end gap-3">
                      <button
                        type="button"
                        onClick={() => {
                          setPasswordTarget(null)
                          setNewPasswordDraft('')
                        }}
                        className="border border-white/20 px-4 py-2 font-heading text-xs font-bold uppercase tracking-wider text-[#A7A095] hover:text-[#F2E9D7] cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={savingPassword}
                        className="bg-[#C5A15A] px-5 py-2 font-heading text-xs font-bold uppercase tracking-[0.18em] text-[#0B0B0A] hover:bg-[#F2E9D7] disabled:opacity-50 cursor-pointer"
                      >
                        {savingPassword ? 'Saving…' : 'Save Password'}
                      </button>
                    </div>
                  </form>
                )}

                {emailTarget && (
                  <form
                    onSubmit={(e) => void handleSaveEmail(e)}
                    className="border-2 border-[#C5A15A]/50 bg-[#191816] p-5 space-y-4"
                  >
                    <div className="flex items-center justify-between">
                      <div>
                        <h3 className="font-heading text-sm font-bold uppercase tracking-[0.2em] text-[#C5A15A]">
                          Edit Recovery Email · {emailTarget.username}
                        </h3>
                        <p className="mt-1 font-body text-xs text-[#A7A095]">
                          Used for Forgot Password reset links. Leave blank to clear.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setEmailTarget(null)
                          setEmailDraft('')
                        }}
                        className="font-mono text-xs uppercase text-[#A7A095] hover:text-[#F2E9D7] cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>

                    <div className="max-w-md">
                      <Field label="Recovery Email">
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

                    <div className="flex justify-end gap-3">
                      <button
                        type="button"
                        onClick={() => {
                          setEmailTarget(null)
                          setEmailDraft('')
                        }}
                        className="border border-white/20 px-4 py-2 font-heading text-xs font-bold uppercase tracking-wider text-[#A7A095] hover:text-[#F2E9D7] cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={savingEmail}
                        className="bg-[#C5A15A] px-5 py-2 font-heading text-xs font-bold uppercase tracking-[0.18em] text-[#0B0B0A] hover:bg-[#F2E9D7] disabled:opacity-50 cursor-pointer"
                      >
                        {savingEmail ? 'Saving…' : 'Save Email'}
                      </button>
                    </div>
                  </form>
                )}

                <div className="overflow-x-auto border border-[#C5A15A]/25 bg-[#191816]">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-[#C5A15A]/20 font-heading uppercase tracking-wider text-[#C5A15A]">
                        <th className="p-3">Username</th>
                        <th className="p-3">Email</th>
                        <th className="p-3">Role</th>
                        <th className="p-3">Status</th>
                        <th className="p-3">Active Sessions</th>
                        <th className="p-3">Created</th>
                        <th className="p-3 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/10">
                      {staffList.length === 0 ? (
                        <tr>
                          <td colSpan={7} className="p-6 text-center text-[#A7A095]">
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
                              <tr key={member.id}>
                                <td className="p-3 font-mono font-bold text-[#F2E9D7]">
                                  <span>{member.username}</span>
                                  {isSelf && (
                                    <span className="ml-2 border border-[#C5A15A]/50 bg-[#C5A15A]/15 px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-[#C5A15A]">
                                      YOU
                                    </span>
                                  )}
                                </td>
                                <td className="p-3 font-mono text-[11px] text-[#A7A095]">
                                  {member.email || <span className="opacity-50">—</span>}
                                </td>
                                <td className="p-3">
                                  <select
                                    aria-label={`Role for ${member.username}`}
                                    value={member.role}
                                    disabled={isSelf || isLastActiveAdmin || rowBusy}
                                    title={lockReason}
                                    onChange={(e) => requestRoleChange(member, e.target.value as StaffRole)}
                                    className="border border-[#C5A15A]/30 bg-[#0B0B0A] px-2.5 py-1 font-mono text-xs text-[#F2E9D7] focus:border-[#C5A15A] focus:outline-none disabled:opacity-50 disabled:cursor-not-allowed"
                                  >
                                    <option value="admin">admin</option>
                                    <option value="scanner">scanner</option>
                                  </select>
                                </td>
                                <td className="p-3">
                                  <span
                                    className={`inline-block border px-2 py-0.5 font-mono text-[10px] uppercase ${
                                      member.active
                                        ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                                        : 'border-red-500/40 bg-red-500/15 text-red-300'
                                    }`}
                                  >
                                    {member.active ? 'Active' : 'Inactive'}
                                  </span>
                                </td>
                                <td className="p-3 font-mono text-[#A7A095]">{member.session_count}</td>
                                <td className="p-3 font-mono text-[11px] text-[#A7A095] whitespace-nowrap">
                                  {formatDateTime(member.created_at)}
                                </td>
                                <td className="p-3 text-right">
                                  <div className="inline-flex flex-wrap justify-end gap-2">
                                    <button
                                      type="button"
                                      disabled={rowBusy}
                                      onClick={() => {
                                        setEmailTarget(member)
                                        setEmailDraft(member.email ?? '')
                                        setPasswordTarget(null)
                                        setNewPasswordDraft('')
                                      }}
                                      className="border border-white/25 px-2.5 py-1 font-heading text-[11px] font-bold uppercase tracking-wider text-[#F2E9D7] hover:border-[#C5A15A] hover:text-[#C5A15A] disabled:opacity-50 cursor-pointer"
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
                                      className="border border-[#C5A15A]/45 px-2.5 py-1 font-heading text-[11px] font-bold uppercase tracking-wider text-[#C5A15A] hover:bg-[#C5A15A] hover:text-[#0B0B0A] disabled:opacity-50 cursor-pointer"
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
                                      className="border border-white/25 px-2.5 py-1 font-heading text-[11px] font-bold uppercase tracking-wider text-[#F2E9D7] hover:border-[#C5A15A] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                                    >
                                      {member.active ? 'Deactivate' : 'Activate'}
                                    </button>
                                    <button
                                      type="button"
                                      disabled={rowBusy || isSelf || isLastActiveAdmin}
                                      title={lockReason}
                                      onClick={() => requestDeleteStaff(member)}
                                      className="border border-red-500/45 px-2.5 py-1 font-heading text-[11px] font-bold uppercase tracking-wider text-red-300 hover:bg-red-600 hover:text-white disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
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
        <div className="fixed inset-0 z-50 flex justify-end bg-black/75 backdrop-blur-xs">
          <div className="h-full w-full max-w-xl overflow-y-auto border-l border-[#C5A15A]/40 bg-[#141311] p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#C5A15A]/20 pb-4">
              <div>
                <div className="font-heading text-xs font-bold uppercase tracking-[0.22em] text-[#C5A15A]">
                  ORDER DETAILS
                </div>
                <div className="mt-0.5 font-mono text-xs text-[#A7A095]">{selectedOrderId}</div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedOrderId(null)
                  setSelectedOrder(null)
                  setShowRefundPrompt(false)
                }}
                className="border border-white/20 px-3 py-1 font-heading text-xs uppercase tracking-wider text-[#F2E9D7] hover:border-[#C5A15A] cursor-pointer"
              >
                Close ✕
              </button>
            </div>

            {loadingOrderDetail || !selectedOrder ? (
              <p className="mt-8 font-mono text-xs uppercase tracking-wider text-[#A7A095]">
                Loading order…
              </p>
            ) : (
              <div className="mt-5 space-y-6 text-sm">
                {/* Summary */}
                <div className="grid grid-cols-2 gap-3 border border-[#C5A15A]/20 bg-[#0B0B0A] p-4 text-xs">
                  <div>
                    <div className="text-[#A7A095] uppercase">Buyer</div>
                    <div className="mt-0.5 font-semibold text-[#F2E9D7]">
                      {selectedOrder.buyerName}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#A7A095] uppercase">Status</div>
                    <div className="mt-1">
                      <span
                        className={`border px-2 py-0.5 font-mono text-[10px] uppercase ${statusBadgeClass(selectedOrder.status)}`}
                      >
                        {selectedOrder.status}
                      </span>
                    </div>
                  </div>
                  <div>
                    <div className="text-[#A7A095] uppercase">Email</div>
                    <div className="mt-0.5 font-mono text-[#F2E9D7] break-all">
                      {selectedOrder.buyerEmail}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#A7A095] uppercase">Phone</div>
                    <div className="mt-0.5 font-mono text-[#F2E9D7]">
                      {selectedOrder.buyerPhone}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#A7A095] uppercase">Amount</div>
                    <div className="mt-0.5 font-mono font-bold text-[#C5A15A]">
                      {formatPaise(selectedOrder.amountPaise)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[#A7A095] uppercase">Razorpay Payment ID</div>
                    <div className="mt-0.5 font-mono text-[#F2E9D7]">
                      {selectedOrder.razorpayPaymentId ?? '—'}
                    </div>
                  </div>
                </div>

                {/* Tickets */}
                <div>
                  <h3 className="font-heading text-xs font-bold uppercase tracking-[0.2em] text-[#C5A15A]">
                    Issued Passes ({selectedOrder.tickets.length})
                  </h3>
                  {selectedOrder.tickets.length === 0 ? (
                    <p className="mt-2 font-body text-xs text-[#A7A095]">
                      No passes have been issued for this order.
                    </p>
                  ) : (
                    <ul className="mt-2 space-y-2">
                      {selectedOrder.tickets.map((t) => (
                        <li
                          key={t.id}
                          className="flex items-center justify-between gap-3 border border-[#C5A15A]/20 bg-[#0B0B0A] p-3 text-xs"
                        >
                          <div>
                            <div className="font-mono font-bold text-[#F2E9D7]">
                              {t.code}{' '}
                              <span
                                className={`ml-1 border px-1.5 py-0.5 text-[10px] uppercase ${statusBadgeClass(t.status)}`}
                              >
                                {t.status}
                              </span>
                            </div>
                            <div className="text-[#A7A095]">
                              {t.eventTitle} · {t.ticketTypeName}
                            </div>
                          </div>
                          <a
                            href={`#/t/${encodeURIComponent(t.code)}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="shrink-0 font-heading text-[11px] font-bold uppercase tracking-wider text-[#C5A15A] hover:underline"
                          >
                            Open Pass ↗
                          </a>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {/* Email Delivery & Resend */}
                <div className="border border-[#C5A15A]/25 bg-[#191816] p-4 space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <h3 className="font-heading text-xs font-bold uppercase tracking-[0.2em] text-[#C5A15A]">
                        Pass Email Delivery
                      </h3>
                      {selectedOrder.emailDeliveries.length === 0 ? (
                        <p className="mt-1 font-body text-xs text-[#A7A095]">
                          No email delivery attempts recorded yet.
                        </p>
                      ) : (
                        <div className="mt-1 space-y-1 text-xs">
                          {selectedOrder.emailDeliveries.map((d, i) => (
                            <div key={d.id ?? i} className="font-mono">
                              <span
                                className={`border px-1.5 py-0.5 text-[10px] uppercase ${statusBadgeClass(d.status)}`}
                              >
                                {d.status}
                              </span>{' '}
                              <span className="text-[#A7A095]">
                                · {d.attempts} attempt(s)
                                {d.providerId ? ` · id: ${d.providerId}` : ''}
                              </span>
                              {d.error && (
                                <div className="mt-1 text-red-300">Error: {d.error}</div>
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
                      className="shrink-0 bg-[#C5A15A] px-3.5 py-2 font-heading text-xs font-bold uppercase tracking-[0.16em] text-[#0B0B0A] hover:bg-[#F2E9D7] disabled:cursor-not-allowed disabled:opacity-40 cursor-pointer"
                    >
                      {resendingEmail ? 'Sending…' : 'RESEND EMAIL'}
                    </button>
                  </div>
                </div>

                {/* Refund Section — enforces owner's fixed rule */}
                <div className="border border-red-500/30 bg-[#191816] p-4 space-y-3">
                  <h3 className="font-heading text-xs font-bold uppercase tracking-[0.2em] text-red-300">
                    Refund Control
                  </h3>

                  {selectedOrder.tickets.length > 0 ? (
                    <div className="space-y-2">
                      <button
                        type="button"
                        disabled
                        className="w-full cursor-not-allowed border border-red-500/30 bg-red-950/20 py-2.5 font-heading text-xs font-bold uppercase tracking-[0.18em] text-red-300/60"
                      >
                        REFUND ORDER
                      </button>
                      <p className="font-body text-xs text-amber-200">
                        Tickets already issued — resend the email instead
                      </p>
                    </div>
                  ) : !selectedOrder.canRefund ? (
                    <div className="space-y-2">
                      <button
                        type="button"
                        disabled
                        className="w-full cursor-not-allowed border border-white/15 bg-white/5 py-2.5 font-heading text-xs font-bold uppercase tracking-[0.18em] text-[#A7A095]"
                      >
                        REFUND ORDER
                      </button>
                      <p className="font-body text-xs text-[#A7A095]">
                        {selectedOrder.refundBlockedReason ?? 'This order is not eligible for refund.'}
                      </p>
                    </div>
                  ) : !showRefundPrompt ? (
                    <div className="space-y-2">
                      <p className="font-body text-xs text-[#A7A095]">
                        Eligible for full Razorpay refund ({formatPaise(selectedOrder.amountPaise)}) —
                        no tickets were issued.
                      </p>
                      <button
                        type="button"
                        onClick={() => setShowRefundPrompt(true)}
                        className="w-full border border-red-500 bg-red-600/20 py-2.5 font-heading text-xs font-bold uppercase tracking-[0.18em] text-red-200 hover:bg-red-600 hover:text-white transition-colors cursor-pointer"
                      >
                        REFUND ORDER
                      </button>
                    </div>
                  ) : (
                    <form onSubmit={requestRefundExecution} className="space-y-3">
                      <Field label="Reason for Refund (required, logged to audit trail)">
                        <textarea
                          required
                          rows={2}
                          value={refundReason}
                          onChange={(e) => setRefundReason(e.target.value)}
                          placeholder="e.g. Payment captured after hold expired and tier sold out"
                          className={inputClass}
                        />
                      </Field>
                      <div className="flex gap-2">
                        <button
                          type="submit"
                          disabled={refunding}
                          className="flex-1 bg-red-600 py-2 font-heading text-xs font-bold uppercase tracking-[0.18em] text-white hover:bg-red-500 disabled:opacity-50 cursor-pointer"
                        >
                          {refunding ? 'Processing…' : 'Continue to Confirm'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setShowRefundPrompt(false)
                            setRefundReason('')
                          }}
                          className="border border-white/20 px-4 py-2 font-heading text-xs uppercase text-[#A7A095] cursor-pointer"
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
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80 p-4">
          <div className="w-full max-w-md border-2 border-[#C5A15A]/60 bg-[#191816] p-6 shadow-2xl">
            <h3 className="font-heading text-base font-bold uppercase tracking-wider text-[#F2E9D7]">
              {confirmDialog.title}
            </h3>
            <p className="mt-2 font-body text-sm text-[#A7A095]">{confirmDialog.message}</p>
            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                disabled={confirmBusy}
                onClick={() => setConfirmDialog(null)}
                className="border border-white/20 px-4 py-2 font-heading text-xs font-bold uppercase tracking-wider text-[#A7A095] hover:text-[#F2E9D7] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={confirmBusy}
                onClick={() => void runConfirmAction()}
                className="bg-red-600 px-4 py-2 font-heading text-xs font-bold uppercase tracking-wider text-white hover:bg-red-500 disabled:opacity-50 cursor-pointer"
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

const inputClass =
  'w-full border border-[#C5A15A]/30 bg-[#0B0B0A] px-3 py-2 text-xs text-[#F2E9D7] placeholder:text-[#A7A095]/50 focus:border-[#C5A15A] focus:outline-none'

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="mb-1 block font-heading text-[10px] font-bold uppercase tracking-[0.16em] text-[#C5A15A]">
        {label}
      </label>
      {children}
    </div>
  )
}

function KpiCard({
  label,
  value,
  accent,
}: {
  label: string
  value: string
  accent?: 'gold' | 'amber'
}) {
  return (
    <div className="border border-[#C5A15A]/25 bg-[#191816] p-4">
      <div className="font-heading text-[10px] font-bold uppercase tracking-[0.18em] text-[#A7A095]">
        {label}
      </div>
      <div
        className={`mt-2 font-mono text-2xl font-bold ${
          accent === 'gold'
            ? 'text-[#C5A15A]'
            : accent === 'amber'
              ? 'text-amber-300'
              : 'text-[#F2E9D7]'
        }`}
      >
        {value}
      </div>
    </div>
  )
}
