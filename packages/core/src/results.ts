// Learn from results (roadmap step 19): Publisher says how each video sent there did, account by account; this says how
// that compares and, once there are enough, what the better ones have in common. Pure: the server fetches and keeps the
// numbers (apps/server/src/results.ts), the web's Results page and the shorts picker read what comes out of here.
//
// The rules that keep it honest:
// - like with like: a video is compared with the OTHER videos of the same account, by the same figure, each read about
//   a week after it went out. Totals grow for weeks, so two totals of different ages say nothing.
// - enough or nothing: no comparison under COMPARE_MIN others; nothing in common under PATTERN_MIN videos; and what is
//   said has to beat chance across every question asked (a permutation test, Bonferroni) and be a difference worth having.
// - a figure nobody reported is absent, never 0.
import { heardWords } from './finishCheck'
import { isMusicClip } from './onBeat'
import { itemEnd, projectDuration } from './ops'
import { numbersIn } from './postWords'
import { isCutawayItem } from './shorts'
import type { Project, TextItem } from './types'

// ---- what Publisher says -----------------------------------------------------------------------------------------

/** Running totals for one account's post, as of `at` (ms). */
export interface ResultReading {
  at: number
  views?: number
  impressions?: number
  reach?: number
  likes?: number
  comments?: number
  shares?: number
  saves?: number
  clicks?: number
}

export interface ResultAccount {
  /** 'tiktok', 'instagram'… */
  network: string
  account: string
  name?: string
  /** 'pending' | 'posted' | 'failed' */
  status: string
  postedAt?: number
  /** The live post (https). */
  link?: string
  latest?: ResultReading
  /** The first reading taken a week after it went out: what videos are compared by. */
  week?: ResultReading
}

export type ResultState = 'waiting' | 'changes' | 'draft' | 'scheduled' | 'publishing' | 'posted' | 'partial' | 'failed'

/** Kept on the export (exports.results, v35). */
export interface PostResults {
  state: ResultState
  scheduledAt?: number
  accounts: ResultAccount[]
  /** When Publisher said so. */
  at: number
  /** Publisher has no such post any more (deleted there, or the space is connected to another workspace). */
  missing?: boolean
}

const COUNTS = ['views', 'impressions', 'reach', 'likes', 'comments', 'shares', 'saves', 'clicks'] as const

/** What one account's post is judged by: views, else impressions where a network counts those instead. */
export function mainFigure(r: ResultReading | undefined): { of: 'views' | 'impressions'; value: number } | null {
  if (r?.views !== undefined) return { of: 'views', value: r.views }
  if (r?.impressions !== undefined) return { of: 'impressions', value: r.impressions }
  return null
}

/** Likes, comments, shares and saves; undefined when none was reported. */
export function reactions(r: ResultReading | undefined): number | undefined {
  const v = [r?.likes, r?.comments, r?.shares, r?.saves].filter((x): x is number => x !== undefined)
  return v.length ? v.reduce((a, b) => a + b, 0) : undefined
}

/** One post's numbers so far over every account it went to. Views and impressions are different things, so both are given. */
export function totals(r: Pick<PostResults, 'accounts'>): { views?: number; impressions?: number; reactions?: number; at?: number } {
  const sum = (pick: (x: ResultReading) => number | undefined) => {
    const v = r.accounts.map((a) => a.latest && pick(a.latest)).filter((x): x is number => x !== undefined)
    return v.length ? v.reduce((a, b) => a + b, 0) : undefined
  }
  const at = Math.max(0, ...r.accounts.map((a) => a.latest?.at ?? 0))
  const views = sum((x) => x.views)
  const impressions = sum((x) => (x.views === undefined ? x.impressions : undefined))
  const reacted = sum(reactions)
  return { ...(views !== undefined ? { views } : {}), ...(impressions !== undefined ? { impressions } : {}), ...(reacted !== undefined ? { reactions: reacted } : {}), ...(at ? { at } : {}) }
}

