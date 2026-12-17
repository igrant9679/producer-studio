// Ready to post, part 8b: three thumbnails for an export, checked at the size people see them.
//
// The designs are drawn by fixed code on the server (apps/server/src/render/thumbnail.ts); this file holds what the
// server and the browser share: the sizes, the moments offered as frames, the words' checks, and the check of a drawn
// thumbnail. The drawing paints each design four times: the thumbnail itself, then just its words, just the person, and
// everything that is put over the picture (words, logo, bars), each white on black. Those layers, shrunk to the width a
// thumbnail has in a list, are what the check measures: real pixels at the real size, not boxes on paper (a layout can
// sit "inside the box" and still be unreadable at 170 pixels wide).
import { beatCandidates, type BeatLine } from './beats'
import { headFromMask } from './follow'
import { numbersNotSaid } from './postWords'

export type ThumbDesign = 'cutout' | 'brand' | 'headline'
export const THUMB_DESIGNS: ThumbDesign[] = ['cutout', 'brand', 'headline']
export const THUMB_DESIGN_NAMES: Record<ThumbDesign, string> = { cutout: 'You, cut out', brand: 'Brand', headline: 'Headline' }
export const THUMB_DESIGN_ABOUT: Record<ThumbDesign, string> = {
  cutout: 'You, cut out of the frame, large on one side with an outline, over your brand colour, with the words beside you.',
  brand: 'The frame itself, with a fade on the side away from your face, the words and your logo.',
  headline: 'The words huge over a bold colour, with you small at the edge.',
}

/** Landscape for YouTube; portrait (a short) for Shorts, Reels and TikTok, whose covers are 9:16. */
export type ThumbShape = 'landscape' | 'portrait'
export const thumbShape = (width: number, height: number): ThumbShape => (height > width ? 'portrait' : 'landscape')
/** YouTube's thumbnail size, and a short's cover. */
export const THUMB_SIZES: Record<ThumbShape, { width: number; height: number }> = { landscape: { width: 1280, height: 720 }, portrait: { width: 1080, height: 1920 } }
/** YouTube takes a thumbnail of at most 2 MB. */
export const THUMB_MAX_BYTES = 2 * 1024 * 1024
/** How wide a thumbnail is in a list: YouTube's search and suggestions on a phone, and a profile grid's tile. */
export const THUMB_LIST_WIDTH: Record<ThumbShape, number> = { landscape: 170, portrait: 120 }
/**
 * The checks' bars, at list size: each line of words at least `minLine` pixels tall; the words against what is right
 * around them at least `minContrast`:1 (what web pages must have for large text, WCAG 2 AA); at most `faceShare` of
 * the face covered by words.
 */
export const THUMB_CHECK = { minLine: 8, minContrast: 3, faceShare: 0.04 }
/** Frames offered to pick from. */
export const THUMB_FRAMES = 6
/** The thumbnail's words: two to five, short. */
export const THUMB_WORDS = { min: 2, max: 5, chars: 32 }
/** Roughly what one AI picture costs on the space's picture key, in US cents (list prices, 11 Dec 2026). */
export const THUMB_PICTURE_CENTS: Record<'openai' | 'gemini', number> = { openai: 6, gemini: 4 }
/** The layers the drawing paints for each design, in order. */
export const THUMB_LAYERS = ['full', 'words', 'person', 'marks'] as const

export interface ThumbFrame {
  /** Seconds into the export. */
  at: number
  /** Why this moment: what is said there, or "part way through". */
  why: string
}

const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s)
const KIND_WHY = { stat: 'A number', list: 'A list', compare: 'A comparison' } as const

/**
 * The moments offered as frames: where the transcript has a number, a list or a comparison (the beat map's moments,
 * when something is being shown with the hands and face), a little after the line starts; then evenly through the
 * video until there are six. Never in the first half second or the last moments, never two within a few seconds.
 */
