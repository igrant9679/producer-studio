// Follow the speaker (roadmap step 7, part 7b; plans/next-roadmap.md on the reports branch). A landscape recording in
// a 9:16 short shows a third of its width; the person has to stay in that third. The server finds where the person's
// head is about twice a second (the cut-out model, 'media.track'); here the camera is worked out from those samples the
// way a camera operator would: it holds still while the head stays in the middle of the frame, and when the head has
// been out of the middle for most of a second it pans, eased, to put it back, no faster than a set speed. The camera
// becomes x keyframes on every piece of the recording in the short (the pieces are its source time, cut), so it
// carries on across the cuts. All positions are fractions of the recording's width; times are source seconds.
import { clipLocalAt, clipSourceAt } from './speed'
import type { Keyframe, Project, VideoItem } from './types'
import { sampleKeyframes } from './util'

/** Where the person's head was at source time `t`, as fractions of the frame (null: nobody in the picture). */
export interface PersonSample {
  t: number
  head: { x: number; y: number } | null
}

/** A turn in the camera's path: from `t` it holds at `x`, or, with `pan`, it moves, eased, to the next point's `x`. */
export interface CameraPoint {
  t: number
  x: number
  pan?: boolean
}

/** How the camera follows: the middle zone (a share of the visible width each side), the wait, the pan's length. */
export const FOLLOW = { zone: 0.2, settle: 0.75, minPan: 0.5, maxPan: 1.2, speed: 1.5 }

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  return s.length ? s[Math.floor((s.length - 1) / 2)] : NaN
}
const r4 = (v: number) => Math.round(v * 10000) / 10000

/**
 * The camera's path over the samples, for a frame that shows `visible` of the recording's width (0..1). Empty when
 * there is no room to move (the whole width shows) or nobody was seen. The path follows the head even near the
 * picture's edge; `followKeyframes` stops it there at the clip's scale of the moment (a punch-in has more room).
 */
export function followCamera(samples: PersonSample[], visible: number): CameraPoint[] {
  const known = [...samples].sort((a, b) => a.t - b.t)
  if (visible >= 0.999 || !known.some((s) => s.head)) return []
  const lo = 0
  const hi = 1
  // nobody in a sample: the head is where it was last seen (or first seen, before that)
  const firstSeen = known.find((s) => s.head)!.head!.x
  let last = firstSeen
  const xs = known.map((s) => (last = s.head ? s.head.x : last))
  const ts = known.map((s) => s.t)
  const t0 = ts[0]
  const opening = xs.filter((_, i) => ts[i] <= t0 + 2)
  let c = r4(clamp(median(opening), lo, hi))
  const out: CameraPoint[] = [{ t: r4(t0), x: c }]
  const zone = FOLLOW.zone * visible
  let outSince: number | null = null
  let busyUntil = -Infinity
  for (let i = 0; i < xs.length; i++) {
    const t = ts[i]
    if (t < busyUntil) continue
    if (Math.abs(xs[i] - c) <= zone) {
      outSince = null
      continue
    }
    outSince ??= t
    if (t - outSince < FOLLOW.settle - 1e-6) continue
    // where the head is settling: the middle of the next second
    const ahead = xs.filter((_, k) => k >= i && ts[k] <= t + 1)
    const target = r4(clamp(median(ahead), lo, hi))
    const dist = Math.abs(target - c)
    outSince = null
    if (dist < visible * 0.04) continue
    const dur = clamp(dist / (FOLLOW.speed * visible), FOLLOW.minPan, FOLLOW.maxPan)
    if (out[out.length - 1].t < t - 1e-6) out.push({ t: r4(t), x: c, pan: true })
    else out[out.length - 1].pan = true
    out.push({ t: r4(t + dur), x: target })
    c = target
    busyUntil = t + dur
  }
  return out
}

