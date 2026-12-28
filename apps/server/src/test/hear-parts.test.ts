// A long recording heard in parts (roadmap step 46): where it is cut, how many at once, and the words put back in time.
import { describe, expect, it } from 'vitest'
import { coresHere, partsAtOnce, planParts, timeLeft } from '../ai/hearParts'
import { joinParts, mapWhisperJson } from '../ai/whisper'

/** Levels (every 10 ms) of somebody speaking all through, but for these silences. */
function speech(seconds: number, quiet: Array<[number, number]>): Float32Array {
  const l = new Float32Array(seconds * 100).fill(0.8)
  for (const [a, b] of quiet) l.fill(0, Math.round(a * 100), Math.round(b * 100))
  return l
}

describe('hearing in parts', () => {
  it('hears a short recording whole', () => {
    expect(planParts(speech(140, [[70, 72]]), 140)).toEqual([{ start: 0, end: 140 }])
  })

  it('cuts in the middle of the longest silence near the even places', () => {
    // even places: 100, 200, 300
    const parts = planParts(speech(400, [[90, 90.5], [120, 122], [199, 200], [320, 320.6]]), 400)
    expect(parts).toEqual([{ start: 0, end: 121 }, { start: 121, end: 199.5 }, { start: 199.5, end: 320.3 }, { start: 320.3, end: 400 }])
  })

  it('never cuts where somebody is speaking: the part goes on to the next silence it finds', () => {
    // nothing but a gap between two words around 200
    expect(planParts(speech(400, [[100, 101], [200, 200.2], [300, 301]]), 400)).toEqual([{ start: 0, end: 100.5 }, { start: 100.5, end: 300.5 }, { start: 300.5, end: 400 }])
    expect(planParts(speech(600, []), 600)).toEqual([{ start: 0, end: 600 }])
  })

  it('covers all of an hour once, in order', () => {
    const quiet = Array.from({ length: 700 }, (_, i): [number, number] => [i * 5 + 4, i * 5 + 4.4 + (i % 7) / 10])
    const parts = planParts(speech(3600, quiet), 3600)
    expect(parts.length).toBe(36)
    expect(parts[0]!.start).toBe(0)
    expect(parts.at(-1)!.end).toBe(3600)
    parts.slice(1).forEach((p, i) => {
      expect(p.start).toBe(parts[i]!.end)
      expect(quiet.some(([a, b]) => p.start > a + 0.15 && p.start < b - 0.15)).toBe(true)
    })
  })

  it('gives a server two thirds of its cores; a computer half, as far as its memory goes', () => {
    const gb = 1024 ** 3
    expect([partsAtOnce(24, false), partsAtOnce(8, false), partsAtOnce(2, false), partsAtOnce(200, false)]).toEqual([8, 2, 1, 8])
    expect([partsAtOnce(24, true, 32 * gb), partsAtOnce(8, true, 32 * gb), partsAtOnce(24, true, 5 * gb), partsAtOnce(24, true, gb)]).toEqual([4, 2, 2, 1])
  })

  it('reads a container’s own limit, not the machine’s', () => {
    expect(coresHere(() => '200000 100000\n')).toBe(2)
    const all = coresHere(() => 'max 100000\n')
    expect(all).toBeGreaterThan(0)
    expect(coresHere(() => { throw new Error('no such file') })).toBe(all)
  })

  it('puts each part’s words back where they were said', () => {
    const part = (word: string) => ({
      result: { language: 'en' },
      transcription: [{ text: ` ${word}`, offsets: { from: 500, to: 900 }, tokens: [{ text: ` ${word}`, offsets: { from: 500, to: 900 }, p: 0.9, t_dtw: 60 }, { text: '[_TT_1]', offsets: { from: 900, to: 900 }, t_dtw: -1 }] }],
    })
    const json = joinParts([{ at: 0, json: part('One') }, { at: 150.25, json: part('Two') }])
    expect(json.result).toEqual({ language: 'en' })
    expect(json.transcription![1]!.offsets).toEqual({ from: 150_750, to: 151_150 })
    expect(json.transcription![1]!.tokens!.map((k) => k.t_dtw)).toEqual([15_085, -1])
    const words = mapWhisperJson(json, 'en').segments.flatMap((s) => s.words ?? [])
    expect(words.map((w) => [w.w.trim(), w.start])).toEqual([['One', 0.5], ['Two', 150.75]])
  })

  it('says how long is left, once it can tell', () => {
    expect(timeLeft(0.01, 60_000)).toBeUndefined()
    expect(timeLeft(0.5, 3_000)).toBeUndefined()
    expect(timeLeft(1, 60_000)).toBeUndefined()
    expect(timeLeft(0.9, 60_000)).toBe('less than a minute left')
    expect(timeLeft(0.5, 60_000)).toBe('about 1 minute left')
    expect(timeLeft(0.25, 120_000)).toBe('about 6 minutes left')
    expect(timeLeft(0.1, 600_000)).toBe('about 1 hour 30 minutes left')
    expect(timeLeft(0.05, 380_000)).toBe('about 2 hours left')
  })
})
