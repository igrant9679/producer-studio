// The nightly rehearsal (roadmap step 26): once a night the server runs its main jobs in a test space of its own, on
// three public-domain recordings, the way a person would, and code checks what came out. This file is the pure part:
// the steps, what a night looks like, the checks code can make, the scores step 20a asked for, and the plain sentence
// the Operator page shows for a night. The server's rehearsal/ folder does the running.
import type { ExportMade } from './morning'
import { estimateCost } from './usage'
import type { TranscriptWord } from './types'

/**
 * Every step a night can run, in the order they run (roadmap step 32): the ones that need no AI run every night, the
 * others in turns (REHEARSAL_TURNS), a turn or two a night within the night's share of the month's AI.
 */
export const REHEARSAL_STEPS = [
  'upload',
  'transcribe',
  'captions',
  'rough',
  'cleanup',
  'shorts',
  'graphics',
  'idea',
  'neon',
  'papercut',
  'pixelart',
  'chart3d',
  'mathboard',
  'physics',
  'studio3d',
  'website',
  'rules',
  'export',
  'check',
  'post',
  'picture',
  'look',
  'sheet',
  'trial',
] as const
export type RehearsalStepId = (typeof REHEARSAL_STEPS)[number]

export const REHEARSAL_STEP_TITLES: Record<RehearsalStepId, string> = {
  upload: 'Uploading three recordings',
  transcribe: 'Hearing what is said',
  captions: 'A short with captions, cut by code',
  rough: 'A rough cut, then the video made from it',
  cleanup: 'Cleaning up a recording',
  shorts: 'Making shorts',
  graphics: 'Graphics with a drawn picture, and the graphics library',
  idea: 'A video from an idea',
  neon: 'Drawn in Neon, on the music’s beat',
  papercut: 'Drawn in Papercut',
  pixelart: 'Drawn in Pixel art',
  chart3d: 'Drawn as a 3D chart',
  mathboard: 'Maths in a drawing (Blackboard maths)',
  physics: 'Physics in a drawing',
  studio3d: '3D studio: a named shot, then a new finish',
  website: 'A website as B-roll',
  rules: 'The space’s rules, and a rule suggested from corrections',
  export: 'Exporting',
  check: 'The finish check',
  post: 'Words to post',
  picture: 'A quote card',
  look: 'The AI’s look at the frames',
  sheet: 'A sheet of frames',
  trial: 'A trial member’s first minutes',
}

/** The steps that need no AI: they run every night, also once the month's AI is spent. */
export const REHEARSAL_EVERY_NIGHT: readonly RehearsalStepId[] = ['upload', 'transcribe', 'captions', 'rough', 'export', 'check', 'sheet', 'trial']

export type RehearsalTurnId = 'recording' | 'shorts' | 'graphics' | 'idea' | 'neon' | 'papercut' | 'pixelart' | 'chart3d' | 'mathboard' | 'physics' | 'studio3d' | 'website' | 'rules' | 'look'

/** Something that uses the AI, run in turn: its steps, how often it should come round, and what it costs. */
export interface RehearsalTurn {
  id: RehearsalTurnId
  title: string
  steps: readonly RehearsalStepId[]
  /** It is due again this many days after it last ran (the main jobs more often than the features). */
  every: number
  /** What it costs before it has run once (after that, what it cost the last time). */
  usd: number
}

/** What a turn costs is mostly its drawn scenes: about $1.50 each (measured 20 and 21 Dec 2026), so the turns that draw
 * draw one scene (the 3D studio's two) and come round less often. */