export function thumbFrameTimes(lines: BeatLine[], duration: number, n = THUMB_FRAMES): ThumbFrame[] {
  if (!(duration > 0)) return []
  const lo = Math.min(0.5, duration / 4)
  const hi = Math.max(lo, duration - Math.min(0.5, duration / 4))
  const clamp = (t: number) => Math.round(Math.min(hi, Math.max(lo, t)) * 100) / 100
  const apart = Math.max(Math.min(3, duration / (n * 2)), duration / (n * 4))
  const out: ThumbFrame[] = []
  const add = (at: number, why: string) => {
    const t = clamp(at)
    if (out.length < n && !out.some((f) => Math.abs(f.at - t) < apart)) out.push({ at: t, why })
  }
  for (const c of beatCandidates(lines)) {
    const l = lines[c.from]
    if (!l) continue
    add(l.start + Math.min(0.6, (l.end - l.start) / 2), `${KIND_WHY[c.kind]}: “${cut(l.text.trim(), 60)}”`)
  }
  for (let k = 0; out.length < n && k < n * 4; k++) {
    // 1/2, 1/4, 3/4, 1/8, 3/8 … of the way through
    const d = 2 ** Math.floor(Math.log2(k + 1) + 1)
    const i = 2 * (k + 1 - d / 2) + 1
    add((duration * i) / d, 'Part way through')
  }
  return out.sort((a, b) => a.at - b.at)
}

/** The words as the thumbnail shows them: no quotes, hashtags or ending full stop, single spaces, at most five words. */
export function cleanThumbWords(s: string): string {
  const words = s
    .replace(/[“”"«»]/g, '')
    .replace(/(^|\s)#(?=\S)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.;,:]+$/, '')
    .split(' ')
    .filter(Boolean)
  return cut(words.slice(0, THUMB_WORDS.max).join(' '), THUMB_WORDS.chars)
}

const SMALL = new Set(['a', 'an', 'and', 'the', 'of', 'to', 'in', 'on', 'for', 'is', 'it', 'you', 'your', 'my', 'i', 'we', 'this', 'that', 'with', 'how', 'what', 'why', 'are', 'be', 'at', 'or', 'by'])
const content = (s: string) =>
  s
    .toLowerCase()
    .replace(/[’']/g, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w && !SMALL.has(w))

/** What is wrong with the words, if anything: how many there are, whether they only repeat the title, numbers not said. */
export function thumbWordsProblems(words: string, title: string, said?: string): string[] {
  const out: string[] = []
  const n = words.trim().split(/\s+/).filter(Boolean).length
  if (n < THUMB_WORDS.min || n > THUMB_WORDS.max) out.push(`Use two to five words (these are ${n}).`)
  const mine = content(words)
  const theirs = new Set(content(title))
  if (mine.length && theirs.size && mine.every((w) => theirs.has(w))) out.push('These words only repeat the title. A thumbnail works better when it adds to it.')
  if (said !== undefined) for (const x of numbersNotSaid(words, said)) out.push(`${x} isn’t said in the video. Check it before posting.`)
  return out
}

// ---------- the check of a drawn thumbnail ----------

/** The layers at list size: `full` is RGB (3 bytes a pixel); the others are one byte a pixel, 255 where it is drawn. */
export interface ThumbLayers {
  w: number
  h: number
  full: ArrayLike<number>
  words: ArrayLike<number>
  person: ArrayLike<number>
  marks: ArrayLike<number>
}

export type ThumbProblemKind = 'empty' | 'small' | 'contrast' | 'face' | 'corner' | 'crop'

export interface ThumbProblem {
  kind: ThumbProblemKind
  text: string
}

export interface ThumbCheck {
  /** Width it was measured at. */
  listWidth: number
  /** Each line of words' height at that size, top to bottom. */
  lines: number[]
  /** The words against what is right around them (10th percentile: nine-tenths of the edge at least this), or null with no words to measure. */
  contrast: number | null
  /** The share of the face the words cover (0 with nobody found). */
  face: number
  problems: ThumbProblem[]
}

/** WCAG relative luminance of an sRGB colour (0..255 each). */
export function luminance(r: number, g: number, b: number): number {
  const ch = (v: number) => {
    const c = v / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b)
}

export const lumContrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)

/** A #rgb or #rrggbb colour as numbers (black for anything else). */
export function hexRgb(hex: string): [number, number, number] {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim())
  if (!m) return [0, 0, 0]
  const s = m[1].length === 3 ? m[1].replace(/./g, (c) => c + c) : m[1]
  return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)]
}

/** White or near-black, whichever stands out more on `bg`. */
export function inkOn(bg: string): '#ffffff' | '#111111' {
  const l = luminance(...hexRgb(bg))
  return lumContrast(1, l) >= lumContrast(luminance(17, 17, 17), l) ? '#ffffff' : '#111111'
}

const ON = 128

/** Rows of words: runs of rows with words in them (a one-row gap doesn't split a line), the faint specks left out. */
export function inkRows(mask: ArrayLike<number>, w: number, h: number): Array<{ top: number; bottom: number }> {
  const rows = new Array<number>(h).fill(0)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (mask[y * w + x] >= ON) rows[y]++
  const runs: Array<{ top: number; bottom: number; ink: number }> = []
  for (let y = 0; y < h; y++) {
    if (!rows[y]) continue
    const last = runs[runs.length - 1]
    if (last && y - last.bottom <= 2) {
      last.bottom = y
      last.ink += rows[y]
    } else runs.push({ top: y, bottom: y, ink: rows[y] })
  }
  return runs.filter((r) => r.ink >= 3).map(({ top, bottom }) => ({ top, bottom }))
}

/** The head's box in a person mask (pixels), or null with nobody there: the band under their top edge, a head wide. */
export function headBox(mask: ArrayLike<number>, w: number, h: number): { x0: number; y0: number; x1: number; y1: number } | null {
  const head = headFromMask(mask, w, h, 255)
  if (!head) return null
  const minRow = Math.max(2, w * 0.02)
  const rows = (y: number) => {
    let n = 0
    for (let x = 0; x < w; x++) if (mask[y * w + x] >= ON) n++
    return n
  }
  let top = 0
  while (top < h && rows(top) < minRow) top++
  let bottom = h - 1
  while (bottom > top && rows(bottom) < minRow) bottom--
  const band = Math.max(Math.round(h * 0.12), Math.round((bottom - top + 1) * 0.3))
  const cx = head.x * w
  const half = band * 0.42
  return { x0: Math.max(0, Math.floor(cx - half)), y0: top, x1: Math.min(w - 1, Math.ceil(cx + half)), y1: Math.min(h - 1, top + band) }
}

const pct = (xs: number[], p: number) => {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.max(0, Math.floor(p * s.length)))]
}
const fixed = (v: number) => Math.round(v * 10) / 10

