// A brand kit from a website (roadmap step 34): what a page's own readings (apps/server/src/media/brandPage.ts) say about
// its brand, as a suggestion for the kit, each value with where it was found. Pure code, no AI: the colours put in the
// order a kit uses them (sceneStyle.ts brandPalette: the first is a scene's background, the second its labels, the third
// its words), the page's fonts or the nearest Producer has, its name. Nothing here saves anything.
import type { BrandKitDoc } from './api'
import { contrastRatio, hexToRgb, isHexColour, relativeLuminance, rgbToHex } from './brand'
import { FONTS } from './presets'

/** Where on the page a colour was seen. */
export type ColourPlace = 'buttons' | 'logo' | 'links' | 'theme' | 'headings' | 'text' | 'sections' | 'page'
export const COLOUR_PLACE_NAMES: Record<ColourPlace, string> = {
  buttons: 'its buttons',
  logo: 'the logo',
  links: 'its links',
  theme: 'its theme colour',
  headings: 'its headings',
  text: 'its text',
  sections: 'its coloured sections',
  page: 'its background',
}

/** What the browser read off a page. Colours are #rrggbb; `n` is how much of it there is (1 = one button's worth). */
export interface SiteReading {
  title: string
  siteName?: string
  /** An organisation named in the page's data for search engines. */
  orgName?: string
  logoAlt?: string
  colours: Array<{ hex: string; place: ColourPlace; n: number }>
  /** The font stacks as the page asks for them, and the font files it loaded. */
  headlineFont?: string
  bodyFont?: string
  loadedFonts: string[]
  /** The page's own words: headings and paragraphs, in order. */
  words: string[]
}

export type BrandColourRole = 'main' | 'accent' | 'words' | 'more'
export const BRAND_COLOUR_ROLE_NAMES: Record<BrandColourRole, string> = { main: 'Main', accent: 'Accent', words: 'Words on it', more: 'Also there' }

export interface SiteColour {
  hex: string
  role: BrandColourRole
  /** Where it was seen, most of it first; none: made from the main colour so that it can be read on it. */
  places: ColourPlace[]
}

export interface SiteFont {
  /** What the page uses, as a person would say it; none when it uses whatever font the reader's device has. */
  site?: string
  /** The kit's font: the same one, or the nearest Producer has. */
  use: string
  same: boolean
}

/** What was found on a website, for a person to check before any of it goes into a kit. */
export interface SiteBrand {
  url: string
  title: string
  name?: { value: string; from: 'site' | 'title' | 'logo' | 'address' }
  colours: SiteColour[]
  fonts: { headline?: SiteFont; body?: SiteFont }
  /** The logo as a picture: 'logo' the one in its header, 'icon' the site's icon. `on`: the colour behind it there. */
  logo?: { from: 'logo' | 'icon'; width: number; height: number; on: string }
  /** How it talks, as one rule for the space's AI, and a line of the page that shows it. */
  tone?: { rule: string; example?: string }
  /** Why there is no tone though it was asked for. */
  toneNote?: string
}

// ---------- colours ----------

const dist = (a: string, b: string) => {
  const [x, y] = [hexToRgb(a)!, hexToRgb(b)!]
  return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2])
}
/** How far a colour is from grey, 0..1. */
export function chroma(hex: string): number {
  const rgb = hexToRgb(hex)
  if (!rgb) return 0
  return (Math.max(...rgb) - Math.min(...rgb)) / 255
}
const COLOURFUL = 0.18
/** Closer than this and two colours are one to the eye. */
const SAME = 36

/** How much a place says about a brand's colour: a button is chosen, a heading is often just dark. */
const PLACE_WEIGHT: Record<ColourPlace, number> = { buttons: 5, logo: 4, theme: 3, links: 2, sections: 2, headings: 1.5, text: 0.4, page: 0.4 }

interface Seen {
  hex: string
  score: number
  places: Map<ColourPlace, number>
}

