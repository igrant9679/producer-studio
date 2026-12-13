// Word times that follow the sound (roadmap step 14b): alignWords.ts, on made-up speech whose true times are known.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { TranscriptWord } from '@producer/core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { alignTranscript, alignWords, asHeard, soundLevels, wordsAtTimes } from '../ai/alignWords'

const RATE = 16000
let dir: string
beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'align-'))
})
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))

/** A WAV of voiced bursts where the words are, over a room's noise. Seeded, so every run hears the same. */
function say(name: string, spans: Array<[number, number]>, seconds: number, o: { noise?: number; voice?: number; list?: boolean; noLength?: boolean } = {}): string {
  const n = Math.round(seconds * RATE)
  const b = Buffer.alloc(n * 2)
  let seed = 7
  const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1
  for (let i = 0; i < n; i++) {
    const t = i / RATE
    const on = spans.some(([a, z]) => t >= a && t < z)
    const v = on ? (o.voice ?? 0.3) * (Math.sin(2 * Math.PI * 140 * t) + 0.6 * Math.sin(2 * Math.PI * 700 * t) + 0.3 * Math.sin(2 * Math.PI * 2100 * t)) : 0
    b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v * 0.5 + rand() * (o.noise ?? 0.002))) * 32767), i * 2)
  }
  const head = Buffer.alloc(44)
  head.write('RIFF', 0)
  head.writeUInt32LE(36 + b.length, 4)
  head.write('WAVEfmt ', 8)
  head.writeUInt32LE(16, 16)
  head.writeUInt16LE(1, 20)
  head.writeUInt16LE(1, 22)
  head.writeUInt32LE(RATE, 24)
  head.writeUInt32LE(RATE * 2, 28)
  head.writeUInt16LE(2, 32)
  head.writeUInt16LE(16, 34)
  head.write('data', 36)
  head.writeUInt32LE(o.noLength ? 0xffffffff : b.length, 40)
  // ffmpeg writes a LIST chunk before the sound
  const list = Buffer.concat([Buffer.from('LIST'), Buffer.from([26, 0, 0, 0]), Buffer.alloc(26, 65)])
  const file = path.join(dir, name)
  fs.writeFileSync(file, o.list ? Buffer.concat([head.subarray(0, 36), list, head.subarray(36), b]) : Buffer.concat([head, b]))
  return file
}

const TRUE: Array<[string, number, number]> = [
  ['So', 0.5, 0.7],
  ['today', 0.78, 1.1],
  ['we', 1.16, 1.3],
  ['begin.', 1.38, 1.75],
  // a pause of 1.1 s
  ['First', 2.85, 3.15],
  ['the', 3.22, 3.36],
  ['plan,', 3.42, 3.7],
  // 0.6 s
  ['um', 4.3, 4.55],
  ['then', 4.95, 5.15],
  ['questions.', 5.22, 5.75],
]
/** As Whisper gives them: no gaps, each word up to the next, and starts a little off. */
const heard = (): TranscriptWord[] =>
  TRUE.map(([w, s], i) => ({ w, start: Math.max(0, s + [0.05, -0.08, 0.04, -0.1, -0.12, 0.06, -0.05, -0.15, 0.08, -0.06][i]), end: i + 1 < TRUE.length ? TRUE[i + 1][1] : 6.9 }))

const spans = TRUE.map(([, a, b]) => [a, b] as [number, number])
const farthest = (got: TranscriptWord[]) => Math.max(...got.flatMap((w, i) => [Math.abs(w.start - TRUE[i][1]), Math.abs(w.end - TRUE[i][2])]))

