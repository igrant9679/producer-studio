// "Memory", part 4b: the graphics library for the space. Every graphic a person puts over their footage is kept (its
// kind and words, or its picture; how it was laid out; the video it came from). The next time a video needs one like
// it, Producer offers the saved one first: matched by code (the same kind and the same words, or a picture of the same
// thing), or picked by the graphics plan's AI from the space's most used ones. A saved picture is reused for free
// instead of drawn again; a card is only data, so it is drawn in the brand's current colours wherever it goes. Pure:
// the server keeps the graphics (migration v24, space_graphics).
import type { Asset } from './types'
import { type Beat, type BeatGraphic, type GraphicLayout, type GraphicSide, layoutsFor, websiteLabel } from './beats'

/** A saved picture: its animation (a transparent video of the space), the still it was judged by, its length. */
export interface SavedPicture {
  assetId: string
  /** One frame of the drawing (a data: URL), for the library and the stills. */
  still: string
  /** The length its animation was rendered at (seconds). */
  rendered: number
  /** The animation, when it is still in the space (filled in by the server when it lists the graphics). */
  asset?: Asset
  /** Whether the server kept the drawing, so it can be rendered again at another length for free. */
  canRender?: boolean
}

export interface SavedGraphicFrom {
  projectId?: string
  projectName?: string
}

export interface SavedGraphic {
  id: string
  /** What the library calls it (the graphic in a few words, until someone renames it). */
  name: string
  graphic: BeatGraphic
  /** How it was laid out when it was put on. */
  layout?: GraphicLayout
  picture?: SavedPicture
  from?: SavedGraphicFrom
  /** How many times it has been put on (the first time included). */
  uses: number
  lastUsedAt: number
  createdBy: string
  /** Filled in by the server when it lists the graphics. */
  createdByName?: string
  createdAt: number
}

/** GET /api/workspaces/:id/graphics */
export interface SpaceGraphicsList {
  graphics: SavedGraphic[]
  /** Whether the person asking may put graphics on and keep them (an editor or owner). */
  canAdd: boolean
}

/** One graphic put on, sent to be kept (POST /api/workspaces/:id/graphics/keep). */
export interface KeepGraphic {
  graphic: BeatGraphic
  layout?: GraphicLayout
  /** The saved graphic it came from: counted as a use, not kept again. */
  library?: string
  /** A picture: its animation and still, and the job that drew it (the server keeps the drawing from there). */
  picture?: { assetId: string; still: string; rendered: number; stillJobId?: string }
}

export interface KeepResult {
  /** New graphics in the library. */
  added: number
  /** Graphics already there, counted as used again. */
  used: number
  /** Graphics not kept because the library is full. */
  full: number
}

/** A space keeps up to this many graphics; the graphics plan's AI is shown the most used of them. */
export const SAVED_GRAPHICS_MAX = 500
export const SAVED_OFFERED = 40

