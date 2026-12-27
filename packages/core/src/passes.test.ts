// Faster exports (roadmap step 21): how the frames of an export are sorted into what ffmpeg makes and what the browser draws.
import { describe, expect, it } from 'vitest'
import { addAsset, addItem, compilePictures, createProject, framesLength, createTextItem, createTrack, createVideoItem, generateCaptions, type Asset, type Project, type VideoItem } from './index'
import { colourCube, colourFunctions, colourPixel, exportPasses, framePass, PIECE_SECONDS, type PassPiece } from './passes'

const FPS = 30
const asset = {
  id: 'a1',
  kind: 'video',
  name: 'talk.mp4',
  duration: 60,
  width: 1920,
  height: 1080,
  hasAudio: true,
  status: 'ready',
  transcript: {
    language: 'en',
    engine: 'whisper',
    segments: [{ start: 0, end: 30, text: '', words: Array.from({ length: 60 }, (_, i) => ({ w: ['we', 'built', 'this', 'for', 'people'][i % 5], start: i * 0.5, end: i * 0.5 + 0.4 })) }],
  },
} as unknown as Asset

const base = () => addAsset(createProject({ name: 'p', width: 1920, height: 1080 } as never), asset)
const oneClip = (seconds: number, over: Partial<VideoItem> = {}): Project => addItem(base(), { ...createVideoItem(asset, 0, { in: 2, duration: seconds }), ...over } as VideoItem)
const passesOf = (p: Project, seconds: number) => exportPasses(p, FPS, seconds * FPS)
const counted = (pieces: PassPiece[]) => pieces.reduce((s, x) => s + x.count, 0)

/** Every frame is in exactly one piece, in order, and no piece is longer than PIECE_SECONDS. */
function wellFormed(x: ReturnType<typeof exportPasses>) {
  let at = 0
  for (const piece of x.pieces) {
    expect(piece.from).toBe(at)
    expect(piece.count).toBeGreaterThan(0)
    expect(piece.count).toBeLessThanOrEqual(PIECE_SECONDS * FPS)
    at += piece.count
    const runs = piece.kind === 'still' ? [piece.pictures] : piece.kind === 'video' ? piece.stages.flatMap((s) => ('pictures' in s ? [s.pictures] : [])) : []
    for (const r of runs) expect(r.reduce((s, x) => s + x.frames, 0)).toBe(piece.count)
  }
  expect(at).toBe(x.frames)
  expect(x.fullFrames).toBe(counted(x.pieces.filter((p) => p.kind === 'full')))
}

