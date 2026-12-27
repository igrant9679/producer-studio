import { describe, expect, it } from 'vitest'
import { AI_USES, costWith, creditLine, KEY_STEPS, keyModels, listWords, missingWith, NEW_KEY_MODELS, optionLine, PROVIDER_DOES, recommendKey, stopsLine, TEXT_USES, usedLine } from './ownKey'
import { tokenRate } from './usage'

describe('moving to an own AI key (step 43)', () => {
  it('recommends one key: the AI the videos were made with, or Gemini as soon as media is wanted', () => {
    expect(recommendKey(['script', 'animation'], 'anthropic-api').provider).toBe('anthropic')
    expect(recommendKey(['script'], 'openrouter-api').provider).toBe('openrouter')
    expect(recommendKey(['script'], 'openai').provider).toBe('openai')
    // the desktop's own Claude sign-in, or nothing used yet
    expect(recommendKey([], 'claude-cli').provider).toBe('anthropic')
    expect(recommendKey([], undefined).provider).toBe('anthropic')
    const g = recommendKey(['script', 'clips', 'dubbing'], 'anthropic-api')
    expect(g.provider).toBe('gemini')
    expect(g.why).toContain('You want AI video clips and dubbing.')
    // whatever is recommended can do all of it
    for (const u of AI_USES) expect(missingWith(recommendKey([u], 'openrouter-api').provider, [u])).toEqual([])
  })

  it('every provider does the writing; only Gemini makes everything', () => {
    for (const does of Object.values(PROVIDER_DOES)) for (const u of TEXT_USES) expect(does).toContain(u)
    expect(missingWith('openrouter', ['script', 'pictures', 'clips'])).toEqual(['pictures', 'clips'])
    expect(missingWith('openai', ['pictures', 'clips'])).toEqual(['clips'])
    expect(missingWith('gemini', AI_USES)).toEqual([])
  })

  it('prices the same work on each provider, the drawing on the model that draws', () => {
    // a million in and a million out, of scripts: Opus 5 at $5 and $25
    expect(costWith('anthropic', [{ use: 'script', input: 1e6, output: 1e6 }])).toBeCloseTo(30)
    // of drawing: Fable 5.2 at $8 and $40
    expect(costWith('anthropic', [{ use: 'animation', input: 1e6, output: 1e6 }])).toBeCloseTo(48)
    expect(costWith('anthropic', [{ use: 'other', input: 1e6, output: 0 }, { use: 'animation', input: 1e6, output: 0 }])).toBeCloseTo(13)
    // every model a new key would use has a price of its own, not a provider's fallback
    for (const [p, m] of Object.entries(NEW_KEY_MODELS)) for (const id of [m.model, m.draws]) expect(tokenRate(p, id), id).toBeDefined()
  })

  it('uses the key’s own list of models once there is one', () => {
    expect(keyModels('anthropic')).toEqual(NEW_KEY_MODELS.anthropic)
    expect(keyModels('anthropic', { model: 'claude-sonnet-5-5', models: ['claude-sonnet-5-5', 'claude-opus-5-5'] })).toEqual({ model: 'claude-sonnet-5-5', draws: 'claude-opus-5-5' })
    expect(keyModels('anthropic', { model: 'claude-sonnet-5-5', models: ['claude-sonnet-5-5', 'claude-opus-5-5'] }, 'claude-sonnet-5-5').draws).toBe('claude-sonnet-5-5')
  })

  it('says it in words a member would', () => {
    expect(usedLine({ videos: 3, usedUsd: 4.1 })).toBe('Your three videos used about $4.10 of AI, about $1.37 each.')
    expect(usedLine({ videos: 1, usedUsd: 0.02 })).toBe('Your one video used less than 5 cents of AI.')
    expect(usedLine({ videos: 0, usedUsd: 1.5 })).toBe('You’ve used about $1.50 of AI so far.')
    expect(usedLine({ videos: 2, usedUsd: 0 })).toBeUndefined()
    expect(optionLine({ usd: 3 }, 2)).toBe('about $1.50 a video like yours')
    expect(optionLine({ usd: 3 }, 0)).toBe('about $3.00 for what you’ve done so far')
    expect(creditLine(4.1, 3)).toBe('$10 makes about seven videos like yours.')
    expect(creditLine(0, 0)).toBe('$10 is a good start.')
    expect(creditLine(30, 2)).toBe('$10 is a good start.')
    expect(listWords(['a', 'b', 'c'])).toBe('a, b and c')
    expect(stopsLine('openai', [{ use: 'script', ok: true, tried: true, detail: '' }, { use: 'clips', ok: false, tried: false, detail: '' }])).toBe('AI video clips wouldn’t work with this OpenAI key.')
    expect(stopsLine('openai', [{ use: 'script', ok: true, tried: true, detail: '' }])).toBeUndefined()
  })

  it('each provider has an account, credit, a limit and a key to copy, on its own site', () => {
    const site = { anthropic: 'platform.claude.com', gemini: 'aistudio.google.com', openai: 'platform.openai.com', openrouter: 'openrouter.ai' }
    for (const [p, steps] of Object.entries(KEY_STEPS)) {
      expect(steps.map((s) => s.title)).toEqual(['Make an account', 'Add credit', 'Set a spending limit', 'Copy your key'])
      for (const s of steps) expect(new URL(s.url)).toMatchObject({ protocol: 'https:', hostname: site[p as keyof typeof site] })
    }
  })
})
