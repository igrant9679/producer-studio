// What the processor did while a recording was heard: read from Linux's own files before and after.
import { describe, expect, it } from 'vitest'
import { cpuBetween, cpuNow } from '../media/cpuUse'

const files = (used: number, periods: number, held: number, waited: number, machine: string) => (f: string) => {
  if (f === '/sys/fs/cgroup/cpu.stat') return `usage_usec ${used}\nuser_usec 1\nsystem_usec 1\nnr_periods ${periods}\nnr_throttled ${held}\nthrottled_usec 5\n`
  if (f === '/sys/fs/cgroup/cpu.pressure') return `some avg10=1.00 avg60=2.00 avg300=3.00 total=${waited}\nfull avg10=0.00 avg60=0.00 avg300=0.00 total=9\n`
  if (f === '/proc/stat') return `cpu  ${machine}\ncpu0 1 1 1 1 1 1 1 1 0 0\n`
  throw new Error(`unexpected ${f}`)
}

describe('what the processor did', () => {
  it('says the cores used, the waiting, our own limit and the whole machine', () => {
    const a = cpuNow(files(1_000_000, 100, 0, 500_000, '1000 0 0 1000 0 0 0 0 0 0'), 0)
    const b = cpuNow(files(18_000_000, 200, 5, 6_700_000, '1900 0 0 1050 0 0 0 50 0 0'), 10_000_000)
    expect(cpuBetween(a, b)).toEqual({ cores: 1.7, waited: 0.62, held: 0.05, machine: 0.95, stolen: 0.05 })
  })

  it('leaves out what the system doesn’t tell, and says nothing where it tells nothing', () => {
    const none = () => {
      throw new Error('no such file')
    }
    expect(cpuBetween(cpuNow(none, 0), cpuNow(none, 5))).toBeUndefined()
    // no limit set, and no pressure kept by this kernel
    const only = (used: number) => (f: string) => (f.endsWith('cpu.stat') ? `usage_usec ${used}\n` : none())
    expect(cpuBetween(cpuNow(only(0), 0), cpuNow(only(4_000_000), 2_000_000))).toEqual({ cores: 2 })
  })
})
