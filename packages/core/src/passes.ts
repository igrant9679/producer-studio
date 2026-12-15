// Faster exports (roadmap step 21): what each frame of an export is made of, so the slow part (a browser drawing a
// whole frame) is done only where it must be.
//
// Most frames of most videos are one recording filling the canvas, in a colour, with words or pictures on top that
// stay the same for many frames. The server makes those with ffmpeg: the recording straight from its file, the colour
// as a lookup table, and the words drawn by the browser once for each different look they have, not once a frame.
// Everything else (two clips in a transition, a picture in picture, a mask, a blurred fill) stays with the browser.
//
// This file only sorts frames: evaluate() still decides what every frame shows, so a frame is described here by the
// same layers the preview draws. When in doubt a frame is 'full': slower, never different.
import { evaluate } from './evaluate'
import { itemEnd } from './ops'
import { decodeLut, gradePixel, prepareGrade } from './colour'
import { exportVideoTiming } from './runtime'
import type { FrameLayer, Grade, Id, Project, VideoItem } from './types'
import { clamp, round, safeColor } from './util'

/** The recording under a frame: which clip, and where its whole picture lies on the canvas (canvas px). */
export interface PassVideo {
  itemId: Id
  assetId: Id
  x: number
  y: number
  w: number
  h: number
  /** It fills the canvas; otherwise `fill` shows around it. */
  covers: boolean
  fill: string
}

/** A change of every pixel's colour: grades first, then a CSS colour filter, mixed in at `mix`. */
export interface PassColour {
  grades?: Array<{ grade: Grade; mix: number }>
  css: string
  mix: number
}

/** What goes over the recording, in order: a change of colour, or layers the browser draws on nothing. */
export type PassStage = { colour: PassColour } | { layers: FrameLayer[] }

export type FramePass =
  /** The browser draws the whole frame. */
  | { kind: 'full' }
  /** No footage: the browser draws the frame once, however long it stays the same. */
  | { kind: 'still'; layers: FrameLayer[] }
  | { kind: 'video'; video: PassVideo; stages: PassStage[] }

/** CSS filter functions that change each pixel by itself: these can be a lookup table. */
const COLOUR_FUNCTION = /^(brightness|contrast|saturate|sepia|grayscale|hue-rotate)\(\s*(-?[\d.]+)(deg|%)?\s*\)$/

/** A CSS filter as its functions, or null when it does more than change colours (blur, a shadow). */
export function colourFunctions(css: string): Array<{ fn: string; v: number }> | null {
  const parts = css.trim().match(/[a-z-]+\([^()]*\)/g) ?? []
  if (parts.join(' ') !== css.trim().replace(/\s+/g, ' ')) return null
  const out: Array<{ fn: string; v: number }> = []
  for (const part of parts) {
    const m = COLOUR_FUNCTION.exec(part)
    if (!m) return null
    out.push({ fn: m[1], v: m[3] === '%' ? Number(m[2]) / 100 : Number(m[2]) })
  }
  return out
}

/** The plain scale of a layer's transform, or null when it is turned or mirrored. */
function plainScale(transform: string): { x: number; y: number } | null {
  const m = /^rotate\((-?[\d.]+)deg\) scale\((-?[\d.]+), (-?[\d.]+)\)$/.exec(transform)
  if (!m || Number(m[1]) !== 0) return null
  const [x, y] = [Number(m[2]), Number(m[3])]
  return x > 0 && y > 0 ? { x, y } : null
}

const near = (a: number, b: number, d = 0.02) => Math.abs(a - b) <= d

