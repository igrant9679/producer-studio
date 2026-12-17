import { describe, expect, it } from 'vitest'
import {
  countDays,
  countFunnel,
  countJobs,
  countUploads,
  dayInstant,
  exportTimes,
  groupFailures,
  LIVE_GROUPS,
  middleOf,
  plainReason,
  summariseLiveSite,
  waitTimes,
  weekOf,
} from './liveSite'
import { WEEK_MS } from './whatsNew'

const NOW = Date.parse('2026-12-16T20:00:00Z')
const DAY = 24 * 3600 * 1000
const ago = (days: number) => NOW - days * DAY

describe('weeks', () => {
  it('counts back from now in whole weeks, four of them', () => {
    expect(weekOf(NOW, NOW)).toBe(0)
    expect(weekOf(ago(6.9), NOW)).toBe(0)
    expect(weekOf(ago(7), NOW)).toBe(1)
    expect(weekOf(ago(27.9), NOW)).toBe(3)
    expect(weekOf(ago(28), NOW)).toBe(-1)
    expect(weekOf(NOW + 1000, NOW)).toBe(-1)
    expect(weekOf(Number.NaN, NOW)).toBe(-1)
  })
  it('puts a usage day in one week by its middle', () => {
    expect(weekOf(dayInstant('2026-12-16'), NOW)).toBe(0)
    expect(weekOf(dayInstant('2026-12-09'), NOW)).toBe(1)
    expect(Number.isNaN(dayInstant('not a day'))).toBe(true)
  })
  it('takes the lower middle', () => {
    expect(middleOf([])).toBeNull()
    expect(middleOf([5])).toBe(5)
    expect(middleOf([9, 1, 5])).toBe(5)
    expect(middleOf([4, 1, 3, 2])).toBe(2)
  })
})

describe('jobs', () => {
  const rows = [
    { kind: 'export.render', status: 'done', workspaceId: 'a', createdAt: ago(1) },
    { kind: 'export.render', status: 'done', workspaceId: 'a', createdAt: ago(2) },
    { kind: 'export.render', status: 'error', workspaceId: 'b', createdAt: ago(3) },
    { kind: 'export.render', status: 'cancelled', workspaceId: 'b', createdAt: ago(8) },
    { kind: 'export.render', status: 'running', workspaceId: 'c', createdAt: ago(0.1) },
    { kind: 'ai.transcribe', status: 'done', workspaceId: 'a', createdAt: ago(1) },
    { kind: 'ai.transcribe', status: 'done', workspaceId: 'a', createdAt: ago(1) },
    { kind: 'asset.process', status: 'done', workspaceId: 'a', createdAt: ago(1) },
    { kind: 'export.render', status: 'done', workspaceId: 'z', createdAt: ago(40) },
  ]
  it('counts each kind per week by how it ended, and the spaces', () => {
    const groups = countJobs(rows, NOW)
    const exp = groups.find((g) => g.id === 'export')!.rows.find((r) => r.kind === 'export.render')!
    expect(exp.weeks[0]).toEqual({ started: 4, finished: 2, failed: 1, stopped: 0, going: 1, spaces: 3 })
    expect(exp.weeks[1]).toEqual({ started: 1, finished: 0, failed: 0, stopped: 1, going: 0, spaces: 1 })
    expect(exp.weeks[2]!.started + exp.weeks[3]!.started).toBe(0)
  })
  it('lists every kind of a group even at nought, and puts the rest under Everything else, busiest first', () => {
    const groups = countJobs(rows, NOW)
    expect(groups.map((g) => g.id)).toEqual(['edit', 'idea', 'export', 'post', 'other'])
    for (const def of LIVE_GROUPS) expect(groups.find((g) => g.id === def.id)!.rows.map((r) => r.kind)).toEqual(def.kinds)
    expect(groups.find((g) => g.id === 'idea')!.rows[0]!.weeks.every((w) => w.started === 0)).toBe(true)
    expect(groups.find((g) => g.id === 'other')!.rows.map((r) => r.kind)).toEqual(['ai.transcribe', 'asset.process'])
  })
  it('leaves out a kind that ran only before the four weeks', () => {
    const groups = countJobs([{ kind: 'media.denoise', status: 'done', workspaceId: 'a', createdAt: ago(29) }], NOW)
    expect(groups.find((g) => g.id === 'other')!.rows).toEqual([])
  })
})

