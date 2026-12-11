// Recording in Producer (roadmap step 10, part 10c; plans/next-roadmap.md on the reports branch): a screen recording made
// in the desktop app zooms to where the person was working. While it records, the app notes where the mouse is about
// ten times a second. Where the mouse settles (stays within a small circle for most of a second) is where the work is:
// close settles become one span, and each span is a smooth zoom in, held while the mouse stays there, eased out between
// (or a pan straight to the next span when it comes soon). The zooms are ordinary scale, x and y keyframes on the
// recording's pieces, written by the second of the recording they fall on, so they are right before and after the cut.
import { punchPieces } from './punchIn'
import { fittedSize } from './follow'
import { sampleKeyframes } from './util'
import type { Keyframe, Project, VideoItem } from './types'

/** Where the mouse was: seconds into the recording, and the point as a share of the picture (0..1 across and down). */
export interface CursorSample {
  t: number
  x: number
  y: number
}

/** A span the zoom holds on: seconds into the recording, and the point it is centred on (0..1). */
export interface ZoomSpan {
  start: number
  end: number
  x: number
  y: number
}

export const CURSOR_ZOOM = {
  /** How close the zoom goes. */
  scale: 1.8,
  /** "Settled": within this share of the picture's width... */
  radius: 0.035,
  /** ...for at least this long (seconds). */
  settle: 0.8,
  /** Two settles this close in time (seconds) and place (share of the picture) are one span. */
  merge: 2,
  near: 0.18,
  /** A span shorter than this isn't worth a zoom (seconds). */
  minSpan: 1.2,
  /** Easing in before a span, and out after it (seconds). */
  easeIn: 0.6,
  easeOut: 0.8,
  /** Two spans closer than this (seconds) are joined by a pan, staying close. */
  panGap: 2.5,
}

const r3 = (n: number) => Math.round(n * 1000) / 1000
const r4 = (n: number) => Math.round(n * 10000) / 10000
const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(a.x - b.x, a.y - b.y)

/** Where the mouse settled, as spans to zoom on (seconds into the recording). */
export function focusSpans(samples: CursorSample[], duration: number): ZoomSpan[] {
  const s = samples.filter((p) => Number.isFinite(p.t) && p.t >= 0 && p.t <= duration && p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1).sort((a, b) => a.t - b.t)
  const settles: Array<ZoomSpan & { w: number }> = []
  let i = 0
  while (i < s.length) {
    let j = i
    while (j + 1 < s.length && dist(s[j + 1], s[i]) <= CURSOR_ZOOM.radius) j++
    if (s[j].t - s[i].t >= CURSOR_ZOOM.settle) {
      const part = s.slice(i, j + 1)
      settles.push({ start: s[i].t, end: s[j].t, x: part.reduce((n, p) => n + p.x, 0) / part.length, y: part.reduce((n, p) => n + p.y, 0) / part.length, w: part.length })
      i = j + 1
    } else i++
  }
  const spans: Array<ZoomSpan & { w: number }> = []
  for (const st of settles) {
    const last = spans.at(-1)
    if (last && st.start - last.end <= CURSOR_ZOOM.merge && dist(st, last) <= CURSOR_ZOOM.near) {
      const w = last.w + st.w
      spans[spans.length - 1] = { start: last.start, end: st.end, x: (last.x * last.w + st.x * st.w) / w, y: (last.y * last.w + st.y * st.w) / w, w }
    } else spans.push({ ...st })
  }
  return spans.filter((z) => z.end - z.start >= CURSOR_ZOOM.minSpan).map((z) => ({ start: r3(z.start), end: r3(z.end), x: r4(z.x), y: r4(z.y) }))
}

