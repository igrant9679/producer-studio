// "A finish check" (roadmap step 3, part 3a; plans/finish-check.md on the reports branch). After an export, the
// faults a finished video can have, each at its second, with a fix for that second only:
//
// - checkProject: what the timeline itself shows, by code and free: a flash of black (a gap of a few frames, a sliver
//   of a clip), a cut inside a word (heard as a click), captions too fast to read or saying what isn't said, text
//   off the frame or under a platform's buttons, letters no font can draw, a graphic over the face, a caption over a
//   graphic, a scene that stands in with text for a picture or clip that wasn't made.
// - clippedJoins (joins.ts, step 14): what the speech model heard at each cut of the finished video.
// - fileFindings: what ffmpeg found in the exported file (black or frozen picture, missing sound, clipping, loudness),
//   kept only where the timeline doesn't explain it (a fade to black, a freeze frame, a pause in the speech).
// - lookFindings (part 3b): what the space's AI saw on contact sheets of the export's frames, for what code can't
//   judge (text that can't be read over the picture, a word misspelt on screen, a picture that looks broken, a jump in
//   colour between clips); priced (lookPrice) and asked for per check.
//
// Every fix is an ordinary edit (a trim, a caption kept up longer, a title moved inside), and applyFixes makes the
// ticked ones in one go, so the editor commits them as one Undo. Times on a finding are timeline seconds; an export of
// part of the timeline is shifted by its range (exportTime).
import type { ExportRequest } from './api'
import { captionsCut, captionsInsert } from './captionLines'
import { retimeCaption, setCaptionText } from './captions'
import { evaluate } from './evaluate'
import { COVER_LIMIT, type Framing, faceCovered } from './framing'
import { glyphReport } from './glyphs'
import { deleteItems, findItem, itemEnd, itemWords, projectDuration, trimItem, updateItem, updateTrack } from './ops'
import { type SafeBox, verticalSafeRect } from './safeZones'
import { estimateCost } from './usage'
import { sourceRange } from './speed'
import type { CaptionItem, FrameLayer, Item, Project, TextItem, Track, TranscriptWord } from './types'
import { round } from './util'

export type FindingKind =
  | 'flash-gap'
  | 'flash-sliver'
  | 'cut-mid-word'
  | 'caption-fast'
  | 'caption-words'
  | 'text-outside'
  | 'text-unsafe'
  | 'caption-unsafe'
  | 'missing-glyph'
  | 'face-covered'
  | 'caption-over-graphic'
  | 'stand-in'
  | 'black'
  | 'freeze'
  | 'silence'
  | 'clipping'
  | 'loudness'
  | 'join-clipped'
  | 'look-unreadable'
  | 'look-spelling'
  | 'look-picture'
  | 'look-colour'
  | 'look-other'

/** One edit a fix makes; a fix's ops run in order. */
export type FixOp =
  | { type: 'trim'; itemId: string; edge: 'start' | 'end'; t: number }
  /** Gives a cut more room: this much of what was cut away at that edge comes back. */
  | { type: 'room'; itemId: string; edge: 'start' | 'end'; by: number }
  | { type: 'delete'; itemIds: string[] }
  | { type: 'caption-time'; itemId: string; start: number; end: number }
  | { type: 'move'; moves: Array<{ itemId: string; x: number; y: number; scale?: number }> }
  | { type: 'caption-place'; trackId: string; position: number }
  /** Captions are drawn centred: a narrower box keeps them off a side. */
  | { type: 'caption-width'; trackId: string; boxWidth: number }
  | { type: 'text'; itemId: string; text: string }
  | { type: 'caption-text'; itemId: string; text: string }

export interface FindingFix {
  /** What it does, in a few words ("Close the gap"). */
  label: string
  ops: FixOp[]
}

export interface Finding {
  /** Stable for the same fault (its kind, its items and its second), so a tick survives the list being worked out again. */
  id: string
  kind: FindingKind
  /** Found on the timeline, in the exported file, or by the AI looking at the export's frames. */
  from: 'project' | 'file' | 'look'
  /** Timeline seconds where it is (Show me goes there); absent when it has no one place (the loudness of the whole). */
  t?: number
  until?: number
  /** What is wrong, in plain words. */
  what: string
  /** A fault, or something worth a look (the code can't be sure). */
  sure: 'fault' | 'check'
  itemIds?: string[]
  /** A join that sounds clipped: whose edge, where its recording is cut, and the word (core joins.ts). */
  join?: { itemId: string; side: 'start' | 'end'; src: number; word: string }
  /** An edit of the timeline at that second. */
  fix?: FindingFix
  /** Fixed by exporting again, with these settings changed (or as it was: {}). */
  reexport?: Pick<ExportRequest, 'loudness'>
}

export interface CheckOptions {
  /** Only this part of the timeline (an export of In to out or a selection). */
  range?: { from: number; to: number }
  /** A vertical export for TikTok, Reels and Shorts: text is checked against what their buttons leave clear. `true`:
   * the export was made with that preset (a fault); 'guess': the project is vertical (worth a look). */
  vertical?: true | 'guess'
  /** Where the person is in each recording (asset id → its framing, kept on the asset by graphics over footage). */
  framing?: Record<string, Framing | null | undefined>
}

/** Fewest letters a second a caption can be read at, and the shortest time a line can be up. */
export const CAPTION_CPS = 20
export const CAPTION_MIN = 0.7
/** A gap or a clip of up to this many frames is a flash. */
export const FLASH_GAP_FRAMES = 5
export const FLASH_CLIP_FRAMES = 3

