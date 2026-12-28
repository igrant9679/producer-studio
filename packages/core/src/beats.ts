// Graphics over footage, the beat map (roadmap step 2, part 2a; plans/graphics-over-footage.md on the reports branch).
// The moments of a recording worth a graphic: a number, a list, a comparison, a sequence, a term worth seeing written.
// Code finds the candidates in what is said; the space's AI picks which get a graphic and writes its few words
// (server ai/graphics.ts); code keeps them spaced. Everything here is in TIMELINE seconds, from the words as they now
// play (cuts already made), so a graphic can never belong to words that were cut.
import type { Asset, Project, TranscriptWord } from './types'
import { itemEnd, itemWords } from './ops'
import { recordingItemIds } from './recordingLook'

export type BeatGraphic =
  | { kind: 'stat'; value: string; label: string }
  | { kind: 'list'; title?: string; items: string[] }
  | { kind: 'compare'; left: { title: string; points: string[] }; right: { title: string; points: string[] } }
  | { kind: 'bars'; title?: string; items: Array<{ label: string; value: number }>; unit?: string }
  | { kind: 'timeline'; title?: string; items: Array<{ label: string; detail?: string }> }
  | { kind: 'term'; text: string; sub?: string }
  /** Part 2c: something you can picture that text and shapes can't show, drawn by the space's AI (priced, off by default). */
  | { kind: 'picture'; description: string }
  /** Part 6c: a public web page, recorded as a scroll over the footage (B-roll). Only the person adds one, and only once
   * they say the page is theirs or one they have the right to show (`confirmed`). */
  | { kind: 'website'; url: string; confirmed: boolean; /** The space's AI chooses where it stops (a few cents). */ ai?: boolean }
  /** Step 9: a cutaway: a few seconds of footage of what is said (stock, the library or an AI clip), over the whole
   * screen while the voice goes on. `search` is what the footage should show, in a few words; `source` where it comes
   * from (part 9b: the media library or an AI clip; step 17: the person's own footage); absent, their own first, then
   * free stock. */
  | { kind: 'cutaway'; search: string; source?: FootageSource }

export type BeatKind = BeatGraphic['kind']
/** The graphics the space's library keeps. A website is only ever the person's; a cutaway is footage, not a graphic. */
export const BEAT_KINDS: Exclude<BeatKind, 'website' | 'cutaway'>[] = ['stat', 'list', 'compare', 'bars', 'timeline', 'term', 'picture']
/** The kinds the space's AI picks from: the graphics and (step 9) cutaways. */
export const AI_BEAT_KINDS: Exclude<BeatKind, 'website'>[] = [...BEAT_KINDS, 'cutaway']
/** The kinds a person can choose for a moment. */
export const PERSON_BEAT_KINDS: BeatKind[] = [...BEAT_KINDS, 'cutaway', 'website']
export const BEAT_KIND_NAMES: Record<BeatKind, string> = { stat: 'A number', list: 'A list', compare: 'A comparison', bars: 'Bars', timeline: 'A timeline', term: 'A term or name', picture: 'A picture (AI-drawn)', website: 'A website', cutaway: 'A cutaway (footage)' }

/** Where a cutaway's footage comes from: the space's own uploads (step 17), free stock, the media library, or an AI clip (priced first). */
export type FootageSource = 'own' | 'stock' | 'library' | 'ai'
/** What may be asked for: one of those, or `auto`: the person's own footage when some of it shows it, else stock. */
export type FootageAsk = FootageSource | 'auto'

/** Where this cutaway's footage is to come from (their own first, then stock, when it doesn't say). */
export const cutawaySource = (g: Extract<BeatGraphic, { kind: 'cutaway' }>): FootageAsk => g.source ?? 'auto'

/** The footage found for this beat, while it is still what the cutaway asks for (the same words, from the same place). */
export function footageFor(b: Pick<Beat, 'graphic' | 'footage'>): BeatFootage | undefined {
  const g = b.graphic
  const f = b.footage
  return g.kind === 'cutaway' && f && f.search === g.search && (f.asked ?? f.source) === cutawaySource(g) ? f : undefined
}