function gather(colours: SiteReading['colours']): Seen[] {
  const out: Seen[] = []
  // the most seen first, so a shade joins the colour it is a shade of
  for (const c of [...colours].filter((x) => isHexColour(x.hex) && x.n > 0).sort((a, b) => PLACE_WEIGHT[b.place] * b.n - PLACE_WEIGHT[a.place] * a.n)) {
    const hex = rgbToHex(...hexToRgb(c.hex)!)
    // ten links are not ten times the evidence of one
    const score = PLACE_WEIGHT[c.place] * Math.min(3, Math.sqrt(c.n))
    const near = out.find((x) => dist(x.hex, hex) < SAME)
    if (near) {
      near.score += score
      near.places.set(c.place, (near.places.get(c.place) ?? 0) + score)
    } else out.push({ hex, score, places: new Map([[c.place, score]]) })
  }
  return out.sort((a, b) => b.score - a.score)
}

const mix = (a: string, b: string, k: number) => {
  const [x, y] = [hexToRgb(a)!, hexToRgb(b)!]
  return rgbToHex(x[0] + (y[0] - x[0]) * k, x[1] + (y[1] - x[1]) * k, x[2] + (y[2] - x[2]) * k)
}

/** Labels are big enough to need 3:1; words 4.5:1. */
const LABEL = 3
const WORDS = 4.5

/**
 * The page's colours in a kit's order: its main colour, an accent that stands out on it, one that words can be read in on
 * it, then up to three more. A colour the page doesn't have is made from the main one (no `places`).
 */
export function siteColours(colours: SiteReading['colours']): SiteColour[] {
  return arrange(gather(colours))
}

/** The same colours with another of them as the main one, the accent and words chosen again for it. */
export function withMainColour(colours: SiteColour[], hex: string): SiteColour[] {
  const seen = colours.filter((c) => c.places.length).map((c, i): Seen => ({ hex: c.hex, score: colours.length - i, places: new Map(c.places.map((p, k) => [p, c.places.length - k])) }))
  const main = seen.find((s) => s.hex === hex)
  return main ? arrange(seen, main) : colours
}

function arrange(seen: Seen[], chosen?: Seen): SiteColour[] {
  if (!seen.length) return []
  const places = (s: Seen) => [...s.places.entries()].sort((a, b) => b[1] - a[1]).map(([p]) => p)
  const colourful = seen.filter((s) => chroma(s.hex) >= COLOURFUL)
  // a page in black and white: its darkest is its main colour
  const main = chosen ?? colourful[0] ?? [...seen].sort((a, b) => relativeLuminance(a.hex) - relativeLuminance(b.hex))[0]
  const left = seen.filter((s) => s !== main)
  const on = (s: { hex: string }) => contrastRatio(s.hex, main.hex)

  // the words: a quiet colour of the page's that reads best on the main one
  const quiet = left.filter((s) => chroma(s.hex) < COLOURFUL || relativeLuminance(s.hex) < 0.05 || relativeLuminance(s.hex) > 0.85)
  const best = [...quiet].sort((a, b) => on(b) - on(a))[0]
  const paper = contrastRatio('#ffffff', main.hex) >= contrastRatio('#111111', main.hex) ? '#ffffff' : '#111111'
  const words: SiteColour = best && on(best) >= WORDS ? { hex: best.hex, role: 'words', places: places(best) } : { hex: paper, role: 'words', places: [] }

  const free = left.filter((s) => dist(s.hex, words.hex) >= SAME)
  const accent = free.find((s) => chroma(s.hex) >= COLOURFUL && on(s) >= LABEL) ?? [...free].filter((s) => on(s) >= LABEL).sort((a, b) => b.score - a.score)[0]
  let made = mix(words.hex, main.hex, 0.25)
  if (contrastRatio(made, main.hex) < LABEL) made = words.hex
  const second: SiteColour = accent ? { hex: accent.hex, role: 'accent', places: places(accent) } : { hex: made, role: 'accent', places: [] }

  const more = free
    .filter((s) => s !== accent && dist(s.hex, second.hex) >= SAME)
    // the colourful ones first: they are what makes the brand
    .sort((a, b) => Number(chroma(b.hex) >= COLOURFUL) - Number(chroma(a.hex) >= COLOURFUL) || b.score - a.score)
    .slice(0, 3)
    .map((s): SiteColour => ({ hex: s.hex, role: 'more', places: places(s) }))
  return [{ hex: main.hex, role: 'main', places: places(main) }, second, words, ...more]
}

