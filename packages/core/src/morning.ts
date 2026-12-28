// The morning report (roadmap step 41): one email a day to the operators, once the night is over and by 8:30 in the
// morning, Eastern time. It says whether the night's rehearsal passed, what it cost, which exports were much slower than
// usual and how they were made, last night's backup, who joined, and any member's job that failed. The subject says
// whether anything needs a person. This is the pure part: when it is due and what it says; the server's
// services/morning.ts gathers the facts and sends it.
import { backupLine, type BackupRun } from './backups'
import { cpuReason, type CpuUse } from './hearing'
import { plainReason } from './liveSite'
import { REHEARSAL_STEP_TITLES, nightLine, type RehearsalNight } from './rehearsal'

/** How an export was made (step 41b): kept with its job's result, for the Operator page and this report. */
export interface ExportMade {
  /** In parts (step 21), or every frame by the browser. */
  how: 'parts' | 'whole'
  /** In parts: how many pieces, and how many were taken from an earlier export. */
  pieces?: number
  kept?: number
  /** It was tried in parts first and that failed. */
  fellBack?: boolean
  /** Why, in a few words (the server's log has the rest). */
  why?: string
  /** Times something stood still while it drew and was stopped and started again. */
  frozen?: number
}

/** "made in parts, 3 of 12 pieces reused; one part froze and was made again" */
export function exportMadeLine(m: ExportMade): string {
  const how = m.how === 'parts' ? `made in parts${m.pieces ? `, ${m.kept ?? 0} of ${m.pieces} ${m.pieces === 1 ? 'piece' : 'pieces'} reused` : ''}` : m.fellBack ? `making it in parts failed, so it was made whole${m.why ? `: ${m.why}` : ''}` : 'made whole'
  return m.frozen ? `${how}; it froze ${m.frozen === 1 ? 'once' : `${m.frozen} times`} and carried on by itself` : how
}

const median = (xs: readonly number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : 0
}

/** What is usual, from the last times (null: too few to say); much slower is twice that and a minute more. */
export const SLOW_NEEDS = 3
export function muchSlower(value: number, before: readonly number[], least = 60_000): number | null {
  if (before.length < SLOW_NEEDS) return null
  const usual = median(before.slice(-5))
  return value >= usual * 2 && value - usual >= least ? usual : null
}

export const REPORT_ZONE = 'America/New_York'
/** Minutes after midnight, Eastern: from 7:00 once the night is over, and at 8:30 whatever has happened. */
export const REPORT_FROM = 7 * 60
export const REPORT_BY = 8 * 60 + 30

/** The day and the minutes after midnight in Eastern time. */
export function easternClock(now: number): { day: string; minutes: number } {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: REPORT_ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now).map((x) => [x.type, x.value]))
  return { day: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute) }
}

export function morningDue(now: number, nightOver: boolean): boolean {
  const { minutes } = easternClock(now)
  return minutes >= REPORT_BY || (minutes >= REPORT_FROM && nightOver)
}

/** A package the server runs with a published security hole rated high or critical (step 45); `more`: others in it. */
export interface PackageHole {
  name: string
  severity: 'high' | 'critical'
  title: string
  more: number
}

/** The Chrome that opens members' websites is said to be old from this many versions behind: a few months. */
export const CHROME_BEHIND = 4

export interface MorningFacts {
  /** Today, in Eastern time ("2026-12-27"). */
  day: string
  /** Last night's rehearsal (null: it hasn't run), and the nights before it, oldest first. */
  night: RehearsalNight | null
  before: ReadonlyArray<Pick<RehearsalNight, 'steps'>>
  /** Why the server doesn't rehearse at all. */
  nightOff?: string
  monthUsd: number
  capUsd: number
  runsOut: string | null
  /** Members' exports of the last four weeks, oldest first; `fresh`: since the last report. */
  exports: ReadonlyArray<{ space: string; ms: number; seconds: number; fresh: boolean; made?: ExportMade }>
  /** Recordings heard (their words found) in the last four weeks, oldest first, members' and the rehearsal's (step 46). */
  heard?: ReadonlyArray<{ space: string; ms: number; seconds: number; fresh: boolean; cpu?: CpuUse }>
  /** What is wrong with the backups, and last night's copy (null: none was made). */
  backup: { off?: string; problem: string | null; run: BackupRun | null }
  /** Memberships begun since the last report. */
  joined: ReadonlyArray<{ space: string; trial: boolean; waiting: boolean }>
  places: number
  taken: number
  waiting: number
  /** Members' jobs that failed since the last report. */
  failed: ReadonlyArray<{ space: string; what: string; error?: string | null }>
  /** Sign-ups and changes from the website that were refused since the last report. */
  refused: number
  /** Problems members reported that nobody has answered (step 42). */
  problems: number
  /** Packages with a serious published hole, and how far behind the Chrome for websites is (left out: couldn't be asked). */
  holes?: readonly PackageHole[]
  chromeBehind?: number
}

