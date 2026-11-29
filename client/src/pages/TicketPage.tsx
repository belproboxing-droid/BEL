import { useEffect, useState } from 'react'
import { ApiError, api, type TicketView } from '../lib/api'
import QrCode from '../components/QrCode'
import belLogo from '../assets/images/bel-logo.webp'
import ticketsBg from '../assets/images/tickets-arena-bg.webp'

interface TicketPageProps {
  code?: string
  onNavigateHome?: () => void
}

type FetchResult =
  | { kind: 'ok'; code: string; ticket: TicketView }
  | { kind: 'not_found'; code: string }
  | { kind: 'error'; code: string; message: string }

function resolveTicketCode(propCode?: string): string {
  if (propCode !== undefined) return propCode.trim().toUpperCase()
  const hash = window.location.hash
  if (hash.startsWith('#/t/')) {
    return decodeURIComponent(hash.slice(4).split(/[?#]/)[0] ?? '').trim().toUpperCase()
  }
  const path = window.location.pathname
  if (path.startsWith('/t/')) {
    return decodeURIComponent(path.slice(3).split(/[?#]/)[0] ?? '').trim().toUpperCase()
  }
  return ''
}

function formatEventDate(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return 'TBA'
  return new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  })
    .format(date)
    .toUpperCase()
}

function formatTimestamp(iso: string | null): string {
  if (!iso) return 'Previously redeemed'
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

export default function TicketPage({ code, onNavigateHome }: TicketPageProps) {
  const resolvedCode = resolveTicketCode(code)
  const [reloadKey, setReloadKey] = useState(0)
  const [result, setResult] = useState<FetchResult | null>(null)

  useEffect(() => {
    if (!resolvedCode) return

    let cancelled = false

    api
      .getTicket(resolvedCode)
      .then((ticket) => {
        if (!cancelled) {
          setResult({ kind: 'ok', code: resolvedCode, ticket })
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return
        if (err instanceof ApiError && (err.status === 404 || err.code === 'TICKET_NOT_FOUND')) {
          setResult({ kind: 'not_found', code: resolvedCode })
          return
        }
        const message =
          err instanceof Error && err.message
            ? err.message
            : 'Unable to load ticket right now.'
        setResult({ kind: 'error', code: resolvedCode, message })
      })

    return () => {
      cancelled = true
    }
  }, [resolvedCode, reloadKey])

  const isLoading = Boolean(resolvedCode) && result?.code !== resolvedCode
  const isNotFound = !resolvedCode || (result?.code === resolvedCode && result.kind === 'not_found')
  const errorResult =
    result?.code === resolvedCode && result.kind === 'error' ? result : null
  const ticket =
    result?.code === resolvedCode && result.kind === 'ok' ? result.ticket : null

  const handleBackHome = () => {
    if (onNavigateHome) {
      onNavigateHome()
    } else {
      window.location.hash = '#top'
    }
  }

  return (
    <div className="min-h-screen bg-[#0B0B0A] text-[#F2E9D7] selection:bg-[#C5A15A] selection:text-[#0B0B0A] flex flex-col">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 border-b border-[#C5A15A]/20 bg-[#0B0B0A]/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-4 sm:px-6">
          <div className="flex items-center gap-3">
            <img src={belLogo} alt="BEL" className="h-8 w-8 object-contain" />
            <div>
              <span className="font-heading text-xs font-bold uppercase tracking-[0.25em] text-[#C5A15A] block">
                BOXING ENTERTAINMENT LEAGUE
              </span>
              <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-[#A7A095]">
                OFFICIAL DIGITAL PASS
              </span>
            </div>
          </div>

          <div className="flex items-center gap-4">
            <a
              href="#/tickets"
              className="font-heading text-xs font-bold uppercase tracking-[0.18em] text-[#A7A095] hover:text-[#C5A15A] transition-colors"
            >
              ALL EVENTS
            </a>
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

      {/* Main Content */}
      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col items-center justify-center px-4 py-10 sm:px-6">
        {isLoading && (
          <div className="w-full max-w-3xl border border-[#C5A15A]/30 bg-[#191816] p-10 text-center">
            <div className="mx-auto mb-4 h-9 w-9 animate-spin rounded-full border-2 border-[#C5A15A]/25 border-t-[#C5A15A]" />
            <p className="font-heading text-sm font-bold uppercase tracking-[0.25em] text-[#C5A15A]">
              VERIFYING PASS…
            </p>
            <p className="mt-2 font-mono text-xs tracking-wider text-[#A7A095]">
              {resolvedCode}
            </p>
          </div>
        )}

        {!isLoading && isNotFound && (
          <div className="w-full max-w-lg border-2 border-[#C5A15A]/40 bg-[#191816] p-8 text-center shadow-[0_24px_60px_rgba(0,0,0,0.85)]">
            <div className="inline-block border border-[#4A1E1B] bg-[#4A1E1B]/40 px-3 py-1 font-mono text-xs font-bold uppercase tracking-[0.22em] text-[#F2E9D7]">
              404 · PASS NOT FOUND
            </div>
            <h1 className="mt-5 font-display text-4xl uppercase tracking-wider text-[#C5A15A]">
              INVALID TICKET LINK
            </h1>
            <p className="mt-3 font-body text-sm leading-relaxed text-[#A7A095]">
              {resolvedCode
                ? `We could not find an official BEL pass matching code "${resolvedCode}". Please double-check the link from your confirmation email.`
                : 'No ticket code was provided in this URL.'}
            </p>
            <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
              <a
                href="#/tickets"
                className="bg-[#C5A15A] px-5 py-2.5 font-heading text-xs font-bold uppercase tracking-[0.2em] text-[#0B0B0A] hover:bg-[#F2E9D7] transition-colors"
              >
                BROWSE EVENTS
              </a>
              <button
                type="button"
                onClick={handleBackHome}
                className="border border-[#C5A15A]/40 px-5 py-2.5 font-heading text-xs font-bold uppercase tracking-[0.2em] text-[#F2E9D7] hover:border-[#C5A15A] transition-colors cursor-pointer"
              >
                RETURN HOME
              </button>
            </div>
          </div>
        )}

        {!isLoading && errorResult && (
          <div className="w-full max-w-lg border border-[#4A1E1B] bg-[#191816] p-8 text-center">
            <p className="font-heading text-xs font-bold uppercase tracking-[0.25em] text-[#F87171]">
              CONNECTION ERROR
            </p>
            <h1 className="mt-2 font-display text-3xl uppercase tracking-wider text-[#F2E9D7]">
              COULD NOT LOAD PASS
            </h1>
            <p className="mt-2 font-body text-sm text-[#A7A095]">
              {errorResult.message}
            </p>
            <button
              type="button"
              onClick={() => {
                setResult(null)
                setReloadKey((k) => k + 1)
              }}
              className="mt-6 bg-[#C5A15A] px-6 py-2.5 font-heading text-xs font-bold uppercase tracking-[0.2em] text-[#0B0B0A] hover:bg-[#F2E9D7] transition-colors cursor-pointer"
            >
              TRY AGAIN
            </button>
          </div>
        )}

        {!isLoading && ticket && <TicketCard ticket={ticket} />}
      </main>
    </div>
  )
}

function TicketCard({ ticket }: { ticket: TicketView }) {
  const isUsed = ticket.status === 'used'
  const isVoid = ticket.status === 'void'
  const isValid = ticket.status === 'valid'

  const bgImage = ticket.event.heroImage || ticketsBg
  const accentColor = isVoid ? '#8C6B37' : '#C5A15A'
  const statusLabel = isValid
    ? 'VALID PASS'
    : isUsed
      ? 'ALREADY USED'
      : 'VOID PASS'

  const statusBadgeClass = isValid
    ? 'bg-[#C5A15A] text-[#0B0B0A]'
    : isUsed
      ? 'bg-amber-500 text-[#0B0B0A]'
      : 'bg-[#4A1E1B] text-[#F2E9D7] border border-[#F2E9D7]/30'

  return (
    <div className="w-full max-w-5xl space-y-5">
      {/* Already Used / Void Alert Banner */}
      {isUsed && (
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border border-amber-500/60 bg-amber-500/10 px-5 py-4">
          <div>
            <p className="font-heading text-xs font-bold uppercase tracking-[0.22em] text-amber-400">
              PASS ALREADY USED AT GATE
            </p>
            <p className="mt-1 font-body text-sm text-[#F2E9D7]">
              This single-entry ticket has already been scanned and cannot be reused.
            </p>
          </div>
          <div className="font-mono text-xs uppercase tracking-wider text-amber-300 shrink-0">
            {formatTimestamp(ticket.usedAt)}
          </div>
        </div>
      )}

      {isVoid && (
        <div className="border border-[#F87171]/50 bg-[#4A1E1B]/40 px-5 py-4">
          <p className="font-heading text-xs font-bold uppercase tracking-[0.22em] text-[#F87171]">
            THIS PASS IS VOID
          </p>
          <p className="mt-1 font-body text-sm text-[#F2E9D7]">
            This ticket has been cancelled or refunded and is not valid for arena entry.
          </p>
        </div>
      )}

      {/* BelTicket-styled Pass Card */}
      <article
        className="flex flex-col md:flex-row overflow-hidden rounded-[6px] border-[3px] shadow-[0_24px_60px_rgba(0,0,0,0.85)]"
        style={{ borderColor: accentColor, backgroundColor: accentColor }}
      >
        {/* Main Ticket Body (Left) */}
        <div
          className="relative flex-1 bg-cover bg-center p-6 sm:p-10 text-[#F2E9D7]"
          style={{
            backgroundImage: `url(${bgImage})`,
            backgroundColor: '#0B0B0A',
          }}
        >
          {/* Atmospheric Dark Scrim */}
          <div
            className="absolute inset-0"
            style={{
              background:
                'linear-gradient(95deg, rgba(11,11,10,0.92), rgba(14,24,34,0.78) 60%, rgba(11,11,10,0.68))',
            }}
          />

          <div className="relative z-10 flex h-full flex-col justify-between">
            {/* Header Row */}
            <div>
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-3.5">
                  <img
                    src={belLogo}
                    alt="BEL Official Emblem"
                    className="h-12 w-12 object-contain drop-shadow-[0_4px_12px_rgba(0,0,0,0.5)]"
                  />
                  <div>
                    <div
                      className="text-lg font-bold tracking-[3px]"
                      style={{ fontFamily: 'Georgia, serif' }}
                    >
                      BEL
                    </div>
                    <div className="mt-0.5 text-[9.5px] uppercase tracking-[2.2px] text-[#e9e4d6]">
                      BOXING ENTERTAINMENT LEAGUE
                    </div>
                  </div>
                </div>

                <span
                  className={`rounded-[2px] px-4 py-2 font-heading text-xs font-bold uppercase tracking-[2px] ${statusBadgeClass}`}
                >
                  {statusLabel}
                </span>
              </div>

              <div className="mt-4 h-[2px] bg-[#C5A15A]/80" />

              {/* Eyebrow */}
              <div className="mt-6 text-xs font-bold uppercase tracking-[3px] text-[#C5A15A]">
                OFFICIAL ARENA PASS · {ticket.event.city.toUpperCase()}
              </div>

              {/* Event Title Banner */}
              <div className="mt-3">
                <h1
                  className={`inline-block px-4 py-2 font-display text-4xl sm:text-6xl font-bold uppercase leading-none tracking-wide shadow-[0_4px_14px_rgba(0,0,0,0.6)] ${
                    isValid
                      ? 'bg-[#C5A15A] text-[#0B0B0A]'
                      : 'bg-[#191816] text-[#F2E9D7] border border-[#C5A15A]/40'
                  }`}
                >
                  {ticket.event.title}
                </h1>
              </div>

              <p className="mt-3 font-heading text-sm uppercase tracking-[0.2em] text-[#F2E9D7]/90">
                {ticket.ticketType}
              </p>
            </div>

            {/* Metadata Grid */}
            <div className="mt-7">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 border-y border-[#C5A15A]/45 py-4">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-[2px] text-[#C5A15A]">
                    PASS HOLDER
                  </div>
                  <div className="mt-1 font-heading text-lg font-bold uppercase tracking-wide text-white break-words">
                    {ticket.holderName}
                  </div>
                </div>

                <div className="sm:border-l sm:border-[#C5A15A]/45 sm:pl-4">
                  <div className="text-[10px] font-bold uppercase tracking-[2px] text-[#C5A15A]">
                    DATE
                  </div>
                  <div className="mt-1 font-heading text-lg font-bold uppercase tracking-wide text-white">
                    {formatEventDate(ticket.event.startsAt)}
                  </div>
                </div>

                <div className="sm:border-l sm:border-[#C5A15A]/45 sm:pl-4">
                  <div className="text-[10px] font-bold uppercase tracking-[2px] text-[#C5A15A]">
                    VENUE
                  </div>
                  <div className="mt-1 font-heading text-base font-bold uppercase tracking-wide text-white">
                    {ticket.event.venue}
                  </div>
                </div>
              </div>

              <div className="mt-5 flex flex-wrap items-center justify-between gap-2 text-[11px] uppercase tracking-[1.8px] text-[#d8d3c6]">
                <span>SINGLE-ENTRY GATE PASS · PRESENT QR CODE AT ARENA ENTRANCE</span>
                <span className="font-mono text-[#C5A15A]">{ticket.code}</span>
              </div>
            </div>
          </div>
        </div>

        {/* Perforated Stub (Right / Bottom on Mobile) */}
        <div
          className={`relative flex w-full md:w-[300px] shrink-0 flex-col items-center justify-between gap-4 border-t-2 md:border-t-0 md:border-l-2 border-dashed px-6 py-7 text-center ${
            isValid
              ? 'bg-[#C5A15A] text-[#0B0B0A] border-[#0B0B0A]'
              : 'bg-[#191816] text-[#F2E9D7] border-[#C5A15A]/50'
          }`}
        >
          {/* Authentic Punch Semi-Circles on Desktop */}
          <div
            className="hidden md:block absolute -left-[13px] top-7 h-6 w-6 rounded-full bg-[#0B0B0A] border"
            style={{ borderColor: isValid ? '#0B0B0A' : '#C5A15A' }}
          />
          <div
            className="hidden md:block absolute -left-[13px] bottom-7 h-6 w-6 rounded-full bg-[#0B0B0A] border"
            style={{ borderColor: isValid ? '#0B0B0A' : '#C5A15A' }}
          />

          <div className="text-[10.5px] font-bold uppercase tracking-[2.2px]">
            {isValid ? 'ADMIT ONE · SCAN AT GATE' : statusLabel}
          </div>

          <div
            className={`relative rounded-[4px] p-2.5 shadow-md ${
              isValid ? 'bg-[#F2E9D7]' : 'bg-[#0B0B0A] border border-[#C5A15A]/30 opacity-60'
            }`}
          >
            <QrCode
              value={ticket.code}
              size={172}
              darkColor="#0B0B0A"
              lightColor="#F2E9D7"
            />
            {!isValid && (
              <div className="absolute inset-0 flex items-center justify-center bg-[#0B0B0A]/70">
                <span className="border border-amber-400/70 bg-[#0B0B0A] px-3 py-1 font-heading text-xs font-bold uppercase tracking-[0.2em] text-amber-300">
                  {statusLabel}
                </span>
              </div>
            )}
          </div>

          <div className="w-full space-y-1.5">
            <div
              className={`rounded-[2px] px-3 py-1.5 font-mono text-sm font-bold tracking-[0.22em] ${
                isValid
                  ? 'bg-[#0B0B0A] text-[#C5A15A]'
                  : 'bg-[#0B0B0A] text-[#A7A095] border border-[#C5A15A]/30'
              }`}
            >
              {ticket.code}
            </div>
            <div className="text-[10px] font-bold uppercase tracking-[2px] opacity-80">
              {ticket.ticketType}
            </div>
          </div>

          <div className="text-[10px] font-bold uppercase tracking-[2.2px]">
            BOXING ENTERTAINMENT LEAGUE
          </div>
        </div>
      </article>
    </div>
  )
}
