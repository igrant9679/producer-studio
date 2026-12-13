import { describe, expect, it } from 'vitest'
import {
  type Conversation,
  type FaceBox,
  type FaceSight,
  type SpeakerTurn,
  SPLIT_TRACK,
  cameraTime,
  carryNames,
  conversationPieces,
  cropFor,
  findSeats,
  followNames,
  frameConversation,
  isFramed,
  labelTranscript,
  layConversation,
  matchSeats,
  mouthTimes,
  namePeople,
  peopleOf,
  planShots,
  setShot,
  soundTime,
  turnsOfTranscript,
  unframeConversation,
} from './conversation'
import { createProject, createVideoItem } from './factory'
import { addItem, findItem, itemEnd, setAspect, splitItem } from './ops'
import { punchPieces } from './punchIn'
import { clipSourceAt } from './speed'
import type { Asset, AudioItem, Project, Transcript, VideoItem } from './types'

const box = (x: number, y = 0.4, h = 0.2): FaceBox => ({ x, y, w: h * 0.45, h })
const turns = (...xs: Array<[number, number, number]>): SpeakerTurn[] => xs.map(([who, start, end]) => ({ who, start, end }))
const words = (from: number, text: string, each = 0.4) => text.split(' ').map((w, i) => ({ w, start: from + i * each, end: from + (i + 1) * each - 0.05 }))
const tr = (...segs: Array<{ at: number; text: string; speaker?: string }>): Transcript => ({
  language: 'en',
  engine: 'test',
  segments: segs.map((s, i) => {
    const ws = words(s.at, s.text)
    return { id: `g${i}`, start: s.at, end: ws[ws.length - 1].end, text: s.text, words: ws, ...(s.speaker ? { speaker: s.speaker } : {}) }
  }),
}) as Transcript
const video = (id: string, duration = 60, over: Partial<Asset> = {}): Asset => ({ id, kind: 'video', name: id, src: `/${id}`, duration, width: 1920, height: 1080, hasAudio: true, ...over })

const TWO: Conversation = {
  version: 1,
  people: [
    { id: 'p1', name: 'Sam', seconds: 20, sample: { start: 0, end: 5 }, seat: 's1', match: 'sure' },
    { id: 'p2', name: 'Ada', seconds: 20, sample: { start: 10, end: 15 }, seat: 's2', match: 'sure' },
  ],
  seats: [
    { id: 's1', box: box(0.3), share: 1, at: 1 },
    { id: 's2', box: box(0.7), share: 1, at: 1 },
  ],
  // Sam 0–10, Ada 10–20, a quick exchange 20–30, Sam to the end
  turns: turns([0, 0, 10], [1, 10.2, 20], [0, 20.2, 22.5], [1, 22.7, 25], [0, 25.2, 27.5], [1, 27.7, 30], [0, 30.2, 60]),
}
const project = (a: Asset, size: { width: number; height: number } = { width: 1920, height: 1080 }) => {
  const p = createProject(size)
  p.assets[a.id] = a
  return addItem(p, createVideoItem(a, 0), p.tracks[0].id)
}
const bare = (p: Project) => JSON.parse(JSON.stringify({ ...p, updatedAt: 0 }))