/** The camera at source time `t`: holding, or part way through a pan (eased in and out). */
export function cameraAt(points: CameraPoint[], t: number): number {
  if (!points.length) return 0.5
  if (t <= points[0].t) return points[0].x
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i]
    const b = points[i + 1]
    if (t < b.t) {
      if (!a.pan) return a.x
      const p = (t - a.t) / (b.t - a.t)
      const e = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2
      return a.x + (b.x - a.x) * e
    }
  }
  return points[points.length - 1].x
}

/** Where the head sits, up and down, over the samples (the middle when nobody was seen). */
export function headHeight(samples: PersonSample[]): number {
  const ys = samples.flatMap((s) => (s.head ? [s.head.y] : []))
  return ys.length ? median(ys) : 0.5
}

/** A clip's picture size on the canvas at scale 1 with its fit (as the renderer draws it). */
export function fittedSize(p: Project, it: VideoItem): { w: number; h: number } {
  const a = p.assets[it.assetId]
  let w = a?.width || p.width
  let h = a?.height || p.height
  if (it.crop) {
    w *= Math.max(0.01, 1 - it.crop.left - it.crop.right)
    h *= Math.max(0.01, 1 - it.crop.top - it.crop.bottom)
  }
  const s = it.fit === 'cover' ? Math.max(p.width / w, p.height / h) : Math.min(p.width / w, p.height / h)
  return { w: w * s, h: h * s }
}

/** Seconds between keyframes while the camera or the zoom is moving. */
const STEP = 0.1

/**
 * x keyframes for one clip so the camera's path plays on it: the point of the recording the camera is on stays in the
 * frame's middle, at whatever scale the clip has then (its own scale keyframes: a punch-in), never showing past the
 * picture's edge. Empty when the picture has no room to move sideways.
 */
export function followKeyframes(p: Project, it: VideoItem, camera: CameraPoint[]): Keyframe[] {
  if (!camera.length || it.freezeAt !== undefined || it.reverse) return []
  const { w: bw } = fittedSize(p, it)
  const scaleAt = (local: number) => sampleKeyframes(it.keyframes.scale, local, it.transform.scale)
  const xAt = (local: number) => {
    const sc = scaleAt(local)
    const room = Math.max(0, (bw * sc - p.width) / 2)
    return Math.round(clamp(-(cameraAt(camera, clipSourceAt(it, local)) - 0.5) * bw * sc, -room, room) * 10) / 10
  }
  // the times the path turns, inside the clip, and steps through every pan and zoom
  const times = new Set<number>([0, it.duration])
  for (let i = 0; i < camera.length; i++) {
    const local = clipLocalAt(it, camera[i].t)
    if (local > 0 && local < it.duration) times.add(local)
    if (camera[i].pan && i + 1 < camera.length) {
      const a = Math.max(0, clipLocalAt(it, camera[i].t))
      const b = Math.min(it.duration, clipLocalAt(it, camera[i + 1].t))
      for (let t = a; t < b; t += STEP) times.add(t)
    }
  }
  const zk = it.keyframes.scale ?? []
  for (let i = 0; i + 1 < zk.length; i++) if (zk[i].value !== zk[i + 1].value) for (let t = Math.max(0, zk[i].t); t < Math.min(it.duration, zk[i + 1].t); t += STEP) times.add(t)
  for (const k of zk) if (k.t > 0 && k.t < it.duration) times.add(k.t)
  const sorted = [...times].map((t) => Math.round(t * 1000) / 1000).sort((a, b) => a - b).filter((t, i, a) => i === 0 || t - a[i - 1] > 1e-3)
  const all = sorted.map((t) => ({ t, value: xAt(t) }))
  // keep only the keyframes a straight line between their neighbours wouldn't give (within half a pixel)
  const kept: Keyframe[] = [all[0]]
  for (let i = 1; i < all.length - 1; i++) {
    const a = kept[kept.length - 1]
    const c = all[i + 1]
    const line = a.value + ((c.value - a.value) * (all[i].t - a.t)) / (c.t - a.t)
    if (Math.abs(line - all[i].value) > 0.5) kept.push(all[i])
  }
  if (all.length > 1) kept.push(all[all.length - 1])
  return kept.length > 1 && kept.every((k) => k.value === kept[0].value) ? [{ t: 0, value: kept[0].value }] : kept
}

