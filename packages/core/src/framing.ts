// Graphics over footage, part 2b: where the person is in their recording, so a graphic never covers them. The space's
// AI looks once at frames from across the recording (its filmstrip) and says where the person is and which side is
// free; without an AI, `framingFromFrames` guesses from the picture: the person is where the frame has detail and moves
// between frames, the background is what stays flat and still. The answer is kept with the recording.
import { type Beat, type GraphicSide, defaultLayout } from './beats'
import type { GraphicBox } from './overlays'

/** Where the person is, as fractions of the recording's frame (0 = the left or top edge, 1 = the right or bottom). */
export interface PersonBox {
  left: number
  right: number
  top: number
  bottom: number
}

export interface Framing {
  /** The person (head and shoulders, or as much as is in the frame), or null when nobody is in the picture. */
  person: PersonBox | null
  /** The side of the frame a side panel can take without covering the person; 'neither' when both are taken. */
  free: 'left' | 'right' | 'neither'
  /** Who said so: the space's AI looking at the frames, or code from the picture alone. */
  from: 'ai' | 'picture'
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v))

/** A person box kept sane: inside the frame, left before right, top before bottom, not a sliver. */
export function cleanPersonBox(b: PersonBox | null | undefined): PersonBox | null {
  if (!b) return null
  const vals = [b.left, b.right, b.top, b.bottom]
  if (vals.some((v) => typeof v !== 'number' || !Number.isFinite(v))) return null
  const left = clamp01(Math.min(b.left, b.right))
  const right = clamp01(Math.max(b.left, b.right))
  const top = clamp01(Math.min(b.top, b.bottom))
  const bottom = clamp01(Math.max(b.top, b.bottom))
  if (right - left < 0.03 || bottom - top < 0.03) return null
  const r = (v: number) => Math.round(v * 1000) / 1000
  return { left: r(left), right: r(right), top: r(top), bottom: r(bottom) }
}

/** A side panel takes about this much of the frame's width at its edge (overlays.ts graphicBox, with its margin). */
const PANEL_SHARE = 0.41

/** Which side a panel can take without covering a person in this box. */
export function freeSideOf(person: PersonBox | null): Framing['free'] {
  if (!person) return 'right'
  const leftOk = person.left >= PANEL_SHARE - 0.02
  const rightOk = person.right <= 1 - PANEL_SHARE + 0.02
  if (leftOk && rightOk) return person.left + person.right > 1 ? 'left' : 'right'
  if (leftOk) return 'left'
  if (rightOk) return 'right'
  return 'neither'
}

/**
 * Where the person is, guessed from frames of the recording (8-bit grey, `w` × `h` each, the same size): detail
 * (edges) and change between frames, summed down each column and along each row. The busiest run of columns is the
 * person; a frame with nothing busy has nobody in it. A guess: the person can move a panel on the stills.
 */
export function framingFromFrames(frames: Uint8Array[], w: number, h: number): Framing {
  const n = frames.length
  if (!n || w < 4 || h < 4) return { person: null, free: 'right', from: 'picture' }
  const score = new Float64Array(w * h)
  // detail: how much each pixel differs from its right and lower neighbours, in every frame
  for (const f of frames)
    for (let y = 0; y < h - 1; y++)
      for (let x = 0; x < w - 1; x++) {
        const i = y * w + x
        score[i] += (Math.abs(f[i] - f[i + 1]) + Math.abs(f[i] - f[i + w])) / n
      }
  // change: how far each pixel strays from its average over the frames (a person moves, a wall does not)
  if (n > 1)
    for (let i = 0; i < w * h; i++) {
      let sum = 0
      for (const f of frames) sum += f[i]
      const mean = sum / n
      let dev = 0
      for (const f of frames) dev += Math.abs(f[i] - mean)
      score[i] += (2 * dev) / n
    }
  const cols = new Float64Array(w)
  const rows = new Float64Array(h)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      cols[x] += score[y * w + x]
      rows[y] += score[y * w + x]
    }
  const smooth = (a: Float64Array) => a.map((_, i) => (a[Math.max(0, i - 1)] + a[i] + a[Math.min(a.length - 1, i + 1)]) / 3)
  const sc = smooth(cols)
  const sr = smooth(rows)
  const max = Math.max(...sc)
  const mean = sc.reduce((s, v) => s + v, 0) / w
  // a flat picture (a slide, a plain colour): nobody to keep clear of
  if (max <= 0 || max < mean * 1.6) return { person: null, free: 'right', from: 'picture' }
  // the busiest run of columns: from the peak outwards while columns stay above a share of it
  const cut = mean + (max - mean) * 0.35
  let peak = 0
  for (let x = 1; x < w; x++) if (sc[x] > sc[peak]) peak = x
  let a = peak
  let b = peak
  while (a > 0 && sc[a - 1] >= cut) a--
  while (b < w - 1 && sc[b + 1] >= cut) b++
  const rmax = Math.max(...sr)
  const rcut = rmax * 0.3
  let top = 0
  while (top < h - 1 && sr[top] < rcut) top++
  let bottom = h - 1
  while (bottom > top && sr[bottom] < rcut) bottom--
  const person = cleanPersonBox({ left: a / w, right: (b + 1) / w, top: top / h, bottom: (bottom + 1) / h })
  return { person, free: freeSideOf(person), from: 'picture' }
}

/** The head in a head-and-shoulders box: its upper part (a lower band over the shoulders is fine; over the face, not). */
export function headOf(person: PersonBox): PersonBox {
  return { ...person, bottom: person.top + (person.bottom - person.top) * 0.55 }
}

/**
 * How much of the person's head a graphic in this box would cover (0 to 1, a share of the head), on a canvas the
 * recording fills (Edit my recording makes the project the recording's own size).
 */
export function faceCovered(box: GraphicBox, canvas: { width: number; height: number }, person: PersonBox | null): number {
  if (!person) return 0
  const head = headOf(person)
  const W = canvas.width
  const H = canvas.height
  // the head in canvas coordinates (from the canvas centre, as items are placed)
  const px1 = (head.left - 0.5) * W
  const px2 = (head.right - 0.5) * W
  const py1 = (head.top - 0.5) * H
  const py2 = (head.bottom - 0.5) * H
  const ox = Math.max(0, Math.min(px2, box.x + box.w / 2) - Math.max(px1, box.x - box.w / 2))
  const oy = Math.max(0, Math.min(py2, box.y + box.h / 2) - Math.max(py1, box.y - box.h / 2))
  const area = (px2 - px1) * (py2 - py1)
  return area > 0 ? (ox * oy) / area : 0
}

/** A graphic covering more than this share of the head is called out on its still. */
export const COVER_LIMIT = 0.15

/** The side panels start on: the free one (the right when either will do). */
export function sideFor(framing: Framing | null | undefined): GraphicSide {
  return framing?.free === 'left' ? 'left' : 'right'
}

/**
 * The moments placed for the framing: each side panel on the free side, unless the person already chose one; with
 * neither side free, a side panel becomes a lower band (low enough to clear the face).
 */
export function beatsForFraming(beats: Beat[], framing: Framing | null | undefined): Beat[] {
  if (!framing) return beats
  return beats.map((b) => {
    const layout = b.layout ?? defaultLayout(b.graphic)
    // with neither side free a panel would cover the face: a band below it, or the whole screen for a picture (too big for a band)
    if (framing.free === 'neither' && layout === 'panel') return { ...b, layout: b.graphic.kind === 'picture' || b.graphic.kind === 'website' ? 'screen' : 'band' }
    return b.side ? b : { ...b, side: sideFor(framing) }
  })
}