/**
 * The words against what is right around them: the glyphs' colour against the ring of pixels just outside them (an
 * outline or shadow counts, as it does to the eye), the 10th percentile (nine-tenths of the edge at least this); null
 * with no words. `full` is RGB, `words` one byte a pixel.
 */
export function wordsContrast(full: ArrayLike<number>, words: ArrayLike<number>, w: number, h: number): number | null {
  const lum = (i: number) => luminance(full[i * 3], full[i * 3 + 1], full[i * 3 + 2])
  let core: number[] = []
  for (const bar of [200, ON]) {
    core = []
    for (let i = 0; i < w * h; i++) if (words[i] >= bar) core.push(lum(i))
    if (core.length >= 4) break
  }
  const ring: number[] = []
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (words[y * w + x] >= 64) continue
      let near = false
      for (let dy = -1; dy <= 1 && !near; dy++)
        for (let dx = -1; dx <= 1 && !near; dx++) {
          const yy = y + dy
          const xx = x + dx
          if (yy >= 0 && yy < h && xx >= 0 && xx < w && words[yy * w + xx] >= 64) near = true
        }
      if (near) ring.push(lum(y * w + x))
    }
  const text = core.length ? pct(core, 0.5) : null
  return text === null || !ring.length ? null : fixed(pct(ring.map((r) => lumContrast(text, r)), 0.1))
}