describe('words follow the sound', () => {
  it('puts every word on its sound and finds the pauses between them', async () => {
    const got = await alignWords(heard(), await soundLevels(say('a.wav', spans, 7)))
    expect(got.map((w) => w.w)).toEqual(TRUE.map(([w]) => w))
    expect(farthest(got)).toBeLessThan(0.05)
    // the pause Whisper hid in "begin."
    expect(got[4].start - got[3].end).toBeGreaterThan(1)
  })

  it('hears a quiet speaker in a noisy room by its own level', async () => {
    const got = await alignWords(heard(), await soundLevels(say('b.wav', spans, 7, { noise: 0.02, voice: 0.12 })))
    expect(farthest(got)).toBeLessThan(0.07)
  })

  it('reads past the chunks ffmpeg writes, and a file with no length in it', async () => {
    const plain = await soundLevels(say('c.wav', spans, 7))
    expect(Array.from(await soundLevels(say('d.wav', spans, 7, { list: true })))).toEqual(Array.from(plain))
    expect(Array.from(await soundLevels(say('e.wav', spans, 7, { noLength: true })))).toEqual(Array.from(plain))
  })

  it('reads a sound longer than one piece the same as a short one', async () => {
    const long = await soundLevels(say('f.wav', [[61, 62]], 64))
    expect(long.length).toBe(6400)
    expect(long[6150]).toBeGreaterThan(0.8)
    expect(long[6050]).toBeLessThan(0.2)
  })

  it('keeps words in order, apart and at least 40 ms long when they run into each other', async () => {
    const words = Array.from({ length: 12 }, (_, i) => ({ w: 'go', start: 1 + i * 0.05, end: 1.05 + i * 0.05 }))
    const got = await alignWords(words, await soundLevels(say('g.wav', [[1, 1.6]], 3)))
    for (const [i, w] of got.entries()) {
      expect(w.end - w.start).toBeGreaterThanOrEqual(0.039)
      if (i) expect(w.start).toBeGreaterThanOrEqual(got[i - 1].end - 1e-9)
    }
  })

  it('never makes a word out of silence far from where it was heard', async () => {
    const words = [{ w: 'hello', start: 2, end: 2.4 }]
    const [w] = await alignWords(words, await soundLevels(say('h.wav', [[8, 8.4]], 10)))
    expect(Math.abs(w.start - 2)).toBeLessThanOrEqual(0.81)
  })

  it('ends inside the sound when the last words are heard past its end', async () => {
    const words = [...heard(), { w: 'bye', start: 7.4, end: 7.6 }]
    const got = await alignWords(words, await soundLevels(say('i.wav', spans, 7)))
    expect(got).toHaveLength(words.length)
    expect(got.every((w) => Number.isFinite(w.start) && Number.isFinite(w.end) && w.end <= 7.001)).toBe(true)
  })

  it('moves the lines with their words, and leaves writing without spaces alone', async () => {
    const levels = await soundLevels(say('j.wav', spans, 7))
    const w = heard()
    const tr = { language: 'en', engine: 'whisper.cpp', segments: [{ start: 0, end: 2.8, text: 'So today we begin.', words: w.slice(0, 4), speaker: 'Ana' }, { start: 2.8, end: 2.8, text: '…', words: [] }, { start: 2.8, end: 6.9, text: 'First the plan, um then questions.', words: w.slice(4) }] }
    const got = await alignTranscript(tr, levels)
    expect(got.segments[0]).toMatchObject({ speaker: 'Ana', text: 'So today we begin.', start: got.segments[0].words[0].start, end: got.segments[0].words[3].end })
    expect(got.segments[0].end).toBeLessThan(1.85)
    expect(got.segments[1]).toEqual(tr.segments[1])
    expect(got.segments[2].words.map((x) => x.w).join(' ')).toBe('First the plan, um then questions.')
    const ja = { ...tr, language: 'ja', segments: [{ start: 0, end: 3, text: '今日は始めます', words: [{ w: '今日は始めます', start: 0, end: 3 }] }] }
    const kept = await alignTranscript(ja, levels)
    expect(kept.segments).toEqual(ja.segments)
    // heard once: what lies between its phrases is known, so it isn't listened to again
    expect(kept.sounds?.length).toBeGreaterThan(0)
  })

  it('trusts where the model’s attention says a word ended over a start that is half a second out', async () => {
    // every start Whisper wrote is a whole word late, as it is after a pause; the ends are right, a little early
    const words = TRUE.map(([w, , z], i) => ({ w, start: Math.min(6.9, (TRUE[i + 1]?.[1] ?? z) + 0.2), end: Math.min(7, (TRUE[i + 1]?.[2] ?? z) + 0.2), endsAt: z - 0.08 }))
    const got = await alignWords(words, await soundLevels(say('dtw.wav', spans, 7)))
    expect(farthest(got)).toBeLessThan(0.09)
    const without = await alignWords(words.map(({ endsAt: _e, ...w }) => w), await soundLevels(path.join(dir, 'dtw.wav')))
    expect(farthest(without)).toBeGreaterThan(0.3)
  })

  it('keeps nothing of how the times were found', async () => {
    const tr = { language: 'en', engine: 'whisper.cpp', segments: [{ start: 0, end: 7, text: 'x', words: TRUE.map(([w, a, z]) => ({ w, start: a, end: z, endsAt: z })) }] }
    for (const got of [await alignTranscript(tr, await soundLevels(say('k.wav', spans, 7))), asHeard(tr)]) expect(Object.keys(got.segments[0].words[0])).toEqual(['w', 'start', 'end'])
  })

  it('says so when the file is not a sound it can read', async () => {
    const f = path.join(dir, 'x.wav')
    fs.writeFileSync(f, 'not a sound at all, only text that goes on for a while longer')
    await expect(soundLevels(f)).rejects.toThrow('not a WAV')
  })
})