const VISUAL_KINDS = new Set(['video'])
const isBlack = (c: string | undefined) => !c || /^(#0{3}|#0{6}|black)$/i.test(c.trim())
const clock = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`
const quote = (s: string, n = 32) => {
  const one = s.replace(/\s+/g, ' ').trim()
  return `“${one.length > n ? `${one.slice(0, n - 1).trimEnd()}…` : one}”`
}
const secs = (s: number) => `${s < 1 ? s.toFixed(2) : s.toFixed(1)} s`
const fid = (kind: FindingKind, key: string, t?: number) => `${kind}:${key}:${t === undefined ? '' : round(t, 1)}`

/** A finding's second in the exported file (an export of part of the timeline starts at its `from`). */
export function exportTime(f: Pick<Finding, 't'>, range?: { from: number; to: number }): number | undefined {
  return f.t === undefined ? undefined : round(Math.max(0, f.t - (range?.from ?? 0)), 3)
}

// ---------- the project, by code ----------

/** Every fault the timeline shows, in time order, each with a fix when one is safe (and really changes something). */
export function checkProject(p: Project, o: CheckOptions = {}): Finding[] {
  const out: Finding[] = [
    ...flashes(p),
    ...cutsInWords(p),
    ...fastCaptions(p),
    ...captionWords(p),
    ...textPlacement(p, o),
    ...missingGlyphs(p),
    ...facesCovered(p, o.framing ?? {}),
    ...captionsOverGraphics(p),
    ...standIns(p),
  ]
  const r = o.range
  const kept = r ? out.filter((f) => f.t === undefined || (f.t >= r.from - 0.05 && f.t <= r.to + 0.05)) : out
  // a fix that changes nothing (a locked clip, no room) isn't offered
  for (const f of kept) if (f.fix && applyFixes(p, [f]) === p) f.fix = undefined
  return kept.sort((a, b) => (a.t ?? Infinity) - (b.t ?? Infinity))
}

/** Make the fixes of these findings, latest second first (a trim on the main track moves what comes after it). */
export function applyFixes(p0: Project, findings: Array<Pick<Finding, 'fix' | 't'>>): Project {
  let p = p0
  const todo = findings.filter((f) => f.fix).sort((a, b) => (b.t ?? 0) - (a.t ?? 0))
  for (const f of todo) for (const op of f.fix!.ops) p = applyOp(p, op)
  return p
}

/** A trim, and the captions with it: on the main track what follows moves, so its captions do too. */
function trimWithCaptions(p: Project, itemId: string, edge: 'start' | 'end', t: number): Project {
  const before = findItem(p, itemId)
  const q = trimItem(p, itemId, edge, t)
  const after = findItem(q, itemId)
  if (q === p || !before?.track.main || !after) return q
  const by = after.item.duration - before.item.duration
  const at = edge === 'start' ? before.item.start : itemEnd(before.item)
  // trimItem made `q`, so it may be changed here
  if (by > 0) captionsInsert(q, at, by, [])
  else if (edge === 'start') captionsCut(q, at, at - by)
  else captionsCut(q, at + by, at)
  return q
}

function applyOp(p: Project, op: FixOp): Project {
  switch (op.type) {
    case 'trim':
      return trimWithCaptions(p, op.itemId, op.edge, op.t)
    case 'room': {
      const i = findItem(p, op.itemId)?.item
      return i ? trimWithCaptions(p, op.itemId, op.edge, round(op.edge === 'start' ? i.start - op.by : itemEnd(i) + op.by, 4)) : p
    }
    case 'delete':
      return deleteItems(p, op.itemIds)
    case 'caption-time':
      return retimeCaption(p, op.itemId, { start: op.start, end: op.end })
    case 'move': {
      let q = p
      for (const m of op.moves) {
        const f = findItem(q, m.itemId)
        if (!f || !('transform' in f.item)) continue
        q = updateItem(q, m.itemId, { transform: { ...f.item.transform, x: round(m.x, 1), y: round(m.y, 1), ...(m.scale !== undefined ? { scale: round(m.scale, 4) } : {}) } })
      }
      return q
    }
    case 'caption-place': {
      const tr = p.tracks.find((t) => t.id === op.trackId)
      if (!tr?.captionStyle || tr.locked) return p
      return updateTrack(p, op.trackId, { captionStyle: { ...tr.captionStyle, position: round(op.position, 3) } })
    }
    case 'caption-width': {
      const tr = p.tracks.find((t) => t.id === op.trackId)
      if (!tr?.captionStyle || tr.locked) return p
      return updateTrack(p, op.trackId, { captionStyle: { ...tr.captionStyle, style: { ...tr.captionStyle.style, boxWidth: Math.round(op.boxWidth) } } })
    }
    case 'text':
      return updateItem<TextItem>(p, op.itemId, { text: op.text })
    case 'caption-text':
      return setCaptionText(p, op.itemId, op.text)
  }
}

/** Gaps of a few frames where no clip fills the picture, and clips only a few frames long: both read as a flash. */
function flashes(p: Project): Finding[] {
  const frame = 1 / p.fps
  const out: Finding[] = []
  const tracks = p.tracks.filter((t) => VISUAL_KINDS.has(t.kind) && !t.hidden)
  const pics = tracks.flatMap((t) => t.items.filter((i) => i.type === 'video' || i.type === 'image').map((i) => ({ i, t })))
  for (const { i, t } of pics) {
    if (i.duration > 0 && i.duration < FLASH_CLIP_FRAMES * frame - 1e-4) {
      const frames = Math.max(1, Math.round(i.duration / frame))
      const ops: FixOp[] = [{ type: 'delete', itemIds: [i.id] }]
      // off the main track, the clip before takes the sliver's place (the main track closes up by itself)
      const before = !t.main ? t.items.find((x) => Math.abs(itemEnd(x) - i.start) < frame / 2 && x !== i) : undefined
      if (before) ops.push({ type: 'trim', itemId: before.id, edge: 'end', t: round(itemEnd(i), 4) })
      out.push({
        id: fid('flash-sliver', i.id, i.start),
        kind: 'flash-sliver',
        from: 'project',
        t: i.start,
        until: itemEnd(i),
        what: `A sliver of a clip, ${frames} ${frames === 1 ? 'frame' : 'frames'} long: it flashes past.`,
        sure: 'fault',
        itemIds: [i.id],
        fix: { label: before ? 'Remove it; the clip before fills its place' : 'Remove it', ops },
      })
    }
  }
  // where no picture is on screen, between the first picture and the last
  const spans = pics.map(({ i }) => [i.start, itemEnd(i)] as const).sort((a, b) => a[0] - b[0])
  let reach = spans[0]?.[1] ?? 0
  for (let k = 1; k < spans.length; k++) {
    const [a, b] = spans[k]
    const gap = a - reach
    if (gap > frame / 2 && gap <= FLASH_GAP_FRAMES * frame + 1e-4) {
      const from = reach
      const prev = pics.filter(({ i }) => Math.abs(itemEnd(i) - from) < 1e-3).sort((x, y) => y.i.start - x.i.start)[0]
      const next = pics.filter(({ i }) => Math.abs(i.start - a) < 1e-3)[0]
      const frames = Math.max(1, Math.round(gap / frame))
      const ops = closeGapOps(p, prev?.i, next?.i, from, a)
      out.push({
        id: fid('flash-gap', `${prev?.i.id ?? ''}-${next?.i.id ?? ''}`, from),
        kind: 'flash-gap',
        from: 'project',
        t: from,
        until: a,
        what: `A flash of ${isBlack(p.background) ? 'black' : 'the background colour'} between two clips (${frames} ${frames === 1 ? 'frame' : 'frames'}).`,
        sure: 'fault',
        itemIds: [prev?.i.id, next?.i.id].filter((x): x is string => !!x),
        ...(ops ? { fix: { label: 'Close the gap', ops } } : {}),
      })
    }
    reach = Math.max(reach, b)
  }
  return out
}

/** The clip before grows over the gap, else the clip after starts earlier; null when neither has the picture to. */
function closeGapOps(p: Project, prev: Item | undefined, next: Item | undefined, from: number, to: number): FixOp[] | null {
  const tries: Array<Extract<FixOp, { type: 'trim' }>> = []
  if (prev) tries.push({ type: 'trim', itemId: prev.id, edge: 'end', t: round(to, 4) })
  if (next) tries.push({ type: 'trim', itemId: next.id, edge: 'start', t: round(from, 4) })
  for (const op of tries) {
    const q = applyOp(p, op)
    if (q === p) continue
    const f = findItem(q, op.itemId)
    if (!f) continue
    const covered = op.edge === 'end' ? itemEnd(f.item) >= to - 1e-3 : f.item.start <= from + 1e-3
    if (covered) return [op]
  }
  return null
}

/** The words of every clip heard on the timeline (not muted, not silent), in timeline seconds. */
export function heardWords(p: Project): Array<TranscriptWord & { itemId: string }> {
  const out: Array<TranscriptWord & { itemId: string }> = []
  for (const t of p.tracks) {
    if (t.muted || t.kind === 'caption') continue
    for (const i of t.items) {
      if ((i.type !== 'video' && i.type !== 'audio') || i.muted || i.volume <= 0.02) continue
      if (p.assets[i.assetId]?.hasAudio === false) continue
      for (const w of itemWords(p, i.id)) {
        const a = Math.max(w.start, i.start)
        const b = Math.min(w.end, itemEnd(i))
        if (b > a) out.push({ w: w.w, start: a, end: b, itemId: i.id })
      }
    }
  }
  return out.sort((a, b) => a.start - b.start)
}

/** A clip that starts or ends in the middle of a word: heard as a click or a clipped word. */
function cutsInWords(p: Project): Finding[] {
  const out: Finding[] = []
  const edge = 0.04
  for (const t of p.tracks) {
    if (t.muted) continue
    for (const i of t.items) {
      if ((i.type !== 'video' && i.type !== 'audio') || i.muted || i.volume <= 0.02) continue
      if (i.type === 'video' && (i.freezeAt !== undefined || i.reverse)) continue
      const a = p.assets[i.assetId]
      if (!a?.transcript || a.hasAudio === false) continue
      const words = itemWords(p, i.id)
      const src = sourceRange(i)
      const sides: Array<{ side: 'start' | 'end'; at: number; isCut: boolean }> = [
        { side: 'start', at: i.start, isCut: src.start > 0.05 },
        { side: 'end', at: itemEnd(i), isCut: a.duration === undefined || src.end < a.duration - 0.05 },
      ]
      for (const s of sides) {
        if (!s.isCut) continue
        const w = words.find((x) => x.start < s.at - edge && x.end > s.at + edge)
        if (!w) continue
        // the nearer word boundary that the clip can reach: before the word (it goes) or after it (it stays whole)
        const word = w.w.replace(/^[^\p{L}\p{N}']+|[^\p{L}\p{N}']+$/gu, '') || w.w
        const targets = [round(w.start - 0.02, 4), round(w.end + 0.02, 4)].sort((x, y) => Math.abs(x - s.at) - Math.abs(y - s.at))
        let fix: FindingFix | undefined
        for (const target of targets) {
          const op: FixOp = { type: 'trim', itemId: i.id, edge: s.side, t: target }
          const q = applyOp(p, op)
          if (q === p || straddles(q, i.id, s.side, edge)) continue
          const later = target > s.at
          const keeps = (s.side === 'end') === later
          fix = { label: `Move the cut ${secs(Math.abs(target - s.at))} ${later ? 'later' : 'earlier'}, ${keeps ? 'keeping' : 'leaving out'} ${quote(word)}${t.main ? ' (what follows moves with it)' : ''}`, ops: [op] }
          break
        }
        out.push({
          id: fid('cut-mid-word', `${i.id}-${s.side}`, s.at),
          kind: 'cut-mid-word',
          from: 'project',
          t: s.at,
          what: `The cut lands in the middle of ${quote(word)}: it is heard as a click or a clipped word.`,
          sure: 'fault',
          itemIds: [i.id],
          ...(fix ? { fix } : {}),
        })
      }
    }
  }
  return out
}

/** A word of the clip runs across this edge of it. */
function straddles(p: Project, itemId: string, side: 'start' | 'end', edge: number): boolean {
  const f = findItem(p, itemId)
  if (!f) return false
  const at = side === 'start' ? f.item.start : itemEnd(f.item)
  return itemWords(p, itemId).some((x) => x.start < at - edge && x.end > at + edge)
}

const letters = (s: string) => s.replace(/\s+/g, '').length

/** Captions up too briefly to be read: more than CAPTION_CPS letters a second, or under CAPTION_MIN. */
function fastCaptions(p: Project): Finding[] {
  const out: Finding[] = []
  for (const tr of captionTracksShown(p)) {
    for (const line of tr.items as CaptionItem[]) {
      const n = letters(line.text)
      if (!n || line.duration <= 0) continue
      const cps = n / line.duration
      if (line.duration >= CAPTION_MIN && cps <= CAPTION_CPS) continue
      const need = Math.max(CAPTION_MIN, n / (CAPTION_CPS - 3))
      let q = retimeCaption(p, line.id, { end: line.start + need })
      let l = (findItem(q, line.id)?.item as CaptionItem | undefined) ?? line
      if (l.duration < need - 1e-3) {
        q = retimeCaption(q, line.id, { start: itemEnd(l) - need })
        l = (findItem(q, line.id)?.item as CaptionItem | undefined) ?? l
      }
      const ok = l.duration >= CAPTION_MIN - 1e-3 && n / l.duration <= CAPTION_CPS + 1e-3
      out.push({
        id: fid('caption-fast', line.id, line.start),
        kind: 'caption-fast',
        from: 'project',
        t: line.start,
        until: itemEnd(line),
        what: `The caption ${quote(line.text)} is up for ${secs(line.duration)}: too fast to read${cps > CAPTION_CPS ? ` (${Math.round(cps)} letters a second)` : ''}.`,
        sure: 'fault',
        itemIds: [line.id],
        ...(ok ? { fix: { label: `Keep it up for ${secs(l.duration)}`, ops: [{ type: 'caption-time', itemId: line.id, start: round(l.start, 4), end: round(itemEnd(l), 4) }] } } : {}),
      })
    }
  }
  return out
}

const norm = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}']+/gu, '')

/**
 * A caption that says something else than is heard at that moment: words cut out of the recording since the
 * captions were made, or a line that slid off its speech. Compared with the transcripts of the clips heard there.
 */
function captionWords(p: Project): Finding[] {
  const out: Finding[] = []
  const heard = heardWords(p)
  if (!heard.length) return out
  // only where a clip with a transcript is heard: elsewhere (music, a voice with no transcript) nothing can be said
  const transcribed = p.tracks.flatMap((t) => (t.muted ? [] : t.items.filter((i) => (i.type === 'video' || i.type === 'audio') && !i.muted && !!p.assets[i.assetId]?.transcript)))
  for (const tr of captionTracksShown(p)) {
    for (const line of tr.items as CaptionItem[]) {
      const said = line.text.split(/\s+/).map(norm).filter(Boolean)
      if (said.length < 3) continue
      const a = line.start
      const b = itemEnd(line)
      if (!transcribed.some((i) => i.start < b && itemEnd(i) > a)) continue
      const there = heard.filter((w) => (w.start + w.end) / 2 >= a - 0.25 && (w.start + w.end) / 2 <= b + 0.25)
      const set = new Set(there.map((w) => norm(w.w)))
      const matched = said.filter((w) => set.has(w)).length / said.length
      if (matched >= 0.4) continue
      const inside = there.filter((w) => (w.start + w.end) / 2 >= a && (w.start + w.end) / 2 <= b)
      const text = inside.map((w) => w.w).join(' ').trim()
      out.push({
        id: fid('caption-words', line.id, line.start),
        kind: 'caption-words',
        from: 'project',
        t: a,
        until: b,
        what: text ? `The caption reads ${quote(line.text)}, but ${quote(text)} is said here.` : `The caption reads ${quote(line.text)}, but nothing is said here: those words may have been cut.`,
        sure: text ? 'check' : 'fault',
        itemIds: [line.id],
        fix: text ? { label: `Make it read ${quote(text, 40)}`, ops: [{ type: 'caption-text', itemId: line.id, text }] } : { label: 'Remove the caption', ops: [{ type: 'delete', itemIds: [line.id] }] },
      })
    }
  }
  return out
}

function captionTracksShown(p: Project): Track[] {
  return p.tracks.filter((t) => t.kind === 'caption' && !t.hidden && t.captionStyle && t.items.some((i) => i.type === 'caption'))
}

interface Rect {
  x1: number
  y1: number
  x2: number
  y2: number
}

const scaleOf = (l: FrameLayer) => Math.abs(Number(/scale\((-?[\d.]+)/.exec(l.transform)?.[1] ?? 1)) || 1

/** Roughly how wide a run of text is drawn in this style (an average letter is a little over half its size). */
function textWidth(s: string, style: TextItem['style']): number {
  const chars = [...(style.uppercase ? s.toUpperCase() : s)].length
  return chars * (style.fontSize * (style.uppercase ? 0.62 : 0.54) + (style.letterSpacing || 0))
}

/** The box a text's letters take on the canvas (canvas px from the top left), from its layer at that moment. */
function textRect(it: TextItem, l: FrameLayer): Rect {
  const st = it.style
  const bw = st.boxWidth
  let rows = 0
  let widest = 0
  for (const line of it.text.split('\n')) {
    const w = textWidth(line, st)
    rows += Math.max(1, Math.ceil(w / bw))
    widest = Math.max(widest, Math.min(w, bw))
  }
  const pad = st.background ? st.background.padding * 2 : 0
  const h = (st.fit ? Math.min(st.fit.height, rows * st.fontSize * st.lineHeight) : rows * st.fontSize * st.lineHeight) + pad
  const w = widest + pad
  // the letters sit in the box by its alignment; the box is centred on the layer's point
  const cx = st.align === 'left' ? l.box.cx - bw / 2 + w / 2 : st.align === 'right' ? l.box.cx + bw / 2 - w / 2 : l.box.cx
  const s = scaleOf(l)
  const dx = (cx - l.box.cx) * s
  return { x1: l.box.cx + dx - (w * s) / 2, x2: l.box.cx + dx + (w * s) / 2, y1: l.box.cy - (h * s) / 2, y2: l.box.cy + (h * s) / 2 }
}

/** A picture or shape layer's box on the canvas. */
function layerRect(l: FrameLayer): Rect {
  const s = scaleOf(l)
  return { x1: l.box.cx - (l.box.width * s) / 2, x2: l.box.cx + (l.box.width * s) / 2, y1: l.box.cy - (l.box.height * s) / 2, y2: l.box.cy + (l.box.height * s) / 2 }
}

/** A caption track's box at its widest line. */
function captionRect(p: Project, tr: Track, lines: CaptionItem[]): Rect {
  const cs = tr.captionStyle!
  const bw = Math.min(cs.style.boxWidth, p.width * 0.92)
  const longest = cs.mode === 'word' ? lines.flatMap((l) => l.text.split(/\s+/)).reduce((a, b) => (b.length > a.length ? b : a), '') : lines.reduce((a, b) => (b.text.length > a.length ? b.text : a), '')
  const rows = Math.min(3, Math.max(1, Math.ceil(textWidth(longest, cs.style) / bw)))
  const pad = cs.style.background ? cs.style.background.padding * 2 : 0
  const h = rows * cs.style.fontSize * cs.style.lineHeight + pad
  const w = Math.min(bw, textWidth(longest, cs.style)) + pad
  const cy = p.height * cs.position
  return { x1: p.width / 2 - w / 2, x2: p.width / 2 + w / 2, y1: cy - h / 2, y2: cy + h / 2 }
}

/** The moment to look at an item: once it has come in, before it goes. */
function lookAt(it: Item): number {
  const inDur = ('animations' in it && it.animations?.in?.duration) || 0
  return it.start + Math.min(it.duration / 2, inDur + 0.3)
}

const hasMoveKeys = (it: Item) => 'keyframes' in it && !!it.keyframes && (['x', 'y', 'scale'] as const).some((k) => (it.keyframes[k]?.length ?? 0) > 0)

/** How far a box leaves an area, and on which side most. */
function overflow(r: Rect, a: SafeBox): { by: number; side: 'left' | 'right' | 'top' | 'bottom' } {
  const sides = [
    { side: 'left' as const, by: a.left - r.x1 },
    { side: 'right' as const, by: r.x2 - a.right },
    { side: 'top' as const, by: a.top - r.y1 },
    { side: 'bottom' as const, by: r.y2 - a.bottom },
  ]
  return sides.reduce((m, s) => (s.by > m.by ? s : m))
}

/** Where to move (and how far to shrink) a box so it sits inside an area. */
function fitInside(r: Rect, a: SafeBox): { dx: number; dy: number; f: number } {
  const w = r.x2 - r.x1
  const h = r.y2 - r.y1
  const f = Math.min(1, ((a.right - a.left) / w) * 0.98, ((a.bottom - a.top) / h) * 0.98)
  const cx = (r.x1 + r.x2) / 2
  const cy = (r.y1 + r.y2) / 2
  const nw = w * f
  const nh = h * f
  const nx = Math.min(Math.max(cx, a.left + nw / 2), a.right - nw / 2)
  const ny = Math.min(Math.max(cy, a.top + nh / 2), a.bottom - nh / 2)
  return { dx: nx - cx, dy: ny - cy, f }
}

const SIDE_WORDS = { left: 'left edge', right: 'right edge', top: 'top', bottom: 'bottom' }

/** Text off the frame, or (on a vertical export for TikTok, Reels and Shorts) under the platform's buttons and bars. */
function textPlacement(p: Project, o: CheckOptions): Finding[] {
  const out: Finding[] = []
  const W = p.width
  const H = p.height
  const unit = Math.min(W, H)
  const margin = Math.round(unit * 0.03)
  const frame: SafeBox = { left: 0, top: 0, right: W, bottom: H }
  const inset: SafeBox = { left: margin, top: margin, right: W - margin, bottom: H - margin }
  const safe = o.vertical && H > W ? verticalSafeRect(W, H) : null
  const platform = 'TikTok’s, Reels’ and Shorts’ buttons'
  for (const tr of p.tracks) {
    if (tr.hidden || tr.kind === 'audio' || tr.kind === 'caption') continue
    for (const it of tr.items) {
      if (it.type !== 'text' || !it.text.trim() || Math.abs(it.transform.rotation) > 3) continue
      const t = lookAt(it)
      const l = evaluate(p, t).layers.find((x) => x.itemId === it.id)
      if (!l || l.opacity < 0.3) continue
      const r = textRect(it, l)
      const off = overflow(r, frame)
      const under = safe ? overflow(r, safe) : null
      const kind: FindingKind | null = off.by > unit * 0.01 ? 'text-outside' : under && under.by > unit * 0.01 ? 'text-unsafe' : null
      if (!kind) continue
      const area = kind === 'text-outside' ? inset : safe!
      const fit = fitInside(r, area)
      const fix: FindingFix | undefined = hasMoveKeys(it)
        ? undefined
        : {
            label: fit.f < 0.999 ? 'Make it smaller and move it inside' : 'Move it inside',
            ops: [{ type: 'move', moves: [{ itemId: it.id, x: it.transform.x + fit.dx, y: it.transform.y + fit.dy, ...(fit.f < 0.999 ? { scale: it.transform.scale * fit.f } : {}) }] }],
          }
      out.push({
        id: fid(kind, it.id, it.start),
        kind,
        from: 'project',
        t,
        until: itemEnd(it),
        what: kind === 'text-outside' ? `${quote(it.text)} runs off the ${SIDE_WORDS[off.side]} of the frame.` : `${quote(it.text)} sits under ${platform} (${SIDE_WORDS[under!.side]}).`,
        sure: kind === 'text-outside' ? (off.by > unit * 0.04 ? 'fault' : 'check') : o.vertical === true ? 'fault' : 'check',
        itemIds: [it.id],
        ...(fix ? { fix } : {}),
      })
    }
  }
  for (const tr of captionTracksShown(p)) {
    const lines = tr.items as CaptionItem[]
    const r = captionRect(p, tr, lines)
    const off = overflow(r, inset)
    const under = safe ? overflow(r, safe) : null
    const kind: FindingKind | null = off.by > unit * 0.01 ? 'text-outside' : under && under.by > unit * 0.01 ? 'caption-unsafe' : null
    if (!kind) continue
    const area = kind === 'text-outside' ? inset : safe!
    const side = (kind === 'text-outside' ? off : under!).side
    const h = r.y2 - r.y1
    const cy = (r.y1 + r.y2) / 2
    const ny = Math.min(Math.max(cy, area.top + h / 2), area.bottom - h / 2)
    const first = lines[0]
    const cs = tr.captionStyle!
    // over a side: captions are drawn centred, so moving them up or down can't help; a box that fits between the
    // area's nearer side and the middle can (they wrap onto more lines instead)
    const pad = cs.style.background ? cs.style.background.padding * 2 : 0
    const narrow = Math.floor(2 * Math.min(W / 2 - area.left, area.right - W / 2) - pad)
    const across = side === 'left' || side === 'right'
    const fix: FindingFix | undefined = across
      ? narrow >= cs.style.fontSize * 3
        ? { label: 'Make the captions narrower', ops: [{ type: 'caption-width', trackId: tr.id, boxWidth: narrow }] }
        : undefined
      : h < area.bottom - area.top
        ? { label: `Move the captions ${ny < cy ? 'up' : 'down'}`, ops: [{ type: 'caption-place', trackId: tr.id, position: ny / H }] }
        : undefined
    out.push({
      id: fid(kind, tr.id, first.start),
      kind,
      from: 'project',
      t: first.start,
      what: kind === 'text-outside' ? `The captions run off the ${SIDE_WORDS[off.side]} of the frame.` : `The captions sit under ${platform} (${SIDE_WORDS[under!.side]}).`,
      sure: kind === 'text-outside' || o.vertical === true ? 'fault' : 'check',
      itemIds: [first.id],
      ...(fix ? { fix } : {}),
    })
  }
  return out
}

/** Letters no font the export has can draw: they come out as empty boxes. */
function missingGlyphs(p: Project): Finding[] {
  const out: Finding[] = []
  const strip = (s: string, chars: string[]) => [...s].filter((c) => !chars.includes(c)).join('').replace(/[ \t]{2,}/g, ' ').trim()
  for (const tr of p.tracks) {
    if (tr.hidden) continue
    for (const it of tr.items) {
      const family = it.type === 'text' ? it.style.fontFamily : it.type === 'caption' ? tr.captionStyle?.style.fontFamily : undefined
      if (!family || (it.type !== 'text' && it.type !== 'caption')) continue
      const missing = glyphReport(it.text, family).missing
      if (!missing.length) continue
      const rest = strip(it.text, missing)
      const canFix = !!rest && !(it.type === 'text' && it.spans?.length)
      out.push({
        id: fid('missing-glyph', it.id, it.start),
        kind: 'missing-glyph',
        from: 'project',
        t: it.type === 'text' ? lookAt(it) : it.start,
        what: `${missing.map((c) => `“${c}”`).join(' ')} in ${quote(it.text)} can’t be drawn by any font the export has: ${missing.length === 1 ? 'it shows' : 'they show'} as an empty box.`,
        sure: 'fault',
        itemIds: [it.id],
        ...(canFix ? { fix: { label: `Take ${missing.length === 1 ? 'it' : 'them'} out`, ops: [{ type: it.type === 'text' ? 'text' : 'caption-text', itemId: it.id, text: rest }] } } : {}),
      })
    }
  }
  return out
}

/** A recording that fills the frame (as Edit my recording makes it), so its framing is the canvas's. */
function fillsFrame(p: Project, it: Item): boolean {
  if (it.type !== 'video') return false
  const a = p.assets[it.assetId]
  if (!a?.width || !a.height) return false
  const tf = it.transform
  return Math.abs(tf.x) < 2 && Math.abs(tf.y) < 2 && Math.abs(tf.scale - 1) < 0.02 && !tf.rotation && Math.abs(a.width / a.height - p.width / p.height) < 0.02 && !hasMoveKeys(it)
}

/** A graphic laid over the person's face, in a recording whose framing is known. */
function facesCovered(p: Project, framing: Record<string, Framing | null | undefined>): Finding[] {
  const out: Finding[] = []
  const canvas = { width: p.width, height: p.height }
  const W = p.width
  const H = p.height
  const below = new Map<number, Array<{ it: Item; person: NonNullable<Framing['person']> }>>()
  p.tracks.forEach((tr, k) => {
    if (tr.hidden || tr.kind !== 'video') return
    const recs = tr.items.flatMap((it) => {
      const person = it.type === 'video' ? framing[it.assetId]?.person : null
      return person && fillsFrame(p, it) ? [{ it, person }] : []
    })
    if (recs.length) below.set(k, recs)
  })
  if (!below.size) return out
  const seen = new Set<string>()
  p.tracks.forEach((tr, k) => {
    if (tr.hidden || tr.kind === 'audio' || tr.kind === 'caption') return
    for (const g of tr.items) {
      if (seen.has(g.id) || (g.type !== 'text' && g.type !== 'shape' && g.type !== 'image' && g.type !== 'video')) continue
      const t = lookAt(g)
      const rec = [...below.entries()].filter(([bk]) => bk < k).flatMap(([, rs]) => rs).find((r) => r.it.start <= t && itemEnd(r.it) > t && r.it.id !== g.id)
      if (!rec) continue
      const frameState = evaluate(p, t)
      const l = frameState.layers.find((x) => x.itemId === g.id)
      if (!l || l.opacity < 0.3) continue
      const rect = g.type === 'text' ? textRect(g, l) : layerRect(l)
      const box = { x: (rect.x1 + rect.x2) / 2 - W / 2, y: (rect.y1 + rect.y2) / 2 - H / 2, w: rect.x2 - rect.x1, h: rect.y2 - rect.y1 }
      if (box.w * box.h > W * H * 0.8) continue
      const covered = faceCovered(box, canvas, rec.person)
      if (covered <= COVER_LIMIT) continue
      // the rest of the same graphic: pieces that come and go with it, on the tracks above the recording
      const group = p.tracks.flatMap((t2, k2) => (k2 > [...below.keys()][0] && !t2.hidden && t2.kind !== 'audio' && t2.kind !== 'caption' ? t2.items : [])).filter((x) => 'transform' in x && Math.abs(x.start - g.start) < 0.6 && Math.abs(itemEnd(x) - itemEnd(g)) < 0.6)
      for (const x of group) seen.add(x.id)
      const movable = group.every((x) => !hasMoveKeys(x))
      const ops: FixOp[] = [{ type: 'move', moves: group.map((x) => ({ itemId: x.id, x: -(x as Extract<Item, { transform: unknown }>).transform.x, y: (x as Extract<Item, { transform: unknown }>).transform.y })) }]
      const after = movable ? applyOp(p, ops[0]) : p
      const al = after === p ? null : evaluate(after, t).layers.find((x) => x.itemId === g.id)
      const ar = al ? (g.type === 'text' ? textRect(g, al) : layerRect(al)) : null
      const still = ar ? faceCovered({ x: (ar.x1 + ar.x2) / 2 - W / 2, y: (ar.y1 + ar.y2) / 2 - H / 2, w: ar.x2 - ar.x1, h: ar.y2 - ar.y1 }, canvas, rec.person) : 1
      out.push({
        id: fid('face-covered', g.id, g.start),
        kind: 'face-covered',
        from: 'project',
        t,
        until: itemEnd(g),
        what: `A graphic covers the face (${Math.round(covered * 100)}% of the head)${g.type === 'text' ? `: ${quote(g.text)}` : ''}.`,
        sure: 'fault',
        itemIds: group.map((x) => x.id),
        ...(still <= COVER_LIMIT ? { fix: { label: 'Move it to the other side', ops } } : {}),
      })
    }
  })
  return out
}

/** A caption drawn over a graphic's text or card (captions draw on top of everything). */
function captionsOverGraphics(p: Project): Finding[] {
  const out: Finding[] = []
  const seen = new Set<string>()
  for (const tr of captionTracksShown(p)) {
    for (const line of tr.items as CaptionItem[]) {
      const t = line.start + line.duration / 2
      const cr = captionRect(p, tr, [line])
      const area = (cr.x2 - cr.x1) * (cr.y2 - cr.y1)
      if (area <= 0) continue
      const st = evaluate(p, t)
      for (const l of st.layers) {
        if ((l.type !== 'text' && l.type !== 'shape') || l.opacity < 0.3 || seen.has(l.itemId)) continue
        const it = findItem(p, l.itemId)?.item
        if (!it) continue
        const r = it.type === 'text' ? textRect(it, l) : layerRect(l)
        if ((r.x2 - r.x1) * (r.y2 - r.y1) > p.width * p.height * 0.6) continue
        const ox = Math.max(0, Math.min(cr.x2, r.x2) - Math.max(cr.x1, r.x1))
        const oy = Math.max(0, Math.min(cr.y2, r.y2) - Math.max(cr.y1, r.y1))
        if ((ox * oy) / area < 0.25) continue
        seen.add(l.itemId)
        out.push({
          id: fid('caption-over-graphic', l.itemId, t),
          kind: 'caption-over-graphic',
          from: 'project',
          t,
          what: `The caption ${quote(line.text)} is drawn over ${it.type === 'text' ? quote(it.text) : 'a graphic'}.`,
          sure: 'check',
          itemIds: [line.id, l.itemId],
        })
      }
    }
  }
  return out
}

const MADE_KINDS: Record<string, string> = { image: 'AI picture', aiVideo: 'AI clip', drawn: 'drawing', stock: 'stock clip', photo: 'photo', library: 'library clip' }

/** A scene of a video made from an idea that shows text because its picture or clip couldn't be made. */
function standIns(p: Project): Finding[] {
  const scenes = p.ai?.script?.scenes
  if (!scenes?.length || !(p.ai?.assembled || p.ai?.status === 'assembled')) return []
  const out: Finding[] = []
  const audio = p.tracks.flatMap((t) => (t.kind === 'audio' ? t.items : []))
  for (const s of scenes) {
    const v = s.visual
    if (!v || !(v.kind in MADE_KINDS) || ('assetId' in v && v.assetId)) continue
    const voice = audio.find((i) => i.type === 'audio' && p.assets[i.assetId]?.name.startsWith(`${s.id} ·`))
    out.push({
      id: fid('stand-in', s.id),
      kind: 'stand-in',
      from: 'project',
      ...(voice ? { t: voice.start } : {}),
      what: `The scene ${quote(s.title)} shows text where its ${MADE_KINDS[v.kind]} should be: it wasn’t made. Make it again from Producer, or keep the text.`,
      sure: 'fault',
      ...(voice ? { itemIds: [voice.id] } : {}),
    })
  }
  return out
}

// ---------- the exported file, by code ----------

export interface FileSpan {
  /** Seconds into the file. */
  start: number
  end: number
}

/** What one pass of ffmpeg over the export found (the server's export.check job). */
export interface FileScan {
  duration: number
  hasAudio: boolean
  /** blackdetect, freezedetect and silencedetect. */
  black: FileSpan[]
  freeze: FileSpan[]
  silence: FileSpan[]
  /** The loudest sample (dBFS) and the whole file's loudness (LUFS), when it has sound. */
  peakDb?: number
  lufs?: number
}

/** How the export was made (its job's request). */
export type FileExport = Pick<ExportRequest, 'range' | 'loudness' | 'format'>

/** A stretch of a source file the server looks at again: a picture that is black or still in the source is meant. */
export interface SourceCheck {
  findingId: string
  kind: 'black' | 'freeze'
  assetId: string
  from: number
  to: number
}

/** The main picture at a moment: the top picture layer that fills most of the frame. */
function mainPicture(p: Project, t: number): FrameLayer | undefined {
  const st = evaluate(p, t)
  return st.layers
    .filter((l) => (l.type === 'video' || l.type === 'image') && l.opacity >= 0.5)
    .filter((l) => {
      const r = layerRect(l)
      const w = Math.max(0, Math.min(p.width, r.x2) - Math.max(0, r.x1))
      const h = Math.max(0, Math.min(p.height, r.y2) - Math.max(0, r.y1))
      return w * h >= p.width * p.height * 0.4
    })
    .sort((a, b) => b.z - a.z)[0]
}

/** A dip-to-black (or white) transition plays across this moment. */
function inDip(p: Project, t: number): boolean {
  for (const tr of p.tracks)
    for (const it of tr.items)
      if ('transitionOut' in it && it.transitionOut && (it.transitionOut.type === 'dipBlack' || it.transitionOut.type === 'dipWhite' || it.transitionOut.type === 'crossfade') && Math.abs(itemEnd(it) - t) <= it.transitionOut.duration / 2 + 0.05) return true
  return false
}

/**
 * The faults in the file the timeline doesn't explain. Black and frozen stretches that fall on a clip come back as
 * SourceChecks too: the server looks at that stretch of the source, and a source that is black or still there means
 * the picture is meant (drop the finding).
 */
export function fileFindings(p: Project, scan: FileScan, ex: FileExport): { findings: Finding[]; sourceChecks: SourceCheck[] } {
  const off = ex.range?.from ?? 0
  const findings: Finding[] = []
  const sourceChecks: SourceCheck[] = []
  const end = projectDuration(p)
  const name = (l: FrameLayer) => (l.assetId ? quote(p.assets[l.assetId]?.name ?? 'the clip', 28) : 'the picture')
  for (const s of scan.black) {
    const a = s.start + off
    const b = s.end + off
    if (b - a < 0.03 || a > end) continue
    const mid = (a + b) / 2
    const pic = mainPicture(p, mid)
    if (!pic || inDip(p, mid)) continue
    const id = fid('black', pic.itemId, a)
    findings.push({ id, kind: 'black', from: 'file', t: a, until: b, what: `The picture goes black for ${secs(b - a)} in the export, where ${name(pic)} should show.`, sure: 'fault', itemIds: [pic.itemId], reexport: {} })
    if (pic.type === 'video' && pic.assetId && pic.mediaTime !== undefined) sourceChecks.push({ findingId: id, kind: 'black', assetId: pic.assetId, from: Math.max(0, pic.mediaTime - (mid - a)), to: pic.mediaTime + (b - mid) })
  }
  // a black stretch is still too: what is left of a still stretch outside the black ones
  const still = scan.freeze.flatMap((f) => scan.black.reduce<FileSpan[]>((parts, k) => parts.flatMap((x) => (k.end <= x.start || k.start >= x.end ? [x] : [{ start: x.start, end: k.start }, { start: k.end, end: x.end }].filter((y) => y.end - y.start > 0.01))), [f]))
  for (const s of still) {
    const a = s.start + off
    const b = s.end + off
    if (b - a < 1 || a > end) continue
    const mid = (a + b) / 2
    const pic = mainPicture(p, mid)
    if (!pic || pic.type !== 'video') continue
    const it = findItem(p, pic.itemId)?.item
    if (!it || it.type !== 'video' || it.freezeAt !== undefined || it.speed < 0.2) continue
    const first = mainPicture(p, a + 0.05)
    const last = mainPicture(p, b - 0.05)
    // the picture changes clip inside the stretch: the file froze over a cut
    const id = fid('freeze', pic.itemId, a)
    findings.push({ id, kind: 'freeze', from: 'file', t: a, until: b, what: `The picture stands still for ${secs(b - a)} in the export, where ${name(pic)} should move.`, sure: 'fault', itemIds: [pic.itemId], reexport: {} })
    if (first?.itemId === pic.itemId && last?.itemId === pic.itemId && pic.assetId && first.mediaTime !== undefined && last.mediaTime !== undefined)
      sourceChecks.push({ findingId: id, kind: 'freeze', assetId: pic.assetId, from: Math.min(first.mediaTime, last.mediaTime), to: Math.max(first.mediaTime, last.mediaTime) })
  }
  if (scan.hasAudio) {
    const heard = heardWords(p)
    for (const s of scan.silence) {
      const a = s.start + off + 0.1
      const b = s.end + off - 0.1
      if (b - a < 0.3) continue
      const words = heard.filter((w) => w.end > a && w.start < b)
      const spoken = words.reduce((n, w) => n + Math.min(b, w.end) - Math.max(a, w.start), 0)
      if (spoken < 0.3) continue
      findings.push({
        id: fid('silence', words[0].itemId, a),
        kind: 'silence',
        from: 'file',
        t: a,
        until: b,
        what: `No sound for ${secs(b - a)} in the export, where ${quote(words.map((w) => w.w).join(' '))} should be heard.`,
        sure: 'fault',
        itemIds: [...new Set(words.map((w) => w.itemId))],
        reexport: {},
      })
    }
  }
  const sound = ex.format === 'mp3' || ex.format === 'wav' ? 'podcast' : 'youtube'
  const normalised = !!ex.loudness && ex.loudness !== 'off'
  if (scan.hasAudio && scan.peakDb !== undefined && scan.peakDb >= -0.1)
    findings.push({
      id: fid('clipping', 'file'),
      kind: 'clipping',
      from: 'file',
      what: 'The sound reaches full scale and clips: its loudest moments crackle.',
      sure: normalised ? 'check' : 'fault',
      ...(normalised ? { reexport: {} } : { reexport: { loudness: sound } }),
    })
  if (scan.hasAudio && !normalised && scan.lufs !== undefined && scan.lufs > -70 && (scan.lufs < -24 || scan.lufs > -9))
    findings.push({
      id: fid('loudness', 'file'),
      kind: 'loudness',
      from: 'file',
      what: `The sound is ${scan.lufs < -24 ? 'quiet' : 'loud'} (${Math.round(scan.lufs)} LUFS); ${sound === 'youtube' ? 'YouTube plays videos at about -14' : 'podcasts sit at about -16'}.`,
      sure: 'check',
      reexport: { loudness: sound },
    })
  return { findings, sourceChecks }
}

// ---------- the AI's look (part 3b) ----------

/** Frames on a contact sheet (columns × rows), one every LOOK_EVERY seconds, at most LOOK_MAX_SHEETS sheets. */
export const LOOK_COLS = 3
export const LOOK_ROWS = 3
export const LOOK_EVERY = 2
export const LOOK_MAX_SHEETS = 40
/** A frame's box on a sheet, in pixels (a landscape frame; a tall one is turned round): big enough to read a caption's
 * words, which a spelling check needs (at 320 a caption on a 1080p video is 9 px high). */
export const LOOK_FRAME = { w: 480, h: 270 }

export interface LookPlan {
  /** Seconds between frames. */
  every: number
  /** Each sheet's frames, as seconds into the file (left to right, then top to bottom). */
  sheets: number[][]
}

/**
 * Which frames of a file of this length are looked at: one every two seconds, from the middle of the first two (a
 * fade in from black isn't a frame), spread further apart on a long video so it fits on LOOK_MAX_SHEETS sheets.
 */
export function lookPlan(duration: number): LookPlan {
  const per = LOOK_COLS * LOOK_ROWS
  const every = Math.max(LOOK_EVERY, Math.ceil(duration / (LOOK_MAX_SHEETS * per)))
  const times: number[] = []
  for (let t = every / 2; t < duration; t += every) times.push(round(t, 2))
  if (!times.length && duration > 0) times.push(round(duration / 2, 2))
  const sheets: number[][] = []
  for (let i = 0; i < times.length; i += per) sheets.push(times.slice(i, i + per))
  return { every, sheets }
}

/** Roughly the tokens the AI's look at a file of this length takes: the sheets (a 1440 by 810 picture is some 1,600),
 * the transcript and the question in; a short answer out (with a little thinking). */
export function lookTokens(duration: number): { input: number; output: number } {
  const sheets = lookPlan(duration).sheets.length
  const sheetTokens = Math.ceil((LOOK_FRAME.w * LOOK_COLS * LOOK_FRAME.h * LOOK_ROWS) / 750) + 40
  const words = Math.min(duration, LOOK_MAX_SHEETS * LOOK_COLS * LOOK_ROWS * LOOK_EVERY * 4) * 2.5
  return { input: 1200 + sheets * sheetTokens + Math.ceil(words * 1.5), output: 2500 }
}

/** Roughly what the AI's look costs in US dollars on this provider and model (0: no price known, or the person's own plan). */
export function lookPrice(provider: string, model: string | undefined, duration: number): number {
  if (!model) return 0
  const t = lookTokens(duration)
  return estimateCost(provider, model, t.input, t.output)
}

/** One thing the AI saw, as it answers (lookFindings turns these into findings). */
export interface LookSeen {
  /** Seconds into the file, from the sheet's labels. */
  at: number
  kind: 'unreadable' | 'spelling' | 'picture' | 'colour' | 'other'
  what: string
  /** Plainly a fault (else worth a look). */
  sure: boolean
  /** spelling: the word as it shows, and as it should be. */
  wrong?: string
  right?: string
}

const LOOK_KIND: Record<LookSeen['kind'], FindingKind> = { unreadable: 'look-unreadable', spelling: 'look-spelling', picture: 'look-picture', colour: 'look-colour', other: 'look-other' }

/** The text and caption items on screen around a moment (tracks that are shown). */
function wordsOnScreen(p: Project, t: number, slack: number): Array<TextItem | CaptionItem> {
  const out: Array<TextItem | CaptionItem> = []
  for (const tr of p.tracks) {
    if (tr.hidden) continue
    for (const it of tr.items) if ((it.type === 'text' || it.type === 'caption') && it.start <= t + slack && itemEnd(it) >= t - slack) out.push(it)
  }
  return out
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** A word as a whole word (letters and digits on either side don't count as its edge). */
const wholeWord = (w: string) => new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(w)}(?![\\p{L}\\p{N}])`, 'gu')

