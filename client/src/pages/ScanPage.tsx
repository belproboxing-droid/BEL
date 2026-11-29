import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode'
import { ApiError, api, type ScanResult } from '../lib/api'
import belLogo from '../assets/images/bel-logo.webp'

const SESSION_TOKEN_KEY = 'bel_admin_token'
const SESSION_STAFF_KEY = 'bel_staff_id'
const SCAN_COOLDOWN_MS = 2500

interface ScanPageProps {
  onNavigateHome?: () => void
}

type DisplayOutcome =
  | { kind: 'VALID'; code: string; holderName: string; ticketType: string; event: string; at: string }
  | { kind: 'ALREADY_USED'; code: string; holderName: string; usedAt: string | null; at: string }
  | { kind: 'NOT_FOUND'; code: string; reason: string; at: string }
  | { kind: 'VOID'; code: string; holderName: string; at: string }
  | { kind: 'ERROR'; code: string; message: string; at: string }

function readSessionValue(key: string): string {
  try {
    return window.sessionStorage.getItem(key) ?? ''
  } catch {
    return ''
  }
}

function writeSessionValue(key: string, value: string): void {
  try {
    if (value) {
      window.sessionStorage.setItem(key, value)
    } else {
      window.sessionStorage.removeItem(key)
    }
  } catch {
    // Ignore storage errors in restricted environments
  }
}

