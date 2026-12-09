// Reveals on the beat (motion breadth, part 5c). When a video has music, the parts of a diagram, a motion scene or a
// graphic over footage appear on the music's beat near the word that names them: moved at most BEAT_WINDOW seconds,
// so the words still lead. The beats come from the music alone: the composer's own grid for music composed on the
// cuts (kept on its asset), else read from the waveform (a steady beat fitted to an even grid). No AI, free.
import { detectBeats } from './markers'
import { itemEnd } from './ops'
import { clipLocalAt, sourceRange } from './speed'
import type { Asset, AudioItem, Item, Project, Track } from './types'
import { EPS, round } from './util'

/** How far a reveal may move to land on a beat, in seconds. */
export const BEAT_WINDOW = 0.15
/** The least time between two reveals (what revealTimes keeps). */
export const REVEAL_GAP = 0.35

/** Where a reveal Producer placed came from: its leader's time without the beat, how long after the leader this part
 * comes, where it was put, and the time its scene allows reveals in (settle to the last reveal). */
export interface RevealMark {
  at: number
  off: number
  t: number
  lo: number
  hi: number
}

/**
 * Each time moved onto the nearest beat within `window`, else left where it is. Order and the gap between reveals
 * are kept (a move that would bunch two reveals is not made), and nothing moves before `from` or after `to`.
 */
export function onTheBeat(times: number[], beats: readonly number[], o: { window?: number; gap?: number; from?: number; to?: number } = {}): number[] {
  const window = o.window ?? BEAT_WINDOW
  const gap = o.gap ?? REVEAL_GAP
  const from = o.from ?? -Infinity
  const to = o.to ?? Infinity
  if (!beats.length || !times.length) return [...times]
  const sorted = [...beats].sort((a, b) => a - b)
  const nearest = (t: number) => {
    let lo = 0
    let hi = sorted.length - 1
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (sorted[mid] < t) lo = mid + 1
      else hi = mid
    }
    const a = sorted[lo]
    const b = lo > 0 ? sorted[lo - 1] : a
    return Math.abs(b - t) <= Math.abs(a - t) ? b : a
  }
  const out = times.map((t) => {
    const b = nearest(t)
    return Math.abs(b - t) <= window + EPS && b >= from - EPS && b <= to + EPS ? round(b, 3) : t
  })
  // a move that bunches two reveals (or swaps them) is undone; undoing one can bunch another, so until none do
  const moved = (i: number) => out[i] !== times[i]
  for (let pass = 0; pass <= times.length; pass++) {
    let changed = false
    for (let i = 1; i < out.length; i++) {
      const need = Math.min(gap, Math.max(0, times[i] - times[i - 1]))
      if (out[i] - out[i - 1] >= need - EPS) continue
      if (moved(i)) out[i] = times[i]
      else if (moved(i - 1)) out[i - 1] = times[i - 1]
      else continue
      changed = true
    }
    if (!changed) break
  }
  return out
}

/**
 * The beat a list of onsets keeps: a tempo fitted to them (60–180 bpm) and, when the onsets keep to it (most within
 * 70 ms of the grid), the even grid from the first beat to the last; otherwise the onsets as they are.
 */
export function beatGrid(onsets: readonly number[]): { bpm?: number; times: number[]; steady: boolean } {
  const ts = [...onsets].sort((a, b) => a - b)
  if (ts.length < 8) return { times: ts.map((t) => round(t, 3)), steady: false }
  // the period: the gap between onsets most of them are a whole number of times
  let best = { period: 0, score: -Infinity }
  for (let bpm = 60; bpm <= 180; bpm += 0.5) {
    const period = 60 / bpm
    let score = 0
    for (let i = 1; i < ts.length; i++) {
      const d = ts[i] - ts[i - 1]
      const k = Math.max(1, Math.round(d / period))
      const off = Math.abs(d - k * period)
      if (k <= 4) score += Math.max(0, 1 - off / 0.05) / k
    }
    if (score > best.score + 1e-9) best = { period, score }
  }
  const period = best.period
  // the phase: where the grid sits, from the onsets' offsets (a circular mean)
  let sx = 0
  let sy = 0
  for (const t of ts) {
    const a = (2 * Math.PI * t) / period
    sx += Math.cos(a)
    sy += Math.sin(a)
  }
  const phase = (((Math.atan2(sy, sx) / (2 * Math.PI)) * period) % period + period) % period
  const off = (t: number) => {
    const d = (t - phase) / period
    return Math.abs(d - Math.round(d)) * period
  }
  // steady: most gaps between onsets a whole number of beats (within 40 ms), and most onsets near the grid
  let fit = 0
  for (let i = 1; i < ts.length; i++) {
    const d = ts[i] - ts[i - 1]
    const k = Math.round(d / period)
    if (k >= 1 && k <= 4 && Math.abs(d - k * period) <= 0.04) fit++
  }
  const near = ts.filter((t) => off(t) <= Math.min(0.07, period * 0.15)).length
  if (fit / (ts.length - 1) < 0.7 || near / ts.length < 0.6) return { times: ts.map((t) => round(t, 3)), steady: false }
  const first = phase + Math.ceil((ts[0] - phase) / period - 0.5) * period
  const times: number[] = []
  for (let t = first; t <= ts[ts.length - 1] + period / 2; t += period) if (t >= -EPS) times.push(round(Math.max(0, t), 3))
  return { bpm: round(60 / period, 2), times, steady: true }
}

