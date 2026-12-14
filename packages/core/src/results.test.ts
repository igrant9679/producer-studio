// Learn from results (roadmap step 19): like is compared with like, nothing is said from too few videos, and what chance
// would give isn't claimed.
import { describe, expect, it } from 'vitest'
import { createProject, createTextItem, createTrack } from './factory'
import { type JudgedVideo, type ResultAccount, type VideoFacts, COMPARE_MIN, PATTERN_MIN, chanceOf, compareVideos, didWell, findPatterns, mainFigure, openingOf, ratioLine, readPostResults, resultState, totals, videoFacts } from './results'

const DAY = 86_400_000
const NOW = Date.parse('2026-12-14T12:00:00Z')
const facts = (over: Partial<VideoFacts> = {}): VideoFacts => ({ seconds: 40, shape: 'tall', captions: true, music: false, overlays: 0, ...over })
const account = (views: number | undefined, over: Partial<ResultAccount> = {}): ResultAccount => ({ network: 'tiktok', account: 'a1', status: 'posted', postedAt: NOW - 20 * DAY, ...(views === undefined ? {} : { week: { at: NOW - 13 * DAY, views }, latest: { at: NOW, views: views * 9 } }), ...over })

describe('Publisher’s answer, made safe', () => {
  it('keeps known fields, whole counts and https links; a figure nobody reported stays absent', () => {
    const r = readPostResults({ state: 'posted', scheduledAt: null, accounts: [{ network: 'TikTok', account: 'a1', name: ' Us ', status: 'posted', postedAt: '2026-12-01T10:00:00Z', link: 'https://t.example/1', latest: { at: '2026-12-10T00:00:00Z', views: 12.4, likes: -3, junk: 5, reach: '9' }, week: null }, { network: '', account: 'x' }] }, NOW)!
    expect(r.accounts).toEqual([{ network: 'tiktok', account: 'a1', name: 'Us', status: 'posted', postedAt: Date.parse('2026-12-01T10:00:00Z'), link: 'https://t.example/1', latest: { at: Date.parse('2026-12-10T00:00:00Z'), views: 12 } }])
    expect(r.at).toBe(NOW)
  })
  it('a link that isn’t https is dropped, and something that isn’t a post is null', () => {
    expect(readPostResults({ state: 'posted', accounts: [{ network: 'x', account: 'a', link: 'javascript:alert(1)' }] }, NOW)!.accounts[0].link).toBeUndefined()
    for (const bad of [null, 'x', {}, { state: 'posted' }, { state: 'nonsense', accounts: [] }]) expect(readPostResults(bad, NOW)).toBeNull()
  })
  it('views and impressions are never added together', () => {
    expect(totals({ accounts: [account(undefined, { latest: { at: 1, views: 10, impressions: 50, likes: 1 } }), account(undefined, { latest: { at: 2, impressions: 7, comments: 2 } })] })).toEqual({ views: 10, impressions: 7, reactions: 3, at: 2 })
    expect(totals({ accounts: [account(undefined)] })).toEqual({})
    expect(mainFigure({ at: 1, likes: 4 })).toBeNull()
  })
})

