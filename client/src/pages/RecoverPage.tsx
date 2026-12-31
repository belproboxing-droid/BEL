import { useState, type FormEvent } from 'react'
import { ApiError, api, type RecoveredTicket } from '../lib/api'
import belLogo from '../assets/images/bel-logo.webp'

interface RecoverPageProps {
  onNavigateHome?: () => void
}

type Step = 'phone' | 'otp' | 'tickets'

function extractErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    const payload = err.payload as { message?: string } | null
    if (payload?.message) return payload.message
  }
  if (err instanceof Error && err.message) return err.message
  return fallback
}

function formatEventDate(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return new Intl.DateTimeFormat('en-IN', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
  }).format(date)
}

export default function RecoverPage({ onNavigateHome }: RecoverPageProps) {
  const [step, setStep] = useState<Step>('phone')
  const [phone, setPhone] = useState('')
  const [email, setEmail] = useState('')
  const [otp, setOtp] = useState('')
  const [loading, setLoading] = useState(false)
  const [infoMessage, setInfoMessage] = useState<string | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [tickets, setTickets] = useState<RecoveredTicket[]>([])

  const cleanPhone = phone.replace(/\D/g, '').slice(-10)
  const cleanEmail = email.trim().toLowerCase()

  const handleRequestOtp = async (e: FormEvent) => {
    e.preventDefault()
    if (!/^[6-9]\d{9}$/.test(cleanPhone)) {
      setErrorMessage('Enter a valid 10-digit Indian mobile number (starting with 6–9).')
      return
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setErrorMessage('Enter the email address used during booking.')
      return
    }
    setLoading(true)
    setErrorMessage(null)
    setInfoMessage(null)
    try {
      const res = await api.requestTicketRecovery(cleanPhone, cleanEmail)
      setPhone(cleanPhone)
      setOtp('')
      setInfoMessage(res.message || 'Check your email for the 6-digit verification code.')
      setStep('otp')
    } catch (err: unknown) {
      setErrorMessage(extractErrorMessage(err, 'Could not request a verification code. Please try again.'))
    } finally {
      setLoading(false)
    }
  }

  const handleResendOtp = async () => {
    setLoading(true)
    setErrorMessage(null)
    setInfoMessage(null)
    try {
      const res = await api.requestTicketRecovery(cleanPhone, cleanEmail)
      setInfoMessage(res.message || 'Check your email for a fresh 6-digit verification code.')
    } catch (err: unknown) {
      setErrorMessage(extractErrorMessage(err, 'Could not resend verification code. Please wait and try again.'))
    } finally {
      setLoading(false)
    }
  }

  const handleVerifyOtp = async (e: FormEvent) => {
    e.preventDefault()
    const cleanOtp = otp.replace(/\D/g, '')
    if (cleanOtp.length !== 6) {
      setErrorMessage('Enter the 6-digit code sent to your email.')
      return
    }
    setLoading(true)
    setErrorMessage(null)
    try {
      const res = await api.verifyTicketRecovery(cleanPhone, cleanEmail, cleanOtp)
      setTickets(res.tickets)
      setStep('tickets')
      setInfoMessage(null)
    } catch (err: unknown) {
      setErrorMessage(
        extractErrorMessage(err, 'Code is invalid or expired. Check your email or request a new code.'),
      )
    } finally {
      setLoading(false)
    }
  }

  const handleStartOver = () => {
    setStep('phone')
    setOtp('')
    setTickets([])
    setInfoMessage(null)
    setErrorMessage(null)
  }

  const handleBackHome = () => {
    if (onNavigateHome) {
      onNavigateHome()
    } else {
      window.location.hash = '#top'
    }
  }

  return (
    <div className="min-h-screen bg-[#0B0B0A] text-[#F2E9D7] selection:bg-[#C5A15A] selection:text-[#0B0B0A] flex flex-col">
      <header className="sticky top-0 z-30 border-b border-[#C5A15A]/20 bg-[#0B0B0A]/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-4 px-4 py-4 sm:px-6">
          <div className="flex items-center gap-3">
            <img src={belLogo} alt="BEL" className="h-8 w-8 object-contain" />
            <div>
              <span className="font-heading text-xs font-bold uppercase tracking-[0.25em] text-[#C5A15A] block">
                BOXING ENTERTAINMENT LEAGUE
              </span>
              <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-[#A7A095]">
                OFFICIAL PASS RECOVERY
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={handleBackHome}
            className="border border-[#C5A15A]/40 px-3 py-1.5 font-heading text-xs font-bold uppercase tracking-[0.18em] text-[#F2E9D7] hover:border-[#C5A15A] hover:text-[#C5A15A] transition-colors cursor-pointer"
          >
            ← HOME
          </button>
        </div>
      </header>

      <main className="mx-auto w-full max-w-2xl flex-1 px-4 py-10 sm:px-6">
        <div className="border-2 border-[#C5A15A]/45 bg-[#191816] p-6 sm:p-8 shadow-[0_24px_60px_rgba(0,0,0,0.85)]">
          <div className="font-heading text-xs font-bold uppercase tracking-[0.25em] text-[#C5A15A]">
            LOST YOUR PASS LINK?
          </div>
          <h1 className="mt-2 font-display text-4xl uppercase tracking-wider text-[#F2E9D7]">
            RECOVER YOUR TICKETS
          </h1>
          <p className="mt-2 font-body text-sm text-[#A7A095]">
            Enter the mobile number you used while booking. We will send a 6-digit verification code to
            your booking email address.
          </p>

          {/* Step Indicator */}
          <div className="mt-6 flex items-center gap-2 font-mono text-[11px] uppercase tracking-wider">
            <span
              className={`px-2.5 py-1 border ${
                step === 'phone'
                  ? 'border-[#C5A15A] bg-[#C5A15A] text-[#0B0B0A] font-bold'
                  : 'border-[#C5A15A]/30 text-[#C5A15A]'
              }`}
            >
              1. Mobile
            </span>
            <span className="text-[#A7A095]">→</span>
            <span
              className={`px-2.5 py-1 border ${
                step === 'otp'
                  ? 'border-[#C5A15A] bg-[#C5A15A] text-[#0B0B0A] font-bold'
                  : step === 'tickets'
                    ? 'border-[#C5A15A]/30 text-[#C5A15A]'
                    : 'border-white/10 text-[#A7A095]'
              }`}
            >
              2. Email Code
            </span>
            <span className="text-[#A7A095]">→</span>
            <span
              className={`px-2.5 py-1 border ${
                step === 'tickets'
                  ? 'border-[#C5A15A] bg-[#C5A15A] text-[#0B0B0A] font-bold'
                  : 'border-white/10 text-[#A7A095]'
              }`}
            >
              3. Passes
            </span>
          </div>

          {infoMessage && (
            <div className="mt-5 border border-[#C5A15A]/50 bg-[#C5A15A]/10 px-4 py-3 text-sm font-body text-[#F2E9D7]">
              {infoMessage}
            </div>
          )}

          {errorMessage && (
            <div className="mt-5 border border-red-500/50 bg-red-950/40 px-4 py-3 text-sm font-body text-red-200">
              {errorMessage}
            </div>
          )}

          {step === 'phone' && (
            <form onSubmit={(e) => void handleRequestOtp(e)} className="mt-6 space-y-4">
              <div>
                <label
                  htmlFor="recover-phone"
                  className="block font-heading text-xs font-bold uppercase tracking-[0.18em] text-[#C5A15A]"
                >
                  10-DIGIT MOBILE NUMBER
                </label>
                <div className="mt-1.5 flex">
                  <span className="inline-flex items-center border border-r-0 border-[#C5A15A]/35 bg-[#0B0B0A] px-3 font-mono text-sm text-[#A7A095]">
                    +91
                  </span>
                  <input
                    id="recover-phone"
                    type="tel"
                    inputMode="numeric"
                    maxLength={10}
                    value={phone}
                    onChange={(e) => setPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
                    placeholder="9876543210"
                    className="w-full border border-[#C5A15A]/35 bg-[#0B0B0A] px-3.5 py-2.5 font-mono text-base tracking-wider text-[#F2E9D7] placeholder:text-[#A7A095]/40 focus:border-[#C5A15A] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="recover-email"
                  className="block font-heading text-xs font-bold uppercase tracking-[0.18em] text-[#C5A15A]"
                >
                  BOOKING EMAIL
                </label>
                <input
                  id="recover-email"
                  type="email"
                  autoComplete="email"
                  maxLength={160}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="mt-1.5 w-full border border-[#C5A15A]/35 bg-[#0B0B0A] px-3.5 py-2.5 font-mono text-base text-[#F2E9D7] placeholder:text-[#A7A095]/40 focus:border-[#C5A15A] focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full bg-[#C5A15A] py-3 font-heading text-sm font-bold uppercase tracking-[0.2em] text-[#0B0B0A] hover:bg-[#F2E9D7] disabled:opacity-50 transition-colors cursor-pointer"
              >
                {loading ? 'SENDING CODE…' : 'SEND EMAIL VERIFICATION CODE'}
              </button>
            </form>
          )}

          {step === 'otp' && (
            <form onSubmit={(e) => void handleVerifyOtp(e)} className="mt-6 space-y-4">
              <div>
                <label
                  htmlFor="recover-otp"
                  className="block font-heading text-xs font-bold uppercase tracking-[0.18em] text-[#C5A15A]"
                >
                  6-DIGIT VERIFICATION CODE (SENT TO YOUR EMAIL)
                </label>
                <p className="mt-1 font-body text-xs text-[#A7A095]">
                  Check your inbox (and spam folder) for the email sent for +91 {cleanPhone}. Codes expire
                  after 10 minutes.
                </p>
                <input
                  id="recover-otp"
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  autoComplete="one-time-code"
                  value={otp}
                  onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="000000"
                  className="mt-2 w-full border border-[#C5A15A]/35 bg-[#0B0B0A] px-4 py-3 text-center font-mono text-2xl tracking-[0.4em] text-[#C5A15A] placeholder:text-[#A7A095]/30 focus:border-[#C5A15A] focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full bg-[#C5A15A] py-3 font-heading text-sm font-bold uppercase tracking-[0.2em] text-[#0B0B0A] hover:bg-[#F2E9D7] disabled:opacity-50 transition-colors cursor-pointer"
              >
                {loading ? 'VERIFYING…' : 'VIEW MY PASSES'}
              </button>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 text-xs">
                <button
                  type="button"
                  disabled={loading}
                  onClick={handleStartOver}
                  className="font-heading uppercase tracking-[0.16em] text-[#A7A095] hover:text-[#F2E9D7] cursor-pointer"
                >
                  ← Change mobile number
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => void handleResendOtp()}
                  className="font-heading uppercase tracking-[0.16em] text-[#C5A15A] hover:text-[#F2E9D7] cursor-pointer"
                >
                  Resend code
                </button>
              </div>
            </form>
          )}

          {step === 'tickets' && (
            <div className="mt-6 space-y-4">
              <div className="flex items-center justify-between border-b border-[#C5A15A]/20 pb-3">
                <h2 className="font-heading text-sm font-bold uppercase tracking-[0.2em] text-[#C5A15A]">
                  YOUR OFFICIAL PASSES ({tickets.length})
                </h2>
                <button
                  type="button"
                  onClick={handleStartOver}
                  className="font-heading text-xs uppercase tracking-[0.16em] text-[#A7A095] hover:text-[#F2E9D7] cursor-pointer"
                >
                  Search another number
                </button>
              </div>

              {tickets.length === 0 ? (
                <div className="border border-[#C5A15A]/25 bg-[#0B0B0A] p-6 text-center">
                  <p className="font-body text-sm text-[#A7A095]">
                    No active passes were found for +91 {cleanPhone}.
                  </p>
                </div>
              ) : (
                <ul className="space-y-3">
                  {tickets.map((ticket) => (
                    <li
                      key={ticket.code}
                      className="border border-[#C5A15A]/35 bg-[#0B0B0A] p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4"
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-heading text-xs font-bold uppercase tracking-[0.18em] text-[#C5A15A]">
                            {ticket.ticketType}
                          </span>
                          <span
                            className={`px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider border ${
                              ticket.status === 'valid'
                                ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                                : ticket.status === 'used'
                                  ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                                  : 'border-red-500/50 bg-red-500/15 text-red-300'
                            }`}
                          >
                            {ticket.status}
                          </span>
                        </div>
                        <div className="font-heading text-base font-bold uppercase tracking-wide text-[#F2E9D7]">
                          {ticket.eventTitle}
                        </div>
                        <div className="font-body text-xs text-[#A7A095]">
                          {ticket.venue}, {ticket.city} · {formatEventDate(ticket.startsAt)} IST
                        </div>
                        <div className="font-mono text-xs text-[#A7A095]">
                          Holder: <span className="text-[#F2E9D7]">{ticket.holderName}</span> · Code:{' '}
                          <span className="text-[#C5A15A]">{ticket.code}</span>
                        </div>
                      </div>

                      <a
                        href={`#/t/${encodeURIComponent(ticket.code)}`}
                        className="shrink-0 inline-flex items-center justify-center bg-[#C5A15A] px-4 py-2.5 font-heading text-xs font-bold uppercase tracking-[0.18em] text-[#0B0B0A] hover:bg-[#F2E9D7] transition-colors"
                      >
                        OPEN PASS →
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </main>
    </div>
  )
}