export const REHEARSAL_TURNS: readonly RehearsalTurn[] = [
  { id: 'recording', title: 'Clean up a recording, its words and quote card', steps: ['cleanup', 'post', 'picture'], every: 4, usd: 0.1 },
  { id: 'shorts', title: 'Make shorts', steps: ['shorts'], every: 4, usd: 0.05 },
  { id: 'graphics', title: 'Graphics over footage', steps: ['graphics'], every: 4, usd: 0.9 },
  { id: 'idea', title: 'A video from an idea', steps: ['idea'], every: 7, usd: 1.5 },
  { id: 'neon', title: 'Neon, on the beat', steps: ['neon'], every: 20, usd: 1.5 },
  { id: 'papercut', title: 'Papercut', steps: ['papercut'], every: 20, usd: 1.5 },
  { id: 'pixelart', title: 'Pixel art', steps: ['pixelart'], every: 20, usd: 1.5 },
  { id: 'chart3d', title: '3D chart', steps: ['chart3d'], every: 20, usd: 1.5 },
  { id: 'mathboard', title: 'Maths', steps: ['mathboard'], every: 20, usd: 1.5 },
  { id: 'physics', title: 'Physics', steps: ['physics'], every: 20, usd: 1.5 },
  { id: 'studio3d', title: 'Named shots and 3D finishes', steps: ['studio3d'], every: 20, usd: 3 },
  { id: 'website', title: 'A website as B-roll', steps: ['website'], every: 10, usd: 0.1 },
  { id: 'rules', title: 'Rules and suggested rules', steps: ['rules'], every: 10, usd: 0.05 },
  { id: 'look', title: 'The AI’s look at the frames', steps: ['look'], every: 10, usd: 0.05 },
]

/** What a night set out to do: its turns, its steps in order, and the AI it had to spend. */
export interface RehearsalPlan {
  turns: RehearsalTurnId[]
  steps: RehearsalStepId[]
  /** The night's share of what is left of the month's AI, in US dollars. */
  budgetUsd: number
  /** Why it has fewer turns than were due, in words (the month's AI spent, say). */
  note?: string
  /** The turns that came because their code changed since they last passed (step 36b). */
  changed?: RehearsalTurnId[]
}

/** Nights are kept five weeks, so each turn's last run and cost are known; what they made, a week. */
export const REHEARSAL_HISTORY_DAYS = 35
export const REHEARSAL_KEEP_DAYS = 7

const DAY = 86_400_000
const dayNumber = (day: string) => Math.floor(Date.parse(`${day}T00:00:00Z`) / DAY)

/** The night's share of what is left of the month's AI: what is left over the nights left, tonight included. */
export function nightBudget(capUsd: number, spentUsd: number, day: string): number {
  const d = new Date(`${day}T00:00:00Z`)
  const days = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()
  const left = days - d.getUTCDate() + 1
  return Math.max(0, Math.round(((capUsd - spentUsd) / left) * 100) / 100)
}

/** A turn this cheap joins any night, and one that failed having spent no more than this is tried again the next. */
export const SMALL_TURN_USD = 0.15

/** A turn's last run: when, what its steps cost, whether they all passed, and its code then (step 36b). */
export interface TurnRun {
  day: string
  usd: number
  passed: boolean
  code?: string
}

/**
 * When each turn last ran (a step of it passed or failed) and what its steps cost then, from the nights kept. One that
 * failed before it had spent much counts as not run, so it comes round the next night rather than days later.
 */
export function turnHistory(nights: ReadonlyArray<Pick<RehearsalNight, 'day' | 'steps'>>): Partial<Record<RehearsalTurnId, TurnRun>> {
  const out: Partial<Record<RehearsalTurnId, TurnRun>> = {}
  for (const n of [...nights].sort((a, b) => a.day.localeCompare(b.day))) {
    for (const t of REHEARSAL_TURNS) {
      const ran = n.steps.filter((s) => t.steps.includes(s.id) && s.status !== 'skipped')
      if (!ran.length) continue
      const usd = Math.round(ran.reduce((x, s) => x + s.usd, 0) * 1000) / 1000
      const passed = ran.every((s) => s.status === 'passed')
      const code = ran.find((s) => s.code)?.code
      if (usd <= SMALL_TURN_USD && !passed) delete out[t.id]
      else out[t.id] = { day: n.day, usd, passed, ...(code ? { code } : {}) }
    }
  }
  return out
}

