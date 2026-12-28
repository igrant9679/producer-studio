import { describe, expect, it } from 'vitest'
import { cpuReason } from './hearing'

describe('how long hearing takes', () => {
  it('says whether the processor was the reason, only when the system tells', () => {
    expect(cpuReason(undefined)).toBe('')
    expect(cpuReason({ cores: 1.7 })).toBe('')
    expect(cpuReason({ cores: 1.7, waited: 0.62, held: 0, machine: 0.97 })).toBe('kept waiting for the processor 62% of the time, the whole machine 97% busy')
    expect(cpuReason({ waited: 0.62, held: 0.5, machine: 0.4 })).toBe('kept waiting for the processor 62% of the time, by our own limit')
    expect(cpuReason({ waited: 0.03 })).toBe('the processor hardly kept it waiting, so the reason is another')
  })
})
