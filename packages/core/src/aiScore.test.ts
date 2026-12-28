// How good the AI is (roadmap step 44): the measures, worked out by code from what the AI made and what was said.
import { describe, expect, it } from 'vitest'
import { SCORE_LIMIT_USD, currentRuns, sameScoring, graphicScoreItems, partScores, plantTakes, postItems, priceItem, scoreBlocked, scoreEstimate, scoreLine, shortItems, takeItems, unheardWords, type ScoreItem, type ScoreRun } from './aiScore'
import type { PostWords } from './postWords'
import type { CutPlan } from './retakes'
import type { ShortsPlan } from './shorts'
import type { TranscriptWord } from './types'

/** Half a second a word, a breath of 0.4 s after each sentence. */
function speak(text: string): TranscriptWord[] {
  let t = 0
  return text.split(' ').map((w) => {
    const x = { w, start: t, end: t + 0.45 }
    t += /[.?!]$/.test(w) ? 0.9 : 0.5
    return x
  })
}
const TALK = 'We launch in the spring of next year from Florida. The rocket has 5 engines and stands very tall indeed. Short one. My crew trains for this every single day of the week. It will be the longest flight that any of us has made. Come and watch us go from the beach.'
const words = speak(TALK)
const end = words.at(-1)!.end + 0.5
const plan = (o: Partial<CutPlan>): CutPlan => ({ lines: [], groups: [], cuts: [], decidedBy: 'ai', ...o }) as CutPlan
const cutOf = (s: { start: number; end: number }) => ({ id: `c${s.start}`, kind: 'retake' as const, start: s.start, end: s.end, reason: 'said again', on: true })