/** Publisher's answer made safe: known states and fields, whole counts, https links. Null when it isn't a post. */
export function readPostResults(raw: unknown, now: number): PostResults | null {
  const p = raw as Record<string, unknown> | null
  if (!p || typeof p !== 'object' || !Array.isArray(p.accounts)) return null
  const states: ResultState[] = ['waiting', 'changes', 'draft', 'scheduled', 'publishing', 'posted', 'partial', 'failed']
  const state = states.find((s) => s === p.state)
  if (!state) return null
  const time = (v: unknown) => (typeof v === 'string' && Number.isFinite(Date.parse(v)) ? Date.parse(v) : undefined)
  const text = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined)
  const reading = (v: unknown): ResultReading | undefined => {
    const r = v as Record<string, unknown> | null
    const at = r && time(r.at)
    if (!r || !at) return undefined
    const out: ResultReading = { at }
    for (const k of COUNTS) {
      const n = r[k]
      if (typeof n === 'number' && Number.isFinite(n) && n >= 0) out[k] = Math.round(n)
    }
    return Object.keys(out).length > 1 ? out : undefined
  }
  const accounts: ResultAccount[] = []
  for (const a of (p.accounts as Array<Record<string, unknown>>).slice(0, 50)) {
    const network = text(a?.network, 40)?.toLowerCase()
    const account = text(a?.account, 120)
    if (!network || !account) continue
    const link = text(a.link, 1000)
    const x = { name: text(a.name, 120), postedAt: time(a.postedAt), link: link && /^https:\/\//i.test(link) ? link : undefined, latest: reading(a.latest), week: reading(a.week) }
    accounts.push({ network, account, status: text(a.status, 20) ?? 'pending', ...(Object.fromEntries(Object.entries(x).filter(([, v]) => v !== undefined)) as Partial<ResultAccount>) })
  }
  const scheduledAt = time(p.scheduledAt)
  return { state, ...(scheduledAt ? { scheduledAt } : {}), accounts, at: now }
}

// ---- what the video was ------------------------------------------------------------------------------------------

/** What could make a difference, read from the edit as it was exported (exports.facts, v35). */
export interface VideoFacts {
  seconds: number
  shape: 'tall' | 'wide' | 'square'
  /** The words on screen when it starts. */
  hook?: string
  /** The first thing said. */
  opening?: string
  /** Words a minute while somebody is talking. */
  pace?: number
  captions: boolean
  music: boolean
  /** Pictures and clips laid over the recording (cutaways and graphics). */
  overlays: number
}

/** A hook is on screen by now. */
const HOOK_BY = 1.5
const OPENING_WORDS = 30