/** A turn whose code hasn't changed since it last passed comes round this many times less often (step 36b)… */
export const UNCHANGED_STRETCH = 2
/** …but at least this often, so its last run is still among the nights kept (REHEARSAL_HISTORY_DAYS). */
export const STRETCH_MAX_DAYS = 30

/** Where a turn stands tonight: when it last ran and what it cost, how often it comes round, and when it is next due. */
export interface TurnSchedule {
  id: RehearsalTurnId
  title: string
  lastDay?: string
  /** What it cost last time, or what it is expected to cost before it has run (`estimate`). */
  usd: number
  estimate: boolean
  /** Days between runs: `every`, or longer while its code is unchanged. */
  every: number
  /** Days until it is due (0 or less: due tonight). */
  dueIn: number
  /** Its code changed since it last passed: due the next night (step 36b). */
  changed: boolean
  /** How overdue it is, for the order (never run: Infinity, changed code: next after those). */
  overdue: number
}

/**
 * Every turn's place in the timetable on `day`. With `codes` (each turn's code now, as the server fingerprints it):
 * one whose code is the same as when it last passed waits UNCHANGED_STRETCH times as long, up to STRETCH_MAX_DAYS;
 * one whose code changed is due straight away, after the turns that never ran.
 */
export function turnSchedule(o: { day: string; nights: ReadonlyArray<Pick<RehearsalNight, 'day' | 'steps'>>; codes?: Partial<Record<RehearsalTurnId, string>> }): TurnSchedule[] {
  const hist = turnHistory(o.nights.filter((n) => n.day < o.day))
  const today = dayNumber(o.day)
  return REHEARSAL_TURNS.map((t) => {
    const last = hist[t.id]
    const now = o.codes?.[t.id]
    const known = !!(now && last?.code && last.passed)
    const changed = known && now !== last!.code
    const every = known && !changed ? Math.max(t.every, Math.min(t.every * UNCHANGED_STRETCH, STRETCH_MAX_DAYS)) : t.every
    const since = last ? today - dayNumber(last.day) : Infinity
    const overdue = !last ? Infinity : changed ? 1e6 : since / every
    return {
      id: t.id,
      title: t.title,
      ...(last ? { lastDay: last.day } : {}),
      usd: last && last.usd > 0 ? last.usd : t.usd,
      estimate: !(last && last.usd > 0),
      every,
      dueIn: !last || changed ? 0 : every - since,
      changed,
      overdue,
    }
  })
}

/**
 * Tonight's plan. A turn is due when it has never run or ran `every` days ago or more; the most overdue go first (by
 * how many times over `every` they are, so the main jobs come round more often than the features). The first due
 * turn runs whenever what is left of the month's AI covers it; more join while the night's share still covers them
 * all, and the small ones (SMALL_TURN_USD) whenever the month does, up to `max`. The steps that need no AI run every
 * night.
 */
export function planNight(o: { day: string; nights: ReadonlyArray<Pick<RehearsalNight, 'day' | 'steps'>>; capUsd: number; spentUsd: number; max?: number; only?: RehearsalTurnId[]; codes?: Partial<Record<RehearsalTurnId, string>> }): RehearsalPlan {
  const max = o.max ?? 3
  const budgetUsd = nightBudget(o.capUsd, o.spentUsd, o.day)
  const left = Math.max(0, o.capUsd - o.spentUsd)
  const due = turnSchedule(o)
    .map((x, i) => ({ ...x, i }))
    .filter((x) => (o.only ? o.only.includes(x.id) : x.overdue >= 1))
    .sort((a, b) => (b.overdue === a.overdue ? a.i - b.i : b.overdue - a.overdue))
  const turns: RehearsalTurnId[] = []
  let sum = 0
  let dear = false
  for (const x of due) {
    if (turns.length >= max) break
    const small = x.usd <= SMALL_TURN_USD
    if (sum + x.usd > left || !(small || !dear || sum + x.usd <= budgetUsd)) continue
    dear ||= !small
    turns.push(x.id)
    sum += x.usd
  }
  const want = new Set<RehearsalStepId>([...REHEARSAL_EVERY_NIGHT, ...turns.flatMap((id) => REHEARSAL_TURNS.find((t) => t.id === id)!.steps)])
  const note = !due.length ? undefined : left <= 0 ? 'this month’s AI for the rehearsal is spent: only the steps that need no AI run' : !turns.length ? 'what is left of this month’s AI doesn’t cover a turn' : undefined
  const changed = turns.filter((id) => due.find((x) => x.id === id)?.changed)
  return { turns, steps: REHEARSAL_STEPS.filter((s) => want.has(s)), budgetUsd, ...(note ? { note } : {}), ...(changed.length ? { changed } : {}) }
}

