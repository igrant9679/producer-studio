// Names checked before they go on screen or in a post (roadmap step 47b).
import { describe, expect, it } from 'vitest'
import { NAMES_ASKED, askNames, nameAnswer, respell, respellBeats, respellMoment, respellPost, unanswered } from './askNames'
import type { Beat } from './beats'

const koch = { right: 'Christina Koch', heardAs: ['Christina Cook'] }
const texts = ['Christina Cook flies with Victor Glover', 'What Cook’s crew does at Velocity']

describe('which names are asked about', () => {
  it('asks for a name that isn’t on the list, the whole of it and once, in the order it is read', () => {
    expect(askNames(['Victor Glover', 'Cook', '“Christina Cook”', 'christina cook', 'Christina Cook’s'], texts, [])).toEqual({ ask: ['Christina Cook', 'Victor Glover'], fix: [] })
  })
  it('asks for none that isn’t in what was written, and never a formful', () => {
    expect(askNames(['Neil Armstrong', '', 'x'], texts, []).ask).toEqual([])
    const many = Array.from({ length: 9 }, (_, i) => `Name${'abcdefghi'[i]}`)
    expect(askNames(many, [many.join(' ')], []).ask).toHaveLength(NAMES_ASKED)
  })
  it('puts right what the list says is heard for another name, a part of it too, and leaves a listed one', () => {
    expect(askNames(['Christina Cook', 'Cook', 'Victor'], texts, [koch, { right: 'Victor Glover', heardAs: [] }])).toEqual({ ask: [], fix: [{ from: 'Christina Cook', to: 'Christina Koch' }, { from: 'Cook', to: 'Koch' }] })
    expect(askNames(['velocity'], ['at velocity'], [{ right: 'Velocity', heardAs: [] }]).fix).toEqual([{ from: 'velocity', to: 'Velocity' }])
  })
  it('an answer settles it: the list has it from then on', () => {
    expect(nameAnswer('Christina Cook', ' Christina  Koch ')).toEqual(koch)
    expect(nameAnswer('Victor Glover', 'Victor Glover')).toEqual({ right: 'Victor Glover', heardAs: [] })
    expect(unanswered(['Christina Cook', 'Victor Glover'], [koch])).toEqual(['Victor Glover'])
    expect(unanswered(undefined, [])).toEqual([])
  })
})

describe('putting a name right wherever it was written', () => {
  const r = { from: 'Christina Cook', to: 'Christina Koch' }
  it('whole, in a hashtag, and its surname alone, but no other word', () => {
    expect(respell('Christina Cook’s day. With Cook, we cook. Cook it well.', r)).toBe('Christina Koch’s day. With Koch, we cook. Cook it well.')
    expect(respell('Cook is an engineer. Cook’s crew waits. Cook and Glover fly.', r)).toBe('Koch is an engineer. Koch’s crew waits. Koch and Glover fly.')
    expect(respell('christinacook', r)).toBe('christinakoch')
    expect(respell('ChristinaCook', r)).toBe('ChristinaKoch')
    expect(respell('Cooking with Christina Cooke', r)).toBe('Cooking with Christina Cooke')
    expect(respell('We use $& here', { from: '$&', to: 'x' })).toContain('We use')
  })
  it('on a graphic, a short and in a post, and never in a search or in what was said', () => {
    const beats = [
      { id: 'b1', start: 0, end: 1, why: '', on: true, from: 'ai', graphic: { kind: 'term', text: 'Christina Cook', sub: 'Astronaut' } },
      { id: 'b2', start: 0, end: 1, why: '', on: true, from: 'ai', graphic: { kind: 'cutaway', search: 'Christina Cook' } },
    ] as Beat[]
    expect(respellBeats(beats, [r]).map((b) => b.graphic)).toEqual([{ kind: 'term', text: 'Christina Koch', sub: 'Astronaut' }, { kind: 'cutaway', search: 'Christina Cook' }])
    expect(respellMoment({ title: 'Meet Christina Cook', hook: 'Who is Cook?' }, [r])).toEqual({ title: 'Meet Christina Koch', hook: 'Who is Koch?' })
    const post = respellPost({ titles: [{ text: 'Christina Cook flies', quote: 'I am Christina Cook', start: 0 }], description: 'By Christina Cook', chapters: [{ start: 0, title: 'Meet Cook' }], hashtags: ['ChristinaCook'], captions: { youtube: '', tiktok: 'Christina Cook!', instagram: '', linkedin: '' }, said: 'Christina Cook' } as never, [r]) as { said: string; hashtags: string[]; titles: Array<{ text: string; quote: string }>; captions: { tiktok: string }; chapters: Array<{ title: string }> }
    expect(post).toMatchObject({ said: 'Christina Cook', hashtags: ['ChristinaKoch'], titles: [{ text: 'Christina Koch flies', quote: 'I am Christina Cook' }], captions: { tiktok: 'Christina Koch!' }, chapters: [{ title: 'Meet Koch' }] })
  })
})
