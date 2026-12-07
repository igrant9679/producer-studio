// Edit my recording, part 1c (plans/edit-my-recording.md on the reports branch): the look and the captions after the
// cut and the sound. The look is one of the editor's filters on one adjustment layer over the recording; the three
// offered are the space's last choice (when it made one) and the looks that suit someone talking to camera. The
// captions are the brand kit's caption look in its body font, sized for the canvas.
import type { BrandKitDoc } from './api'
import { addAdjustmentLayer } from './colour'
import { clone, itemEnd } from './ops'
import { FILTERS, captionStyleFromPreset } from './presets'
import type { AdjustmentItem, CaptionStyle, Project } from './types'
import { round } from './util'

/** The looks offered when the space hasn't chosen one before: brighter and crisper, kinder to faces, warmer. */
export const RECORDING_LOOKS = ['clean-pop', 'soft-skin', 'warm-gold'] as const

/** How strongly a look is applied: a little under full, so faces stay natural. */
export const RECORDING_LOOK_INTENSITY = 80

/** The three looks to show: the space's last choice first (when it is a filter that exists), then the usual ones. */
export function lookChoices(last?: string | null): string[] {
  const known = (id?: string | null): id is string => !!id && FILTERS.some((f) => f.id === id)
  const out = known(last) ? [last] : []
  for (const id of RECORDING_LOOKS) if (out.length < 3 && !out.includes(id)) out.push(id)
  return out
}

/** The video and sound clips that play any of these recordings. */
export function recordingItemIds(p: Project, assetIds: Iterable<string>): string[] {
  const want = new Set(assetIds)
  return p.tracks.flatMap((t) => t.items).filter((i) => (i.type === 'video' || i.type === 'audio') && want.has(i.assetId)).map((i) => i.id)
}

/** The stretch of the timeline the recording's clips cover, or null when none is on it. */
export function recordingSpan(p: Project, assetIds: Iterable<string>): { start: number; end: number } | null {
  const ids = new Set(recordingItemIds(p, assetIds))
  const items = p.tracks.flatMap((t) => t.items).filter((i) => ids.has(i.id))
  if (!items.length) return null
  return { start: Math.min(...items.map((i) => i.start)), end: Math.max(...items.map(itemEnd)) }
}

/**
 * One adjustment layer with the look over the recording's clips (a new overlay track above every picture, so it
 * covers the recording and nothing past it). Null when the look doesn't exist or the recording isn't on the timeline.
 */
export function applyRecordingLook(p0: Project, assetIds: Iterable<string>, filterId: string, intensity = RECORDING_LOOK_INTENSITY): { project: Project; id: string } | null {
  const f = FILTERS.find((x) => x.id === filterId)
  const span = recordingSpan(p0, assetIds)
  if (!f || !span || span.end - span.start <= 0) return null
  const { project, id } = addAdjustmentLayer(p0, span.start, round(span.end - span.start, 4))
  const p = clone(project)
  for (const t of p.tracks)
    for (const it of t.items)
      if (it.id === id) {
        const a = it as AdjustmentItem
        a.name = `Look: ${f.name}`
        a.filter = { id: f.id, intensity: Math.max(0, Math.min(100, Math.round(intensity))) }
      }
  return { project: p, id }
}

/** The brand kit's caption look in its body font, sized for `canvas` (Clean when the kit names none). */
export function brandCaptionStyle(kit: Pick<BrandKitDoc, 'captionPreset' | 'fonts'> | null | undefined, canvas: { width: number; height: number }): CaptionStyle {
  const s = captionStyleFromPreset(kit?.captionPreset ?? 'clean', canvas)
  if (kit?.fonts?.body) s.style = { ...s.style, fontFamily: kit.fonts.body }
  return s
}
