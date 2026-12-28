// How long hearing a recording takes, and what the server's processor was doing meanwhile. On 28 Dec 2026 the same
// recording took 46 s in one hour and 211 s in another, with nothing else of ours running: the machine the server
// shares was most likely busy. So the time said beforehand is a range, from how it has gone lately, and every hearing
// keeps how long it was kept waiting for the processor.

/** Seconds to hear a recording of `d` seconds in a quiet hour, as measured live on 27 Dec 2026 (10 min 101 s, an hour
 * 462 s; from a minute up it is heard in parts, side by side: server ai/hearParts.ts). */
export const hearSeconds = (d: number): number => (d < 60 ? 8 + d * 0.5 : 30 + d * 0.12)

/** How the last recordings went against that: 1 is as it says, 3 three times as long. */
export interface HearingPace {
  from: number
  to: number
}

/** Before enough has been heard to tell. */
export const PACE_UNKNOWN: HearingPace = { from: 1, to: 4 }
/** How many of the last recordings tell it: about four nights of the rehearsal's three, on a week nobody else records. */
export const PACE_OF = 12

/** From nearly the quickest to nearly the slowest of them (with a few, of all); undefined when too few to tell. */
export function hearingPace(times: ReadonlyArray<{ ms: number; seconds: number }>): HearingPace | undefined {
  if (times.length < 3) return undefined
  const r = times.map((t) => Math.min(10, Math.max(0.25, t.ms / 1000 / hearSeconds(t.seconds)))).sort((a, b) => a - b)
  const off = Math.floor(r.length / 10)
  const round = (n: number) => Math.round(n * 100) / 100
  return { from: round(r[off]!), to: round(r[r.length - 1 - off]!) }
}

/** What the processor did while something ran. Each is there only where the system tells it (Linux). */
export interface CpuUse {
  /** Cores the server used, on average (everything it was doing). */
  cores?: number
  /** Share of the time something of ours was ready to run and had to wait for a core. */
  waited?: number
  /** Share of the time the server's own limit held it back. */
  held?: number
  /** How busy the whole machine was, others' work included. */
  machine?: number
  /** Share of the machine's time taken by the one it runs on. */
  stolen?: number
}

/** Waiting less than this is no reason for being slow. */
const WAITED_MUCH = 0.2

/** Why a recording was slow to hear, as far as the processor tells: words for the morning report, or nothing. */
export function cpuReason(c: CpuUse | undefined): string {
  if (c?.waited === undefined) return ''
  const pct = (n: number) => `${Math.round(n * 100)}%`
  if (c.waited < WAITED_MUCH) return 'the processor hardly kept it waiting, so the reason is another'
  if ((c.held ?? 0) >= WAITED_MUCH) return `kept waiting for the processor ${pct(c.waited)} of the time, by our own limit`
  return `kept waiting for the processor ${pct(c.waited)} of the time${c.machine !== undefined ? `, the whole machine ${pct(c.machine)} busy` : ''}`
}
