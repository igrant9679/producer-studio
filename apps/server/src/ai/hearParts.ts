// Hearing a recording in parts, side by side (roadmap step 46). One run of whisper.cpp stops getting faster at a few
// threads (measured 27 Dec 2026: 2 threads as fast as 4 on a 4-core runner; 8 on the live server slower than either),
// so an hour waited while most of the server sat idle. A recording is cut where nobody speaks, the parts are heard at
// the same time, and their words go back to where they were said. This file is the arithmetic; the hearing is in
// whisper.ts.
import fs from 'node:fs'
import os from 'node:os'
import { STEP } from './alignWords'

export interface Part {
  start: number
  end: number
}

/** A recording shorter than this is heard whole, as before. */
export const WHOLE_BELOW = 150
/** About how long a part is: long enough that Whisper has its bearings, short enough that none keeps the rest waiting. */
const PART = 100
/** How far from the even place a cut may be, for a better silence. */
const REACH = 30
/** Quiet, as soundLevels has it (0: the room, 1: the voice), and how long it must last for a cut to be safe in it. */
const QUIET = 0.12
const LEAST_QUIET = 0.35

/** Whisper's threads for each part heard beside others. */
export const PART_THREADS = 2

/** The cores this process may use: a container's own limit when it has one, not the whole machine it is on. */
export function coresHere(read: (file: string) => string = (f) => fs.readFileSync(f, 'utf8')): number {
  const all = os.availableParallelism?.() ?? os.cpus().length
  try {
    const [quota, period] = read('/sys/fs/cgroup/cpu.max').trim().split(/\s+/).map(Number)
    if (quota! > 0 && period! > 0) return Math.max(1, Math.min(all, Math.floor(quota! / period!)))
  } catch {
    // not a container, or no limit
  }
  return all
}

/** Memory one part takes while it is heard: the model and its workings. */
const PART_BYTES = 1024 ** 3

/**
 * How many parts are heard at once: a server gives it two thirds of its cores; a person's own computer half of them, at
 * most four, and no more than half its free memory holds.
 */
export function partsAtOnce(cores: number, desktop: boolean, free = os.freemem()): number {
  const byCores = Math.floor((cores * (desktop ? 1 / 2 : 2 / 3)) / PART_THREADS)
  return Math.max(1, desktop ? Math.min(4, byCores, Math.floor(free / 2 / PART_BYTES)) : Math.min(8, byCores))
}

/**
 * Where to cut: near every PART seconds, in the middle of the longest quiet within reach. Where there is none (music
 * under all of it, somebody who never stops) the part goes on to the next one: a cut never falls inside a word.
 */
export function planParts(levels: Float32Array, seconds: number): Part[] {
  if (seconds < WHOLE_BELOW) return [{ start: 0, end: seconds }]
  const n = Math.round(seconds / PART)
  const cuts: number[] = []
  for (let k = 1; k < n; k++) {
    const want = (k * seconds) / n
    const at = longestQuiet(levels, Math.max((cuts.at(-1) ?? 0) + 30, want - REACH), Math.min(seconds - 30, want + REACH))
    if (at !== undefined) cuts.push(at)
  }
  const edges = [0, ...cuts, seconds]
  return edges.slice(1).map((end, i) => ({ start: edges[i]!, end }))
}

function longestQuiet(levels: Float32Array, from: number, to: number): number | undefined {
  let best = { len: 0, mid: 0 }
  let run = 0
  const end = Math.min(levels.length, Math.ceil(to / STEP))
  for (let i = Math.max(0, Math.floor(from / STEP)); i <= end; i++) {
    if (i < end && levels[i]! < QUIET) run++
    else {
      if (run > best.len) best = { len: run, mid: i - run / 2 }
      run = 0
    }
  }
  return best.len * STEP >= LEAST_QUIET ? Math.round(best.mid * STEP * 100) / 100 : undefined
}

/** "about 6 minutes left", from how it has gone so far; nothing while it is too early to say. */
export function timeLeft(done: number, elapsedMs: number): string | undefined {
  if (done < 0.04 || done >= 1 || elapsedMs < 8_000) return undefined
  const s = (elapsedMs * (1 - done)) / done / 1000
  if (s < 50) return 'less than a minute left'
  const m = Math.round(s / 60)
  if (m < 60) return `about ${Math.max(1, m)} ${m <= 1 ? 'minute' : 'minutes'} left`
  const h = Math.floor(m / 60)
  const rest = Math.round((m % 60) / 10) * 10
  return rest === 60 ? `about ${h + 1} hours left` : `about ${h} ${h === 1 ? 'hour' : 'hours'}${rest ? ` ${rest} minutes` : ''} left`
}