/** Accepts either a raw ticket code or a /t/<CODE> URL. */
function normalizeTicketCode(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  const match = trimmed.match(/\/t\/([^/?#]+)/i)
  const extracted = match?.[1] ? decodeURIComponent(match[1]) : trimmed
  return extracted.trim().toUpperCase()
}

function formatTimestamp(iso: string | null): string {
  if (!iso) return 'Time unknown'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  return new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
  }).format(date)
}

function mapServerResult(code: string, res: ScanResult, at: string): DisplayOutcome {
  switch (res.result) {
    case 'VALID':
      return {
        kind: 'VALID',
        code,
        holderName: res.holderName,
        ticketType: res.ticketType,
        event: res.event,
        at,
      }
    case 'ALREADY_USED':
      return {
        kind: 'ALREADY_USED',
        code,
        holderName: res.holderName,
        usedAt: res.usedAt,
        at,
      }
    case 'VOID':
      return {
        kind: 'VOID',
        code,
        holderName: res.holderName,
        at,
      }
    case 'INVALID':
      return {
        kind: 'NOT_FOUND',
        code,
        reason: res.reason,
        at,
      }
  }
}

export default function ScanPage({ onNavigateHome }: ScanPageProps) {
  const [token, setToken] = useState<string>(() => readSessionValue(SESSION_TOKEN_KEY))
  const [staffId, setStaffId] = useState<string>(() => readSessionValue(SESSION_STAFF_KEY) || 'gate')

  const [tokenDraft, setTokenDraft] = useState('')
  const [staffDraft, setStaffDraft] = useState(() => readSessionValue(SESSION_STAFF_KEY) || 'gate')
  const [authError, setAuthError] = useState<string | null>(null)

  const [manualCode, setManualCode] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [outcome, setOutcome] = useState<DisplayOutcome | null>(null)
  const [history, setHistory] = useState<DisplayOutcome[]>([])

  const [cameraActive, setCameraActive] = useState(false)
  const [cameraStarting, setCameraStarting] = useState(false)
  const [cameraError, setCameraError] = useState<string | null>(null)

  const scannerRef = useRef<Html5Qrcode | null>(null)
  const inFlightRef = useRef(false)
  const lastScanRef = useRef<{ code: string; ts: number }>({ code: '', ts: 0 })
  const tokenRef = useRef(token)
  const staffIdRef = useRef(staffId)

  useEffect(() => {
    tokenRef.current = token
  }, [token])

  useEffect(() => {
    staffIdRef.current = staffId
  }, [staffId])

  const stopCamera = useCallback(async () => {
    const instance = scannerRef.current
    scannerRef.current = null
    setCameraActive(false)
    setCameraStarting(false)
    if (!instance) return
    try {
      if (instance.isScanning) {
        await instance.stop()
      }
    } catch {
      // Ignore stop errors if already stopped
    }
    try {
      instance.clear()
    } catch {
      // Ignore DOM clear errors on teardown
    }
  }, [])

  useEffect(() => {
    return () => {
      const instance = scannerRef.current
      scannerRef.current = null
      if (!instance) return
      const stopPromise = instance.isScanning ? instance.stop() : Promise.resolve()
      void stopPromise
        .catch(() => {})
        .finally(() => {
          try {
            instance.clear()
          } catch {
            // Ignore cleanup error
          }
        })
    }
  }, [])

  const submitCode = useCallback(
    async (rawInput: string, source: 'camera' | 'manual') => {
      const code = normalizeTicketCode(rawInput)
      if (!code) {
        if (source === 'manual') {
          setOutcome({
            kind: 'ERROR',
            code: '',
            message: 'Enter a ticket code to scan.',
            at: new Date().toISOString(),
          })
        }
        return
      }

      if (code.length < 6 || code.length > 24) {
        if (source === 'manual') {
          setOutcome({
            kind: 'ERROR',
            code,
            message: 'Ticket code must be between 6 and 24 characters.',
            at: new Date().toISOString(),
          })
        }
        return
      }

      const now = Date.now()
      if (
        source === 'camera' &&
        lastScanRef.current.code === code &&
        now - lastScanRef.current.ts < SCAN_COOLDOWN_MS
      ) {
        return
      }

      if (inFlightRef.current) return
      const activeToken = tokenRef.current.trim()
      if (!activeToken) return

      inFlightRef.current = true
      lastScanRef.current = { code, ts: now }
      setSubmitting(true)

      try {
        const res = await api.scanTicket(code, activeToken, staffIdRef.current)
        const next = mapServerResult(code, res, new Date().toISOString())
        setOutcome(next)
        setHistory((prev) => [next, ...prev].slice(0, 12))
        if (source === 'manual') {
          setManualCode('')
        }
      } catch (err: unknown) {
        if (err instanceof ApiError && (err.status === 401 || err.code === 'UNAUTHORIZED')) {
          writeSessionValue(SESSION_TOKEN_KEY, '')
          setToken('')
          setAuthError('Invalid or expired ADMIN_TOKEN. Please enter it again.')
          setOutcome(null)
          await stopCamera()
          return
        }

        if (err instanceof ApiError && (err.status === 400 || err.code === 'INVALID_BODY')) {
          setOutcome({
            kind: 'ERROR',
            code,
            message: 'Invalid ticket code format (INVALID_BODY).',
            at: new Date().toISOString(),
          })
          return
        }

        const message =
          err instanceof Error && err.message ? err.message : 'Network error while verifying ticket.'
        setOutcome({
          kind: 'ERROR',
          code,
          message,
          at: new Date().toISOString(),
        })
      } finally {
        inFlightRef.current = false
        setSubmitting(false)
      }
    },
    [stopCamera],
  )

  const startCamera = useCallback(async () => {
    if (cameraStarting || cameraActive) return
    setCameraError(null)
    setCameraStarting(true)

    try {
      await stopCamera()
      setCameraStarting(true)

      const scanner = new Html5Qrcode('bel-qr-reader', {
        verbose: false,
        formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE],
      })
      scannerRef.current = scanner

      await scanner.start(
        { facingMode: 'environment' },
        {
          fps: 10,
          qrbox: { width: 220, height: 220 },
        },
        (decodedText) => {
          void submitCode(decodedText, 'camera')
        },
        () => {
          // Ignore per-frame decode misses
        },
      )

      setCameraActive(true)
    } catch (err: unknown) {
      await stopCamera()
      const message =
        err instanceof Error && err.message
          ? err.message
          : 'Camera unavailable. Check permissions or use manual code entry below.'
      setCameraError(message)
    } finally {
      setCameraStarting(false)
    }
  }, [cameraActive, cameraStarting, stopCamera, submitCode])

  const handleTokenSubmit = (e: FormEvent) => {
    e.preventDefault()
    const cleanToken = tokenDraft.trim()
    if (!cleanToken) {
      setAuthError('Enter the gate ADMIN_TOKEN to unlock the scanner.')
      return
    }
    const cleanStaff = staffDraft.trim() || 'gate'
    writeSessionValue(SESSION_TOKEN_KEY, cleanToken)
    writeSessionValue(SESSION_STAFF_KEY, cleanStaff)
    setToken(cleanToken)
    setStaffId(cleanStaff)
    setTokenDraft('')
    setAuthError(null)
  }

  const handleLockScanner = () => {
    void stopCamera()
    writeSessionValue(SESSION_TOKEN_KEY, '')
    setToken('')
    setOutcome(null)
    setAuthError(null)
  }

  const handleManualSubmit = (e: FormEvent) => {
    e.preventDefault()
    void submitCode(manualCode, 'manual')
  }

  const handleBackHome = () => {
    void stopCamera()
    if (onNavigateHome) {
      onNavigateHome()
    } else {
      window.location.hash = '#top'
    }
  }

  return (
    <div className="min-h-screen bg-[#0B0B0A] text-[#F2E9D7] selection:bg-[#C5A15A] selection:text-[#0B0B0A] flex flex-col">
      {/* Header */}
      <header className="sticky top-0 z-30 border-b border-[#C5A15A]/20 bg-[#0B0B0A]/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-4 px-4 py-4 sm:px-6">
          <div className="flex items-center gap-3">
            <img src={belLogo} alt="BEL" className="h-8 w-8 object-contain" />
            <div>
              <span className="font-heading text-xs font-bold uppercase tracking-[0.25em] text-[#C5A15A] block">
                BEL GATE CONTROL
              </span>
              <span className="font-mono text-[10px] uppercase tracking-[0.18em] text-[#A7A095]">
                {token ? `STAFF: ${staffId}` : 'ADMIN AUTH REQUIRED'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {token && (
              <button
                type="button"
                onClick={handleLockScanner}
                className="border border-[#4A1E1B] bg-[#4A1E1B]/30 px-3 py-1.5 font-heading text-xs font-bold uppercase tracking-[0.16em] text-[#F2E9D7] hover:bg-[#4A1E1B] transition-colors cursor-pointer"
              >
                LOCK TOKEN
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

      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8 sm:px-6">
        {!token ? (
          /* One-Time Session Token Prompt */
          <div className="mx-auto mt-8 max-w-md border-2 border-[#C5A15A]/50 bg-[#191816] p-7 shadow-[0_24px_60px_rgba(0,0,0,0.85)]">
            <div className="font-heading text-xs font-bold uppercase tracking-[0.25em] text-[#C5A15A]">
              STAFF ACCESS
            </div>
            <h1 className="mt-2 font-display text-4xl uppercase tracking-wider text-[#F2E9D7]">
              UNLOCK GATE SCANNER
            </h1>
            <p className="mt-2 font-body text-sm text-[#A7A095]">
              Enter the gate <code className="text-[#C5A15A]">ADMIN_TOKEN</code>. It is held in{' '}
              <code className="text-[#F2E9D7]">sessionStorage</code> for this browser tab only.
            </p>

            {authError && (
              <div className="mt-4 border border-[#F87171]/50 bg-[#4A1E1B]/40 px-3.5 py-2.5 text-xs font-body text-[#F2E9D7]">
                {authError}
              </div>
            )}

            <form onSubmit={handleTokenSubmit} className="mt-6 space-y-4">
              <div>
                <label
                  htmlFor="bel-admin-token"
                  className="block font-heading text-xs font-bold uppercase tracking-[0.18em] text-[#C5A15A]"
                >
                  ADMIN TOKEN
                </label>
                <input
                  id="bel-admin-token"
                  type="password"
                  autoComplete="off"
                  value={tokenDraft}
                  onChange={(e) => setTokenDraft(e.target.value)}
                  placeholder="Paste ADMIN_TOKEN"
                  className="mt-1.5 w-full border border-[#C5A15A]/35 bg-[#0B0B0A] px-3.5 py-2.5 font-mono text-sm text-[#F2E9D7] placeholder:text-[#A7A095]/50 focus:border-[#C5A15A] focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="bel-staff-id"
                  className="block font-heading text-xs font-bold uppercase tracking-[0.18em] text-[#A7A095]"
                >
                  GATE / STAFF ID (OPTIONAL)
                </label>
                <input
                  id="bel-staff-id"
                  type="text"
                  value={staffDraft}
                  onChange={(e) => setStaffDraft(e.target.value)}
                  placeholder="gate-1"
                  className="mt-1.5 w-full border border-[#C5A15A]/25 bg-[#0B0B0A] px-3.5 py-2.5 font-mono text-sm text-[#F2E9D7] placeholder:text-[#A7A095]/50 focus:border-[#C5A15A] focus:outline-none"
                />
              </div>

              <button
                type="submit"
                className="w-full bg-[#C5A15A] py-3 font-heading text-sm font-bold uppercase tracking-[0.2em] text-[#0B0B0A] hover:bg-[#F2E9D7] transition-colors cursor-pointer"
              >
                UNLOCK SCANNER
              </button>
            </form>
          </div>
        ) : (
          /* Scanner Workspace */
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Left Column: Camera + Manual Input */}
            <div className="space-y-6 lg:col-span-6">
              {/* Camera Scanner Card */}
              <section className="border border-[#C5A15A]/35 bg-[#191816] p-5">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h1 className="font-heading text-sm font-bold uppercase tracking-[0.22em] text-[#C5A15A]">
                      CAMERA QR SCANNER
                    </h1>
                    <p className="mt-0.5 font-body text-xs text-[#A7A095]">
                      Point rear camera at guest&apos;s digital pass QR.
                    </p>
                  </div>

                  {!cameraActive ? (
                    <button
                      type="button"
                      disabled={cameraStarting}
                      onClick={() => void startCamera()}
                      className="bg-[#C5A15A] px-4 py-2 font-heading text-xs font-bold uppercase tracking-[0.18em] text-[#0B0B0A] hover:bg-[#F2E9D7] disabled:opacity-50 transition-colors cursor-pointer"
                    >
                      {cameraStarting ? 'STARTING…' : 'START CAMERA'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void stopCamera()}
                      className="border border-[#C5A15A]/60 bg-[#0B0B0A] px-4 py-2 font-heading text-xs font-bold uppercase tracking-[0.18em] text-[#C5A15A] hover:bg-[#C5A15A] hover:text-[#0B0B0A] transition-colors cursor-pointer"
                    >
                      STOP CAMERA
                    </button>
                  )}
                </div>

                {cameraError && (
                  <div className="mt-4 border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs font-body text-amber-200">
                    {cameraError}
                  </div>
                )}

                <div className="mt-4 overflow-hidden border border-[#C5A15A]/25 bg-[#0B0B0A]">
                  <div id="bel-qr-reader" className="w-full min-h-[240px]" />
                  {!cameraActive && !cameraStarting && (
                    <div className="border-t border-[#C5A15A]/15 px-4 py-3 text-center font-mono text-[11px] uppercase tracking-wider text-[#A7A095]">
                      Camera idle · tap &ldquo;Start Camera&rdquo; or use manual entry
                    </div>
                  )}
                </div>
              </section>

              {/* Manual Entry Card (Always Works) */}
              <section className="border border-[#C5A15A]/35 bg-[#191816] p-5">
                <h2 className="font-heading text-sm font-bold uppercase tracking-[0.22em] text-[#C5A15A]">
                  MANUAL CODE ENTRY
                </h2>
                <p className="mt-0.5 font-body text-xs text-[#A7A095]">
                  Type the 12-character pass code (or paste a ticket URL).
                </p>

                <form onSubmit={handleManualSubmit} className="mt-4 flex flex-col sm:flex-row gap-3">
                  <input
                    type="text"
                    value={manualCode}
                    onChange={(e) => setManualCode(e.target.value)}
                    placeholder="e.g. ABCD2345EFGH"
                    autoCapitalize="characters"
                    autoCorrect="off"
                    spellCheck={false}
                    className="flex-1 border border-[#C5A15A]/35 bg-[#0B0B0A] px-3.5 py-2.5 font-mono text-base uppercase tracking-[0.16em] text-[#F2E9D7] placeholder:text-[#A7A095]/40 focus:border-[#C5A15A] focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={submitting}
                    className="bg-[#C5A15A] px-6 py-2.5 font-heading text-xs font-bold uppercase tracking-[0.2em] text-[#0B0B0A] hover:bg-[#F2E9D7] disabled:opacity-50 transition-colors cursor-pointer shrink-0"
                  >
                    {submitting ? 'CHECKING…' : 'VERIFY PASS'}
                  </button>
                </form>
              </section>
            </div>

            {/* Right Column: Clear Scan Verdict + Recent Log */}
            <div className="space-y-6 lg:col-span-6">
              <section className="border border-[#C5A15A]/35 bg-[#191816] p-5">
                <div className="flex items-center justify-between">
                  <h2 className="font-heading text-sm font-bold uppercase tracking-[0.22em] text-[#C5A15A]">
                    SCAN RESULT
                  </h2>
                  {outcome && (
                    <button
                      type="button"
                      onClick={() => setOutcome(null)}
                      className="font-heading text-[11px] font-bold uppercase tracking-[0.18em] text-[#A7A095] hover:text-[#F2E9D7] cursor-pointer"
                    >
                      CLEAR
                    </button>
                  )}
                </div>

                {!outcome ? (
                  <div className="mt-4 flex min-h-[200px] items-center justify-center border border-dashed border-[#C5A15A]/25 bg-[#0B0B0A]/60 p-6 text-center">
                    <p className="font-mono text-xs uppercase tracking-[0.2em] text-[#A7A095]">
                      Ready for next ticket scan
                    </p>
                  </div>
                ) : (
                  <OutcomeCard outcome={outcome} />
                )}
              </section>

              {history.length > 0 && (
                <section className="border border-[#C5A15A]/25 bg-[#191816] p-5">
                  <h3 className="font-heading text-xs font-bold uppercase tracking-[0.22em] text-[#A7A095]">
                    RECENT SCANS THIS SESSION
                  </h3>
                  <ul className="mt-3 divide-y divide-[#C5A15A]/15">
                    {history.map((item, idx) => (
                      <li
                        key={`${item.code}-${item.at}-${idx}`}
                        className="flex items-center justify-between gap-3 py-2.5 text-xs"
                      >
                        <div className="min-w-0">
                          <span className="font-mono font-bold tracking-wider text-[#F2E9D7]">
                            {item.code}
                          </span>
                          {'holderName' in item && (
                            <span className="ml-2 font-body text-[#A7A095] truncate">
                              · {item.holderName}
                            </span>
                          )}
                        </div>
                        <span
                          className={`shrink-0 px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider ${
                            item.kind === 'VALID'
                              ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                              : item.kind === 'ALREADY_USED'
                                ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                                : 'bg-red-500/20 text-red-300 border border-red-500/40'
                          }`}
                        >
                          {item.kind}
                        </span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  )
}

function OutcomeCard({ outcome }: { outcome: DisplayOutcome }) {
  if (outcome.kind === 'VALID') {
    return (
      <div className="mt-4 border-2 border-emerald-500 bg-emerald-950/50 p-6">
        <div className="inline-block bg-emerald-500 px-3 py-1 font-mono text-xs font-bold uppercase tracking-[0.22em] text-[#0B0B0A]">
          VALID
        </div>
        <h3 className="mt-3 font-display text-4xl uppercase tracking-wider text-emerald-300">
          ADMIT GUEST
        </h3>
        <dl className="mt-4 space-y-2 border-t border-emerald-500/30 pt-4 text-sm">
          <div className="flex justify-between gap-4">
            <dt className="font-heading uppercase tracking-wider text-[#A7A095]">HOLDER</dt>
            <dd className="font-heading font-bold uppercase text-[#F2E9D7] text-right">
              {outcome.holderName}
            </dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="font-heading uppercase tracking-wider text-[#A7A095]">PASS</dt>
            <dd className="font-heading font-bold uppercase text-[#C5A15A] text-right">
              {outcome.ticketType}
            </dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="font-heading uppercase tracking-wider text-[#A7A095]">EVENT</dt>
            <dd className="font-body text-[#F2E9D7] text-right">{outcome.event}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="font-heading uppercase tracking-wider text-[#A7A095]">CODE</dt>
            <dd className="font-mono text-emerald-300">{outcome.code}</dd>
          </div>
        </dl>
      </div>
    )
  }

  if (outcome.kind === 'ALREADY_USED') {
    return (
      <div className="mt-4 border-2 border-amber-500 bg-amber-950/40 p-6">
        <div className="inline-block bg-amber-500 px-3 py-1 font-mono text-xs font-bold uppercase tracking-[0.22em] text-[#0B0B0A]">
          ALREADY_USED
        </div>
        <h3 className="mt-3 font-display text-4xl uppercase tracking-wider text-amber-300">
          DENY RE-ENTRY
        </h3>
        <dl className="mt-4 space-y-2 border-t border-amber-500/30 pt-4 text-sm">
          <div className="flex justify-between gap-4">
            <dt className="font-heading uppercase tracking-wider text-[#A7A095]">HOLDER</dt>
            <dd className="font-heading font-bold uppercase text-[#F2E9D7] text-right">
              {outcome.holderName}
            </dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="font-heading uppercase tracking-wider text-[#A7A095]">SCANNED AT</dt>
            <dd className="font-mono text-amber-200 text-right">
              {formatTimestamp(outcome.usedAt)}
            </dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="font-heading uppercase tracking-wider text-[#A7A095]">CODE</dt>
            <dd className="font-mono text-amber-300">{outcome.code}</dd>
          </div>
        </dl>
      </div>
    )
  }

  if (outcome.kind === 'NOT_FOUND') {
    return (
      <div className="mt-4 border-2 border-red-500 bg-red-950/45 p-6">
        <div className="inline-block bg-red-500 px-3 py-1 font-mono text-xs font-bold uppercase tracking-[0.22em] text-[#0B0B0A]">
          NOT_FOUND
        </div>
        <h3 className="mt-3 font-display text-4xl uppercase tracking-wider text-red-300">
          INVALID TICKET
        </h3>
        <p className="mt-2 font-body text-sm text-[#F2E9D7]">
          No pass matched this code ({outcome.reason}). Do not admit without verification.
        </p>
        <div className="mt-4 border-t border-red-500/30 pt-3 font-mono text-xs uppercase tracking-wider text-red-200">
          CODE: {outcome.code}
        </div>
      </div>
    )
  }

  if (outcome.kind === 'VOID') {
    return (
      <div className="mt-4 border-2 border-[#F87171] bg-[#4A1E1B]/60 p-6">
        <div className="inline-block bg-[#F87171] px-3 py-1 font-mono text-xs font-bold uppercase tracking-[0.22em] text-[#0B0B0A]">
          VOID
        </div>
        <h3 className="mt-3 font-display text-4xl uppercase tracking-wider text-[#F2E9D7]">
          CANCELLED PASS
        </h3>
        <p className="mt-2 font-body text-sm text-[#F2E9D7]">
          Holder: <strong>{outcome.holderName}</strong>. This ticket has been voided.
        </p>
        <div className="mt-4 border-t border-[#F87171]/30 pt-3 font-mono text-xs uppercase tracking-wider text-[#F87171]">
          CODE: {outcome.code}
        </div>
      </div>
    )
  }

  return (
    <div className="mt-4 border border-[#F87171]/60 bg-[#4A1E1B]/40 p-6">
      <div className="font-mono text-xs font-bold uppercase tracking-[0.2em] text-[#F87171]">
        SCAN ERROR
      </div>
      <p className="mt-2 font-body text-sm text-[#F2E9D7]">{outcome.message}</p>
      {outcome.code && (
        <p className="mt-2 font-mono text-xs text-[#A7A095]">CODE: {outcome.code}</p>
      )}
    </div>
  )
}
