// What happens on the live site (roadmap step 25): the Operator page's Live site tab adds up what the server already
// keeps (jobs for 30 days, uploads, exports, share links, agent calls) a week at a time, so the people who run
// Producer can see what is used, how long it takes on the server and where new spaces stop. Route:
//
// GET /api/operator/live -> LiveSite  (operator only)
//
// Nothing here is new tracking in anybody's browser, and nothing holds content: no titles, file names, words or
// pictures. Spaces are counted, never listed; a failure's reason is the sentence the person saw, with anything it
// quotes taken out. The server reads plain rows and these pure functions add them up.
import type { JobKind } from './api'
import { WEEK_MS } from './whatsNew'

/** Four weeks: finished jobs are kept 30 days (JOB_RETENTION_DAYS), so four whole weeks are always there. */
export const LIVE_WEEKS = 4
/** Agent calls are counted from the day this went live; nothing counted them before. */
export const AGENT_CALLS_SINCE = '2026-12-16'

/** The main jobs, in the order the page shows them. A kind not listed here goes under Everything else. */
export const LIVE_GROUPS: ReadonlyArray<{ id: string; title: string; kinds: readonly JobKind[] }> = [
  {
    id: 'edit',
    title: 'Editing a recording',
    kinds: ['ai.recording.cut', 'media.voice', 'ai.recording.shorts', 'ai.recording.graphics', 'ai.recording.picture', 'media.conversation', 'recipe.run'],
  },
  { id: 'idea', title: 'Videos from an idea', kinds: ['ai.produce.script', 'ai.produce.rough', 'ai.produce.assemble'] },
  { id: 'export', title: 'Exports', kinds: ['export.render', 'export.check', 'export.look'] },
  { id: 'post', title: 'Posting', kinds: ['ai.export.post', 'ai.export.thumbs', 'ai.export.pictures', 'publisher.send', 'publisher.pictures'] },
]

/** How long an export took, by the length of the video. Seconds, from (inclusive) to (exclusive). */
export const EXPORT_LENGTHS: ReadonlyArray<{ id: string; label: string; from: number; to: number }> = [
  { id: 'short', label: 'Under 1 minute', from: 0, to: 60 },
  { id: 'medium', label: '1 to 5 minutes', from: 60, to: 300 },
  { id: 'long', label: '5 to 20 minutes', from: 300, to: 1200 },
  { id: 'longer', label: '20 minutes or more', from: 1200, to: Infinity },
]

/** The steps a new space can reach. Each is counted on its own: a video from an idea needs no upload. */
export const FUNNEL_STEPS = [
  { id: 'uploaded', label: 'Uploaded or recorded something' },
  { id: 'project', label: 'Started a video' },
  { id: 'exported', label: 'Exported a video' },
  { id: 'shared', label: 'Shared it or sent it to Publisher' },
] as const
export type FunnelStep = (typeof FUNNEL_STEPS)[number]['id']

// ---- what the server reads (plain rows, no content) ----

export interface LiveJobRow {
  kind: string
  /** queued | running | done | error | cancelled */
  status: string
  workspaceId: string
  createdAt: number
}
export interface LiveFailureRow {
  kind: string
  /** The sentence the person saw. */
  error: string | null
  at: number
}
export interface LiveUploadRow {
  workspaceId: string
  createdAt: number
  /** The file's length in seconds, when it has one and it was measured. */
  seconds?: number | null
}
export interface LiveWaitRow {
  startedAt: number
  waitMs: number
}
export interface LiveExportRow {
  /** How long the export job ran. */
  runMs: number
  /** The video's length in seconds. */
  seconds: number
}
/** A usage_daily total: one day (YYYY-MM-DD, UTC), one space. */
export interface LiveDayRow {
  day: string
  workspaceId: string
  amount: number
}
export interface LiveSpaceRow {
  createdAt: number
  steps: Partial<Record<FunnelStep, boolean>>
}

/** A free trial begun in the four weeks (step 31d): when, its first export, and whether one was downloaded or sent. */
export interface LiveTrialRow {
  startedAt: number
  firstVideoAt: number | null
  downloaded: boolean
  /** Shared by link or sent to Publisher. */
  sent: boolean
}

