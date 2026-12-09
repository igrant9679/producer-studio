// Reveals on the beat (part 5c): onTheBeat, the tempo fit, the music's beats on the timeline, reveals placed and
// retimed. The plan's tests: 0.1 s from a beat moves, 0.3 s doesn't; order, gaps and the settle kept; switch off
// changes nothing; Retime leaves a hand-moved reveal alone; a steady beat gives a grid, an unsteady one the raw beats.
import { describe, expect, it } from 'vitest'
import type { Beat } from './beats'
import { addAsset, addItem, createAudioItem, createProject, createTrack, createVideoItem, generateCaptions } from './index'
import { BEAT_WINDOW, assetBeats, beatGrid, clipBeats, musicBeats, onTheBeat, retimeReveals, revealCount } from './onBeat'
import { applyGraphics, placeBeats } from './overlays'
import { type SceneFrame, markReveals, motionItems, revealTimes } from './sceneLayout'
import { HOUSE_PALETTE } from './sceneStyle'
import type { Asset, Item, Project, TranscriptWord } from './types'

const grid = (from: number, step: number, n: number) => Array.from({ length: n }, (_, i) => Math.round((from + i * step) * 1000) / 1000)

describe('onTheBeat', () => {
  it('a reveal 0.1 s from a beat moves onto it; one 0.3 s away stays', () => {
    const beats = [1, 1.5, 2, 2.5, 3]
    expect(onTheBeat([1.6], beats)).toEqual([1.5])
    expect(onTheBeat([1.9], beats)).toEqual([2])
    expect(onTheBeat([5.3], [5, 6])).toEqual([5.3])
    // the window is 0.15 s: just inside moves, just outside stays
    expect(BEAT_WINDOW).toBe(0.15)
    expect(onTheBeat([2.14], [2])).toEqual([2])
    expect(onTheBeat([2.16], [2])).toEqual([2.16])
  })

  it('keeps order and the gap between reveals: a move that would bunch two is not made', () => {
    // both nearest the same beat: only one may take it
    const out = onTheBeat([1.9, 2.1], [2, 3])
    expect(out[1] - out[0]).toBeGreaterThanOrEqual(0.2 - 1e-9)
    expect(out).toEqual([...out].sort((a, b) => a - b))
    // reveals 0.4 s apart, beats 0.5 s apart: each lands on its own beat, the gap at least 0.35
    const spaced = onTheBeat([1.1, 1.55, 2.05], grid(0, 0.5, 10))
    expect(spaced).toEqual([1, 1.5, 2])
    // a move that brings two closer than the gap is undone
    const tight = onTheBeat([1.0, 1.4], [1.0, 1.52], { gap: 0.35 })
    expect(tight[1] - tight[0]).toBeGreaterThanOrEqual(0.35 - 1e-9)
  })

  it('never before the scene settles or past its last reveal', () => {
    expect(onTheBeat([1.05], [0.95], { from: 1 })).toEqual([1.05])
    expect(onTheBeat([7.9], [8], { to: 7.95 })).toEqual([7.9])
    expect(onTheBeat([7.9], [8], { to: 8 })).toEqual([8])
  })

  it('no beats: nothing moves', () => {
    expect(onTheBeat([1.23, 4.56], [])).toEqual([1.23, 4.56])
  })
})