describe('where people sit', () => {
  const sights = (n: number, f: (i: number) => FaceBox[]): FaceSight[] => Array.from({ length: n }, (_, i) => ({ t: i * 2, faces: f(i) }))
  it('finds two seats, left to right, with somebody passing through left out', () => {
    const r = findSeats(sights(40, (i) => [box(0.7), box(0.3), ...(i === 7 ? [box(0.5, 0.5)] : [])]))
    expect(r.edited).toBe(false)
    expect(r.seats.map((s) => [s.id, s.box.x])).toEqual([['s1', 0.3], ['s2', 0.7]])
  })
  it('keeps one seat for somebody who shifts about, and notes where they went', () => {
    const r = findSeats(sights(40, (i) => [box(0.3 + 0.004 * i), box(0.8)]))
    expect(r.seats).toHaveLength(2)
    expect(r.seats[0].path!.length).toBeGreaterThan(0)
    expect(r.seats[1].path).toBeUndefined()
  })
  it('gives somebody back their seat when they return to it', () => {
    const r = findSeats(sights(60, (i) => [...(i > 20 && i < 35 ? [] : [box(i > 34 ? 0.315 : 0.3)]), box(0.7)]))
    expect(r.seats).toHaveLength(2)
  })
  it('leaves out faces far smaller than the others (a poster, the people behind)', () => {
    expect(findSeats(sights(20, () => [box(0.3), box(0.7), box(0.95, 0.1, 0.05)])).seats).toHaveLength(2)
  })
  it('says when the video already cuts from one person to another', () => {
    expect(findSeats(sights(40, (i) => [i % 2 ? box(0.3) : box(0.7, 0.4, 0.3)])).edited).toBe(true)
    expect(findSeats(sights(40, () => [box(0.5)])).edited).toBe(false)
    expect(findSeats([]).seats).toEqual([])
  })
})

describe('whose voice is whose face', () => {
  const burst = (who: number, ...moved: Array<number | null>) => ({ who, moved })
  it('pairs each voice with the mouth that moves with it, and leaves the one off camera out', () => {
    const b = [burst(0, 0.03, 0.04), burst(0, 0.04, 0.03), burst(1, 0.15, 0.04), burst(1, 0.12, 0.03), burst(2, 0.04, 0.16), burst(2, 0.05, 0.14)]
    expect(matchSeats(b, 3, 2)).toEqual([null, { seat: 0, match: 'sure' }, { seat: 1, match: 'sure' }])
  })
  it('never gives two people the same seat', () => {
    const r = matchSeats([burst(0, 0.2), burst(1, 0.19), burst(2, 0.02)], 3, 1)
    expect(r.filter(Boolean)).toHaveLength(1)
  })
  it('reads a single voice by its movement alone', () => {
    expect(matchSeats([burst(0, 0.15, 0.02)], 1, 2)).toEqual([{ seat: 0, match: expect.any(String) }])
    expect(matchSeats([burst(0, 0.01)], 1, 1)).toEqual([null])
  })
  it('looks only while that person talks alone', () => {
    const t = turns([0, 0, 20], [1, 5, 8], [1, 22, 30])
    const at = mouthTimes(t)
    expect(new Set(at.map((x) => x.who))).toEqual(new Set([0, 1]))
    for (const x of at.filter((y) => y.who === 0)) expect(x.start + x.seconds <= 5 || x.start >= 8).toBe(true)
    expect(at.filter((x) => x.who === 1).every((x) => x.start >= 22)).toBe(true)
  })
})

