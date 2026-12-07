// Graphics over footage, part 2c: a picture, drawn by the space's AI: what counts as one, where it may go, and how its
// drawing (a transparent video) is placed over the footage.
import { describe, expect, it } from 'vitest'
import { type Beat, PICTURE_MAX, changeBeatKind, graphicIsUsable, layoutsFor, normalizeGraphic, pictureDrawn } from './beats'
import { beatsForFraming } from './framing'
import { addAsset, addItem, createProject, createVideoItem, evaluate } from './index'
import { applyGraphics, graphicBox, graphicItems, pictureBox, pictureSize, placeBeats } from './overlays'
import { HOUSE_PALETTE } from './sceneStyle'
import type { Asset, VideoItem } from './types'

const W = { width: 1920, height: 1080 }
const V = { width: 1080, height: 1920 }
const pic = (description = 'A paper boat sailing across a bowl of water'): Beat['graphic'] => ({ kind: 'picture', description })
const beat = (over: Partial<Beat> = {}): Beat => ({ id: 'p', start: 10, end: 13, graphic: pic(), why: 'a picture', on: true, from: 'ai', ...over })
const drawingAsset: Asset = { id: 'drawn', kind: 'video', name: 'boat (drawn)', src: '/d.webm', duration: 6, width: 690, height: 842 }

describe('what a picture is', () => {
  it('a description of a few words or more, kept to a couple of sentences', () => {
    expect(normalizeGraphic('picture', { description: '  a  boat  ' })).toEqual({ kind: 'picture', description: 'a boat' })
    expect(normalizeGraphic('picture', { description: 'x' })).toBeNull()
    expect((normalizeGraphic('picture', { description: 'y'.repeat(900) }) as { description: string }).description).toHaveLength(PICTURE_MAX)
    expect(graphicIsUsable(pic('ab'))).toBe(false)
  })

  it('changing kind carries the words across, both ways', () => {
    const asPicture = changeBeatKind(beat({ graphic: { kind: 'list', title: 'Three steps', items: ['plan', 'build'] } }), 'picture')
    expect(asPicture.graphic).toEqual({ kind: 'picture', description: 'Three steps: plan: build' })
    expect(asPicture.layout).toBe('panel')
    const back = changeBeatKind(beat(), 'term')
    expect(back.graphic).toEqual({ kind: 'term', text: 'A paper boat sailing across a' })
  })

  it('is drawn only once its still matches its description', () => {
    expect(pictureDrawn(beat())).toBe(false)
    expect(pictureDrawn(beat({ drawing: { jobId: 'j', still: 'data:image/webp;base64,AA', description: 'A paper boat sailing across a bowl of water' } }))).toBe(true)
    expect(pictureDrawn(beat({ drawing: { jobId: 'j', still: 'data:x', description: 'an older description' } }))).toBe(false)
    expect(pictureDrawn({ graphic: { kind: 'stat', value: '3×', label: 'x' } })).toBe(true)
  })
})

describe('where a picture goes', () => {
  it('a side panel or the whole screen, never a band (too low to draw in)', () => {
    expect(layoutsFor(pic())).toEqual(['panel', 'screen'])
    expect(layoutsFor({ kind: 'term', text: 'x' })).toEqual(['panel', 'band', 'screen'])
    const [pb] = placeBeats([beat({ layout: 'band' })], [], 60)
    expect(pb.layout).toBe('panel')
  })

  it('with neither side of the frame free, a picture takes the whole screen (a number would take a band)', () => {
    const out = beatsForFraming([beat(), beat({ id: 's', graphic: { kind: 'stat', value: '3×', label: 'x' } })], { person: { left: 0.2, right: 0.8, top: 0, bottom: 1 }, free: 'neither', from: 'ai' })
    expect(out.map((b) => b.layout)).toEqual(['screen', 'band'])
  })

  it('is drawn at its box’s shape, even pixels, at most 1080 on the longer side, inside the panel', () => {
    for (const c of [W, V, { width: 1280, height: 720 }, { width: 3840, height: 2160 }]) {
      for (const layout of ['panel', 'screen'] as const) {
        const s = pictureSize(c, layout)
        const b = pictureBox(c, layout)
        expect(s.width % 2).toBe(0)
        expect(s.height % 2).toBe(0)
        expect(Math.max(s.width, s.height)).toBeLessThanOrEqual(1080)
        expect(s.width / s.height).toBeCloseTo(b.w / b.h, 1)
      }
    }
    const inner = pictureBox(W, 'panel', 'left')
    const outer = graphicBox(W, 'panel', 'left')
    expect(inner.x).toBe(outer.x)
    expect(inner.w).toBeLessThan(outer.w)
    expect(inner.h).toBeLessThan(outer.h)
  })
})

