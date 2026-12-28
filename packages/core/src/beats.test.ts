// Graphics over footage, part 2a: the beat map's candidates, the AI's answer cleaned, spacing, and the words as they
// play on the timeline after cuts.
import { describe, expect, it } from 'vitest'
import { AI_BEAT_KINDS, BEAT_KINDS, PERSON_BEAT_KINDS, type Beat, type BeatLine, beatCandidates, beatsFromCandidates, changeBeatKind, cutawaySource, defaultLayout, footageFor, graphicIsUsable, layoutsFor, normalizeGraphic, recordingWords, spaceBeats, wordLines } from './beats'
import { addAsset, addItem, createProject, createVideoItem, cutSourceRanges } from './index'
import type { Asset, TranscriptWord } from './types'

/** Words at 0.4 s each, a new line at every full stop. */
function lines(...texts: string[]): BeatLine[] {
  let t = 0
  return texts.map((text) => {
    const start = t
    t += text.split(' ').length * 0.4 + 1
    return { start, end: t - 1, text }
  })
}

describe('lines from words', () => {
  it('splits at a full stop, a pause and a long run', () => {
    const ws: TranscriptWord[] = 'So here it is. And then'.split(' ').map((w, i) => ({ w, start: i * 0.3, end: i * 0.3 + 0.25 }))
    ws.push({ w: 'later', start: 5, end: 5.3 })
    expect(wordLines(ws).map((l) => l.text)).toEqual(['So here it is.', 'And then', 'later'])
    const long = Array.from({ length: 90 }, (_, i) => ({ w: 'word', start: i * 0.3, end: i * 0.3 + 0.25 }))
    expect(wordLines(long).length).toBe(3)
  })
})

describe('the moments code can see', () => {
  it('numbers as said, written as a graphic shows them', () => {
    const ls = lines('We grew 40 percent last year.', 'It is three times faster than before.', 'That costs 1,200 dollars a month.', 'Back in 2019 we started.')
    const stats = beatCandidates(ls).filter((c) => c.kind === 'stat')
    expect(stats.map((c) => (c.graphic as { value: string }).value)).toEqual(['40%', '3×', '$1,200'])
    expect((stats[0].graphic as { label: string }).label).toBe('last year')
    // a year alone is not a figure
    expect(stats.some((c) => c.from === 3)).toBe(false)
  })

  it('a number said in several words is one figure', () => {
    const ls = lines('Our price is ninety nine dollars a month.', 'We have one hundred and twenty customers.', 'It took fifteen minutes.', 'Three times faster.')
    expect(beatCandidates(ls).map((c) => (c.graphic as { value: string }).value)).toEqual(['$99', '120', '15', '3×'])
    expect((beatCandidates(ls)[0].graphic as { label: string }).label).toBe('a month')
  })

  it('a spoken list: first, second, finally, with the words after each', () => {
    const ls = lines('There are a few things.', 'First of all, know your audience well.', 'It matters a lot.', 'Second, keep it short and clear.', 'Finally, always end with a question.')
    const list = beatCandidates(ls).find((c) => c.kind === 'list' && c.graphic)!
    expect(list.from).toBe(1)
    expect(list.to).toBe(4)
    expect(list.graphic).toEqual({ kind: 'list', items: ['know your audience well', 'keep it short and clear', 'always end with a question'] })
  })

  it('a list announced ("three ways to"), and a comparison, for the AI to consider', () => {
    const ls = lines('Here are three ways to fix it.', 'Use the new tool instead of the old one.')
    const c = beatCandidates(ls)
    expect(c.find((x) => x.kind === 'list')?.graphic).toBeUndefined()
    expect(c.find((x) => x.kind === 'list')?.why).toMatch(/three ways/)
    expect(c.find((x) => x.kind === 'compare')?.from).toBe(1)
    // "three ways" is not a figure
    expect(c.some((x) => x.kind === 'stat')).toBe(false)
  })

  it('without an AI, only what code could write is offered', () => {
    const ls = lines('We grew 40 percent last year.', 'Use the new tool instead of the old one.')
    const beats = beatsFromCandidates(ls, beatCandidates(ls))
    expect(beats.map((b) => b.graphic.kind)).toEqual(['stat'])
    expect(beats[0]).toMatchObject({ from: 'found', on: true, start: ls[0].start, end: ls[0].end })
  })
})