describe('frames sorted for an export made in parts', () => {
  it('a clip alone is footage straight from its file, in pieces of at most ten seconds, each from the right place', () => {
    const x = passesOf(oneClip(25), 25)
    wellFormed(x)
    expect(x.fullFrames).toBe(0)
    expect(x.pictures).toEqual([])
    expect(x.pieces.map((p) => p.kind)).toEqual(['video', 'video', 'video'])
    const at = x.pieces.map((p) => (p.kind === 'video' ? p.at : NaN))
    expect(at[0]).toBeCloseTo(2, 4)
    expect(at[1]).toBeCloseTo(12, 4)
    expect(at[2]).toBeCloseTo(22, 4)
    // a piece past the clip's first frame reads one more before it (HyperFrames' first frame can be shown twice)
    expect(x.pieces.map((p) => (p.kind === 'video' ? p.before : -1))).toEqual([0, 1, 1])
    const first = x.pieces[0]
    expect(first.kind === 'video' && first.covers && first.rects).toEqual([{ x: 0, y: 0, w: 1920, h: 1080 }])
  })

  it('captions are drawn once for each look they have, laid over the footage for their frames', () => {
    const p = generateCaptions(oneClip(12))
    const x = passesOf(p, 12)
    wellFormed(x)
    expect(x.fullFrames).toBe(0)
    expect(x.pictures.length).toBeGreaterThan(1)
    // far fewer pictures than frames: the browser draws a caption once, not once a frame
    expect(x.pictures.length).toBeLessThan(x.frames / 10)
    expect(x.pictures.every((q) => !q.opaque)).toBe(true)
    const piece = x.pieces[0]
    expect(piece.kind === 'video' && piece.stages.some((s) => 'pictures' in s)).toBe(true)
  })

  it('what only the browser draws stays with it: a transition, a picture in picture, a clip at another speed', () => {
    // a crossfade between two clips
    let p = addItem(base(), createVideoItem(asset, 0, { in: 0, duration: 5 }))
    p = addItem(p, createVideoItem(asset, 5, { in: 10, duration: 5 }))
    ;(p.tracks.flatMap((t) => t.items)[0] as VideoItem).transitionOut = { type: 'crossfade', duration: 0.6 }
    const fade = passesOf(p, 10)
    wellFormed(fade)
    expect(fade.fullFrames).toBeGreaterThanOrEqual(0.5 * FPS)
    expect(fade.fullFrames).toBeLessThanOrEqual(1 * FPS)
    // a smaller clip over the recording for four seconds
    const track = createTrack('video')
    const pip = { ...createVideoItem(asset, 3, { in: 20, duration: 4 }), transform: { x: 500, y: -300, scale: 0.3, rotation: 0 } } as VideoItem
    const two = addItem({ ...oneClip(10), tracks: [...oneClip(10).tracks, track] } as Project, pip, track.id)
    const over = passesOf(two, 10)
    wellFormed(over)
    expect(over.fullFrames).toBe(4 * FPS)
    expect(framePass(two, 4).kind).toBe('full')
    expect(framePass(two, 8).kind).toBe('video')
    // twice as fast
    expect(passesOf(oneClip(6, { speed: 2 }), 3).fullFrames).toBe(3 * FPS)
  })

  it('a file ffmpeg can’t show as the browser does (HDR, see-through) is the browser’s', () => {
    const x = exportPasses(oneClip(4), FPS, 4 * FPS, () => false)
    wellFormed(x)
    expect(x.fullFrames).toBe(4 * FPS)
  })

  it('a timeline with no footage is pictures the browser draws once each', () => {
    const p = addItem(base(), createTextItem(0, 'heading', { text: 'Hello', duration: 3 } as never, { width: 1920, height: 1080 }))
    const x = passesOf(p, 3)
    wellFormed(x)
    expect(x.pieces.every((q) => q.kind === 'still')).toBe(true)
    expect(x.pictures.every((q) => q.opaque)).toBe(true)
    expect(x.fullFrames).toBe(0)
  })

  it('a colour grade becomes a lookup table on the footage', () => {
    const p = oneClip(3, { grade: { curves: { master: [[0, 0.1], [1, 0.9]] } } })
    const x = passesOf(p, 3)
    wellFormed(x)
    const piece = x.pieces[0]
    const colour = piece.kind === 'video' ? piece.stages.find((s) => 'colour' in s) : undefined
    expect(colour && 'colour' in colour).toBe(true)
    if (!colour || !('colour' in colour)) return
    // the table does what the grade does: black lifted to a tenth, white brought down to nine tenths
    expect(colourPixel(colour.colour, [0, 0, 0], p.luts)[0]).toBeCloseTo(0.1, 1)
    expect(colourPixel(colour.colour, [1, 1, 1], p.luts)[0]).toBeCloseTo(0.9, 1)
  })
})

describe('colour as a lookup table', () => {
  it('reads only filters that change each pixel by itself', () => {
    expect(colourFunctions('brightness(1.1) contrast(90%) hue-rotate(20deg)')).toEqual([
      { fn: 'brightness', v: 1.1 },
      { fn: 'contrast', v: 0.9 },
      { fn: 'hue-rotate', v: 20 },
    ])
    expect(colourFunctions('')).toEqual([])
    expect(colourFunctions('blur(2px)')).toBeNull()
    expect(colourFunctions('saturate(1.2) drop-shadow(0 0 2px #000)')).toBeNull()
  })

  it('writes a .cube table that changes nothing when there is nothing to change', () => {
    const cube = colourCube({ css: '', mix: 1 }, undefined, 5)
    const lines = cube.trim().split('\n')
    expect(lines[0]).toBe('LUT_3D_SIZE 5')
    const values = lines.slice(1).filter((l) => /^[\d.]/.test(l))
    expect(values).toHaveLength(125)
    // red changes fastest, as .cube files are read
    expect(values[1].split(' ').map(Number)).toEqual([0.25, 0, 0])
    expect(values[5].split(' ').map(Number)).toEqual([0, 0.25, 0])
    expect(values[124].split(' ').map(Number)).toEqual([1, 1, 1])
  })
})

describe('the page of pictures', () => {
  it('is as long as its pictures and not a frame more, however many there are', () => {
    // HyperFrames draws every frame a length reaches into
    const drawn = (frames: number, fps: number) => Math.ceil(framesLength(frames, fps) * fps)
    for (const fps of [24, 25, 30, 50, 60]) for (let n = 1; n <= 5000; n++) if (drawn(n, fps) !== n) throw new Error(`${n} frames at ${fps} a second come out as ${drawn(n, fps)}`)
    // the counts that failed on the live site, 21 to 27 Dec 2026
    for (const n of [128, 176, 179, 239, 287, 440, 581]) {
      const html = compilePictures(createProject(), Array.from({ length: n }, () => ({ layers: [], opaque: false })), 30, { assetPath: () => '' } as never)
      const said = Number(/data-composition-id="main"[^>]* data-duration="([\d.]+)"/.exec(html)![1])
      expect(Math.ceil(said * 30)).toBe(n)
      // the last picture is still reached
      expect(Math.floor(((n - 1) / 30) * 30 + 0.01)).toBe(n - 1)
      expect(said).toBeGreaterThan((n - 1) / 30)
    }
  })
})