describe('against the usual of the same account', () => {
  const six = [100, 200, 300, 400, 500, 900].map((v, i) => ({ id: `v${i}`, accounts: [account(v)] }))
  it('is the first week against the middle of the OTHERS, never the running total', () => {
    const c = compareVideos(six, NOW)
    expect(c.get('v5')).toMatchObject({ ratio: 3, accounts: [{ usual: 300, others: 5, value: 900 }] })
    expect(c.get('v0')).toMatchObject({ ratio: 0.25 })
  })
  it(`says nothing under ${COMPARE_MIN} others`, () => {
    expect(compareVideos(six.slice(1), NOW).get('v5')).toBe('few')
  })
  it('never compares two accounts, or views with impressions', () => {
    const mixed = [...six.slice(0, 5), { id: 'other', accounts: [account(900, { account: 'a2' })] }, { id: 'imp', accounts: [account(undefined, { week: { at: 1, impressions: 900 } })] }]
    const c = compareVideos(mixed, NOW)
    expect(c.get('other')).toBe('few')
    expect(c.get('imp')).toBe('few')
    expect(c.get('v0')).toBe('few')
  })
  it('says why not: not posted, its first week not over, no numbers from it, too old', () => {
    const c = compareVideos(
      [
        ...six,
        { id: 'draft', accounts: [account(undefined, { status: 'pending', postedAt: undefined })] },
        { id: 'new', accounts: [account(undefined, { postedAt: NOW - 2 * DAY })] },
        { id: 'silent', accounts: [account(undefined)] },
        { id: 'old', accounts: [account(50_000, { postedAt: NOW - 300 * DAY })] },
      ],
      NOW,
    )
    expect([c.get('draft'), c.get('new'), c.get('silent'), c.get('old')]).toEqual(['not-posted', 'early', 'no-numbers', 'old'])
    expect(c.get('v5')).toMatchObject({ ratio: 3 })
  })
  it('a usual of nothing compares with nothing', () => {
    const c = compareVideos([0, 0, 0, 0, 0, 5].map((v, i) => ({ id: `z${i}`, accounts: [account(v)] })), NOW)
    expect(c.get('z5')).toBe('few')
  })
  it('in words', () => {
    expect([2.14, 1.1, 0.4, 14.6, 0.01].map(ratioLine)).toEqual(['2.1× your usual', 'about your usual', '0.4× your usual', '15× your usual', '0× your usual'])
  })
})

function random(seed: number) {
  let s = seed
  return () => (s = (s * 48271) % 2147483647) / 2147483647
}
/** A made-up channel: results spread the way views are (some far above the rest), and nothing causes anything unless `effect`. */
function channel(n: number, seed: number, effect = 1): JudgedVideo[] {
  const r = random(seed)
  const normal = () => Math.sqrt(-2 * Math.log(r())) * Math.cos(2 * Math.PI * r())
  return Array.from({ length: n }, (_, i) => {
    const ask = r() < 0.5
    return { id: `v${i}`, ratio: Math.exp(normal() * 0.9) * (ask ? effect : 1), facts: facts({ seconds: 20 + r() * 60, hook: ask ? 'Are you doing this?' : r() < 0.4 ? '3 things to stop' : 'Stop doing this', captions: r() < 0.6, music: r() < 0.5, overlays: r() < 0.5 ? 2 : 0, pace: 120 + r() * 80 }) }
  })
}

