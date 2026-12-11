import { describe, expect, it } from 'vitest'
import { evaluate } from './evaluate'
import { FOLLOW, applyFollow, cameraAt, fittedSize, followCamera, followKeyframes, headFromMask, headHeight, visibleShare, type PersonSample } from './follow'
import { addAsset, addItem, cutSourceRanges } from './ops'
import { createProject, createVideoItem } from './factory'
import type { Asset, Project, VideoItem } from './types'
import { sampleKeyframes } from './util'

const V = 1080 / ((1920 * 1920) / 1080) // a 16:9 recording in a 9:16 frame shows 0.316 of its width

/** Samples twice a second from `from` to `to` with the head at `x(t)`. */
const track = (from: number, to: number, x: (t: number) => number | null, y = 0.3): PersonSample[] =>
  Array.from({ length: Math.round((to - from) * 2) + 1 }, (_, i) => {
    const t = from + i / 2
    const hx = x(t)
    return { t, head: hx === null ? null : { x: hx, y } }
  })

describe('the camera', () => {
  it('holds still on a person who stays put, centred on them', () => {
    const cam = followCamera(track(10, 30, () => 0.62), V)
    expect(cam).toEqual([{ t: 10, x: 0.62 }])
    expect(cameraAt(cam, 25)).toBe(0.62)
  })

  it('ignores a lean or a gesture shorter than the wait, and moves within the middle zone not at all', () => {
    const lean = followCamera(track(0, 20, (t) => (t >= 8 && t < 8.5 ? 0.8 : 0.5)), V)
    expect(lean).toEqual([{ t: 0, x: 0.5 }])
    const sway = followCamera(track(0, 20, (t) => (t < 2 ? 0.5 : 0.5 + FOLLOW.zone * V * 0.9 * Math.sin(t))), V)
    expect(sway).toHaveLength(1)
  })

  it('pans, eased and no faster than its speed, once the person has stayed out of the middle', () => {
    const cam = followCamera(track(0, 20, (t) => (t < 6 ? 0.4 : 0.7)), V)
    expect(cam).toHaveLength(3)
    const [start, pan, end] = cam
    expect(start).toEqual({ t: 0, x: 0.4 })
    // out from 6 s; it waits FOLLOW.settle (0.75 s, the next sample at 7 s) before moving
    expect(pan).toEqual({ t: 7, x: 0.4, pan: true })
    expect(end.x).toBe(0.7)
    expect(end.t - pan.t).toBeGreaterThanOrEqual(FOLLOW.minPan)
    expect(end.t - pan.t).toBeLessThanOrEqual(FOLLOW.maxPan)
    // eased: slow at both ends, half way at the middle
    const mid = (pan.t + end.t) / 2
    expect(cameraAt(cam, mid)).toBeCloseTo(0.55, 3)
    expect(cameraAt(cam, pan.t + 0.05) - 0.4).toBeLessThan(0.01)
    expect(cameraAt(cam, 6.9)).toBe(0.4)
    expect(cameraAt(cam, 19)).toBe(0.7)
  })

  it('follows the head to the picture’s edge (the keyframes stop it there), holds where the person was last seen, and does nothing with nobody or no room', () => {
    const edge = followCamera(track(0, 10, () => 0.02), V)
    expect(edge[0].x).toBe(0.02)
    const gone = followCamera(track(0, 10, (t) => (t < 3 ? 0.3 : null)), V)
    expect(gone).toEqual([{ t: 0, x: 0.3 }])
    const late = followCamera(track(0, 10, (t) => (t < 4 ? null : 0.7)), V)
    expect(late[0].x).toBe(0.7)
    expect(followCamera(track(0, 10, () => null), V)).toEqual([])
    expect(followCamera(track(0, 10, () => 0.2), 1)).toEqual([])
    expect(followCamera([], V)).toEqual([])
  })

  it('starts on where the person is over the first seconds, not on one odd first look', () => {
    expect(followCamera(track(0, 10, (t) => (t === 0 ? 0.9 : 0.4)), V)).toEqual([{ t: 0, x: 0.4 }])
  })

  it('pans to where the person settles, not to where they are passing through', () => {
    // walking right: 0.6 for a second, then stopping at 0.75
    const cam = followCamera(track(0, 20, (t) => (t < 6 ? 0.4 : t < 7.5 ? 0.6 : 0.75)), V)
    expect(cam).toHaveLength(3)
    expect(cam[2].x).toBe(0.75)
  })

  it('stays put when the person steps out and comes straight back', () => {
    // out for a second (long enough to count), back before the camera would get there
    expect(followCamera(track(0, 20, (t) => (t >= 6 && t <= 7 ? 0.7 : 0.5)), V)).toEqual([{ t: 0, x: 0.5 }])
  })

  it('counts a new move only from the end of the pan in hand', () => {
    // over to 0.85 at 6 s (a long pan, 7–8.2 s), then back to 0.5 at 8 s, during it
    const cam = followCamera(track(0, 20, (t) => (t < 6 ? 0.2 : t < 8 ? 0.85 : 0.5)), V)
    expect(cam.map((c) => [c.t, c.x])).toEqual([
      [0, 0.2],
      [7, 0.2],
      [8.2, 0.85],
      [9.5, 0.85],
      [cam[4].t, 0.5],
    ])
  })

  it('between two points it holds unless the first is a pan', () => {
    const points = [{ t: 0, x: 0.3 }, { t: 5, x: 0.6 }]
    expect(cameraAt(points, 2.5)).toBe(0.3)
    expect(cameraAt([{ ...points[0], pan: true }, points[1]], 2.5)).toBeCloseTo(0.45, 6)
  })

  it('the head’s height is the middle of where it was seen', () => {
    expect(headHeight(track(0, 4, () => 0.5, 0.28))).toBe(0.28)
    expect(headHeight(track(0, 4, () => null))).toBe(0.5)
  })
})