describe('names on the transcript', () => {
  it('splits a line where the speaker changes and gives every word to somebody', () => {
    const t = labelTranscript(tr({ at: 0, text: 'so how was it great thanks for asking' }), turns([0, 0, 1.6], [1, 1.6, 4]), ['Sam', 'Ada'])
    expect(t.segments.map((s) => [s.speaker, s.text])).toEqual([['Sam', 'so how was it'], ['Ada', 'great thanks for asking']])
    expect(t.segments[0].words).toHaveLength(4)
    expect(t.segments[1].start).toBeCloseTo(1.6)
  })
  it('gives a word in no turn to the nearest, and keeps a line whole when one person says it', () => {
    const src = tr({ at: 0, text: 'one two three' })
    const t = labelTranscript(src, turns([1, 0.5, 0.8]), ['Sam', 'Ada'])
    expect(t.segments).toHaveLength(1)
    expect(t.segments[0]).toMatchObject({ speaker: 'Ada', start: src.segments[0].start, end: src.segments[0].end })
    expect(labelTranscript(src, [], [])).toBe(src)
  })
  it('reads the turns back from the names, so a line given to somebody else is theirs', () => {
    const t = tr({ at: 0, text: 'a b c', speaker: 'Sam' }, { at: 2, text: 'd e f', speaker: 'Ada' })
    expect(turnsOfTranscript(t, TWO.people).map((x) => x.who)).toEqual([0, 1])
    expect(turnsOfTranscript(tr({ at: 0, text: 'x', speaker: 'Nobody' }), TWO.people)).toEqual([])
  })
  it('gives each person a stretch of only them to listen to', () => {
    const p = peopleOf(turns([0, 0, 10], [1, 2, 3], [1, 12, 30]))
    expect(p[0]).toMatchObject({ name: 'Speaker 1', sample: { start: 3, end: 9 } })
    expect(p[1].sample).toEqual({ start: 12, end: 18 })
  })
  it('joins two voices given the same name into one person', () => {
    const c: Conversation = { ...TWO, people: [...TWO.people, { id: 'p3', name: 'Speaker 3', seconds: 5, sample: { start: 40, end: 41 } }], turns: [...TWO.turns, { who: 2, start: 61, end: 66 }] }
    const r = namePeople(c, tr({ at: 0, text: 'hi', speaker: 'Speaker 3' }), [{ id: 'p3', name: ' sam ' }])
    expect(r.conversation.people.map((p) => p.name)).toEqual(['Sam', 'Ada'])
    expect(r.conversation.people[0].seconds).toBe(25)
    expect(r.conversation.turns.at(-1)).toMatchObject({ who: 0, start: 61 })
    expect(r.transcript!.segments[0].speaker).toBe('Sam')
    expect(r.conversation.named).toBe(true)
  })
  it('moves somebody to another seat, and never leaves two in one', () => {
    const r = namePeople(TWO, undefined, [{ id: 'p1', seat: null }, { id: 'p2', seat: 's1' }]).conversation
    expect(r.people[0].seat).toBeUndefined()
    expect(r.people[1]).toMatchObject({ seat: 's1', match: 'sure' })
    expect(namePeople(TWO, undefined, [{ id: 'p2', seat: 's1' }]).conversation.people.map((p) => p.seat)).toEqual([undefined, 's1'])
    expect(namePeople(TWO, undefined, [{ id: 'p1', name: '  ' }]).conversation.people[0].name).toBe('Speaker 1')
  })
  it('keeps the names when it listens again, by who talks when', () => {
    const now: Conversation = { ...TWO, people: peopleOf(turns([0, 10.2, 20], [1, 0, 10])), turns: turns([0, 10.2, 20], [1, 0, 10]) }
    expect(carryNames({ ...TWO, named: true }, now).people.map((p) => p.name)).toEqual(['Ada', 'Sam'])
    expect(carryNames(TWO, now).people[0].name).toBe('Speaker 1')
  })
  it('follows a rename made on the transcript', () => {
    const a = tr({ at: 0, text: 'a b', speaker: 'Sam' }, { at: 3, text: 'c d', speaker: 'Ada' })
    const b = tr({ at: 0, text: 'a b', speaker: 'Samuel' }, { at: 3, text: 'c d', speaker: 'Ada' })
    expect(followNames(TWO, a, b).people.map((p) => p.name)).toEqual(['Samuel', 'Ada'])
    expect(followNames(TWO, a, a)).toBe(TWO)
  })
})