const norm = (s: string | undefined) =>
  (s ?? '')
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^\p{L}\p{N}%$×.]+/gu, ' ')
    .replace(/(^|\s)\.+|\.+(\s|$)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

/**
 * What makes two graphics the same, for matching and for keeping one copy: the kind and the words once case and
 * punctuation are set aside (a term by its words alone, whatever its second line); a picture by what it shows.
 */
export function graphicKey(g: BeatGraphic): string {
  switch (g.kind) {
    case 'stat':
      return `stat:${norm(g.value)}|${norm(g.label)}`
    case 'list':
      return `list:${norm(g.title)}|${g.items.map(norm).join('|')}`
    case 'compare':
      return `compare:${[g.left, g.right].map((s) => `${norm(s.title)}>${s.points.map(norm).join('|')}`).join('/')}`
    case 'bars':
      return `bars:${norm(g.title)}|${g.items.map((b) => `${norm(b.label)}=${b.value}`).join('|')}|${norm(g.unit)}`
    case 'timeline':
      return `timeline:${norm(g.title)}|${g.items.map((i) => `${norm(i.label)}~${norm(i.detail)}`).join('|')}`
    case 'term':
      return `term:${norm(g.text)}`
    case 'picture':
      return `picture:${norm(g.description)}`
    case 'website':
      return `website:${norm(g.url)}`
    case 'cutaway':
      return `cutaway:${norm(g.search)}`
  }
}

/** A graphic in a few words (the beat map, the library). */
export function graphicSummary(g: BeatGraphic): string {
  switch (g.kind) {
    case 'stat':
      return `${g.value} ${g.label}`.trim()
    case 'list':
      return `${g.title ? `${g.title}: ` : ''}${g.items.join(' · ')}`
    case 'compare':
      return `${g.left.title} / ${g.right.title}`
    case 'bars':
      return `${g.title ? `${g.title}: ` : ''}${g.items.map((b) => `${b.label} ${b.value}${g.unit ?? ''}`).join(' · ')}`
    case 'timeline':
      return `${g.title ? `${g.title}: ` : ''}${g.items.map((i) => i.label).join(' → ')}`
    case 'term':
      return g.sub ? `${g.text} (${g.sub})` : g.text
    case 'picture':
      return g.description
    case 'website':
      return websiteLabel(g.url)
    case 'cutaway':
      return g.search
  }
}

/** The name a graphic gets in the library until someone renames it. */
export function savedName(g: BeatGraphic): string {
  return graphicSummary(g).replace(/\s+/g, ' ').trim().slice(0, 80) || g.kind
}

/** A saved graphic that can be used as it is: a picture only while its animation is still in the space. */
export function savedUsable(s: SavedGraphic): boolean {
  return s.graphic.kind !== 'picture' || !!s.picture?.asset
}

/** The library in the order it is offered: most used first, then the most recently used. */
export function rankSaved(list: SavedGraphic[]): SavedGraphic[] {
  return [...list].sort((a, b) => b.uses - a.uses || b.lastUsedAt - a.lastUsedAt || a.id.localeCompare(b.id))
}

/** The library filtered by what was typed (its name, kind or words). */
export function searchSaved(list: SavedGraphic[], q: string): SavedGraphic[] {
  const want = norm(q)
  if (!want) return list
  return list.filter((s) => norm(`${s.name} ${s.graphic.kind} ${graphicSummary(s.graphic)}`).includes(want))
}

/**
 * The saved graphic for each moment, by code (free): the same kind and words, or a picture of the same thing. The
 * most used of several the same; a picture only while its animation is still there. Moments already from the library
 * are left as they are.
 */
export function matchSaved(beats: Beat[], saved: SavedGraphic[]): Map<string, SavedGraphic> {
  const byKey = new Map<string, SavedGraphic>()
  for (const s of rankSaved(saved)) {
    if (!savedUsable(s)) continue
    const k = graphicKey(s.graphic)
    if (!byKey.has(k)) byKey.set(k, s)
  }
  const out = new Map<string, SavedGraphic>()
  for (const b of beats) {
    if (b.library) continue
    const s = byKey.get(graphicKey(b.graphic))
    if (s) out.set(b.id, s)
  }
  return out
}

const significant = (s: string) => norm(s).split(' ').filter((w) => w.length > 2 || /\d/.test(w))

/** The words a graphic shows, for checking it against what is said. */
function shownWords(g: BeatGraphic): string[] {
  switch (g.kind) {
    case 'stat':
      return [g.label]
    case 'list':
      return g.items
    case 'compare':
      return [g.left.title, g.right.title, ...g.left.points, ...g.right.points]
    case 'bars':
      return g.items.map((b) => b.label)
    case 'timeline':
      return g.items.map((i) => i.label)
    case 'term':
      return [g.text]
    case 'picture':
      return [g.description]
    case 'website':
    case 'cutaway':
      return []
  }
}

/**
 * Whether a saved graphic the AI picked fits what is said at that moment: a number only when that number is said, and
 * most of its words (a picture: some of them) heard there. A pick that doesn't fit is not reused.
 */
export function savedFits(g: BeatGraphic, said: string): boolean {
  const heard = new Set(significant(said))
  if (g.kind === 'stat') {
    const digits = g.value.replace(/[^\d.]/g, '').replace(/\.$/, '')
    if (!digits || !norm(said).replace(/,/g, '').includes(digits)) return false
  }
  const ws = [...new Set(shownWords(g).flatMap(significant))]
  if (!ws.length) return g.kind === 'stat'
  const share = ws.filter((w) => heard.has(w)).length / ws.length
  return share >= (g.kind === 'picture' ? 0.3 : 0.6)
}

/**
 * A moment given a saved graphic: its words (or picture) from the library, the moment's own timing, the layout it was
 * put on with when the moment has none. A picture from the library comes drawn (its still, its animation) and on,
 * since it costs nothing. What the moment had before is kept, for "Make a new one".
 */
export function fromSaved(b: Beat, s: SavedGraphic): Beat {
  const picture = s.graphic.kind === 'picture' && s.picture
  const layout = b.layout ?? s.layout
  const next: Beat = {
    ...b,
    graphic: s.graphic,
    library: { id: s.id, savedAt: s.createdAt },
    replaced: b.library ? b.replaced : b.graphic,
    ...(layout && layoutsFor(s.graphic).includes(layout) ? { layout } : { layout: undefined }),
    ...(picture ? { on: true } : {}),
  }
  // `saved` only when the library kept the drawing: then it can be rendered again at another length, for free
  if (picture && s.graphic.kind === 'picture') next.drawing = { jobId: '', still: s.picture!.still, description: s.graphic.description, asset: s.picture!.asset, rendered: s.picture!.rendered, ...(s.picture!.canRender ? { saved: s.id } : {}) }
  else delete next.drawing
  if (!next.layout) delete next.layout
  return next
}

/** "Make a new one": the moment back to what it had before the library's graphic, to be drawn anew. */
export function unSaved(b: Beat): Beat {
  if (!b.library) return b
  const { library: _l, replaced, drawing, ...rest } = b
  const back: Beat = { ...rest, graphic: replaced ?? b.graphic }
  // a drawing from the library has no job of its own; one drawn for this moment does
  if (drawing?.jobId) back.drawing = drawing
  if (back.graphic.kind === 'picture' && b.from === 'ai') back.on = false
  return back
}

/** The moments with the library's graphics offered first (by code). */
export function offerSaved(beats: Beat[], saved: SavedGraphic[]): Beat[] {
  const m = matchSaved(beats, saved)
  return beats.map((b) => (m.has(b.id) ? fromSaved(b, m.get(b.id)!) : b))
}

/**
 * A saved graphic put on at a moment in the editor (the Graphics tab): on screen from `at` for about four seconds, a
 * picture for the length it was rendered at (no words to time it to, so it is shown for its own length).
 */
export function libraryBeat(s: SavedGraphic, at: number, side: GraphicSide = 'right'): Beat {
  const start = Math.max(0, at) + 0.2
  const seconds = s.graphic.kind === 'picture' && s.picture ? Math.max(2, s.picture.rendered) : s.graphic.kind === 'stat' || s.graphic.kind === 'term' ? 4 : 6
  const b: Beat = { id: `lib-${s.id}-${Math.round(at * 1000)}`, start, end: start + seconds - 1.7, graphic: s.graphic, why: 'from your library', on: true, from: 'person', side }
  return fromSaved(b, s)
}