/**
 * The four checks of one drawn thumbnail at list size: the words tall enough to read, standing out from what is right
 * around them, off the face, and nothing where the platform prints over it (YouTube's length in the bottom-right; a
 * grid's view count along a cover's bottom). A cover's words must also stay in its middle 3:4, which Instagram's
 * profile grid shows.
 */
export function checkThumbnail(l: ThumbLayers, shape: ThumbShape): ThumbCheck {
  const { w, h } = l
  const problems: ThumbProblem[] = []
  const lines = inkRows(l.words, w, h)
  const heights = lines.map((r) => r.bottom - r.top + 1)
  const contrast = wordsContrast(l.full, l.words, w, h)
  if (!lines.length) problems.push({ kind: 'empty', text: 'The words didn’t come out in the picture.' })
  else {
    const least = Math.min(...heights)
    if (least < THUMB_CHECK.minLine)
      problems.push({ kind: 'small', text: `The words are too small to read in a list: ${least} px tall at ${w} px wide (at least ${THUMB_CHECK.minLine}).` })
    if (contrast !== null && contrast < THUMB_CHECK.minContrast)
      problems.push({ kind: 'contrast', text: `The words don’t stand out enough from what is behind them (${contrast}:1; at least ${THUMB_CHECK.minContrast}:1).` })
  }
  // the face
  let face = 0
  const box = headBox(l.person, w, h)
  if (box) {
    let covered = 0
    for (let y = box.y0; y <= box.y1; y++) for (let x = box.x0; x <= box.x1; x++) if (l.words[y * w + x] >= ON) covered++
    face = Math.round((covered / ((box.x1 - box.x0 + 1) * (box.y1 - box.y0 + 1))) * 1000) / 1000
    if (face > THUMB_CHECK.faceShare) problems.push({ kind: 'face', text: 'The words cover your face.' })
  }
  // where the platform prints over the picture
  const count = (m: ArrayLike<number>, x0: number, y0: number) => {
    let n = 0
    for (let y = Math.floor(y0); y < h; y++) for (let x = Math.floor(x0); x < w; x++) if (m[y * w + x] >= ON) n++
    return n
  }
  if (shape === 'landscape') {
    if (count(l.marks, w * 0.76, h * 0.82) >= 2) problems.push({ kind: 'corner', text: 'Something sits in the bottom-right corner, where YouTube shows the video’s length.' })
  } else {
    if (count(l.marks, 0, h * 0.9) >= 2) problems.push({ kind: 'corner', text: 'Something sits along the bottom, where TikTok and Instagram show the number of views.' })
    const outside = lines.some((r) => r.top < h * 0.125 || r.bottom > h * 0.875)
    if (outside) problems.push({ kind: 'crop', text: 'The words go outside the middle of the cover, which Instagram’s grid cuts to 3:4.' })
  }
  return { listWidth: w, lines: heights, contrast, face, problems }
}

// ---------- what is kept on the export ----------

export interface ThumbDesignResult {
  design: ThumbDesign
  check: ThumbCheck
  /** The JPG's size in bytes (under THUMB_MAX_BYTES). */
  bytes: number
}

export interface ExportThumbs {
  shape: ThumbShape
  width: number
  height: number
  frames: ThumbFrame[]
  /** The frame the designs use. */
  frameAt: number
  words: string
  /** The AI's choices of words (empty when they were the person's own or the title's). */
  wordOptions: string[]
  wordsBy: 'ai' | 'person' | 'title'
  /** What is wrong with the words, if anything (shown; they are drawn anyway). */
  wordProblems: string[]
  /** An AI picture behind the cut-out, and whose key made it. */
  background?: { provider: string }
  /** Someone was found in the frame (no cut-out without them). */
  person: boolean
  designs: ThumbDesignResult[]
  /** The one made the export's thumbnail and share poster. */
  chosen?: ThumbDesign
  note?: string
  /** How many of the space's rules the AI was given for the words. */
  rules?: number
  madeAt: number
}

/** The designs that pass every check, in order. */
export const passingDesigns = (t: Pick<ExportThumbs, 'designs'>) => t.designs.filter((d) => !d.check.problems.length).map((d) => d.design)
