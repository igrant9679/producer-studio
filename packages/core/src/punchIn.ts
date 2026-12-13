// Punch-in zooms (roadmap step 7, part 7c; plans/next-roadmap.md on the reports branch). A talking-head edit pushes in a
// little at a jump cut (so the cut reads as a new shot, not a skip) and on the moments that matter (a number, a list,
// a comparison: the beat map's moments, found by code). The zoom is around the person's face, so it gets bigger rather
// than sliding away, and it is ordinary scale and y keyframes on the recording's pieces: visible, changeable, undoable.
// Apply it before follow-the-speaker (core/follow.ts reads the scale to keep the person centred and the frame filled).
import { beatCandidates, recordingWords, wordLines } from './beats'
import { fittedSize } from './follow'
import { itemEnd } from './ops'
import { clipSourceAt } from './speed'
import type { Keyframe, Project, VideoItem } from './types'
import { sampleKeyframes } from './util'

export type PunchStyle = 'smooth' | 'quick' | 'slow' | 'none'

export const PUNCH_STYLES: Array<{ style: PunchStyle; label: string; hint: string }> = [
  { style: 'smooth', label: 'Smooth', hint: 'A little closer after each cut; eases in on a number, a list or a comparison and back out' },
  { style: 'quick', label: 'Quick', hint: 'A snap closer after each cut and on each key moment, the fast-paced look' },
  { style: 'slow', label: 'Slow push', hint: 'Each shot creeps in slowly, a calm documentary feel' },
  { style: 'none', label: 'None', hint: 'No zooms: the picture stays as it is' },
]

/** How far each style goes: scale after a jump cut, on a key moment, the ease in and out (seconds). */
export const PUNCH = {
  smooth: { cut: 1.08, moment: 1.12, in: 0.4, out: 0.6 },
  quick: { cut: 1.1, moment: 1.15, in: 0, out: 0 },
  /** Slow push: this much closer a second, at most `max`. */
  slow: { rate: 0.012, max: 1.1 },
  /** A key moment holds at most this long, and the next one comes at least this long after. */
  hold: 3,
  gap: 6,
  /** A piece shorter than this after a cut keeps the zoom before it (a flicker in and out reads as a glitch). */
  minPiece: 1,
}

/** Where the face is up and down when nothing better is known: heads sit in the upper part of a talking-head frame. */
export const FACE_Y = 0.38

export interface PunchMoment {
  /** Timeline seconds. */
  start: number
  end: number
  why: string
}

const r3 = (v: number) => Math.round(v * 1000) / 1000
const r4 = (v: number) => Math.round(v * 10000) / 10000

/** The recording's pieces that can be zoomed, in timeline order (a half of a split view has no room to). */
export function punchPieces(p: Project, assetId: string): VideoItem[] {
  return p.tracks
    .flatMap((t) => t.items)
    .filter((i): i is VideoItem => i.type === 'video' && i.assetId === assetId && i.freezeAt === undefined && i.shot?.kind !== 'split')
    .sort((a, b) => a.start - b.start)
}

/** The jump cuts: timeline times where a piece follows the one before it straight on but skips part of the recording. */
export function jumpCuts(p: Project, assetId: string): number[] {
  const out: number[] = []
  for (const track of p.tracks) {
    const ps = track.items.filter((i): i is VideoItem => i.type === 'video' && i.assetId === assetId && i.freezeAt === undefined).sort((a, b) => a.start - b.start)
    for (let k = 1; k < ps.length; k++) {
      const a = ps[k - 1]
      const b = ps[k]
      if (Math.abs(b.start - itemEnd(a)) > 0.05) continue
      if (Math.abs(clipSourceAt(b, 0) - clipSourceAt(a, a.duration)) > 0.1) out.push(r3(b.start))
    }
  }
  return out.sort((a, b) => a - b)
}

/** The key moments to push in on: what the beat map finds in the words (numbers, lists, comparisons), spaced out. */
export function punchMoments(p: Project, assetId: string): PunchMoment[] {
  const lines = wordLines(recordingWords(p, [assetId]))
  const out: PunchMoment[] = []
  for (const c of beatCandidates(lines)) {
    const start = lines[c.from].start
    if (out.length && start - out[out.length - 1].start < PUNCH.gap) continue
    out.push({ start: r3(start), end: r3(Math.min(lines[c.to].end, start + PUNCH.hold)), why: c.why })
  }
  return out
}

