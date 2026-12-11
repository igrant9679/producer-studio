import { describe, expect, it } from 'vitest'
import { CURSOR_ZOOM, type CursorSample, applyCursorZooms, focusSpans, zoomCurve } from './cursorZoom'
import { createProject, createVideoItem } from './factory'
import { addAsset, addItem, splitItem } from './ops'
import type { Asset, VideoItem } from './types'
import { sampleKeyframes } from './util'

/** The mouse at 10 a second: resting at each place for its seconds, moving quickly between. */
function path(...stops: Array<[from: number, to: number, x: number, y: number]>): CursorSample[] {
  const out: CursorSample[] = []
  for (let t = 0; t <= stops.at(-1)![1]; t = Math.round((t + 0.1) * 10) / 10) {
    const at = stops.find(([a, b]) => t >= a && t <= b)
    // between stops it sweeps across the screen
    out.push(at ? { t, x: at[2] + ((t * 7) % 3) * 0.004, y: at[3] } : { t, x: (t * 0.37) % 1, y: (t * 0.53) % 1 })
  }
  return out
}

const screenAsset: Asset = { id: 'scr', kind: 'video', name: 'Recording.webm', src: '/api/media/scr/source', duration: 30, width: 1920, height: 1080, hasAudio: true }

describe('zoom to where I was working (step 10c)', () => {
  it('finds where the mouse settled; quick stops and constant movement are not zoomed', () => {
    const spans = focusSpans(path([2, 5, 0.8, 0.2], [6.2, 6.6, 0.3, 0.3], [12, 16, 0.25, 0.75]), 30)
    expect(spans).toHaveLength(2)
    expect(spans[0]).toMatchObject({ start: 2, end: 5 })
    expect(spans[0].x).toBeCloseTo(0.804, 2)
    expect(spans[0].y).toBe(0.2)
    expect(spans[1]).toMatchObject({ start: 12, end: 16, y: 0.75 })
    expect(focusSpans(path([0, 0, 0.5, 0.5], [29.9, 30, 0.1, 0.1]), 30)).toEqual([])
  })

  it('a rest has to last before it counts, and a span has to be long enough to zoom', () => {
    // two half-second pauses at one place, a second apart: neither is a settle, so nothing joins them
    expect(focusSpans(path([1, 1.5, 0.4, 0.6], [2.5, 3, 0.4, 0.6]), 10)).toEqual([])
    // one settle of a second: a settle, but too short to be worth a zoom
    expect(focusSpans(path([1, 2, 0.4, 0.6]), 10)).toEqual([])
    expect(focusSpans(path([1, 2.4, 0.4, 0.6]), 10)).toHaveLength(1)
  })

  it('joins close settles at the same place into one span, keeps far ones apart', () => {
    // typing in one box: pauses with small moves between
    const near = focusSpans(path([1, 2, 0.5, 0.5], [2.6, 3.8, 0.52, 0.51]), 10)
    expect(near).toHaveLength(1)
    expect(near[0]).toMatchObject({ start: 1, end: 3.8 })
    const far = focusSpans(path([1, 2.5, 0.1, 0.1], [3, 4.5, 0.9, 0.9]), 10)
    expect(far.map((z) => [z.start, z.end])).toEqual([[1, 2.5], [3, 4.5]])
  })

  it('eases in before a span, holds, eases out; spans close in time are joined by a pan', () => {
    const c = zoomCurve([{ start: 4, end: 7, x: 0.5, y: 0.5 }], 20)
    expect(c.scale.map((k) => [k.t, k.value])).toEqual([[0, 1], [3.4, 1], [4, CURSOR_ZOOM.scale], [7, CURSOR_ZOOM.scale], [7.8, 1]])
    const pan = zoomCurve([{ start: 4, end: 7, x: 0.3, y: 0.3 }, { start: 8, end: 10, x: 0.7, y: 0.7 }], 20)
    expect(pan.scale.map((k) => k.value)).toEqual([1, 1, 1.8, 1.8, 1.8, 1.8, 1])
    expect(pan.cx.map((k) => [k.t, k.value])).toEqual([[0, 0.5], [3.4, 0.5], [4, 0.3], [7, 0.3], [8, 0.7], [10, 0.7], [10.8, 0.5]])
  })

  it('keeps the zoomed frame inside the picture at the edges, and inside the recording', () => {
    const c = zoomCurve([{ start: 0.2, end: 2, x: 0.99, y: 0.01 }], 2.3)
    const edge = 0.5 / CURSOR_ZOOM.scale
    expect(c.cx.find((k) => k.t === 2)!.value).toBeCloseTo(1 - edge, 3)
    expect(c.cy.find((k) => k.t === 2)!.value).toBeCloseTo(edge, 3)
    expect(Math.max(...c.scale.map((k) => k.t))).toBe(2.3)
    expect(new Set(c.scale.map((k) => k.t)).size).toBe(c.scale.length)
    expect(zoomCurve([], 10)).toEqual({ scale: [], cx: [], cy: [] })
  })

  it('writes the zoom on the recording by its own seconds, so a cut keeps it in place', () => {
    let p = createProject({ id: 'p', width: 1920, height: 1080 })
    p = addAsset(p, screenAsset)
    p = addItem(p, createVideoItem(p.assets.scr, 0, { id: 'v' }))
    const curve = zoomCurve([{ start: 4, end: 7, x: 0.7, y: 0.3 }], 30)
    const whole = applyCursorZooms(p, 'scr', curve)
    const v = whole.tracks[0].items[0] as VideoItem
    // at 5 s: close, and the point 70% across and 30% down is in the middle
    expect(sampleKeyframes(v.keyframes.scale, 5, 1)).toBe(1.8)
    expect(sampleKeyframes(v.keyframes.x, 5, 0)).toBeCloseTo(-0.2 * 1920 * 1.8, 1)
    expect(sampleKeyframes(v.keyframes.y, 5, 0)).toBeCloseTo(0.2 * 1080 * 1.8, 1)
    expect(sampleKeyframes(v.keyframes.scale, 1, 1)).toBe(1)
    // cut out 1..3 s: the piece after shows the recording from 3 s, and its zoom is still at the recording's 5 s
    const one = splitItem(p, 'v', 1)
    let q = splitItem(one.project, one.rightId!, 3).project
    q = { ...q, tracks: q.tracks.map((t) => ({ ...t, items: t.items.filter((it) => !(it.start === 1)).map((it) => (it.start >= 3 ? { ...it, start: it.start - 2 } : it)) })) }
    const after = applyCursorZooms(q, 'scr', curve)
    const piece = after.tracks[0].items.find((it) => (it as VideoItem).in === 3) as VideoItem
    expect(sampleKeyframes(piece.keyframes.scale, 2, 1)).toBe(1.8)
    expect(sampleKeyframes(piece.keyframes.x, 2, 0)).toBeCloseTo(-0.2 * 1920 * 1.8, 1)
    const first = after.tracks[0].items.find((it) => (it as VideoItem).in === 0) as VideoItem
    expect(first.keyframes.scale).toBeUndefined()
    expect(first.transform.scale).toBe(1)
  })

  it('no zooms takes them off', () => {
    let p = createProject({ id: 'p', width: 1920, height: 1080 })
    p = addAsset(p, screenAsset)
    p = addItem(p, createVideoItem(p.assets.scr, 0, { id: 'v' }))
    const zoomed = applyCursorZooms(p, 'scr', zoomCurve([{ start: 4, end: 7, x: 0.5, y: 0.5 }], 30))
    const off = applyCursorZooms(zoomed, 'scr', zoomCurve([], 30))
    const v = off.tracks[0].items[0] as VideoItem
    expect(v.keyframes.scale).toBeUndefined()
    expect(v.transform).toMatchObject({ scale: 1, x: 0, y: 0 })
    expect(applyCursorZooms(p, 'nothing', zoomCurve([], 30))).toBe(p)
  })
})