/**
 * What the AI saw, as findings at timeline seconds (an export of part of the timeline is shifted by its range): a
 * misspelt word in exactly one text or caption on screen then gets its fix (the word changed); the rest are Show me
 * only. A thing said twice at the same second is kept once; one past the end of the file is dropped.
 */
export function lookFindings(p: Project, seen: LookSeen[], ex: { range?: { from: number; to: number }; duration: number }): Finding[] {
  const off = ex.range?.from ?? 0
  const out: Finding[] = []
  const said = new Set<string>()
  for (const s of seen) {
    if (!(s.at >= 0) || s.at > ex.duration + 1) continue
    const kind = LOOK_KIND[s.kind] ?? 'look-other'
    const t = round(s.at + off, 2)
    const key = `${kind}:${Math.round(t)}`
    if (said.has(key)) continue
    said.add(key)
    const f: Finding = { id: '', kind, from: 'look', t, what: s.what.replace(/\s+/g, ' ').trim().slice(0, 300), sure: s.sure ? 'fault' : 'check' }
    if (kind === 'look-spelling' && s.wrong?.trim() && s.right?.trim() && s.wrong.trim() !== s.right.trim()) {
      const wrong = s.wrong.trim()
      const right = s.right.trim()
      const hits = wordsOnScreen(p, t, 1.5).filter((it) => wholeWord(wrong).test(it.text))
      if (hits.length === 1) {
        const it = hits[0]
        const text = it.text.replace(wholeWord(wrong), right)
        f.itemIds = [it.id]
        f.fix = { label: `Change “${wrong}” to “${right}”`, ops: [it.type === 'caption' ? { type: 'caption-text', itemId: it.id, text } : { type: 'text', itemId: it.id, text }] }
      }
    } else if (kind === 'look-unreadable') {
      // a title over a busy picture is the usual one; captions only when no title is up
      const on = wordsOnScreen(p, t, 0.5)
      const titles = on.filter((it) => it.type === 'text')
      const which = titles.length ? titles : on
      if (which.length === 1) f.itemIds = [which[0].id]
    } else if (kind === 'look-picture' || kind === 'look-colour') {
      const pic = mainPicture(p, t)
      if (pic) f.itemIds = [pic.itemId]
    }
    f.id = fid(kind, f.itemIds?.[0] ?? 'look', t)
    // a fix that changes nothing (a locked track) isn't offered
    if (f.fix && applyFixes(p, [f]) === p) f.fix = undefined
    out.push(f)
  }
  return out.sort((a, b) => (a.t ?? 0) - (b.t ?? 0))
}

