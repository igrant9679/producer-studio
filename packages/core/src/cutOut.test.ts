// The speaker cut out in the timeline (part 6d): the person over the graphics, and a new background.
import { describe, expect, it } from 'vitest'
import {
  CUT_OUT_REFUSED,
  applyCutOut,
  createProject,
  createTextItem,
  createTrack,
  createVideoItem,
  cutOutSourceRange,
  footageUnder,
  mergeWindows,
  topTrackOf,
} from './index'
import type { Asset, Project, VideoItem } from './types'
import { sampleKeyframes } from './util'

const video = (id: string, duration = 20, over: Partial<Asset> = {}): Asset => ({ id, kind: 'video', name: `${id}.mp4`, src: `${id}.mp4`, duration, width: 1920, height: 1080, hasAudio: true, ...over })
const cut = (duration: number) => video('cut', duration, { name: 'cut.webm', src: 'cut.webm', alpha: true, hasAudio: true } as Partial<Asset>)

/** A recording from 2 s into its file, at 2 s on the timeline for 10 s, scaled and moved; and a title over 4..7. */
function setup(over: Partial<VideoItem> = {}) {
  let p: Project = createProject()
  const rec = video('rec')
  p.assets.rec = rec
  const clip = createVideoItem(rec, 2, { duration: 10, in: 2, transform: { x: 40, y: -10, scale: 1.2, rotation: 0 }, keyframes: { opacity: [{ t: 0, value: 0 }, { t: 1, value: 1 }] }, ...over })
  // a plain video track (the main track packs its clips to the start)
  p.tracks = [createTrack('video', { name: 'Main', items: [clip] })]
  const gfx = createTrack('text', { name: 'Graphic text 1' })
  const title = createTextItem(4, 'heading', { duration: 3 })
  gfx.items.push(title)
  p.tracks.push(gfx)
  return { p, clip, title, gfx }
}

describe('windows', () => {
  it('merges overlapping and touching windows and drops slivers', () => {
    expect(mergeWindows([{ start: 5, end: 7 }, { start: 1, end: 2 }, { start: 6, end: 9 }, { start: 9, end: 10 }, { start: 3, end: 3.01 }])).toEqual([
      { start: 1, end: 2 },
      { start: 5, end: 10 },
    ])
  })

  it('finds the footage under a graphic, and the part of its file to cut out', () => {
    const { p, clip, title } = setup()
    expect(footageUnder(p, [title.id])).toEqual([{ recordingId: clip.id, windows: [{ start: 4, end: 7 }] }])
    // 4..7 on the timeline is 4..7 s into the file (the clip starts at 2, 2 s in)
    expect(cutOutSourceRange(p, clip.id, [{ start: 4, end: 7 }])).toEqual({ from: 4, to: 7 })
    expect(topTrackOf(p, [title.id])).toBe(p.tracks[1].id)
    // a window starting before the clip counts from the clip's start
    expect(cutOutSourceRange(p, clip.id, [{ start: 0, end: 3 }])).toEqual({ from: 2, to: 3 })
  })

  it('picks the clip that plays under the graphic the longest', () => {
    const { p, clip, title } = setup()
    // another clip below the title, under its last second only
    const other = createVideoItem(video('other'), 6, { id: 'other', duration: 5 })
    p.assets.other = video('other')
    p.tracks.splice(1, 0, createTrack('overlay', { name: 'B-roll', items: [other] }))
    expect(footageUnder(p, [title.id])).toEqual([{ recordingId: clip.id, windows: [{ start: 4, end: 7 }] }])
  })

  it('counts speed when finding the part of the file', () => {
    const { p, clip } = setup({ speed: 2, duration: 5 })
    // at double speed 4..6 on the timeline is 2 + 2*2 .. 2 + 4*2 s into the file
    expect(cutOutSourceRange(p, clip.id, [{ start: 4, end: 6 }])).toEqual({ from: 6, to: 10 })
  })

  it('refuses clips it can’t follow, with a reason for each', () => {
    for (const [over, why] of [
      [{ reverse: true }, 'reversed'],
      [{ freezeAt: 3 }, 'freeze'],
      [{ speedRamp: [{ t: 0, speed: 1 }, { t: 1, speed: 2 }] }, 'ramp'],
      [{ locked: true }, 'locked'],
    ] as const) {
      const { p, clip } = setup(over as Partial<VideoItem>)
      expect(cutOutSourceRange(p, clip.id, [{ start: 4, end: 7 }])).toEqual({ refused: why })
      expect(CUT_OUT_REFUSED[why]).toBeTruthy()
    }
    const { p, clip, title } = setup()
    expect(cutOutSourceRange(p, title.id, [{ start: 4, end: 7 }])).toEqual({ refused: 'not-video' })
    expect(cutOutSourceRange(p, clip.id, [{ start: 13, end: 15 }])).toEqual({ refused: 'no-time' })
    expect(cutOutSourceRange(p, 'gone', [{ start: 4, end: 7 }])).toEqual({ refused: 'missing' })
  })
})