/** Where a video layer's picture lies, when ffmpeg can put it there. */
function place(p: Project, l: FrameLayer): PassVideo | null {
  const s = plainScale(l.transform)
  if (!s || !l.assetId) return null
  const bw = l.box.width * s.x
  const bh = l.box.height * s.y
  const left = l.box.cx - bw / 2
  const top = l.box.cy - bh / 2
  // the box shows the cropped part; the whole picture is drawn larger behind it
  const c = l.crop ?? { left: 0, right: 0, top: 0, bottom: 0 }
  const w = bw / Math.max(0.01, 1 - c.left - c.right)
  const h = bh / Math.max(0.01, 1 - c.top - c.bottom)
  const covers = left <= 0.02 && top <= 0.02 && left + bw >= p.width - 0.02 && top + bh >= p.height - 0.02
  const cropped = !!(c.left || c.right || c.top || c.bottom)
  if (!covers) {
    // beside the picture is the canvas, or the clip's own colour; a blurred or pictured fill is the browser's
    if (cropped || (l.background && l.background.type !== 'color')) return null
    // an edge between two pixels would be drawn differently
    if (![left, top, bw, bh].every((v) => near(v, Math.round(v)))) return null
  }
  const fill = safeColor(!covers && l.background?.type === 'color' ? l.background.color : p.background, '#000000')
  return { itemId: l.itemId, assetId: l.assetId, x: left - c.left * w, y: top - c.top * h, w, h, covers, fill }
}

/** Whether a layer can be drawn on nothing and laid over the frame afterwards. */
const standsAlone = (l: FrameLayer) => l.type !== 'video' && l.blend === 'normal' && !l.backdrop

/** What frame time `t` of the project is made of. `drawable`: whether ffmpeg can show a file as the browser would (not HDR, nothing see-through). */
export function framePass(p: Project, t: number, drawable: (assetId: Id) => boolean = () => true): FramePass {
  const { layers } = evaluate(p, t)
  const videos = layers.filter((l) => l.type === 'video')
  if (!videos.length) return { kind: 'still', layers }
  const full: FramePass = { kind: 'full' }
  // the last clip that fills the frame hides all beneath it
  const solid = (l: FrameLayer) => drawable(l.assetId!) && l.opacity >= 0.9999 && !l.clipPath && !l.smart && l.blend === 'normal'
  let from = 0
  layers.forEach((l, i) => {
    if (l.type === 'video' && solid(l) && place(p, l)?.covers) from = i
  })
  const [base, ...above] = layers.slice(from)
  if (base.type !== 'video' || !solid(base) || base.overlay) return full
  const video = place(p, base)
  const item = findVideo(p, base.itemId)
  if (!video || !item || !playsStraight(item) || t < item.it.start || t >= itemEnd(item.it)) return full
  const stages: PassStage[] = []
  const colour = (c: PassColour) => {
    if (c.grades?.length || c.css) stages.push({ colour: c })
  }
  if (!colourFunctions(base.filter)) return full
  colour({ ...(base.grades?.length ? { grades: base.grades } : {}), css: base.filter, mix: 1 })
  const draw = (l: FrameLayer) => {
    const last = stages[stages.length - 1]
    if (last && 'layers' in last) last.layers.push(l)
    else stages.push({ layers: [l] })
  }
  for (const l of above) {
    if (l.type === 'adjustment') {
      if (l.backdrop) {
        if (!colourFunctions(l.backdrop)) return full
        colour({ css: l.backdrop, mix: l.opacity })
      }
      // its vignette or grain is a picture like any other
      if (l.overlay) draw({ ...l, backdrop: undefined, grades: undefined })
      continue
    }
    if (!standsAlone(l)) return full
    draw(l)
  }
  return { kind: 'video', video, stages }
}

function findVideo(p: Project, id: Id): { it: VideoItem; track: number; index: number } | undefined {
  for (let track = 0; track < p.tracks.length; track++) {
    const index = p.tracks[track].items.findIndex((i) => i.id === id)
    if (index >= 0) {
      const it = p.tracks[track].items[index]
      return it.type === 'video' ? { it, track, index } : undefined
    }
  }
  return undefined
}

/** A clip that plays its own file at its own speed, forwards. */
const playsStraight = ({ it }: { it: VideoItem }) => it.speed === 1 && !it.reverse && it.freezeAt === undefined && !it.smooth && !it.speedRamp?.length

// ---------- a whole export ----------

