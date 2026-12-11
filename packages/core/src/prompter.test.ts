import { describe, expect, it } from 'vitest'
import { PROMPTER_SCRIPT, scriptPrice, scriptTokens, tidyScript } from './prompter'

describe('the teleprompter script (step 10b)', () => {
  it('keeps only the words to say, in paragraphs', () => {
    const raw = '# Why it matters\n\n**Most people** skip this.\n[smile] Here is why. (pause)\n\n- one thing\n- another thing\r\n\n\n\n2) Last: try it.'
    expect(tidyScript(raw)).toBe('Why it matters\n\nMost people skip this. Here is why.\n\none thing another thing\n\nLast: try it.')
  })

  it('keeps brackets that are part of what is said', () => {
    expect(tidyScript('It costs less (about half) than last year.')).toBe('It costs less (about half) than last year.')
  })

  it('prices a longer script higher, and nothing without a model', () => {
    expect(scriptTokens(2).output).toBeGreaterThan(scriptTokens(1).output)
    expect(scriptTokens(1).output).toBe(Math.round(PROMPTER_SCRIPT.wpm * 1.5) + 200)
    expect(scriptPrice('anthropic-api', undefined, 1)).toBe(0)
    const one = scriptPrice('anthropic-api', 'claude-sonnet-4-5', 1)
    expect(one).toBeGreaterThan(0)
    expect(scriptPrice('anthropic-api', 'claude-sonnet-4-5', 5)).toBeGreaterThan(one)
  })
})