describe('a transcript made before, heard again', () => {
  const words = (text: string, at: (i: number) => number, len = 0.3) => text.split(' ').map((w, i) => ({ w, start: at(i), end: at(i) + len }))
  const tr = (ws: TranscriptWord[], more: object = {}) => ({ language: 'en', engine: 'whisper.cpp', ...more, segments: [{ start: ws[0].start, end: ws[ws.length - 1].end, text: ws.map((w) => w.w).join(' '), words: ws, speaker: 'Ana' }] })
  const fresh = tr(words('we ship the new version on monday morning to everyone', (i) => 1 + i * 0.5), { sounds: [{ start: 9, end: 9.2 }] })

  it('keeps its words, speakers and corrections, at the new times', () => {
    // corrected by hand: “new version” is “Newton”, and a comma
    const old = tr(words('We ship the Newton on Monday, morning to everyone', (i) => i * 0.6))
    const got = wordsAtTimes(old, fresh)
    const w = got.segments[0].words
    expect(w.map((x) => x.w).join(' ')).toBe('We ship the Newton on Monday, morning to everyone')
    expect(got.segments[0]).toMatchObject({ speaker: 'Ana', text: old.segments[0].text, start: 1, end: 5.8 })
    expect(w.find((x) => x.w === 'Monday,')).toMatchObject({ start: 4, end: 4.3 })
    expect(w.find((x) => x.w === 'ship')).toMatchObject({ start: 1.5 })
    // between “the” and “on”, where “new version” is
    const n = w.find((x) => x.w === 'Newton')!
    expect(n.start).toBeGreaterThanOrEqual(2.3)
    expect(n.end).toBeLessThanOrEqual(3.5)
    expect(got.sounds).toEqual([{ start: 9, end: 9.2 }])
  })
  it('words the new hearing hasn’t, at the start, the end and in between, stay in order', () => {
    const old = tr(words('Well so we ship the new big version on monday morning to everyone thank you', (i) => i * 0.5))
    const w = wordsAtTimes(old, fresh).segments[0].words
    expect(w).toHaveLength(15)
    for (let i = 1; i < w.length; i++) expect(w[i].start).toBeGreaterThanOrEqual(w[i - 1].end - 0.002)
    expect(w.every((x) => x.end >= x.start && x.start >= 0)).toBe(true)
  })
  it('is left as it is when the two are not the same speech', () => {
    const old = tr(words('something else entirely was written here by a person', (i) => i))
    expect(wordsAtTimes(old, fresh)).toBe(old)
  })
})