describe('the beat from onsets', () => {
  it('a steady beat gives an even grid and its tempo', () => {
    // 120 bpm with a little timing slop and a missed beat
    const onsets = grid(0.31, 0.5, 24).filter((_, i) => i !== 7).map((t, i) => t + (i % 3 === 0 ? 0.012 : -0.008))
    const r = beatGrid(onsets)
    expect(r.steady).toBe(true)
    expect(r.bpm).toBeCloseTo(120, 0)
    // the grid fills the missed beat and sits on the onsets
    expect(r.times.length).toBeGreaterThanOrEqual(24)
    for (const t of onsets) expect(Math.min(...r.times.map((g) => Math.abs(g - t)))).toBeLessThan(0.03)
  })

  it('an unsteady one gives the onsets as they are', () => {
    const onsets = [0.2, 0.9, 1.25, 2.4, 2.65, 3.9, 4.1, 5.55, 6.2, 6.33, 7.8, 8.05]
    const r = beatGrid(onsets)
    expect(r.steady).toBe(false)
    expect(r.bpm).toBeUndefined()
    expect(r.times).toEqual(onsets)
  })

  it('a beat that wobbles 50 ms either way, or onsets too far apart to show a tempo: as they are', () => {
    const wobble = Array.from({ length: 20 }, (_, i) => Math.round((1 + i * 0.5 + (i % 2 ? 0.05 : -0.05)) * 1000) / 1000)
    expect(beatGrid(wobble)).toEqual({ times: wobble, steady: false })
    const sparse = [1, 3.5, 6.5, 9, 12, 14.5, 17.5, 20, 23, 25.5]
    expect(beatGrid(sparse)).toEqual({ times: sparse, steady: false })
    // two in three on the beat, the rest hits between beats: most gaps are not whole beats, so not a steady grid
    const busy = grid(1, 0.5, 13).flatMap((t, i) => (i % 2 === 1 && i < 14 ? [t, Math.round((t + 0.22) * 1000) / 1000] : [t])).sort((a, b) => a - b)
    expect(busy.length).toBe(19)
    expect(beatGrid(busy)).toEqual({ times: busy, steady: false })
  })

  it('too few onsets: as they are', () => {
    expect(beatGrid([1, 1.5, 2])).toEqual({ times: [1, 1.5, 2], steady: false })
  })
})

const song = (over: Partial<Asset> = {}): Asset => ({ id: 'm', kind: 'audio', name: 'Music', src: '/m.m4a', duration: 30, ...over })

describe('the music’s beats on the timeline', () => {
  it('the composer’s grid first; else read from the waveform', () => {
    expect(assetBeats(song({ beats: { bpm: 120, times: [0, 0.5, 1] }, waveform: [0, 1, 0, 1] }))).toEqual([0, 0.5, 1])
    // a click every half second at 50 peaks a second
    const wave = Array.from({ length: 50 * 12 }, (_, k) => (k % 25 === 3 ? 0.9 : 0.05))
    const read = assetBeats(song({ waveform: wave, waveformRate: 50 }))
    expect(read.length).toBeGreaterThan(18)
    expect(read[1] - read[0]).toBeCloseTo(0.5, 1)
    expect(assetBeats(song())).toEqual([])
  })

  it('a clip’s trim and start move its beats; only music clips count', () => {
    const a = song({ beats: { times: grid(0, 0.5, 60) } })
    let p = addAsset(createProject({ id: 'p' }), a)
    const music = createTrack('audio', { name: 'Music', items: [createAudioItem(a, 2, { id: 'c', in: 1, duration: 3 })] })
    p = { ...p, tracks: [...p.tracks, music] }
    // from 1 s into the file, placed at 2 s: the file's 1.0 s beat is at 2 s
    // (a beat on the clip's very end is past it)
    expect(clipBeats(p, music.items[0] as never)).toEqual([2, 2.5, 3, 3.5, 4, 4.5])
    expect(musicBeats(p)).toEqual([2, 2.5, 3, 3.5, 4, 4.5])
    // a voice on another track, with no beat of its own, is not music (even one whose waveform has a beat in it)
    const voice = song({ id: 'v', waveform: Array.from({ length: 50 * 12 }, (_, k) => (k % 25 === 3 ? 0.9 : 0.05)), waveformRate: 50 })
    const q = addAsset(createProject({ id: 'q' }), voice)
    const vt = createTrack('audio', { name: 'Voiceover', items: [createAudioItem(voice, 0, { duration: 3 })] })
    expect(musicBeats({ ...q, tracks: [...q.tracks, vt] })).toEqual([])
  })
})

const frame = (over: Partial<SceneFrame> = {}): SceneFrame => ({
  start: 10,
  duration: 8,
  voiceStart: 10.5,
  voiceDuration: 6,
  words: 'first we plan then we build then we ship'.split(' ').map((w, i) => ({ w, start: i * 0.6 })),
  width: 1920,
  height: 1080,
  pal: HOUSE_PALETTE,
  ...over,
})