/** A stretch of an export made in one go: `count` frames from frame `from`. */
export type PassPiece = { from: number; count: number } & (
  | { kind: 'full' }
  | { kind: 'still'; pictures: PictureRun[] }
  | {
      kind: 'video'
      itemId: Id
      assetId: Id
      /** Seconds into the clip's file at the piece's first frame. */
      at: number
      /**
       * Frames to read before it and drop: 1 past the clip's first frame. HyperFrames reads a clip from its media
       * start, frame after frame, and ffmpeg's frame writer can show the first of them twice (a clip that starts
       * half a frame between two of its file's, in some files); read from a frame earlier, a piece's frames are then
       * the clip's own.
       */
      before: number
      covers: boolean
      fill: string
      /** Where the picture lies at each frame: one entry when it doesn't move. */
      rects: Array<{ x: number; y: number; w: number; h: number }>
      stages: Array<{ colour: PassColour } | { pictures: PictureRun[] }>
    }
)

/** A picture the browser draws, and for how many frames in a row it shows. -1: nothing is drawn there. */
export interface PictureRun {
  picture: number
  frames: number
}

/** One thing the browser draws once. `opaque`: the whole frame, over the canvas colour; otherwise on nothing. */
export interface PassPicture {
  layers: FrameLayer[]
  opaque: boolean
}

export interface ExportPasses {
  fps: number
  frames: number
  pieces: PassPiece[]
  pictures: PassPicture[]
  /** Frames the browser draws whole. */
  fullFrames: number
}

/** The time a frame stands for. A hair after its place, so a clip starting exactly there has started. */
export const frameTime = (n: number, fps: number) => n / fps + 1e-6

/** Longest piece: a small change later redoes little, and pieces are made side by side. */
export const PIECE_SECONDS = 10
/** A run of ffmpeg's frames shorter than this between the browser's frames isn't worth a piece of its own. */
const SHORT_RUN = 4

/** What a layer looks like, whatever else is on the timeline: its place in the stack is only an order. */
const pictureKey = (layers: FrameLayer[], opaque: boolean) => JSON.stringify([opaque, layers.map(({ z: _z, trackId: _t, ...l }) => l)])

