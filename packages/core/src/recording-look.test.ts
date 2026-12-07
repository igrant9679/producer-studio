// Edit my recording, part 1c: the look offered and applied over the recording only, and captions in the brand's look.
import { describe, expect, it } from 'vitest'
import { addAsset, addItem, adjustToFilter, createProject, createVideoItem, cutSourceRanges, evaluate, generateCaptions, itemEnd } from './index'
import { applyRecordingLook, brandCaptionStyle, lookChoices, recordingItemIds, recordingSpan } from './recordingLook'
import type { AdjustmentItem, Asset, Project } from './types'

const rec: Asset = {
  id: 'rec',
  kind: 'video',
  name: 'me.mp4',
  src: '/rec.mp4',
  duration: 20,
  width: 1920,
  height: 1080,
  hasAudio: true,
  transcript: { language: 'en', engine: 'test', segments: [{ start: 0, end: 6, text: 'Hello there and welcome to the show', words: 'Hello there and welcome to the show'.split(' ').map((w, i) => ({ w, start: i * 0.8, end: i * 0.8 + 0.6 })) }] },
}
const other: Asset = { id: 'oth', kind: 'video', name: 'broll.mp4', src: '/b.mp4', duration: 5, width: 1920, height: 1080 }

function recording(): Project {
  let p = addAsset(addAsset(createProject({ id: 'p', width: 1920, height: 1080 }), rec), other)
  p = addItem(p, createVideoItem(rec, 0, { id: 'v', duration: 20 }))
  p = cutSourceRanges(p, 'v', [{ start: 2, end: 3 }, { start: 8, end: 9.5 }])
  // other footage after the recording, which the look must not cover
  const end = Math.max(...p.tracks.flatMap((t) => t.items).map(itemEnd))
  return addItem(p, createVideoItem(other, end, { id: 'b', duration: 5 }))
}

describe('the looks offered', () => {
  it('the space’s last choice first, then the usual ones, three in all and no repeats', () => {
    expect(lookChoices()).toEqual(['clean-pop', 'soft-skin', 'warm-gold'])
    expect(lookChoices(null)).toEqual(['clean-pop', 'soft-skin', 'warm-gold'])
    expect(lookChoices('noir')).toEqual(['noir', 'clean-pop', 'soft-skin'])
    expect(lookChoices('soft-skin')).toEqual(['soft-skin', 'clean-pop', 'warm-gold'])
    // a look that no longer exists isn't offered
    expect(lookChoices('gone-look')).toEqual(['clean-pop', 'soft-skin', 'warm-gold'])
  })
})

describe('applying a look', () => {
  it('one adjustment layer covering every piece of the recording and nothing after it', () => {
    const p = recording()
    expect(recordingItemIds(p, ['rec']).length).toBe(3)
    const span = recordingSpan(p, ['rec'])!
    expect(span.start).toBe(0)
    const r = applyRecordingLook(p, ['rec'], 'clean-pop')!
    const layers = r.project.tracks.flatMap((t) => t.items).filter((i): i is AdjustmentItem => i.type === 'adjustment')
    expect(layers.length).toBe(1)
    expect(layers[0].id).toBe(r.id)
    expect(layers[0].start).toBe(0)
    expect(itemEnd(layers[0])).toBeCloseTo(span.end, 4)
    expect(layers[0].filter).toEqual({ id: 'clean-pop', intensity: 80 })
    expect(layers[0].name).toBe('Look: Clean Pop')
    // the layer's track draws above the recording's
    const track = r.project.tracks.findIndex((t) => t.items.some((i) => i.id === r.id))
    const main = r.project.tracks.findIndex((t) => t.items.some((i) => i.id === 'v'))
    expect(track).toBeGreaterThan(main)
    // nothing else changed
    expect(r.project.tracks.flatMap((t) => t.items).filter((i) => i.type !== 'adjustment')).toEqual(p.tracks.flatMap((t) => t.items))
  })

  it('the preview draws the recording in the look and the footage after it without', () => {
    const r = applyRecordingLook(recording(), ['rec'], 'warm-gold', 100)!
    const want = adjustToFilter(undefined, 'warm-gold', 100).filter
    // the adjustment layer is drawn over what is beneath it while it lasts
    const look = (t: number) => evaluate(r.project, t).layers.find((l) => l.type === 'adjustment')
    const pieces = recordingItemIds(r.project, ['rec'])
    const last = r.project.tracks.flatMap((t) => t.items).find((i) => i.id === pieces[pieces.length - 1])!
    expect(look(0.5)?.backdrop).toBe(want)
    expect(look(itemEnd(last) - 0.2)?.backdrop).toBe(want)
    const b = r.project.tracks.flatMap((t) => t.items).find((i) => i.id === 'b')!
    expect(look(b.start + 0.5)).toBeUndefined()
  })

  it('nothing to do without the recording on the timeline or with an unknown look', () => {
    const p = recording()
    expect(applyRecordingLook(p, ['nope'], 'clean-pop')).toBeNull()
    expect(applyRecordingLook(p, ['rec'], 'not-a-look')).toBeNull()
  })
})

describe('captions in the brand’s look', () => {
  it('the kit’s caption look in its body font, sized for the canvas; Clean when the kit names none', () => {
    const kit = { captionPreset: 'boxed', fonts: { headline: 'Montserrat', body: 'Poppins' } }
    const s = brandCaptionStyle(kit, { width: 1080, height: 1920 })
    expect(s.preset).toBe('boxed')
    expect(s.style.fontFamily).toBe('Poppins')
    expect(brandCaptionStyle(null, { width: 1920, height: 1080 }).preset).toBe('clean')
    const p = generateCaptions(recording(), { itemIds: recordingItemIds(recording(), ['rec']), style: s })
    const track = p.tracks.find((t) => t.kind === 'caption')!
    expect(track.captionStyle?.preset).toBe('boxed')
    expect(track.items.length).toBeGreaterThan(0)
  })
})