describe('the camera on a short’s pieces', () => {
  const asset: Asset = { id: 'rec', kind: 'video', name: 'talk.mp4', src: '/t.mp4', duration: 120, width: 1920, height: 1080, hasAudio: true }
  function short(): Project {
    let p = addAsset(createProject({ width: 1080, height: 1920 }), asset)
    p = addItem(p, createVideoItem(asset, 0, { id: 'v', in: 40, duration: 20, fit: 'cover' }))
    // a pause cut out at 48–48.5 s of the recording: two pieces, back to back
    return cutSourceRanges(p, 'v', [{ start: 48, end: 48.5 }])
  }
  const pieces = (p: Project) => p.tracks.find((t) => t.main)!.items as VideoItem[]
  /** Where the recording's point `x` (a fraction of its width) is drawn on the canvas, at local time `t` of a piece. */
  const drawnAt = (p: Project, it: VideoItem, x: number, t: number) => {
    const { w } = fittedSize(p, it)
    const tx = sampleKeyframes(it.keyframes.x, t, it.transform.x)
    const sc = sampleKeyframes(it.keyframes.scale, t, it.transform.scale)
    return p.width / 2 + tx + (x - 0.5) * w * sc
  }

  it('the person is drawn in the frame’s middle, through the cut, and the pan carries on across it', () => {
    // the person walks across at 46.5 s: the camera waits, then pans from 47.5 s for 1.2 s, through the cut at 48 s
    const samples = track(40, 60, (t) => (t < 46.5 ? 0.2 : 0.8))
    const p = applyFollow(short(), 'rec', samples)
    const [a, b] = pieces(p)
    expect(visibleShare(p, a)).toBeCloseTo(V, 3)
    // before the move: the head at 0.2 is in the middle of the 1080 px frame
    expect(drawnAt(p, a, 0.2, 1)).toBeCloseTo(540, 0)
    // after it, in the second piece (source 48.5 s on): the head at 0.8 is in the middle
    expect(drawnAt(p, b, 0.8, 5)).toBeCloseTo(540, 0)
    // the second piece starts part way through the pan and finishes it
    expect(b.keyframes.x!.length).toBeGreaterThan(2)
    // never past the picture's edge: the frame stays covered
    const { w } = fittedSize(p, a)
    for (const it of [a, b]) for (const k of it.keyframes.x ?? []) expect(Math.abs(k.value)).toBeLessThanOrEqual((w - 1080) / 2 + 0.1)
    // the first piece holds, then pans in steps; the second starts where the camera is at source 49 s
    expect(a.keyframes.x!.length).toBeGreaterThan(3)
    expect(a.transform.x).toBe(a.keyframes.x![0].value)
    const cam = followCamera(samples, V)
    expect(b.keyframes.x![0].value).toBeCloseTo(-(cameraAt(cam, 48.5) - 0.5) * w, 0)
    expect(cameraAt(cam, 48.5)).toBeGreaterThan(0.25)
    expect(cameraAt(cam, 48.5)).toBeLessThan(0.79)
  })

  it('a person who stays put is one fixed offset, with no keyframes', () => {
    const p = applyFollow(short(), 'rec', track(40, 60, () => 0.6))
    for (const it of pieces(p)) {
      expect(it.keyframes.x).toBeUndefined()
      expect(drawnAt(p, it, 0.6, 1)).toBeCloseTo(540, 0)
    }
  })

  it('at a punch-in the person stays in the middle and the wider picture still covers the frame', () => {
    let p = short()
    const [a] = pieces(p)
    a.keyframes = { scale: [{ t: 0, value: 1 }, { t: 2, value: 1.15 }, { t: 8, value: 1.15 }] }
    p = applyFollow(p, 'rec', track(40, 60, () => 0.1))
    const it = pieces(p)[0]
    expect(drawnAt(p, it, 0.1, 0)).toBeLessThan(500) // at scale 1 the picture's edge stops the camera short of 0.1
    expect(drawnAt(p, it, 0.1, 5)).toBeGreaterThan(drawnAt(p, it, 0.1, 0) + 30) // zoomed in, there is room to centre more
    const { w } = fittedSize(p, it)
    for (const k of it.keyframes.x!) expect(Math.abs(k.value)).toBeLessThanOrEqual((w * sampleKeyframes(it.keyframes.scale, k.t, 1) - 1080) / 2 + 0.1)
  })

  it('leaves alone what has no room to move, a frozen clip, and other recordings', () => {
    let p = addAsset(createProject({ width: 1920, height: 1080 }), asset)
    p = addItem(p, createVideoItem(asset, 0, { id: 'w', in: 0, duration: 10, fit: 'cover' }))
    const same = applyFollow(p, 'rec', track(0, 10, (t) => (t < 3 ? 0.2 : 0.8)))
    expect((same.tracks[0].items[0] as VideoItem).keyframes.x).toBeUndefined()
    const frozen = short()
    pieces(frozen)[0].freezeAt = 41
    expect(followKeyframes(frozen, pieces(frozen)[0], followCamera(track(40, 60, () => 0.3), V))).toEqual([])
    const other = applyFollow(short(), 'someone-else', track(40, 60, () => 0.3))
    expect(pieces(other).every((it) => !it.keyframes.x && it.transform.x === 0)).toBe(true)
  })

  it('the renderer draws it where the keyframes say', () => {
    const p = applyFollow(short(), 'rec', track(40, 60, () => 0.7))
    const layer = evaluate(p, 3).layers.find((l) => l.type === 'video')!
    const { w } = fittedSize(p, pieces(p)[0])
    // the picture's box centre moved left so that 0.7 of its width is at the frame's middle
    expect(layer.box.cx + (0.7 - 0.5) * w).toBeCloseTo(540, 0)
  })
})

