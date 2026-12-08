import { describe, expect, it } from 'vitest'
import { type Correction, GRAPHIC_TIMES, graphicOffRule, kindsTurnedOff, noteWords, sameNote, suggestRules, suggestionWhy } from './spaceCorrections'
import type { SpaceRule } from './spaceRules'

const NOW = Date.UTC(2026, 11, 7, 12)
let n = 0
const note = (text: string, occasion: string, over: Partial<Correction> = {}): Correction => ({
  id: `c${++n}`,
  kind: 'note',
  text,
  where: 'writing',
  occasion,
  dismissed: false,
  createdBy: 'u1',
  createdAt: NOW - 1000 * n,
  ...over,
})
const off = (kind: string, occasion: string, over: Partial<Correction> = {}): Correction => note(kind, occasion, { kind: 'graphic-off', where: 'graphics', ...over })
const rule = (text: string, on = true): SpaceRule => ({ id: `r${++n}`, text, where: 'everywhere', on, createdBy: 'u1', createdAt: 1, updatedAt: 1 })

describe('what a note asks for', () => {
  it('sets apart how it is asked, and keeps a turn of the next word', () => {
    expect(noteWords('Can you make it a bit shorter please?')).toEqual(['shorter'])
    expect(noteWords('Less formal, and don’t use jargon')).toEqual(['less-formal', 'not-jargon'])
    expect(noteWords('More formal')).toEqual(['more-formal'])
  })
  it('two notes ask the same thing, or not', () => {
    expect(sameNote('make it shorter', 'Shorter please')).toBe(true)
    expect(sameNote('shorter', 'shorter, no jargon')).toBe(true)
    expect(sameNote('less formal', 'more formal')).toBe(false)
    expect(sameNote('shorter', 'Rewrite the whole thing for engineers who know Kubernetes well')).toBe(false)
    expect(sameNote('please', 'can you')).toBe(false)
    // one word in common is not the same ask, unless the other is short
    expect(sameNote('shorter intro music', 'shorter outro voice')).toBe(false)
    expect(sameNote('shorter', 'shorter intro, louder music, new title')).toBe(false)
    expect(sameNote('Always say Data 360 not D360', 'say Data 360, never D360')).toBe(true)
  })
})

describe('rules suggested from corrections', () => {
  it('a note given on two different things is offered, newest words first; twice on one thing is not', () => {
    expect(suggestRules([note('make it shorter', 'Launch|s1'), note('shorter', 'Launch|s1')], [], NOW)).toEqual([])
    const [s, ...rest] = suggestRules([note('Shorter please', 'Launch|s2', { from: { source: 'rewrite', projectName: 'Launch' } }), note('make it shorter', 'Launch|s1', { from: { source: 'rewrite', projectName: 'Launch' } })], [], NOW)
    expect(rest).toEqual([])
    expect(s).toMatchObject({ kind: 'note', text: 'Shorter please', where: 'writing', times: 2, projects: ['Launch'] })
    expect(s.ids).toHaveLength(2)
    expect(suggestionWhy(s)).toBe('You’ve asked for this twice, in “Launch”.')
  })
  it('a note of another area, an old one, or a different ask does not count toward it', () => {
    expect(suggestRules([note('shorter', 'a'), note('shorter', 'b', { where: 'graphics' })], [], NOW)).toEqual([])
    expect(suggestRules([note('shorter', 'a'), note('shorter', 'b', { createdAt: NOW - 91 * 86_400_000 })], [], NOW)).toEqual([])
    expect(suggestRules([note('less formal', 'a'), note('more formal', 'b')], [], NOW)).toEqual([])
  })
  it('one put aside, or a rule already there (even off), stops it', () => {
    const two = () => [note('no jargon', 'a'), note('No jargon please', 'b')]
    expect(suggestRules(two(), [], NOW)).toHaveLength(1)
    expect(suggestRules([...two(), note('no jargon', 'c', { dismissed: true })], [], NOW)).toEqual([])
    expect(suggestRules(two(), [rule('No jargon please', false)], NOW)).toEqual([])
  })
  it('a kind of graphic turned off in three videos is offered as a graphics rule', () => {
    const two = [off('list', 'p1', { from: { source: 'suggestion', projectName: 'A' } }), off('list', 'p2', { from: { source: 'suggestion', projectName: 'B' } })]
    expect(suggestRules(two, [], NOW)).toEqual([])
    expect(suggestRules([...two, off('list', 'p2')], [], NOW)).toEqual([])
    expect(suggestRules([...two, off('stat', 'p3')], [], NOW)).toEqual([])
    const [s] = suggestRules([off('list', 'p3', { from: { source: 'suggestion', projectName: 'C' }, createdAt: NOW }), ...two], [], NOW)
    expect(GRAPHIC_TIMES).toBe(3)
    expect(s).toMatchObject({ kind: 'graphic-off', graphic: 'list', where: 'graphics', times: 3, text: graphicOffRule('list'), projects: ['C', 'A', 'B'] })
    expect(s.text).toBe('Don’t put list cards over the footage.')
    expect(suggestionWhy(s)).toBe('You’ve turned off list cards in 3 videos: “C”, “A” and “B”.')
  })
  it('a long note is offered one rule long', () => {
    const long = `Shorter ${'and plainer '.repeat(40)}`
    const [s] = suggestRules([note(long, 'a'), note(long, 'b')], [], NOW)
    expect(s.text.length).toBeLessThanOrEqual(240)
    expect(s.text.endsWith('…')).toBe(true)
  })
})

describe('kinds turned off', () => {
  const b = (kind: 'list' | 'stat' | 'term', on: boolean, from = 'ai') => ({ graphic: kind === 'list' ? { kind, items: ['a'] } : kind === 'stat' ? { kind, value: '1', label: 'x' } : { kind, text: 't' }, on, from })
  it('only a kind every one of which was turned off; the person’s own don’t count', () => {
    expect(kindsTurnedOff([b('list', false), b('list', false), b('stat', false), b('stat', true), b('term', true)])).toEqual(['list'])
    expect(kindsTurnedOff([b('term', false, 'person')])).toEqual([])
    expect(kindsTurnedOff([b('term', false, 'found')])).toEqual(['term'])
  })
})