/** Sort every frame of a project into the pieces an export is made of. */
export function exportPasses(p: Project, fps: number, frames: number, drawable?: (assetId: Id) => boolean): ExportPasses {
  const pictures: PassPicture[] = []
  const known = new Map<string, number>()
  const picture = (layers: FrameLayer[], opaque: boolean) => {
    const key = pictureKey(layers, opaque)
    let i = known.get(key)
    if (i === undefined) {
      i = pictures.push({ layers, opaque }) - 1
      known.set(key, i)
    }
    return i
  }
  // what is kept of a frame: an hour of video has over 100,000 of them
  interface Sorted {
    /** Frames go in one piece while this stays the same: the same clip, in the same colours, whatever is drawn over it. */
    like: string
    kind: FramePass['kind']
    video?: PassVideo
    /** Its changes of colour, with a place for a picture before, between and after them (-1: none). */
    stages?: Array<{ colour: PassColour } | number>
  }
  // words come and go over the same clip: every frame has the same places, so a gap between them starts no new piece
  const slots = (stages: PassStage[]) => {
    const out: NonNullable<Sorted['stages']> = [-1]
    for (const s of stages)
      if ('colour' in s) out.push({ colour: s.colour }, -1)
      else out[out.length - 1] = picture(s.layers, false)
    return out
  }
  const likes = new Map<string, string>()
  const same = (k: string) => likes.get(k) ?? (likes.set(k, k), k)
  const full: Sorted = { like: 'full', kind: 'full' }
  const sorted: Sorted[] = []
  for (let n = 0; n < frames; n++) {
    const f = framePass(p, frameTime(n, fps), drawable)
    if (f.kind === 'full') sorted.push(full)
    else if (f.kind === 'still') sorted.push({ like: 'still', kind: 'still', stages: [picture(f.layers, true)] })
    else
      sorted.push({
        like: same(JSON.stringify([f.video.itemId, f.video.covers, f.video.fill, f.stages.flatMap((s) => ('colour' in s ? [s.colour] : []))])),
        kind: 'video',
        video: f.video,
        stages: slots(f.stages),
      })
  }
  // a few frames between the browser's go with them
  for (let n = 0; n < frames; n++) {
    if (sorted[n] === full) continue
    let end = n
    while (end < frames && sorted[end] !== full) end++
    if (end - n < SHORT_RUN && (n > 0 || end < frames)) sorted.fill(full, n, end)
    n = end
  }

  const used = new Map<number, number>()
  const kept: PassPicture[] = []
  const show = (runs: PictureRun[], i: number) => {
    let at = i < 0 ? -1 : used.get(i)
    if (at === undefined) used.set(i, (at = kept.push(pictures[i]) - 1))
    const last = runs[runs.length - 1]
    if (last?.picture === at) last.frames++
    else runs.push({ picture: at, frames: 1 })
  }
  const longest = Math.max(1, Math.round(PIECE_SECONDS * fps))
  const pieces: PassPiece[] = []
  let like: string | undefined
  let fullFrames = 0
  for (let n = 0; n < frames; n++) {
    const f = sorted[n]
    let piece = pieces[pieces.length - 1]
    if (!piece || f.like !== like || (f.kind !== 'full' && piece.count >= longest)) {
      like = f.like
      if (f.kind === 'full') piece = { kind: 'full', from: n, count: 0 }
      else if (f.kind === 'still') piece = { kind: 'still', from: n, count: 0, pictures: [] }
      else {
        const v = f.video!
        piece = { kind: 'video', from: n, count: 0, itemId: v.itemId, assetId: v.assetId, ...sourceAt(p, v.itemId, n, fps), covers: v.covers, fill: v.fill, rects: [], stages: f.stages!.map((s) => (typeof s === 'number' ? { pictures: [] } : s)) }
      }
      pieces.push(piece)
    }
    piece.count++
    if (piece.kind === 'full') fullFrames++
    else if (piece.kind === 'still') show(piece.pictures, f.stages![0] as number)
    else {
      const { x, y, w, h } = f.video!
      piece.rects.push({ x, y, w, h })
      const into = piece.stages
      f.stages!.forEach((s, i) => {
        const to = into[i]
        if (typeof s === 'number' && 'pictures' in to) show(to.pictures, s)
      })
    }
  }
  const still = (rs: Array<{ x: number; y: number; w: number; h: number }>) => rs.every((r) => near(r.x, rs[0].x, 1e-3) && near(r.y, rs[0].y, 1e-3) && near(r.w, rs[0].w, 1e-3) && near(r.h, rs[0].h, 1e-3))
  for (const piece of pieces) {
    if (piece.kind !== 'video') continue
    if (still(piece.rects)) piece.rects.length = 1
    piece.stages = piece.stages.filter((s) => 'colour' in s || s.pictures.some((r) => r.picture >= 0))
  }
  return { fps, frames, pieces, pictures: kept, fullFrames }
}

/**
 * The clip's file time shown at frame `n`: the frame the browser's export picks. HyperFrames reads the clip's start
 * and media start as the page writes them (to the ten-thousandth), takes its frames every 1/fps from the media start,
 * and shows frame floor((t - start) × fps + 1e-9).
 */
function sourceAt(p: Project, itemId: Id, n: number, fps: number): { at: number; before: number } {
  const { track, index } = findVideo(p, itemId)!
  const tm = exportVideoTiming(p, track, index)
  const k = Math.max(0, Math.floor((n / fps - round(tm.from, 4)) * fps + 1e-9))
  return { at: round(tm.mediaStart, 4) + k / fps, before: k > 0 ? 1 : 0 }
}

// ---------- a colour change as a lookup table ----------

const LUMA = [0.213, 0.715, 0.072] as const