/**
 * When this month's money for the rehearsal runs out at the rate its nights have spent it so far (step 36d): the day,
 * or null when it lasts the month (or no night has spent anything yet).
 */
export function moneyRunsOut(o: { day: string; capUsd: number; spentUsd: number; nights: ReadonlyArray<Pick<RehearsalNight, 'day' | 'usd'>> }): string | null {
  const month = o.day.slice(0, 7)
  const these = o.nights.filter((n) => n.day.startsWith(month) && n.day <= o.day)
  if (!these.length) return null
  const rate = these.reduce((x, n) => x + n.usd, 0) / these.length
  if (rate <= 0) return null
  const left = o.capUsd - o.spentUsd
  if (left <= 0) return o.day
  const out = new Date((dayNumber(o.day) + Math.ceil(left / rate)) * DAY).toISOString().slice(0, 10)
  return out.startsWith(month) ? out : null
}

/** Tonight's turns in words, for the Operator page. */
export function turnsLine(plan: RehearsalPlan | undefined): string {
  if (!plan) return ''
  const names = plan.turns.map((id) => REHEARSAL_TURNS.find((t) => t.id === id)?.title ?? id)
  if (!names.length) return `No turn tonight${plan.note ? `: ${plan.note}` : ''}.`
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
  const changed = (plan.changed ?? []).map((id) => REHEARSAL_TURNS.find((t) => t.id === id)?.title ?? id)
  const why = !changed.length ? '' : ` (${changed.length === 1 ? `${changed[0]}’s code` : 'their code'} changed)`
  return `Tonight’s ${names.length === 1 ? 'turn' : 'turns'}: ${list}${why}.`
}

/**
 * A stretch of a recording a short can be made of with no AI: the first that starts at the start of a sentence and
 * ends at the end of one, `min` to `max` seconds long (null: none).
 */
export function codeMoment(words: readonly TranscriptWord[], min = 15, max = 40): { start: number; end: number; text: string } | null {
  const spoken = words.filter((w) => plain(w.w))
  for (let i = 0; i < spoken.length; i++) {
    if (i > 0 && !ENDS_SENTENCE.test(spoken[i - 1].w.trim())) continue
    let best = -1
    for (let j = i; j < spoken.length; j++) {
      const len = spoken[j].end - spoken[i].start
      if (len > max) break
      if (len >= min && ENDS_SENTENCE.test(spoken[j].w.trim())) best = j
    }
    if (best >= 0) return { start: spoken[i].start, end: spoken[best].end, text: spoken.slice(i, best + 1).map((w) => w.w.trim()).join(' ') }
  }
  return null
}

/** Spelt-out numbers from two to twenty ("one" is left out: "no one", "one of") (a rule the rehearsal saves: "write every number as digits"). */
export function spelledNumbers(text: string): string[] {
  const N = ['two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty']
  return text
    .split(/\s+/)
    .map((w) => plain(w))
    .filter((w) => N.includes(w))
}

/** One thing code checked. */
export interface RehearsalCheck {
  what: string
  ok: boolean
  /** What was found, in words (numbers, the reason it failed). */
  detail?: string
}