describe('a graphic as the AI gave it, kept to what fits', () => {
  it('trims words and drops what cannot be drawn', () => {
    expect(normalizeGraphic('stat', { value: 'lots', label: 'x' })).toBeNull()
    expect(normalizeGraphic('stat', { value: '40%', label: 'of all the customers we ever had in the whole wide world' })).toEqual({ kind: 'stat', value: '40%', label: 'of all the customers we ever had' })
    expect(normalizeGraphic('list', { items: ['only one'] })).toBeNull()
    expect(normalizeGraphic('list', { title: '', items: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] })).toEqual({ kind: 'list', items: ['a', 'b', 'c', 'd', 'e'] })
    expect(normalizeGraphic('bars', { items: [{ label: 'A', value: 3 }, { label: 'B', value: -1 }, { label: 'C', value: 'x' }] })).toBeNull()
    expect(normalizeGraphic('bars', { items: [{ label: 'A', value: 3 }, { label: 'B', value: 5 }], unit: '%' })).toEqual({ kind: 'bars', items: [{ label: 'A', value: 3 }, { label: 'B', value: 5 }], unit: '%' })
    expect(normalizeGraphic('compare', { left: { title: 'Before' }, right: { title: '' } })).toBeNull()
    expect(normalizeGraphic('term', { text: 'Retrieval-augmented generation', sub: '' })).toEqual({ kind: 'term', text: 'Retrieval-augmented generation' })
    expect(normalizeGraphic('nonsense', {})).toBeNull()
  })
})

const beat = (id: string, start: number, from: Beat['from'] = 'ai'): Beat => ({ id, start, end: start + 3, graphic: { kind: 'term', text: id }, why: '', on: true, from })

describe('spacing', () => {
  it('a graphic within 15 s of the last one kept, or in the first seconds, is switched off; the person’s own stay', () => {
    const out = spaceBeats([beat('a', 1), beat('b', 5), beat('c', 22), beat('d', 30), beat('e', 33, 'person'), beat('f', 40)], { from: 0 })
    expect(out.map((b) => [b.id, b.on])).toEqual([
      ['a', false],
      ['b', true],
      ['c', true],
      ['d', false],
      ['e', true],
      ['f', false],
    ])
  })
})

describe('changing what a graphic shows', () => {
  it('carries its words over and picks the layout that suits', () => {
    const b: Beat = { ...beat('x', 10), graphic: { kind: 'list', title: 'Three steps', items: ['Plan', 'Build', 'Ship'] } }
    const t = changeBeatKind(b, 'timeline')
    expect(t.graphic).toEqual({ kind: 'timeline', title: 'Three steps', items: [{ label: 'Plan' }, { label: 'Build' }, { label: 'Ship' }] })
    const term = changeBeatKind(b, 'term')
    expect(term.graphic).toEqual({ kind: 'term', text: 'Three steps', sub: 'Build' })
    expect(term.layout).toBe('band')
    for (const k of ['stat', 'list', 'compare', 'bars', 'timeline', 'term'] as const) expect(graphicIsUsable(changeBeatKind(b, k).graphic)).toBe(true)
  })
})

describe('the words as they play on the timeline', () => {
  it('cut words are gone and the rest are in timeline seconds', () => {
    const words = 'one two three four five six seven eight'.split(' ').map((w, i) => ({ w, start: i, end: i + 0.6 }))
    const rec: Asset = { id: 'rec', kind: 'video', name: 'me.mp4', src: '/r.mp4', duration: 8, width: 1920, height: 1080, hasAudio: true, transcript: { language: 'en', engine: 'test', segments: [{ start: 0, end: 8, text: words.map((w) => w.w).join(' '), words }] } }
    let p = addAsset(createProject({ id: 'p' }), rec)
    p = addItem(p, createVideoItem(rec, 0, { id: 'v', duration: 8 }))
    // cut "three four" (2 s to 4 s)
    p = cutSourceRanges(p, 'v', [{ start: 1.9, end: 3.9 }])
    const ws = recordingWords(p, ['rec'])
    expect(ws.map((w) => w.w)).toEqual(['one', 'two', 'five', 'six', 'seven', 'eight'])
    const five = ws.find((w) => w.w === 'five')!
    expect(five.start).toBeCloseTo(2, 2)
  })
})