describe('lines said twice on purpose', () => {
  const p = plantTakes(words, end, 3)
  /** What the made recording says: each piece's words, moved to where it plays. */
  const heard = (() => {
    const out: TranscriptWord[] = []
    let t = 0
    for (const x of p.pieces) {
      for (const w of words) if ((w.start + w.end) / 2 >= x.start && (w.start + w.end) / 2 < x.end) out.push({ w: w.w, start: t + w.start - x.start, end: t + w.end - x.start })
      t += x.end - x.start
    }
    return out
  })()

  it('plays the whole recording in order, with the dropped takes put in', () => {
    expect(p.planted.map((x) => x.kind)).toEqual(['broke', 'trailed', 'broke'])
    const extra = p.planted.reduce((n, x) => n + x.drop.end - x.drop.start, 0)
    expect(p.pieces.reduce((n, x) => n + x.end - x.start, 0)).toBeCloseTo(end + extra, 1)
    // take the drops out and it is the original again
    expect(heard.filter((w) => !p.planted.some((x) => (w.start + w.end) / 2 > x.drop.start && (w.start + w.end) / 2 < x.drop.end)).map((w) => w.w).join(' ')).toBe(TALK)
  })
  it('is right when the dropped takes go, and wrong when the good one does or nothing does', () => {
    const right = takeItems(plan({ cuts: p.planted.map((x) => cutOf(x.drop)) }), heard, p.planted)
    expect(right.map((i) => i.ok)).toEqual([true, true, true])
    expect(right[0]!.said).toMatch(/^(We launch|The rocket|My crew)/)
    expect(takeItems(plan({}), heard, p.planted).map((i) => i.ok)).toEqual([false, false, false])
    expect(takeItems(plan({ cuts: [cutOf(p.planted[0]!.keep)] }), heard, p.planted)[0]!.ok).toBe(false)
  })
  it('says so when the AI didn’t choose, and asks about the repeats in a person’s own recording', () => {
    const g = { id: 'g', kind: 'retake' as const, keep: 0, takes: [] }
    expect(takeItems(plan({ decidedBy: 'default', note: 'No AI', groups: [g] }), heard, [])[0]).toMatchObject({ id: 'takes-ai', ok: false, detail: 'No AI' })
    // no repeated line found: it had nothing to choose
    expect(takeItems(plan({ decidedBy: 'default' }), heard, [])).toEqual([])
    const own = takeItems(plan({ groups: [{ id: 'g', kind: 'retake', keep: 1, why: 'it is whole', takes: [{ start: 0, end: 1, text: 'So we' }, { start: 1, end: 3, text: 'So we launch' }] }] }), heard, [])
    expect(own).toMatchObject([{ ok: null, by: 'person', made: 'Take 2 stays: it is whole', said: '1. So we\n2. So we launch' }])
  })
  it('never passes a line nobody heard', () => {
    const [p0] = p.planted
    const without = (r: { start: number; end: number }) => heard.filter((w) => !((w.start + w.end) / 2 > r.start && (w.start + w.end) / 2 < r.end))
    // the kept take unheard: not counted; the dropped one unheard: still in the recording, unless its time was cut
    expect(takeItems(plan({}), without(p0!.keep), [p0!])).toEqual([])
    expect(takeItems(plan({}), without(p0!.drop), [p0!])).toMatchObject([{ ok: false, detail: expect.stringContaining('wasn’t heard') }])
    expect(takeItems(plan({ cuts: [cutOf(p0!.drop)] }), without(p0!.drop), [p0!])).toMatchObject([{ ok: true }])
  })
  it('is wrong when the cut runs on into words said only once', () => {
    const p1 = p.planted[1]!
    const [i] = takeItems(plan({ cuts: [cutOf({ start: p1.drop.start, end: p1.drop.end + 4 })] }), heard, [p1])
    expect(i).toMatchObject({ ok: false, detail: expect.stringContaining('said only once') })
  })
  it('is wrong when a cut away from those lines takes a word said nowhere near', () => {
    const w = 'Here is one line. We have flooding, we have drought most years.'.split(' ').map((x, i) => ({ w: x, start: 200 + i, end: 200.8 + i }))
    const all = [...heard, ...w]
    const other = takeItems(plan({ cuts: [cutOf({ start: 204, end: 207 })] }), all, p.planted).find((i) => i.id === 'takes-other')
    expect(other).toMatchObject({ ok: false, detail: expect.stringContaining('flooding') })
    expect(takeItems(plan({ cuts: [cutOf({ start: 204, end: 206 })] }), all, p.planted).some((i) => i.id === 'takes-other')).toBe(false)
  })
  it('doesn’t pick a sentence the speech model made up: eight words in a second', () => {
    const quick = 'I think that is a great thing to do.'.split(' ').map((w, i) => ({ w, start: 20 + i * 0.1, end: 20.08 + i * 0.1 }))
    expect(plantTakes(quick, 30).planted).toEqual([])
  })
  it('puts none into a recording with no sentence it could be done to', () => {
    expect(plantTakes(speak('Yes. No. Maybe so.'), 3)).toEqual({ pieces: [{ start: 0, end: 3 }], planted: [] })
  })
})

