// The time left a job's message ends with (roadmap step 46): what the server writes (ai/hearParts.ts timeLeft) is
// found, and nothing else is.
import { describe, expect, it } from 'vitest'
import { timeLeftIn } from './api'

describe('the time left in a job’s message', () => {
  it('is found at the end', () => {
    expect(timeLeftIn('Transcribing, about 6 minutes left')).toBe('about 6 minutes left')
    expect(timeLeftIn('Transcribing, about 1 hour 30 minutes left')).toBe('about 1 hour 30 minutes left')
    expect(timeLeftIn('Transcribing, less than a minute left')).toBe('less than a minute left')
  })
  it('is not made up', () => {
    for (const m of [undefined, '', 'Transcribing', 'Transcribing talk about what is left', 'Waiting in queue']) expect(timeLeftIn(m)).toBeUndefined()
  })
})