/** The scale keyframes for one piece (local seconds), given its zoom between key moments and the moments over it. */
function pieceScale(style: PunchStyle, it: VideoItem, base: number, moments: PunchMoment[]): Keyframe[] {
  const dur = it.duration
  if (style === 'none') return []
  if (style === 'slow') return [{ t: 0, value: 1, ease: 'linear' }, { t: r3(dur), value: r4(Math.min(PUNCH.slow.max, 1 + PUNCH.slow.rate * dur)) }]
  const s = PUNCH[style]
  const quick = style === 'quick'
  const pts: Keyframe[] = []
  // the zoom at local time 0: inside a moment already, or the piece's own
  const inside = moments.find((m) => m.start - it.start <= 0 && m.end - it.start > 0)
  pts.push({ t: 0, value: inside ? s.moment : base, ease: quick ? 'hold' : 'easeInOut' })
  for (const m of moments) {
    const a = r3(m.start - it.start)
    const b = r3(m.end - it.start)
    if (b <= 0 || a >= dur) continue
    if (a > 0) {
      if (quick) pts.push({ t: a, value: s.moment, ease: 'hold' })
      else {
        pts.push({ t: a, value: base, ease: 'easeInOut' })
        pts.push({ t: r3(Math.min(dur, a + s.in)), value: s.moment, ease: 'easeInOut' })
      }
    }
    if (b < dur) {
      if (quick) pts.push({ t: b, value: base, ease: 'hold' })
      else {
        pts.push({ t: b, value: s.moment, ease: 'easeInOut' })
        pts.push({ t: r3(Math.min(dur, b + s.out)), value: base, ease: 'easeInOut' })
      }
    }
  }
  // in time order, one keyframe a time
  const kept = pts.sort((x, y) => x.t - y.t).filter((k, i, a) => i === 0 || k.t - a[i - 1].t > 1e-3)
  return kept.every((k) => k.value === 1) ? [] : kept
}

function roomX(p: Project, it: VideoItem, scale: number): number {
  return Math.max(0, (fittedSize(p, it).w * scale - p.width) / 2)
}

/**
 * The recording's pieces zoomed in `style`: closer after each jump cut (every other shot, so each cut changes the
 * framing), and on each key moment, around the face (`faceY`, a fraction of the picture's height). Replaces the pieces'
 * scale and y keyframes; x keyframes (follow-the-speaker) are kept inside the picture at the new scale. 'none' takes
 * the zoom off.
 */
export function applyPunchIns(p0: Project, assetId: string, o: { style: PunchStyle; faceY?: number }): Project {
  const p = structuredClone(p0)
  const pieces = punchPieces(p, assetId)
  if (!pieces.length) return p0
  const cuts = new Set(jumpCuts(p, assetId))
  const moments = o.style === 'smooth' || o.style === 'quick' ? punchMoments(p, assetId) : []
  const faceY = o.faceY ?? FACE_Y
  let closer = false
  for (const it of pieces) {
    // after a jump cut the framing changes (a very short piece keeps the one before)
    if (cuts.has(r3(it.start)) && it.duration >= PUNCH.minPiece) closer = !closer
    const base = closer && (o.style === 'smooth' || o.style === 'quick') ? PUNCH[o.style].cut : 1
    const scale = pieceScale(o.style, it, base, moments)
    const { h: bh } = fittedSize(p, it)
    // keep the face where it is on screen: a point at faceY is drawn at y + (faceY - 0.5)·bh·s from the middle. A
    // picture that fills the frame (bh ≥ the frame's height) still fills it: the shift is at most bh·(s − 1)/2, the
    // room the zoom made
    const yFor = (s: number) => Math.round(-(faceY - 0.5) * bh * (s - 1) * 10) / 10
    if (!scale.length) {
      delete it.keyframes.scale
      delete it.keyframes.y
      it.transform = { ...it.transform, scale: 1, y: 0 }
    } else if (scale.length === 1 || scale.every((k) => k.value === scale[0].value)) {
      delete it.keyframes.scale
      delete it.keyframes.y
      it.transform = { ...it.transform, scale: scale[0].value, y: yFor(scale[0].value) }
    } else {
      it.keyframes = { ...it.keyframes, scale, y: scale.map((k) => ({ ...k, value: yFor(k.value) })) }
      it.transform = { ...it.transform, scale: scale[0].value, y: yFor(scale[0].value) }
    }
    keepInsideX(p, it)
  }
  p.updatedAt = Date.now()
  return p
}

/** A piece's sideways position kept inside its picture at its scale of the moment (no edge showing). */
function keepInsideX(p: Project, it: VideoItem) {
  const scaleAt = (t: number) => sampleKeyframes(it.keyframes.scale, t, it.transform.scale)
  const clampX = (x: number, s: number) => {
    const room = roomX(p, it, s)
    return Math.max(-room, Math.min(room, x))
  }
  if (it.keyframes.x?.length) it.keyframes.x = it.keyframes.x.map((k) => ({ ...k, value: clampX(k.value, scaleAt(k.t)) }))
  it.transform = { ...it.transform, x: clampX(it.transform.x, scaleAt(0)) }
}

/** The same keyframes, by their values (a saved project's fields can come back in another order). */
function sameKeys(a: Keyframe[] | undefined, b: Keyframe[] | undefined): boolean {
  const x = a ?? []
  const y = b ?? []
  return x.length === y.length && x.every((k, i) => k.t === y[i].t && k.value === y[i].value && (k.ease ?? 'linear') === (y[i].ease ?? 'linear'))
}

/** The style the recording's pieces have now, as best it can be told (for showing the current choice). */
export function punchStyleOf(p: Project, assetId: string): PunchStyle | 'own' {
  const pieces = punchPieces(p, assetId)
  if (!pieces.length || pieces.every((i) => !i.keyframes.scale?.length && i.transform.scale === 1)) return 'none'
  for (const style of ['smooth', 'quick', 'slow'] as const) {
    const again = applyPunchIns(p, assetId, { style })
    const same = punchPieces(again, assetId).every((it, k) => it.transform.scale === pieces[k].transform.scale && sameKeys(it.keyframes.scale, pieces[k].keyframes.scale))
    if (same) return style
  }
  return 'own'
}