/** A cutaway's footage, once found (step 9). */
export interface BeatFootage {
  /** What was searched for: other search words find it again. */
  search: string
  source: FootageSource
  /** What was asked for, when that was `auto` (the source says what it turned out to be). */
  asked?: 'auto'
  asset: Asset
  /** Where in the clip it starts (the person's own footage: the moment that shows it). */
  at?: number
  /** Who made it and where it is from (stock and library clips). */
  credit?: { author?: string; url?: string; source?: string; licence?: string }
  /** What the space's AI turned down before this one, each in a few words. */
  passedOver?: string[]
  /** The stock results already used here (their addresses): Another skips them. */
  tried?: string[]
  /** The library clip it is (source 'library'). */
  clipId?: string
}

/** A website graphic's recording (part 6c): made when the graphics are put on, at the length the graphic is on screen. */
export interface BeatCapture {
  /** The address it was recorded from: a changed address is recorded again. */
  url: string
  /** The space's AI chose the stops (asked for): changing that records it again. */
  ai?: boolean
  asset: Asset
  /** The length it was recorded at (seconds). */
  rendered: number
  /** The page's own title. */
  title?: string
}

/**
 * A picture's drawing (part 2c). The space's AI writes the drawing once, on a clear background, when the person asks
 * for its still; the server keeps the code with the job, and the animation is rendered (a transparent video) only when
 * the graphics are put on.
 */
export interface BeatDrawing {
  /** The job that drew the still: the server keeps its drawing code there. */
  jobId: string
  /** One frame of it, transparent (a data: URL), shown over the person's own frame on the stills. */
  still: string
  /** What it was drawn from: a description changed since needs drawing again. */
  description: string
  /** The animation, once rendered: a transparent video in the project's media. */
  asset?: Asset
  /** The length it was rendered at (seconds): a graphic whose time on screen changed is rendered again. */
  rendered?: number
  /** Part 4b: the saved graphic it came from (rendered again from the library's drawing, for free; no job to read). */
  saved?: string
}

/**
 * Where a graphic sits: a panel in the free side of the frame, a band across the lower part, or the whole screen (the
 * footage steps aside for a few seconds, for a graphic that needs the room).
 */
export type GraphicLayout = 'panel' | 'band' | 'screen'
export type GraphicSide = 'left' | 'right'

export interface Beat {
  id: string
  /** The words the graphic belongs to (timeline seconds). */
  start: number
  end: number
  graphic: BeatGraphic
  /** One short reason a person can check ("a number: 3× faster"). */
  why: string
  on: boolean
  /** Who picked it: the space's AI, code alone (no AI), or the person. */
  from: 'ai' | 'found' | 'person'
  layout?: GraphicLayout
  side?: GraphicSide
  /** A picture's drawing, once its still has been drawn. */
  drawing?: BeatDrawing
  /** A website's recording, once made (part 6c). */
  capture?: BeatCapture
  /** A cutaway's footage, once found (step 9). */
  footage?: BeatFootage
  /** Part 4b: the space's saved graphic this moment uses ("From your library: saved 3 Dec"). */
  library?: { id: string; savedAt: number }
  /** What the moment had before the library's graphic was offered (for "Make a new one"). */
  replaced?: BeatGraphic
}

/** A picture whose still is drawn from its current description (other graphics need no drawing). */
export function pictureDrawn(b: Pick<Beat, 'graphic' | 'drawing'>): boolean {
  return b.graphic.kind !== 'picture' || (!!b.drawing?.still && b.drawing.description === b.graphic.description)
}

export interface BeatLine {
  start: number
  end: number
  text: string
}

export interface BeatPlan {
  beats: Beat[]
  /** Something the person should know (no AI, nothing found). */
  note?: string
  /** How many of the space's rules the AI was given to follow ("Followed this space's 4 rules"). */
  rules?: number
  /** Names in them that aren't on the space's list, to ask the person about (askNames.ts). */
  names?: string[]
}

/** Graphics are kept at least this far apart (seconds), and none starts in the recording's first seconds. */
export const BEAT_MIN_GAP = 15
export const BEAT_LEAD = 2

