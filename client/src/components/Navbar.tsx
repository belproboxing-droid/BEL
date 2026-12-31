import { useEffect, useRef, useState } from 'react'
import belLogo from '../assets/images/bel-logo.webp'
import ibcLogo from '../assets/images/ibc-logo.webp'

const links = [
  { label: 'ABOUT', href: '#about' },
  { label: 'TEAMS', href: '#teams' },
  { label: 'EVENTS', href: '#events' },
  { label: 'TICKETS', href: '#/tickets' },
  { label: 'SPONSORS', href: '#sponsorship' },
  { label: 'CONTACT', href: '#contact' },
]

export default function Navbar() {
  const [mobileOpen, setMobileOpen] = useState(false)
  const [activeSection, setActiveSection] = useState<string>('')
  const toggleBtnRef = useRef<HTMLButtonElement>(null)
  const displacementRef = useRef<SVGFEDisplacementMapElement>(null)

  // Highlight active section in the center nav rail via IntersectionObserver (no scroll listeners)
  useEffect(() => {
    const ids = ['about', 'teams', 'events', 'sponsorship', 'contact']
    const els = ids
      .map((id) => document.getElementById(id))
      .filter((el): el is HTMLElement => Boolean(el))
    if (els.length === 0) return

    const io = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio)
        if (visible[0]?.target.id) {
          setActiveSection(`#${visible[0].target.id}`)
        }
      },
      { rootMargin: '-25% 0px -55% 0px', threshold: [0, 0.25, 0.5] }
    )

    els.forEach((el) => io.observe(el))
    return () => io.disconnect()
  }, [])

  // Lock background scroll & handle Escape key when mobile menu is open
  useEffect(() => {
    if (!mobileOpen) return

    const prevBodyOverflow = document.body.style.overflow
    const prevHtmlOverflow = document.documentElement.style.overflow
    document.body.style.overflow = 'hidden'
    document.documentElement.style.overflow = 'hidden'

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMobileOpen(false)
        toggleBtnRef.current?.focus()
      }
    }
    window.addEventListener('keydown', handleKeyDown)

    return () => {
      document.body.style.overflow = prevBodyOverflow
      document.documentElement.style.overflow = prevHtmlOverflow
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [mobileOpen])

  // Subtle liquid-edge displacement tween on the atmospheric curtain when opening
  useEffect(() => {
    const disp = displacementRef.current
    if (!disp) return

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reducedMotion || !mobileOpen) {
      disp.setAttribute('scale', '0')
      return
    }

    let rafId = 0
    const duration = 560
    const start = performance.now()

    const tick = (now: number) => {
      const elapsed = now - start
      const t = Math.min(elapsed / duration, 1)
      // Ease out cubic from 22 -> 0 for a brief, refined liquid-edge reveal
      const eased = 1 - Math.pow(1 - t, 3)
      const scale = (1 - eased) * 22
      disp.setAttribute('scale', scale.toFixed(2))
      if (t < 1) {
        rafId = requestAnimationFrame(tick)
      }
    }

    rafId = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(rafId)
  }, [mobileOpen])

  return (
    <header className="bel-nav-bar absolute md:fixed inset-x-0 top-0 z-[100] w-full">
      <style>{`
        @keyframes bel-nav-atmo-1 {
          0%, 100% { transform: translate3d(0, 0, 0) scale(1); }
          50% { transform: translate3d(-4%, 3%, 0) scale(1.08); }
        }
        @keyframes bel-nav-atmo-2 {
          0%, 100% { transform: translate3d(0, 0, 0) scale(1); }
          50% { transform: translate3d(5%, -4%, 0) scale(1.1); }
        }
        .bel-nav-overlay {
          clip-path: circle(0% at calc(100% - 2.4rem) 2.5rem);
          visibility: hidden;
          transition:
            clip-path 0.62s cubic-bezier(0.22, 1, 0.36, 1),
            visibility 0s linear 0.62s;
        }
        .bel-nav-overlay[data-open="true"] {
          clip-path: circle(155% at calc(100% - 2.4rem) 2.5rem);
          visibility: visible;
          transition:
            clip-path 0.68s cubic-bezier(0.22, 1, 0.36, 1),
            visibility 0s linear 0s;
        }
        .bel-nav-glow-1 {
          animation: bel-nav-atmo-1 11s ease-in-out infinite;
        }
        .bel-nav-glow-2 {
          animation: bel-nav-atmo-2 14s ease-in-out infinite;
        }
        @media (prefers-reduced-motion: reduce) {
          .bel-nav-overlay {
            transition: opacity 0.2s ease, visibility 0s linear 0.2s !important;
            clip-path: none !important;
            opacity: 0;
          }
          .bel-nav-overlay[data-open="true"] {
            transition: opacity 0.2s ease, visibility 0s linear 0s !important;
            opacity: 1;
          }
          .bel-nav-glow-1,
          .bel-nav-glow-2 {
            animation: none !important;
          }
        }
      `}</style>

      {/* Subtle SVG Liquid Displacement Filter (applied only to the atmospheric backdrop layer) */}
      <svg className="sr-only" aria-hidden="true" width="0" height="0">
        <defs>
          <filter id="bel-nav-liquid" x="-10%" y="-10%" width="120%" height="120%">
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.014 0.022"
              numOctaves="2"
              seed="7"
              result="noise"
            />
            <feDisplacementMap
              ref={displacementRef}
              in="SourceGraphic"
              in2="noise"
              scale="0"
              xChannelSelector="R"
              yChannelSelector="G"
            />
          </filter>
        </defs>
      </svg>

      <nav
        aria-label="Primary navigation"
        className="relative z-[120] mx-auto grid grid-cols-[1fr_auto] md:grid-cols-[1fr_auto_1fr] h-[68px] md:h-[76px] max-w-[1440px] items-center gap-4 lg:gap-6 px-4 sm:px-8 lg:px-10 xl:px-14"
      >
        {/* Zone 1 (Leading): Clean BEL Logo Only */}
        <div className="flex items-center justify-start min-w-0">
          <a
            href="#top"
            onClick={() => {
              setMobileOpen(false)
              setActiveSection('')
            }}
            className="inline-flex items-center group shrink-0"
            aria-label="Boxing Entertainment League"
          >
            <img
              src={belLogo}
              alt="Boxing Entertainment League Official Logo"
              className="h-9 sm:h-10 md:h-11 w-auto object-contain transition-transform duration-200 group-hover:scale-105 filter drop-shadow-[0_2px_10px_rgba(197,161,90,0.38)]"
            />
          </a>
        </div>

        {/* Zone 2 (Center): True-Centered Open Navigation Links */}
        <ul className="hidden md:flex items-stretch justify-center h-full gap-6 lg:gap-9 justify-self-center">
          {links.map((link) => {
            const isActive = activeSection === link.href
            return (
              <li key={link.href} className="flex items-stretch">
                <a
                  href={link.href}
                  data-active={isActive ? 'true' : undefined}
                  aria-current={isActive ? 'location' : undefined}
                  className="bel-nav-link px-1"
                >
                  {link.label}
                </a>
              </li>
            )
          })}
        </ul>

        {/* Zone 3 (Trailing): IBC Partner Link + Mobile Toggle */}
        <div className="flex items-center justify-end gap-3 shrink-0">
          {/* Indian Boxing Council (IBC) — Official Partner */}
          <a
            href="https://www.indianboxingcouncil.com/"
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Indian Boxing Council — Official Partner (opens in a new tab)"
            title="Official Partner — Indian Boxing Council"
            className="bel-nav-partner hidden sm:inline-flex items-center gap-2 group py-1 shrink-0 whitespace-nowrap opacity-90 hover:opacity-100"
          >
            <img
              src={ibcLogo}
              alt="Indian Boxing Council"
              className="h-8 w-8 md:h-9 md:w-9 rounded-full object-contain bg-white p-[1px] ring-1 ring-[#C5A15A]/45 shrink-0 transition-transform duration-200 group-hover:scale-105 group-hover:ring-[#E8CF96]"
            />
            <span className="hidden lg:flex flex-col leading-none">
              <span className="bel-nav-meta text-[10px] font-medium tracking-[0.03em] text-[#A7A095]">
                Official Partner
              </span>
              <span className="bel-nav-font text-[10.5px] font-bold tracking-[0.1em] text-[#F2E9D7] group-hover:text-[#E2C37E] transition-colors uppercase mt-0.5 inline-flex items-center gap-1">
                <span>IBC</span>
                <span aria-hidden="true" className="text-[9px] text-[#C5A15A] transition-transform duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5">
                  ↗
                </span>
              </span>
            </span>
          </a>

          {/* Mobile Hamburger-to-Close Morph Button */}
          <button
            ref={toggleBtnRef}
            type="button"
            onClick={() => setMobileOpen((prev) => !prev)}
            className="md:hidden relative flex items-center justify-center w-9 h-9 rounded-[5px] border border-[#C5A15A]/30 bg-[#0B0B0A]/85 text-[#F2E9D7] hover:border-[#C5A15A] hover:text-[#C5A15A] transition-colors duration-200 cursor-pointer shrink-0"
            aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-expanded={mobileOpen}
            aria-controls="bel-mobile-nav"
          >
            <span className="sr-only">{mobileOpen ? 'Close menu' : 'Open menu'}</span>
            <span className="relative flex flex-col items-center justify-center w-4 h-4">
              <span
                className={`absolute h-[1.5px] w-4 bg-current transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                  mobileOpen ? 'translate-y-0 rotate-45' : '-translate-y-[5px] rotate-0'
                }`}
              />
              <span
                className={`absolute h-[1.5px] w-4 bg-current transition-all duration-200 ease-out ${
                  mobileOpen ? 'opacity-0 scale-x-0' : 'opacity-100 scale-x-100'
                }`}
              />
              <span
                className={`absolute h-[1.5px] w-4 bg-current transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                  mobileOpen ? 'translate-y-0 -rotate-45' : 'translate-y-[5px] rotate-0'
                }`}
              />
            </span>
          </button>
        </div>
      </nav>

      {/* Full-Screen Cinematic Mobile Navigation Overlay */}
      <div
        id="bel-mobile-nav"
        role="dialog"
        aria-modal="true"
        aria-label="Mobile navigation"
        aria-hidden={!mobileOpen}
        data-open={mobileOpen}
        className={`bel-nav-overlay md:hidden fixed inset-0 z-[110] h-[100dvh] w-full bg-[#0B0B0A] overflow-y-auto ${
          mobileOpen ? 'pointer-events-auto' : 'pointer-events-none'
        }`}
      >
        {/* Atmospheric Curtain with subtle liquid displacement during reveal */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 overflow-hidden"
          style={{ filter: 'url(#bel-nav-liquid)' }}
        >
          <div className="absolute inset-0 bg-gradient-to-b from-[#191816]/90 via-[#0B0B0A] to-[#0B0B0A]" />
          <div
            className="bel-nav-glow-1 absolute -top-24 -right-24 w-[85vw] h-[85vw] rounded-full"
            style={{
              background:
                'radial-gradient(circle, rgba(197,161,90,0.16) 0%, rgba(197,161,90,0.04) 45%, transparent 72%)',
            }}
          />
          <div
            className="bel-nav-glow-2 absolute -bottom-24 -left-24 w-[80vw] h-[80vw] rounded-full"
            style={{
              background:
                'radial-gradient(circle, rgba(74,30,27,0.22) 0%, rgba(140,107,55,0.06) 45%, transparent 72%)',
            }}
          />
        </div>

        {/* Subtle 35mm Film Grain */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-[0.03] mix-blend-overlay"
          style={{
            backgroundImage: `url("data:image/svg+xml,%3Csvg viewBox='0 0 200 200' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='3' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E")`,
            backgroundSize: '180px 180px',
          }}
        />

        {/* Crisp Foreground Navigation Content */}
        <div className="relative z-10 flex min-h-full flex-col justify-between px-6 pt-28 pb-10">
          <div>
            <p
              className={`font-heading text-[10px] tracking-[0.34em] text-[#C5A15A] uppercase mb-6 transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                mobileOpen ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-3'
              }`}
              style={{ transitionDelay: mobileOpen ? '100ms' : '0ms' }}
            >
              NAVIGATION
            </p>

            <ul className="flex flex-col border-t border-white/10">
              {links.map((link, index) => (
                <li
                  key={link.href}
                  className={`border-b border-white/10 transition-[opacity,transform] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                    mobileOpen ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-4'
                  }`}
                  style={{ transitionDelay: mobileOpen ? `${140 + index * 55}ms` : '0ms' }}
                >
                  <a
                    href={link.href}
                    tabIndex={mobileOpen ? 0 : -1}
                    onClick={() => setMobileOpen(false)}
                    className="group flex items-baseline justify-between py-4 text-[#F2E9D7] active:text-[#C5A15A] hover:text-[#C5A15A] transition-colors duration-200"
                  >
                    <span className="flex items-baseline gap-4">
                      <span className="bel-nav-meta text-[11px] font-medium tracking-[0.14em] text-[#C5A15A]/80 tabular-nums">
                        {String(index + 1).padStart(2, '0')}
                      </span>
                      <span className="bel-nav-font text-[1.75rem] font-bold tracking-[0.02em] uppercase leading-none transition-transform duration-200 group-hover:translate-x-1.5">
                        {link.label}
                      </span>
                    </span>
                    <span className="bel-nav-font text-xs text-[#A7A095] group-hover:text-[#C5A15A] group-hover:translate-x-1 transition-[color,transform] duration-200">
                      →
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          </div>

          {/* Editorial Footer inside Menu */}
          <div
            className={`mt-8 flex flex-col gap-5 border-t border-[#C5A15A]/20 pt-5 transition-all duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
              mobileOpen ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-3'
            }`}
            style={{ transitionDelay: mobileOpen ? '480ms' : '0ms' }}
          >
            <a
              href="https://www.indianboxingcouncil.com/"
              target="_blank"
              rel="noopener noreferrer"
              tabIndex={mobileOpen ? 0 : -1}
              className="flex items-center gap-3 group"
            >
              <img
                src={ibcLogo}
                alt="Indian Boxing Council"
                className="h-9 w-9 rounded-full object-contain bg-white p-[1px] ring-1 ring-[#C5A15A]/45 shrink-0"
              />
              <span className="flex flex-col leading-tight">
                <span className="font-heading text-[9px] tracking-[0.22em] text-[#A7A095] uppercase">
                  Official Partner
                </span>
                <span className="font-heading text-xs font-semibold tracking-[0.14em] text-[#F2E9D7] group-hover:text-[#C5A15A] transition-colors uppercase">
                  Indian Boxing Council ↗
                </span>
              </span>
            </a>

            <div className="flex items-center justify-between gap-4">
              <div className="font-heading text-[10px] tracking-[0.28em] text-[#A7A095] uppercase leading-relaxed">
                <p className="text-[#F2E9D7]">BOXING ENTERTAINMENT LEAGUE</p>
                <p>A HIGHER STANDARD</p>
              </div>
              <a
                href="#/tickets"
                tabIndex={mobileOpen ? 0 : -1}
                onClick={() => setMobileOpen(false)}
                className="bel-btn-gold shrink-0 px-4 py-2 font-heading text-[10px] font-semibold tracking-[0.24em] uppercase"
              >
                <span>GET TICKETS</span>
              </a>
            </div>
          </div>
        </div>
      </div>
    </header>
  )
}