// ---------- fonts ----------

const GENERIC = /^(serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-(sans-serif|serif|monospace|rounded)|math|emoji|inherit|initial|-apple-system|blinkmacsystemfont)$/i
/** Fonts that come with a device: a page that asks for one has chosen no brand font. */
const DEVICE = /^(segoe ui( variable.*)?|sf pro.*|san francisco|helvetica( neue)?|arial|liberation sans|noto sans|verdana|tahoma|times( new roman)?|georgia|courier( new)?|menlo|monaco|consolas|roboto|ubuntu|cantarell|oxygen(-sans)?)$/i

const split = (stack: string) =>
  (stack.match(/"[^"]*"|'[^']*'|[^,]+/g) ?? []).map((f) => f.trim().replace(/^["']|["']$/g, '').trim()).filter(Boolean)

/** A family as a person would say it: "__Inter_a1b2c3" (how some sites name their files) and "Inter Variable" are Inter. */
export function plainFamily(family: string): string {
  return family
    .replace(/^__(.+?)(_Fallback)?_[0-9a-f]{4,}$/i, '$1')
    .replace(/_/g, ' ')
    .replace(/[-\s]*(variable|var|vf|webfont|web|fallback)$/i, '')
    .replace(/[-\s]+(thin|extra ?light|light|regular|book|roman|medium|semi ?bold|demi ?bold|bold|extra ?bold|black|heavy)$/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60)
}

/** The nearest of Producer's fonts, by what a family is known as; the stack's last word settles one nobody knows. */
export function nearestFont(family: string, generic = ''): string {
  const f = family.toLowerCase()
  const kinds: Array<[RegExp, (typeof FONTS)[number]]> = [
    [/plex mono|courier|typewriter/, 'IBM Plex Mono'],
    [/\bmono\b|\bcode\b|consolas|menlo|monaco/, 'JetBrains Mono'],
    [/bebas|anton\b|impact|league gothic|fjalla|knockout|druk/, 'Bebas Neue'],
    [/oswald|condensed|compressed|narrow|\bdin\b|pathway/, 'Oswald'],
    [/slab|rockwell|arvo|bitter|clarendon|archer|museo/, 'Roboto Slab'],
    [/caveat|script|handwrit|\bhand\b|pacifico|dancing|kalam|marker|brush|satisfy/, 'Caveat'],
    [/dm serif|recoleta|fraunces|canela|cooper|abril|chomsky/, 'DM Serif Display'],
    [/poppins|circular|gilroy|futura|avenir|nunito|quicksand|outfit|urbanist|jost|sofia|google sans|product sans|comfortaa|lexend|century gothic|rubik|manrope|plus jakarta/, 'Poppins'],
    [/montserrat|proxima|gotham|metropolis|figtree|mulish|raleway|red hat|brandon/, 'Montserrat'],
    [/grotes[kq]|sora\b|syne|clash|satoshi|general sans|cabinet|archivo|unbounded/, 'Space Grotesk'],
    [/playfair|didot|bodoni|cormorant|garamond|georgia|times|lora|merriweather|tiempos|baskerville|caslon|palatino|crimson|spectral|newsreader|libre|(^|[^s]\s)serif/, 'Playfair Display'],
  ]
  const known = kinds.find(([re]) => re.test(f))
  if (known) return known[1]
  if (/^(ui-)?serif$/i.test(generic)) return 'Playfair Display'
  if (/monospace$/i.test(generic)) return 'JetBrains Mono'
  if (/^cursive$/i.test(generic)) return 'Caveat'
  return 'Inter'
}