const PHRASE_GAP = 0.7
const MAX_LINE_WORDS = 40

/** The recording's words as they play on the timeline (its clips, cuts made), in order. */
export function recordingWords(p: Project, assetIds: string[]): TranscriptWord[] {
  const out: TranscriptWord[] = []
  for (const id of recordingItemIds(p, assetIds)) {
    const it = p.tracks.flatMap((t) => t.items).find((i) => i.id === id)
    if (!it) continue
    for (const w of itemWords(p, id)) {
      if (w.start < it.start - 1e-3 || w.end > itemEnd(it) + 0.25) continue
      out.push({ w: w.w, start: w.start, end: Math.min(w.end, itemEnd(it)) })
    }
  }
  return out.sort((a, b) => a.start - b.start)
}

/** Words split into lines at the end of a sentence, a pause, or a long run. */
export function wordLines(words: TranscriptWord[]): BeatLine[] {
  const out: BeatLine[] = []
  let first = 0
  for (let i = 0; i < words.length; i++) {
    const endsSentence = /[.?!]["”’)]*$/.test(words[i].w)
    const gap = i + 1 < words.length ? words[i + 1].start - words[i].end : Infinity
    if (endsSentence || gap >= PHRASE_GAP || i - first + 1 >= MAX_LINE_WORDS || i === words.length - 1) {
      const ws = words.slice(first, i + 1)
      const text = ws.map((w) => w.w).join(' ').replace(/\s+/g, ' ').trim()
      if (text) out.push({ start: ws[0].start, end: ws[ws.length - 1].end, text })
      first = i + 1
    }
  }
  return out
}

// ---------------------------------------------------------------- candidates

const NUM_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100,
}

/** A number said in words from `i` ("ninety nine", "one hundred and twenty"): its value and how many words it took. */
function wordNumber(ws: string[], i: number): { n: number; used: number } | null {
  let n = 0
  let used = 0
  for (let j = i; j < ws.length; j++) {
    const b = bare(ws[j])
    const v = NUM_WORDS[b]
    if (b === 'hundred' && used > 0) n = n * 100
    else if (v !== undefined && b !== 'hundred' && (used === 0 || (n % 10 === 0 && n >= 20 && n < 100 && v < 10) || (n % 100 === 0 && n >= 100 && v < 100))) n += v
    else if (b === 'and' && used > 0 && n >= 100 && NUM_WORDS[bare(ws[j + 1] ?? '')] !== undefined) {
      used++
      continue
    } else break
    used++
    // a word with a full stop or comma ends the number
    if (/[.,;:!?]$/.test(ws[j])) break
  }
  return used ? { n, used } : null
}
const UNIT_AFTER = /^(percent|per|times|x|hours?|minutes?|days?|weeks?|months?|years?|dollars?|pounds?|euros?|million|billion|thousand|hundred|people|customers|users|clients|members|k)$/
const LIST_NOUNS = /^(things?|ways?|steps?|reasons?|tips?|mistakes?|rules?|lessons?|ideas?|questions?|parts?|stages?|pillars?|secrets?|habits?|signs?|keys?|tools?|options?)$/
const ORDINALS: Array<[RegExp, number]> = [
  [/^(first|firstly)$/, 1],
  [/^(second|secondly)$/, 2],
  [/^(third|thirdly)$/, 3],
  [/^(fourth|fourthly)$/, 4],
  [/^(fifth|fifthly)$/, 5],
  [/^(finally|lastly)$/, 9],
]
const COMPARE = /\b(versus|vs\.?|compared (to|with)|instead of|rather than|before and after|on the other hand)\b/i

const tok = (w: string) => w.toLowerCase().replace(/[^a-z0-9%$.,×]+/g, '')
const bare = (w: string) => w.toLowerCase().replace(/[^a-z0-9]+/g, '')

export interface BeatCandidate {
  kind: 'stat' | 'list' | 'compare'
  /** Lines (indexes into the lines given) the moment spans. */
  from: number
  to: number
  /** What code made of it, used as it is when there is no AI. */
  graphic?: BeatGraphic
  why: string
}