/** A look finding whose fix is already made (the word is changed on the timeline): it isn't listed until Undo brings it back. */
export function lookFixed(p: Project, f: Finding): boolean {
  if (f.from !== 'look' || !f.fix) return false
  return f.fix.ops.every((op) => {
    if (op.type !== 'text' && op.type !== 'caption-text') return false
    const it = findItem(p, op.itemId)?.item
    return !it || ((it.type === 'text' || it.type === 'caption') && it.text === op.text)
  })
}

/** export.look's result: what the AI saw on the export's frames. */
export interface LookResult {
  exportId: string
  findings: Finding[]
  /** How many frames on how many sheets it looked at, one every `every` seconds. */
  frames: number
  sheets: number
  every: number
  /** The model that looked, when the provider says. */
  model?: string
  /** How many of the space's rules the AI was given to follow ("Followed this space's 4 rules"). */
  rules?: number
  checkedAt: number
}

// ---------- what the check returns ----------

/** export.check's result: the file's findings (the timeline's are worked out live in the editor, on the project as it
 * is now, so a fix takes its finding away at once). */
export interface FinishCheckResult {
  exportId: string
  /** How the export was made, so Export again makes it the same way. */
  request: ExportRequest
  findings: Finding[]
  /** Where the person is in the project's recordings, for the face check. */
  framing: Record<string, Framing>
  /** The project was saved after the export was made: the file may show what has been changed since. */
  changedSince: boolean
  /** Checks that couldn't run, in plain words (no sound to check, a format with no picture). */
  notes: string[]
  /** How many joins were listened to (absent: made before step 14). */
  joins?: number
  checkedAt: number
}

/** A short clock for a finding's second. */
export const findingClock = (t: number | undefined) => (t === undefined ? '' : clock(t))
