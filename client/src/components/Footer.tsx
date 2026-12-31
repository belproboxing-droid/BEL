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

export default function Footer() {
  const scrollToTop = () => {
    const lenis = (window as unknown as {
      __lenis__?: { scrollTo: (target: number, opts?: { duration?: number; easing?: (t: number) => number; force?: boolean }) => void }
    }).__lenis__
    if (lenis) {
      lenis.scrollTo(0, {
        duration: 1.0,
        easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
        force: true,
      })
    } else {
      window.scrollTo({ top: 0, behavior: 'smooth' })
    }
  }

  return (
    <footer className="bel-footer-bar relative z-[8] w-full overflow-clip text-[#F2E9D7] py-10 sm:py-11">
      <div className="mx-auto max-w-[1440px] px-4 sm:px-8 lg:px-10 xl:px-14">
        {/* Main Bar: 3-zone grid matching Navbar */}
        <div className="grid grid-cols-1 md:grid-cols-[1fr_auto_1fr] items-center gap-6 pb-8 border-b border-white/10">
          {/* Leading: Clean BEL Official Emblem */}
          <div className="flex justify-center md:justify-start">
            <a
              href="#top"
              className="inline-flex items-center group shrink-0"
              aria-label="Boxing Entertainment League"
            >
              <img
                src={belLogo}
                alt="BEL Official Emblem"
                className="h-11 sm:h-12 w-auto object-contain transition-transform duration-200 group-hover:scale-105 filter drop-shadow-[0_2px_10px_rgba(197,161,90,0.35)]"
              />
            </a>
          </div>

          {/* Center: True-Centered Navigation Links matching Navbar font & underline */}
          <ul className="flex flex-wrap items-center justify-center gap-x-6 lg:gap-x-8 gap-y-2 justify-self-center">
            {links.map((link) => (
              <li key={link.href}>
                <a href={link.href} className="bel-footer-link">
                  {link.label}
                </a>
              </li>
            ))}
          </ul>

          {/* Trailing: Back to Top action (chamfered button matching site CTAs) */}
          <div className="flex justify-center md:justify-end">
            <button
              type="button"
              onClick={scrollToTop}
              className="bel-btn-black group inline-flex items-center gap-2 ps-4 pe-3.5 py-2 cursor-pointer whitespace-nowrap"
            >
              <span className="bel-nav-font text-[11px] font-semibold tracking-[0.12em] uppercase leading-none">
                Back to top
              </span>
              <span
                aria-hidden="true"
                className="text-[11px] leading-none transition-transform duration-200 group-hover:-translate-y-0.5"
              >
                ↑
              </span>
            </button>
          </div>
        </div>

        {/* Bottom Metadata Row */}
        <div className="pt-6 grid grid-cols-1 lg:grid-cols-[1fr_auto_1fr] items-center gap-4 text-center lg:text-start">
          <p className="bel-nav-meta text-xs text-[#A7A095] leading-normal">
            Boxing Entertainment <span className="whitespace-nowrap">League<span
              aria-label="Trademark"
              role="img"
              className="ml-1 inline-flex size-4 items-center justify-center rounded-full border border-current align-middle text-[8px] font-semibold leading-none"
            >TM</span></span>{' '}
            2027. All Rights Reserved.
          </p>

          <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2">
            <a
              href="https://www.instagram.com/belproboxing"
              target="_blank"
              rel="noopener noreferrer"
              className="bel-nav-font inline-flex items-center gap-1 text-[10.5px] font-semibold tracking-[0.12em] text-[#C5A15A] hover:text-[#F2E9D7] transition-colors uppercase whitespace-nowrap"
            >
              <span>Instagram</span>
              <span aria-hidden="true" className="text-[9.5px]">↗</span>
            </a>
            <span className="h-3 w-px bg-white/12" aria-hidden="true" />
            <a
              href="https://youtube.com/@belproboxing"
              target="_blank"
              rel="noopener noreferrer"
              className="bel-nav-font inline-flex items-center gap-1 text-[10.5px] font-semibold tracking-[0.12em] text-[#C5A15A] hover:text-[#F2E9D7] transition-colors uppercase whitespace-nowrap"
            >
              <span>YouTube</span>
              <span aria-hidden="true" className="text-[9.5px]">↗</span>
            </a>
            <span className="h-3 w-px bg-white/12" aria-hidden="true" />
            <a
              href="https://www.indianboxingcouncil.com/"
              target="_blank"
              rel="noopener noreferrer"
              className="bel-nav-partner inline-flex items-center gap-1.5 group whitespace-nowrap opacity-90 hover:opacity-100"
            >
              <img
                src={ibcLogo}
                alt="Indian Boxing Council"
                className="h-5 w-5 rounded-full object-contain bg-white p-[0.5px] ring-1 ring-[#C5A15A]/45 shrink-0"
              />
              <span className="bel-nav-meta text-[11px] font-medium text-[#A7A095] group-hover:text-[#F2E9D7] transition-colors">
                Official Partner <strong className="bel-nav-font text-[10px] tracking-[0.08em] text-[#F2E9D7] uppercase">IBC</strong> ↗
              </span>
            </a>
          </div>

          <p className="bel-nav-meta text-xs text-[#C5A15A]/80 lg:text-end leading-normal">
            More than a sport. A stronger tomorrow.
          </p>
        </div>
      </div>
    </footer>
  )
}