/** A number as said ("40 percent", "3 times", "$1,200", "three times") written as a graphic shows it. */
function numberAt(words: string[], i: number): { value: string; used: number } | null {
  const t = tok(words[i])
  let next = bare(words[i + 1] ?? '')
  let n: string | null = null
  let took = 1
  if (/^\$?\d[\d,]*(\.\d+)?(%|x|×|k|m|bn)?$/.test(t)) n = t.replace(/[.,]$/, '')
  else {
    const said = wordNumber(words, i)
    const after = said ? bare(words[i + said.used] ?? '') : ''
    if (said && UNIT_AFTER.test(after)) {
      n = String(said.n)
      took = said.used
      next = after
    }
  }
  if (!n) return null
  // a year on its own is a date, not a figure
  if (/^(19|20)\d\d$/.test(n) && !UNIT_AFTER.test(next)) return null
  if (next === 'percent') return { value: `${n.replace(/%$/, '')}%`, used: took + 1 }
  if (next === 'times' || next === 'x') return { value: `${n}×`, used: took + 1 }
  if (/^dollars?$/.test(next)) return { value: `$${n.replace(/^\$/, '')}`, used: took + 1 }
  if (/^(million|billion|thousand)$/.test(next)) return { value: `${n} ${next}`, used: took + 1 }
  return { value: n, used: took }
}

