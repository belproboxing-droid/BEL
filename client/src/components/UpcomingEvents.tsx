import { useEffect, useRef, useState } from 'react'
import { gsap } from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import PunchAnimation from './PunchAnimation'
import { ScrollTypeSection, ScrollTypeText } from './ScrollTypeReveal'
import belLogo from '../assets/images/bel-logo.webp'
import chennaiLogo from '../assets/images/ChennaiCaptains.webp'
import kovaiLogo from '../assets/images/KovaiKings.webp'
import salemLogo from '../assets/images/SalemSoilders.webp'
import maduraiLogo from '../assets/images/MaduraiMavericks.webp'
import kumariLogo from '../assets/images/KumariKnights.webp'
import trichyLogo from '../assets/images/TrichyTitans.webp'
import './FlipCalendar.css'

gsap.registerPlugin(ScrollTrigger)

const cities = [
  { city: 'CHENNAI', franchise: 'CAPTAINS', date: 'MAR 06', logo: chennaiLogo, team: 'Chennai Captains' },
  { city: 'COIMBATORE', franchise: 'KINGS', date: 'APR 03 · CHENNAI', logo: kovaiLogo, team: 'Kovai Kings' },
  { city: 'MADURAI', franchise: 'MAVERICKS', date: 'MAY 01', logo: maduraiLogo, team: 'Madurai Mavericks' },
  { city: 'TRICHY', franchise: 'TITANS', date: 'JUN 12', logo: trichyLogo, team: 'Trichy Titans' },
  { city: 'SALEM', franchise: 'SOLDIERS', date: 'JUL 03', logo: salemLogo, team: 'Salem Soldiers' },
  { city: 'KANYAKUMARI', franchise: 'KNIGHTS', date: 'JUL 24', logo: kumariLogo, team: 'Kumari Knights' },
]

const season1QuickLinks = [
  { id: 'launch', label: 'Inauguration', date: 'FEB 06' },
  { id: 'selection', label: 'Selection Tour', date: 'MAR 06–JUL 24' },
  { id: 'finale', label: 'Grand Finale', date: 'AUG 15', gold: true },
]

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]

const WD = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT']
const EV_KEY = 'bel_flipcal_events_v3'

type EventsMap = Record<string, string[]>

function keyFor(y: number, m: number, d: number): string {
  return `${y}-${m}-${d}`
}

function buildDefaultEvents(): EventsMap {
  const map: EventsMap = {}

  // Season 1 Dates (months are 0-indexed: 1=Feb, 2=Mar, 3=Apr, 4=May, 5=Jun, 6=Jul, 7=Aug)
  map[keyFor(2027, 1, 6)] = ['S1: BEL Launch / Inauguration — YMCA, Chennai']
  map[keyFor(2027, 2, 6)] = ['S1: Chennai Selection — YMCA, Chennai']
  map[keyFor(2027, 3, 3)] = ['S1: Coimbatore Selection (Chennai)']
  map[keyFor(2027, 4, 1)] = ['S1: Madurai Selection — Anna Stadium, Madurai']
  map[keyFor(2027, 5, 12)] = ['S1: Trichy Selection — YMCA, Trichy']
  map[keyFor(2027, 6, 3)] = ['S1: Salem Selection — Mahatma Gandhi Stadium, Salem']
  map[keyFor(2027, 6, 24)] = ['S1: Kumari Selection — Anna Stadium, Nagercoil, Kanyakumari']
  map[keyFor(2027, 7, 15)] = ['S1: Grand Finale — Jawaharlal Nehru Indoor Stadium, Chennai']

  return map
}

const MONTH_EVENTS: Record<string, string> = {
  '2027-1': 'INAUGURATION',
  '2027-2': 'SELECTION TOUR',
  '2027-3': 'SELECTION TOUR',
  '2027-4': 'SELECTION TOUR',
  '2027-5': 'SELECTION TOUR',
  '2027-6': 'SELECTION TOUR',
  '2027-7': 'GRAND FINALE',
}

const SELECTION_PLACES: Record<string, string> = {
  '2027-2-6': 'CHENNAI',
  '2027-3-3': 'COIMBATORE',
  '2027-4-1': 'MADURAI',
  '2027-5-12': 'TRICHY',
  '2027-6-3': 'SALEM',
  '2027-6-24': 'KUMARI',
}

function loadInitialEvents(): EventsMap {
  const defaults = buildDefaultEvents()
  try {
    const raw = localStorage.getItem(EV_KEY)
    if (!raw) return defaults
    const stored = JSON.parse(raw) as EventsMap
    return { ...defaults, ...stored }
  } catch {
    return defaults
  }
}