describe('reveals placed on the beat', () => {
  // words: plan at 1.2 → 11.55 after the lead-in, build 3.0 → 13.35, ship 4.8 → 15.15
  it('each reveal moves to the beat near its word, at most 0.15 s; the settle and gap kept', () => {
    const plain = revealTimes(['plan', 'build', 'ship'], frame())
    expect(plain).toEqual([11.55, 13.35, 15.15])
    const beats = [11.45, 12.2, 13.5, 15.6]
    const f = frame({ beats })
    const on = revealTimes(['plan', 'build', 'ship'], f)
    // 0.1 and 0.15 away move; 0.45 away stays
    expect(on).toEqual([11.45, 13.5, 15.15])
    expect(f.reveals?.map((r) => [r.at, r.t])).toEqual([[11.55, 11.45], [13.35, 13.5], [15.15, 15.15]])
    // never before the scene settles (start + 0.6)
    const early = revealTimes(['first'], frame({ words: [{ w: 'first', start: 0 }], beats: [10.5] }))
    expect(early[0]).toBeGreaterThanOrEqual(10.6)
  })

  it('switch off (no beats): the same times as before 5c', () => {
    expect(revealTimes(['plan', 'build', 'ship'], frame({ beats: [] }))).toEqual(revealTimes(['plan', 'build', 'ship'], frame()))
  })

  it('each part is marked with its leader’s time on the words and how long after it it comes', () => {
    const f = frame({ beats: [11.45, 13.5] })
    const parts = markReveals(motionItems(['plan', 'build', 'ship'], f), f)
    const marked = parts.filter((p) => p.item.reveal)
    // a marker and a label per point; the backdrop before the first reveal is not marked
    expect(marked.length).toBe(6)
    expect(parts.some((p) => !p.item.reveal)).toBe(true)
    const first = marked.filter((p) => p.item.reveal!.at === 11.55)
    expect(first.length).toBe(2)
    for (const p of first) expect(p.item.start).toBeCloseTo(11.45, 3)
    for (const p of marked) expect(p.item.reveal!.t).toBe(p.item.start)
  })
})

/** A project of one scene's points placed without beats, with a music track whose beats are given. */
function scene(beats: number[]): Project {
  const f = frame()
  const parts = markReveals(motionItems(['plan', 'build', 'ship'], f), f)
  const a = song({ beats: { times: beats } })
  let p = addAsset(createProject({ id: 'p' }), a)
  const shapes = createTrack('overlay', { name: 'Graphics', items: parts.filter((x) => x.layer === 'shape').map((x) => x.item) })
  const texts = createTrack('text', { name: 'Text', items: parts.filter((x) => x.layer === 'text').map((x) => x.item) })
  const music = createTrack('audio', { name: 'Music', items: [createAudioItem(a, 0, { id: 'mus', duration: 30 })] })
  p = { ...p, tracks: [...p.tracks, shapes, texts, music] }
  return p
}
const marked = (p: Project): Item[] => p.tracks.flatMap((t) => t.items).filter((i) => i.reveal)