// ---- what the page gets ----

export interface LiveCount {
  started: number
  finished: number
  failed: number
  stopped: number
  /** Still queued or running. */
  going: number
  /** How many spaces started one. */
  spaces: number
}
export interface LiveFailure {
  reason: string
  count: number
  last: number
}
export interface LiveRow {
  kind: string
  weeks: LiveCount[]
  /** This kind's failures over the four weeks, the most frequent reason first (at most 5). */
  failures: LiveFailure[]
}
export interface LiveGroup {
  id: string
  title: string
  rows: LiveRow[]
}
export interface LiveSite {
  at: number
  weeks: Array<{ from: number; to: number }>
  /** Spaces that started any job, per week. */
  activeSpaces: number[]
  uploads: Array<{ files: number; spaces: number; seconds: number; unmeasured: number }>
  groups: LiveGroup[]
  /** AI clips made (Gemini, fal.ai), per week. */
  clips: Array<{ clips: number; spaces: number }>
  agents: { connected: number; since: string; weeks: Array<{ calls: number; spaces: number }> }
  exportTimes: Array<{ id: string; label: string; count: number; medianMs: number | null; slowestMs: number | null; medianRatio: number | null }>
  waits: Array<{ jobs: number; medianMs: number | null; slowestMs: number | null; overMinute: number }>
  funnel: { spaces: number; steps: Array<{ id: FunnelStep; label: string; count: number }> }
  /** Free trials begun in the four weeks, apart from other spaces (step 31d). */
  trials: LiveTrials
  /** How many days finished jobs are kept (0 = for ever). */
  keptDays: number
}

// ---- the arithmetic ----

/** Which week `t` falls in (a week is seven days back from now): 0 = the last 7 days; -1 = older than the four weeks, or in the future. */
export function weekOf(t: number, now: number): number {
  if (!Number.isFinite(t) || t > now) return -1
  const w = Math.floor((now - t) / WEEK_MS)
  return w < LIVE_WEEKS ? w : -1
}

/** A usage day (UTC) as an instant in the middle of it, so it falls in one week. */
export function dayInstant(day: string): number {
  const t = Date.parse(`${day}T12:00:00Z`)
  return Number.isFinite(t) ? t : NaN
}

/** The middle value (the lower of the two middles for an even count); null when there is nothing. */
export function middleOf(xs: number[]): number | null {
  if (!xs.length) return null
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.floor((s.length - 1) / 2)]!
}

/**
 * A failure's reason as the page shows it: the person's sentence with anything in quotes taken out (a project or file
 * name can be quoted there), so the same fault reads the same in every space.
 */
export function plainReason(error: string | null | undefined): string {
  const s = (error ?? '').replace(/\s+/g, ' ').trim()
  if (!s) return 'No reason was given'
  const out = s
    .replace(/“[^”]*”/g, '“…”')
    .replace(/‘[^’]*’/g, '‘…’')
    .replace(/"[^"]*"/g, '"…"')
  return out.length > 240 ? `${out.slice(0, 239)}…` : out
}

const emptyCount = (): LiveCount => ({ started: 0, finished: 0, failed: 0, stopped: 0, going: 0, spaces: 0 })
const weeksOf = <T>(make: () => T): T[] => Array.from({ length: LIVE_WEEKS }, make)