interface FaceData {
  y: number
  m: number
}

export default function UpcomingEvents() {
  const sectionRef = useRef<HTMLElement>(null)
  const [events] = useState<EventsMap>(() => loadInitialEvents())
  const [view, setView] = useState<FaceData>({ y: 2027, m: 1 })
  const [rotation, setRotation] = useState(0)
  const [faceA, setFaceA] = useState<FaceData>({ y: 2027, m: 1 })
  const [faceB, setFaceB] = useState<FaceData>({ y: 2027, m: 1 })
  const [panelOpen, setPanelOpen] = useState(false)
  const [curKey, setCurKey] = useState<string | null>(null)
  const [selectedDateLabel, setSelectedDateLabel] = useState('—')
  const closeTimerRef = useRef<number | null>(null)
  const calendarColumnRef = useRef<HTMLDivElement>(null)

  const today = new Date()

  useEffect(() => {
    const sectionEl = sectionRef.current
    const calCol = calendarColumnRef.current
    if (!sectionEl || !calCol) return

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

    const monitors = calCol.querySelectorAll('.cal-monitor-el')
    const syncEls = calCol.querySelectorAll('.cal-sync-el')

    gsap.set(monitors, { y: 90, opacity: 0, scale: 0.96, willChange: 'transform, opacity' })
    gsap.set(syncEls, { y: 36, opacity: 0, willChange: 'transform, opacity' })

    const tl = gsap.timeline({ paused: true })
    tl.to(monitors, {
      y: 0,
      opacity: 1,
      scale: 1,
      duration: 0.78,
      ease: 'power3.out',
      clearProps: 'willChange',
    }).to(
      syncEls,
      {
        y: 0,
        opacity: 1,
        duration: 0.58,
        stagger: 0.05,
        ease: 'power3.out',
        clearProps: 'transform,willChange',
      },
      '-=0.58'
    )

    const st = ScrollTrigger.create({
      trigger: sectionEl,
      start: 'top 30%',
      toggleActions: 'play none none reverse',
      animation: tl,
    })

    return () => {
      st.kill()
      tl.kill()
    }
  }, [])

  useEffect(() => {
    return () => {
      if (closeTimerRef.current) window.clearTimeout(closeTimerRef.current)
    }
  }, [])

  useEffect(() => {
    try {
      localStorage.setItem(EV_KEY, JSON.stringify(events))
    } catch {
      // ignore storage errors
    }
  }, [events])

  const isFaceAVisible = Math.abs(Math.round(rotation / 180)) % 2 === 0

  const go = (dir: -1 | 1) => {
    cancelClose()
    let nm = view.m + dir
    let ny = view.y
    if (nm < 0) {
      nm = 11
      ny--
    } else if (nm > 11) {
      nm = 0
      ny++
    }

    if (isFaceAVisible) {
      setFaceB({ y: ny, m: nm })
    } else {
      setFaceA({ y: ny, m: nm })
    }
    setRotation((prev) => prev + dir * 180)
    setView({ y: ny, m: nm })
    setPanelOpen(false)
    setCurKey(null)
  }

  const jumpToMonth = (targetY: number, targetM: number) => {
    if (targetY === view.y && targetM === view.m) return
    cancelClose()
    const currentTotal = view.y * 12 + view.m
    const targetTotal = targetY * 12 + targetM
    const dir = targetTotal > currentTotal ? 1 : -1

    if (isFaceAVisible) {
      setFaceB({ y: targetY, m: targetM })
    } else {
      setFaceA({ y: targetY, m: targetM })
    }
    setRotation((prev) => prev + dir * 180)
    setView({ y: targetY, m: targetM })
    setPanelOpen(false)
    setCurKey(null)
  }

  const cancelClose = () => {
    if (closeTimerRef.current) {
      window.clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
  }

  const scheduleClose = () => {
    cancelClose()
    closeTimerRef.current = window.setTimeout(() => {
      setPanelOpen(false)
    }, 100)
  }

  const openPanel = (y: number, m: number, d: number) => {
    cancelClose()
    const k = keyFor(y, m, d)
    const dt = new Date(y, m, d)
    setCurKey(k)
    setSelectedDateLabel(`${MONTHS[m]} ${d}, ${y} — ${WD[dt.getDay()]}`)
    setPanelOpen(true)
  }

  const renderFaceContent = (y: number, m: number) => {
    const first = new Date(y, m, 1).getDay()
    const days = new Date(y, m + 1, 0).getDate()
    const totalCells = Math.ceil((first + days) / 7) * 7

    return (
      <>
        <span className="crop tl" />
        <span className="crop tr" />
        <span className="crop bl" />

        <div className="year">
          {y}
        </div>
        <div className="month-row">
          <div className="month">
            {MONTHS[m]}
          </div>
          {MONTH_EVENTS[`${y}-${m}`] && (
            <div className="month-event">{MONTH_EVENTS[`${y}-${m}`]}</div>
          )}
        </div>
        <div className="rule" />

        <div className="weekdays">
          {WD.map((w) => (
            <span key={w}>{w}</span>
          ))}
        </div>

        <div className="grid">
          {Array.from({ length: totalCells }).map((_, i) => {
            const dayNum = i - first + 1
            if (dayNum < 1 || dayNum > days) {
              return (
                <div key={`empty-${i}`} className="cell empty">
                  –
                </div>
              )
            }

            const isToday =
              y === today.getFullYear() &&
              m === today.getMonth() &&
              dayNum === today.getDate()
            const k = keyFor(y, m, dayNum)
            const isSelected = panelOpen && curKey === k
            const dayEvents = events[k] || []
            const hasEvents = dayEvents.length > 0
            const placeTag = SELECTION_PLACES[k]

            return (
              <div
                key={k}
                className={`cell${isToday ? ' today' : ''}${hasEvents ? ' has-event' : ''}${isSelected ? ' selected' : ''}`}
                onMouseEnter={() => openPanel(y, m, dayNum)}
                onMouseLeave={scheduleClose}
                onClick={() => openPanel(y, m, dayNum)}
              >
                <span className="num">
                  {dayNum}
                </span>
                {placeTag && <span className="place-tag">{placeTag}</span>}
                {hasEvents && <span className="dot" />}
              </div>
            )
          })}
        </div>

        <div className="redbar" />
      </>
    )
  }

  const currentList = curKey ? events[curKey] || [] : []

  const renderQuickTicketPills = (visibilityClass: string) => (
    <div className={`w-full max-w-[492px] grid-cols-1 sm:grid-cols-3 gap-2 ${visibilityClass}`}>
      {season1QuickLinks.map((item) => (
        <a
          key={item.id}
          href={`#/tickets?id=${item.id}`}
          className={`bel-cell group flex flex-col items-center justify-center text-center px-2.5 py-2 cursor-pointer ${
            item.gold
              ? 'bel-cell-gold text-[#E8C887]'
              : 'text-[#F2E9D7]'
          }`}
        >
          <span
            className={`font-heading text-[8px] font-bold tracking-[0.16em] uppercase ${
              item.gold ? 'text-[#E8C887]' : 'text-[#C5A15A]'
            }`}
          >
            {item.date}
          </span>
          <span className="font-heading text-[9.5px] font-semibold tracking-[0.12em] uppercase mt-0.5 leading-tight group-hover:text-[#E8CF96] transition-colors">
            {item.label}
          </span>
        </a>
      ))}
    </div>
  )

  return (
    <ScrollTypeSection
      id="events"
      sectionRef={sectionRef}
      className="panel relative min-h-screen overflow-clip bg-[#0B0B0A] text-[#F2E9D7] [isolation:isolate]"
      style={{ '--bg': '#0B0B0A' } as React.CSSProperties}
    >
      <PunchAnimation containerRef={sectionRef} />
      <div className="relative z-10 mx-auto w-full max-w-[1440px] flex flex-col justify-center min-h-screen px-5 sm:px-10 lg:px-16 py-6 lg:py-8">

        {/* Eyebrow */}
        <div className="flex items-center gap-2 mb-3">
          <img
            src={belLogo}
            alt="BEL"
            className="w-4 h-4 object-contain filter drop-shadow-[0_1px_4px_rgba(197,161,90,0.5)]"
          />
          <ScrollTypeText
            as="span"
            className="font-heading text-[10px] sm:text-xs font-semibold tracking-[.3em] text-[#C5A15A]"
            start={0.04}
            end={0.24}
          >
            EVENTS &amp; UPCOMING CALENDAR
          </ScrollTypeText>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center">

          {/* ══ LEFT COLUMN (Event Highlights + 6 Cities + Stats) ══ */}
          <div className="lg:col-span-6 flex flex-col gap-4">

            {/* Headline */}
            <div>
              <h2 className="font-display text-3xl sm:text-4xl lg:text-5xl leading-[.9] uppercase">
                <ScrollTypeText as="span" start={0.10} end={0.40}>
                  INAUGURATION
                </ScrollTypeText>
              </h2>
              <ScrollTypeText
                as="p"
                className="mt-1 font-heading text-[10px] sm:text-xs font-medium tracking-[.2em] text-[#C5A15A]"
                start={0.28}
                end={0.55}
              >
                FEB 06, 2027 · YMCA, CHENNAI
              </ScrollTypeText>
            </div>

            {/* 3-column connected ivory experience strip */}
            <div className="bel-band-ivory grid grid-cols-3 divide-x divide-[#0B0B0A]/15 text-[#0B0B0A]">
              {[
                ['VENUE', 'YMCA, CHENNAI', 'OFFICIAL VENUE'],
                ['EXHIBITION', 'BEL DEMO FIGHT', 'OFFICIAL BOUT'],
                ['EXPERIENCE', 'DJ, MUSIC & DANCE', 'LIVE PRODUCTION'],
              ].map(([label, value, sub]) => (
                <div
                  key={label}
                  className="p-2.5 text-center flex flex-col justify-between gap-1 min-w-0"
                >
                  <span className="block font-heading text-[7.5px] tracking-[.16em] text-[#5A544C] uppercase">{label}</span>
                  <span className="block font-display text-[11px] sm:text-xs font-bold uppercase leading-tight">{value}</span>
                  <span className="block font-heading text-[7px] sm:text-[7.5px] tracking-wider text-[#8C6B37]">{sub}</span>
                </div>
              ))}
            </div>

            {/* CTAs + Tagline */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-3">
              <div className="flex items-center gap-2.5 flex-wrap">
                <a
                  href="#/tickets?id=launch"
                  className="bel-btn-gold group inline-flex items-center gap-2 px-4 py-2 font-heading text-[10.5px] font-semibold tracking-[0.2em] uppercase"
                >
                  <span>BOOK PASSES</span>
                  <span className="transition-transform duration-300 group-hover:translate-x-0.5">→</span>
                </a>
                <a
                  href="#/tickets?id=finale"
                  className="bel-btn-black inline-flex items-center gap-2 px-4 py-2 font-heading text-[10.5px] font-semibold tracking-[0.2em] uppercase"
                >
                  <span>FINALE PASSES</span>
                </a>
              </div>
              <p className="font-heading text-[8.5px] sm:text-[9px] tracking-[.16em] text-[#A7A095] uppercase">
                LIVE DEMO FIGHT · DJ, MUSIC &amp; DANCE
              </p>
            </div>

            {/* 6 Franchise Cities */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <ScrollTypeText
                  as="span"
                  className="font-heading text-[10px] sm:text-xs font-semibold tracking-[.26em] text-[#C5A15A] uppercase"
                  start={0.24}
                  end={0.55}
                >
                  SELECTION TOUR — 6 CITIES
                </ScrollTypeText>
                <span className="font-heading text-[8.5px] tracking-wider text-[#A7A095] uppercase shrink-0 ml-2">
                  2027
                </span>
              </div>

              <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                {cities.map((c) => (
                  <a
                    key={c.city}
                    href={`#/tickets?id=selection-${c.city.toLowerCase()}`}
                    className="bel-cell group flex flex-col items-center text-center gap-1 py-2.5 px-1 cursor-pointer min-w-0"
                  >
                    <div className="w-9 h-9 sm:w-10 sm:h-10 flex items-center justify-center shrink-0">
                      <img
                        src={c.logo}
                        alt={c.team}
                        className="w-full h-full object-contain group-hover:-translate-y-0.5 transition-transform duration-200"
                      />
                    </div>
                    <span className="font-heading text-[8px] sm:text-[9px] font-bold tracking-wider text-[#F2E9D7] group-hover:text-[#E2C37E] transition-colors leading-tight uppercase mt-0.5">
                      {c.city}
                    </span>
                    <span className="font-heading text-[7px] tracking-wider text-[#C5A15A]/80">
                      {c.date}
                    </span>
                  </a>
                ))}
              </div>
            </div>

            {/* Hook + Stat Strip */}
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-stretch pt-1">
              <div className="sm:col-span-6 bel-ledger-crimson p-3 flex flex-col justify-center">
                <span className="font-heading text-[10px] text-[#E2C37E] font-bold tracking-widest uppercase block">
                  ONE RING. SIX CITIES. A STRONGER TOMORROW.
                </span>
                <span className="font-body text-[10px] text-[#A7A095] block mt-0.5">
                  India&apos;s next big sports entertainment revolution.
                </span>
              </div>
              <div className="sm:col-span-6 grid grid-cols-3 gap-2">
                {[
                  { val: '3', label: 'EVENTS' },
                  { val: '6', label: 'CITIES' },
                  { val: 'AUG 15', label: 'FINALE' },
                ].map((s) => (
                  <div key={s.label} className="bel-cell bel-cell-hover text-center p-2 flex flex-col justify-center">
                    <div className="font-display text-sm sm:text-base font-bold text-[#C5A15A] leading-none tabular-nums">{s.val}</div>
                    <div className="mt-1 font-heading text-[7.5px] tracking-[.14em] text-[#A7A095] uppercase">{s.label}</div>
                  </div>
                ))}
              </div>
            </div>

            {/* Season 1 Quick Ticket Pills (Desktop Left Column) */}
            {renderQuickTicketPills('hidden lg:grid pt-1 max-w-none')}
          </div>

          {/* ══ RIGHT COLUMN (Interactive Flip Calendar + Season 1 & 2 Sync) ══ */}
          <div
            ref={calendarColumnRef}
            className="lg:col-span-6 flex flex-col items-center gap-3.5 lg:border-l lg:border-white/10 lg:pl-10"
          >

            {/* Calendar Header & Season Quick Jump */}
            <div className="w-full max-w-[416px] flex flex-wrap items-center justify-between gap-2">
              <ScrollTypeText
                as="span"
                className="font-heading text-[10px] sm:text-xs font-semibold tracking-[.26em] text-[#C5A15A] uppercase"
                start={0.30}
                end={0.60}
              >
                SEASON 1 CALENDAR
              </ScrollTypeText>

              <div className="cal-sync-el flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => jumpToMonth(2027, 1)}
                  className="px-2.5 py-1 font-heading text-[9px] font-semibold tracking-[0.16em] uppercase border transition-all cursor-pointer bg-[#C5A15A] text-[#0B0B0A] border-[#C5A15A]"
                >
                  SEASON 1 · FEB &apos;27
                </button>
              </div>
            </div>

            {/* Flip Calendar */}
            <div className="bel-flip-cal w-full">
              <div className="stage">
                <div className="unit">
                  <div className="frame-row">
                    <button
                      type="button"
                      className="nav-btn cal-sync-el"
                      id="prevBtn"
                      aria-label="Previous month"
                      onClick={() => go(-1)}
                    >
                      ‹
                    </button>
                    <div className="frame cal-monitor-el">
                      <div className="screen">
                        <div className="flip-card">
                          <div
                            className="flip-inner"
                            id="flipInner"
                            style={{ transform: `rotateX(${rotation}deg)` }}
                          >
                            <div
                              className="face front"
                              id="faceA"
                              aria-hidden={!isFaceAVisible}
                              style={{ pointerEvents: isFaceAVisible ? 'auto' : 'none' }}
                            >
                              {renderFaceContent(faceA.y, faceA.m)}
                            </div>
                            <div
                              className="face back"
                              id="faceB"
                              aria-hidden={isFaceAVisible}
                              style={{ pointerEvents: isFaceAVisible ? 'none' : 'auto' }}
                            >
                              {renderFaceContent(faceB.y, faceB.m)}
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      className="nav-btn cal-sync-el"
                      id="nextBtn"
                      aria-label="Next month"
                      onClick={() => go(1)}
                    >
                      ›
                    </button>
                  </div>
                  <div className="stand cal-monitor-el">
                    <div className="bar" />
                    <div className="base" />
                  </div>
                </div>

                <div
                  className={`events-panel${panelOpen ? ' open' : ''}`}
                  id="panel"
                  aria-live="polite"
                  onMouseEnter={cancelClose}
                  onMouseLeave={scheduleClose}
                >
                  {panelOpen ? (
                    <>
                      <div className="ep-head">
                        <div className="ep-date" id="epDate">
                          {selectedDateLabel}
                        </div>
                        <button
                          type="button"
                          className="ep-close"
                          id="epClose"
                          aria-label="Close"
                          onClick={() => setPanelOpen(false)}
                        >
                          ✕
                        </button>
                      </div>
                      <div className="ep-sub">EVENTS</div>
                      <ul className="ep-list" id="epList">
                        {currentList.length === 0 ? (
                          <div className="ep-empty">No events scheduled.</div>
                        ) : (
                          currentList.map((text, idx) => (
                            <li key={idx}>
                              <span className="ep-text">{text}</span>
                            </li>
                          ))
                        )}
                      </ul>
                    </>
                  ) : (
                    <div className="ep-idle">
                      <span className="ep-idle-label">Event Details</span>
                      <span className="ep-idle-hint">Hover or tap any date above to view event details.</span>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Season 1 Quick Ticket Pills (Mobile Below Calendar) */}
            {renderQuickTicketPills('grid lg:hidden pt-2')}

          </div>
        </div>
      </div>
    </ScrollTypeSection>
  )
}