/** The first sentence said (at least four words, at most OPENING_WORDS). */
export function openingOf(words: string[]): string | undefined {
  const out: string[] = []
  for (const w of words) {
    out.push(w.trim())
    if (out.length >= OPENING_WORDS || (out.length >= 4 && /[.?!…]["”’]?$/.test(w.trim()))) break
  }
  return out.length ? out.join(' ').slice(0, 300) : undefined
}

/** `p`: the project as it was rendered (its range cut out, its captions as burned in). */
export function videoFacts(p: Project): VideoFacts {
  const seconds = Math.round(projectDuration(p) * 10) / 10
  const tracks = p.tracks.filter((t) => !t.hidden)
  const first = tracks
    .flatMap((t) => t.items)
    .filter((i): i is TextItem => i.type === 'text' && !!i.text.trim() && i.start <= HOOK_BY)
    .sort((a, b) => Number(b.name === 'Hook') - Number(a.name === 'Hook') || (b.style.fontSize ?? 0) - (a.style.fontSize ?? 0))[0]
  const words = heardWords(p)
  const opening = openingOf(words.map((w) => w.w))
  const talking = words.reduce((t, w, i) => t + Math.min(1, (words[i + 1]?.start ?? w.end) - w.start), 0)
  const overlays = tracks.filter((t) => !t.main && t.kind !== 'caption' && t.kind !== 'audio').flatMap((t) => t.items).filter((i) => isCutawayItem(i) || (i.type !== 'text' && i.type !== 'adjustment')).length
  const r = p.width / p.height
  return {
    seconds,
    shape: r < 0.95 ? 'tall' : r > 1.05 ? 'wide' : 'square',
    ...(first ? { hook: first.text.replace(/\s+/g, ' ').trim().slice(0, 200) } : {}),
    ...(opening ? { opening } : {}),
    ...(words.length >= 10 && talking > 3 ? { pace: Math.round(words.length / (talking / 60)) } : {}),
    captions: tracks.some((t) => t.kind === 'caption' && t.items.some((i) => i.start < seconds && itemEnd(i) > 0)),
    music: p.tracks.some((t) => !t.muted && t.items.some((i) => isMusicClip(p, t, i) && !i.muted && i.volume > 0.02)),
    overlays,
  }
}

// ---- how it did --------------------------------------------------------------------------------------------------

/** Other videos of the same account it takes to say how one did. */
export const COMPARE_MIN = 5
/** Videos older than this aren't what is usual now. */
export const COMPARE_DAYS = 180
const DAY = 86_400_000

export interface Compared {
  /** Its first week against the usual of the same accounts: 2 is twice as many. */
  ratio: number
  accounts: Array<{ network: string; account: string; of: 'views' | 'impressions'; value: number; usual: number; others: number }>
}

/** Why there is nothing to say yet. */
export type NotCompared = 'not-posted' | 'early' | 'no-numbers' | 'few' | 'old'

export const median = (v: number[]): number => {
  const s = [...v].sort((a, b) => a - b)
  const m = s.length >> 1
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

/** Each video against the usual (the median of the others) of the accounts it went to, as of `now`. */
export function compareVideos(videos: Array<{ id: string; accounts: ResultAccount[] }>, now: number): Map<string, Compared | NotCompared> {
  type Entry = { id: string; value: number }
  const groups = new Map<string, Entry[]>()
  const key = (a: ResultAccount, of: string) => `${a.network}|${a.account}|${of}`
  const counted = (a: ResultAccount) => (a.status === 'posted' && a.postedAt !== undefined && now - a.postedAt <= COMPARE_DAYS * DAY ? mainFigure(a.week) : null)
  for (const v of videos)
    for (const a of v.accounts) {
      const f = counted(a)
      if (f) groups.set(key(a, f.of), [...(groups.get(key(a, f.of)) ?? []), { id: v.id, value: f.value }])
    }
  const out = new Map<string, Compared | NotCompared>()
  for (const v of videos) {
    const posted = v.accounts.filter((a) => a.status === 'posted' && a.postedAt !== undefined)
    if (!posted.length) {
      out.set(v.id, 'not-posted')
      continue
    }
    const accounts: Compared['accounts'] = []
    let figures = 0
    for (const a of posted) {
      const f = counted(a)
      if (!f) continue
      figures++
      const others = groups.get(key(a, f.of))!.filter((e) => e.id !== v.id)
      const usual = others.length >= COMPARE_MIN ? median(others.map((e) => e.value)) : 0
      if (usual > 0) accounts.push({ network: a.network, account: a.account, of: f.of, value: f.value, usual, others: others.length })
    }
    if (accounts.length) out.set(v.id, { ratio: median(accounts.map((a) => a.value / a.usual)), accounts })
    else if (figures) out.set(v.id, 'few')
    else out.set(v.id, posted.some((a) => now - a.postedAt! < 8 * DAY) ? 'early' : posted.every((a) => now - a.postedAt! > COMPARE_DAYS * DAY) ? 'old' : 'no-numbers')
  }
  return out
}

/** "2.1× your usual", "about your usual", "0.4× your usual". */
export function ratioLine(ratio: number): string {
  if (ratio >= 0.85 && ratio <= 1.15) return 'about your usual'
  return `${ratio >= 10 ? Math.round(ratio) : Math.round(ratio * 10) / 10 || '0'}× your usual`
}

/** This much of the usual, or more, did well. */
export const DID_WELL = 1.5

// ---- what the better ones have in common -------------------------------------------------------------------------

/** Compared videos it takes before anything is said about what they have in common. */
export const PATTERN_MIN = 14
/** …and on each side of a difference. */
export const PATTERN_SIDE = 5
/** A smaller difference than this isn't worth changing anything for. */
export const PATTERN_TIMES = 1.3
/** How often chance alone may get any of the questions answered, for a channel with no pattern at all. */
export const PATTERN_CHANCE = 0.05
const SHUFFLES = 4000

export interface Pattern {
  id: string
  /** "Videos that open with a question" */
  who: string
  /** Their typical result against the others': 1.8 is 1.8 times. */
  times: number
  count: number
  others: number
  /** The exports of the better side, best first. */
  ids: string[]
}

export interface Patterns {
  /** Videos that could be compared, with what they were known. */
  have: number
  need: number
  patterns: Pattern[]
}

export interface JudgedVideo {
  id: string
  ratio: number
  facts: VideoFacts
}

const firstWords = (f: VideoFacts) => [f.hook, f.opening].filter((x): x is string => !!x)
/** Its first sentence, or its last word, is a question: “Still doing this? Here’s why”. */
const asks = (t: string) => /^[^.!?…]*\?|\?["”’)]*$/.test(t)
const clock = (s: number) => (s < 90 ? `${Math.round(s)} seconds` : `${Math.round(s / 6) / 10} minutes`)

/** The questions asked, each a yes/no or a number per video. Asking more makes every answer harder to get (Bonferroni). */
const QUESTIONS: Array<{ id: string; value: (f: VideoFacts) => boolean | number | undefined; yes: string; no: string } | { id: string; value: (f: VideoFacts) => number | undefined; less: (cut: number) => string; more: (cut: number) => string }> = [
  { id: 'length', value: (f) => f.seconds, less: (c) => `Videos under ${clock(c)}`, more: (c) => `Videos over ${clock(c)}` },
  { id: 'question', value: (f) => (firstWords(f).length ? firstWords(f).some(asks) : undefined), yes: 'Videos that open with a question', no: 'Videos that don’t open with a question' },
  { id: 'number', value: (f) => (firstWords(f).length ? firstWords(f).some((t) => numbersIn(t, true).some((n) => n.value !== 1)) : undefined), yes: 'Videos that open with a number', no: 'Videos that don’t open with a number' },
  { id: 'hook', value: (f) => !!f.hook, yes: 'Videos with words on screen from the start', no: 'Videos without words on screen at the start' },
  { id: 'captions', value: (f) => f.captions, yes: 'Videos with captions', no: 'Videos without captions' },
  { id: 'overlays', value: (f) => f.overlays > 0, yes: 'Videos with cutaways or graphics', no: 'Videos without cutaways or graphics' },
  { id: 'music', value: (f) => f.music, yes: 'Videos with music', no: 'Videos without music' },
  { id: 'pace', value: (f) => f.pace, less: (c) => `Videos spoken slower than ${c} words a minute`, more: (c) => `Videos spoken faster than ${c} words a minute` },
]

/** Ranks with ties shared. */
function ranks(v: number[]): number[] {
  const order = v.map((x, i) => [x, i] as const).sort((a, b) => a[0] - b[0])
  const out = new Array<number>(v.length)
  for (let i = 0; i < order.length; ) {
    let j = i
    while (j + 1 < order.length && order[j + 1][0] === order[i][0]) j++
    for (let k = i; k <= j; k++) out[order[k][1]] = (i + j) / 2
    i = j + 1
  }
  return out
}

/** The same numbers every time: what is said mustn't change between two looks at the same results. */
function chance(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** How often shuffled results go with `x` at least as strongly as the real ones do (rank correlation, two-sided). */
export function chanceOf(x: number[], y: number[], shuffles = SHUFFLES): number {
  const centre = (v: number[]) => {
    const m = v.reduce((a, b) => a + b, 0) / v.length
    return v.map((n) => n - m)
  }
  const a = centre(ranks(x))
  const b = centre(ranks(y))
  const go = () => a.reduce((t, v, i) => t + v * b[i], 0)
  const real = Math.abs(go()) - 1e-9
  const rnd = chance(x.length * 7919 + 17)
  let hits = 0
  for (let s = 0; s < shuffles; s++) {
    for (let i = b.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1))
      ;[b[i], b[j]] = [b[j], b[i]]
    }
    if (Math.abs(go()) >= real) hits++
  }
  return (hits + 1) / (shuffles + 1)
}

/** What the better ones have in common, strongest first; nothing until there are enough, and nothing chance would give. */
export function findPatterns(videos: JudgedVideo[], shuffles = SHUFFLES): Patterns {
  const out: Patterns = { have: videos.length, need: PATTERN_MIN, patterns: [] }
  if (videos.length < PATTERN_MIN) return out
  for (const q of QUESTIONS) {
    const known = videos.map((v) => ({ v, x: q.value(v.facts) })).filter((k): k is { v: JudgedVideo; x: boolean | number } => k.x !== undefined)
    if (known.length < PATTERN_MIN) continue
    const xs = known.map((k) => Number(k.x))
    // a number is split at its middle, a yes/no at yes
    const cut = 'yes' in q ? 0.5 : median(xs)
    const high = known.filter((k) => Number(k.x) > cut)
    const low = known.filter((k) => Number(k.x) <= cut)
    if (high.length < PATTERN_SIDE || low.length < PATTERN_SIDE) continue
    const [mh, ml] = [high, low].map((s) => median(s.map((k) => k.v.ratio)))
    const [best, worst, mb, mw] = mh >= ml ? [high, low, mh, ml] : [low, high, ml, mh]
    if (mw <= 0 || mb / mw < PATTERN_TIMES) continue
    if (chanceOf(xs, known.map((k) => k.v.ratio), shuffles) > PATTERN_CHANCE / QUESTIONS.length) continue
    const up = best === high
    out.patterns.push({
      id: q.id,
      who: 'yes' in q ? (up ? q.yes : q.no) : up ? q.more(cut) : q.less(cut),
      times: Math.round((mb / mw) * 10) / 10,
      count: best.length,
      others: worst.length,
      ids: [...best].sort((a, b) => b.v.ratio - a.v.ratio).map((k) => k.v.id),
    })
  }
  out.patterns.sort((a, b) => b.times - a.times)
  return out
}

// ---- for the shorts picker ---------------------------------------------------------------------------------------

export const TOLD_MAX = 5
/** A short, or something as short: a half-hour talk's opening says nothing about which moment to cut. */
const TOLD_SECONDS = 120

export interface PastMoment {
  ratio: number
  seconds: number
  hook?: string
  opening?: string
}

/** The past short videos that did well, best first, for the AI that picks the next ones. */
export function didWell(videos: JudgedVideo[]): PastMoment[] {
  return videos
    .filter((v) => v.ratio >= DID_WELL && v.facts.seconds <= TOLD_SECONDS && firstWords(v.facts).length > 0)
    .sort((a, b) => b.ratio - a.ratio)
    .slice(0, TOLD_MAX)
    .map((v) => ({ ratio: Math.round(v.ratio * 10) / 10, seconds: Math.round(v.facts.seconds), ...(v.facts.hook ? { hook: v.facts.hook } : {}), ...(v.facts.opening ? { opening: v.facts.opening } : {}) }))
}

// ---- the page ----------------------------------------------------------------------------------------------------

export interface VideoResult {
  exportId: string
  name: string
  projectId: string
  projectName: string
  assetId: string
  seconds: number
  sentAt: number
  /** The post in Publisher. */
  url: string
  results?: PostResults
  /** How it compares, or why that can't be said yet. */
  compared?: { ratio: number } | { not: NotCompared }
}

/** GET /api/publisher/spaces/:ws/results (viewer); POST …/results/refresh asks Publisher now. */
export interface SpaceResults {
  connected: boolean
  /** When Publisher was last asked, and why it didn't answer. */
  at?: number
  error?: string
  /** Asked long enough ago that the page should ask again. */
  stale: boolean
  videos: VideoResult[]
  patterns: Patterns
  /** What the shorts picker is told, and whether it is (the space's switch). */
  told: PastMoment[]
  tell: boolean
}

/** Where a sent video stands, in a few words: what its row says before there are numbers. */
export function resultState(r: PostResults | undefined, now: number): string {
  if (!r) return 'Sent to Publisher'
  if (r.missing && !r.accounts.length) return 'No longer in Publisher'
  switch (r.state) {
    case 'waiting':
      return 'Waiting for approval in Publisher'
    case 'changes':
      return 'Changes asked for in Publisher'
    case 'draft':
      return 'In Publisher, no time set'
    case 'scheduled':
      return r.scheduledAt && r.scheduledAt > now ? 'Scheduled' : 'Going out'
    case 'publishing':
      return 'Going out'
    case 'failed':
      return 'Not posted: Publisher says why'
    case 'partial':
      return 'Posted to some accounts'
    case 'posted':
      return 'Posted'
  }
}
