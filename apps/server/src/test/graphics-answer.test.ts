// The AI's answer for graphics over footage (fixed 17 Dec 2026, found by the nightly rehearsal): the API refused the
// schema with sixteen optional fields as "too complex", so every field is asked for, empty when the kind doesn't use it,
// and tidyBeat takes the empties out so the graphics come out exactly as from the old shape.
import * as z from 'zod/v4'
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod'
import { describe, expect, it } from 'vitest'
import type { BeatLine } from '@producer/core'
import { AnswerSchema, beatsFromAnswer, tidyBeat, type AiBeat } from '../ai/graphics'

const lines: BeatLine[] = [
  { start: 0, end: 4, text: 'We cut the wait from ten days to three.' },
  { start: 4, end: 9, text: 'Before, it was paper forms; now it is one tap.' },
  { start: 9, end: 14, text: 'It starts in March, then April, then everywhere in June.' },
  { start: 14, end: 18, text: 'Landslides start where rain soaks a steep slope.' },
]
const empty = { value: '', label: '', title: '', items: [], left: { title: '', points: [] }, right: { title: '', points: [] }, bars: [], unit: '', events: [], text: '', sub: '', picture: '', search: '', saved: '', whole_screen: false }

describe('the graphics answer', () => {
  it('is sent with no optional field and no union, the shape the API compiles', () => {
    const f = betaZodOutputFormat(AnswerSchema) as unknown as { schema: Record<string, unknown> }
    let optional = 0
    const walk = (n: unknown) => {
      if (!n || typeof n !== 'object') return
      const o = n as { type?: string; properties?: Record<string, unknown>; required?: string[] }
      if (o.type === 'object' && o.properties) optional += Object.keys(o.properties).filter((k) => !(o.required ?? []).includes(k)).length
      for (const v of Object.values(o)) walk(v)
    }
    walk(f.schema)
    expect(optional).toBe(0)
    expect(JSON.stringify(f.schema)).not.toContain('anyOf')
    // a full answer parses
    expect(AnswerSchema.safeParse({ beats: [{ from: 1, to: 1, kind: 'stat', why: 'a number', ...empty, value: '3 days' }], names: ['Christina Cook'] }).success).toBe(true)
    expect(z.toJSONSchema(AnswerSchema)).toBeTruthy()
  })

  it('takes out what the kind doesn’t use, and keeps what it does', () => {
    expect(tidyBeat({ from: 1, to: 1, kind: 'stat', why: 'a number: 3 days', ...empty, value: '3 days', label: 'to wait' })).toEqual({ from: 1, to: 1, kind: 'stat', why: 'a number: 3 days', value: '3 days', label: 'to wait' })
    expect(tidyBeat({ from: 2, to: 2, kind: 'compare', why: 'before and after', ...empty, left: { title: 'Before', points: ['paper forms'] }, right: { title: 'Now', points: ['one tap'] }, whole_screen: true })).toEqual({
      from: 2,
      to: 2,
      kind: 'compare',
      why: 'before and after',
      left: { title: 'Before', points: ['paper forms'] },
      right: { title: 'Now', points: ['one tap'] },
      whole_screen: true,
    })
    expect(tidyBeat({ from: 3, to: 3, kind: 'timeline', why: 'dates', ...empty, events: [{ label: 'March', detail: '' }, { label: 'June', detail: 'everywhere' }] }).events).toEqual([{ label: 'March' }, { label: 'June', detail: 'everywhere' }])
  })

  it('gives the same graphics as the old shape did', () => {
    const old: AiBeat[] = [
      { from: 1, to: 1, kind: 'stat', why: 'a number: 3 days', value: '3 days', label: 'down from ten' },
      { from: 2, to: 2, kind: 'compare', why: 'before and after', left: { title: 'Before', points: ['Paper forms'] }, right: { title: 'Now', points: ['One tap'] } },
      { from: 3, to: 3, kind: 'timeline', why: 'dates in order', title: 'The roll-out', events: [{ label: 'March' }, { label: 'April' }, { label: 'June', detail: 'everywhere' }] },
      { from: 4, to: 4, kind: 'picture', why: 'something described', picture: 'Rain soaking into a steep hillside until the soil slides.' },
    ]
    const full = old.map((b) => ({ ...empty, ...b, events: b.events?.map((e) => ({ detail: '', ...e })) ?? [] }))
    const strip = (bs: ReturnType<typeof beatsFromAnswer>) => bs.map(({ id: _id, ...b }) => b)
    expect(strip(beatsFromAnswer(lines, full.map(tidyBeat)))).toEqual(strip(beatsFromAnswer(lines, old)))
    expect(beatsFromAnswer(lines, full.map(tidyBeat)).map((b) => b.graphic.kind)).toEqual(['stat', 'compare', 'timeline', 'picture'])
  })
})