describe('a picture on the timeline', () => {
  it('in a side panel: its drawn video straight over the footage, fitted inside its box, silent; nothing before it is rendered', () => {
    const [pb] = placeBeats([beat({ side: 'left', drawing: { jobId: 'j', still: 'data:x', description: 'A paper boat sailing across a bowl of water', asset: drawingAsset, rendered: 4.5 } })], [], 60)
    const parts = graphicItems(pb, W, HOUSE_PALETTE)
    expect(parts).toHaveLength(1)
    const v = parts[0].item as VideoItem
    expect(v.type).toBe('video')
    expect(v.assetId).toBe('drawn')
    expect(v.volume).toBe(0)
    // the editor fits a video inside the canvas, then scales it: here, into the box
    const box = pictureBox(W, 'panel', 'left')
    const fit = Math.min(W.width / 690, W.height / 842)
    const shownW = 690 * fit * v.transform.scale
    const shownH = 842 * fit * v.transform.scale
    expect(shownW).toBeLessThanOrEqual(box.w + 0.5)
    expect(shownH).toBeLessThanOrEqual(box.h + 0.5)
    expect(Math.max(shownW / box.w, shownH / box.h)).toBeGreaterThan(0.99)
    expect(v.transform.x).toBeCloseTo(box.x, 0)
    expect(v.start).toBe(pb.start)
    // not drawn yet: nothing in a panel (the stills show the still instead)
    const [bare] = placeBeats([beat()], [], 60)
    expect(graphicItems(bare, W, HOUSE_PALETTE)).toEqual([])
  })

  it('on the whole screen: an opaque card, the drawing on it; it goes on with the other graphics and one undo of the project takes it off', () => {
    const rec: Asset = { id: 'rec', kind: 'video', name: 'me.mp4', src: '/r.mp4', duration: 60, width: 1920, height: 1080, hasAudio: true }
    let p = addAsset(createProject({ width: 1920, height: 1080 }), rec)
    p = addItem(p, createVideoItem(rec, 0, { duration: 60 }))
    const placed = placeBeats([beat({ layout: 'screen', drawing: { jobId: 'j', still: 'data:x', description: 'A paper boat sailing across a bowl of water', asset: drawingAsset } }), { id: 's', start: 30, end: 33, graphic: { kind: 'stat', value: '3×', label: 'faster' }, why: '', on: true, from: 'ai' }], [], 60)
    const parts = graphicItems(placed[0], W, HOUSE_PALETTE)
    expect(parts.map((x) => x.item.type)).toEqual(['shape', 'video'])
    expect((parts[0].item as { opacity?: number }).opacity).toBe(1)
    const r = applyGraphics(p, placed, HOUSE_PALETTE)
    expect(r.count).toBe(2)
    expect(r.project.assets.drawn).toEqual(drawingAsset)
    const video = r.project.tracks.flatMap((t) => t.items).find((i) => i.type === 'video' && i.assetId === 'drawn')!
    const track = r.project.tracks.find((t) => t.items.includes(video))!
    expect(track.kind).toBe('overlay')
    // above the recording and above its own card
    const at = (id: string) => r.project.tracks.findIndex((t) => t.items.some((i) => i.id === id))
    const card = r.project.tracks.flatMap((t) => t.items).find((i) => i.type === 'shape' && i.start === placed[0].start)!
    expect(at(video.id)).toBeGreaterThan(at(card.id))
    expect(at(video.id)).toBeGreaterThan(at(p.tracks[0].items[0].id))
    // the frame shows it
    const f = evaluate(r.project, placed[0].start + 1)
    expect(f.layers.some((l) => l.itemId === video.id)).toBe(true)
    expect(p.tracks.flatMap((t) => t.items)).toHaveLength(1)
  })
})