describe('failures', () => {
  it('takes out what a reason quotes, so a fault reads the same in every space', () => {
    expect(plainReason('Couldn’t export “Launch talk”: the file is missing')).toBe('Couldn’t export “…”: the file is missing')
    expect(plainReason("The clip 'a.mp4' and \"b.mp4\" are gone")).toBe('The clip \'a.mp4\' and "…" are gone')
    expect(plainReason('Can’t read ‘My file’ now')).toBe('Can’t read ‘…’ now')
    expect(plainReason(null)).toBe('No reason was given')
    expect(plainReason('  ')).toBe('No reason was given')
    expect(plainReason('x'.repeat(500)).length).toBe(240)
  })
  it('groups the same reason, the most frequent first, at most five, within the four weeks', () => {
    const rows = [
      ...Array.from({ length: 3 }, (_, i) => ({ kind: 'export.render', error: `Couldn’t export “Video ${i}”`, at: ago(i + 1) })),
      { kind: 'export.render', error: 'The server ran out of space', at: ago(2) },
      { kind: 'export.render', error: 'Old one', at: ago(40) },
      ...Array.from({ length: 6 }, (_, i) => ({ kind: 'ai.dub', error: `Reason ${i}`, at: ago(1) })),
    ]
    const f = groupFailures(rows, NOW)
    expect(f.get('export.render')).toEqual([
      { reason: 'Couldn’t export “…”', count: 3, last: ago(1) },
      { reason: 'The server ran out of space', count: 1, last: ago(2) },
    ])
    expect(f.get('ai.dub')).toHaveLength(5)
  })
})

describe('uploads, clips and agent calls', () => {
  it('counts files, spaces and length per week, and says how many had no length', () => {
    const u = countUploads(
      [
        { workspaceId: 'a', createdAt: ago(1), seconds: 90 },
        { workspaceId: 'a', createdAt: ago(2), seconds: 30 },
        { workspaceId: 'b', createdAt: ago(3), seconds: null },
        { workspaceId: 'b', createdAt: ago(10), seconds: 600 },
        { workspaceId: 'c', createdAt: ago(30), seconds: 600 },
      ],
      NOW,
    )
    expect(u[0]).toEqual({ files: 3, spaces: 2, seconds: 120, unmeasured: 1 })
    expect(u[1]).toEqual({ files: 1, spaces: 1, seconds: 600, unmeasured: 0 })
    expect(u[3]).toEqual({ files: 0, spaces: 0, seconds: 0, unmeasured: 0 })
  })
  it('adds daily totals into weeks with their spaces', () => {
    const d = countDays(
      [
        { day: '2026-12-16', workspaceId: 'a', amount: 2 },
        { day: '2026-12-15', workspaceId: 'b', amount: 3 },
        { day: '2026-12-08', workspaceId: 'a', amount: 1 },
        { day: '2026-12-15', workspaceId: 'c', amount: 0 },
        { day: '2026-10-01', workspaceId: 'a', amount: 9 },
      ],
      NOW,
    )
    expect(d[0]).toEqual({ total: 5, spaces: 2 })
    expect(d[1]).toEqual({ total: 1, spaces: 1 })
  })
  it('counts today before its middle has come', () => {
    const early = Date.parse('2026-12-17T04:53:00Z')
    expect(countDays([{ day: '2026-12-17', workspaceId: 'a', amount: 2 }], early)[0]).toEqual({ total: 2, spaces: 1 })
  })
})

