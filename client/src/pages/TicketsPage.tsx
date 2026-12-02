import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from 'react'
import {
  ApiError,
  api,
  clearCheckoutSession,
  createOrderPoller,
  openRazorpay,
  parseCheckoutReturn,
  readCheckoutSession,
  resolveCheckoutCredentials,
  saveCheckoutSession,
  type EventDto,
  type StoredCheckout,
  type TicketType,
} from '../lib/api'
import grandLaunchFightBg from '../assets/images/grand-launch-fight.webp'
import partyBg from '../assets/images/new-year-party.webp'
import trainingBg from '../assets/images/training-sparring.webp'
import ticketsBg from '../assets/images/tickets-arena-bg.webp'
import finaleFightBg from '../assets/images/finale-fight.webp'
import belLogo from '../assets/images/bel-logo.webp'

// Franchise Logos for 6 Selection Tour Subtickets
import chennaiLogo from '../assets/images/ChennaiCaptains.webp'
import maduraiLogo from '../assets/images/MaduraiMavericks.webp'
import trichyLogo from '../assets/images/TrichyTitans.webp'
import salemLogo from '../assets/images/SalemSoilders.webp'
import kumariLogo from '../assets/images/KumariKnights.webp'
import kovaiLogo from '../assets/images/KovaiKings.webp'

// City Background Images for Selection Tour Subtickets
import chennaiBg from '../assets/images/Chennai.webp'
import maduraiBg from '../assets/images/Madurai.webp'
import trichyBg from '../assets/images/Trichy.webp'
import salemBg from '../assets/images/Salem.webp'
import kanyakumariBg from '../assets/images/Kanyakumari.webp'
import coimbatoreBg from '../assets/images/Coimbatore.webp'

export type Season = 1 | 2

export interface TicketData {
  id: string
  name: string
  originalPrice: string
  discountPrice: string
  priceSuffix?: string
  badgeLabel: string
  description: string
  brand: string
  brandSub: string
  badge: string
  eyebrow: string
  title: string
  subtitle: string
  dateLabel: string
  date: string
  timeLabel: string
  time: string
  venueLabel: string
  venue: string
  perfLabel: string
  performers: string[]
  footer: string
  stubTop: string
  stubLogo: string
  stubBottom: string
  image: string
  color: string
  inkColor?: string
  // Subticket & franchise metadata
  city?: string
  franchiseName?: string
  franchiseLogo?: string
  isSubticket?: boolean
  parentEventId?: string
}

export interface EventTicketView extends TicketData {
  slug: string
  season: Season
  status: string
  ticketTypes: TicketType[]
  minPricePaise: number
  originalPricePaise: number | null
  totalRemaining: number
  isSoldOut: boolean
  isSelectionGroup?: boolean
}

export interface SeasonGroup {
  season: Season
  mainCards: EventTicketView[]
  selectionCities: EventTicketView[]
}

interface EventVisualMeta {
  displayName?: string
  badgeLabel?: string
  priceSuffix?: string
  description?: string
  badge?: string
  eyebrow?: string
  ticketTitle?: string
  subtitle?: string
  dateOverride?: string
  dateLabel?: string
  perfLabel?: string
  performers?: string[]
  footer?: string
  stubTop?: string
  color: string
  inkColor?: string
  franchiseName?: string
  franchiseLogo?: string
}

const SLUG_IMAGE_MAP: Record<string, string> = {
  launch: grandLaunchFightBg,
  'new-year': partyBg,
  camp: trainingBg,
  selection: ticketsBg,
  finale: finaleFightBg,
  'selection-chennai': chennaiBg,
  'selection-coimbatore': coimbatoreBg,
  'selection-madurai': maduraiBg,
  'selection-trichy': trichyBg,
  'selection-salem': salemBg,
  'selection-kanyakumari': kanyakumariBg,
  's2-launch': grandLaunchFightBg,
  's2-camp': trainingBg,
  's2-selection': ticketsBg,
  's2-finale': finaleFightBg,
  's2-success-party': partyBg,
  's2-selection-chennai': chennaiBg,
  's2-selection-coimbatore': coimbatoreBg,
  's2-selection-madurai': maduraiBg,
  's2-selection-trichy': trichyBg,
  's2-selection-salem': salemBg,
  's2-selection-kanyakumari': kanyakumariBg,
}

const DEFAULT_VISUAL_META: EventVisualMeta = {
  color: '#C5A15A',
  inkColor: '#0B0B0A',
  performers: [],
}

function makeCityMeta(
  season: Season,
  city: string,
  franchiseName: string,
  franchiseLogo: string,
  stubCity: string,
): EventVisualMeta {
  const upperCity = city.toUpperCase()
  const upperFranchise = franchiseName.toUpperCase()
  return {
    badgeLabel: 'SPECIAL OFFER',
    description: `Official Selection Trials pass for ${franchiseName} franchise scouting bouts.`,
    badge: upperCity,
    eyebrow: `CITY FRANCHISE SELECTION TRIALS · ${upperCity}`,
    ticketTitle: 'SELECTION TOUR',
    subtitle: `${franchiseName} scouting & pro pugilist elimination trials`,
    perfLabel: 'SCOUTS & BOUT CARD',
    performers: [`${upperFranchise} SCOUTS`, 'LIVE ELIMINATION BOUTS', 'DJ & LIVE MUSIC'],
    footer: `OFFICIAL SELECTION PASS · VALID FOR ${upperCity} SELECTION TRIALS ONLY`,
    stubTop: `BEL · S${season} · ${stubCity}`,
    color: '#C8B78B',
    inkColor: '#1F2A30',
    franchiseName,
    franchiseLogo,
  }
}

const SLUG_VISUAL_META: Record<string, EventVisualMeta> = {
  launch: {
    displayName: '1. BEL Inauguration',
    badgeLabel: 'EARLY BIRD OFFER',
    description: 'Get your pass to the official BEL Inauguration at an exclusive early bird price.',
    eyebrow: 'OFFICIAL EVENT PASS',
    ticketTitle: 'INAUGURATION',
    subtitle: 'Grand Inauguration of BEL Season 1',
    perfLabel: 'EVENT HIGHLIGHTS',
    performers: ['BEL DEMO FIGHT & BOUTS', 'LIVE DANCE SHOW', 'DJ & LIVE MUSIC'],
    footer: 'BEL DEMO FIGHT & EXHIBITION BOUT · OFFICIAL INAUGURATION',
    color: '#3A0D14',
    inkColor: '#F2E9D7',
  },
  'new-year': {
    displayName: '2. BEL New Year Party',
    priceSuffix: 'per person',
    badgeLabel: 'EARLY BIRD OFFER',
    description: 'Celebrate the New Year with us! Enjoy unlimited food and drinks with your ticket.',
    eyebrow: 'NEW YEAR GALA PASS',
    ticketTitle: 'NEW YEAR PARTY',
    subtitle: 'Celebrate New Year with pro bouts, live DJ music, dance, & unlimited food and drinks',
    perfLabel: 'EVENT HIGHLIGHTS',
    performers: ['LIVE PRO BOUTS', 'DJ & LIVE MUSIC', 'DANCE SHOW & CELEBRATION'],
    footer: 'ALL-INCLUSIVE PASS · UNLIMITED FOOD & DRINKS INCLUDED WITH TICKET',
    color: '#0B1F3A',
    inkColor: '#F2E9D7',
  },
  camp: {
    displayName: '3. Training Camp',
    badgeLabel: 'EARLY BIRD OFFER',
    description: 'Secure your Training Camp ticket at a special early bird price.',
    eyebrow: 'OFFICIAL CLINIC PASS',
    ticketTitle: 'TRAINING CAMP',
    subtitle: 'Witness pro fighter training camps, pad work drills & strength demonstrations',
    dateOverride: '13–27 FEB 2027',
    perfLabel: 'TRAINING SESSIONS',
    performers: ['PRO HEAD COACHES', 'FIGHTER WALK-IN DEMOS', 'PAD WORK & CLINICS'],
    footer: 'FULL-DAY ACCESS TO ALL ARENA DRILLS & TRAINING SHOWCASES',
    color: '#DC2626',
    inkColor: '#0B0B0A',
  },
  selection: {
    displayName: '4. Selection Tour',
    badgeLabel: '6 SUBTICKETS',
    description: 'City franchise selection trials across Chennai, Madurai, Trichy, Salem, Kanyakumari & Coimbatore.',
    badge: '6 CITIES',
    eyebrow: 'CITY FRANCHISE SELECTION TRIALS',
    ticketTitle: 'SELECTION TOUR',
    subtitle: 'Witness emerging pugilists fight for 6 city franchise contracts',
    dateLabel: 'DATES',
    dateOverride: '06 MAR - 15 MAY 2027',
    perfLabel: 'FRANCHISES & SCOUTS',
    performers: ['6 CITY FRANCHISE SCOUTS', 'LIVE ELIMINATION BOUTS', 'DJ & LIVE MUSIC'],
    footer: 'SELECT ANY 1 CITY SUBTICKET (CHENNAI, MADURAI, TRICHY, SALEM, KANYAKUMARI, COIMBATORE)',
    color: '#C8B78B',
    inkColor: '#1F2A30',
  },
  finale: {
    displayName: '5. Grand Finale',
    badgeLabel: 'SPECIAL PRICE',
    description: 'Be part of the Grand Finale and enjoy the event at a special ticket price.',
    eyebrow: 'CHAMPIONSHIP PASS',
    ticketTitle: 'GRAND FINALE',
    subtitle: 'The crowning of the Season 1 Champion City Franchise',
    perfLabel: 'CHAMPIONSHIP SHOW',
    performers: ['CHAMPIONSHIP FINALS', 'LIVE MUSIC & DJ', 'DANCE SHOW & TROPHY CEREMONY'],
    footer: 'JAWAHARLAL NEHRU INDOOR STADIUM · 7,000+ CAPACITY CHAMPIONSHIP PASS',
    color: '#000000',
    inkColor: '#C5A15A',
  },
  'selection-chennai': makeCityMeta(1, 'Chennai', 'Chennai Captains', chennaiLogo, 'CHENNAI'),
  'selection-coimbatore': makeCityMeta(1, 'Coimbatore', 'Kovai Kings', kovaiLogo, 'KOVAI'),
  'selection-madurai': makeCityMeta(1, 'Madurai', 'Madurai Mavericks', maduraiLogo, 'MADURAI'),
  'selection-trichy': makeCityMeta(1, 'Trichy', 'Trichy Titans', trichyLogo, 'TRICHY'),
  'selection-salem': makeCityMeta(1, 'Salem', 'Salem Soldiers', salemLogo, 'SALEM'),
  'selection-kanyakumari': makeCityMeta(1, 'Kanyakumari', 'Kumari Knights', kumariLogo, 'KUMARI'),
  's2-launch': {
    displayName: '1. S2 Grand Launch',
    badgeLabel: 'SEASON 2 PASS',
    description: 'Official opening night of BEL Season 2 with championship exhibition bouts.',
    eyebrow: 'SEASON 2 LAUNCH PASS',
    ticketTitle: 'S2 GRAND LAUNCH',
    subtitle: '',
    perfLabel: 'EVENT HIGHLIGHTS',
    performers: ['SEASON 2 PRO BOUTS', 'LIVE OPENING SHOW', 'DJ & LIVE MUSIC'],
    footer: 'OFFICIAL BEL SEASON 2 GRAND LAUNCH PASS · YMCA CHENNAI',
    color: '#3A0D14',
    inkColor: '#F2E9D7',
  },
  's2-camp': {
    displayName: '2. S2 Training Camp',
    badgeLabel: 'CLINIC PASS',
    description: 'Season 2 pro fighter training clinics, sparring showcases & conditioning drills.',
    eyebrow: 'SEASON 2 CLINIC PASS',
    ticketTitle: 'S2 TRAINING CAMP',
    subtitle: '',
    dateOverride: '07–21 AUG 2027',
    perfLabel: 'TRAINING SESSIONS',
    performers: ['PRO HEAD COACHES', 'SPARRING SHOWCASES', 'PAD WORK & CLINICS'],
    footer: 'FULL-DAY ACCESS TO SEASON 2 ARENA DRILLS & TRAINING SHOWCASES',
    color: '#DC2626',
    inkColor: '#0B0B0A',
  },
  's2-selection': {
    displayName: '3. S2 Selection Tour',
    badgeLabel: '6 SUBTICKETS',
    description: 'Season 2 city franchise selection trials across 6 Tamil Nadu cities.',
    badge: '6 CITIES',
    eyebrow: 'SEASON 2 FRANCHISE SELECTION TRIALS',
    ticketTitle: 'S2 SELECTION TOUR',
    subtitle: '',
    dateLabel: 'DATES',
    dateOverride: '28 AUG - 27 NOV 2027',
    perfLabel: 'FRANCHISES & SCOUTS',
    performers: ['6 CITY FRANCHISE SCOUTS', 'LIVE ELIMINATION BOUTS', 'DJ & LIVE MUSIC'],
    footer: 'SELECT ANY 1 SEASON 2 CITY SUBTICKET',
    color: '#C8B78B',
    inkColor: '#1F2A30',
  },
  's2-finale': {
    displayName: '4. S2 Grand Finale',
    badgeLabel: 'CHAMPIONSHIP PASS',
    description: 'Season 2 championship title night at Jawaharlal Nehru Indoor Stadium.',
    eyebrow: 'SEASON 2 CHAMPIONSHIP PASS',
    ticketTitle: 'S2 GRAND FINALE',
    subtitle: '',
    perfLabel: 'CHAMPIONSHIP SHOW',
    performers: ['CHAMPIONSHIP FINALS', 'LIVE MUSIC & DJ', 'DANCE SHOW & TROPHY CEREMONY'],
    footer: 'JAWAHARLAL NEHRU INDOOR STADIUM · SEASON 2 CHAMPIONSHIP PASS',
    color: '#000000',
    inkColor: '#C5A15A',
  },
  's2-success-party': {
    displayName: '5. BEL Success Party',
    priceSuffix: 'per person',
    badgeLabel: 'ALL-INCLUSIVE',
    description: 'Celebrate Season 2 champions with unlimited food, drinks, and live entertainment.',
    eyebrow: 'SEASON 2 GALA PASS',
    ticketTitle: 'SUCCESS PARTY',
    subtitle: '',
    perfLabel: 'GALA HIGHLIGHTS',
    performers: ['CHAMPION CELEBRATION', 'DJ & LIVE MUSIC', 'UNLIMITED FOOD & DRINKS'],
    footer: 'ALL-INCLUSIVE PASS · UNLIMITED FOOD & DRINKS INCLUDED WITH TICKET',
    color: '#0B1F3A',
    inkColor: '#F2E9D7',
  },
  's2-selection-chennai': makeCityMeta(2, 'Chennai', 'Chennai Captains', chennaiLogo, 'CHENNAI'),
  's2-selection-coimbatore': makeCityMeta(2, 'Coimbatore', 'Kovai Kings', kovaiLogo, 'KOVAI'),
  's2-selection-madurai': makeCityMeta(2, 'Madurai', 'Madurai Mavericks', maduraiLogo, 'MADURAI'),
  's2-selection-trichy': makeCityMeta(2, 'Trichy', 'Trichy Titans', trichyLogo, 'TRICHY'),
  's2-selection-salem': makeCityMeta(2, 'Salem', 'Salem Soldiers', salemLogo, 'SALEM'),
  's2-selection-kanyakumari': makeCityMeta(2, 'Kanyakumari', 'Kumari Knights', kumariLogo, 'KUMARI'),
}