/** The font a stack shows, and what a kit can use for it. */
export function siteFont(stack: string | undefined, loaded: string[] = []): SiteFont | undefined {
  const families = split(stack ?? '')
  if (!families.length) return undefined
  const has = new Set(loaded.map((f) => f.toLowerCase()))
  const named = families.filter((f) => !GENERIC.test(f))
  // the first the page has a file for; else the first it asks for
  const first = named.find((f) => has.has(f.toLowerCase())) ?? named[0]
  const generic = [...families].reverse().find((f) => GENERIC.test(f)) ?? ''
  if (!first || GENERIC.test(families[0]) || (DEVICE.test(first) && !has.has(first.toLowerCase()))) return { use: nearestFont(first ?? '', generic), same: false }
  const site = plainFamily(first)
  if (!site) return undefined
  const same = FONTS.find((f) => f.toLowerCase() === site.toLowerCase())
  return same ? { site, use: same, same: true } : { site, use: nearestFont(site, generic), same: false }
}

// ---------- name ----------

const tidy = (s: string | undefined) => (s ?? '').replace(/\s+/g, ' ').trim()

/** What the site calls itself: its own name for itself, else the short end of its title, its logo's words, its address. */
export function siteName(r: Pick<SiteReading, 'siteName' | 'orgName' | 'title' | 'logoAlt'>, host: string): SiteBrand['name'] {
  const own = tidy(r.siteName) || tidy(r.orgName)
  if (own && own.length <= 80) return { value: own, from: 'site' }
  const site = host.replace(/^www\./i, '').split('.')[0].toLowerCase()
  const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
  const parts = tidy(r.title).split(/\s+[|·•–—:-]\s+|\s*\|\s*/).map(tidy).filter(Boolean)
  // the part of the title that is the address said in words
  const part = parts.find((p) => p.length <= 60 && plain(p).length > 1 && (plain(p) === site.replace(/[^a-z0-9]/g, '') || (plain(p).length > 3 && site.includes(plain(p)))))
  if (part) return { value: part, from: 'title' }
  const alt = tidy(r.logoAlt).replace(/\s*\b(logo|home|homepage)\b\s*/gi, ' ').trim()
  if (alt && alt.length <= 60) return { value: alt, from: 'logo' }
  if (parts.length > 1) {
    const short = [...parts].sort((a, b) => a.length - b.length)[0]
    if (short.length <= 40) return { value: short, from: 'title' }
  }
  return site ? { value: site[0].toUpperCase() + site.slice(1), from: 'address' } : undefined
}

// ---------- the suggestion ----------

export function siteBrand(r: SiteReading, url: string, logo?: SiteBrand['logo']): SiteBrand {
  const host = (() => {
    try {
      return new URL(url).hostname
    } catch {
      return ''
    }
  })()
  const headline = siteFont(r.headlineFont, r.loadedFonts)
  const body = siteFont(r.bodyFont, r.loadedFonts)
  const name = siteName(r, host)
  return { url, title: tidy(r.title).slice(0, 200), ...(name ? { name } : {}), colours: siteColours(r.colours), fonts: { ...(headline ? { headline } : {}), ...(body ? { body } : {}) }, ...(logo ? { logo } : {}) }
}

/** Which parts of a suggestion to take. */
export interface SiteBrandTake {
  name?: boolean
  colours?: boolean
  headline?: boolean
  body?: boolean
  /** The logo, once it is an image of the space. */
  logoAssetId?: string
}

/** The kit with the chosen parts filled in; the rest of it (captions, voice, other colours not replaced) as it was. */
export function fillKit(kit: BrandKitDoc, b: SiteBrand, take: SiteBrandTake): BrandKitDoc {
  const { headline, body } = b.fonts
  return {
    ...kit,
    ...(take.name && b.name ? { name: b.name.value.slice(0, 80) } : {}),
    ...(take.colours && b.colours.length ? { colors: b.colours.map((c) => c.hex) } : {}),
    fonts: { headline: take.headline && headline ? headline.use : kit.fonts.headline, body: take.body && body ? body.use : kit.fonts.body },
    ...(take.logoAssetId ? { logoAssetId: take.logoAssetId } : {}),
  }
}

/** The rule's most: short enough to sit beside the space's other rules. */
export const TONE_RULE_MAX = 200