const money = (n: number) => `$${n.toFixed(2)}`
const took = (ms: number) => (ms < 60_000 ? `${Math.round(ms / 1000)} s` : `${Math.floor(ms / 60_000)} min${Math.round((ms % 60_000) / 1000) ? ` ${Math.round((ms % 60_000) / 1000)} s` : ''}`)
const date = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' })
const and = (xs: readonly string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}` : (xs[0] ?? ''))
const some = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
/** The most failures said one by one; the rest are counted. */
const SAID = 5

/** The rehearsal's exports of a night that finished, by what each one is. */
const nightExports = (n: Pick<RehearsalNight, 'steps'>) => n.steps.flatMap((s) => s.jobs.filter((j) => j.kind === 'export.render' && j.status === 'done' && j.what).map((j) => ({ what: j.what!, ms: j.ms, made: j.made })))

const pace = (x: { ms: number; seconds: number }) => x.ms / Math.max(1, x.seconds)

/** Recordings that took much longer to hear than they usually do for their length. */
function slowHearing(f: MorningFacts): string[] {
  const usualPace = (f.heard ?? []).filter((x) => !x.fresh).map(pace)
  return (f.heard ?? []).flatMap((x) => {
    const usual = x.fresh ? muchSlower(pace(x), usualPace, 60_000 / Math.max(1, x.seconds)) : null
    const why = cpuReason(x.cpu)
    return usual ? [`${took(x.seconds * 1000)} of speech in “${x.space}” took ${took(x.ms)}, usually about ${took(usual * x.seconds)}${why ? ` (${why})` : ''}.`] : []
  })
}

function slowOnes(f: MorningFacts): string[] {
  const out: string[] = []
  const line = (name: string, ms: number, usual: number, made?: ExportMade) => out.push(`${name} took ${took(ms)}, usually about ${took(usual)}${made ? ` (${exportMadeLine(made)})` : ''}.`)
  const old = f.before.map(nightExports)
  for (const x of f.night ? nightExports(f.night) : []) {
    const usual = muchSlower(x.ms, old.flatMap((n) => n.filter((o) => o.what === x.what).map((o) => o.ms)))
    if (usual) line(`${x.what} (rehearsal)`, x.ms, usual, x.made)
  }
  // a member's export against how long theirs usually take for their length
  const usualPace = f.exports.filter((x) => !x.fresh).map(pace)
  for (const x of f.exports.filter((e) => e.fresh)) {
    const usual = muchSlower(pace(x), usualPace, 60_000 / Math.max(1, x.seconds))
    if (usual) line(`An export in “${x.space}”`, x.ms, usual * Math.max(1, x.seconds), x.made)
  }
  return out
}

/** The email's subject, heading and lines, and what needs a person (empty: nothing). */
export function morningReport(f: MorningFacts): { subject: string; heading: string; needs: string[]; lines: string[] } {
  const needs: string[] = []
  const lines: string[] = []
  const n = f.night

  if (f.nightOff) lines.push(`Rehearsal: none. ${f.nightOff}`)
  else if (!n) {
    needs.push('last night’s rehearsal hasn’t run')
    lines.push('Rehearsal: it hasn’t run yet.')
  } else {
    if (n.status === 'running') needs.push('the rehearsal is still running')
    else if (n.status === 'skipped') needs.push('last night’s rehearsal didn’t run')
    else if (n.status === 'stopped') needs.push('last night’s rehearsal stopped early')
    const bad = n.steps.filter((s) => s.status === 'failed')
    if (bad.length) {
      needs.push(`${some(bad.length, 'rehearsal step')} failed`)
      lines.push(`Rehearsal: ${bad.length} of ${n.steps.length} steps failed.`)
      for (const s of bad) lines.push(`${REHEARSAL_STEP_TITLES[s.id]}: ${s.error ?? s.checks.filter((c) => !c.ok).map((c) => `${c.what}${c.detail ? ` (${c.detail})` : ''}`).join('; ')}`)
      if (n.status !== 'failed') lines.push(nightLine(n))
    } else lines.push(`Rehearsal: ${n.status === 'failed' ? `it failed: ${n.reason ?? 'no reason was given'}.` : nightLine(n)}`)
    if (n.status === 'failed' && !bad.length) needs.push('last night’s rehearsal failed')
  }
  if (!f.nightOff) lines.push(`Its cost: ${n ? `${money(n.usd)} last night, ` : ''}${money(f.monthUsd)} of ${money(f.capUsd)} this month.${f.monthUsd >= f.capUsd && f.capUsd > 0 ? ' The month’s money is spent, so the nights run without AI until the 1st.' : f.runsOut ? ` At this rate it runs out on ${date(f.runsOut)}; after that the nights run without AI until the 1st.` : ''}`)

  const slow = slowOnes(f)
  if (slow.length) lines.push(`Slow exports: ${slow.join(' ')}`)
  const heard = slowHearing(f)
  if (heard.length) lines.push(`Slow to hear: ${heard.slice(0, SAID).join(' ')}${heard.length > SAID ? ` And ${heard.length - SAID} more.` : ''}`)

  if (f.backup.off) lines.push(`Backup: none. ${f.backup.off}`)
  else if (f.backup.problem) {
    needs.push('the backup has a problem')
    lines.push(`Backup: ${f.backup.problem}`)
  } else if (!f.backup.run) {
    needs.push('last night’s backup wasn’t made')
    lines.push('Backup: there is no copy from last night.')
  } else lines.push(`Backup: ${backupLine(f.backup.run)}`)

  const trials = f.joined.filter((j) => j.trial)
  const paid = f.joined.filter((j) => !j.trial)
  const places = f.places ? `${f.taken} of ${f.places} trial places taken${f.waiting ? `, ${f.waiting} waiting` : ''}` : `${some(f.taken, 'trial')} running`
  lines.push(
    f.joined.length
      ? `New: ${and([...(trials.length ? [`${some(trials.length, 'free trial')} (${trials.map((t) => `“${t.space}”${t.waiting ? ', waiting for a place' : ''}`).join('; ')})`] : []), ...(paid.length ? [`${some(paid.length, 'member')} (${paid.map((t) => `“${t.space}”`).join('; ')})`] : [])])}. ${places}.`
      : `Nobody new. ${places}.`,
  )

  if (f.failed.length) {
    needs.push(`${some(f.failed.length, 'member job')} failed`)
    for (const j of f.failed.slice(0, SAID)) lines.push(`Failed in “${j.space}”: ${j.what}. ${plainReason(j.error)}`)
    if (f.failed.length > SAID) lines.push(`And ${f.failed.length - SAID} more failed. They are in Operator → Jobs.`)
  } else lines.push('No member’s job failed.')
  if (f.refused) {
    needs.push(`${some(f.refused, 'call')} from the website refused`)
    lines.push(`The website: ${some(f.refused, 'sign-up or change', 'sign-ups or changes')} refused. Operator → Memberships says why.`)
  }

  if (f.holes?.length) {
    needs.push(`${some(f.holes.length, 'package')} with a published security hole`)
    for (const h of f.holes.slice(0, SAID)) lines.push(`Security: ${h.name} has a hole rated ${h.severity}${h.more ? ` (and ${h.more} more)` : ''}: ${h.title}. Ask Claude to check whether it reaches Producer and to update it.`)
    if (f.holes.length > SAID) lines.push(`And ${f.holes.length - SAID} more packages.`)
  }
  if ((f.chromeBehind ?? 0) >= CHROME_BEHIND) {
    needs.push('the browser for websites is old')
    lines.push(`Security: the Chrome that opens members’ websites is ${f.chromeBehind} versions behind. Ask Claude to update it.`)
  }

  if (f.problems) {
    needs.unshift(`${some(f.problems, 'problem report')} to answer`)
    lines.unshift(`${f.problems === 1 ? 'A member reported a problem and is' : `${f.problems} reports of problems from members are`} waiting for an answer. Operator → Problems has ${f.problems === 1 ? 'it' : 'them'}.`)
  }

  const first = needs[0]
  return {
    subject: first ? `Producer needs you: ${first}${needs.length > 1 ? ` (and ${needs.length - 1} more)` : ''}` : 'Producer this morning: all well, nothing to do',
    heading: `${date(f.day)}: ${first ? `${some(needs.length, 'thing')} to look at` : 'all well'}`,
    needs,
    lines,
  }
}