describe('Retime to the music', () => {
  it('moves the reveals Producer placed onto the new beats, keeping each part’s end', () => {
    const p = scene([])
    const r = retimeReveals(p, [11.45, 13.5])
    expect(r.moved).toBe(4)
    const lead = marked(r.project).filter((i) => i.reveal!.at === 11.55)
    for (const i of lead) {
      expect(i.start).toBeCloseTo(11.45, 3)
      expect(i.start + i.duration).toBeCloseTo(18, 3)
      expect(i.reveal!.t).toBe(i.start)
    }
    // and back on the words with no beats
    const back = retimeReveals(r.project, null)
    expect(back.moved).toBe(4)
    expect(marked(back.project).filter((i) => i.reveal!.at === 11.55).every((i) => Math.abs(i.start - 11.55) < 1e-6)).toBe(true)
  })

  it('a part that comes after its leader keeps that offset', () => {
    const p = scene([])
    const late: Item = { ...p.tracks.find((t) => t.name === 'Text')!.items[0], id: 'late', start: 11.9, duration: 6.1, reveal: { at: 11.55, off: 0.35, t: 11.9, lo: 10.6, hi: 16.8 } }
    const q: Project = { ...p, tracks: p.tracks.map((t) => (t.name === 'Text' ? { ...t, items: [...t.items, late] } : t)) }
    const r = retimeReveals(q, [11.45, 13.5])
    expect(r.project.tracks.flatMap((t) => t.items).find((i) => i.id === 'late')!.start).toBeCloseTo(11.8, 3)
  })

  it('leaves a reveal moved by hand where it was put', () => {
    const p = scene([])
    const handMoved = marked(p).find((i) => i.reveal!.at === 13.35)!
    const moved: Project = { ...p, tracks: p.tracks.map((t) => ({ ...t, items: t.items.map((i) => (i.id === handMoved.id ? { ...i, start: 14 } : i)) })) }
    expect(revealCount(moved)).toBe(revealCount(p) - 1)
    const r = retimeReveals(moved, [11.45, 13.5])
    const after = r.project.tracks.flatMap((t) => t.items).find((i) => i.id === handMoved.id)!
    expect(after.start).toBe(14)
    // its untouched partner did move
    const partner = marked(r.project).find((i) => i.reveal!.at === 13.35 && i.id !== handMoved.id)!
    expect(partner.start).toBeCloseTo(13.5, 3)
  })

  it('nothing to move: the same project', () => {
    const p = scene([])
    expect(retimeReveals(p, []).project).toBe(p)
    const none = createProject({ id: 'n' })
    expect(retimeReveals(none, [1, 2]).project).toBe(none)
  })
})

describe('graphics over footage on the beat', () => {
  const ws = (text: string, from: number, step = 0.5): TranscriptWord[] => text.split(' ').map((w, i) => ({ w, start: from + i * step, end: from + i * step + 0.4 }))
  const rec: Asset = { id: 'rec', kind: 'video', name: 'me.mp4', src: '/r.mp4', duration: 60, width: 1920, height: 1080, hasAudio: true, transcript: { language: 'en', engine: 'test', segments: [{ start: 0, end: 40, text: '', words: ws('first plan then build then ship it all', 30) }] } }
  const list = (): Beat => ({ id: 'l', start: 30, end: 33.9, graphic: { kind: 'list', items: ['plan', 'build', 'ship'] }, why: '', on: true, from: 'ai' })
  const base = (music?: Asset, onBeat?: boolean) => {
    let p = generateCaptions(addItem(addAsset(createProject({ id: 'p', width: 1920, height: 1080 }), rec), createVideoItem(rec, 0, { id: 'v', duration: 60 })))
    if (music) p = { ...addAsset(p, music), tracks: [...p.tracks, createTrack('audio', { name: 'Music', items: [createAudioItem(music, 0, { duration: 60 })] })] }
    return onBeat === false ? { ...p, onBeat: false } : p
  }
  const rows = (p: Project) =>
    p.tracks
      .flatMap((t) => t.items)
      .filter((i) => i.type === 'text' && /^\d {2}/.test(i.text))
      .map((i) => i.start)
      .sort((a, b) => a - b)

  it('a music track puts the rows on its beat; its switch off leaves them on their words', () => {
    const placed = placeBeats([list()], rec.transcript!.segments[0].words!, 60)
    const plain = rows(applyGraphics(base(), placed, HOUSE_PALETTE).project)
    // a beat 0.1 s after each row's time (before the first would be before the graphic settles)
    const beats = plain.map((t) => Math.round((t + 0.1) * 1000) / 1000)
    const music = song({ duration: 60, beats: { times: beats } })
    const on = applyGraphics(base(music), placed, HOUSE_PALETTE).project
    expect(rows(on)).toEqual(beats)
    expect(rows(applyGraphics(base(music, false), placed, HOUSE_PALETTE).project)).toEqual(plain)
    // and each row is marked, so Retime can move it again
    expect(on.tracks.flatMap((t) => t.items).filter((i) => i.type === 'text' && /^\d {2}/.test(i.text)).every((i) => i.reveal && i.reveal.t === i.start)).toBe(true)
  })
})