describe('what is asked and what code answers', () => {
  const moment = (start: number, stop: number) => ({ start, end: stop, title: 'The rocket', hook: 'h', why: 'w' })
  const shorts = (ms: Array<ReturnType<typeof moment>>, decidedBy = 'ai') => ({ moments: ms, decidedBy }) as unknown as ShortsPlan

  it('shorts: whole sentences by code, and whether each stands alone as a question', () => {
    const s0 = words.find((w) => w.w === 'The')!.start
    const s1 = words.find((w) => w.w === 'indeed.')!.end
    const { items, agree } = shortItems([shorts([moment(s0, s1)]), shorts([moment(s0, s1 - 1)])], words)
    expect(items.map((i) => [i.id, i.ok])).toEqual([['shorts-0-0', true], ['shorts-own-0', null], ['shorts-claims-0', null], ['shorts-1-0', false]])
    expect(items[1]!.said).toBe('The rocket has 5 engines and stands very tall indeed.')
    // the title and hook beside what is said, with the words in them that nobody said
    expect(items[2]).toMatchObject({ thing: 'short-0-0', made: 'The rocket\nh', said: items[1]!.said })
    expect(items[2]!.detail).toBeUndefined()
    const bold = shortItems([shorts([{ ...moment(s0, s1), hook: 'The tallest rocket ever' }])], words).items
    expect(bold.find((i) => i.id === 'shorts-claims-0')!.detail).toBe('Words nobody said: tallest')
    expect(agree).toBeGreaterThan(0.5)
    expect(shortItems([shorts([])], words).items).toMatchObject([{ id: 'shorts-ai', ok: false }])
  })
  it('shorts are judged as they are made: a line said twice counts once', () => {
    const said = 'We asked every member what they needed. We asked every member what they needed. It changed our whole plan.'.split(' ').map((w, i) => ({ w, start: i, end: i + 0.8 }))
    const { items } = shortItems([shorts([moment(0, said.length)])], said)
    expect(items[0]).toMatchObject({ id: 'shorts-0-0', ok: true })
    expect(items[1]!.said).toBe('We asked every member what they needed. It changed our whole plan.')
  })
  it('graphics: a number nobody said is a fault; a drawing’s description is only shown to the person', () => {
    const items = graphicScoreItems(
      [
        { start: 5, end: 9, why: '', graphic: { kind: 'stat', value: '5', label: 'engines' } },
        { start: 5, end: 9, why: '', graphic: { kind: 'stat', value: '7', label: 'parachutes' } },
        { start: 12, end: 15, why: '', graphic: { kind: 'picture', description: 'A crew of 4 training' } },
      ],
      words,
    )
    expect(items.map((i) => [i.id, i.ok])).toEqual([['graphics-0', true], ['graphics-fit-0', null], ['graphics-1', false], ['graphics-fit-1', null], ['graphics-fit-2', null]])
    expect(items[3]!.detail).toContain('parachutes')
    expect(items[1]!.said).toContain('5 engines')
  })
  it('words to post: nothing to ask when the AI didn’t write them', () => {
    const post = { titles: [{ text: 'We launch in spring' }], description: 'A free ticket for everyone', captions: { x: 'Same', linkedin: 'Same' }, said: TALK, decidedBy: 'ai' } as unknown as PostWords
    const items = postItems(post, [])
    expect(items.map((i) => i.id)).toEqual(['post-code', 'post-titles', 'post-description', 'post-captions'])
    expect(items[2]!.detail).toContain('ticket')
    expect(items[3]!.made).toBe('Same')
    expect(postItems({ ...post, decidedBy: 'default' } as unknown as PostWords, [])).toMatchObject([{ id: 'post-ai', ok: false }])
  })
  it('knows a word by its beginning', () => {
    expect(unheardWords('Launching the rockets with parachutes', TALK)).toEqual(['parachutes'])
  })
  it('a price is fair from half to one and a half times, and under a cent either way', () => {
    expect(priceItem('a', 'x', 1, 1.4).ok).toBe(true)
    expect(priceItem('a', 'x', 1, 1.6).ok).toBe(false)
    expect(priceItem('a', 'x', 1, 0.4).ok).toBe(false)
    expect(priceItem('a', 'x', 0.002, 0.009).ok).toBe(true)
  })
})

