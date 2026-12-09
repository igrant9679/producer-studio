// The speaker cut out ("Cut-outs, websites, physics and maths", part 6d), in the timeline. A cut-out is a copy of the
// recording with its background taken out (Remove background's job, a VP9 WebM with alpha). Two uses lay it over the
// recording rather than in its place, so the recording keeps playing its sound and nothing is lost:
//
//   behind the person: footage, then the graphics, then the person cut out on top, so a title or a panel sits behind
//   the speaker. The cut-out covers only the times the graphics are on.
//
//   a new background: footage, then a fill (the brand colour, a picture, or nothing with the footage blurred), then
//   the person cut out on top, for the whole clip.
//
// The cut-out copies are the recording's own pieces (split where the windows start and end, so they keep its place,
// size, crop, look, keyframes and animations at those moments), muted, with the cut-out's file.
import { clone, findItem, itemEnd, splitItem } from './ops'
import { createImageItem, createShapeItem, createTrack } from './factory'
import type { Asset, Item, Project, Track, VideoItem } from './types'
import { round, uid } from './util'

/** A stretch of the timeline (seconds). */
export interface TimeWindow {
  start: number
  end: number
}

/** Why the person can't be cut out here. */
export type CutOutRefusal = 'missing' | 'locked' | 'not-video' | 'ramp' | 'reversed' | 'freeze' | 'no-footage' | 'no-time'

export const CUT_OUT_REFUSED: Record<CutOutRefusal, string> = {
  missing: 'That clip isn’t in the project any more',
  locked: 'That clip is locked',
  'not-video': 'The person can be cut out of a video clip only',
  ramp: 'Not on a clip with a speed ramp: take the ramp off first',
  reversed: 'Not on a reversed clip',
  freeze: 'Not on a frozen frame',
  'no-footage': 'There is no video under it to cut the person out of',
  'no-time': 'There is no time to cover',
}

/** The new background behind the person. */
export type NewBackground = { type: 'color'; color: string } | { type: 'blur'; amount: number } | { type: 'image'; asset: Asset }

/** Merged, sorted windows, each at least a frame long. */
export function mergeWindows(ws: TimeWindow[], minLength = 0.04): TimeWindow[] {
  const sorted = ws.filter((w) => w.end - w.start >= minLength).sort((a, b) => a.start - b.start)
  const out: TimeWindow[] = []
  for (const w of sorted) {
    const last = out[out.length - 1]
    if (last && w.start <= last.end + 1e-6) last.end = Math.max(last.end, w.end)
    else out.push({ start: round(w.start, 4), end: round(w.end, 4) })
  }
  return out.map((w) => ({ start: round(w.start, 4), end: round(w.end, 4) }))
}

function refusalFor(p: Project, itemId: string): CutOutRefusal | null {
  const f = findItem(p, itemId)
  if (!f) return 'missing'
  if (f.item.locked || f.track.locked) return 'locked'
  const it = f.item
  if (it.type !== 'video' || p.assets[it.assetId]?.kind !== 'video') return 'not-video'
  if (it.speedRamp?.length) return 'ramp'
  if (it.reverse) return 'reversed'
  if (it.freezeAt !== undefined) return 'freeze'
  return null
}

/** The part of the recording's file a cut-out must cover for these windows (seconds into the file), or a refusal. */
export function cutOutSourceRange(p: Project, recordingId: string, windows: TimeWindow[]): { from: number; to: number } | { refused: CutOutRefusal } {
  const why = refusalFor(p, recordingId)
  if (why) return { refused: why }
  const it = findItem(p, recordingId)!.item as VideoItem
  const ws = clipWindows(it, windows)
  if (!ws.length) return { refused: 'no-time' }
  const src = (t: number) => it.in + (t - it.start) * it.speed
  return { from: round(Math.max(0, src(ws[0].start)), 3), to: round(src(ws[ws.length - 1].end), 3) }
}

/** The windows inside the clip's time. */
function clipWindows(it: Item, windows: TimeWindow[]): TimeWindow[] {
  return mergeWindows(windows.map((w) => ({ start: Math.max(w.start, it.start), end: Math.min(w.end, itemEnd(it)) })))
}

/**
 * The visual item(s) a graphic sits over: for each graphic, the video clip below its track that plays under it the
 * longest, with the times they share. One entry per recording clip, its windows merged.
 */
export function footageUnder(p: Project, graphicIds: string[]): Array<{ recordingId: string; windows: TimeWindow[] }> {
  const byClip = new Map<string, TimeWindow[]>()
  for (const id of graphicIds) {
    const f = findItem(p, id)
    if (!f) continue
    const ti = p.tracks.indexOf(f.track)
    const g = f.item
    let best: { it: Item; overlap: number } | null = null
    for (let k = 0; k < ti; k++) {
      const t = p.tracks[k]
      if (t.kind !== 'video' && t.kind !== 'overlay') continue
      for (const it of t.items) {
        if (it.type !== 'video' || p.assets[it.assetId]?.kind !== 'video') continue
        const overlap = Math.min(itemEnd(it), itemEnd(g)) - Math.max(it.start, g.start)
        if (overlap > 0.04 && (!best || overlap > best.overlap)) best = { it, overlap }
      }
    }
    if (!best) continue
    const w = { start: Math.max(best.it.start, g.start), end: Math.min(itemEnd(best.it), itemEnd(g)) }
    byClip.set(best.it.id, [...(byClip.get(best.it.id) ?? []), w])
  }
  return [...byClip].map(([recordingId, ws]) => ({ recordingId, windows: mergeWindows(ws) }))
}

