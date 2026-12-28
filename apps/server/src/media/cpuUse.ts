// What the processor did while something ran, read from Linux before and after: the cores we used, how long our work was
// ready and had to wait, whether our own limit held it back, and how busy the whole machine was. The figures are the
// whole server's, not one program's. What the system doesn't tell is left out; on Windows and macOS nothing is known.
import fs from 'node:fs'
import type { CpuUse } from '@producer/core'

type Read = (file: string) => string

export interface CpuNow {
  /** Microseconds of a clock that only goes forward. */
  at: number
  usedUs?: number
  waitedUs?: number
  periods?: number
  heldPeriods?: number
  /** The machine's own count, all its cores together. */
  machine?: { all: number; idle: number; stolen: number }
}

export function cpuNow(read: Read = (f) => fs.readFileSync(f, 'utf8'), at = performance.now() * 1000): CpuNow {
  const text = (file: string): string => {
    try {
      return read(file)
    } catch {
      return ''
    }
  }
  const stat = text('/sys/fs/cgroup/cpu.stat')
  const n = (from: string, re: RegExp): number | undefined => {
    const m = from.match(re)
    return m ? Number(m[1]) : undefined
  }
  // cpu  user nice system idle iowait irq softirq steal guest guest_nice (guest time is in user already)
  const t = text('/proc/stat').match(/^cpu\s+([\d ]+)/)?.[1]?.trim().split(/\s+/).slice(0, 8).map(Number)
  return {
    at,
    usedUs: n(stat, /^usage_usec (\d+)/m),
    periods: n(stat, /^nr_periods (\d+)/m),
    heldPeriods: n(stat, /^nr_throttled (\d+)/m),
    waitedUs: n(text('/sys/fs/cgroup/cpu.pressure'), /^some .*total=(\d+)/m),
    ...(t && t.length === 8 ? { machine: { all: t.reduce((a, b) => a + b, 0), idle: t[3]! + t[4]!, stolen: t[7]! } } : {}),
  }
}

/** Between two readings; undefined when nothing could be read. */
export function cpuBetween(a: CpuNow, b: CpuNow): CpuUse | undefined {
  const took = b.at - a.at
  if (!(took > 0)) return undefined
  const share = (x: number) => Math.round(Math.min(1, Math.max(0, x)) * 100) / 100
  const since = (x?: number, y?: number): number | undefined => (x === undefined || y === undefined ? undefined : y - x)
  const used = since(a.usedUs, b.usedUs)
  const waited = since(a.waitedUs, b.waitedUs)
  const periods = since(a.periods, b.periods)
  const held = since(a.heldPeriods, b.heldPeriods)
  const all = since(a.machine?.all, b.machine?.all)
  const out: CpuUse = {
    ...(used !== undefined ? { cores: Math.round((used / took) * 10) / 10 } : {}),
    ...(waited !== undefined ? { waited: share(waited / took) } : {}),
    ...(periods && held !== undefined ? { held: share(held / periods) } : {}),
    ...(all ? { machine: share(1 - (b.machine!.idle - a.machine!.idle) / all), stolen: share((b.machine!.stolen - a.machine!.stolen) / all) } : {}),
  }
  return Object.keys(out).length ? out : undefined
}