describe('the head in a mask', () => {
  /** A w × h mask with a person: a head circle and shoulders below it. */
  function person(w: number, h: number, cx: number, headTop: number): Float32Array {
    const m = new Float32Array(w * h)
    const r = h * 0.12
    const cy = headTop + r
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const inHead = (x - cx) ** 2 + (y - cy) ** 2 <= r * r
        const inBody = y > cy + r * 0.8 && Math.abs(x - cx) <= r * 2.4 + (y - cy) * 0.4
        if (inHead || inBody) m[y * w + x] = 1
      }
    return m
  }
  it('finds the head’s middle, not the body’s, and where its band sits', () => {
    const w = 448
    const h = 256
    const head = headFromMask(person(w, h, 300, 40), w, h)!
    expect(head.x).toBeCloseTo(300 / w, 2)
    expect(head.y).toBeGreaterThan(40 / h)
    expect(head.y).toBeLessThan(0.45)
    // a person leaning: the shoulders stay, the head moves, the answer follows the head
    const lean = person(w, h, 300, 40)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (y < 40 + h * 0.24) lean[y * w + x] = 0
    const leaned = person(w, h, 360, 40)
    for (let y = 0; y < 40 + h * 0.24; y++) for (let x = 0; x < w; x++) lean[y * w + x] = leaned[y * w + x]
    expect(headFromMask(lean, w, h)!.x).toBeCloseTo(360 / w, 1)
  })
  it('follows the taller person’s head when a second person stands close beside them', () => {
    const w = 448
    const h = 256
    const m = person(w, h, 180, 30)
    const second = person(w, h, 265, 70)
    for (let i = 0; i < m.length; i++) m[i] = Math.max(m[i], second[i])
    expect(headFromMask(m, w, h)!.x).toBeCloseTo(180 / w, 1)
    expect(Math.abs(headFromMask(m, w, h)!.x - 180 / w)).toBeLessThan(0.03)
  })

  it('ignores stray pixels above the head, reads 0..255 masks, and says nobody for an empty or tiny mask', () => {
    const w = 448
    const h = 256
    const m = person(w, h, 120, 60)
    m[5 * w + 400] = 1
    expect(headFromMask(m, w, h)!.x).toBeCloseTo(120 / w, 2)
    const bytes = Uint8Array.from(m, (v) => Math.round(v * 255))
    expect(headFromMask(bytes, w, h, 255)).toEqual(headFromMask(m, w, h))
    // a 0..255 mask's faint haze (a quarter, the model unsure) over the picture's right is not person
    const hazy = Uint8Array.from(bytes)
    for (let y = 20; y < h; y++) for (let x = 300; x < w; x++) hazy[y * w + x] = Math.max(hazy[y * w + x], 60)
    expect(headFromMask(hazy, w, h, 255)).toEqual(headFromMask(m, w, h))
    expect(headFromMask(new Float32Array(w * h), w, h)).toBeNull()
    const speck = new Float32Array(w * h)
    for (let i = 0; i < 300; i++) speck[100 * w + i] = 1
    expect(headFromMask(speck, w, h)).toBeNull()
  })
})
