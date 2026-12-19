// The nightly rehearsal (roadmap step 26): once a night the server runs its main jobs in a test space of its own, on
// three public-domain recordings, the way a person would, and code checks what came out. This file is the pure part:
// the steps, what a night looks like, the checks code can make, the scores step 20a asked for, and the plain sentence
// the Operator page shows for a night. The server's rehearsal/ folder does the running.
import { estimateCost } from './usage'
import type { TranscriptWord } from './types'

/** The steps of a night, in the order they run. */
export const REHEARSAL_STEPS = ['upload', 'transcribe', 'cleanup', 'shorts', 'graphics', 'idea', 'export', 'check', 'post', 'picture', 'trial'] as const
export type RehearsalStepId = (typeof REHEARSAL_STEPS)[number]

export const REHEARSAL_STEP_TITLES: Record<RehearsalStepId, string> = {
  upload: 'Uploading three recordings',
  transcribe: 'Hearing what is said',
  cleanup: 'Cleaning up a recording',
  shorts: 'Making shorts',
  graphics: 'Graphics with a drawn picture',
  idea: 'A video from an idea',
  export: 'Exporting',
  check: 'The finish check',
  post: 'Words to post',
  picture: 'A quote card',
  trial: 'A trial member’s first minutes',
}

/** A night keeps a week: older nights, and what they made, are deleted. */
export const REHEARSAL_KEEP_DAYS = 7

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
  if (n.status === 'running') return `Running: ${n.steps.length} of ${REHEARSAL_STEPS.length} steps done so far.`
  if (n.status === 'skipped') return `Not run: ${n.reason ?? 'no reason was given'}.`
  if (n.status === 'stopped') return `Stopped after ${n.steps.length} of ${REHEARSAL_STEPS.length} steps: ${n.reason ?? 'no reason was given'}.`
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
  const ends = b.i === spoken.length - 1 || ENDS_SENTENCE.test(b.w.w.trim())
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
    const keepCut = within(p.keep).filter(gone).length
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