describe('the person in front of the graphics', () => {
  it('lays the recording’s own pieces over the graphic’s time, muted, from the cut-out, on a track above the graphics', () => {
    const { p, clip, title, gfx } = setup()
    // a cut-out of 4..7 s of the file: offset 4, 3 s long
    const r = applyCutOut(p, { recordingId: clip.id, asset: cut(3), offset: 4, windows: [{ start: 4, end: 7 }], aboveTrackId: gfx.id })
    expect(r.refused).toBeUndefined()
    expect(r.pieces).toBe(1)
    const names = r.project.tracks.map((t) => t.name)
    expect(names).toEqual(['Main', 'Graphic text 1', 'Person 1'])
    const person = r.project.tracks[2].items[0] as VideoItem
    expect(person).toMatchObject({ type: 'video', assetId: 'cut', start: 4, duration: 3, in: 0, muted: true, volume: 0, speed: 1, transform: { x: 40, y: -10, scale: 1.2 } })
    expect(person.id).not.toBe(clip.id)
    // its keyframes are the recording's from that moment (the fade in is over by then)
    expect(sampleKeyframes(person.keyframes.opacity, 0, 0)).toBe(1)
    expect(sampleKeyframes(clip.keyframes.opacity, 0, 0)).toBe(0)
    expect(r.project.assets.cut).toBeTruthy()
    // the recording and the graphic are untouched
    expect(r.project.tracks[0].items).toEqual(p.tracks[0].items)
    expect(r.project.tracks[1].items[0]).toEqual(title)
    expect(p.tracks.length).toBe(2)
  })

  it('makes a piece per window, each from the right point of the cut-out', () => {
    const { p, clip, gfx } = setup()
    // a cut-out from 3 s into the file
    const r = applyCutOut(p, { recordingId: clip.id, asset: cut(8), offset: 3, windows: [{ start: 3, end: 4 }, { start: 8, end: 10 }], aboveTrackId: gfx.id })
    const items = r.project.tracks[2].items as VideoItem[]
    expect(items.map((i) => [i.start, i.duration, i.in])).toEqual([
      [3, 1, 0],
      [8, 2, 5],
    ])
  })

  it('keeps the windows inside the clip, and refuses a cut-out that doesn’t cover them', () => {
    const { p, clip } = setup()
    const r = applyCutOut(p, { recordingId: clip.id, asset: cut(20), offset: 0, windows: [{ start: 0, end: 3 }] })
    expect((r.project.tracks[1].items[0] as VideoItem)).toMatchObject({ start: 2, duration: 1, in: 2 })
    // the cut-out is 4..5 s of the file; the window wants 6..9
    const short = applyCutOut(p, { recordingId: clip.id, asset: cut(1), offset: 4, windows: [{ start: 6, end: 9 }] })
    expect(short.refused).toBe('no-time')
    expect(short.project).toBe(p)
  })
})

describe('a new background', () => {
  it('puts the brand colour between the recording and the person, for the whole clip', () => {
    const { p, clip } = setup()
    const r = applyCutOut(p, { recordingId: clip.id, asset: cut(10), offset: 2, windows: [{ start: 2, end: 12 }], background: { type: 'color', color: '#123456' } })
    expect(r.project.tracks.map((t) => t.name)).toEqual(['Main', 'Background 1', 'Person 1', 'Graphic text 1'])
    expect(r.project.tracks[1].items[0]).toMatchObject({ type: 'shape', shape: 'rect', fill: '#123456', start: 2, duration: 10, width: 1920, height: 1080, radius: 0 })
    expect(r.project.tracks[2].items[0]).toMatchObject({ start: 2, duration: 10, in: 0, assetId: 'cut' })
  })

  it('puts a picture there, filling the frame', () => {
    const { p, clip } = setup()
    const pic: Asset = { id: 'pic', kind: 'image', name: 'beach.jpg', src: 'beach.jpg', width: 1600, height: 900 }
    const r = applyCutOut(p, { recordingId: clip.id, asset: cut(10), offset: 2, windows: [{ start: 2, end: 12 }], background: { type: 'image', asset: pic } })
    expect(r.project.tracks[1].items[0]).toMatchObject({ type: 'image', assetId: 'pic', fit: 'cover', start: 2, duration: 10 })
    expect(r.project.assets.pic).toEqual(pic)
  })

  it('blurs the recording itself for a blurred background, keeping its other effects', () => {
    const { p, clip } = setup({ effects: [{ id: 'e1', type: 'grain', intensity: 30 }, { id: 'e0', type: 'blur', intensity: 10 }] })
    const r = applyCutOut(p, { recordingId: clip.id, asset: cut(10), offset: 2, windows: [{ start: 2, end: 12 }], background: { type: 'blur', amount: 140 } })
    expect(r.project.tracks.map((t) => t.name)).toEqual(['Main', 'Person 1', 'Graphic text 1'])
    const rec = r.project.tracks[0].items[0] as VideoItem
    expect(rec.effects.map((e) => [e.type, e.intensity])).toEqual([
      ['grain', 30],
      ['blur', 100],
    ])
    // the person keeps the clip's other effects and is sharp
    expect((r.project.tracks[1].items[0] as VideoItem).effects.map((e) => [e.type, e.intensity])).toEqual([['grain', 30]])
    // with a colour behind, the clip's own blur stays on the person
    const colour = applyCutOut(p, { recordingId: clip.id, asset: cut(10), offset: 2, windows: [{ start: 2, end: 12 }], background: { type: 'color', color: '#000000' } })
    expect((colour.project.tracks[2].items[0] as VideoItem).effects.map((e) => e.type)).toEqual(['grain', 'blur'])
  })
})