/** The zoom over the whole recording, as keyframes by its seconds: scale, and the point in the middle (0..1). */
export function zoomCurve(spans: ZoomSpan[], duration: number, scale = CURSOR_ZOOM.scale): { scale: Keyframe[]; cx: Keyframe[]; cy: Keyframe[] } {
  const keep = (v: number) => Math.min(1 - 0.5 / scale, Math.max(0.5 / scale, v))
  const out = { scale: [] as Keyframe[], cx: [] as Keyframe[], cy: [] as Keyframe[] }
  const at = (t: number, s: number, x: number, y: number) => {
    const tt = r3(Math.min(duration, Math.max(0, t)))
    const prev = out.scale.at(-1)
    if (prev && tt <= prev.t) {
      // never two keyframes at one time: the later wins
      out.scale.pop()
      out.cx.pop()
      out.cy.pop()
    }
    out.scale.push({ t: tt, value: r4(s), ease: 'easeInOut' })
    out.cx.push({ t: tt, value: r4(x), ease: 'easeInOut' })
    out.cy.push({ t: tt, value: r4(y), ease: 'easeInOut' })
  }
  if (!spans.length) return out
  at(0, 1, 0.5, 0.5)
  spans.forEach((z, k) => {
    const x = keep(z.x)
    const y = keep(z.y)
    const prev = spans[k - 1]
    const joined = prev && z.start - prev.end <= CURSOR_ZOOM.panGap
    if (!joined) {
      const from = Math.max(prev ? prev.end + CURSOR_ZOOM.easeOut : 0, z.start - CURSOR_ZOOM.easeIn)
      at(from, 1, 0.5, 0.5)
    }
    // arrive (a pan from the span before, or the zoom in), hold while the mouse stays
    at(z.start, scale, x, y)
    at(z.end, scale, x, y)
    const next = spans[k + 1]
    if (!next || next.start - z.end > CURSOR_ZOOM.panGap) at(z.end + CURSOR_ZOOM.easeOut, 1, 0.5, 0.5)
  })
  return out
}

/**
 * Zoom to where the person was working: the recording's pieces get scale, x and y keyframes from the curve, by the
 * second of the recording each piece shows. A curve with no zooms takes them off.
 */
export function applyCursorZooms(p0: Project, assetId: string, curve: { scale: Keyframe[]; cx: Keyframe[]; cy: Keyframe[] }): Project {
  const p = structuredClone(p0)
  const pieces = punchPieces(p, assetId)
  if (!pieces.length) return p0
  for (const it of pieces) writePiece(p, it, curve)
  p.updatedAt = Date.now()
  return p
}

function writePiece(p: Project, it: VideoItem, curve: { scale: Keyframe[]; cx: Keyframe[]; cy: Keyframe[] }) {
  const speed = it.speed && it.speed > 0 ? it.speed : 1
  const from = it.in
  const to = it.in + it.duration * speed
  const { w: bw, h: bh } = fittedSize(p, it)
  const times = [from, ...curve.scale.map((k) => k.t).filter((t) => t > from && t < to), to]
  const kf = times.map((src) => {
    const s = sampleKeyframes(curve.scale, src, 1)
    const cx = sampleKeyframes(curve.cx, src, 0.5)
    const cy = sampleKeyframes(curve.cy, src, 0.5)
    return { t: r3((src - from) / speed), s: r4(s), x: Math.round(-(cx - 0.5) * bw * s * 10) / 10, y: Math.round(-(cy - 0.5) * bh * s * 10) / 10 }
  })
  if (kf.every((k) => k.s === 1)) {
    delete it.keyframes.scale
    delete it.keyframes.x
    delete it.keyframes.y
    it.transform = { ...it.transform, scale: 1, x: 0, y: 0 }
    return
  }
  it.keyframes = {
    ...it.keyframes,
    scale: kf.map((k) => ({ t: k.t, value: k.s, ease: 'easeInOut' as const })),
    x: kf.map((k) => ({ t: k.t, value: k.x, ease: 'easeInOut' as const })),
    y: kf.map((k) => ({ t: k.t, value: k.y, ease: 'easeInOut' as const })),
  }
  it.transform = { ...it.transform, scale: kf[0].s, x: kf[0].x, y: kf[0].y }
}