describe('adding up', () => {
  const item = (id: string, ok: boolean | null, o: Partial<ScoreItem> = {}): ScoreItem => ({ id, part: 'graphics', what: '', ok, by: 'code', ...o })
  const of = (items: ScoreItem[]) => partScores([{ items }]).find((p) => p.part === 'graphics')!

  it('counts a thing once: wrong when one check says so, right when all do', () => {
    expect(of([item('a', true, { thing: 'g0' }), item('b', false, { thing: 'g0' })])).toMatchObject({ right: 0, answered: 1, result: 'weak' })
    expect(of([item('a', true, { thing: 'g0' }), item('b', null, { thing: 'g0' })])).toMatchObject({ waiting: 1, share: null, result: 'waiting' })
    expect(of([item('a', true, { thing: 'g0' }), item('b', true, { thing: 'g0' })])).toMatchObject({ right: 1, share: 1, result: 'good' })
  })
  it('keeps the same thing of two recordings apart, and needs no answer that can’t change the result', () => {
    const two = partScores([{ items: [item('a', true, { thing: 'g0' })] }, { items: [item('a', false, { thing: 'g0' })] }]).find((p) => p.part === 'graphics')!
    expect(two).toMatchObject({ right: 1, answered: 2, result: 'weak' })
    // two wrong of six can't reach 90% whatever the last says
    expect(of([item('a', false), item('b', false), item('c', true), item('d', null)]).result).toBe('weak')
    expect(scoreLine([{ items: [item('a', false), item('b', null, { part: 'post', by: 'person' })] }])).toBe('0 of 2 parts are good enough. Weak: graphics and cutaways. 1 question waits for an answer.')
    expect(scoreLine([])).toBe('Nothing is scored yet.')
  })
})

describe('words only, and a model being tried (step 47)', () => {
  const item = (id: string, part: ScoreItem['part'], ok: boolean): ScoreItem => ({ id, part, what: id, ok, by: 'code' })
  const words = { material: 'c', only: 'words' as const, items: [item('takes-0', 'takes', true), item('price-takes', 'price', true)] }
  const all = { material: 'c', items: [item('takes-0', 'takes', false), item('drawn-check', 'drawn', true), item('price-takes', 'price', false), item('price-drawn', 'price', true)] }
  const tried = { material: 'c', trial: 'claude-opus-5-6', items: [item('takes-0', 'takes', false)] }

  it('the totals take the newest answers, the drawings from the run that had them, and nothing from a model being tried', () => {
    const runs = currentRuns([tried, words, all])
    expect(runs.map((r) => r.items.map((i) => i.id))).toEqual([['takes-0', 'price-takes'], ['drawn-check', 'price-drawn']])
    expect(runs.flatMap((r) => r.items).every((i) => i.ok)).toBe(true)
  })

  it('a run takes the place of its own kind only', () => {
    expect(sameScoring(words, { material: 'c', only: 'words' })).toBe(true)
    expect(sameScoring(words, all)).toBe(false)
    expect(sameScoring(all, tried)).toBe(false)
  })

  it('costs a fraction of a whole one', () => {
    expect(scoreEstimate(125, false, 'words')).toBeLessThan(0.35)
    expect(scoreEstimate(125, true, 'words')).toBe(scoreEstimate(125, false, 'words'))
    expect(scoreEstimate(125, false, 'drawn')).toBeLessThan(scoreEstimate(125))
  })
})

describe('what may be started', () => {
  const v = { enabled: true, runs: [] as ScoreRun[], spentUsd: 0, limitUsd: SCORE_LIMIT_USD }
  const m = (id: string) => ({ id, usd: scoreEstimate(120, id === 'own') })
  it('the first on its own, then the rest, and nothing the limit may not cover', () => {
    expect(scoreBlocked(m('c'), v)).toBeNull()
    expect(scoreBlocked(m('a'), v)).toMatch(/on its own/)
    const run = { material: 'c' } as ScoreRun
    expect(scoreBlocked(m('a'), { ...v, runs: [{ ...run, stopped: 'an operator stopped it' }] })).toMatch(/on its own/)
    expect(scoreBlocked(m('own'), { ...v, runs: [run] })).toBeNull()
    expect(scoreBlocked(m('a'), { ...v, runs: [run], spentUsd: 23 })).toMatch(/\$2\.00\) may not cover/)
  })
  it('estimates less for a person’s own recording: it has no drawn scene', () => {
    expect(scoreEstimate(120)).toBe(3.2)
    expect(scoreEstimate(120, true)).toBe(1.7)
  })
})
