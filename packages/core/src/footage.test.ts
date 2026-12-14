import { describe, expect, it } from 'vitest'
import { type ScoredSpan, footageGaps, footageInUse, footageQuery, matchingRuns, momentClock, ownFootageUrl, parseOwnFootage, windowIn } from './footage'
import type { Project } from './types'

describe('what the picture model is asked', () => {
  it('drops the asking, and "me" is a person', () => {
    expect(footageQuery('whiteboard')).toBe('whiteboard')
    expect(footageQuery('  Find the shots of a whiteboard? ')).toBe('a whiteboard')
    expect(footageQuery('show me outdoors')).toBe('outdoors')
    expect(footageQuery('me outdoors')).toBe('a person outdoors')
    expect(footageQuery('me and my dog')).toBe('a person and a dog')
    expect(footageQuery('clips where I’m driving')).toBe('a person is driving')
    expect(footageQuery('us at the beach')).toBe('people at the beach')
    // words that only contain them are left alone, and so is a search that is only such a word
    expect(footageQuery('menu on a table')).toBe('menu on a table')
    expect(footageQuery('video')).toBe('video')
    expect(footageQuery('x'.repeat(900)).length).toBeLessThanOrEqual(200)
  })
})

describe('moments from stretches', () => {
  const s = (from: number, to: number, score: number): ScoredSpan => ({ from, to, score })
  it('joins neighbours, best first, and needs one at the cut-off', () => {
    const runs = matchingRuns([s(0, 4, 0.02), s(5, 8, 0.095), s(9, 12, 0.2), s(13, 14, 0.01), s(40, 45, 0.12), s(60, 70, 0.09)], 0.1)
    expect(runs).toEqual([
      { from: 5, to: 12, score: 0.2, best: { from: 9, to: 12 }, shots: [s(9, 12, 0.2)] },
      { from: 40, to: 45, score: 0.12, best: { from: 40, to: 45 }, shots: [s(40, 45, 0.12)] },
    ])
  })
  it('knows the shots in a moment, best first', () => {
    expect(matchingRuns([s(0, 4, 0.12), s(5, 8, 0.09), s(9, 12, 0.2)], 0.1)[0].shots).toEqual([s(9, 12, 0.2), s(0, 4, 0.12)])
  })
  it('does not join across a gap nobody looked at, or a stretch that shows something else', () => {
    expect(matchingRuns([s(0, 2, 0.2), s(30, 32, 0.2)], 0.1)).toHaveLength(2)
    expect(matchingRuns([s(0, 2, 0.2), s(3, 4, 0), s(5, 6, 0.2)], 0.1)).toHaveLength(2)
    expect(matchingRuns([], 0.1)).toEqual([])
  })
  it('a cutaway sits around the best of it, inside it, and not at all when it is too short', () => {
    const run = { from: 10, to: 30, score: 1, best: { from: 28, to: 30 } }
    expect(windowIn(run, 4, 60)).toEqual({ at: 26, end: 30 })
    expect(windowIn({ ...run, best: { from: 18, to: 20 } }, 4, 60)).toEqual({ at: 17, end: 21 })
    expect(windowIn({ ...run, to: 12, best: { from: 10, to: 12 } }, 4, 60)).toBeNull()
    // the last look may be trusted a little further, never past the clip
    expect(windowIn({ ...run, to: 13, best: { from: 10, to: 13 } }, 4, 60, 1)).toEqual({ at: 10, end: 14 })
    expect(windowIn({ ...run, to: 13, best: { from: 10, to: 13 } }, 4, 13, 1)).toBeNull()
  })
})

describe('their own footage', () => {
  it('is remembered by clip and time', () => {
    expect(parseOwnFootage(ownFootageUrl('a_1-x', 12.345))).toEqual({ assetId: 'a_1-x', at: 12.35 })
    expect(parseOwnFootage('https://example.com/own:a@1')).toBeNull()
    expect(parseOwnFootage('library:own')).toBeNull()
  })
  it('a project’s recordings are never its cutaways; a silent overlay takes only its own stretch', () => {
    const p = {
      tracks: [
        { main: true, items: [{ type: 'video', assetId: 'rec', in: 0, duration: 10, volume: 0 }] },
        { items: [{ type: 'audio', assetId: 'mic', in: 0, duration: 10 }, { type: 'text' }] },
        { items: [{ type: 'video', assetId: 'guest', in: 0, duration: 5, volume: 1 }, { type: 'video', assetId: 'broll', in: 20, duration: 4, speed: 2, volume: 0 }, { type: 'image', assetId: 'pic', duration: 3 }] },
      ],
    } as unknown as Project
    expect(footageInUse(p)).toEqual({ skip: ['rec', 'mic', 'guest'], used: [{ assetId: 'broll', from: 20, to: 28 }, { assetId: 'pic', from: 0, to: 0 }] })
  })
})

it('says what can’t be found yet, and nothing when all of it can', () => {
  const all = { sees: true, looked: 4, waiting: 0, unheard: 0, unheardIds: [] }
  expect(footageGaps(all)).toBe('')
  expect(footageGaps({ ...all, waiting: 1 })).toBe('1 clip is still being looked at.')
  expect(footageGaps({ ...all, sees: false, waiting: 3, unheard: 2 })).toBe('Pictures can’t be searched right now, so only names and what is said are. 2 clips haven’t been listened to, so what is said in them can’t be found.')
})

it('times read as people read them', () => {
  expect([0, 7.9, 65, 3723].map(momentClock)).toEqual(['0:00', '0:07', '1:05', '1:02:03'])
})
