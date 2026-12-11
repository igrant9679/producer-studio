import { describe, expect, it } from 'vitest'
import { evaluate } from './evaluate'
import { createProject, createVideoItem } from './factory'
import { applyFollow, fittedSize } from './follow'
import { addAsset, addItem, cutSourceRanges } from './ops'
import { FACE_Y, PUNCH, applyPunchIns, jumpCuts, punchMoments, punchPieces, punchStyleOf } from './punchIn'
import type { Asset, Project, Transcript, TranscriptWord, VideoItem } from './types'
import { sampleKeyframes } from './util'

/** Sentences of ten words, 0.35 s a word, 0.6 s between: sentence s starts at 0.5 + 4.1·s. `say` gives some their words. */
function talk(n: number, say: Record<number, string> = {}): Transcript {
  const words: TranscriptWord[] = []
  let t = 0.5
  for (let s = 0; s < n; s++) {
    const own = say[s]?.split(' ')
    for (let k = 0; k < 10; k++) {
      const w = own?.[k] ?? (k === 9 ? `end${s}.` : `s${s}w${k}`)
      words.push({ w, start: Math.round(t * 1000) / 1000, end: Math.round((t + 0.3) * 1000) / 1000 })
      t += 0.35
    }
    t += 0.6
  }
  return { language: 'en', engine: 'test', segments: [{ start: words[0].start, end: words[words.length - 1].end, text: '', words }] }
}
const sentence = (s: number) => 0.5 + 4.1 * s

// a number in sentence 3, another one sentence later (too close: one push), a list in sentence 8
const T = talk(10, {
  3: 'Last year we grew 40 percent with one simple change.',
  4: 'That was 3 times more than the year before it.',
  8: 'There are three ways to do this right now today.',
})
const asset: Asset = { id: 'rec', kind: 'video', name: 'talk.mp4', src: '/t.mp4', duration: 41, width: 1920, height: 1080, hasAudio: true, transcript: T }

/** A 9:16 short of the whole talk, with pauses cut at 6–6.5, 10–10.4 and 26–26.5 s, and a 0.4 s piece left at 30.1 s. */
function short(): Project {
  let p = addAsset(createProject({ width: 1080, height: 1920 }), asset)
  p = addItem(p, createVideoItem(asset, 0, { id: 'v', in: 0, duration: 41, fit: 'cover' }))
  return cutSourceRanges(p, 'v', [
    { start: 6, end: 6.5 },
    { start: 10, end: 10.4 },
    { start: 26, end: 26.5 },
    { start: 29.5, end: 30.1 },
    { start: 30.5, end: 31 },
  ])
}
const scaleAt = (it: VideoItem, local: number) => sampleKeyframes(it.keyframes.scale, local, it.transform.scale)
const yAt = (it: VideoItem, local: number) => sampleKeyframes(it.keyframes.y, local, it.transform.y)
/** The piece playing at timeline time `t`. */
const pieceAt = (p: Project, t: number) => punchPieces(p, 'rec').find((i) => t >= i.start && t < i.start + i.duration)!

describe('where the zooms go', () => {
  it('finds the jump cuts: where a piece follows straight on but skips part of the recording', () => {
    const p = short()
    const starts = punchPieces(p, 'rec').map((i) => i.start)
    expect(jumpCuts(p, 'rec')).toEqual(starts.slice(1))
    // a clip split with nothing taken out is not a jump cut
    let q = addAsset(createProject({ width: 1080, height: 1920 }), asset)
    q = addItem(q, createVideoItem(asset, 0, { id: 'a', in: 0, duration: 5, fit: 'cover' }))
    q = addItem(q, createVideoItem(asset, 5, { id: 'b', in: 5, duration: 5, fit: 'cover' }))
    expect(jumpCuts(q, 'rec')).toEqual([])
    // nor a gap between two pieces
    let g = addAsset(createProject({ width: 1080, height: 1920 }), asset)
    g = addItem(g, createVideoItem(asset, 0, { id: 'a', in: 0, duration: 5, fit: 'cover' }))
    g = addItem(g, createVideoItem(asset, 7, { id: 'b', in: 9, duration: 5, fit: 'cover' }))
    // (the main track closes gaps up: open one again by hand)
    g = structuredClone(g)
    for (const t of g.tracks) for (const i of t.items) if (i.id === 'b') i.start = 7
    expect(jumpCuts(g, 'rec')).toEqual([])
  })

  it('finds the key moments in what is said (a number, a list), one push per few seconds', () => {
    const moments = punchMoments(short(), 'rec')
    expect(moments).toHaveLength(2)
    // sentence 3, less the 0.9 s cut before it, held at most PUNCH.hold
    expect(moments[0].start).toBeCloseTo(sentence(3) - 0.9, 2)
    expect(moments[0].end - moments[0].start).toBeLessThanOrEqual(PUNCH.hold + 1e-6)
    // the list in sentence 8, less the 2.5 s cut before it
    expect(moments[1].start).toBeCloseTo(sentence(8) - 2.5, 2)
    expect(moments.map((m) => m.why).join(' ')).toMatch(/40%/)
  })
})