describe('what the better ones have in common', () => {
  it(`is nothing under ${PATTERN_MIN} videos, however strong it looks`, () => {
    const clear = Array.from({ length: PATTERN_MIN - 1 }, (_, i) => ({ id: `v${i}`, ratio: i < 7 ? 5 + i : 0.5, facts: facts({ music: i < 7 }) }))
    expect(findPatterns(clear)).toEqual({ have: PATTERN_MIN - 1, need: PATTERN_MIN, patterns: [] })
  })
  it('finds a strong one, says it plainly, and says the same the next time', () => {
    const p = findPatterns(channel(60, 11, 5))
    expect(p.patterns[0]).toMatchObject({ id: 'question', who: 'Videos that open with a question' })
    expect(p.patterns[0].times).toBeGreaterThan(2)
    expect(p.patterns[0].count + p.patterns[0].others).toBe(60)
    expect(findPatterns(channel(60, 11, 5))).toEqual(p)
  })
  it('a question is one wherever its mark is, and a question later on isn’t the opening', () => {
    const of = (yes: string, no: string) => findPatterns(Array.from({ length: 30 }, (_, i) => ({ id: `v${i}`, ratio: i % 2 ? 2 + i / 100 : 0.5 + i / 100, facts: facts({ hook: i % 2 ? yes : no }) }))).patterns.map((p) => p.who)
    expect(of('Still doing this? Stop now', 'Stop doing this')).toEqual(['Videos that open with a question'])
    expect(of('“Ready?”', 'Ready')).toEqual(['Videos that open with a question'])
    expect(of('I stopped. Why? Because', 'I stopped. Then')).toEqual([])
  })
  it('names the side that did better, not the side that has the thing', () => {
    const v = Array.from({ length: 30 }, (_, i) => ({ id: `v${i}`, ratio: i % 2 ? 2 + i / 100 : 0.5 + i / 100, facts: facts({ music: i % 2 === 0 }) }))
    expect(findPatterns(v).patterns).toMatchObject([{ id: 'music', who: 'Videos without music', count: 15, others: 15 }])
  })
  it('a side with too few videos, or a difference too small to act on, isn’t one', () => {
    const few = Array.from({ length: 30 }, (_, i) => ({ id: `v${i}`, ratio: i < 4 ? 9 + i : 1 + i / 100, facts: facts({ music: i < 4 }) }))
    expect(findPatterns(few).patterns).toEqual([])
    const small = Array.from({ length: 40 }, (_, i) => ({ id: `v${i}`, ratio: (i % 2 ? 1.2 : 1) + i / 10_000, facts: facts({ music: i % 2 === 1 }) }))
    expect(chanceOf(small.map((v) => Number(v.facts.music)), small.map((v) => v.ratio), 400)).toBeLessThan(0.01)
    expect(findPatterns(small).patterns).toEqual([])
  })
  it('on channels where nothing causes anything, it seldom claims something', () => {
    let claimed = 0
    for (let s = 1; s <= 120; s++) if (findPatterns(channel(24, s * 131), 1500).patterns.length) claimed++
    // measured on 400 channels a size: 2-5%; a page that shows any 1.3x difference would claim one on 76-99%
    expect(claimed).toBeLessThanOrEqual(12)
  }, 60_000)
})

describe('what the shorts picker is told', () => {
  it('short videos at half as much again or better, best first, at most five, with what they open with', () => {
    const v = [1.4, 1.6, 2, 3, 4, 5, 6].map((ratio, i) => ({ id: `v${i}`, ratio, facts: facts({ hook: `Hook ${i}`, seconds: 30.4 }) }))
    expect(didWell(v).map((x) => x.ratio)).toEqual([6, 5, 4, 3, 2])
    expect(didWell(v)[0]).toEqual({ ratio: 6, seconds: 30, hook: 'Hook 6' })
    expect(didWell(v.slice(0, 2)).map((x) => x.ratio)).toEqual([1.6])
    expect(didWell([{ id: 'long', ratio: 9, facts: facts({ seconds: 900, hook: 'Hi' }) }, { id: 'mute', ratio: 9, facts: facts() }])).toEqual([])
  })
})

describe('what the video was', () => {
  it('reads the hook on screen at the start, and the shape', () => {
    const p = createProject({ name: 'S', width: 1080, height: 1920 })
    const t = createTrack('overlay')
    p.tracks.push(t)
    t.items.push(createTextItem(0.2, 'heading', { name: 'Hook', text: 'Stop  doing\nthis', duration: 4 }), createTextItem(6, 'heading', { text: 'Later', duration: 4 }))
    expect(videoFacts(p)).toMatchObject({ shape: 'tall', hook: 'Stop doing this', seconds: 10, captions: false, music: false, overlays: 0 })
    t.hidden = true
    expect(videoFacts(p).hook).toBeUndefined()
  })
  it('the opening is the first sentence, at least four words', () => {
    expect(openingOf(['Hi.', 'I’m', 'back', 'today.', 'More.'])).toBe('Hi. I’m back today.')
    expect(openingOf([])).toBeUndefined()
  })
})

it('where a sent video stands', () => {
  const r = { state: 'scheduled' as const, scheduledAt: NOW + DAY, accounts: [], at: NOW }
  expect([resultState(undefined, NOW), resultState(r, NOW), resultState(r, NOW + 2 * DAY), resultState({ ...r, missing: true }, NOW), resultState({ ...r, state: 'waiting' }, NOW)]).toEqual(['Sent to Publisher', 'Scheduled', 'Going out', 'No longer in Publisher', 'Waiting for approval in Publisher'])
})