const SELECTION_CITY_SLUG_RE = /^(?:s2-)?selection-.+/

function isSelectionCitySlug(slug: string): boolean {
  return SELECTION_CITY_SLUG_RE.test(slug)
}

function getSeasonFromEvent(event: EventDto): Season {
  return event.season === 2 ? 2 : 1
}

function formatPaiseToInr(paise: number): string {
  const rupees = paise / 100
  return `₹${rupees.toLocaleString('en-IN', {
    maximumFractionDigits: paise % 100 === 0 ? 0 : 2,
  })}`
}

function formatEventDate(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  })
    .format(d)
    .toUpperCase()
}

const LOW_STOCK_RATIO = 0.2
const CRITICAL_STOCK_RATIO = 0.05

function remainingLabel(remaining: number): string {
  return `${remaining.toLocaleString('en-IN')} LEFT`
}

function capacityOf(view: EventTicketView): number {
  return view.ticketTypes.reduce((sum, t) => sum + Math.max(0, t.capacity), 0)
}

/** Count colour: red when nearly gone, amber when low, muted otherwise. */
function stockColor(remaining: number, capacity: number): string {
  if (capacity <= 0) return '#A7A095'
  const ratio = remaining / capacity
  if (ratio <= CRITICAL_STOCK_RATIO) return '#F87171'
  if (ratio <= LOW_STOCK_RATIO) return '#F59E0B'
  return '#A7A095'
}

function toEventTicketView(event: EventDto): EventTicketView {
  const season = getSeasonFromEvent(event)
  const meta = SLUG_VISUAL_META[event.slug] ?? DEFAULT_VISUAL_META
  const sortedTiers = [...event.ticketTypes].sort((a, b) => a.pricePaise - b.pricePaise)
  const displayTier = sortedTiers.find((t) => t.remaining > 0) ?? sortedTiers[0]
  const minPricePaise = displayTier ? displayTier.pricePaise : 0
  const rawOriginal = displayTier?.originalPricePaise ?? null
  const originalPricePaise = rawOriginal !== null && rawOriginal > minPricePaise ? rawOriginal : null
  const totalRemaining = event.ticketTypes.reduce((sum, t) => sum + Math.max(0, t.remaining), 0)
  const isSoldOut = event.status === 'sold_out' || event.ticketTypes.length === 0 || totalRemaining === 0
  const isSubticket = isSelectionCitySlug(event.slug)
  const parentEventId = isSubticket ? (season === 1 ? 'selection' : 's2-selection') : undefined

  return {
    id: event.slug,
    slug: event.slug,
    season,
    status: event.status,
    ticketTypes: event.ticketTypes,
    minPricePaise,
    originalPricePaise,
    totalRemaining,
    isSoldOut,
    name: meta.displayName ?? event.title,
    originalPrice: originalPricePaise !== null ? formatPaiseToInr(originalPricePaise) : '',
    discountPrice: displayTier ? formatPaiseToInr(minPricePaise) : '—',
    priceSuffix: meta.priceSuffix,
    badgeLabel: meta.badgeLabel ?? displayTier?.name ?? 'OFFICIAL PASS',
    description: meta.description ?? `${event.venue} · ${event.city}`,
    brand: 'BEL',
    brandSub: 'BOXING ENTERTAINMENT LEAGUE',
    badge: meta.badge ?? `SEASON ${season}`,
    eyebrow: meta.eyebrow ?? `SEASON ${season} · OFFICIAL PASS`,
    title: meta.ticketTitle ?? event.title.toUpperCase(),
    subtitle: meta.subtitle ?? `${event.title} · ${event.city}`,
    dateLabel: meta.dateLabel ?? 'DATE',
    date: meta.dateOverride ?? formatEventDate(event.startsAt),
    timeLabel: 'TIME',
    time: '',
    venueLabel: 'VENUE',
    venue: event.venue.toUpperCase(),
    perfLabel: meta.perfLabel ?? 'EVENT HIGHLIGHTS',
    performers: meta.performers ?? DEFAULT_VISUAL_META.performers ?? [],
    footer: meta.footer ?? `BOXING ENTERTAINMENT LEAGUE SEASON ${season} · ${event.venue.toUpperCase()}`,
    stubTop: meta.stubTop ?? `BEL · SEASON ${season}`,
    stubLogo: 'BEL',
    stubBottom: 'BOXING ENTERTAINMENT LEAGUE',
    image: event.heroImage ?? SLUG_IMAGE_MAP[event.slug] ?? ticketsBg,
    color: meta.color ?? DEFAULT_VISUAL_META.color,
    inkColor: meta.inkColor ?? DEFAULT_VISUAL_META.inkColor,
    city: event.city,
    franchiseName: meta.franchiseName,
    franchiseLogo: meta.franchiseLogo,
    isSubticket,
    parentEventId,
  }
}

function buildSelectionSummaryCard(season: Season, cities: EventTicketView[]): EventTicketView {
  const summarySlug = season === 1 ? 'selection' : 's2-selection'
  const meta = SLUG_VISUAL_META[summarySlug] ?? DEFAULT_VISUAL_META
  const priced = cities.filter((c) => c.ticketTypes.length > 0)
  const cheapest = [...priced].sort((a, b) => a.minPricePaise - b.minPricePaise)[0] ?? cities[0]
  const minPricePaise = cheapest?.minPricePaise ?? 0
  const originalPricePaise = cheapest?.originalPricePaise ?? null
  const totalRemaining = cities.reduce((sum, c) => sum + c.totalRemaining, 0)
  const isSoldOut = cities.every((c) => c.isSoldOut)
  const cityNames = cities.map((c) => c.city).filter(Boolean).join(', ')

  return {
    id: summarySlug,
    slug: summarySlug,
    season,
    status: isSoldOut ? 'sold_out' : 'on_sale',
    ticketTypes: [],
    minPricePaise,
    originalPricePaise,
    totalRemaining,
    isSoldOut,
    isSelectionGroup: true,
    name: meta.displayName ?? `Season ${season} Selection Tour`,
    originalPrice: originalPricePaise !== null ? formatPaiseToInr(originalPricePaise) : '',
    discountPrice: cheapest ? formatPaiseToInr(minPricePaise) : '—',
    badgeLabel: meta.badgeLabel ?? `${cities.length} SUBTICKETS`,
    description: meta.description ?? `City franchise selection trials across ${cityNames}.`,
    brand: 'BEL',
    brandSub: 'BOXING ENTERTAINMENT LEAGUE',
    badge: meta.badge ?? `${cities.length} CITIES`,
    eyebrow: meta.eyebrow ?? 'CITY FRANCHISE SELECTION TRIALS',
    title: meta.ticketTitle ?? 'SELECTION TOUR',
    subtitle: meta.subtitle ?? `Witness emerging pugilists fight across ${cities.length} cities`,
    dateLabel: meta.dateLabel ?? 'DATES',
    date: meta.dateOverride ?? `${cities[0]?.date ?? ''} - ${cities[cities.length - 1]?.date ?? ''}`,
    timeLabel: 'TIME',
    time: '',
    venueLabel: 'VENUE',
    venue: `${cities.length} TAMIL NADU CITIES`,
    perfLabel: meta.perfLabel ?? 'FRANCHISES & SCOUTS',
    performers: meta.performers ?? [],
    footer: meta.footer ?? `SELECT ANY 1 CITY SUBTICKET (${cityNames.toUpperCase()})`,
    stubTop: `BEL · SEASON ${season}`,
    stubLogo: 'BEL',
    stubBottom: 'BOXING ENTERTAINMENT LEAGUE',
    image: SLUG_IMAGE_MAP[summarySlug] ?? ticketsBg,
    color: meta.color ?? DEFAULT_VISUAL_META.color,
    inkColor: meta.inkColor ?? DEFAULT_VISUAL_META.inkColor,
  }
}

function groupEventsBySeason(events: EventDto[]): Record<Season, SeasonGroup> {
  const buildForSeason = (season: Season): SeasonGroup => {
    const sorted = events
      .filter((e) => getSeasonFromEvent(e) === season)
      .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))

    const selectionCities = sorted
      .filter((e) => isSelectionCitySlug(e.slug))
      .map(toEventTicketView)

    const standaloneRaw = sorted.filter((e) => !isSelectionCitySlug(e.slug))
    const firstSelectionTs = sorted.find((e) => isSelectionCitySlug(e.slug))?.startsAt

    const mainCards: EventTicketView[] = []
    let insertedSelection = false
    for (const ev of standaloneRaw) {
      if (
        !insertedSelection &&
        selectionCities.length > 0 &&
        firstSelectionTs &&
        Date.parse(ev.startsAt) > Date.parse(firstSelectionTs)
      ) {
        mainCards.push(buildSelectionSummaryCard(season, selectionCities))
        insertedSelection = true
      }
      mainCards.push(toEventTicketView(ev))
    }
    if (!insertedSelection && selectionCities.length > 0) {
      mainCards.push(buildSelectionSummaryCard(season, selectionCities))
    }

    return { season, mainCards, selectionCities }
  }

  return { 1: buildForSeason(1), 2: buildForSeason(2) }
}