describe('the styles', () => {
  it('smooth: every other shot a little closer after each cut, and an eased push on a key moment', () => {
    const p = applyPunchIns(short(), 'rec', { style: 'smooth' })
    const ps = punchPieces(p, 'rec')
    // the shots alternate; the 0.4 s piece keeps the shot before it rather than flicking
    const bases = ps.map((i) => scaleAt(i, Math.min(0.05, i.duration / 2)))
    expect(bases.slice(0, 3)).toEqual([1, PUNCH.smooth.cut, 1])
    const tiny = ps.findIndex((i) => i.duration < PUNCH.minPiece)
    expect(tiny).toBeGreaterThan(0)
    expect(bases[tiny]).toBe(bases[tiny - 1])
    // the number: eases in at the line, all the way in after PUNCH.smooth.in, back out after
    const [m] = punchMoments(short(), 'rec')
    const it = pieceAt(p, m.start)
    const local = m.start - it.start
    expect(scaleAt(it, local + PUNCH.smooth.in / 2)).toBeGreaterThan(scaleAt(it, local))
    expect(scaleAt(it, local + PUNCH.smooth.in / 2)).toBeLessThan(PUNCH.smooth.moment)
    expect(scaleAt(it, local + PUNCH.smooth.in + 0.1)).toBe(PUNCH.smooth.moment)
    expect(scaleAt(it, m.end - it.start + PUNCH.smooth.out + 0.1)).toBe(scaleAt(it, 0))
  })

  it('a shot that starts inside a key moment starts zoomed in', () => {
    // a cut between two words after the number (15.2 s in the recording): the piece after it starts part way through the moment
    const base = short()
    const p = applyPunchIns(cutSourceRanges(base, punchPieces(base, 'rec')[2].id, [{ start: 15.21, end: 15.24 }]), 'rec', { style: 'smooth' })
    const [m] = punchMoments(p, 'rec')
    const it = punchPieces(p, 'rec').find((i) => i.start > m.start && i.start < m.end)!
    expect(it).toBeTruthy()
    expect(scaleAt(it, 0.01)).toBe(PUNCH.smooth.moment)
  })

  it('quick: snaps in and out, no ease', () => {
    const p = applyPunchIns(short(), 'rec', { style: 'quick' })
    const [m] = punchMoments(short(), 'rec')
    const it = pieceAt(p, m.start)
    const local = m.start - it.start
    expect(scaleAt(it, local - 0.01)).not.toBe(PUNCH.quick.moment)
    expect(scaleAt(it, local + 0.01)).toBe(PUNCH.quick.moment)
    expect(scaleAt(it, m.end - it.start - 0.01)).toBe(PUNCH.quick.moment)
    expect(scaleAt(it, m.end - it.start + 0.01)).toBe(scaleAt(it, 0))
    expect(punchPieces(p, 'rec').map((i) => scaleAt(i, 0.01)).slice(0, 2)).toEqual([1, PUNCH.quick.cut])
  })

  it('slow push: each shot creeps in steadily, starting again at each cut', () => {
    const p = applyPunchIns(short(), 'rec', { style: 'slow' })
    for (const it of punchPieces(p, 'rec')) {
      expect(scaleAt(it, 0)).toBe(1)
      expect(scaleAt(it, it.duration)).toBeCloseTo(Math.min(PUNCH.slow.max, 1 + PUNCH.slow.rate * it.duration), 3)
      expect(scaleAt(it, it.duration / 2)).toBeCloseTo((1 + scaleAt(it, it.duration)) / 2, 3)
    }
  })

  it('none takes them off; choosing again replaces rather than adds; the current style can be told', () => {
    const plain = short()
    const smooth = applyPunchIns(plain, 'rec', { style: 'smooth' })
    expect(punchStyleOf(smooth, 'rec')).toBe('smooth')
    const quick = applyPunchIns(smooth, 'rec', { style: 'quick' })
    expect(punchStyleOf(quick, 'rec')).toBe('quick')
    expect(punchPieces(quick, 'rec').map((i) => i.keyframes.scale)).toEqual(punchPieces(applyPunchIns(plain, 'rec', { style: 'quick' }), 'rec').map((i) => i.keyframes.scale))
    const none = applyPunchIns(quick, 'rec', { style: 'none' })
    expect(punchStyleOf(none, 'rec')).toBe('none')
    for (const it of punchPieces(none, 'rec')) {
      expect(it.keyframes.scale).toBeUndefined()
      expect(it.keyframes.y).toBeUndefined()
      expect([it.transform.scale, it.transform.y]).toEqual([1, 0])
    }
    expect(punchStyleOf(plain, 'rec')).toBe('none')
  })

  it('tells the style of a project that has been saved and loaded (its fields may come back in another order)', () => {
    const saved = applyPunchIns(short(), 'rec', { style: 'smooth' })
    const reorder = (v: unknown): unknown =>
      Array.isArray(v) ? v.map(reorder) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).reverse().map(([k, x]) => [k, reorder(x)])) : v
    expect(punchStyleOf(reorder(saved) as Project, 'rec')).toBe('smooth')
  })
})

