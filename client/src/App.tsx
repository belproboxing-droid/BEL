import { Suspense, lazy, useEffect, useRef, useState } from 'react'
import Lenis from 'lenis'
import 'lenis/dist/lenis.css'
import { gsap } from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import Navbar from './components/Navbar'
import Hero from './components/Hero'
import About from './components/About'
import Teams from './components/Teams'
import UpcomingEvents from './components/UpcomingEvents'
import Tickets from './components/Tickets'
import Sponsorship from './components/Sponsorship'
import Contact from './components/Contact'
import Footer from './components/Footer'
import TicketsPage from './pages/TicketsPage'
import TicketPage from './pages/TicketPage'
import { api, isCheckoutReturnPath } from './lib/api'
import RoundSignalTransition, {
  type RoundSignalTransitionHandle,
} from './components/RoundSignalTransition'

const ScanPage = lazy(() => import('./pages/ScanPage'))
const AdminPage = lazy(() => import('./pages/AdminPage'))
const RecoverPage = lazy(() => import('./pages/RecoverPage'))
const ResetPasswordPage = lazy(() => import('./pages/ResetPasswordPage'))

gsap.registerPlugin(ScrollTrigger)

type AppRoute = 'home' | 'tickets' | 'ticket' | 'scan' | 'admin' | 'recover' | 'reset-password'

function isTicketRoute(): boolean {
  const hash = window.location.hash
  return (
    hash.startsWith('#/tickets') ||
    /^#\/checkout(?:[/?]|$)/.test(hash) ||
    /^\/(tickets|checkout)(?:\/|$)/.test(window.location.pathname) ||
    isCheckoutReturnPath(window.location)
  )
}

