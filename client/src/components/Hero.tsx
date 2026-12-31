import ringHeroDesktop from '../assets/images/hero-ring-fight.webp'
import ringHeroMobile from '../assets/images/boxing-mobile.webp'

export default function Hero() {
  return (
    <section
      id="top"
      className="panel relative flex flex-col justify-start sm:justify-end w-full overflow-hidden bg-[#0B0B0A] [isolation:isolate] sm:min-h-[100dvh] pt-[clamp(104px,14svh,124px)] sm:pt-28 pb-12 sm:pb-12 lg:pb-14"
      style={{ '--bg': '#0B0B0A' } as React.CSSProperties}
    >
      <style>{`
        @keyframes bel-hero-bg-reveal {
          0% {
            opacity: 0;
            transform: scale(1.06);
          }
          100% {
            opacity: 1;
            transform: scale(1);
          }
        }
        @keyframes bel-hero-rise {
          0% {
            opacity: 0;
            transform: translateY(16px);
          }
          100% {
            opacity: 1;
            transform: translateY(0);
          }
        }
        .bel-hero-bg {
          animation: bel-hero-bg-reveal 1.4s cubic-bezier(0.22, 1, 0.36, 1) both;
          will-change: transform, opacity;
        }
        .bel-hero-stagger-1 {
          animation: bel-hero-rise 0.75s cubic-bezier(0.22, 1, 0.36, 1) 0.1s both;
        }
        .bel-hero-stagger-2 {
          animation: bel-hero-rise 0.85s cubic-bezier(0.22, 1, 0.36, 1) 0.2s both;
        }
        .bel-hero-stagger-3 {
          animation: bel-hero-rise 0.8s cubic-bezier(0.22, 1, 0.36, 1) 0.34s both;
        }
        .bel-hero-stagger-4 {
          animation: bel-hero-rise 0.8s cubic-bezier(0.22, 1, 0.36, 1) 0.44s both;
        }
        .bel-hero-stagger-5 {
          animation: bel-hero-rise 0.9s cubic-bezier(0.22, 1, 0.36, 1) 0.5s both;
        }
        @media (prefers-reduced-motion: reduce) {
          .bel-hero-bg,
          .bel-hero-stagger-1,
          .bel-hero-stagger-2,
          .bel-hero-stagger-3,
          .bel-hero-stagger-4,
          .bel-hero-stagger-5 {
            animation: none !important;
            opacity: 1 !important;
            transform: none !important;
          }
        }
      `}</style>

      {/*
        Mobile Hero Background Photo (<= 600px / < sm):
        Full-viewport 9:16 portrait composition (boxing-mobile.webp) with upper/lower dark zones for text & CTAs.
      */}
      <div className="bel-hero-bg absolute inset-0 sm:hidden bg-[#0B0B0A] overflow-hidden">
        <picture className="block w-full h-full">
          <source media="(max-width: 600px)" srcSet={ringHeroMobile} />
          <img
            src={ringHeroDesktop}
            alt="Overhead view of two boxers fighting in a ring"
            fetchPriority="high"
            decoding="async"
            className="block w-full h-full object-cover object-center [image-rendering:auto]"
            style={{
              filter: 'contrast(1.08) brightness(0.94) saturate(0.92) sepia(0.05)',
            }}
          />
        </picture>
        {/* Warm Arena Rig Spotlight Glow over the center ring */}
        <div
          className="pointer-events-none absolute inset-0 mix-blend-soft-light"
          style={{
            background:
              'radial-gradient(ellipse 68% 40% at 50% 56%, rgba(197,161,90,0.16) 0%, transparent 75%)',
          }}
        />
        {/* Controlled Top & Bottom Scrims: keeps text & CTAs crisp while leaving both fighters bright */}
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            background: `
              radial-gradient(ellipse 92% 52% at 50% 56%, transparent 46%, rgba(11,11,10,0.45) 84%, rgba(11,11,10,0.78) 100%),
              linear-gradient(180deg, rgba(11,11,10,0.78) 0%, rgba(11,11,10,0.48) 22%, transparent 38%, transparent 72%, rgba(11,11,10,0.68) 88%, #0B0B0A 100%)
            `,
          }}
        />
      </div>

      {/*
        Desktop Hero Background Photo (>= sm):
        Panoramic ring photograph with cinematic colour grading.
      */}
      <img
        src={ringHeroDesktop}
        alt="Overhead view of two boxers fighting in a ring"
        fetchPriority="high"
        decoding="async"
        className="bel-hero-bg absolute inset-0 hidden sm:block w-full h-full bg-[#0B0B0A] object-cover object-[62%_center] md:object-[58%_center] lg:object-center [image-rendering:auto]"
        style={{
          filter: 'contrast(1.1) brightness(0.9) saturate(0.88) sepia(0.07)',
        }}
      />

      {/* Desktop Warm Arena Rig Spotlight Glow */}
      <div
        className="pointer-events-none absolute inset-0 hidden sm:block mix-blend-soft-light"
        style={{
          background:
            'radial-gradient(ellipse 46% 42% at 56% 40%, rgba(197,161,90,0.16) 0%, rgba(197,161,90,0.05) 48%, transparent 78%)',
        }}
      />

      {/* Desktop Scrim: Left-weighted directional shadow, edge vignette, and bottom transition */}
      <div
        className="pointer-events-none absolute inset-0 hidden sm:block"
        style={{
          background: `
            radial-gradient(ellipse 84% 76% at 54% 44%, transparent 42%, rgba(11,11,10,0.4) 76%, rgba(11,11,10,0.82) 100%),
            linear-gradient(180deg, rgba(11,11,10,0.72) 0%, rgba(11,11,10,0.22) 14%, transparent 28%, transparent 56%, rgba(11,11,10,0.42) 76%, rgba(11,11,10,0.88) 92%, #0B0B0A 100%),
            linear-gradient(to right, rgba(11,11,10,0.88) 0%, rgba(11,11,10,0.62) 22%, rgba(11,11,10,0.22) 42%, transparent 56%, transparent 72%, rgba(11,11,10,0.62) 100%)
          `,
        }}
      />

      {/* Subtle 35mm Cinema Grain Overlay */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-[0.035] mix-blend-overlay"
        style={{
          backgroundImage: `url("data:image/svg+xml,%3Csvg viewBox='0 0 200 200' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='3' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E")`,
          backgroundSize: '180px 180px',
        }}
      />

      {/* Hero Content Area */}
      <div className="relative z-10 w-full">
        <div className="mx-auto max-w-[1440px] w-full px-5 sm:px-10 lg:px-16 flex flex-col lg:flex-row lg:items-end lg:justify-between gap-6 sm:gap-10">
          {/* Left Column: Stacked Tag, Giant BOXING LEAGUE, Subhead, (Mobile Ring Window), 2 CTAs */}
          <div className="max-w-2xl w-full">
            <div>
              {/* Official BEL League Tag */}
              <div className="bel-hero-stagger-1 mb-3 sm:mb-4">
                <div className="font-heading text-[11px] font-semibold tracking-[0.32em] text-[#A7A095] uppercase leading-tight">
                  <span>BOXING</span>
                  <br />
                  <span>ENTERTAINMENT</span>
                  <br />
                  <span className="text-[#C5A15A]">LEAGUE</span>
                </div>
              </div>

              {/* Giant Display Headline: CHAMPIONS in Ivory, RISE in Antique Gold */}
              <h1 className="bel-hero-stagger-2 font-display leading-[0.86] sm:leading-[0.85] tracking-[0.01em]">
                <span className="block text-[min(15vw,5rem)] sm:text-7xl md:text-8xl lg:text-[7rem] xl:text-[8rem] text-[#F2E9D7] uppercase drop-shadow-[0_6px_28px_rgba(0,0,0,0.95)]">
                  CHAMPIONS
                </span>
                <span className="block text-[min(15vw,5rem)] sm:text-7xl md:text-8xl lg:text-[7rem] xl:text-[8rem] text-[#C5A15A] uppercase drop-shadow-[0_6px_30px_rgba(197,161,90,0.38)]">
                  RISE
                </span>
              </h1>

              {/* Subhead matching approved hook lines */}
              <div className="bel-hero-stagger-3 mt-3 sm:mt-4">
                <p className="font-body text-[15px] sm:text-sm text-[#E5DEC9] sm:text-[#A7A095] font-light tracking-[0.02em] leading-snug">
                  If cricket has IPL, boxing deserves BEL.
                </p>
              </div>
            </div>

            {/* Mobile Open Ring Window: preserves unobstructed view of both fighters before CTAs */}
            <div className="h-[clamp(245px,33svh,295px)] sm:hidden" aria-hidden="true" />

            {/* Two Action CTAs: Solid Gold and Bordered Dark */}
            <div className="bel-hero-stagger-4 mt-2 sm:mt-7 flex flex-wrap items-center gap-3 sm:gap-4">
              <a
                href="#/tickets"
                className="bel-btn-gold group inline-flex items-center gap-2.5 sm:gap-3 px-5 sm:px-7 py-2.5 sm:py-3 font-heading text-[11px] sm:text-xs tracking-[0.24em] font-semibold uppercase"
              >
                <span>GET TICKETS</span>
                <span className="transition-transform duration-300 group-hover:translate-x-1">→</span>
              </a>

              <a
                href="#about"
                className="bel-btn-black inline-flex items-center gap-2.5 sm:gap-3 px-5 sm:px-7 py-2.5 sm:py-3 font-heading text-[11px] sm:text-xs tracking-[0.24em] font-semibold uppercase"
              >
                <span>LEARN MORE</span>
              </a>
            </div>
          </div>

          {/* Right Column: Top Hierarchy + Lower Accent Box matching template */}
          <div className="bel-hero-stagger-5 hidden lg:flex flex-col items-end text-right space-y-12 pb-2">
            {/* Top Vertical Hierarchy */}
            <div className="space-y-3 font-heading text-xs tracking-[0.3em] text-[#A7A095] uppercase">
              <p className="hover:text-[#F2E9D7] transition-colors">FIGHTERS</p>
              <p className="hover:text-[#F2E9D7] transition-colors">TEAMS</p>
              <p className="hover:text-[#F2E9D7] transition-colors">FANS</p>
              <p className="text-[#F2E9D7] font-semibold">A HIGHER STANDARD</p>
            </div>

            {/* Lower Right Open Editorial Motto */}
            <div className="bel-ledger-trail py-3.5 pr-4 pl-8 text-right font-heading text-[11px] tracking-[0.26em] text-[#A7A095] uppercase leading-relaxed">
              <p>BRAVER</p>
              <p>PEOPLE</p>
              <p className="text-[#F2E9D7]">BRIGHTER</p>
              <p className="text-[#C5A15A] font-semibold">TOMORROWS</p>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