/** Count jobs by kind and week. Every kind of a group is there, even at nought; others only when they ran. */
export function countJobs(rows: LiveJobRow[], now: number): LiveGroup[] {
  const counts = new Map<string, LiveCount[]>()
  const spaces = new Map<string, Array<Set<string>>>()
  for (const r of rows) {
    const w = weekOf(r.createdAt, now)
    if (w < 0) continue
    let c = counts.get(r.kind)
    if (!c) {
      c = weeksOf(emptyCount)
      counts.set(r.kind, c)
      spaces.set(r.kind, weeksOf(() => new Set<string>()))
    }
    const x = c[w]!
    x.started++
    if (r.status === 'done') x.finished++
    else if (r.status === 'error') x.failed++
    else if (r.status === 'cancelled') x.stopped++
    else x.going++
    spaces.get(r.kind)![w]!.add(r.workspaceId)
  }
  for (const [kind, c] of counts) c.forEach((x, i) => (x.spaces = spaces.get(kind)![i]!.size))
  const row = (kind: string): LiveRow => ({ kind, weeks: counts.get(kind) ?? weeksOf(emptyCount), failures: [] })
  const listed = new Set<string>(LIVE_GROUPS.flatMap((g) => g.kinds))
  const groups: LiveGroup[] = LIVE_GROUPS.map((g) => ({ id: g.id, title: g.title, rows: g.kinds.map(row) }))
  const total = (k: string) => (counts.get(k) ?? []).reduce((n, x) => n + x.started, 0)
  const others = [...counts.keys()].filter((k) => !listed.has(k)).sort((a, b) => total(b) - total(a) || a.localeCompare(b))
  groups.push({ id: 'other', title: 'Everything else', rows: others.map(row) })
  return groups
}

/** Each kind's failures over the four weeks, grouped by reason: the most frequent first, at most `max` reasons. */
export function groupFailures(rows: LiveFailureRow[], now: number, max = 5): Map<string, LiveFailure[]> {
  const by = new Map<string, Map<string, LiveFailure>>()
  for (const r of rows) {
    if (weekOf(r.at, now) < 0) continue
    const reason = plainReason(r.error)
    let m = by.get(r.kind)
    if (!m) by.set(r.kind, (m = new Map()))
    const f = m.get(reason)
    if (f) {
      f.count++
      f.last = Math.max(f.last, r.at)
    } else m.set(reason, { reason, count: 1, last: r.at })
  }
  const out = new Map<string, LiveFailure[]>()
  for (const [kind, m] of by) out.set(kind, [...m.values()].sort((a, b) => b.count - a.count || b.last - a.last).slice(0, max))
  return out
}

/** Uploads and recordings per week: files, spaces, their length, and how many had no measured length. */
export function countUploads(rows: LiveUploadRow[], now: number): LiveSite['uploads'] {
  const out = weeksOf(() => ({ files: 0, spaces: 0, seconds: 0, unmeasured: 0 }))
  const spaces = weeksOf(() => new Set<string>())
  for (const r of rows) {
    const w = weekOf(r.createdAt, now)
    if (w < 0) continue
    out[w]!.files++
    spaces[w]!.add(r.workspaceId)
    if (typeof r.seconds === 'number' && Number.isFinite(r.seconds) && r.seconds > 0) out[w]!.seconds += r.seconds
    else out[w]!.unmeasured++
  }
  out.forEach((x, i) => (x.spaces = spaces[i]!.size))
  return out
}

/** A daily usage metric per week: its total and how many spaces it came from. */
export function countDays(rows: LiveDayRow[], now: number): Array<{ total: number; spaces: number }> {
  const out = weeksOf(() => ({ total: 0, spaces: 0 }))
  const spaces = weeksOf(() => new Set<string>())
  for (const r of rows) {
    // today's day is still going: its middle can be later than now
    const w = weekOf(Math.min(dayInstant(r.day), now), now)
    if (w < 0 || !(r.amount > 0)) continue
    out[w]!.total += r.amount
    spaces[w]!.add(r.workspaceId)
  }
  out.forEach((x, i) => (x.spaces = spaces[i]!.size))
  return out
}

/** How long exports ran over the four weeks, by the video's length. */
export function exportTimes(rows: LiveExportRow[]): LiveSite['exportTimes'] {
  return EXPORT_LENGTHS.map((b) => {
    const these = rows.filter((r) => r.seconds >= b.from && r.seconds < b.to && r.runMs >= 0 && Number.isFinite(r.runMs))
    const runs = these.map((r) => r.runMs)
    const ratios = these.filter((r) => r.seconds > 0).map((r) => r.runMs / 1000 / r.seconds)
    return {
      id: b.id,
      label: b.label,
      count: these.length,
      medianMs: middleOf(runs),
      slowestMs: runs.length ? Math.max(...runs) : null,
      medianRatio: middleOf(ratios),
    }
  })
}