describe('which shot when', () => {
  const plan = (t: SpeakerTurn[], o: Partial<Parameters<typeof planShots>[1]> = {}) => planShots(t, { start: 0, end: 60, seen: () => true, order: [0, 1], ...o })
  const say = (s: ReturnType<typeof planShots>) => s.map((x) => `${x.kind}${x.who.join('')}@${x.start}`)
  it('shows whoever talks, cut just before they start, and both while it goes quickly back and forth', () => {
    expect(say(plan(TWO.turns))).toEqual(['one0@0', 'one1@10.08', 'split01@20.08', 'one0@30.08'])
  })
  it('covers the whole time with no gaps, whatever is asked for', () => {
    for (const exchange of ['split', 'wide', 'one'] as const)
      for (const pace of ['calm', 'lively'] as const) {
        const s = plan(TWO.turns, { exchange, pace })
        expect(s[0].start).toBe(0)
        expect(s.at(-1)!.end).toBe(60)
        s.slice(1).forEach((x, i) => expect(x.start).toBe(s[i].end))
        for (const x of s) expect(x.end - x.start).toBeGreaterThanOrEqual(pace === 'calm' ? 3.5 : 2)
      }
  })
  it('stays on the one talking through an "mm" and a word said over them', () => {
    expect(say(plan(turns([0, 0, 10], [1, 10.1, 10.6], [0, 10.8, 30], [1, 15, 15.8])))).toEqual(['one0@0'])
  })
  it('takes one "mm" after another for listening, not for a quick exchange', () => {
    const t = turns([0, 0, 5], [1, 5.1, 5.5], [0, 5.6, 8], [1, 8.1, 8.5], [0, 8.6, 11], [1, 11.1, 11.5], [0, 11.6, 14], [1, 14.1, 14.5], [0, 14.6, 60])
    expect(say(plan(t))).toEqual(['one0@0'])
  })
  it('shows everyone while somebody off camera talks, or the only one there is', () => {
    const t = turns([2, 0, 6], [0, 6.2, 20], [1, 20.2, 40])
    expect(say(plan(t, { seen: (w) => w < 2 }))).toEqual(['wide@0', 'one0@6.08', 'one1@20.08'])
    expect(say(plan(t, { seen: (w) => w === 0 }))).toEqual(['one0@0'])
    expect(say(plan(t, { seen: (w) => w < 2, wide: false }))[0]).toBe('split01@0')
    expect(say(plan(t, { seen: () => false }))).toEqual(['wide@0'])
  })
  it('keeps the split view in the order people sit', () => {
    expect(plan(TWO.turns, { order: [1, 0] }).find((s) => s.kind === 'split')!.who).toEqual([1, 0])
  })
})

describe('the crop', () => {
  it('leaves somebody beside them out by moving aside, keeping them near the middle', () => {
    // two astronauts side by side (the fixture's own faces)
    const a = { x: 0.3562, y: 0.2411, w: 0.0517, h: 0.1215 }
    const b = { x: 0.5763, y: 0.2969, w: 0.0536, h: 0.1309 }
    const ends = (c: ReturnType<typeof cropFor>) => [c.left, 1 - c.right] as const
    const [l1, r1] = ends(cropFor(a, 960, 540, 16 / 9, { others: [b] }))
    expect(r1).toBeLessThan(b.x - b.w * 0.8)
    expect((a.x - l1) / (r1 - l1)).toBeLessThan(0.63)
    const [l2, r2] = ends(cropFor(b, 960, 540, 16 / 9, { others: [a] }))
    expect(l2).toBeGreaterThan(a.x + a.w * 0.8)
    expect((b.x - l2) / (r2 - l2)).toBeGreaterThan(0.37)
    // somebody right against them can't be left out: the shot is as it would be without
    const near = { ...a, x: a.x + 0.06 }
    expect(ends(cropFor(a, 960, 540, 16 / 9, { others: [near] }))[1]).toBeGreaterThan(near.x)
  })
  const shape = (c: ReturnType<typeof cropFor>, w = 1920, h = 1080) => ((1 - c.left - c.right) * w) / ((1 - c.top - c.bottom) * h)
  const inside = (c: ReturnType<typeof cropFor>) => Math.min(c.left, c.top, c.right, c.bottom) >= -1e-6
  it('has the shape asked for, stays in the picture, and holds the face', () => {
    for (const aspect of [16 / 9, 9 / 16, 8 / 9, 9 / 8, 1])
      for (const f of [box(0.05, 0.1), box(0.5, 0.5, 0.4), box(0.95, 0.9, 0.1), box(0.3)]) {
        const c = cropFor(f, 1920, 1080, aspect)
        expect(shape(c)).toBeCloseTo(aspect, 1)
        expect(inside(c)).toBe(true)
        expect(f.x).toBeGreaterThan(c.left - 1e-6)
        expect(f.x).toBeLessThan(1 - c.right + 1e-6)
      }
  })
  it('never goes closer than the recording can stand', () => {
    const c = cropFor(box(0.5, 0.5, 0.03), 1920, 1080, 16 / 9)
    expect(1 - c.top - c.bottom).toBeCloseTo(0.36, 2)
  })
  it('goes a little closer to leave out half a face beside them', () => {
    const me = box(0.3)
    const wide = cropFor(me, 1920, 1080, 16 / 9)
    const edge = 1 - wide.right
    const near = cropFor(me, 1920, 1080, 16 / 9, { others: [box(edge)] })
    expect(1 - near.right).toBeLessThan(edge - 0.04)
  })
  it('takes the whole of a camera of their own', () => {
    expect(cropFor(box(0.5), 1920, 1080, 16 / 9, { own: true })).toEqual({ left: 0, top: 0, right: 0, bottom: 0 })
    const tall = cropFor(box(0.6), 1920, 1080, 9 / 16, { own: true })
    expect([tall.top, tall.bottom]).toEqual([0, 0])
  })
})