const EVENT_ALIASES: Record<string, string> = {
  inauguration: 'launch',
  'grand-launch': 'launch',
  launch: 'launch',
  'new-year': 'new-year',
  'new-year-party': 'new-year',
  'new-year-bash': 'new-year',
  camp: 'camp',
  'training-camp': 'camp',
  academy: 'camp',
  selection: 'selection-chennai',
  'selection-trials': 'selection-chennai',
  'selection-tour': 'selection-chennai',
  finale: 'finale',
  'grand-finale': 'finale',
  // Direct city aliases
  chennai: 'selection-chennai',
  coimbatore: 'selection-coimbatore',
  kovai: 'selection-coimbatore',
  madurai: 'selection-madurai',
  trichy: 'selection-trichy',
  salem: 'selection-salem',
  kanyakumari: 'selection-kanyakumari',
  kumari: 'selection-kanyakumari',
  nagercoil: 'selection-kanyakumari',
  // Season 2 aliases
  's2-selection': 's2-selection-chennai',
  's2-party': 's2-success-party',
  'success-party': 's2-success-party',
}

function parseRequestedSlug(): string | null {
  try {
    let id: string | null = null
    const hash = window.location.hash
    if (hash.includes('?')) {
      const q = new URLSearchParams(hash.split('?')[1])
      id = q.get('id') || q.get('event')
    }
    if (!id && window.location.search) {
      const q = new URLSearchParams(window.location.search)
      id = q.get('id') || q.get('event')
    }
    if (id) {
      const normalized = id.toLowerCase().trim()
      return EVENT_ALIASES[normalized] ?? normalized
    }
  } catch {
    // ignore
  }
  return null
}

function getDefaultSlugForGroup(group: SeasonGroup): string {
  const firstMain = group.mainCards[0]
  if (!firstMain) return group.selectionCities[0]?.slug ?? 'launch'
  if (firstMain.isSelectionGroup) {
    return group.selectionCities.find((c) => !c.isSoldOut)?.slug ?? group.selectionCities[0]?.slug ?? firstMain.slug
  }
  return firstMain.slug
}

function resolveTargetSelection(
  requestedSlug: string | null,
  groups: Record<Season, SeasonGroup>,
): { season: Season; slug: string } {
  if (requestedSlug) {
    for (const season of [1, 2] as const) {
      const group = groups[season]
      const cityMatch = group.selectionCities.find((c) => c.slug.toLowerCase() === requestedSlug)
      if (cityMatch) return { season, slug: cityMatch.slug }
      const mainMatch = group.mainCards.find((m) => m.slug.toLowerCase() === requestedSlug)
      if (mainMatch) {
        if (mainMatch.isSelectionGroup && group.selectionCities[0]) {
          return { season, slug: group.selectionCities[0].slug }
        }
        return { season, slug: mainMatch.slug }
      }
    }
  }
  return { season: 1, slug: getDefaultSlugForGroup(groups[1]) }
}

function isDarkColor(hex?: string): boolean {
  if (!hex) return false
  const clean = hex.replace('#', '')
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16)
    const g = parseInt(clean[1] + clean[1], 16)
    const b = parseInt(clean[2] + clean[2], 16)
    return (r * 299 + g * 587 + b * 114) / 1000 < 80
  }
  if (clean.length >= 6) {
    const r = parseInt(clean.substring(0, 2), 16)
    const g = parseInt(clean.substring(2, 4), 16)
    const b = parseInt(clean.substring(4, 6), 16)
    return (r * 299 + g * 587 + b * 114) / 1000 < 80
  }
  return false
}

// ─── Exact BEL Ticket Component (Shared Format for All Tickets and Subtickets) ───
export function BelTicket({
  ticket,
  scale,
}: {
  ticket: TicketData
  scale: number
}) {
  const ticketColor = ticket.color || '#C8B78B'
  const isDark = isDarkColor(ticketColor)
  const ticketInk = ticket.inkColor || (isDark ? '#F2E9D7' : '#1F2A30')
  const ticketLine = isDark ? 'rgba(255, 255, 255, 0.22)' : `${ticketColor}b3` // ~70% opacity

  const lab: CSSProperties = {
    fontSize: 10,
    letterSpacing: 2,
    fontWeight: 700,
    color: '#d8d0bb',
    marginBottom: 8,
  }
  const val: CSSProperties = {
    fontSize: 19,
    fontWeight: 700,
    letterSpacing: 0.5,
    color: '#fff',
  }

  return (
    <div
      style={{
        width: 1496,
        height: 577,
        transform: `scale(${scale})`,
        transformOrigin: 'top center',
        display: 'flex',
        border: isDark ? '3px solid #2B2A28' : `3px solid ${ticketColor}`,
        borderRadius: 6,
        overflow: 'hidden',
        background: ticketColor,
        boxSizing: 'border-box',
        color: '#fff',
        flexShrink: 0,
        boxShadow: isDark
          ? '0 24px 60px rgba(0,0,0,0.95), 0 0 40px rgba(0,0,0,0.8)'
          : '0 24px 60px rgba(0,0,0,0.85)',
        transition: 'border-color 0.3s, background 0.3s',
      }}
    >
      {/* Main Ticket Body (Left 1152px) */}
      <div
        style={{
          position: 'relative',
          width: 1152,
          height: '100%',
          flexShrink: 0,
          background: `#1c2a36 url(${ticket.image}) center/cover no-repeat`,
          padding: '48px 58px',
          boxSizing: 'border-box',
        }}
      >
        {/* Atmospheric Gradient Scrim */}
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background:
              'linear-gradient(90deg, rgba(14,24,34,.78), rgba(14,24,34,.55) 60%, rgba(14,24,34,.35))',
          }}
        />

        <div style={{ position: 'relative' }}>
          {/* Header: Skewed BEL Mark + Brand Words + Season Badge */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              height: 70,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
              <img
                src={belLogo}
                alt="BEL Official Emblem"
                style={{
                  width: 52,
                  height: 52,
                  objectFit: 'contain',
                  filter: 'drop-shadow(0 4px 12px rgba(0,0,0,0.5))',
                }}
              />
              <div>
                <div style={{ font: '700 19px Georgia, serif', letterSpacing: 3 }}>
                  {ticket.brand}
                </div>
                <div
                  style={{
                    fontSize: 9.5,
                    letterSpacing: 2.2,
                    marginTop: 5,
                    color: '#e9e4d6',
                  }}
                >
                  {ticket.brandSub}
                </div>
              </div>
            </div>

            <div
              style={{
                background: ticketColor,
                color: ticketInk,
                border: isDark ? '1px solid rgba(255,255,255,0.3)' : undefined,
                fontWeight: 700,
                fontSize: 12,
                letterSpacing: 2,
                padding: '12px 18px',
                borderRadius: 2,
                transition: 'background 0.3s, color 0.3s',
                textTransform: 'uppercase',
              }}
            >
              {ticket.badge}
            </div>
          </div>

          {/* Horizontal Divider */}
          <div
            style={{
              height: 2,
              background: isDark ? 'rgba(255,255,255,0.3)' : ticketColor,
              opacity: 0.85,
              marginTop: 16,
              transition: 'background 0.3s',
            }}
          />

          {/* Eyebrow */}
          <div
            style={{
              marginTop: 30,
              fontSize: 12,
              letterSpacing: 3,
              fontWeight: 700,
              color: isDark ? '#FFFFFF' : ticketColor,
              opacity: 0.9,
              textTransform: 'uppercase',
            }}
          >
            {ticket.eyebrow}
          </div>

          {/* Main Event Title in Solid Rectangular Banner */}
          <div style={{ marginTop: 12 }}>
            <span
              style={{
                display: 'inline-block',
                background: ticketColor,
                color: ticketInk,
                font: 'bold 92px/1 Helvetica, Arial, sans-serif',
                padding: '6px 18px 8px',
                border: isDark ? '2px solid rgba(255,255,255,0.35)' : undefined,
                boxShadow: '0 4px 14px rgba(0,0,0,.6)',
                whiteSpace: 'nowrap',
                maxWidth: '100%',
                transition: 'background 0.3s, color 0.3s',
              }}
            >
              {ticket.title}
            </span>
          </div>

          {/* Subtitle */}
          {ticket.subtitle && (
            <div
              style={{
                marginTop: 14,
                font: '17px Georgia, serif',
                color: '#e9e6de',
              }}
            >
              {ticket.subtitle}
            </div>
          )}

          {/* Meta Grid (Date, Venue - Time Removed) */}
          <div
            style={{
              display: 'flex',
              marginTop: 38,
              borderTop: `1px solid ${ticketLine}`,
              borderBottom: `1px solid ${ticketLine}`,
              height: 77,
              alignItems: 'center',
            }}
          >
            {[
              [ticket.dateLabel, ticket.date],
              [ticket.venueLabel, ticket.venue],
            ].map(([l, v], i) => (
              <div
                key={i}
                style={{
                  paddingLeft: i === 0 ? 0 : 28,
                  borderLeft: i === 0 ? 'none' : `1px solid ${ticketLine}`,
                  paddingRight: i === 1 ? 0 : 40,
                  marginRight: i === 1 ? 0 : 40,
                }}
              >
                <div style={{ ...lab, color: isDark ? '#C5A15A' : ticketColor }}>{l}</div>
                <div style={val}>{v}</div>
              </div>
            ))}
          </div>

          {/* Performers / Guests */}
          <div style={{ marginTop: 25 }}>
            <div style={{ ...lab, color: isDark ? '#C5A15A' : ticketColor }}>
              {ticket.perfLabel}
            </div>
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                fontSize: 13.5,
                letterSpacing: 0.8,
                color: '#f1eee6',
              }}
            >
              {ticket.performers.map((p, i) => (
                <span
                  key={i}
                  style={{ display: 'inline-flex', alignItems: 'center' }}
                >
                  {i > 0 && (
                    <span
                      style={{
                        margin: '0 12px',
                        opacity: 0.7,
                        color: ticketColor,
                      }}
                    >
                      ·
                    </span>
                  )}
                  <span>{p}</span>
                </span>
              ))}
            </div>
          </div>

          {/* Footer Line */}
          <div
            style={{
              marginTop: 28,
              fontSize: 11,
              letterSpacing: 1.8,
              color: '#d8d3c6',
              textTransform: 'uppercase',
            }}
          >
            {ticket.footer}
          </div>
        </div>
      </div>

      {/* Stub (Right Side) */}
      <div
        style={{
          position: 'relative',
          flex: 1,
          borderLeft: `2px dashed ${ticketInk}`,
          color: ticketInk,
          textAlign: 'center',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '38px 20px 36px',
          background: ticketColor,
          boxSizing: 'border-box',
          transition: 'background 0.3s, color 0.3s, border-color 0.3s',
        }}
      >
        {/* Authentic Top & Bottom Punch Semi-Circles */}
        {(
          [
            { top: 30 },
            { bottom: 30 },
          ] as CSSProperties[]
        ).map((pos, i) => (
          <div
            key={i}
            style={{
              position: 'absolute',
              left: -14,
              width: 24,
              height: 24,
              borderRadius: '50%',
              background: '#0B0B0A',
              border: `1px solid ${ticketInk}`,
              ...pos,
            }}
          />
        ))}

        {/* Stub Top Text */}
        <div
          style={{
            fontSize: 10.5,
            letterSpacing: 2.2,
            fontWeight: 700,
            textTransform: 'uppercase',
          }}
        >
          {ticket.stubTop}
        </div>

        {/* Stub Brand Seal or Franchise Crest — no circle border */}
        <div
          style={{
            width: ticket.franchiseLogo ? 128 : 128,
            height: ticket.franchiseLogo ? 128 : 128,
            border: 'none',
            borderRadius: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 0,
            background: 'transparent',
          }}
        >
          {ticket.franchiseLogo ? (
            <img
              src={ticket.franchiseLogo}
              alt={ticket.franchiseName || ticket.title}
              style={{
                width: '100%',
                height: '100%',
                objectFit: 'contain',
                filter: 'drop-shadow(0 4px 10px rgba(0,0,0,0.6))',
              }}
            />
          ) : (
            <img
              src={belLogo}
              alt="BEL Official Logo"
              style={{
                width: '100%',
                height: '100%',
                objectFit: 'contain',
                filter: 'drop-shadow(0 2px 8px rgba(197,161,90,0.35))',
              }}
            />
          )}
        </div>

        {/* Stub Event Title & Venue (Time Removed) */}
        <div
          style={{
            fontSize: 17,
            letterSpacing: 2.5,
            fontWeight: 700,
            lineHeight: 1.3,
            maxWidth: 200,
            textTransform: 'uppercase',
          }}
        >
          {ticket.title}
        </div>

        <div
          style={{
            fontSize: 12,
            letterSpacing: 2,
            fontWeight: 700,
          }}
        >
          {ticket.date}
        </div>

        <div style={{ width: 54, height: 1, background: ticketInk }} />

        <div style={{ fontSize: 10.5, letterSpacing: 1.6, textTransform: 'uppercase' }}>
          {ticket.venue}
        </div>

        {/* Stub Bottom Organization Title */}
        <div
          style={{
            fontSize: 10,
            letterSpacing: 2.2,
            fontWeight: 700,
          }}
        >
          {ticket.stubBottom}
        </div>
      </div>
    </div>
  )
}