function extractTicketCode(): string {
  const { hash, pathname } = window.location
  const path = hash.startsWith('#/t/') ? hash.slice(1) : pathname
  if (!path.startsWith('/t/')) return ''
  try {
    return decodeURIComponent(path.slice(3).split(/[?#]/)[0] ?? '').trim().toUpperCase()
  } catch {
    return ''
  }
}

function resolveRoute(): AppRoute {
  const hash = window.location.hash
  const path = window.location.pathname
  if (hash.startsWith('#/tickets')) return 'tickets'
  if (hash === '#/t' || hash.startsWith('#/t/')) return 'ticket'
  if (hash === '#/scan' || hash.startsWith('#/scan/') || hash.startsWith('#/scan?')) return 'scan'
  if (hash === '#/admin' || hash.startsWith('#/admin/') || hash.startsWith('#/admin?')) return 'admin'
  if (hash === '#/recover' || hash.startsWith('#/recover/') || hash.startsWith('#/recover?')) return 'recover'
  if (
    hash === '#/reset-password' ||
    hash.startsWith('#/reset-password/') ||
    hash.startsWith('#/reset-password?')
  ) {
    return 'reset-password'
  }
  if (hash === '#top') return 'home'
  if (isTicketRoute()) return 'tickets'
  if (path === '/t' || path.startsWith('/t/')) return 'ticket'
  if (path === '/scan' || path.startsWith('/scan/')) return 'scan'
  if (path === '/admin' || path.startsWith('/admin/')) return 'admin'
  if (path === '/recover' || path.startsWith('/recover/')) return 'recover'
  if (path === '/reset-password' || path.startsWith('/reset-password/')) return 'reset-password'
  return 'home'
}

export default function App() {
  const [route, setRoute] = useState<AppRoute>(() => {
    const initial = resolveRoute()
    return initial === 'tickets' ? 'home' : initial
  })
  const [request, setRequest] = useState<{ hash?: string } | null>(() =>
    resolveRoute() === 'tickets' ? {} : null,
  )
  const dialog = useRef<HTMLDialogElement>(null)
  const trigger = useRef<HTMLElement | null>(null)
  const [ticketCode, setTicketCode] = useState<string>(() => extractTicketCode())
  const transitionRef = useRef<RoundSignalTransitionHandle>(null)
  const isTransitioningRef = useRef(false)
  const lenisRef = useRef<Lenis | null>(null)

  const showClosed = () => {
    if (resolveRoute() === 'tickets') window.history.replaceState(null, '', '/')
    setRoute('home')
    dialog.current?.showModal()
  }

  // Read the server switch on every entry, including links opened before midnight.
  useEffect(() => {
    if (!request) return
    let cancelled = false
    const location = window.location.href
    void api.salesStatus().catch(() => null).then((status) => {
      if (cancelled || location !== window.location.href) return
      setRequest(null)
      if (status?.open !== true) {
        showClosed()
      } else if (request.hash) {
        navigateToTickets(request.hash)
      } else {
        setRoute('tickets')
        window.scrollTo(0, 0)
      }
    })
    return () => { cancelled = true }
  }, [request])

  const navigateToTickets = (targetHash: string) => {
    if (isTransitioningRef.current) return
    isTransitioningRef.current = true

    if (transitionRef.current) {
      transitionRef.current
        .play('TICKETS', () => {
          window.location.hash = targetHash
          setRoute('tickets')
          window.scrollTo(0, 0)
        })
        .finally(() => {
          isTransitioningRef.current = false
        })
    } else {
      window.location.hash = targetHash
      setRoute('tickets')
      window.scrollTo(0, 0)
      isTransitioningRef.current = false
    }
  }

  // Navigate back to Home with Round Signal Transition, ALWAYS landing on Hero section
  const navigateToHome = () => {
    if (isTransitioningRef.current) return
    isTransitioningRef.current = true

    if (transitionRef.current) {
      transitionRef.current
        .play('BOXING LEAGUE', () => {
          window.location.hash = '#top'
          setRoute('home')
          window.scrollTo(0, 0)
          lenisRef.current?.scrollTo(0, { immediate: true })
        })
        .finally(() => {
          isTransitioningRef.current = false
        })
    } else {
      window.location.hash = '#top'
      setRoute('home')
      window.scrollTo(0, 0)
      lenisRef.current?.scrollTo(0, { immediate: true })
      isTransitioningRef.current = false
    }
  }

  // Intercept all in-page navigation clicks for smooth scrolling and transition routing
  useEffect(() => {
    const handleDocumentClick = (e: MouseEvent) => {
      const target = (e.target as HTMLElement).closest('a')
      if (!target) return

      const href = target.getAttribute('href')
      if (!href) return

      // Navigate to Tickets page with Round Signal Transition
      if (href.startsWith('#/tickets')) {
        e.preventDefault()
        trigger.current = target
        setRequest({ hash: href })
        return
      }

      // Let hash-based SPA routes (#/admin, #/recover, #/scan, #/t/...) trigger normal hashchange
      if (href.startsWith('#/')) {
        return
      }

      // Smooth scroll for in-page section links (#about, #teams, #events, #sponsorship, #contact, #top, etc.)
      if (href.startsWith('#') && href !== '#') {
        const targetId = href.slice(1)
        const targetEl =
          targetId === 'top'
            ? document.getElementById('top') || document.body
            : document.getElementById(targetId)

        if (targetEl) {
          e.preventDefault()

          // Calculate exact document scroll position:
          // - Desktop: panels are sticky, calculate cumulative stack offset
          // - Mobile: panels flow naturally, use natural document offset
          let targetY = 0
          if (targetId !== 'top') {
            const isDesktop = window.innerWidth >= 1024
            if (isDesktop) {
              const stack = document.querySelector('.stack')
              if (stack) {
                const panels = Array.from(stack.children) as HTMLElement[]
                const targetPanelIndex = panels.findIndex(
                  (p) => p.id === targetId || p.contains(targetEl)
                )

                if (targetPanelIndex > 0) {
                  const currentScrollY = lenisRef.current?.scroll ?? window.scrollY
                  const stackDocTop = Math.max(0, stack.getBoundingClientRect().top + currentScrollY)
                  let sumHeight = stackDocTop

                  for (let i = 0; i < targetPanelIndex; i++) {
                    sumHeight += panels[i].offsetHeight
                  }

                  // If targetEl is nested inside the panel (e.g. #founder inside #about)
                  if (panels[targetPanelIndex] !== targetEl && panels[targetPanelIndex].contains(targetEl)) {
                    sumHeight += targetEl.offsetTop
                  }

                  targetY = sumHeight
                } else if (targetPanelIndex === 0) {
                  targetY = 0
                } else {
                  const currentScrollY = lenisRef.current?.scroll ?? window.scrollY
                  targetY = targetEl.getBoundingClientRect().top + currentScrollY
                }
              } else {
                const currentScrollY = lenisRef.current?.scroll ?? window.scrollY
                targetY = targetEl.getBoundingClientRect().top + currentScrollY
              }
            } else {
              // Mobile: direct bounding rect scroll top
              targetY = targetEl.getBoundingClientRect().top + window.scrollY
            }
          }

          // Push URL hash without triggering native browser instant jump
          window.history.pushState(null, '', href)

          // Smooth glide via Lenis or smooth scroll fallback
          if (lenisRef.current) {
            const currentY = lenisRef.current.scroll || window.scrollY
            const distance = Math.abs(targetY - currentY)
            // Pace smoothly: ~0.8s for nearby sections, up to ~1.4s across whole page
            const duration = Math.min(1.4, Math.max(0.8, 0.7 + distance / 5000))

            lenisRef.current.scrollTo(targetY, {
              duration,
              easing: (t: number) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
              force: true,
            })
          } else {
            window.scrollTo({
              top: targetY,
              behavior: 'smooth',
            })
          }
        }
      }
    }

    document.addEventListener('click', handleDocumentClick, true)
    return () => document.removeEventListener('click', handleDocumentClick, true)
  }, [])

  // Listen to browser Back/Forward navigation
  useEffect(() => {
    const onHashChange = () => {
      if (isTransitioningRef.current) return

      const nextRoute = resolveRoute()
      if (nextRoute === 'tickets') {
        trigger.current = null
        setRequest({})
      } else if (nextRoute === 'home' && route === 'tickets') {
        navigateToHome()
      } else if (nextRoute !== route || nextRoute === 'ticket') {
        setRoute(nextRoute)
        if (nextRoute === 'ticket') {
          setTicketCode(extractTicketCode())
        }
        window.scrollTo(0, 0)
      }
    }

    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [route])

  // Sync SEO metadata (title, description, robots, canonical, OG/Twitter) per active view
  useEffect(() => {
    const isPrivateRoute =
      route === 'ticket' ||
      route === 'scan' ||
      route === 'admin' ||
      route === 'recover' ||
      route === 'reset-password'

    const title =
      route === 'tickets'
        ? 'Official Event Tickets | Boxing Entertainment League (BEL)'
        : route === 'ticket'
          ? 'Your Official Pass | Boxing Entertainment League (BEL)'
          : route === 'scan'
            ? 'Gate Scanner | Boxing Entertainment League (BEL)'
            : route === 'admin'
              ? 'Admin Dashboard | Boxing Entertainment League (BEL)'
              : route === 'recover'
                ? 'Recover Your Passes | Boxing Entertainment League (BEL)'
                : route === 'reset-password'
                  ? 'Reset Password | Boxing Entertainment League (BEL)'
                  : 'Boxing Entertainment League (BEL) | Official Website'
    const description =
      route === 'tickets'
        ? 'Book official passes for Boxing Entertainment League (BEL) Season 1 events — Inauguration, 6-City Selection Tour, and Grand Finale.'
        : "Boxing Entertainment League (BEL) is India's team-based professional boxing entertainment league featuring 6 city franchises across Tamil Nadu — Chennai Captains, Kovai Kings, Madurai Mavericks, Trichy Titans, Salem Soldiers, and Kumari Knights."
    const canonicalUrl =
      route === 'tickets'
        ? 'https://www.belofficial.in/tickets'
        : 'https://www.belofficial.in/'

    document.title = title

    const setMeta = (selector: string, content: string) => {
      const el = document.querySelector(selector)
      if (el) el.setAttribute('content', content)
    }

    setMeta('meta[name="description"]', description)
    setMeta('meta[name="robots"]', isPrivateRoute ? 'noindex, nofollow' : 'index, follow')
    setMeta('meta[property="og:title"]', title)
    setMeta('meta[property="og:description"]', description)
    setMeta('meta[property="og:url"]', canonicalUrl)
    setMeta('meta[name="twitter:title"]', title)
    setMeta('meta[name="twitter:description"]', description)

    const canonicalEl = document.querySelector('link[rel="canonical"]')
    if (canonicalEl && !isPrivateRoute) {
      canonicalEl.setAttribute('href', canonicalUrl)
    }
  }, [route])

  // Animate only after intersection. Sections are visible by default, even without an observer.
  useEffect(() => {
    if (route !== 'home' || !('IntersectionObserver' in window)) return
    const mobile = window.matchMedia('(max-width: 1023px) and (prefers-reduced-motion: no-preference)')
    if (!mobile.matches) return
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue
        observer.unobserve(entry.target)
        if (mobile.matches) entry.target.classList.add('bel-section-enter')
      }
    })
    document.querySelectorAll('.stack > .panel:not(#top)').forEach((panel) => observer.observe(panel))
    return () => observer.disconnect()
  }, [route])

  // Smooth scroll with Lenis on desktop (native momentum scroll on mobile for top performance)
  useEffect(() => {
    if (route !== 'home') return

    // On mobile screens (< 1024px), native browser inertial momentum scroll provides buttery 120Hz/60Hz touch scrolling without GPU thread hitching
    if (window.innerWidth < 1024) return

    const lenis = new Lenis({
      duration: 0.95,
      easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
      orientation: 'vertical',
      smoothWheel: true,
    })

    lenisRef.current = lenis
    ;(window as unknown as { __lenis__: typeof lenis }).__lenis__ = lenis

    lenis.on('scroll', ScrollTrigger.update)
    const tickerCb = (time: number) => lenis.raf(time * 1000)
    gsap.ticker.add(tickerCb)
    gsap.ticker.lagSmoothing(500, 33)

    return () => {
      gsap.ticker.remove(tickerCb)
      lenis.destroy()
      lenisRef.current = null
      ;(window as unknown as { __lenis__?: unknown }).__lenis__ = undefined
    }
  }, [route])

  return (
    <>
      <RoundSignalTransition ref={transitionRef} />
      <dialog
        ref={dialog}
        aria-labelledby="sales-title"
        aria-describedby="sales-date"
        data-lenis-prevent=""
        onClose={() => {
          const previous = trigger.current
          trigger.current = null
          const fallback = document.querySelector<HTMLElement>('button[aria-label="Open navigation menu"], #top a')
          if (previous?.isConnected && !previous.closest('[aria-hidden="true"]')) previous.focus()
          else if (document.activeElement === document.body) fallback?.focus({ preventScroll: true })
        }}
        className="bel-sales-dialog fixed inset-0 m-auto max-h-[90dvh] w-[min(92vw,30rem)] overflow-y-auto overscroll-contain border border-[#C5A15A]/70 bg-[#0B0B0A] p-0 text-center text-[#F2E9D7] shadow-2xl backdrop:bg-black/80 backdrop:backdrop-blur-sm"
      >
        <div className="border-t-4 border-[#C5A15A] px-6 py-9 sm:px-10 sm:py-12">
          <div className="flex items-center justify-center gap-3 font-heading text-xs font-bold uppercase tracking-[0.18em] text-[#E2C37E]">
            <span className="h-px w-7 bg-[#C5A15A]" />
            Tickets opening soon
            <span className="h-px w-7 bg-[#C5A15A]" />
          </div>
          <h2 id="sales-title" className="mt-6 font-display text-[clamp(1.9rem,10vw,3.25rem)] leading-[0.96]">
            THE COUNTDOWN <span className="block text-[#E2C37E]">IS ON.</span>
          </h2>
          <p id="sales-date" className="mt-5 font-body text-base leading-relaxed">
            Tickets go live on <strong>January 1 at 12:00 AM IST.</strong>{' '}
            <span className="block">Get ready to be ringside.</span>
          </p>
          <form method="dialog" className="mt-7">
            <button className="min-h-12 w-full cursor-pointer bg-[#C5A15A] font-heading text-sm font-bold uppercase tracking-[0.16em] text-[#0B0B0A] hover:bg-[#E2C37E] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-white">
              Close
            </button>
          </form>
          <a
            href="/recover"
            className="mt-2 inline-flex min-h-11 items-center font-body text-sm text-[#E2C37E] underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
          >
            Recover an existing pass
          </a>
        </div>
      </dialog>
      {route === 'tickets' ? (
        <TicketsPage onNavigateHome={navigateToHome} onSalesClosed={showClosed} />
      ) : route === 'ticket' ? (
        <TicketPage code={ticketCode} onNavigateHome={navigateToHome} />
      ) : route === 'scan' ? (
        <Suspense
          fallback={
            <div className="min-h-screen bg-[#0B0B0A] text-[#F2E9D7] flex items-center justify-center font-heading text-sm font-bold uppercase tracking-[0.2em]">
              Loading Gate Scanner…
            </div>
          }
        >
          <ScanPage onNavigateHome={navigateToHome} />
        </Suspense>
      ) : route === 'admin' ? (
        <Suspense
          fallback={
            <div className="min-h-screen bg-[#0B0B0A] text-[#F2E9D7] flex items-center justify-center font-heading text-sm font-bold uppercase tracking-[0.2em]">
              Loading Admin Dashboard…
            </div>
          }
        >
          <AdminPage onNavigateHome={navigateToHome} />
        </Suspense>
      ) : route === 'recover' ? (
        <Suspense
          fallback={
            <div className="min-h-screen bg-[#0B0B0A] text-[#F2E9D7] flex items-center justify-center font-heading text-sm font-bold uppercase tracking-[0.2em]">
              Loading Pass Recovery…
            </div>
          }
        >
          <RecoverPage onNavigateHome={navigateToHome} />
        </Suspense>
      ) : route === 'reset-password' ? (
        <Suspense
          fallback={
            <div className="min-h-screen bg-[#0B0B0A] text-[#F2E9D7] flex items-center justify-center font-heading text-sm font-bold uppercase tracking-[0.2em]">
              Loading Password Reset…
            </div>
          }
        >
          <ResetPasswordPage onNavigateHome={navigateToHome} />
        </Suspense>
      ) : (
        <div className="relative min-h-screen bg-[#0B0B0A] text-[#F2E9D7] selection:bg-[#C5A15A] selection:text-[#0B0B0A]">
          <Navbar />
          <main className="stack">
            <Hero />
            <About />
            <Teams />
            <UpcomingEvents />
            <Tickets />
            <Sponsorship />
            <Contact />
            <Footer />
          </main>
        </div>
      )}
    </>
  )
}