describe('where a cutaway’s footage comes from (step 9b)', () => {
  it('keeps a source that was asked for, their own footage then stock when absent; footage counts only while its words and source are the cutaway’s', () => {
    expect(normalizeGraphic('cutaway', { search: 'harbour at dawn', source: 'ai' })).toEqual({ kind: 'cutaway', search: 'harbour at dawn', source: 'ai' })
    expect(normalizeGraphic('cutaway', { search: 'harbour at dawn', source: 'library' })).toEqual({ kind: 'cutaway', search: 'harbour at dawn', source: 'library' })
    expect(normalizeGraphic('cutaway', { search: 'harbour at dawn', source: 'stock' })).toEqual({ kind: 'cutaway', search: 'harbour at dawn', source: 'stock' })
    expect(normalizeGraphic('cutaway', { search: 'harbour at dawn', source: 'elsewhere' })).toEqual({ kind: 'cutaway', search: 'harbour at dawn' })
    expect(cutawaySource({ kind: 'cutaway', search: 'x' })).toBe('auto')
    const asset = { id: 'a1', kind: 'video' as const, name: 'Cutaway', src: '/a.mp4', duration: 8 }
    const footage = { search: 'harbour at dawn', source: 'stock' as const, asked: 'auto' as const, asset }
    // found by asking for stock alone: not an answer to "their own first"
    expect(footageFor({ graphic: { kind: 'cutaway', search: 'harbour at dawn' }, footage: { ...footage, asked: undefined } })).toBeUndefined()
    expect(footageFor({ graphic: { kind: 'cutaway', search: 'harbour at dawn', source: 'stock' }, footage: { ...footage, asked: undefined } })).toBeTruthy()
    expect(footageFor({ graphic: { kind: 'cutaway', search: 'harbour at dawn' }, footage })).toBe(footage)
    expect(footageFor({ graphic: { kind: 'cutaway', search: 'harbour at dawn', source: 'ai' }, footage })).toBeUndefined()
    expect(footageFor({ graphic: { kind: 'cutaway', search: 'harbour at night' }, footage })).toBeUndefined()
    expect(footageFor({ graphic: { kind: 'cutaway', search: 'harbour at dawn', source: 'library' }, footage: { ...footage, asked: undefined, source: 'library' } })).toBeTruthy()
    expect(footageFor({ graphic: { kind: 'term', text: 'x' }, footage })).toBeUndefined()
  })
})

describe('cutaways in the beat map (step 9)', () => {
  const cut = (id: string, start: number, from: Beat['from'] = 'ai'): Beat => ({ id, start, end: start + 3, graphic: { kind: 'cutaway', search: 'harbour at dawn' }, why: '', on: true, from })

  it('keeps its search to a few plain words, and needs some', () => {
    expect(normalizeGraphic('cutaway', { search: '  the old   harbour at dawn with fishing boats coming in slowly today ' })).toEqual({ kind: 'cutaway', search: 'the old harbour at dawn with fishing boats' })
    expect(normalizeGraphic('cutaway', { search: 'ab' })).toBeNull()
    expect(normalizeGraphic('cutaway', {})).toBeNull()
    expect(graphicIsUsable({ kind: 'cutaway', search: 'boats' })).toBe(true)
  })

  it('none in the first 5 seconds, and two at least 30 seconds apart; a graphic between them is fine; the person’s own are kept', () => {
    // b is 20 s after a: far enough for a graphic, too soon for another cutaway
    const out = spaceBeats([cut('early', 3), cut('a', 10), cut('b', 30), beat('g', 31), cut('c', 46), cut('mine', 50, 'person')])
    const on = Object.fromEntries(out.map((b) => [b.id, b.on]))
    expect(on).toEqual({ early: false, a: true, b: false, g: true, c: true, mine: true })
    // a graphic's own spacing is unchanged by cutaways
    expect(spaceBeats([beat('x', 5), beat('y', 21)]).map((b) => b.on)).toEqual([true, true])
  })

  it('is always on the whole screen, and a person can turn any moment into one and back', () => {
    expect(layoutsFor({ kind: 'cutaway', search: 'boats' })).toEqual(['screen'])
    expect(defaultLayout({ kind: 'cutaway', search: 'boats' })).toBe('screen')
    const list: Beat = { ...beat('l', 10), graphic: { kind: 'list', title: 'Morning routine', items: ['coffee', 'a walk'] } }
    const made = changeBeatKind(list, 'cutaway')
    expect(made.graphic).toEqual({ kind: 'cutaway', search: 'Morning routine coffee a walk' })
    expect(made.layout).toBe('screen')
    expect(changeBeatKind(made, 'term').graphic).toEqual({ kind: 'term', text: 'Morning routine coffee a walk' })
    expect(PERSON_BEAT_KINDS).toContain('cutaway')
    expect(AI_BEAT_KINDS).toContain('cutaway')
    // the library keeps graphics, not footage
    expect(BEAT_KINDS as string[]).not.toContain('cutaway')
  })
})

describe('words that don’t fit', () => {
  it('stop at a whole word, and never on one that leads to another', () => {
    const side = (title: string) => (normalizeGraphic('compare', { left: { title, points: ['Military'] }, right: { title: 'Her', points: ['Engineering'] } }) as { left: { title: string } }).left.title
    expect(side('The rest of the crew')).toBe('The rest of the crew')
    expect(side('The rest of the internationally-known crew')).toBe('The rest')
    const label = (l: string) => (normalizeGraphic('stat', { value: '40%', label: l }) as { label: string }).label
    expect(label('of new members leave before the end of their first month')).toBe('of new members leave before the end')
    expect(label('Donaudampfschifffahrtsgesellschaft '.repeat(3))).toBe('Donaudampfschifffahrtsgesellschaft')
    expect(label('made for')).toBe('made for')
  })
})
