// Server-made copies of a clip's media (E-21): stabilised, denoised, background removed. A copy may hold only part of
// the file (the part the clip shows, with a little either side), so swapping it in moves the clip's source offset by
// where the copy starts, then replaces the media as Replace media does (one undo step).
import { clone, findItem } from './ops'
import { replaceClipMedia, replaceRefusal } from './replace'
import { sourceRange } from './speed'
import type { AssetRecord } from './api'
import type { SketchStyleId } from './drawingStyles'
import type { Asset, ImageItem, Item, Project, VideoItem } from './types'
import { EPS, round } from './util'

export type SmartTool = 'stabilise' | 'denoise' | 'removeBackground' | 'sketch' | 'voice'

/** What this server can do (GET /api/smart-tools); null where it can't, with `why` for the person. */
export interface SmartToolsInfo {
  /** ffmpeg's stabiliser: two-pass vid.stab, or the simpler deshake. */
  stabilise: { method: 'vidstab' | 'deshake' } | null
  /** Sound: afftdn (spectral), arnndn (a speech model, when one is configured). Picture: hqdn3d (fast), nlmeans (strong). */
  denoise: { audio: Array<'afftdn' | 'arnndn'>; video: Array<'hqdn3d' | 'nlmeans'> }
  /** A background-removal command configured on the server (BG_REMOVAL_CMD). */
  removeBackground: { available: boolean }
  /** Sketching a picture in (the drawing sandbox's browser is on the server). */
  sketch: { available: boolean }
  /** Polish the voice (Edit my recording, part 1b): this ffmpeg has the filters it needs. */
  voice: { available: boolean }
  /** Follow the speaker (roadmap step 7b): the built-in cut-out model can find the person (absent from older servers). */
  follow?: { available: boolean; why?: string }
  /** Why a tool is missing, by tool. */
  why: Partial<Record<SmartTool, string>>
}

export interface SmartJobRequest {
  /** Seconds into the file the copy must cover (the clip's part); the whole file when absent. */
  from?: number
  to?: number
  /** Denoise: which part, and how strongly (0..100). */
  target?: 'audio' | 'video'
  method?: string
  strength?: number
  /** Denoise a video file's sound into a sound file (for its separated sound clip). */
  soundOnly?: boolean
  /** Stabilise: 0..100, how much movement is smoothed out. */
  smoothing?: number
  /** Sketch: the medium, whether it ends on the picture in colour, and its length (SKETCH_SECONDS). */
  style?: SketchStyleId
  colour?: boolean
  seconds?: number
}

/** A finished smart job: the new copy and where in the original file it starts. */
export interface SmartJobResult {
  tool: SmartTool
  /** The copy, processed and ready (in the media library too). */
  asset: AssetRecord
  /** Seconds into the original file at the copy's 0. */
  offset: number
  sourceAssetId: string
  /** Polish the voice: what was measured and done, and a stretch of speech to compare before and after. */
  voice?: VoiceReport
  /** A sentence about the copy (the built-in cut-out: how often its edge was worked out, and its weak spots). */
  note?: string
}

/** What "Polish the voice" found and did (Edit my recording, part 1b). */
export interface VoiceReport {
  /** Background noise in the pauses (dBFS, the mean level), or null when it couldn't be measured. */
  noiseDb: number | null
  /** Whether background noise was removed (only when there was some). */
  cleaned: boolean
  /** Integrated loudness before (LUFS; null when it couldn't be measured) and after. */
  beforeLufs: number | null
  afterLufs: number
  /** A few seconds of speech (seconds into the file, the same in both) for the before-and-after. */
  preview: { from: number; to: number }
}

/** The volume (0..1) to play the louder of the two at, so before and after are compared at the same loudness. */
export function matchedVolumes(r: Pick<VoiceReport, 'beforeLufs' | 'afterLufs'>): { before: number; after: number } {
  if (r.beforeLufs === null) return { before: 1, after: 1 }
  const gain = (db: number) => round(Math.min(1, Math.max(0.05, 10 ** (db / 20))), 3)
  // only ever turned down: a media element can't play louder than the file
  return r.beforeLufs < r.afterLufs ? { before: 1, after: gain(r.beforeLufs - r.afterLufs) } : { before: gain(r.afterLufs - r.beforeLufs), after: 1 }
}

/**
 * Put a polished copy of a recording's sound in place everywhere the project uses that recording: every piece the
 * cut left, and their separated sound. The copy covers the whole file and lines up with it exactly, so nothing
 * moves. Locked clips keep the original. `swapped` counts the clips that changed.
 */
