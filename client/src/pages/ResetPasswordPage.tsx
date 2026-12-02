import { useEffect, useState, type FormEvent } from 'react'
import { ApiError, api } from '../lib/api'
import belLogo from '../assets/images/bel-logo.webp'

interface ResetPasswordPageProps {
  onNavigateHome?: () => void
}

function extractResetToken(): string {
  try {
    const hash = window.location.hash || ''
    const qIdx = hash.indexOf('?')
    if (qIdx >= 0) {
      const token = new URLSearchParams(hash.slice(qIdx + 1)).get('token')?.trim()
      if (token) return token
    }
    if (window.location.search) {
      const token = new URLSearchParams(window.location.search).get('token')?.trim()
      if (token) return token
    }
  } catch {
    // ignore
  }
  return ''
}

function extractErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    const payload = err.payload as { message?: string } | null
    if (payload?.message) return payload.message
  }
  if (err instanceof Error && err.message) return err.message
  return fallback
}

export default function ResetPasswordPage({ onNavigateHome }: ResetPasswordPageProps) {
  const [token, setToken] = useState<string>(() => extractResetToken())
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [doneMessage, setDoneMessage] = useState<string | null>(null)

  useEffect(() => {
    const onHash = () => {
      setToken(extractResetToken())
    }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  const handleHome = () => {
    if (onNavigateHome) {
      onNavigateHome()
    } else {
      window.location.hash = '#top'
    }
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setErrorMessage(null)

    if (!token) {
      setErrorMessage('Reset link is missing a token. Please request a new password reset.')
      return
    }
    if (password.length < 12) {
      setErrorMessage('New password must be at least 12 characters.')
      return
    }
    if (password !== confirmPassword) {
      setErrorMessage('Passwords do not match.')
      return
    }

    setSubmitting(true)
    const activeToken = token
    const nextPassword = password
    setPassword('')
    setConfirmPassword('')
    try {
      const res = await api.authResetPassword(activeToken, nextPassword)
      setDoneMessage(
        res.message ||
          'Password updated. All active sessions have been signed out — please sign in with your new password.',
      )
      setToken('')
      try {
        window.history.replaceState(null, '', '#/reset-password')
      } catch {
        // ignore
      }
    } catch (err: unknown) {
      setErrorMessage(
        extractErrorMessage(
          err,
          'Reset link is invalid or has expired. Please request a new password reset.',
        ),
      )
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="min-h-screen bg-[#0B0B0A] text-[#F2E9D7] flex flex-col">
      <header className="sticky top-0 z-40 border-b border-[#C5A15A]/25 bg-[#0B0B0A]/95 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between px-4 sm:px-6">
          <button
            type="button"
            onClick={handleHome}
            className="flex items-center gap-3 cursor-pointer"
          >
            <img src={belLogo} alt="BEL" className="h-9 w-auto object-contain" />
            <div className="text-left">
              <div className="font-heading text-xs font-bold uppercase tracking-[0.24em] text-[#C5A15A]">
                BEL STAFF AUTH
              </div>
              <div className="font-mono text-[10px] uppercase tracking-wider text-[#A7A095]">
                Password Reset
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={handleHome}
            className="border border-white/20 px-3 py-1.5 font-heading text-xs font-semibold uppercase tracking-[0.18em] text-[#F2E9D7] hover:border-[#C5A15A] hover:text-[#C5A15A] transition-colors cursor-pointer"
          >
            ← HOME
          </button>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-4 py-10">
        <div className="border-2 border-[#C5A15A]/50 bg-[#191816] p-7 shadow-[0_24px_60px_rgba(0,0,0,0.85)]">
          <div className="font-heading text-xs font-bold uppercase tracking-[0.25em] text-[#C5A15A]">
            STAFF ACCOUNT RECOVERY
          </div>
          <h1 className="mt-2 font-display text-4xl uppercase tracking-wider text-[#F2E9D7]">
            RESET PASSWORD
          </h1>

          {doneMessage ? (
            <div className="mt-5 space-y-5">
              <div className="border border-emerald-500/40 bg-emerald-950/35 px-4 py-3 text-sm font-body text-emerald-200">
                {doneMessage}
              </div>
              <a
                href="#/admin"
                className="block w-full bg-[#C5A15A] py-3 text-center font-heading text-sm font-bold uppercase tracking-[0.2em] text-[#0B0B0A] hover:bg-[#F2E9D7] transition-colors"
              >
                SIGN IN TO ADMIN CONSOLE →
              </a>
            </div>
          ) : !token ? (
            <div className="mt-5 space-y-5">
              <div className="border border-red-500/50 bg-red-950/40 px-4 py-3 text-sm font-body text-red-200">
                This password reset link is missing a valid token or has already been cleared.
                Please request a fresh reset link from the admin sign-in page.
              </div>
              <a
                href="#/admin"
                className="block w-full bg-[#C5A15A] py-3 text-center font-heading text-sm font-bold uppercase tracking-[0.2em] text-[#0B0B0A] hover:bg-[#F2E9D7] transition-colors"
              >
                BACK TO ADMIN SIGN IN
              </a>
            </div>
          ) : (
            <>
              <p className="mt-2 font-body text-sm text-[#A7A095]">
                Choose a new password (at least 12 characters). Saving signs out all active
                sessions for your account.
              </p>

              {errorMessage && (
                <div className="mt-4 border border-red-500/50 bg-red-950/40 px-3.5 py-2.5 text-xs font-body text-red-200">
                  {errorMessage}
                </div>
              )}

              <form onSubmit={(e) => void handleSubmit(e)} className="mt-6 space-y-4">
                <div>
                  <label
                    htmlFor="reset-new-password"
                    className="block font-heading text-xs font-bold uppercase tracking-[0.18em] text-[#C5A15A]"
                  >
                    NEW PASSWORD (MIN 12 CHARS)
                  </label>
                  <input
                    id="reset-new-password"
                    type="password"
                    required
                    minLength={12}
                    maxLength={256}
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="At least 12 characters"
                    className="mt-1.5 w-full border border-[#C5A15A]/35 bg-[#0B0B0A] px-3.5 py-2.5 font-mono text-sm text-[#F2E9D7] focus:border-[#C5A15A] focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="reset-confirm-password"
                    className="block font-heading text-xs font-bold uppercase tracking-[0.18em] text-[#C5A15A]"
                  >
                    CONFIRM NEW PASSWORD
                  </label>
                  <input
                    id="reset-confirm-password"
                    type="password"
                    required
                    minLength={12}
                    maxLength={256}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter your new password"
                    className="mt-1.5 w-full border border-[#C5A15A]/35 bg-[#0B0B0A] px-3.5 py-2.5 font-mono text-sm text-[#F2E9D7] focus:border-[#C5A15A] focus:outline-none"
                  />
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full bg-[#C5A15A] py-3 font-heading text-sm font-bold uppercase tracking-[0.2em] text-[#0B0B0A] hover:bg-[#F2E9D7] disabled:opacity-50 transition-colors cursor-pointer"
                >
                  {submitting ? 'UPDATING PASSWORD…' : 'UPDATE PASSWORD'}
                </button>
              </form>

              <div className="mt-5 text-center">
                <a
                  href="#/admin"
                  className="font-heading text-xs font-semibold uppercase tracking-[0.18em] text-[#A7A095] hover:text-[#C5A15A] transition-colors"
                >
                  ← Back to Admin Sign In
                </a>
              </div>
            </>
          )}
        </div>
      </main>
    </div>
  )
}