/** A job the step started: its kind, how it ended and how long it took. */
export interface RehearsalJobRun {
  kind: string
  jobId: string
  /** Which one it was, for an export (step 41): "The short with captions". */
  what?: string
  /** How an export was made (step 41b). */
  made?: ExportMade
  status: 'done' | 'error' | 'cancelled' | 'running' | 'queued'
  ms: number
  error?: string
}

export interface RehearsalStep {
  id: RehearsalStepId
  status: 'passed' | 'failed' | 'skipped'
  startedAt: number
  ms: number
  /** What the space's AI cost in this step, in US dollars (the server's key, priced by core/usage.ts). */
  usd: number
  checks: RehearsalCheck[]
  jobs: RehearsalJobRun[]
  /** Why it failed or was skipped, as a person reads it. */
  error?: string
  /** How many times it was started: a member's job coming along stops it, and it is done again when they finish. */
  tries?: number
  /** The sheet of frames (step 32): a picture in the rehearsal's space, a row of frames for each video, in `rows`' order. */
  sheet?: { assetId: string; url: string; rows: string[] }
  /** A fingerprint of the code its turn checks, when it ran (step 36b): a turn comes round sooner when it changes. */
  code?: string
}

export type RehearsalNightStatus = 'running' | 'passed' | 'failed' | 'stopped' | 'skipped'

/** Step 20a's measures, scored on the night's own results. */
export interface RehearsalScore {
  /** The recording with retakes put in on purpose: each one said once and whole, still twice, or cut into. */
  takes?: { planted: number; once: number; twice: number; damaged: number }
  /** The shorts picked twice from the same recording: how much of the picked time is the same (0 to 1). */
  shortsAgree?: number | null
  /** Of the words said in the recordings (as heard on this computer when they were chosen), the share the server heard. */
  heard?: number | null
}

export interface RehearsalNight {
  id: string
  /** The UTC day it belongs to ("2026-12-17"): one night per day. */
  day: string
  status: RehearsalNightStatus
  /** Why it stopped or was not run. */
  reason?: string
  steps: RehearsalStep[]
  /** What it set out to do (nights from step 32 on). */
  plan?: RehearsalPlan
  score: RehearsalScore | null
  usd: number
  /** 'schedule', or the operator who pressed Run now. */
  startedBy?: string
  startedAt: number
  finishedAt?: number
}

/** GET /api/operator/rehearsal */
export interface RehearsalView {
  /** Whether the server rehearses at night (cloud, with the server's AI and speech model). */
  enabled: boolean
  /** Why not, in words. */
  off?: string
  /** When it starts, in UTC hours (it waits until no member's job is running). */
  hourUtc: number
  /** This month's limit for its AI, and what it has spent. */
  capUsd: number
  monthUsd: number
  /** The test space: operators are members of it, to open what it made. */
  spaceId?: string
  running: boolean
  nights: RehearsalNight[]
  /** Every turn's place in the timetable today (step 36d). */
  turns?: TurnSchedule[]
  /** When this month's money runs out at its current rate (null: it lasts the month). */
  runsOut?: string | null
}

/** The status of a finished night from its steps. */
export function nightStatus(steps: readonly RehearsalStep[]): 'passed' | 'failed' {
  return steps.some((s) => s.status === 'failed') ? 'failed' : 'passed'
}

/** The first step that failed (what the Operator page leads with). */
export function firstFailure(n: Pick<RehearsalNight, 'steps'>): RehearsalStep | undefined {
  return n.steps.find((s) => s.status === 'failed')
}

const spent = (usd: number) => (usd <= 0 ? 'No AI spent.' : usd < 0.01 ? 'Under 1¢ of AI.' : `$${usd.toFixed(2)} of AI.`)
const minutes = (ms: number) => (ms < 90_000 ? `${Math.max(1, Math.round(ms / 1000))} s` : `${Math.round(ms / 60_000)} min`)

