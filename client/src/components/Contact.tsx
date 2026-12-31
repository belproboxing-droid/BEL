import { useState } from 'react'
import { api, ApiError } from '../lib/api'
import { ScrollTypeSection, ScrollTypeText } from './ScrollTypeReveal'
import belLogo from '../assets/images/bel-logo.webp'

const categories = ['FRANCHISE', 'SPONSORSHIP', 'SCOUTING', 'MEDIA', 'VIP HOSPITALITY']

export default function Contact() {
  const [selectedCat, setSelectedCat] = useState('FRANCHISE')
  const [sending, setSending] = useState(false)
  const [notice, setNotice] = useState('')
  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (sending) return
    const form = event.currentTarget
    const data = new FormData(form)
    const field = (key: string) => String(data.get(key) ?? '').trim()
    setSending(true)
    setNotice('')
    try {
      const result = await api.submitContact({
        name: field('name'),
        email: field('email'),
        category: selectedCat,
        message: field('message'),
        website: field('website'),
      })
      if (result?.accepted !== true) throw new Error('Unconfirmed submission')
      form.reset()
      setNotice('Message sent. Thank you for contacting BEL.')
    } catch (error) {
      if (error instanceof ApiError && error.status === 429) {
        setNotice('Too many attempts. Please wait a minute and try again.')
      } else if (error instanceof ApiError && error.status === 400) {
        setNotice('Please check your name, email address and message, then try again.')
      } else {
        setNotice('We couldn’t confirm your message was sent. Please retry or use the email address listed here.')
      }
    } finally {
      setSending(false)
    }
  }
  return (
    <ScrollTypeSection
      id="contact"
      className="panel relative w-full overflow-clip bg-[#0B0B0A] py-14 sm:py-16 md:py-20 flex flex-col justify-center text-[#F2E9D7]"
      style={{ '--bg': '#0B0B0A' } as React.CSSProperties}
    >
      <div className="relative z-10 mx-auto max-w-[1440px] px-6 sm:px-10 lg:px-16">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-14 items-center">
          {/* Left Column: CONTACT / LET'S BUILD THE NEXT CHAPTER. + Contact nodes (5 cols) */}
          <div className="lg:col-span-5 flex flex-col justify-between">
            <div>
              <div className="flex items-center gap-2 mb-1">
                <img src={belLogo} alt="BEL" className="w-4 h-4 object-contain filter drop-shadow-[0_1px_4px_rgba(197,161,90,0.5)]" />
                <ScrollTypeText
                  as="span"
                  className="font-heading text-xs font-semibold tracking-[0.3em] text-[#C5A15A] uppercase"
                  start={0.04}
                  end={0.24}
                >
                  CONTACT
                </ScrollTypeText>
              </div>

              <h2 className="mt-2 font-display text-4xl sm:text-5xl md:text-6xl leading-[0.9] tracking-[0.01em] text-[#F2E9D7] uppercase">
                <span className="block">
                  <ScrollTypeText as="span" start={0.16} end={0.42}>
                    LET'S BUILD
                  </ScrollTypeText>
                </span>
                <span className="block">
                  <ScrollTypeText as="span" start={0.4} end={0.65}>
                    THE NEXT CHAPTER.
                  </ScrollTypeText>
                </span>
              </h2>
            </div>

            {/* Contact Details List matching template */}
            <div className="mt-8 space-y-4 pt-6 border-t border-white/10">
              <div className="flex items-start gap-3">
                <span className="font-heading text-[10px] tracking-[0.2em] text-[#C5A15A] uppercase w-20 shrink-0 mt-0.5">
                  HOTLINE
                </span>
                <a href="tel:+918110022211" className="font-body text-xs sm:text-sm text-[#F2E9D7] hover:text-[#C5A15A] transition-colors">
                  +91 81100 22211
                </a>
              </div>

              <div className="flex items-start gap-3">
                <span className="font-heading text-[10px] tracking-[0.2em] text-[#C5A15A] uppercase w-20 shrink-0 mt-0.5">
                  EMAIL
                </span>
                <a
                  href="mailto:boxingentertainmentleague@gmail.com"
                  className="font-body text-xs sm:text-sm text-[#F2E9D7] hover:text-[#C5A15A] transition-colors truncate"
                >
                  boxingentertainmentleague@gmail.com
                </a>
              </div>

              <div className="flex items-start gap-3">
                <span className="font-heading text-[10px] tracking-[0.2em] text-[#C5A15A] uppercase w-20 shrink-0 mt-0.5">
                  HQ
                </span>
                <span className="font-body text-xs sm:text-sm text-[#A7A095]">
                  T NAGAR, CHENNAI - 600017
                </span>
              </div>

              <div className="flex items-start gap-3">
                <span className="font-heading text-[10px] tracking-[0.2em] text-[#C5A15A] uppercase w-20 shrink-0 mt-0.5">
                  INSTAGRAM
                </span>
                <a
                  href="https://www.instagram.com/belproboxing"
                  target="_blank"
                  rel="noreferrer"
                  className="font-body text-xs sm:text-sm text-[#F2E9D7] hover:text-[#C5A15A] transition-colors"
                >
                  @belproboxing
                </a>
              </div>

              <div className="flex items-start gap-3">
                <span className="font-heading text-[10px] tracking-[0.2em] text-[#C5A15A] uppercase w-20 shrink-0 mt-0.5">
                  YOUTUBE
                </span>
                <a
                  href="https://youtube.com/@belproboxing"
                  target="_blank"
                  rel="noreferrer"
                  className="font-body text-xs sm:text-sm text-[#F2E9D7] hover:text-[#C5A15A] transition-colors"
                >
                  @belproboxing
                </a>
              </div>

              <div className="flex items-start gap-3">
                <span className="font-heading text-[10px] tracking-[0.2em] text-[#C5A15A] uppercase w-20 shrink-0 mt-0.5">
                  WEB
                </span>
                <span className="font-body text-xs sm:text-sm text-[#C5A15A]">
                  belofficial.in
                </span>
              </div>
            </div>

            {/* League Mission & Governance Callout from Deck */}
            <div className="bel-ledger-crimson mt-8 p-4 flex items-start gap-3">
              <img src={belLogo} alt="BEL Crest" className="w-8 h-8 object-contain mt-0.5 shrink-0" />
              <div className="min-w-0">
                <span className="font-heading text-[9px] font-semibold tracking-[0.24em] text-[#E2C37E] uppercase block">
                  ONE RING. SIX CITIES. A STRONGER TOMORROW.
                </span>
                <p className="mt-1 font-body text-[11px] sm:text-xs text-[#A7A095] leading-relaxed">
                  BEL is structured with professional governance, athlete insurance &amp; structured championship-pathway training. Direct queries for franchise acquisition, title sponsorship and athlete scouting are processed by our executive legal desk.
                </p>
              </div>
            </div>
          </div>

          {/* Right Column: SEND A MESSAGE Form matching template (7 cols) */}
          <div className="bel-ledger lg:col-span-7 p-7 sm:p-9 border-t-2 border-t-[#C5A15A]/65">
            <span className="font-heading text-xs font-semibold tracking-[0.26em] text-[#C5A15A] uppercase block mb-4">
              SEND A MESSAGE
            </span>

            <div className="flex flex-wrap gap-2 mb-5">
              {categories.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  aria-pressed={selectedCat === cat}
                  disabled={sending}
                  onClick={() => { setSelectedCat(cat); setNotice('') }}
                  className={`px-3 py-1 font-heading text-[10px] sm:text-[11px] tracking-[0.18em] uppercase cursor-pointer ${selectedCat === cat ? 'bel-btn-gold font-semibold' : 'bel-btn-black'}`}
                >
                  <span>{cat}</span>
                </button>
              ))}
            </div>
            <form onSubmit={handleSubmit} onInput={() => setNotice('')} className="space-y-4">
              <input type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden="true" className="sr-only" />
              <div>
                <input
                  type="text"
                  required
                  readOnly={sending}
                  autoComplete="name"
                  name="name"
                  aria-label="Your name"
                  maxLength={80}
                  placeholder="Your Name"
                  className="w-full bg-[#0B0B0A] border border-white/10 focus:border-[#C5A15A] focus-visible:ring-1 focus-visible:ring-[#C5A15A] px-4 py-3 font-body text-xs sm:text-sm text-[#F2E9D7] placeholder-[#A7A095]/40 outline-none transition-colors"
                />
              </div>

              <div>
                <input
                  type="email"
                  required
                  readOnly={sending}
                  autoComplete="email"
                  name="email"
                  aria-label="Your email address"
                  maxLength={254}
                  placeholder="Your Email"
                  className="w-full bg-[#0B0B0A] border border-white/10 focus:border-[#C5A15A] focus-visible:ring-1 focus-visible:ring-[#C5A15A] px-4 py-3 font-body text-xs sm:text-sm text-[#F2E9D7] placeholder-[#A7A095]/40 outline-none transition-colors"
                />
              </div>

              <div>
                <textarea
                  rows={4}
                  required
                  readOnly={sending}
                  name="message"
                  aria-label="Your message"
                  maxLength={1000}
                  placeholder="Your Message"
                  className="w-full bg-[#0B0B0A] border border-white/10 focus:border-[#C5A15A] focus-visible:ring-1 focus-visible:ring-[#C5A15A] px-4 py-3 font-body text-xs sm:text-sm text-[#F2E9D7] placeholder-[#A7A095]/40 outline-none transition-colors resize-none"
                />
              </div>

              <button
                type="submit"
                disabled={sending}
                className="bel-btn-gold w-full py-3.5 font-heading text-xs tracking-[0.24em] font-semibold uppercase cursor-pointer"
              >
                <span>{sending ? 'SENDING…' : 'SEND MESSAGE →'}</span>
              </button>
              <p role="status" className="min-h-4 font-body text-xs text-[#E2C37E]">
                {sending ? 'Sending your message…' : notice}
              </p>
            </form>
          </div>
        </div>
      </div>
    </ScrollTypeSection>
  )
}