/** A music file's beats in its own seconds: the composer's grid when it has one, else read from its waveform. */
export function assetBeats(a: Asset | undefined): number[] {
  if (!a) return []
  if (a.beats?.times.length) return a.beats.times
  if (!a.waveform?.length) return []
  return beatGrid(detectBeats(a.waveform, a.waveformRate ?? 50)).times
}

/** Is this audio clip music (the Music track Producer makes, or a file whose beat is known)? */
export function isMusicClip(p: Project, track: Track, it: Item): it is AudioItem {
  return it.type === 'audio' && !it.muted && (track.name === 'Music' || !!p.assets[it.assetId]?.beats)
}

/** One audio clip's beats on the timeline (its trim and speed applied). */
export function clipBeats(p: Project, it: AudioItem): number[] {
  const src = sourceRange(it)
  return assetBeats(p.assets[it.assetId])
    .filter((s) => s >= it.in - EPS && s < src.end - EPS)
    .map((s) => round(it.start + clipLocalAt(it, s), 3))
    .filter((t) => t >= it.start - EPS && t <= itemEnd(it) + EPS)
}

/** The project's music beats on the timeline (every music clip's), earliest first. */
export function musicBeats(p: Project): number[] {
  const out: number[] = []
  for (const tr of p.tracks) if (!tr.muted) for (const it of tr.items) if (isMusicClip(p, tr, it)) out.push(...clipBeats(p, it))
  return out.sort((a, b) => a - b)
}

/** Whether reveals go on the beat in this project (the music clip's switch; absent: yes). */
export function revealsOnBeat(p: Project): boolean {
  return p.onBeat !== false
}

/** A reveal Producer placed and nobody has moved since. */
export function untouchedReveal(it: Item): it is Item & { reveal: RevealMark } {
  return !!it.reveal && Math.abs(it.start - it.reveal.t) < 0.002
}

/**
 * The reveals Producer placed, timed again to these beats (none: back to the words' own times). A reveal moved by
 * hand since is left where it is. Each scene's reveals are retimed together, keeping their order and gap.
 */
export function retimeReveals(p0: Project, beats: readonly number[] | null): { project: Project; moved: number } {
  const groups = new Map<string, { lo: number; hi: number; ats: Set<number> }>()
  for (const tr of p0.tracks)
    for (const it of tr.items) {
      if (!untouchedReveal(it)) continue
      const { lo, hi, at } = it.reveal
      const key = `${lo}|${hi}`
      const g = groups.get(key) ?? { lo, hi, ats: new Set<number>() }
      g.ats.add(at)
      groups.set(key, g)
    }
  if (!groups.size) return { project: p0, moved: 0 }
  const to = new Map<string, number>()
  for (const [key, g] of groups) {
    const ats = [...g.ats].sort((a, b) => a - b)
    const next = beats?.length ? onTheBeat(ats, beats, { from: g.lo, to: g.hi }) : ats
    ats.forEach((a, i) => to.set(`${key}|${a}`, next[i]))
  }
  let moved = 0
  const tracks = p0.tracks.map((tr) => {
    let touched = false
    const items = tr.items.map((it) => {
      if (!untouchedReveal(it)) return it
      const r = it.reveal
      const lead = to.get(`${r.lo}|${r.hi}|${r.at}`)
      if (lead === undefined) return it
      const start = round(lead + r.off, 4)
      if (Math.abs(start - it.start) < 0.0005) return it
      const end = it.start + it.duration
      touched = true
      moved++
      return { ...it, start, duration: round(Math.max(0.4, end - start), 3), reveal: { ...r, t: start } } as Item
    })
    return touched ? { ...tr, items: items.sort((a, b) => a.start - b.start) } : tr
  })
  if (!moved) return { project: p0, moved: 0 }
  return { project: { ...p0, tracks, updatedAt: Date.now() }, moved }
}

/** How many reveals Producer placed are still where it put them (the "Retime" choice shows when there are some). */
export function revealCount(p: Project): number {
  let n = 0
  for (const tr of p.tracks) for (const it of tr.items) if (untouchedReveal(it)) n++
  return n
}