describe('one recording, framed', () => {
  const a = video('rec')
  const r = frameConversation(project(a), 'rec', TWO)
  const pieces = conversationPieces(r.project, 'rec')
  it('cuts where the shot changes, frames each, and loses nothing', () => {
    expect(pieces.map((i) => [i.shot!.kind, i.shot!.who.join()])).toEqual([['one', 'p1'], ['one', 'p2'], ['split', 'p1,p2'], ['one', 'p1']])
    expect(r.shots).toEqual({ one: 3, split: 1, wide: 0 })
    expect(pieces[0].in).toBe(0)
    pieces.slice(1).forEach((x, i) => {
      expect(x.start).toBeCloseTo(itemEnd(pieces[i]), 3)
      expect(x.in).toBeCloseTo(clipSourceAt(pieces[i], pieces[i].duration), 3)
    })
    expect(itemEnd(pieces.at(-1)!)).toBeCloseTo(60, 3)
    expect(r.closest).toBeGreaterThan(1)
  })
  it('puts the other half of a split view above, silent, linked and in step', () => {
    const track = r.project.tracks.find((t) => t.name === SPLIT_TRACK)!
    expect(r.project.tracks.indexOf(track)).toBe(1)
    const [half] = track.items as VideoItem[]
    const main = pieces[2]
    expect(half).toMatchObject({ muted: true, start: main.start, duration: main.duration, in: main.in, linkId: main.linkId })
    expect([main.transform.x, half.transform.x]).toEqual([-480, 480])
    expect(half.crop!.left).toBeGreaterThan(main.crop!.left)
    expect(main.muted).toBeFalsy()
  })
  it('comes off without a trace', () => {
    const before = project(a)
    const framed = frameConversation(before, 'rec', TWO).project
    expect(isFramed(framed, 'rec')).toBe(true)
    const after = unframeConversation(framed, 'rec')
    expect(bare(after)).toEqual(bare(before))
  })
  it('comes off with the zooms, crop and fades that were there', () => {
    const before = project(a)
    const it0 = before.tracks[0].items[0] as VideoItem
    Object.assign(it0, { crop: { left: 0.1, top: 0, right: 0, bottom: 0 }, fadeIn: 1, fadeOut: 2, fit: 'cover' })
    it0.keyframes = { scale: [{ t: 3, value: 1 }, { t: 4, value: 1.2 }, { t: 24, value: 1.3 }, { t: 50, value: 1.1 }], x: [{ t: 2, value: 10 }, { t: 40, value: 30 }] }
    const after = unframeConversation(frameConversation(before, 'rec', TWO).project, 'rec')
    const back = after.tracks[0].items[0] as VideoItem
    expect(after.tracks[0].items).toHaveLength(1)
    expect(back).toMatchObject({ crop: it0.crop, fadeIn: 1, fadeOut: 2, fit: 'cover', duration: 60 })
    for (const k of it0.keyframes.scale!) expect(back.keyframes.scale!.some((x) => Math.abs(x.t - k.t) < 0.01 && Math.abs(x.value - k.value) < 1e-6)).toBe(true)
  })
  it('gives the same again when done again, and changes when the choices do', () => {
    const shape = (p: Project) => conversationPieces(p, 'rec').map((i) => [i.start, i.duration, i.crop, i.transform, i.shot!.kind])
    const again = frameConversation(r.project, 'rec', TWO).project
    expect(shape(again)).toEqual(shape(r.project))
    expect(again.tracks.filter((t) => t.name === SPLIT_TRACK)).toHaveLength(1)
    const wide = frameConversation(r.project, 'rec', TWO, { exchange: 'wide' })
    expect(wide.shots).toEqual({ one: 3, split: 0, wide: 1 })
    expect(wide.project.tracks.some((t) => t.name === SPLIT_TRACK)).toBe(false)
  })
  it('works on what is left of a recording cut into pieces, and leaves locked pieces alone', () => {
    let p = project(a)
    const one = p.tracks[0].items[0] as VideoItem
    Object.assign(one, { in: 4, duration: 10 })
    p = addItem(p, createVideoItem(a, 10, { in: 40, duration: 8, locked: true }), p.tracks[0].id)
    const f = frameConversation(p, 'rec', TWO).project
    expect(conversationPieces(f, 'rec').map((i) => [i.shot!.who[0], i.in])).toEqual([['p1', 4], ['p2', 10.08]])
    expect((f.tracks[0].items.at(-1) as VideoItem).shot).toBeUndefined()
    const shut = project(a)
    shut.tracks[0].locked = true
    expect(bare(frameConversation(shut, 'rec', TWO).project)).toEqual(bare(shut))
  })
  it('stacks two people in a tall frame, and shows a wide recording whole over a blur', () => {
    const tall = { width: 1080, height: 1920 }
    const f = frameConversation(project(a, tall), 'rec', TWO).project
    const split = conversationPieces(f, 'rec')[2]
    expect([split.transform.x, split.transform.y]).toEqual([0, -480])
    const w = setShot(f, split.id, 'rec', TWO, 'wide', [])
    expect(findItem(w, split.id)!.item).toMatchObject({ fit: 'contain', background: { type: 'blur' }, shot: { kind: 'wide' } })
    expect(w.tracks.some((t) => t.name === SPLIT_TRACK)).toBe(false)
  })
  it('changes one shot by hand, and back', () => {
    const p = setShot(r.project, pieces[0].id, 'rec', TWO, 'split', ['p2', 'p1'])
    expect(findItem(p, pieces[0].id)!.item).toMatchObject({ shot: { kind: 'split', who: ['p2', 'p1'] } })
    expect(p.tracks.find((t) => t.name === SPLIT_TRACK)!.items).toHaveLength(2)
    const q = setShot(p, pieces[0].id, 'rec', TWO, 'one', ['p1'])
    expect(findItem(q, pieces[0].id)!.item).toMatchObject({ crop: pieces[0].crop, transform: pieces[0].transform })
    expect(q.tracks.find((t) => t.name === SPLIT_TRACK)!.items).toHaveLength(1)
    expect(setShot(p, 'nope', 'rec', TWO, 'wide', [])).toBe(p)
  })
  it('is framed again when the frame changes shape, as if made in it, and comes back the same', () => {
    const long = (width: number, height: number) => {
      const q = frameConversation(project(video('rec'), { width, height }), 'rec', TWO).project
      // everyone, at the end
      return setShot(q, conversationPieces(q, 'rec').at(-1)!.id, 'rec', TWO, 'wide', [])
    }
    const look = (p: Project) => p.tracks.flatMap((x) => x.items).filter((i): i is VideoItem => i.type === 'video').map((i) => [i.start, i.shot?.kind, i.crop, i.fit, i.background, i.transform.x, i.transform.y])
    const flat = long(1920, 1080)
    const tall = setAspect(flat, 1080, 1920)
    expect(new Set(look(flat).map((x) => x[1]))).toEqual(new Set(['one', 'split', 'wide']))
    expect(look(tall)).toEqual(look(long(1080, 1920)))
    expect(look(setAspect(tall, 1920, 1080))).toEqual(look(flat))
    expect(look(setAspect(flat, 1080, 1080))).toEqual(look(long(1080, 1080)))
  })
  it('comes off in the new shape as if it had never been framed', () => {
    const p = project(video('rec'))
    const it = p.tracks[0].items[0] as VideoItem
    Object.assign(it.transform, { x: 120, y: -40 })
    it.keyframes.y = [{ t: 0, value: 10, easing: 'linear' }, { t: 60, value: 30, easing: 'linear' }] as never
    const whole = setShot(p, it.id, 'rec', TWO, 'split', ['p1', 'p2'])
    expect((findItem(whole, it.id)!.item as VideoItem).keyframes.y).toBeUndefined()
    expect(bare(unframeConversation(setAspect(whole, 1080, 1920), 'rec', TWO)).tracks).toEqual(bare(setAspect(p, 1080, 1920)).tracks)
  })
  it('leaves a shot somebody cropped or moved by hand the way they put it when the frame changes shape', () => {
    const p = structuredClone(frameConversation(project(video('rec')), 'rec', TWO).project)
    const of = (q: Project) => conversationPieces(q, 'rec')
    of(p)[0].crop = { left: 0.1, top: 0, right: 0.2, bottom: 0.1 }
    of(p)[2].transform.x = -100
    const q = of(setAspect(p, 1080, 1920))
    expect(q[0].crop).toEqual({ left: 0.1, top: 0, right: 0.2, bottom: 0.1 })
    expect(q[2].transform.x).toBeCloseTo(-100 * (1080 / 1920), 1)
    expect(q[1].crop).not.toEqual(of(p)[1].crop)
  })
  it('does nothing when nobody is in the picture', () => {
    const p = project(a)
    const c = { ...TWO, people: TWO.people.map(({ seat: _s, ...x }) => x) }
    expect(frameConversation(p, 'rec', c).project).toBe(p)
  })
  it('leaves room for zooms on one person and none on a split view', () => {
    expect(punchPieces(r.project, 'rec').map((i) => i.id)).toEqual(pieces.filter((i) => i.shot!.kind !== 'split').map((i) => i.id))
  })
})