/** A night in one sentence, as the Operator page lists it. */
export function nightLine(n: RehearsalNight): string {
  const took = n.finishedAt ? minutes(n.finishedAt - n.startedAt) : ''
  // a night from before step 32 had no plan, and eleven steps
  const of = n.plan?.steps.length ?? 11
  if (n.status === 'running') return `Running: ${n.steps.length} of ${of} steps done so far.`
  if (n.status === 'skipped') return `Not run: ${n.reason ?? 'no reason was given'}.`
  if (n.status === 'stopped') return `Stopped after ${n.steps.length} of ${of} steps: ${n.reason ?? 'no reason was given'}.`
  const bad = n.steps.filter((s) => s.status === 'failed')
  if (!bad.length) return `All ${n.steps.length} steps passed in ${took}. ${spent(n.usd)}`
  const first = bad[0]
  const why = first.error ?? first.checks.find((c) => !c.ok)?.what ?? 'a check failed'
  return `${REHEARSAL_STEP_TITLES[first.id]} failed: ${why}${bad.length > 1 ? ` (and ${bad.length - 1} more ${bad.length === 2 ? 'step' : 'steps'})` : ''}. ${spent(n.usd)}`
}

// ---- what code can check ----

const ENDS_SENTENCE = /[.?!…]["”’')\]]*$/
const plain = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}']+/gu, '')
const mid = (w: TranscriptWord) => (w.start + w.end) / 2

/**
 * Whether the stretch start..end (source seconds) begins at the start of a sentence and ends at the end of one, by the
 * transcript's own punctuation. The words inside are those whose middle is inside (a little slack for rounding).
 */
export function wholeSentences(words: readonly TranscriptWord[], start: number, end: number): { starts: boolean; ends: boolean; first?: string; last?: string } {
  const spoken = words.filter((w) => plain(w.w))
  const inside = spoken.map((w, i) => ({ w, i })).filter(({ w }) => mid(w) >= start - 0.05 && mid(w) <= end + 0.05)
  if (!inside.length) return { starts: false, ends: false }
  const a = inside[0]
  const b = inside[inside.length - 1]
  const starts = a.i === 0 || ENDS_SENTENCE.test(spoken[a.i - 1].w.trim())
  // broken off ("in terms of --"): not the end of a sentence, even where the recording stops
  const next = words[words.indexOf(b.w) + 1]
  const broken = /(-|–|—|…|\.\.\.)$/.test(b.w.w.trim()) || (!!next && !plain(next.w) && /^[-–—…]+$/.test(next.w.trim()))
  const ends = !broken && (b.i === spoken.length - 1 || ENDS_SENTENCE.test(b.w.w.trim()))
  return { starts, ends, first: a.w.w.trim(), last: b.w.w.trim() }
}

/** A retake put into a recording on purpose: the take to keep, and the one to cut (source seconds of the file). */
export interface PlantedTake {
  kind: 'broke' | 'trailed'
  keep: { start: number; end: number }
  drop: { start: number; end: number }
}

/** A stretch the cut plan takes out (CutCandidate's shape, the ones switched on). */
interface Cut {
  start: number
  end: number
  on: boolean
  /** A filler or a pause taken out of a kept take isn't damage: only retakes and restarts count. */
  kind?: string
}

/**
 * Each planted retake after the cut plan: 'once' when every word of the take to keep is left and every word of the one
 * to cut is gone; 'twice' when words of the one to cut are left; 'damaged' when a word of the take to keep was cut.
 * Words are the recording's transcript as the server heard it, so a word heard a little differently still counts.
 */