const shortLabel = (words: string[], max = 6) =>
  words
    .join(' ')
    .replace(/^[\s,.;:–-]+|[\s,.;:–-]+$/g, '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, max)
    .join(' ')
    .replace(/[,.;:]+$/, '')

/** The moments code can see: numbers, spoken lists ("first… second…", "three ways to…"), comparisons. */
export function beatCandidates(lines: BeatLine[]): BeatCandidate[] {
  const out: BeatCandidate[] = []
  const words = lines.map((l) => l.text.split(/\s+/).filter(Boolean))
  // numbers
  words.forEach((ws, li) => {
    for (let i = 0; i < ws.length; i++) {
      const n = numberAt(ws, i)
      if (!n) continue
      // "three things/ways…" introduces a list, not a figure
      if (LIST_NOUNS.test(bare(ws[i + 1] ?? ''))) continue
      const after = ws.slice(i + n.used)
      const label = shortLabel(after.length >= 2 ? after : ws.slice(Math.max(0, i - 6), i))
      out.push({ kind: 'stat', from: li, to: li, graphic: { kind: 'stat', value: n.value, label }, why: `a number: ${n.value}` })
      break
    }
  })
  // spoken lists: a "first" followed by later ordinals within two minutes
  for (let li = 0; li < lines.length; li++) {
    const first = ordinalAt(words[li])
    if (first?.n !== 1) continue
    const items = [first.rest]
    let last = li
    let want = 2
    for (let k = li + 1; k < lines.length && lines[k].start - lines[li].start < 120; k++) {
      const o = ordinalAt(words[k])
      if (!o) continue
      if (o.n === want || o.n === 9) {
        items.push(o.rest)
        last = k
        if (o.n === 9) break
        want++
      }
    }
    if (items.length >= 2) {
      out.push({ kind: 'list', from: li, to: last, graphic: { kind: 'list', items: items.map((r) => shortLabel(r, 5)).filter(Boolean) }, why: `a list of ${items.length}, said ${lineClock(lines[li].start)} to ${lineClock(lines[last].end)}` })
      li = last
    }
  }
  // "three ways to…": a list announced
  words.forEach((ws, li) => {
    for (let i = 0; i + 1 < ws.length; i++) {
      const n = /^\d+$/.test(bare(ws[i])) ? Number(bare(ws[i])) : NUM_WORDS[bare(ws[i])]
      if (!n || n < 2 || n > 7 || !LIST_NOUNS.test(bare(ws[i + 1]))) continue
      if (out.some((c) => c.kind === 'list' && li >= c.from && li <= c.to + 1)) break
      out.push({ kind: 'list', from: li, to: Math.min(lines.length - 1, li + 3), why: `a list announced: “${shortLabel(ws.slice(i, i + 4), 4)}”` })
      break
    }
  })
  // comparisons
  lines.forEach((l, li) => {
    if (COMPARE.test(l.text)) out.push({ kind: 'compare', from: li, to: li, why: `a comparison: “${shortLabel(l.text.split(/\s+/), 8)}”` })
  })
  return out.sort((a, b) => a.from - b.from)
}

function ordinalAt(ws: string[]): { n: number; rest: string[] } | null {
  for (let i = 0; i < Math.min(4, ws.length); i++) {
    const b = bare(ws[i])
    let rest = ws.slice(i + 1)
    // "first of all", "number one", "step one"
    if ((b === 'number' || b === 'step') && NUM_WORDS[bare(ws[i + 1] ?? '')]) {
      const n = NUM_WORDS[bare(ws[i + 1])]
      if (n <= 5) return { n, rest: ws.slice(i + 2) }
    }
    const hit = ORDINALS.find(([re]) => re.test(b))
    if (!hit) continue
    if (bare(rest[0] ?? '') === 'of' && bare(rest[1] ?? '') === 'all') rest = rest.slice(2)
    while (rest.length && /^(is|the|thing|step|one|you|we|i)$/.test(bare(rest[0]))) rest = rest.slice(1)
    return { n: hit[1], rest }
  }
  return null
}

const lineClock = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`

/** The graphics code alone can make (numbers and spoken lists), for when there is no AI to pick. */
export function beatsFromCandidates(lines: BeatLine[], cands: BeatCandidate[]): Beat[] {
  return cands
    .filter((c) => c.graphic && graphicIsUsable(c.graphic))
    .map((c, i) => ({ id: `b${i + 1}`, start: lines[c.from].start, end: lines[c.to].end, graphic: c.graphic!, why: c.why, on: true, from: 'found' as const }))
}

// ---------------------------------------------------------------- the AI's answer, cleaned

const clip = (s: unknown, max: number) =>
  String(s ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
    .trim()
/** Words that lead to another: a shortened text never ends on one ("The rest of the"). */
const LEADS_ON = /^(a|an|the|of|to|and|or|but|in|on|at|by|for|from|with|as|than|is|are|was|were|my|your|our|his|her|its|their|this|that|&|[-–—:,])$/i
/** The first words that fit, whole ones only. */
const words = (s: unknown, maxWords: number, maxChars = 60) => {
  const all = clip(s, 400).split(' ')
  let n = Math.min(all.length, maxWords)
  while (n > 1 && all.slice(0, n).join(' ').length > maxChars) n--
  if (n < all.length) while (n > 1 && LEADS_ON.test(all[n - 1]!)) n--
  return all.slice(0, n).join(' ').slice(0, maxChars)
}

/** One graphic as the AI (or the person) gave it, kept to what fits on screen; null when nothing usable is left. */
export function normalizeGraphic(kind: string, raw: Record<string, unknown>): BeatGraphic | null {
  const list = (v: unknown, n: number) => (Array.isArray(v) ? v : []).slice(0, n)
  let g: BeatGraphic | null = null
  switch (kind) {
    case 'stat':
      g = { kind, value: clip(raw.value, 14), label: words(raw.label, 8, 60) }
      break
    case 'list':
      g = { kind, ...(clip(raw.title, 40) ? { title: words(raw.title, 6, 40) } : {}), items: list(raw.items, 5).map((x) => words(x, 6, 48)).filter(Boolean) }
      break
    case 'compare': {
      const side = (v: unknown) => {
        const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
        return { title: words(o.title, 6, 30), points: list(o.points, 3).map((x) => words(x, 6, 48)).filter(Boolean) }
      }
      g = { kind, left: side(raw.left), right: side(raw.right) }
      break
    }
    case 'bars': {
      const items = list(raw.items, 6)
        .map((b) => (b && typeof b === 'object' ? (b as Record<string, unknown>) : {}))
        .map((b) => ({ label: words(b.label, 3, 24), value: Number(b.value) }))
        .filter((b) => b.label && Number.isFinite(b.value) && b.value >= 0)
      g = { kind, ...(clip(raw.title, 40) ? { title: words(raw.title, 6, 40) } : {}), items, ...(clip(raw.unit, 8) ? { unit: clip(raw.unit, 8) } : {}) }
      break
    }
    case 'timeline': {
      const items = list(raw.items, 5)
        .map((b) => (b && typeof b === 'object' ? (b as Record<string, unknown>) : {}))
        .map((b) => ({ label: words(b.label, 4, 28), ...(clip(b.detail, 40) ? { detail: words(b.detail, 6, 40) } : {}) }))
        .filter((b) => b.label)
      g = { kind, ...(clip(raw.title, 40) ? { title: words(raw.title, 6, 40) } : {}), items }
      break
    }
    case 'term':
      g = { kind, text: words(raw.text, 7, 56), ...(clip(raw.sub, 60) ? { sub: words(raw.sub, 8, 60) } : {}) }
      break
    case 'picture':
      g = { kind, description: clip(raw.description, PICTURE_MAX) }
      break
    case 'cutaway':
      g = { kind, search: words(raw.search, CUTAWAY_WORDS, 60), ...(raw.source === 'own' || raw.source === 'stock' || raw.source === 'library' || raw.source === 'ai' ? { source: raw.source } : {}) }
      break
    // a website is never the AI's, nor kept in the library: it doesn't come back from either
  }
  return g && graphicIsUsable(g) ? g : null
}

/** A cutaway's search is a few words: what the footage shows, not a sentence. */
export const CUTAWAY_WORDS = 8

/** The longest description of a picture kept (a sentence or two for the animator). */
export const PICTURE_MAX = 300

/** Enough to draw: a value, two list items or bars, a point on each side, a term, a picture described. */
export function graphicIsUsable(g: BeatGraphic): boolean {
  switch (g.kind) {
    case 'stat':
      return !!g.value && /\d/.test(g.value)
    case 'list':
      return g.items.length >= 2
    case 'compare':
      return !!g.left.title && !!g.right.title
    case 'bars':
      return g.items.length >= 2
    case 'timeline':
      return g.items.length >= 2
    case 'term':
      return !!g.text
    case 'picture':
      return g.description.trim().length >= 3
    case 'website':
      return g.confirmed === true && websiteAddress(g.url) !== null
    case 'cutaway':
      return g.search.trim().length >= 3
  }
}

/**
 * A website graphic's address as it will be recorded (https:// added when it has no scheme), or null when it isn't a web
 * address at all. The server checks it properly (webGuard.ts) before anything is fetched.
 */
export function websiteAddress(raw: string): string | null {
  const t = String(raw ?? '').trim()
  if (!t || t.length > 2048 || /\s/.test(t)) return null
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(t) ? t : `https://${t}`)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
    if (!u.hostname.includes('.') || u.username || u.password) return null
    return u.href
  } catch {
    return null
  }
}

