import { describe, expect, it } from 'vitest'
import { cpuReason, hearSeconds, hearingPace } from './hearing'

describe('how long hearing takes', () => {
  const took = (...x: number[]) => x.map((f) => ({ seconds: 120, ms: hearSeconds(120) * f * 1000 }))

  it('is a range from how it has gone lately', () => {
    expect(hearingPace(took(3, 1, 2))).toEqual({ from: 1, to: 3 })
    // of ten or more, the quickest and the slowest are left out
    expect(hearingPace(took(0.3, 1, 1, 1.2, 1.4, 1.5, 2, 2, 3, 9))).toEqual({ from: 1, to: 3 })
    expect(hearingPace(took(1, 2))).toBeUndefined()
    // one that hung doesn't make every time told absurd
    expect(hearingPace(took(1, 1, 500))!.to).toBe(10)
  })

  it('says whether the processor was the reason, only when the system tells', () => {
    expect(cpuReason(undefined)).toBe('')
    expect(cpuReason({ cores: 1.7 })).toBe('')
    expect(cpuReason({ cores: 1.7, waited: 0.62, held: 0, machine: 0.97 })).toBe('kept waiting for the processor 62% of the time, the whole machine 97% busy')
    expect(cpuReason({ waited: 0.62, held: 0.5, machine: 0.4 })).toBe('kept waiting for the processor 62% of the time, by our own limit')
    expect(cpuReason({ waited: 0.03 })).toBe('the processor hardly kept it waiting, so the reason is another')
  })
})