/** One CSS colour function on one pixel (0..1), as browsers work it out (Filter Effects, in sRGB). */
function cssColour(fn: string, v: number, [r, g, b]: [number, number, number]): [number, number, number] {
  const mat = (m: number[]): [number, number, number] => [m[0] * r + m[1] * g + m[2] * b, m[3] * r + m[4] * g + m[5] * b, m[6] * r + m[7] * g + m[8] * b]
  const [lr, lg, lb] = LUMA
  switch (fn) {
    case 'brightness':
      return [r * v, g * v, b * v]
    case 'contrast':
      return [r * v + 0.5 - v / 2, g * v + 0.5 - v / 2, b * v + 0.5 - v / 2]
    case 'saturate':
      return mat([lr + (1 - lr) * v, lg - lg * v, lb - lb * v, lr - lr * v, lg + (1 - lg) * v, lb - lb * v, lr - lr * v, lg - lg * v, lb + (1 - lb) * v])
    case 'grayscale': {
      const k = 1 - clamp(v, 0, 1)
      return mat([0.2126 + 0.7874 * k, 0.7152 - 0.7152 * k, 0.0722 - 0.0722 * k, 0.2126 - 0.2126 * k, 0.7152 + 0.2848 * k, 0.0722 - 0.0722 * k, 0.2126 - 0.2126 * k, 0.7152 - 0.7152 * k, 0.0722 + 0.9278 * k])
    }
    case 'sepia': {
      const k = 1 - clamp(v, 0, 1)
      return mat([0.393 + 0.607 * k, 0.769 - 0.769 * k, 0.189 - 0.189 * k, 0.349 - 0.349 * k, 0.686 + 0.314 * k, 0.168 - 0.168 * k, 0.272 - 0.272 * k, 0.534 - 0.534 * k, 0.131 + 0.869 * k])
    }
    case 'hue-rotate': {
      const a = (v * Math.PI) / 180
      const c = Math.cos(a)
      const s = Math.sin(a)
      return mat([
        lr + c * (1 - lr) - s * lr, lg - c * lg - s * lg, lb - c * lb + s * (1 - lb),
        lr - c * lr + s * 0.143, lg + c * (1 - lg) + s * 0.14, lb - c * lb - s * 0.283,
        lr - c * lr - s * (1 - lr), lg - c * lg + s * lg, lb + c * (1 - lb) + s * lb,
      ])
    }
    default:
      return [r, g, b]
  }
}

/** One pixel (0..1) through a colour change. */
export function colourPixel(c: PassColour, px: [number, number, number], luts?: Project['luts']): [number, number, number] {
  let v: [number, number, number] = [px[0] * 255, px[1] * 255, px[2] * 255]
  for (const g of c.grades ?? []) v = gradePixel(prepareGrade(g.grade, luts), g.mix, ...v).map((x) => clamp(x, 0, 255)) as typeof v
  let out: [number, number, number] = [v[0] / 255, v[1] / 255, v[2] / 255]
  for (const f of colourFunctions(c.css) ?? []) out = cssColour(f.fn, f.v, out).map((x) => clamp(x, 0, 1)) as typeof out
  return out.map((x, i) => clamp(px[i] + (x - px[i]) * c.mix, 0, 1)) as typeof out
}

/** The colour change as a .cube file (red changes fastest), the way ffmpeg's lut3d reads it. */
export function colourCube(c: PassColour, luts?: Project['luts'], size = 65): string {
  const lines = [`LUT_3D_SIZE ${size}`]
  for (let b = 0; b < size; b++)
    for (let g = 0; g < size; g++)
      for (let r = 0; r < size; r++)
        lines.push(
          colourPixel(c, [r / (size - 1), g / (size - 1), b / (size - 1)], luts)
            .map((x) => x.toFixed(5))
            .join(' '),
        )
  return lines.join('\n') + '\n'
}

/** Whether every look file a colour names is in the project (a missing one draws ungraded, as in the browser). */
export const lutsReadable = (c: PassColour, luts?: Project['luts']) => (c.grades ?? []).every((g) => !g.grade.lut || !luts?.[g.grade.lut.id] || !!decodeLut(luts[g.grade.lut.id]))