/** A website's address shortened for a label: its host and path, no scheme. */
export function websiteLabel(raw: string): string {
  const a = websiteAddress(raw)
  if (!a) return String(raw ?? '').trim()
  const u = new URL(a)
  return (u.hostname.replace(/^www\./, '') + (u.pathname === '/' ? '' : u.pathname) + u.search).slice(0, 80)
}

/**
 * Keep graphics spaced: in time order, a graphic within `minGap` seconds of the last one kept, or in the recording's
 * first `lead` seconds, is switched off (the person can switch it back on). The person's own are never switched off.
 */
export function spaceBeats(beats: Beat[], opts: { minGap?: number; lead?: number; from?: number } = {}): Beat[] {
  const minGap = opts.minGap ?? BEAT_MIN_GAP
  const lead = (opts.from ?? 0) + (opts.lead ?? BEAT_LEAD)
  let last = -Infinity
  let lastCut = -Infinity
  return [...beats]
    .sort((a, b) => a.start - b.start)
    .map((b) => {
      if (!b.on) return b
      // step 9: a cutaway also waits for the opening to settle, and two are kept well apart
      const cut = b.graphic.kind === 'cutaway'
      const tooSoon = cut && (b.start < (opts.from ?? 0) + CUTAWAY_LEAD || b.start - lastCut < CUTAWAY_GAP)
      if (b.from !== 'person' && (b.start < lead || b.start - last < minGap || tooSoon)) return { ...b, on: false }
      last = b.start
      if (cut) lastCut = b.start
      return b
    })
}