const MAIN_GRID_COLS: Record<number, string> = {
  1: 'lg:grid-cols-1',
  2: 'lg:grid-cols-2',
  3: 'lg:grid-cols-3',
  4: 'lg:grid-cols-4',
  5: 'lg:grid-cols-5',
  6: 'lg:grid-cols-6',
  7: 'lg:grid-cols-7',
}

const POLL_INTERVAL_MS = 3000
const POLL_MAX_ATTEMPTS = 40
const INDIAN_MOBILE_RE = /^[6-9]\d{9}$/
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

type CheckoutPhase = 'form' | 'creating' | 'razorpay' | 'polling' | 'dismissed' | 'expired' | 'refund'

type ReturnBannerPhase =
  | 'polling'
  | 'failed'
  | 'missing_session'
  | 'token_mismatch'
  | 'not_found'
  | 'expired'
  | 'refund'
  | 'timeout'

interface ReturnBannerState {
  phase: ReturnBannerPhase
  title: string
  message: string
  canRetryCheck: boolean
}

interface CheckoutFieldErrors {
  name?: string
  email?: string
  phone?: string
  qty?: string
}

function formatCreateOrderError(err: unknown): string {
  if (err instanceof ApiError) {
    switch (err.code) {
      case 'INVALID_BODY':
        return 'Please check your name, email, 10-digit mobile number, and quantity and try again.'
      case 'SOLD_OUT':
        return 'Not enough passes remain for this event. Please reduce quantity or pick another event.'
      case 'QTY_LIMIT_EXCEEDED':
        return 'You can book up to 10 passes per order.'
      case 'PAYMENT_GATEWAY_ERROR':
        return 'Payment gateway is temporarily unavailable. You were not charged — please try again shortly.'
      default:
        return 'Unable to start checkout right now. Please try again.'
    }
  }
  return 'Network error while connecting to the ticketing server. Please check your connection and try again.'
}