/** The share of the recording's width a clip shows at scale 1 (1: all of it). */
export function visibleShare(p: Project, it: VideoItem): number {
  return Math.min(1, p.width / fittedSize(p, it).w)
}

/**
 * Every piece of `assetId` in the project follows the person: x keyframes from the samples (a camera path worked out
 * once over all of them, so it carries across cuts). Pieces with no room to move are left alone.
 */
export function applyFollow(p0: Project, assetId: string, samples: PersonSample[]): Project {
  const p = structuredClone(p0)
  for (const track of p.tracks)
    for (const it of track.items) {
      // a piece framed as part of a conversation is on its person already
      if (it.type !== 'video' || it.assetId !== assetId || it.shot) continue
      const camera = followCamera(samples, visibleShare(p, it))
      const kfs = followKeyframes(p, it, camera)
      if (!kfs.length) continue
      if (kfs.length === 1) {
        delete it.keyframes.x
        it.transform = { ...it.transform, x: kfs[0].value }
      } else {
        it.keyframes = { ...it.keyframes, x: kfs }
        it.transform = { ...it.transform, x: kfs[0].value }
      }
    }
  p.updatedAt = Date.now()
  return p
}

/**
 * Where the head is in one mask from the cut-out model (`w` × `h`, 0..1 or 0..255 a pixel, 1/255 = the person): the
 * person's top edge, and the middle of what is person in the band below it (the head, or the head and shoulders when
 * the person fills the frame). Null when there is too little person to go by.
 */
export function headFromMask(mask: ArrayLike<number>, w: number, h: number, full = 1): PersonSample['head'] {
  const cut = full / 2
  const rows = new Float64Array(h)
  let total = 0
  for (let y = 0; y < h; y++) {
    let n = 0
    for (let x = 0; x < w; x++) if (mask[y * w + x] >= cut) n++
    rows[y] = n
    total += n
  }
  if (total < w * h * 0.01) return null
  // the top: the first row with a real share of person in it (a stray pixel or a hair doesn't count)
  const minRow = Math.max(2, w * 0.02)
  let top = 0
  while (top < h && rows[top] < minRow) top++
  let bottom = h - 1
  while (bottom > top && rows[bottom] < minRow) bottom--
  if (top >= h) return null
  const band = Math.max(Math.round(h * 0.12), Math.round((bottom - top + 1) * 0.3))
  const end = Math.min(h, top + band)
  // one head: the run of person columns around the highest point, so a second person beside them doesn't pull it
  const cols = new Float64Array(w)
  for (let y = top; y < end; y++) for (let x = 0; x < w; x++) if (mask[y * w + x] >= cut) cols[x] += mask[y * w + x]
  let seed = 0
  let best = -1
  for (let x = 0; x < w; x++) if (mask[top * w + x] >= cut && cols[x] > best) [best, seed] = [cols[x], x]
  // out from there while the columns hold person (a gap of a column or two is a crack in the mask), at most about a
  // head's width each side
  const gap = Math.max(1, Math.round(w * 0.01))
  const reach = Math.round(band * 0.9)
  const thick = (x: number) => cols[x] >= full * 2
  const spread = (dir: -1 | 1) => {
    let edge = seed
    let miss = 0
    for (let x = seed + dir; x >= 0 && x < w && Math.abs(x - seed) <= reach; x += dir) {
      if (thick(x)) {
        edge = x
        miss = 0
      } else if (++miss > gap) break
    }
    return edge
  }
  const a = spread(-1)
  const b = spread(1)
  let sum = 0
  let n = 0
  for (let x = a; x <= b; x++) {
    sum += x * cols[x]
    n += cols[x]
  }
  if (!n) return null
  return { x: r4((sum / n + 0.5) / w), y: r4((top + Math.min(band, h - top) / 2) / h) }
}