export function applyWholeFileCopy(p0: Project, sourceAssetId: string, asset: Asset): { project: Project; swapped: number } {
  let p = p0
  let swapped = 0
  const ids = p0.tracks.flatMap((t) => t.items.filter((i) => 'assetId' in i && i.assetId === sourceAssetId && i.type === asset.kind).map((i) => i.id))
  for (const id of ids) {
    const cur = findItem(p, id)?.item
    if (!cur || !('assetId' in cur) || cur.assetId !== sourceAssetId) continue
    if (replaceRefusal(p, id, asset)) continue
    p = replaceClipMedia(p, id, asset).project
    swapped++
  }
  // separated sound left unlinked from its picture
  if (asset.kind === 'video' && asset.hasAudio !== false)
    for (const t of p0.tracks)
      for (const i of t.items) {
        if (i.type !== 'audio' || i.assetId !== sourceAssetId || i.locked || t.locked) continue
        const cur = findItem(p, i.id)?.item
        if (!cur || cur.type !== 'audio' || cur.assetId !== sourceAssetId) continue
        p = clone(p)
        p.assets[asset.id] = asset
        const it = findItem(p, i.id)!.item as Extract<Item, { type: 'audio' }>
        it.assetId = asset.id
        swapped++
      }
  return { project: p, swapped }
}

/** The part of the file (seconds) a clip shows, with `handle` seconds either side for later trims. */
export function clipSourceRange(it: Item, handle = 1, fileDuration?: number): { from: number; to: number } | null {
  if (it.type !== 'video' && it.type !== 'audio') return null
  const a = it.in
  const b = it.type === 'video' && it.freezeAt !== undefined ? it.freezeAt : sourceRange(it).end
  const from = round(Math.max(0, Math.min(a, b) - handle), 3)
  let to = round(Math.max(a, b) + handle, 3)
  if (fileDuration !== undefined && fileDuration > 0) to = Math.min(to, fileDuration)
  return to - from > EPS ? { from, to } : null
}

/**
 * Put a processed copy in place of a clip's media: the source offset (and a freeze frame's time) moves back by where
 * the copy starts, then replaceClipMedia keeps everything else. Separated sound of the same file moves with it when
 * the copy has sound, as Replace media does.
 */
export function applyProcessedCopy(p0: Project, itemId: string, asset: Asset, offset: number): { project: Project; shortened?: boolean; refused?: ReturnType<typeof replaceRefusal> } {
  const why = replaceRefusal(p0, itemId, asset)
  if (why) return { project: p0, refused: why }
  const p = clone(p0)
  const f = findItem(p, itemId)!
  const it = f.item as Extract<Item, { assetId: string }>
  const shift = (x: Extract<Item, { assetId: string }>) => {
    if (x.type === 'image' || offset <= 0) return
    x.in = round(Math.max(0, x.in - offset), 4)
    if (x.type === 'video' && x.freezeAt !== undefined) x.freezeAt = round(Math.max(0, x.freezeAt - offset), 4)
  }
  const old = it.assetId
  shift(it)
  if (it.linkId && asset.hasAudio !== false)
    for (const t of p.tracks) for (const o of t.items) if (o !== it && o.linkId === it.linkId && o.type === 'audio' && o.assetId === old && !o.locked && !t.locked) shift(o)
  return replaceClipMedia(p, itemId, asset)
}

/**
 * Put a sketch (a video of the picture being drawn, made at the picture's own shape) in place of an image clip: the
 * same id, place, length, framing, crop, look, mask and keyframes, now a muted video playing from its start. A video
 * shorter than the clip shortens it (`shortened`). Refused as Replace media is: gone, locked, not an image clip or not
 * a video, or already this file.
 */
export function applySketch(p0: Project, itemId: string, asset: Asset): { project: Project; shortened?: boolean; refused?: ReturnType<typeof replaceRefusal> } {
  const f0 = findItem(p0, itemId)
  if (!f0 || !('assetId' in f0.item)) return { project: p0, refused: 'missing' }
  if (f0.item.locked || f0.track.locked) return { project: p0, refused: 'locked' }
  if (f0.item.type !== 'image' || asset.kind !== 'video') return { project: p0, refused: 'kind' }
  if (f0.item.assetId === asset.id) return { project: p0, refused: 'same' }
  const p = clone(p0)
  p.assets[asset.id] = asset
  const f = findItem(p, itemId)!
  const img = f.item as ImageItem
  const oldName = p0.assets[img.assetId]?.name
  const { type: _type, assetId: _asset, ...rest } = img
  const shortened = asset.duration !== undefined && asset.duration + EPS < img.duration
  const video: VideoItem = {
    ...rest,
    type: 'video',
    assetId: asset.id,
    name: !img.name || img.name === oldName ? asset.name : img.name,
    duration: shortened ? round(asset.duration!, 4) : img.duration,
    in: 0,
    speed: 1,
    volume: 1,
    muted: true,
    fadeIn: 0,
    fadeOut: 0,
  }
  f.track.items[f.track.items.indexOf(img)] = video
  return shortened ? { project: p, shortened } : { project: p }
}