describe('times', () => {
  it('gives the middle and the slowest export, and the middle times the video’s length, by length', () => {
    const t = exportTimes([
      { runMs: 30_000, seconds: 20 },
      { runMs: 60_000, seconds: 30 },
      { runMs: 90_000, seconds: 45 },
      { runMs: 300_000, seconds: 120 },
      { runMs: 1_000, seconds: 0 },
    ])
    const short = t.find((x) => x.id === 'short')!
    expect(short.count).toBe(4)
    expect(short.medianMs).toBe(30_000)
    expect(short.slowestMs).toBe(90_000)
    expect(short.medianRatio).toBe(2)
    expect(t.find((x) => x.id === 'medium')).toMatchObject({ count: 1, medianMs: 300_000, medianRatio: 2.5 })
    expect(t.find((x) => x.id === 'longer')).toMatchObject({ count: 0, medianMs: null, slowestMs: null, medianRatio: null })
  })
  it('gives waits per week by when the job started, and how many waited over a minute', () => {
    const w = waitTimes(
      [
        { startedAt: ago(1), waitMs: 1_000 },
        { startedAt: ago(1), waitMs: 120_000 },
        { startedAt: ago(2), waitMs: 5_000 },
        { startedAt: ago(9), waitMs: 61_000 },
        { startedAt: ago(40), waitMs: 999_000 },
      ],
      NOW,
    )
    expect(w[0]).toEqual({ jobs: 3, medianMs: 5_000, slowestMs: 120_000, overMinute: 1 })
    expect(w[1]).toEqual({ jobs: 1, medianMs: 61_000, slowestMs: 61_000, overMinute: 1 })
    expect(w[2]).toEqual({ jobs: 0, medianMs: null, slowestMs: null, overMinute: 0 })
  })
})

describe('where new spaces stop', () => {
  it('counts each step on its own, for spaces made in the four weeks', () => {
    const f = countFunnel(
      [
        { createdAt: ago(1), steps: { uploaded: true, project: true, exported: true, shared: true } },
        { createdAt: ago(5), steps: { uploaded: true } },
        { createdAt: ago(9), steps: { project: true, exported: true } },
        { createdAt: ago(20), steps: {} },
        { createdAt: ago(60), steps: { uploaded: true, project: true, exported: true, shared: true } },
      ],
      NOW,
    )
    expect(f.spaces).toBe(4)
    expect(f.steps.map((s) => [s.id, s.count])).toEqual([
      ['uploaded', 2],
      ['project', 2],
      ['exported', 2],
      ['shared', 1],
    ])
  })
})

describe('the whole tab', () => {
  it('puts the failures on their rows and dates the weeks', () => {
    const s = summariseLiveSite({
      now: NOW,
      jobs: [
        { kind: 'export.render', status: 'error', workspaceId: 'a', createdAt: ago(1) },
        { kind: 'ai.transcribe', status: 'done', workspaceId: 'b', createdAt: ago(8) },
      ],
      failures: [{ kind: 'export.render', error: 'Out of space', at: ago(1) }],
      uploads: [],
      clips: [],
      agentCalls: [{ day: '2026-12-16', workspaceId: 'a', amount: 4 }],
      agentsConnected: 2,
      exports: [],
      waits: [],
      spaces: [],
      keptDays: 30,
    })
    expect(s.weeks[0]).toEqual({ from: NOW - WEEK_MS, to: NOW })
    expect(s.weeks).toHaveLength(4)
    expect(s.activeSpaces).toEqual([1, 1, 0, 0])
    expect(s.groups.find((g) => g.id === 'export')!.rows[0]!.failures).toEqual([{ reason: 'Out of space', count: 1, last: ago(1) }])
    expect(s.agents).toMatchObject({ connected: 2, weeks: [{ calls: 4, spaces: 1 }, { calls: 0, spaces: 0 }, { calls: 0, spaces: 0 }, { calls: 0, spaces: 0 }] })
    expect(s.keptDays).toBe(30)
  })
})