/** The recording's pieces over these windows (split from a copy, so the recording itself is untouched). */
function piecesOver(p: Project, it: VideoItem, windows: TimeWindow[]): VideoItem[] {
  // a scratch project holding only a copy of the clip, split at every edge
  const copy = clone(it)
  copy.locked = false
  let scratch: Project = { ...p, tracks: [{ ...createTrack('video'), items: [copy] }] }
  for (const w of windows) for (const t of [w.start, w.end]) scratch = splitAt(scratch, t)
  return (scratch.tracks[0].items as VideoItem[]).filter((x) => windows.some((w) => x.start >= w.start - 1e-3 && itemEnd(x) <= w.end + 1e-3))
}

/** Split whatever piece of the scratch track covers t. */
function splitAt(p: Project, t: number): Project {
  const piece = p.tracks[0].items.find((x) => x.start < t - 1e-3 && itemEnd(x) > t + 1e-3)
  return piece ? splitItem(p, piece.id, t).project : p
}

export interface CutOutPlacement {
  /** The recording clip the person is cut out of. */
  recordingId: string
  /** The cut-out (Remove background's copy of part of the recording's file). */
  asset: Asset
  /** Seconds into the recording's file at the cut-out's 0. */
  offset: number
  windows: TimeWindow[]
  /** The person goes on a track just above this one (behind the person: the top graphic's track). Default: above the
   * recording's own track (and the fill, if any). */
  aboveTrackId?: string
  /** A new background between the recording and the person. */
  background?: NewBackground
}

/**
 * The project with the person cut out over the recording at these times, on a track of its own ("Person"), with a new
 * background beneath when asked. One change, so one undo takes it all off. Refused as cutOutSourceRange is, or when
 * the cut-out doesn't cover the windows.
 */
export function applyCutOut(p0: Project, o: CutOutPlacement): { project: Project; refused?: CutOutRefusal; pieces: number } {
  const why = refusalFor(p0, o.recordingId)
  if (why) return { project: p0, refused: why, pieces: 0 }
  const p = clone(p0)
  const f = findItem(p, o.recordingId)!
  const rec = f.item as VideoItem
  const windows = clipWindows(rec, o.windows)
  if (!windows.length) return { project: p0, refused: 'no-time', pieces: 0 }
  p.assets[o.asset.id] = o.asset
  const pieces = piecesOver(p, rec, windows)
  // the cut-out covers [offset, offset + its length] of the file; a piece outside it would show nothing
  const len = o.asset.duration ?? Infinity
  const person = createTrack('overlay', { name: freeName(p, 'Person') })
  for (const pc of pieces) {
    const inCut = round(pc.in - o.offset, 4)
    if (inCut < -0.05 || inCut + pc.duration * pc.speed > len + 0.1) return { project: p0, refused: 'no-time', pieces: 0 }
    person.items.push({
      ...pc,
      id: uid('v'),
      assetId: o.asset.id,
      in: Math.max(0, inCut),
      name: `${rec.name ?? 'Recording'} · cut out`,
      muted: true,
      volume: 0,
      fadeIn: 0,
      fadeOut: 0,
      linkId: undefined,
      locked: undefined,
      reveal: undefined,
      transitionOut: undefined,
      // in front of a blurred background the person stays sharp
      effects: o.background?.type === 'blur' ? pc.effects.filter((e) => e.type !== 'blur') : pc.effects,
      // the cut-out's own transparency is the background, not a fill
      background: undefined,
      mask: undefined,
      chromaKey: undefined,
    })
  }
  // the fill between the recording and the person
  const fill: Track | null = o.background && o.background.type !== 'blur' ? createTrack('overlay', { name: freeName(p, 'Background') }) : null
  if (o.background?.type === 'blur') {
    const amount = Math.max(1, Math.min(100, Math.round(o.background.amount)))
    rec.effects = [...(rec.effects ?? []).filter((e) => e.type !== 'blur'), { id: uid('fx'), type: 'blur', intensity: amount }]
  } else if (fill && o.background) {
    for (const w of windows) {
      const d = round(w.end - w.start, 4)
      if (o.background.type === 'color') fill.items.push(createShapeItem(w.start, { name: 'Background colour', duration: d, shape: 'rect', width: p.width, height: p.height, radius: 0, fill: o.background.color }))
      else {
        p.assets[o.background.asset.id] = o.background.asset
        fill.items.push(createImageItem(o.background.asset, w.start, { name: 'Background picture', duration: d, fit: 'cover' }))
      }
    }
  }
  // where they go: the fill just above the recording, the person above the fill (or above the given track)
  const recAt = p.tracks.indexOf(f.track)
  if (fill) p.tracks.splice(recAt + 1, 0, fill)
  const aboveAt = o.aboveTrackId ? p.tracks.findIndex((t) => t.id === o.aboveTrackId) : -1
  const personAt = aboveAt >= 0 ? aboveAt + 1 : recAt + 1 + (fill ? 1 : 0)
  p.tracks.splice(personAt, 0, person)
  p.updatedAt = Date.now()
  return { project: p, pieces: person.items.length }
}

function freeName(p: Project, base: string): string {
  const taken = new Set(p.tracks.map((t) => t.name))
  let n = 1
  while (taken.has(`${base} ${n}`)) n++
  return `${base} ${n}`
}

/** The highest track holding any of these items (the person goes above it), or undefined. */
export function topTrackOf(p: Project, itemIds: string[]): string | undefined {
  let best = -1
  for (const id of itemIds) {
    const f = findItem(p, id)
    if (f) best = Math.max(best, p.tracks.indexOf(f.track))
  }
  return best >= 0 ? p.tracks[best].id : undefined
}