describe('several cameras', () => {
  // the sound is camera A's; B started 5 s later and runs 0.01% fast; W has both
  const c: Conversation = {
    ...TWO,
    cameras: [
      { assetId: 'A', name: 'A', offset: 0 },
      { assetId: 'B', name: 'B', offset: 5, drift: 0.0001 },
      { assetId: 'W', name: 'W', offset: -2 },
    ],
    seats: [
      { id: 's1', box: box(0.5), share: 1, at: 1, camera: 'A' },
      { id: 's2', box: box(0.5), share: 1, at: 1, camera: 'B' },
      { id: 's3', box: box(0.3), share: 1, at: 1, camera: 'W' },
      { id: 's4', box: box(0.7), share: 1, at: 1, camera: 'W' },
    ],
  }
  const start = () => {
    const p = createProject()
    for (const x of [video('A', 60), video('B', 50), video('W', 65)]) p.assets[x.id] = x
    return layConversation(p, 'A', c)
  }
  it('keeps step with a camera whose clock runs fast, an hour in', () => {
    const b = c.cameras![1]
    expect(cameraTime(b, 5)).toBe(0)
    expect(cameraTime(b, 3605.36)).toBeCloseTo(3600, 3)
    expect(soundTime(b, 3600)).toBeCloseTo(3605.36, 6)
  })
  it('starts from everybody’s camera with the sound on a track of its own', () => {
    const p = start()
    const v = p.tracks[0].items[0] as VideoItem
    const s = p.tracks.find((t) => t.kind === 'audio')!.items[0] as AudioItem
    expect(v).toMatchObject({ assetId: 'W', in: 2, duration: 60, muted: true })
    expect(s).toMatchObject({ assetId: 'A', in: 0, duration: 60, linkId: v.linkId })
  })
  it('shows each person from their own camera at the same moment, and everyone from the wide one', () => {
    const f = frameConversation(start(), 'A', c, { exchange: 'wide' })
    const ps = conversationPieces(f.project, 'A', c)
    expect(ps.map((i) => i.assetId)).toEqual(['A', 'B', 'W', 'A'])
    const b = ps[1]
    expect(b.in).toBeCloseTo(cameraTime(c.cameras![1], 10.08), 3)
    expect(b.crop).toEqual({ left: 0, top: 0, right: 0, bottom: 0 })
    // what is heard still runs on, unbroken
    const heard = f.project.tracks.find((t) => t.kind === 'audio')!.items as AudioItem[]
    expect(heard.map((i) => i.assetId)).toEqual(['A', 'A', 'A', 'A'])
    heard.forEach((i, k) => {
      expect(i.start).toBeCloseTo(ps[k].start, 3)
      expect(i.in).toBeCloseTo(i.start, 3)
    })
    expect(ps.every((i) => i.muted)).toBe(true)
  })
  it('puts two cameras side by side, each at its own moment', () => {
    const f = frameConversation(start(), 'A', c).project
    const half = f.tracks.find((t) => t.name === SPLIT_TRACK)!.items[0] as VideoItem
    const main = conversationPieces(f, 'A', c)[2]
    expect([main.assetId, half.assetId]).toEqual(['A', 'B'])
    expect(main.in).toBeCloseTo(20.08, 3)
    expect(half.in).toBeCloseTo(cameraTime(c.cameras![1], 20.08), 3)
  })
  it('comes off without a trace', () => {
    const before = start()
    expect(bare(unframeConversation(frameConversation(before, 'A', c).project, 'A', c))).toEqual(bare(before))
  })
  it('gives a clip back its own camera at the right moment after it was split by hand', () => {
    const f = frameConversation(start(), 'A', c).project
    const b = conversationPieces(f, 'A', c)[1]
    const cut = splitItem(f, b.id, b.start + 4)
    const right = findItem(unframeConversation(cut.project, 'A', c), cut.rightId!)!.item as VideoItem
    expect(right.assetId).toBe('W')
    // W was rolling 2 s before the sound: the moment it shows is still the one it is at
    expect(right.in).toBeCloseTo(right.start + 2, 2)
  })
  it('falls back to the wide camera where somebody’s camera wasn’t rolling', () => {
    const late: Conversation = { ...c, cameras: c.cameras!.map((x) => (x.assetId === 'B' ? { ...x, offset: 12 } : x)) }
    const ps = conversationPieces(frameConversation(start(), 'A', late).project, 'A', late)
    expect(ps[1]).toMatchObject({ assetId: 'W', shot: { kind: 'wide' } })
  })
  it('takes the sound off the picture first when it was still on it', () => {
    const p = project(video('A', 60))
    for (const x of [video('B', 50), video('W', 65)]) p.assets[x.id] = x
    const f = frameConversation(p, 'A', c).project
    expect(f.tracks.some((t) => t.kind === 'audio' && t.items.length === 4)).toBe(true)
    expect(conversationPieces(f, 'A', c).every((i) => i.muted)).toBe(true)
  })
})
