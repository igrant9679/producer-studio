import { describe, expect, it } from 'vitest'
import { RULES_CHARS_MAX, RULES_HEADER, RULE_MAX, type SpaceRule, rulesBlock, rulesChars, rulesFor, rulesProblem, similarRule, withRules } from './spaceRules'

let n = 0
const rule = (text: string, o: Partial<SpaceRule> = {}): SpaceRule => ({ id: `r${++n}`, text, where: 'everywhere', on: true, createdBy: 'u1', createdAt: n, updatedAt: n, ...o })

describe('which rules an area gets', () => {
  const plain = rule('Write short sentences without jargon.')
  const logo = rule('Never put a graphic over the logo in the corner.', { where: 'graphics' })
  const um = rule('Cut every “basically”.', { where: 'cutting' })
  const off = rule('Always end on a question.', { on: false })
  const all = [um, off, logo, plain]

  it('everywhere reaches every area; an area’s rule only that area; a rule switched off none', () => {
    expect(rulesFor(all, 'graphics').map((r) => r.id)).toEqual([plain.id, logo.id])
    expect(rulesFor(all, 'writing').map((r) => r.id)).toEqual([plain.id])
    expect(rulesFor(all, 'cutting').map((r) => r.id)).toEqual([plain.id, um.id])
    expect(rulesFor(all, 'check').map((r) => r.id)).toEqual([plain.id])
    // the assistant does everything: every rule that is on, oldest first
    expect(rulesFor(all, 'all').map((r) => r.id)).toEqual([plain.id, logo.id, um.id])
  })

  it('the block: the header, then the rules numbered; the person’s own words win, and it says so', () => {
    const b = rulesBlock(all, 'graphics')
    expect(b.count).toBe(2)
    expect(b.text).toBe(`${RULES_HEADER}\n1. Write short sentences without jargon.\n2. Never put a graphic over the logo in the corner.`)
    expect(RULES_HEADER).toContain('unless the person’s request here says otherwise')
    expect(rulesBlock([off], 'writing')).toEqual({ text: '', count: 0 })
  })

  it('instructions get the block after them, and are left alone with no rules', () => {
    expect(withRules('You write.', rulesBlock([plain], 'writing'))).toBe(`You write.\n\n${RULES_HEADER}\n1. Write short sentences without jargon.`)
    expect(withRules('You write.', rulesBlock([], 'writing'))).toBe('You write.')
    expect(withRules('You write.', undefined)).toBe('You write.')
  })

  it('the block never passes the cap', () => {
    const many = Array.from({ length: 12 }, (_, i) => rule(`${'x'.repeat(190)} ${i}`))
    const b = rulesBlock(many, 'writing')
    expect(b.count).toBe(10)
    expect(b.text.length).toBeLessThan(RULES_CHARS_MAX + 400)
  })
})

describe('keeping the rules within bounds', () => {
  it('30 rules, 240 characters each, 2,000 characters for the rules that are on', () => {
    expect(rulesProblem(Array.from({ length: RULE_MAX }, (_, i) => rule(`Rule ${i}`)))).toBeNull()
    expect(rulesProblem(Array.from({ length: RULE_MAX + 1 }, (_, i) => rule(`Rule ${i}`)))).toContain('up to 30 rules')
    expect(rulesProblem([rule('y'.repeat(241))])).toContain('up to 240 characters')
    const nine = Array.from({ length: 9 }, () => rule('z'.repeat(230)))
    expect(rulesChars(nine)).toBe(2070)
    expect(rulesProblem(nine)).toContain('2,070')
    // turning one off makes room
    expect(rulesProblem(nine.map((r, i) => (i === 0 ? { ...r, on: false } : r)))).toBeNull()
  })
})

describe('a rule like one already there', () => {
  const brand = rule('Always write the product as “Data 360” on screen.')
  const jargon = rule('Write short sentences without jargon.')

  it('most words shared, or one inside the other, is the same rule; another subject is not', () => {
    expect(similarRule([brand, jargon], 'always write the product as Data 360')?.id).toBe(brand.id)
    expect(similarRule([brand, jargon], 'No jargon, short sentences')?.id).toBe(jargon.id)
    expect(similarRule([brand, jargon], 'Never put a graphic over the logo')).toBeUndefined()
    // the rule being edited is not like itself
    expect(similarRule([brand], brand.text, brand.id)).toBeUndefined()
  })
})