/** Cutaways (step 9): none in a recording's first seconds, at most one in this many seconds, each this long on screen. */
export const CUTAWAY_LEAD = 5
export const CUTAWAY_GAP = 30
export const CUTAWAY_SECONDS = { min: 3, max: 6 }

/** The words of a beat, for its graphic's reveals (timeline seconds). */
export function beatWords(words: TranscriptWord[], b: Pick<Beat, 'start' | 'end'>): TranscriptWord[] {
  return words.filter((w) => w.start >= b.start - 0.05 && w.start <= b.end + 0.05)
}

/** The layout a graphic gets unless the person picks another: a band for a term, else a side panel. */
export function defaultLayout(g: BeatGraphic): GraphicLayout {
  return g.kind === 'cutaway' ? 'screen' : g.kind === 'term' ? 'band' : 'panel'
}

/** The layouts a graphic can have: a picture is a side panel or the whole screen (a band is too low and narrow to draw in). */
export function layoutsFor(g: BeatGraphic): GraphicLayout[] {
  if (g.kind === 'cutaway') return ['screen']
  return g.kind === 'picture' || g.kind === 'website' ? ['panel', 'screen'] : ['panel', 'band', 'screen']
}

/** The beat's kind changed by the person: its words carried over where they fit. */
export function changeBeatKind(b: Beat, kind: BeatKind): Beat {
  const g = b.graphic
  const texts: string[] =
    g.kind === 'list'
      ? g.items
      : g.kind === 'timeline'
        ? g.items.map((i) => i.label)
        : g.kind === 'bars'
          ? g.items.map((i) => i.label)
          : g.kind === 'compare'
            ? [g.left.title, g.right.title]
            : g.kind === 'stat'
              ? [g.value, g.label]
              : g.kind === 'picture'
                ? [g.description.split(/\s+/).slice(0, 6).join(' ')]
                : g.kind === 'website'
                  ? [websiteLabel(g.url)]
                  : g.kind === 'cutaway'
                    ? [g.search]
                    : [g.text, g.sub ?? '']
  const t = texts.filter(Boolean)
  const title = 'title' in g ? g.title : undefined
  let next: BeatGraphic
  switch (kind) {
    case 'stat':
      next = { kind, value: t.find((x) => /\d/.test(x)) ?? '1', label: t.find((x) => !/\d/.test(x)) ?? '' }
      break
    case 'list':
      next = { kind, ...(title ? { title } : {}), items: t.length >= 2 ? t.slice(0, 5) : [...t, 'Second point'].slice(0, 2) }
      break
    case 'compare':
      next = { kind, left: { title: t[0] ?? 'Before', points: [] }, right: { title: t[1] ?? 'After', points: [] } }
      break
    case 'bars':
      next = { kind, ...(title ? { title } : {}), items: (t.length >= 2 ? t : ['A', 'B']).slice(0, 6).map((label, i) => ({ label: label.slice(0, 24), value: i + 1 })) }
      break
    case 'timeline':
      next = { kind, ...(title ? { title } : {}), items: (t.length >= 2 ? t : ['Start', 'Then']).slice(0, 5).map((label) => ({ label: label.slice(0, 28) })) }
      break
    case 'term':
      next = { kind, text: title ?? t[0] ?? 'A term', ...(t[1] ? { sub: t[1] } : {}) }
      break
    case 'picture':
      next = { kind, description: [title, ...t].filter(Boolean).join(': ').slice(0, PICTURE_MAX) || b.why }
      break
    case 'website':
      next = { kind, url: g.kind === 'website' ? g.url : '', confirmed: g.kind === 'website' ? g.confirmed : false }
      break
    case 'cutaway':
      next = { kind, search: (g.kind === 'picture' ? g.description : [title, ...t].filter(Boolean).join(' ')).split(/\s+/).slice(0, CUTAWAY_WORDS).join(' ').slice(0, 60) || b.why.slice(0, 60) }
      break
  }
  return { ...b, graphic: next, layout: defaultLayout(next) }
}