export function scoreTakes(planted: readonly PlantedTake[], words: readonly TranscriptWord[], cuts: readonly Cut[]): NonNullable<RehearsalScore['takes']> {
  const takes = cuts.filter((c) => c.on && c.kind !== 'filler' && c.kind !== 'pause')
  const gone = (w: TranscriptWord) => takes.some((c) => c.start <= mid(w) && mid(w) < c.end)
  const within = (r: { start: number; end: number }) => words.filter((w) => plain(w.w) && mid(w) >= r.start && mid(w) <= r.end)
  const out = { planted: planted.length, once: 0, twice: 0, damaged: 0 }
  for (const p of planted) {
    // a false start inside the kept take ("not just -- it's not just about me") is cut rightly: its words are said again
    const falseStart = (w: TranscriptWord) => {
      const c = takes.find((x) => x.kind === 'restart' && x.start >= p.keep.start && x.end <= p.keep.end && x.start <= mid(w) && mid(w) < x.end)
      if (!c) return false
      const out = words.filter((x) => plain(x.w) && c.start <= mid(x) && mid(x) < c.end).map((x) => plain(x.w))
      const on = words.filter((x) => plain(x.w) && mid(x) >= c.end).slice(0, out.length + 3).map((x) => plain(x.w))
      return out.every((x) => on.includes(x))
    }
    const keepCut = within(p.keep).filter((w) => gone(w) && !falseStart(w)).length
    const dropLeft = within(p.drop).filter((w) => !gone(w)).length
    if (keepCut > 0) out.damaged++
    else if (dropLeft > 0) out.twice++
    else out.once++
  }
  return out
}

const covered = (xs: ReadonlyArray<{ start: number; end: number }>) => {
  const s = [...xs].filter((x) => x.end > x.start).sort((a, b) => a.start - b.start)
  const out: Array<{ start: number; end: number }> = []
  for (const x of s) {
    const last = out[out.length - 1]
    if (last && x.start <= last.end) last.end = Math.max(last.end, x.end)
    else out.push({ ...x })
  }
  return out
}
const length = (xs: ReadonlyArray<{ start: number; end: number }>) => xs.reduce((n, x) => n + (x.end - x.start), 0)

/** How alike two pickings of moments are: the seconds both picked over the seconds either picked (null: one is empty). */
export function shortsAgreement(a: ReadonlyArray<{ start: number; end: number }>, b: ReadonlyArray<{ start: number; end: number }>): number | null {
  const A = covered(a)
  const B = covered(b)
  if (!A.length || !B.length) return null
  let both = 0
  for (const x of A) for (const y of B) both += Math.max(0, Math.min(x.end, y.end) - Math.max(x.start, y.start))
  const either = length(covered([...A, ...B]))
  return either > 0 ? Math.round((both / either) * 1000) / 1000 : null
}

/** The share of `reference`'s words found, in order, in `heard` (a longest common run of words, not a strict match). */
export function heardShare(reference: string, heard: string): number | null {
  const a = reference.split(/\s+/).map(plain).filter(Boolean)
  const b = heard.split(/\s+/).map(plain).filter(Boolean)
  if (!a.length) return null
  let prev = new Uint16Array(b.length + 1)
  for (let i = 1; i <= a.length; i++) {
    const row = new Uint16Array(b.length + 1)
    for (let j = 1; j <= b.length; j++) row[j] = a[i - 1] === b[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], row[j - 1])
    prev = row
  }
  return Math.round((prev[b.length] / a.length) * 1000) / 1000
}

/** Usage rows (core/usage's metrics, "provider|model" subjects) priced in US dollars, as the Usage page prices them. */
export function usageCost(rows: ReadonlyArray<{ metric: string; subject: string; amount: number }>): number {
  // a provider that said what its answers cost (OpenRouter) is counted by that, not priced again from its tokens
  const said = new Set(rows.filter((r) => r.metric === 'ai.cost_microusd' && Number(r.amount) > 0).map((r) => r.subject))
  let usd = 0
  for (const r of rows) {
    const [provider, model = ''] = r.subject.split('|')
    if (said.has(r.subject) && r.metric !== 'ai.cost_microusd') continue
    if (r.metric === 'ai.input_tokens') usd += estimateCost(provider, model, Number(r.amount), 0)
    else if (r.metric === 'ai.output_tokens') usd += estimateCost(provider, model, 0, Number(r.amount))
    else if (r.metric === 'ai.cost_microusd') usd += Number(r.amount) / 1_000_000
  }
  return usd
}