describe('around the face, inside the picture', () => {
  it('the face stays where it is on screen as the frame pushes in, and the picture still fills the frame', () => {
    const faceY = 0.3
    const p = applyPunchIns(short(), 'rec', { style: 'smooth', faceY })
    const [m] = punchMoments(short(), 'rec')
    const it = pieceAt(p, m.start)
    const { h } = fittedSize(p, it)
    for (const local of [0, m.start - it.start + 0.2, m.start - it.start + 1]) {
      const s = scaleAt(it, local)
      const layerAt = evaluate(p, it.start + local).layers.find((l) => l.type === 'video')!
      // the face: drawn at the same height as with no zoom
      expect(layerAt.box.cy + (faceY - 0.5) * h * s).toBeCloseTo(960 + (faceY - 0.5) * h, 0)
      // no edge showing above or below
      expect(Math.abs(yAt(it, local))).toBeLessThanOrEqual((h * s - 1920) / 2 + 0.05)
    }
    expect(FACE_Y).toBeLessThan(0.5)
  })

  it('with follow-the-speaker after it, the person is kept in the middle at the zoomed size; zooms put on after keep the picture inside', () => {
    const samples = Array.from({ length: 83 }, (_, i) => ({ t: i / 2, head: { x: 0.25, y: 0.3 } }))
    const zoomed = applyFollow(applyPunchIns(short(), 'rec', { style: 'smooth', faceY: 0.3 }), 'rec', samples)
    const it = punchPieces(zoomed, 'rec')[1]
    const layer = evaluate(zoomed, it.start + 0.2).layers.find((l) => l.type === 'video')!
    const s = scaleAt(it, 0.2)
    expect(s).toBe(PUNCH.smooth.cut)
    expect(layer.box.cx + (0.25 - 0.5) * layer.box.width * s).toBeCloseTo(540, 0)
    // the person at the picture's far left, followed while zoomed, then the zooms taken off: the sideways shift is
    // pulled back inside the picture at scale 1
    const atEdge = samples.map((x) => ({ ...x, head: { x: 0.05, y: 0.3 } }))
    const followed = applyFollow(applyPunchIns(short(), 'rec', { style: 'quick' }), 'rec', atEdge)
    expect(punchPieces(followed, 'rec').some((piece) => Math.abs(piece.transform.x) > (fittedSize(followed, piece).w - 1080) / 2 + 1)).toBe(true)
    const off = applyPunchIns(followed, 'rec', { style: 'none' })
    for (const piece of punchPieces(off, 'rec')) {
      const room = (fittedSize(off, piece).w - 1080) / 2
      for (const v of [piece.transform.x, ...(piece.keyframes.x ?? []).map((k) => k.value)]) expect(Math.abs(v)).toBeLessThanOrEqual(room + 0.05)
    }
  })

  it('leaves other clips, other recordings and stills alone', () => {
    let p = short()
    const other: Asset = { ...asset, id: 'other' }
    p = addAsset(p, other)
    p = addItem(p, createVideoItem(other, 50, { id: 'o', in: 0, duration: 5, fit: 'cover' }))
    const after = applyPunchIns(p, 'rec', { style: 'quick' })
    const o = after.tracks.flatMap((t) => t.items).find((i) => i.id === 'o') as VideoItem
    expect(o.keyframes.scale).toBeUndefined()
    expect(o.transform.scale).toBe(1)
    expect(applyPunchIns(p, 'nothing', { style: 'quick' })).toBe(p)
  })
})