export default function TicketsPage({
  onNavigateHome,
}: {
  onNavigateHome?: () => void
} = {}) {
  const [events, setEvents] = useState<EventDto[]>([])
  const [loading, setLoading] = useState<boolean>(true)
  const [error, setError] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState<number>(0)
  const [activeSeason, setActiveSeason] = useState<Season>(1)
  const [selectedSlug, setSelectedSlug] = useState<string>('launch')
  const [scale, setScale] = useState<number>(1)
  const [viewAllSubtickets, setViewAllSubtickets] = useState<boolean>(false)

  // Checkout state (real Razorpay + server-verified polling flow)
  const [checkoutOpen, setCheckoutOpen] = useState<boolean>(false)
  const [checkoutPhase, setCheckoutPhase] = useState<CheckoutPhase>('form')
  const [buyerName, setBuyerName] = useState<string>('')
  const [buyerEmail, setBuyerEmail] = useState<string>('')
  const [buyerPhone, setBuyerPhone] = useState<string>('')
  const [quantityInput, setQuantityInput] = useState<string>('1')
  const [fieldErrors, setFieldErrors] = useState<CheckoutFieldErrors>({})
  const [checkoutError, setCheckoutError] = useState<string | null>(null)
  const [checkoutNotice, setCheckoutNotice] = useState<string | null>(null)
  const [serverAmountPaise, setServerAmountPaise] = useState<number | null>(null)
  const [returnState, setReturnState] = useState<ReturnBannerState | null>(null)

  const wrapRef = useRef<HTMLDivElement>(null)
  const checkoutPanelRef = useRef<HTMLDivElement>(null)
  const pollerRef = useRef<ReturnType<typeof createOrderPoller> | null>(null)
  const activeOrderRef = useRef<StoredCheckout | null>(null)

  const stopPolling = useCallback(() => {
    pollerRef.current?.stop()
    pollerRef.current = null
  }, [])

  const resetCheckout = useCallback(
    (closePanel: boolean) => {
      stopPolling()
      if (closePanel) setCheckoutOpen(false)
      setCheckoutPhase('form')
      setFieldErrors({})
      setCheckoutError(null)
      setCheckoutNotice(null)
      setServerAmountPaise(null)
    },
    [stopPolling],
  )

  const seasonGroups = useMemo(() => groupEventsBySeason(events), [events])
  const currentGroup = seasonGroups[activeSeason]
  const mainCards = currentGroup.mainCards
  const selectionCities = currentGroup.selectionCities

  const selectedTicket = useMemo(() => {
    const allSeasonTickets = [...mainCards, ...selectionCities]
    return allSeasonTickets.find((t) => t.slug === selectedSlug) ?? mainCards[0] ?? selectionCities[0] ?? null
  }, [mainCards, selectionCities, selectedSlug])

  // Stop any active polling when the page unmounts.
  useEffect(() => {
    return () => {
      stopPolling()
    }
  }, [stopPolling])

  const startPolling = useCallback(
    (orderId: string, orderAccessToken: string) => {
      if (!orderId || !orderAccessToken) return
      stopPolling()
      setCheckoutPhase('polling')
      setCheckoutError(null)
      setCheckoutNotice(null)

      const poller = createOrderPoller({
        getOrder: api.getOrder,
        clearSession: () => {
          clearCheckoutSession()
          activeOrderRef.current = null
        },
        onPaid: (firstCode) => {
          pollerRef.current = null
          window.location.hash = '#/t/' + firstCode
        },
        onTerminalError: (reason) => {
          pollerRef.current = null
          if (reason === 'refund') {
            setCheckoutPhase('refund')
            setCheckoutNotice(
              'Your payment could not be confirmed for these seats and a full refund is being processed. Please contact BEL support if you need assistance.',
            )
            return
          }
          if (reason === 'not_found') {
            setCheckoutPhase('dismissed')
            setCheckoutError(
              'We could not verify this checkout session. If your payment went through, please check your email for the ticket or recover your pass below.',
            )
            return
          }
          setCheckoutPhase('expired')
          setCheckoutError(
            'Your hold expired. If you completed payment, check your email for the ticket or try booking again.',
          )
        },
        onTimeout: () => {
          pollerRef.current = null
          setCheckoutPhase('dismissed')
          setCheckoutNotice(
            'Still waiting for payment confirmation from Razorpay. If you completed payment, check status again below or check your email for the ticket.',
          )
        },
        schedule: (fn, delayMs) => window.setTimeout(fn, delayMs),
        cancelSchedule: (handle) => window.clearTimeout(handle as number),
        intervalMs: POLL_INTERVAL_MS,
        maxAttempts: POLL_MAX_ATTEMPTS,
      })

      pollerRef.current = poller
      poller.start(orderId, orderAccessToken)
    },
    [stopPolling],
  )

  const startReturnPolling = useCallback(
    (orderId: string, orderAccessToken: string, initialStatus: 'success' | 'failed') => {
      if (!orderId || !orderAccessToken) return
      stopPolling()
      setReturnState({
        phase: 'polling',
        title: initialStatus === 'failed' ? 'CHECKING PAYMENT STATUS' : 'CONFIRMING YOUR PAYMENT',
        message:
          initialStatus === 'failed'
            ? 'Checking your order status with BEL servers…'
            : 'Confirming your payment with Razorpay and issuing your official pass…',
        canRetryCheck: false,
      })

      const poller = createOrderPoller({
        getOrder: api.getOrder,
        clearSession: () => {
          clearCheckoutSession()
          activeOrderRef.current = null
        },
        onPaid: (firstCode) => {
          pollerRef.current = null
          window.location.hash = '#/t/' + firstCode
        },
        onTerminalError: (reason) => {
          pollerRef.current = null
          if (reason === 'refund') {
            setReturnState({
              phase: 'refund',
              title: 'REFUND IN PROGRESS',
              message:
                'Your payment could not be confirmed for these seats and a full refund is being processed. Check your email or recover existing passes below.',
              canRetryCheck: false,
            })
            return
          }
          if (reason === 'not_found') {
            setReturnState({
              phase: 'not_found',
              title: 'CHECKOUT SESSION UNAVAILABLE',
              message:
                'We could not verify this order in your current browser session. If your payment succeeded, please check your email for the ticket or recover your pass below.',
              canRetryCheck: false,
            })
            return
          }
          setReturnState({
            phase: 'expired',
            title: 'HOLD EXPIRED',
            message:
              'Your seat hold expired before payment was confirmed. If you were charged, please check your email for the ticket or recover your pass below.',
            canRetryCheck: false,
          })
        },
        onTimeout: () => {
          pollerRef.current = null
          if (initialStatus === 'failed') {
            setReturnState({
              phase: 'failed',
              title: 'PAYMENT NOT COMPLETED',
              message:
                'Your payment did not go through and no pass was issued. If any amount was debited, check your email for the ticket or recover your pass below.',
              canRetryCheck: true,
            })
            return
          }
          setReturnState({
            phase: 'timeout',
            title: 'WAITING FOR CONFIRMATION',
            message:
              'Still waiting for payment confirmation from Razorpay. If you completed payment, check your email for the ticket, check status again below, or recover your pass.',
            canRetryCheck: true,
          })
        },
        schedule: (fn, delayMs) => window.setTimeout(fn, delayMs),
        cancelSchedule: (handle) => window.clearTimeout(handle as number),
        intervalMs: POLL_INTERVAL_MS,
        maxAttempts: initialStatus === 'failed' ? 1 : POLL_MAX_ATTEMPTS,
      })

      pollerRef.current = poller
      poller.start(orderId, orderAccessToken, initialStatus === 'failed' ? 1 : POLL_MAX_ATTEMPTS)
    },
    [stopPolling],
  )

  // Resume payment confirmation when Razorpay redirects back to #/checkout/return?order=...
  useEffect(() => {
    const resumeFromReturnRoute = () => {
      const parsed = parseCheckoutReturn(window.location)
      if (!parsed.isReturn) return

      const stored = readCheckoutSession() ?? activeOrderRef.current
      const resolution = resolveCheckoutCredentials(parsed.orderId, stored)

      if (resolution.kind === 'missing_session') {
        setReturnState({
          phase: 'missing_session',
          title:
            parsed.status === 'failed'
              ? 'PAYMENT WAS NOT COMPLETED'
              : 'CHECK YOUR EMAIL FOR YOUR TICKET',
          message:
            parsed.status === 'failed'
              ? 'Your payment did not go through. If any amount was debited, please check your email for the ticket or recover your pass using your mobile number.'
              : 'We could not find your active browser checkout session. If your payment succeeded, please check your email for the ticket or recover your pass below.',
          canRetryCheck: false,
        })
        return
      }

      if (resolution.kind === 'token_mismatch') {
        setReturnState({
          phase: 'token_mismatch',
          title: 'CHECKOUT SESSION MISMATCH',
          message:
            'This order does not match your active browser session. If your payment succeeded, please check your email for the ticket or recover your pass below.',
          canRetryCheck: false,
        })
        return
      }

      activeOrderRef.current = {
        orderId: resolution.orderId,
        orderAccessToken: resolution.orderAccessToken,
      }
      startReturnPolling(
        resolution.orderId,
        resolution.orderAccessToken,
        parsed.status === 'failed' ? 'failed' : 'success',
      )
    }

    resumeFromReturnRoute()
    window.addEventListener('hashchange', resumeFromReturnRoute)
    return () => window.removeEventListener('hashchange', resumeFromReturnRoute)
  }, [startReturnPolling])

  const startCheckout = useCallback(
    (ticket: EventTicketView) => {
      if (ticket.isSoldOut || ticket.ticketTypes.length === 0) return
      stopPolling()
      setCheckoutOpen(true)
      setCheckoutPhase('form')
      setFieldErrors({})
      setCheckoutError(null)
      setCheckoutNotice(null)
      setServerAmountPaise(null)
      window.setTimeout(() => {
        checkoutPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
      }, 40)
    },
    [stopPolling],
  )

  const handleCheckoutSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (!selectedTicket || selectedTicket.isSoldOut) return
    const primaryTier = selectedTicket.ticketTypes[0]
    if (!primaryTier) return

    const trimmedName = buyerName.trim()
    const trimmedEmail = buyerEmail.trim()
    const trimmedPhone = buyerPhone.trim()
    const qtyNumber = Number(quantityInput)

    const errors: CheckoutFieldErrors = {}
    if (trimmedName.length < 2 || trimmedName.length > 80) {
      errors.name = 'Enter your full name (2–80 characters).'
    }
    if (trimmedEmail.length === 0 || trimmedEmail.length > 160 || !EMAIL_RE.test(trimmedEmail)) {
      errors.email = 'Enter a valid email address (max 160 characters).'
    }
    if (!INDIAN_MOBILE_RE.test(trimmedPhone)) {
      errors.phone = 'Enter a valid 10-digit Indian mobile number.'
    }
    if (!/^\d+$/.test(quantityInput.trim()) || !Number.isInteger(qtyNumber) || qtyNumber < 1 || qtyNumber > 10) {
      errors.qty = 'Quantity must be a whole number between 1 and 10.'
    }

    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors)
      return
    }

    setFieldErrors({})
    setCheckoutError(null)
    setCheckoutNotice(null)
    setServerAmountPaise(null)
    setCheckoutPhase('creating')

    try {
      const order = await api.createOrder({
        name: trimmedName,
        email: trimmedEmail,
        phone: trimmedPhone,
        items: [{ ticketTypeId: primaryTier.id, qty: qtyNumber }],
      })

      const stored: StoredCheckout = {
        orderId: order.orderId,
        orderAccessToken: order.orderAccessToken,
      }
      saveCheckoutSession(stored)
      activeOrderRef.current = stored
      setServerAmountPaise(order.amountPaise)
      setCheckoutPhase('razorpay')

      try {
        await openRazorpay(
          order,
          () => {
            startPolling(order.orderId, order.orderAccessToken)
          },
          () => {
            setCheckoutPhase('dismissed')
            setCheckoutNotice(
              'Payment window closed. If you already completed payment, check your email for the ticket or click below to check your pass status.',
            )
          },
        )
      } catch {
        setCheckoutPhase('dismissed')
        setCheckoutError(
          'Could not open the Razorpay payment window. Please allow checkout.razorpay.com or try again.',
        )
      }
    } catch (err) {
      setCheckoutPhase('form')
      setCheckoutError(formatCreateOrderError(err))
    }
  }

  const handleResumeStatusCheck = () => {
    const stored = readCheckoutSession() ?? activeOrderRef.current
    if (!stored?.orderId || !stored?.orderAccessToken) {
      setCheckoutPhase('form')
      setCheckoutError('No active checkout session found. Please start a fresh booking.')
      return
    }
    startPolling(stored.orderId, stored.orderAccessToken)
  }

  const handleFreshCheckout = () => {
    clearCheckoutSession()
    activeOrderRef.current = null
    resetCheckout(false)
  }

  const handleRetryReturnCheck = () => {
    const stored = readCheckoutSession() ?? activeOrderRef.current
    if (!stored?.orderId || !stored?.orderAccessToken) {
      setReturnState({
        phase: 'missing_session',
        title: 'CHECK YOUR EMAIL FOR YOUR TICKET',
        message:
          'No active browser checkout session was found. If your payment went through, please check your email for the ticket or recover your pass below.',
        canRetryCheck: false,
      })
      return
    }
    startReturnPolling(stored.orderId, stored.orderAccessToken, 'success')
  }

  const handleDismissReturnBanner = () => {
    stopPolling()
    setReturnState(null)
    try {
      window.history.replaceState(null, '', '#/tickets')
    } catch {
      // ignore
    }
  }

  useEffect(() => {
    let cancelled = false
    api
      .getEvents()
      .then((data) => {
        if (cancelled) return
        setEvents(data)
        const groups = groupEventsBySeason(data)
        const target = resolveTargetSelection(parseRequestedSlug(), groups)
        setActiveSeason(target.season)
        setSelectedSlug(target.slug)
      })
      .catch((err) => {
        if (cancelled) return
        setError(err instanceof Error ? err.message : 'Unable to load events. Please try again.')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [reloadKey])

  const handleRetry = () => {
    setLoading(true)
    setError(null)
    setReloadKey((k) => k + 1)
  }

  // Listen to hash changes if an event is passed via URL query
  useEffect(() => {
    const onHash = () => {
      if (events.length === 0) return
      const requested = parseRequestedSlug()
      if (!requested) return
      const target = resolveTargetSelection(requested, seasonGroups)
      setActiveSeason(target.season)
      setSelectedSlug(target.slug)
      setViewAllSubtickets(false)
      resetCheckout(true)
    }
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [events.length, seasonGroups, resetCheckout])

  // Dynamic ticket auto-scaling
  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const fit = () => {
      const containerWidth = el.clientWidth || window.innerWidth - 32
      setScale(Math.min(1, Math.max(0.22, containerWidth / 1496)))
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    window.addEventListener('resize', fit)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', fit)
    }
  }, [loading, viewAllSubtickets, selectedTicket?.slug])

  const navigateToHome = () => {
    if (onNavigateHome) {
      onNavigateHome()
    } else {
      window.location.hash = '#top'
    }
  }

  const handleSelectTicket = (slug: string) => {
    setSelectedSlug(slug)
    setReturnState(null)
    resetCheckout(true)
    try {
      window.history.replaceState(null, '', `#/tickets?id=${slug}`)
    } catch {
      // ignore
    }
  }

  const handleSelectSeason = (season: Season) => {
    if (season === activeSeason) return
    setActiveSeason(season)
    setViewAllSubtickets(false)
    setReturnState(null)
    resetCheckout(true)
    const nextSlug = getDefaultSlugForGroup(seasonGroups[season])
    setSelectedSlug(nextSlug)
    try {
      window.history.replaceState(null, '', `#/tickets?id=${nextSlug}`)
    } catch {
      // ignore
    }
  }

  const isSelectionTourActive = selectedTicket
    ? Boolean(selectedTicket.isSelectionGroup) || isSelectionCitySlug(selectedTicket.slug)
    : false

  const selectionSummarySlug = activeSeason === 1 ? 'selection' : 's2-selection'
  const firstCitySlug =
    selectionCities.find((c) => !c.isSoldOut)?.slug ?? selectionCities[0]?.slug ?? selectionSummarySlug

  const ticketColor = selectedTicket?.color || '#C8B78B'
  const isDarkSelected = isDarkColor(ticketColor)
  const ticketInk = selectedTicket?.inkColor || (isDarkSelected ? '#F2E9D7' : '#1F2A30')

  // Selected dropdown representations for mobile
  const selectedMainEventValue = isSelectionTourActive
    ? selectionSummarySlug
    : (selectedTicket?.slug ?? '')
  const selectedCityValue =
    selectedTicket && isSelectionCitySlug(selectedTicket.slug)
      ? selectedTicket.slug
      : firstCitySlug

  // Helper to switch to next/previous city subticket
  const currentCityIndex = selectedTicket
    ? selectionCities.findIndex((c) => c.slug === selectedTicket.slug)
    : -1

  const selectNextCity = () => {
    if (selectionCities.length === 0) return
    const nextIdx = (currentCityIndex + 1) % selectionCities.length
    handleSelectTicket(selectionCities[nextIdx].slug)
  }

  const selectPrevCity = () => {
    if (selectionCities.length === 0) return
    const prevIdx = (currentCityIndex - 1 + selectionCities.length) % selectionCities.length
    handleSelectTicket(selectionCities[prevIdx].slug)
  }

  const minCityPriceLabel = useMemo(() => {
    const priced = selectionCities.filter((c) => c.ticketTypes.length > 0)
    if (priced.length === 0) return ''
    const minPaise = Math.min(...priced.map((c) => c.minPricePaise))
    return formatPaiseToInr(minPaise)
  }, [selectionCities])

  return (
    <div className="min-h-screen bg-[#0B0B0A] text-[#F2E9D7] flex flex-col justify-between">
      {/* ─── Top Page Bar with Back Button ─── */}
      <header className="sticky top-0 z-[100] w-full border-b border-white/10 bg-[#0B0B0A]/95 backdrop-blur-md">
        <div className="mx-auto flex h-20 max-w-[1496px] items-center justify-between px-4 sm:px-8 lg:px-16">
          <button
            onClick={navigateToHome}
            className="flex items-center gap-3 group cursor-pointer"
            aria-label="Back to home"
          >
            <img
              src={belLogo}
              alt="BEL Logo"
              className="h-10 w-auto object-contain transition-transform duration-300 group-hover:scale-105 filter drop-shadow-[0_2px_10px_rgba(197,161,90,0.4)]"
            />
            <span className="font-heading text-xs tracking-[0.24em] text-[#C5A15A] uppercase hidden sm:inline">
              OFFICIAL TICKETS
            </span>
          </button>

          <button
            onClick={navigateToHome}
            className="group inline-flex items-center gap-2 border border-[#C5A15A]/60 bg-[#191816] px-5 py-2 font-heading text-xs font-semibold tracking-[0.2em] text-[#F2E9D7] uppercase transition-all duration-300 hover:border-[#C5A15A] hover:bg-[#C5A15A] hover:text-[#0B0B0A] cursor-pointer"
          >
            <span>←</span>
            <span>BACK TO MAIN SITE</span>
          </button>
        </div>
      </header>

      {/* ─── Main Ticket Page Content ─── */}
      <main className="mx-auto w-full max-w-[1496px] px-4 sm:px-8 lg:px-16 py-10 sm:py-14 flex-1">
        {/* Header */}
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 pb-8 border-b border-white/10">
          <div>
            <div className="flex items-center gap-2.5">
              <span className="font-heading text-xs font-semibold tracking-[0.3em] text-[#C5A15A] uppercase">
                SEASON {activeSeason} · OFFICIAL MATCH TICKETS
              </span>
              <span className="h-[1px] w-8 bg-[#C5A15A]" />
            </div>

            <h1 className="mt-2 font-display text-4xl sm:text-5xl md:text-6xl lg:text-7xl leading-[0.88] tracking-[0.01em] uppercase text-[#F2E9D7]">
              SELECT YOUR <span className="text-[#C5A15A]">PASS.</span>
            </h1>

            <p className="mt-3 font-body text-xs sm:text-sm text-[#A7A095] max-w-2xl leading-relaxed">
              Official tickets for all Season {activeSeason} championship events and regional Selection Tour trials. Select an event below to preview your pass and complete reservation.
            </p>
          </div>

          <div className="self-start lg:self-end flex flex-wrap items-center gap-3">
            {/* Season 1 / Season 2 Toggle */}
            <div
              role="group"
              aria-label="Select Season"
              className="inline-flex border border-[#C5A15A]/60 bg-[#191816] p-1"
            >
              {([1, 2] as const).map((season) => {
                const isActive = activeSeason === season
                return (
                  <button
                    key={season}
                    type="button"
                    onClick={() => handleSelectSeason(season)}
                    aria-pressed={isActive}
                    className={`px-4 py-1.5 font-heading text-xs font-bold tracking-[0.2em] uppercase transition-all cursor-pointer ${
                      isActive
                        ? 'bg-[#C5A15A] text-[#0B0B0A]'
                        : 'text-[#F2E9D7] hover:text-[#C5A15A]'
                    }`}
                  >
                    SEASON {season}
                  </button>
                )
              })}
            </div>

            {!loading && !error && (
              <span className="inline-flex items-center gap-2 border border-[#C5A15A]/60 bg-[#C5A15A]/10 px-4 py-2 font-heading text-xs tracking-[0.2em] text-[#C5A15A] uppercase font-semibold">
                <span className="w-2 h-2 rounded-full bg-[#C5A15A] animate-ping" />
                {mainCards.length} MAIN EVENTS · {selectionCities.length} TOUR SUBTICKETS
              </span>
            )}
          </div>
        </div>

        {/* ─── Checkout Return Resume Panel ─── */}
        {returnState && (
          <div
            role={returnState.phase === 'polling' ? 'status' : 'alert'}
            className="mt-8 p-5 sm:p-6 bg-[#161513] border border-[#C5A15A]/60 shadow-[0_12px_32px_rgba(0,0,0,0.6)] animate-fadeIn"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <span className="font-heading text-[10px] font-bold tracking-[0.22em] text-[#C5A15A] uppercase block">
                  PAYMENT STATUS · RAZORPAY RETURN
                </span>
                <h2 className="mt-1 font-heading text-sm sm:text-base font-bold uppercase tracking-wider text-[#F2E9D7]">
                  {returnState.title}
                </h2>
              </div>
              {returnState.phase !== 'polling' && (
                <button
                  type="button"
                  onClick={handleDismissReturnBanner}
                  className="text-xs font-heading tracking-widest text-[#A7A095] hover:text-[#F2E9D7] uppercase cursor-pointer"
                >
                  ✕ Dismiss
                </button>
              )}
            </div>

            <div className="mt-3 flex items-start gap-3 text-xs sm:text-sm font-body text-[#F2E9D7]/90">
              {returnState.phase === 'polling' && (
                <span className="mt-1 w-2.5 h-2.5 rounded-full bg-[#C5A15A] animate-pulse shrink-0" />
              )}
              <p className="leading-relaxed">{returnState.message}</p>
            </div>

            {returnState.phase !== 'polling' && (
              <div className="mt-4 flex flex-wrap items-center gap-3">
                {returnState.canRetryCheck && (
                  <button
                    type="button"
                    onClick={handleRetryReturnCheck}
                    className="bg-[#C5A15A] text-[#0B0B0A] px-5 py-2.5 font-heading text-xs font-bold tracking-[0.16em] uppercase hover:brightness-110 transition-all cursor-pointer"
                  >
                    Check status again
                  </button>
                )}
                <a
                  href="#/recover"
                  className={
                    returnState.canRetryCheck
                      ? 'border border-[#C5A15A]/60 px-4 py-2.5 font-heading text-xs font-bold tracking-[0.16em] text-[#C5A15A] uppercase hover:bg-[#C5A15A] hover:text-[#0B0B0A] transition-colors'
                      : 'bg-[#C5A15A] text-[#0B0B0A] px-5 py-2.5 font-heading text-xs font-bold tracking-[0.16em] uppercase hover:brightness-110 transition-all'
                  }
                >
                  Recover Your Pass →
                </a>
                <button
                  type="button"
                  onClick={handleDismissReturnBanner}
                  className="border border-white/20 px-4 py-2.5 font-heading text-xs font-bold tracking-[0.16em] text-[#A7A095] uppercase hover:text-[#F2E9D7] hover:border-white/40 transition-colors cursor-pointer"
                >
                  Browse Event Passes
                </button>
              </div>
            )}
          </div>
        )}

        {/* ─── Loading State ─── */}
        {loading && (
          <div className="mt-8 space-y-6" aria-busy="true" aria-live="polite">
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3 sm:gap-4">
              {Array.from({ length: 5 }).map((_, idx) => (
                <div
                  key={idx}
                  className="min-h-[148px] border border-white/10 bg-[#121110] p-4 animate-pulse flex flex-col justify-between"
                >
                  <div className="space-y-2">
                    <div className="h-4 w-24 bg-[#C5A15A]/20" />
                    <div className="h-4 w-3/4 bg-white/10" />
                    <div className="h-3 w-full bg-white/5" />
                  </div>
                  <div className="h-6 w-20 bg-[#C5A15A]/20 mt-4" />
                </div>
              ))}
            </div>

            <div className="border border-[#C5A15A]/25 bg-[#121110] p-10 text-center animate-pulse">
              <p className="font-heading text-xs font-bold tracking-[0.25em] text-[#C5A15A] uppercase">
                LOADING OFFICIAL SEASON PASSES...
              </p>
            </div>
          </div>
        )}

        {/* ─── API Error State ─── */}
        {!loading && error && (
          <div className="mt-8 border border-[#DC2626]/60 bg-[#191816] p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <span className="font-heading text-xs font-bold tracking-[0.22em] text-[#DC2626] uppercase block">
                UNABLE TO LOAD TICKETS
              </span>
              <p className="mt-1.5 font-body text-sm text-[#F2E9D7]">
                {error}
              </p>
            </div>
            <button
              type="button"
              onClick={handleRetry}
              className="self-start sm:self-auto border border-[#C5A15A] bg-[#C5A15A] text-[#0B0B0A] px-6 py-2.5 font-heading text-xs font-bold tracking-[0.2em] uppercase hover:brightness-110 transition-all cursor-pointer"
            >
              RETRY →
            </button>
          </div>
        )}

        {/* ─── Empty State ─── */}
        {!loading && !error && !selectedTicket && (
          <div className="mt-8 border border-[#C5A15A]/30 bg-[#141210] p-8 text-center">
            <p className="font-heading text-xs font-bold tracking-[0.24em] text-[#C5A15A] uppercase">
              NO EVENTS AVAILABLE FOR SEASON {activeSeason}
            </p>
          </div>
        )}

        {/* ─── Loaded Catalogue ─── */}
        {!loading && !error && selectedTicket && (
          <>
            {/* ─── Mobile View Ticket Selectors (Drop-down lists) ─── */}
            <div className="mt-6 block sm:hidden space-y-3">
              {/* Main Event Pass Dropdown */}
              <div className="bg-[#141210] border border-[#C5A15A]/60 p-3.5 shadow-[0_4px_20px_rgba(0,0,0,0.6)]">
                <div className="flex items-center justify-between mb-2">
                  <label htmlFor="mobile-ticket-select" className="font-heading text-[11px] font-bold tracking-[0.2em] text-[#C5A15A] uppercase flex items-center gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#C5A15A]" />
                    SELECT EVENT PASS
                  </label>
                  <span className="text-[9.5px] font-heading font-semibold text-[#A7A095] uppercase">
                    {mainCards.length} OFFICIAL PASSES
                  </span>
                </div>

                <div className="relative">
                  <select
                    id="mobile-ticket-select"
                    value={selectedMainEventValue}
                    onChange={(e) => {
                      const val = e.target.value
                      if (val === selectionSummarySlug) {
                        handleSelectTicket(firstCitySlug)
                      } else {
                        handleSelectTicket(val)
                      }
                    }}
                    className="w-full appearance-none bg-[#0B0B0A] border border-white/20 text-[#F2E9D7] font-heading text-xs font-bold uppercase tracking-wider py-3.5 pl-3.5 pr-10 focus:border-[#C5A15A] focus:outline-none transition-colors cursor-pointer"
                  >
                    {mainCards.map((m) => (
                      <option key={m.slug} value={m.slug} className="bg-[#161513] text-[#F2E9D7] py-2">
                        {m.name} · {m.discountPrice}{m.isSoldOut ? ' · SOLD OUT' : ''}
                      </option>
                    ))}
                  </select>
                  <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center px-3.5 text-[#C5A15A]">
                    <svg className="w-4 h-4 fill-current" viewBox="0 0 20 20">
                      <path d="M5.293 7.293a1 1 0 011.414 0L10 10.586l3.293-3.293a1 1 0 111.414 1.414l-4 4a1 1 0 01-1.414 0l-4-4a1 1 0 010-1.414z" />
                    </svg>
                  </div>
                </div>
              </div>

              {/* Selection Tour City Dropdown: only appears if user selects Selection Tour */}
              {isSelectionTourActive && selectionCities.length > 0 && (
                <div className="bg-[#161513] border border-[#C8B78B] p-3.5 shadow-[0_4px_20px_rgba(200,183,139,0.2)] animate-fadeIn">
                  <div className="flex items-center justify-between mb-2">
                    <label htmlFor="mobile-city-select" className="font-heading text-[11px] font-bold tracking-[0.2em] text-[#C8B78B] uppercase flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#C8B78B] animate-pulse" />
                      CHOOSE SELECTION TOUR PLACE
                    </label>
                    <span className="text-[9px] font-heading font-bold text-[#C8B78B] uppercase px-1.5 py-0.5 border border-[#C8B78B]/40 bg-[#C8B78B]/10">
                      {selectionCities.length} CITIES{minCityPriceLabel ? ` · ${minCityPriceLabel}` : ''}
                    </span>
                  </div>

                  <div className="relative">
                    <select
                      id="mobile-city-select"
                      value={selectedCityValue}
                      onChange={(e) => handleSelectTicket(e.target.value)}
                      className="w-full appearance-none bg-[#0B0B0A] border border-[#C8B78B]/70 text-[#F2E9D7] font-heading text-xs font-bold uppercase tracking-wider py-3.5 pl-3.5 pr-10 focus:border-[#C8B78B] focus:outline-none transition-colors cursor-pointer"
                    >
                      {selectionCities.map((city) => (
                        <option key={city.slug} value={city.slug} className="bg-[#161513] text-[#F2E9D7] py-2">
                          {city.city}{city.franchiseName ? ` (${city.franchiseName})` : ''} · {city.date}{city.isSoldOut ? ' · SOLD OUT' : ''}
                        </option>
                      ))}
                    </select>
                    <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center px-3.5 text-[#C8B78B]">
                      <svg className="w-4 h-4 fill-current" viewBox="0 0 20 20">
                        <path d="M5.293 7.293a1 1 0 011.414 0L10 10.586l3.293-3.293a1 1 0 111.414 1.414l-4 4a1 1 0 01-1.414 0l-4-4a1 1 0 010-1.414z" />
                      </svg>
                    </div>
                  </div>

                  <div className="mt-2 flex items-center justify-between text-[10px] font-heading text-[#A7A095]">
                    <span className="truncate mr-2">Venue: <strong className="text-[#F2E9D7]">{selectedTicket.venue}</strong></span>
                    <span className="text-[#C8B78B] font-bold shrink-0">{selectedTicket.date}</span>
                  </div>
                </div>
              )}
            </div>

            {/* ─── Main Event Ticket Selector Cards (Desktop / Tablet View) ─── */}
            <div
              className={`hidden sm:grid mt-8 grid-cols-1 sm:grid-cols-2 md:grid-cols-3 ${
                MAIN_GRID_COLS[mainCards.length] ?? 'lg:grid-cols-5'
              } gap-3 sm:gap-4`}
            >
              {mainCards.map((t) => {
                const isSelected =
                  t.slug === selectedTicket.slug ||
                  (Boolean(t.isSelectionGroup) && isSelectionTourActive)
                const isDarkT = isDarkColor(t.color)

                return (
                  <button
                    key={t.slug}
                    onClick={() => {
                      if (t.isSelectionGroup) {
                        handleSelectTicket(firstCitySlug)
                      } else {
                        handleSelectTicket(t.slug)
                      }
                    }}
                    className={`text-left p-4 border transition-all duration-300 relative flex flex-col justify-between min-h-[148px] group cursor-pointer ${
                      isSelected
                        ? 'bg-[#191816] shadow-[0_0_24px_rgba(0,0,0,0.8)]'
                        : 'bg-[#121110] border-white/5 hover:border-white/30 hover:bg-[#191816]'
                    } ${t.isSoldOut ? 'opacity-65' : ''}`}
                    style={{
                      borderColor: isSelected ? (isDarkT ? '#F2E9D7' : t.color) : undefined,
                      boxShadow: isSelected
                        ? isDarkT
                          ? '0 0 24px rgba(255,255,255,0.25)'
                          : `0 0 24px ${t.color}40`
                        : undefined,
                    }}
                  >
                    <div>
                      <div className="flex items-center justify-between mb-2 gap-1.5">
                        <span
                          className="font-heading text-[9px] tracking-[0.16em] uppercase px-1.5 py-0.5 font-bold"
                          style={{
                            background: t.color,
                            color: t.inkColor || (isDarkT ? '#F2E9D7' : '#1F2A30'),
                            border: isDarkT ? '1px solid rgba(255,255,255,0.3)' : undefined,
                          }}
                        >
                          {t.badgeLabel}
                        </span>
                        {t.isSoldOut ? (
                          <span className="font-heading text-[9px] tracking-[0.14em] uppercase px-1.5 py-0.5 font-bold bg-[#DC2626]/20 text-[#F87171] border border-[#DC2626]/50">
                            SOLD OUT
                          </span>
                        ) : (
                          isSelected && (
                            <span
                              className="w-2 h-2 rounded-full animate-pulse"
                              style={{ background: isDarkT ? '#FFFFFF' : t.color }}
                            />
                          )
                        )}
                      </div>

                      <h3
                        className="font-heading text-xs sm:text-[13px] font-bold text-[#F2E9D7] tracking-wider uppercase transition-colors leading-snug"
                        style={{
                          color: isSelected ? (isDarkT ? '#FFFFFF' : t.color) : undefined,
                        }}
                      >
                        {t.name}
                      </h3>

                      <p className="mt-1 font-body text-[11px] text-[#A7A095] line-clamp-2 leading-tight">
                        {t.description}
                      </p>

                      {!t.isSelectionGroup && !t.isSoldOut && t.totalRemaining > 0 && (
                        <span
                          className="mt-1.5 inline-block font-heading text-[9px] font-bold tracking-[0.16em] uppercase"
                          style={{ color: stockColor(t.totalRemaining, capacityOf(t)) }}
                        >
                          {remainingLabel(t.totalRemaining)}
                        </span>
                      )}
                    </div>

                    <div className="mt-3 pt-2.5 border-t border-white/10 flex items-baseline gap-2">
                      {t.originalPrice && (
                        <span className="text-xs text-[#A7A095] line-through font-medium">
                          {t.originalPrice}
                        </span>
                      )}
                      <span
                        className="font-display text-xl sm:text-2xl font-bold"
                        style={{ color: isDarkT ? '#FFFFFF' : t.color }}
                      >
                        {t.discountPrice}
                      </span>
                      {t.priceSuffix && (
                        <span className="text-[9px] text-[#A7A095] tracking-wider uppercase">
                          {t.priceSuffix}
                        </span>
                      )}
                    </div>
                  </button>
                )
              })}
            </div>

            {/* ─── Selection Tour City Subtickets Sub-Bar (Desktop / Tablet View) ─── */}
            {isSelectionTourActive && selectionCities.length > 0 && (
              <div className="hidden sm:block mt-6 border border-[#C8B78B]/40 bg-[#161513] p-4 sm:p-5 transition-all duration-300">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-white/10">
                  <div className="flex items-center gap-2.5">
                    <span className="w-2 h-2 rounded-full bg-[#C8B78B] animate-pulse" />
                    <span className="font-heading text-xs font-bold tracking-[0.22em] text-[#C8B78B] uppercase">
                      SEASON {activeSeason} SELECTION TOUR · {selectionCities.length} CITY SUBTICKETS
                    </span>
                    <span className="hidden md:inline font-heading text-[10px] tracking-wider text-[#A7A095] uppercase border-l border-white/15 pl-2.5">
                      {minCityPriceLabel ? `${minCityPriceLabel} PASS · ` : ''}EXACT SAME BEL FORMAT
                    </span>
                  </div>

                  <div className="flex items-center gap-2 self-start sm:self-auto">
                    <button
                      onClick={() => setViewAllSubtickets(!viewAllSubtickets)}
                      className="border border-[#C8B78B]/60 bg-[#C8B78B]/10 px-3 py-1.5 font-heading text-[10px] sm:text-[11px] font-bold tracking-[0.16em] text-[#C8B78B] uppercase hover:bg-[#C8B78B] hover:text-[#0B0B0A] transition-colors cursor-pointer"
                    >
                      {viewAllSubtickets
                        ? '← SINGLE TICKET VIEW'
                        : `VIEW ALL ${selectionCities.length} CITY PASSES →`}
                    </button>
                  </div>
                </div>

                {/* City Cards Grid */}
                <div className="mt-3.5 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 sm:gap-3">
                  {selectionCities.map((cityTicket) => {
                    const isCityActive = selectedTicket.slug === cityTicket.slug
                    return (
                      <button
                        key={cityTicket.slug}
                        onClick={() => handleSelectTicket(cityTicket.slug)}
                        className={`text-left p-3 border transition-all duration-300 relative flex flex-col justify-between group cursor-pointer ${
                          isCityActive
                            ? 'bg-[#22201D] border-[#C8B78B] shadow-[0_0_16px_rgba(200,183,139,0.35)]'
                            : 'bg-[#121110] border-white/10 hover:border-[#C8B78B]/50 hover:bg-[#1a1917]'
                        } ${cityTicket.isSoldOut ? 'opacity-65' : ''}`}
                      >
                        <div>
                          <div className="flex items-center justify-between mb-2">
                            {cityTicket.franchiseLogo && (
                              <img
                                src={cityTicket.franchiseLogo}
                                alt={cityTicket.city}
                                className="w-12 h-12 sm:w-14 sm:h-14 object-contain filter drop-shadow-[0_4px_8px_rgba(0,0,0,0.8)] transition-transform duration-300 group-hover:scale-110"
                              />
                            )}
                            {cityTicket.isSoldOut ? (
                              <span className="font-heading text-[8.5px] tracking-[0.12em] uppercase px-1.5 py-0.5 font-bold bg-[#DC2626]/20 text-[#F87171] border border-[#DC2626]/50">
                                SOLD OUT
                              </span>
                            ) : (
                              isCityActive && (
                                <span className="w-2 h-2 rounded-full bg-[#C8B78B] animate-pulse" />
                              )
                            )}
                          </div>

                          <h4
                            className={`font-heading text-xs sm:text-[13px] font-bold tracking-wider uppercase transition-colors ${
                              isCityActive ? 'text-[#C8B78B]' : 'text-[#F2E9D7] group-hover:text-[#C8B78B]'
                            }`}
                          >
                            {cityTicket.city}
                          </h4>

                          {cityTicket.franchiseName && (
                            <p className="font-heading text-[10px] text-[#A7A095] tracking-wide uppercase mt-0.5">
                              {cityTicket.franchiseName}
                            </p>
                          )}

                          <div className="mt-1.5 font-heading text-[10px] font-semibold text-[#C8B78B]/90 tracking-wider">
                            {cityTicket.date}
                          </div>

                          {!cityTicket.isSoldOut && cityTicket.totalRemaining > 0 && (
                            <span
                              className="mt-1 inline-block font-heading text-[9px] font-bold tracking-[0.14em] uppercase"
                              style={{ color: stockColor(cityTicket.totalRemaining, capacityOf(cityTicket)) }}
                            >
                              {remainingLabel(cityTicket.totalRemaining)}
                            </span>
                          )}
                        </div>

                        <div className="mt-3 pt-2 border-t border-white/10 flex items-baseline justify-between">
                          {cityTicket.originalPrice ? (
                            <span className="text-[10px] text-[#A7A095] line-through">
                              {cityTicket.originalPrice}
                            </span>
                          ) : (
                            <span />
                          )}
                          <span className="font-display text-base font-bold text-[#C8B78B]">
                            {cityTicket.discountPrice}
                          </span>
                        </div>
                      </button>
                    )
                  })}
                </div>
              </div>
            )}

            {/* ─── Premium Action Bar (Themed with Selected Ticket Color) ─── */}
            <div
              className="mt-8 p-4 bg-[#191816] border flex flex-wrap items-center justify-between gap-4 transition-colors"
              style={{ borderColor: isDarkSelected ? 'rgba(255,255,255,0.25)' : `${ticketColor}60` }}
            >
              <div className="flex items-center gap-3">
                <span
                  className="px-2.5 py-1 font-heading text-[10px] font-bold tracking-widest uppercase"
                  style={{
                    background: ticketColor,
                    color: ticketInk,
                    border: isDarkSelected ? '1px solid rgba(255,255,255,0.3)' : undefined,
                  }}
                >
                  {selectedTicket.isSoldOut ? 'SOLD OUT' : selectedTicket.badgeLabel}
                </span>
                <div>
                  <span className="font-heading text-sm font-bold text-[#F2E9D7] uppercase tracking-wide block">
                    {selectedTicket.name} {selectedTicket.franchiseName && `— ${selectedTicket.franchiseName}`}
                  </span>
                  <span className="font-body text-xs text-[#A7A095]">
                    {selectedTicket.date} · {selectedTicket.venue}
                  </span>
                  {!selectedTicket.isSoldOut &&
                    !selectedTicket.isSelectionGroup &&
                    selectedTicket.totalRemaining > 0 && (
                      <span
                        className="mt-0.5 block font-heading text-[10px] font-bold tracking-[0.16em] uppercase"
                        style={{
                          color: stockColor(selectedTicket.totalRemaining, capacityOf(selectedTicket)),
                        }}
                      >
                        {remainingLabel(selectedTicket.totalRemaining)} ·{' '}
                        {selectedTicket.ticketTypes[0]?.name ?? 'PASS'}
                      </span>
                    )}
                </div>
              </div>

              <div className="flex items-center gap-4">
                {/* City Nav Pills when inside Selection Tour */}
                {isSelectionTourActive && currentCityIndex >= 0 && (
                  <div className="hidden sm:flex items-center gap-1.5 border border-white/10 px-2.5 py-1 bg-[#121110]">
                    <button
                      onClick={selectPrevCity}
                      className="px-2 py-0.5 text-xs text-[#A7A095] hover:text-[#C8B78B] font-heading font-bold uppercase transition-colors cursor-pointer"
                      title="Previous City"
                    >
                      ← PREV
                    </button>
                    <span className="text-[10px] text-[#C8B78B] font-heading font-semibold px-1">
                      {currentCityIndex + 1} / {selectionCities.length}
                    </span>
                    <button
                      onClick={selectNextCity}
                      className="px-2 py-0.5 text-xs text-[#A7A095] hover:text-[#C8B78B] font-heading font-bold uppercase transition-colors cursor-pointer"
                      title="Next City"
                    >
                      NEXT →
                    </button>
                  </div>
                )}

                <div className="text-right">
                  <span className="block text-[10px] font-heading tracking-wider text-[#A7A095] uppercase">
                    PRICE
                  </span>
                  <span
                    className="font-display text-xl sm:text-2xl font-bold"
                    style={{ color: isDarkSelected ? '#FFFFFF' : ticketColor }}
                  >
                    {selectedTicket.discountPrice}{' '}
                    {selectedTicket.originalPrice && (
                      <span className="text-xs text-[#A7A095] line-through font-normal ml-1">
                        {selectedTicket.originalPrice}
                      </span>
                    )}
                  </span>
                </div>

                <button
                  disabled={selectedTicket.isSoldOut || selectedTicket.ticketTypes.length === 0}
                  onClick={() => startCheckout(selectedTicket)}
                  className={`px-7 sm:px-9 py-3 font-heading text-xs sm:text-sm font-bold tracking-[0.2em] uppercase shadow-[0_4px_16px_rgba(0,0,0,0.4)] transition-all ${
                    selectedTicket.isSoldOut || selectedTicket.ticketTypes.length === 0
                      ? 'opacity-50 cursor-not-allowed'
                      : 'hover:brightness-110 active:scale-95 cursor-pointer'
                  }`}
                  style={{
                    background: ticketColor,
                    color: ticketInk,
                    border: isDarkSelected ? '1px solid rgba(255,255,255,0.35)' : undefined,
                  }}
                >
                  {selectedTicket.isSoldOut ? 'SOLD OUT' : 'BOOK THIS PASS →'}
                </button>
              </div>
            </div>

            {/* ─── Real Razorpay Checkout Panel ─── */}
            {checkoutOpen && !selectedTicket.isSoldOut && selectedTicket.ticketTypes.length > 0 && (
              <div
                ref={checkoutPanelRef}
                className="mt-4 p-5 sm:p-6 bg-[#161513] border border-[#C5A15A]/50 shadow-[0_12px_32px_rgba(0,0,0,0.6)] animate-fadeIn"
              >
                <div className="flex items-start justify-between gap-4 pb-4 border-b border-white/10">
                  <div>
                    <span className="font-heading text-[10px] font-bold tracking-[0.22em] text-[#C5A15A] uppercase block">
                      OFFICIAL CHECKOUT · RAZORPAY SECURED
                    </span>
                    <h3 className="mt-1 font-heading text-sm sm:text-base font-bold uppercase tracking-wider text-[#F2E9D7]">
                      {selectedTicket.name}
                      {selectedTicket.ticketTypes[0]?.name ? ` — ${selectedTicket.ticketTypes[0].name}` : ''}
                    </h3>
                    <p className="font-body text-xs text-[#A7A095]">
                      {selectedTicket.date} · {selectedTicket.venue}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={checkoutPhase === 'creating'}
                    onClick={() => resetCheckout(true)}
                    className="text-xs font-heading tracking-widest text-[#A7A095] hover:text-[#F2E9D7] uppercase cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    ✕ Close
                  </button>
                </div>

                {serverAmountPaise !== null && (
                  <div className="mt-4 px-3.5 py-2.5 bg-[#0B0B0A] border border-[#C5A15A]/40 flex items-center justify-between">
                    <span className="font-heading text-[10px] tracking-[0.2em] text-[#A7A095] uppercase">
                      ORDER TOTAL (SERVER VERIFIED)
                    </span>
                    <span className="font-display text-lg font-bold text-[#C5A15A]">
                      {formatPaiseToInr(serverAmountPaise)}
                    </span>
                  </div>
                )}

                {checkoutError && (
                  <div
                    role="alert"
                    className="mt-4 px-3.5 py-3 bg-[#DC2626]/10 border border-[#DC2626]/50 text-[#FCA5A5] font-body text-xs"
                  >
                    {checkoutError}
                  </div>
                )}

                {checkoutNotice && (
                  <div className="mt-4 px-3.5 py-3 bg-[#C5A15A]/10 border border-[#C5A15A]/40 text-[#F2E9D7] font-body text-xs">
                    {checkoutNotice}
                  </div>
                )}

                {(checkoutPhase === 'form' || checkoutPhase === 'creating') && (
                  <form onSubmit={handleCheckoutSubmit} noValidate className="mt-4 space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label
                          htmlFor="bel-checkout-name"
                          className="block font-heading text-[10px] font-bold tracking-[0.18em] text-[#C5A15A] uppercase mb-1.5"
                        >
                          Full Name
                        </label>
                        <input
                          id="bel-checkout-name"
                          type="text"
                          autoComplete="name"
                          maxLength={80}
                          disabled={checkoutPhase === 'creating'}
                          value={buyerName}
                          onChange={(e) => {
                            setBuyerName(e.target.value)
                            if (fieldErrors.name) setFieldErrors((prev) => ({ ...prev, name: undefined }))
                          }}
                          placeholder="e.g. Arjun Kumar"
                          className="w-full bg-[#0B0B0A] border border-white/15 px-3.5 py-2.5 text-sm font-body text-[#F2E9D7] placeholder:text-[#A7A095]/50 focus:border-[#C5A15A] focus:outline-none disabled:opacity-60"
                        />
                        {fieldErrors.name && (
                          <p className="mt-1 text-xs font-body text-[#F87171]">{fieldErrors.name}</p>
                        )}
                      </div>

                      <div>
                        <label
                          htmlFor="bel-checkout-email"
                          className="block font-heading text-[10px] font-bold tracking-[0.18em] text-[#C5A15A] uppercase mb-1.5"
                        >
                          Email Address
                        </label>
                        <input
                          id="bel-checkout-email"
                          type="email"
                          autoComplete="email"
                          maxLength={160}
                          disabled={checkoutPhase === 'creating'}
                          value={buyerEmail}
                          onChange={(e) => {
                            setBuyerEmail(e.target.value)
                            if (fieldErrors.email) setFieldErrors((prev) => ({ ...prev, email: undefined }))
                          }}
                          placeholder="you@example.com"
                          className="w-full bg-[#0B0B0A] border border-white/15 px-3.5 py-2.5 text-sm font-body text-[#F2E9D7] placeholder:text-[#A7A095]/50 focus:border-[#C5A15A] focus:outline-none disabled:opacity-60"
                        />
                        {fieldErrors.email && (
                          <p className="mt-1 text-xs font-body text-[#F87171]">{fieldErrors.email}</p>
                        )}
                      </div>

                      <div>
                        <label
                          htmlFor="bel-checkout-phone"
                          className="block font-heading text-[10px] font-bold tracking-[0.18em] text-[#C5A15A] uppercase mb-1.5"
                        >
                          10-Digit Mobile Number (India)
                        </label>
                        <input
                          id="bel-checkout-phone"
                          type="tel"
                          inputMode="numeric"
                          autoComplete="tel-national"
                          maxLength={10}
                          disabled={checkoutPhase === 'creating'}
                          value={buyerPhone}
                          onChange={(e) => {
                            setBuyerPhone(e.target.value.replace(/\D/g, '').slice(0, 10))
                            if (fieldErrors.phone) setFieldErrors((prev) => ({ ...prev, phone: undefined }))
                          }}
                          placeholder="9876543210"
                          className="w-full bg-[#0B0B0A] border border-white/15 px-3.5 py-2.5 text-sm font-body text-[#F2E9D7] placeholder:text-[#A7A095]/50 focus:border-[#C5A15A] focus:outline-none disabled:opacity-60"
                        />
                        {fieldErrors.phone && (
                          <p className="mt-1 text-xs font-body text-[#F87171]">{fieldErrors.phone}</p>
                        )}
                      </div>

                      <div>
                        <label
                          htmlFor="bel-checkout-qty"
                          className="block font-heading text-[10px] font-bold tracking-[0.18em] text-[#C5A15A] uppercase mb-1.5"
                        >
                          Quantity (1–10)
                        </label>
                        <input
                          id="bel-checkout-qty"
                          type="number"
                          min={1}
                          max={10}
                          step={1}
                          disabled={checkoutPhase === 'creating'}
                          value={quantityInput}
                          onChange={(e) => {
                            setQuantityInput(e.target.value)
                            if (fieldErrors.qty) setFieldErrors((prev) => ({ ...prev, qty: undefined }))
                          }}
                          className="w-full bg-[#0B0B0A] border border-white/15 px-3.5 py-2.5 text-sm font-body text-[#F2E9D7] focus:border-[#C5A15A] focus:outline-none disabled:opacity-60"
                        />
                        {fieldErrors.qty && (
                          <p className="mt-1 text-xs font-body text-[#F87171]">{fieldErrors.qty}</p>
                        )}
                      </div>
                    </div>

                    <div className="pt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <p className="font-body text-[11px] text-[#A7A095]">
                        Exact payable amount is confirmed by the server before Razorpay opens. Tickets are delivered immediately after webhook verification.
                      </p>
                      <button
                        type="submit"
                        disabled={checkoutPhase === 'creating'}
                        className="shrink-0 bg-[#C5A15A] text-[#0B0B0A] px-7 py-3 font-heading text-xs font-bold tracking-[0.2em] uppercase hover:brightness-110 active:scale-95 transition-all cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                      >
                        {checkoutPhase === 'creating' ? 'Securing your pass…' : 'Continue to Payment →'}
                      </button>
                    </div>
                  </form>
                )}

                {checkoutPhase === 'razorpay' && (
                  <div className="mt-4 py-3 flex items-center gap-3 text-xs font-body text-[#A7A095]">
                    <span className="w-2.5 h-2.5 rounded-full bg-[#C5A15A] animate-pulse shrink-0" />
                    <span>Complete your payment in the Razorpay checkout window…</span>
                  </div>
                )}

                {checkoutPhase === 'polling' && (
                  <div className="mt-4 py-3 flex items-center gap-3 text-xs font-body text-[#F2E9D7]">
                    <span className="w-2.5 h-2.5 rounded-full bg-[#C5A15A] animate-pulse shrink-0" />
                    <span>Confirming your payment with Razorpay and issuing your official pass…</span>
                  </div>
                )}

                {checkoutPhase === 'dismissed' && (
                  <div className="mt-4 flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={handleResumeStatusCheck}
                      className="bg-[#C5A15A] text-[#0B0B0A] px-5 py-2.5 font-heading text-xs font-bold tracking-[0.16em] uppercase hover:brightness-110 transition-all cursor-pointer"
                    >
                      I&apos;ve completed payment — check status
                    </button>
                    <button
                      type="button"
                      onClick={handleFreshCheckout}
                      className="border border-white/20 px-4 py-2.5 font-heading text-xs font-bold tracking-[0.16em] text-[#A7A095] uppercase hover:text-[#F2E9D7] hover:border-white/40 transition-colors cursor-pointer"
                    >
                      Start a new booking
                    </button>
                    <a
                      href="#/recover"
                      className="font-body text-xs text-[#A7A095] hover:text-[#C5A15A] transition-colors"
                    >
                      Check your email or recover your pass →
                    </a>
                  </div>
                )}

                {checkoutPhase === 'expired' && (
                  <div className="mt-4 flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={handleFreshCheckout}
                      className="bg-[#C5A15A] text-[#0B0B0A] px-5 py-2.5 font-heading text-xs font-bold tracking-[0.16em] uppercase hover:brightness-110 transition-all cursor-pointer"
                    >
                      Try again
                    </button>
                    <a
                      href="#/recover"
                      className="font-body text-xs text-[#A7A095] hover:text-[#C5A15A] transition-colors"
                    >
                      Already paid? Recover your pass →
                    </a>
                  </div>
                )}

                {checkoutPhase === 'refund' && (
                  <div className="mt-4 flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={handleFreshCheckout}
                      className="border border-[#C5A15A]/60 px-4 py-2.5 font-heading text-xs font-bold tracking-[0.16em] text-[#C5A15A] uppercase hover:bg-[#C5A15A] hover:text-[#0B0B0A] transition-colors cursor-pointer"
                    >
                      Book another pass
                    </button>
                    <a
                      href="#/recover"
                      className="font-body text-xs text-[#A7A095] hover:text-[#C5A15A] transition-colors"
                    >
                      Already have a pass? Recover it →
                    </a>
                  </div>
                )}
              </div>
            )}

            {/* ─── Exact BEL Ticket Template (Single or All Subtickets View) ─── */}
            {!viewAllSubtickets ? (
              /* Single Ticket Interactive Preview */
              <div
                ref={wrapRef}
                className="mt-6 w-full overflow-hidden flex justify-center"
                style={{ height: 577 * scale + 8 }}
              >
                <BelTicket ticket={selectedTicket} scale={scale} />
              </div>
            ) : (
              /* Stacked View: All City Subtickets in Exact Same Format */
              <div className="mt-8 space-y-12">
                <div className="flex items-center justify-between pb-3 border-b border-[#C8B78B]/30">
                  <span className="font-heading text-sm font-bold tracking-[0.2em] text-[#C8B78B] uppercase">
                    ALL {selectionCities.length} SELECTION TOUR SUBTICKETS · EXACT SAME BEL FORMAT
                  </span>
                  <button
                    onClick={() => setViewAllSubtickets(false)}
                    className="text-xs font-heading text-[#A7A095] hover:text-[#F2E9D7] uppercase tracking-wider cursor-pointer"
                  >
                    ✕ Switch to Single View
                  </button>
                </div>

                {selectionCities.map((cityTicket, idx) => (
                  <div key={cityTicket.slug} className="space-y-3">
                    <div className="flex items-center justify-between px-2">
                      <div className="flex items-center gap-3">
                        <span className="font-display text-lg text-[#C8B78B]">
                          0{idx + 1}.
                        </span>
                        <span className="font-heading text-sm font-bold uppercase tracking-wider text-[#F2E9D7]">
                          {cityTicket.city}{cityTicket.franchiseName ? ` (${cityTicket.franchiseName})` : ''}
                        </span>
                        <span className="font-body text-xs text-[#A7A095]">
                          · {cityTicket.date} · {cityTicket.venue}
                        </span>
                      </div>

                      <div className="flex items-center gap-3">
                        <span className="font-display text-lg font-bold text-[#C8B78B]">
                          {cityTicket.discountPrice}{' '}
                          {cityTicket.originalPrice && (
                            <span className="text-xs text-[#A7A095] line-through font-normal">
                              {cityTicket.originalPrice}
                            </span>
                          )}
                        </span>
                        <button
                          disabled={cityTicket.isSoldOut || cityTicket.ticketTypes.length === 0}
                          onClick={() => {
                            if (cityTicket.isSoldOut || cityTicket.ticketTypes.length === 0) return
                            handleSelectTicket(cityTicket.slug)
                            setViewAllSubtickets(false)
                            startCheckout(cityTicket)
                          }}
                          className={`border border-[#C8B78B] bg-[#C8B78B]/10 px-4 py-1.5 font-heading text-xs font-bold tracking-wider uppercase transition-colors ${
                            cityTicket.isSoldOut || cityTicket.ticketTypes.length === 0
                              ? 'opacity-50 cursor-not-allowed text-[#A7A095]'
                              : 'hover:bg-[#C8B78B] hover:text-[#0B0B0A] cursor-pointer'
                          }`}
                        >
                          {cityTicket.isSoldOut ? 'SOLD OUT' : 'BOOK THIS PASS →'}
                        </button>
                      </div>
                    </div>

                    <div
                      className="w-full overflow-hidden flex justify-center"
                      style={{ height: 577 * scale + 8 }}
                    >
                      <BelTicket ticket={cityTicket} scale={scale} />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}

        <div className="mt-10 pt-6 border-t border-white/10 text-center">
          <a
            href="#/recover"
            className="font-body text-xs text-[#A7A095] hover:text-[#C5A15A] transition-colors"
          >
            Lost your ticket? <span className="text-[#C5A15A]">Recover it →</span>
          </a>
        </div>
      </main>
    </div>
  )
}