/** How long jobs waited before they started, per week (by when they started). */
export function waitTimes(rows: LiveWaitRow[], now: number): LiveSite['waits'] {
  const per = weeksOf(() => [] as number[])
  for (const r of rows) {
    const w = weekOf(r.startedAt, now)
    if (w >= 0 && Number.isFinite(r.waitMs) && r.waitMs >= 0) per[w]!.push(r.waitMs)
  }
  return per.map((xs) => ({ jobs: xs.length, medianMs: middleOf(xs), slowestMs: xs.length ? Math.max(...xs) : null, overMinute: xs.filter((x) => x > 60_000).length }))
}

/** Of the spaces made in the four weeks, how many reached each step. */
export function countFunnel(rows: LiveSpaceRow[], now: number): LiveSite['funnel'] {
  const these = rows.filter((r) => weekOf(r.createdAt, now) >= 0)
  return { spaces: these.length, steps: FUNNEL_STEPS.map((s) => ({ id: s.id, label: s.label, count: these.filter((r) => r.steps[s.id]).length })) }
}

export interface LiveTrials {
  started: number
  firstVideo: number
  downloaded: number
  sent: number
  /** From the trial's start to its first export, the middle one (null: none yet). */
  medianToVideoMs: number | null
}

/** Of the trials begun in the four weeks: how many reached a first video, a download or a send, and how soon. */
export function countTrials(rows: LiveTrialRow[], now: number): LiveTrials {
  const these = rows.filter((r) => weekOf(r.startedAt, now) >= 0)
  const made = these.filter((r) => r.firstVideoAt != null && r.firstVideoAt >= r.startedAt)
  return {
    started: these.length,
    firstVideo: made.length,
    downloaded: these.filter((r) => r.downloaded).length,
    sent: these.filter((r) => r.sent).length,
    medianToVideoMs: middleOf(made.map((r) => r.firstVideoAt! - r.startedAt)),
  }
}

/** Spaces that started any job, per week. */
export function activeSpaces(rows: LiveJobRow[], now: number): number[] {
  const sets = weeksOf(() => new Set<string>())
  for (const r of rows) {
    const w = weekOf(r.createdAt, now)
    if (w >= 0) sets[w]!.add(r.workspaceId)
  }
  return sets.map((s) => s.size)
}

/** Everything the Live site tab shows, from the rows the server read. */
export function summariseLiveSite(input: {
  now: number
  jobs: LiveJobRow[]
  failures: LiveFailureRow[]
  uploads: LiveUploadRow[]
  clips: LiveDayRow[]
  agentCalls: LiveDayRow[]
  agentsConnected: number
  exports: LiveExportRow[]
  waits: LiveWaitRow[]
  spaces: LiveSpaceRow[]
  trials?: LiveTrialRow[]
  keptDays: number
}): LiveSite {
  const { now } = input
  const failures = groupFailures(input.failures, now)
  const groups = countJobs(input.jobs, now).map((g) => ({ ...g, rows: g.rows.map((r) => ({ ...r, failures: failures.get(r.kind) ?? [] })) }))
  return {
    at: now,
    weeks: Array.from({ length: LIVE_WEEKS }, (_, i) => ({ from: now - (i + 1) * WEEK_MS, to: now - i * WEEK_MS })),
    activeSpaces: activeSpaces(input.jobs, now),
    uploads: countUploads(input.uploads, now),
    groups,
    clips: countDays(input.clips, now).map((x) => ({ clips: x.total, spaces: x.spaces })),
    agents: { connected: input.agentsConnected, since: AGENT_CALLS_SINCE, weeks: countDays(input.agentCalls, now).map((x) => ({ calls: x.total, spaces: x.spaces })) },
    exportTimes: exportTimes(input.exports),
    waits: waitTimes(input.waits, now),
    funnel: countFunnel(input.spaces, now),
    trials: countTrials(input.trials ?? [], now),
    keptDays: input.keptDays,
  }
}

/** One space's last 7 days, for the operator's person page: jobs started, failed, and exports made. */
export interface SpaceWeek {
  jobs: number
  failed: number
  exports: number
}
