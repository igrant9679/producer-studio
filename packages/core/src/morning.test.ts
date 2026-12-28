import { describe, expect, it } from 'vitest'
import { easternClock, exportMadeLine, morningDue, morningReport, muchSlower, type ExportMade, type MorningFacts } from './morning'
import type { RehearsalNight, RehearsalStep } from './rehearsal'

const step = (id: RehearsalStep['id'], over: Partial<RehearsalStep> = {}): RehearsalStep => ({ id, status: 'passed', startedAt: 0, ms: 1000, usd: 0, checks: [], jobs: [], ...over })
const exported = (ms: number, made?: ExportMade) => step('export', { jobs: [{ kind: 'export.render', jobId: 'j', status: 'done', ms, what: 'The short with captions', ...(made ? { made } : {}) }] })
const at = Date.parse('2026-12-26T08:01:00Z')
const night = (over: Partial<RehearsalNight> = {}): RehearsalNight => ({ id: 'n', day: '2026-12-26', status: 'passed', steps: [step('upload'), exported(64_000)], score: null, usd: 2.4, startedAt: at, finishedAt: at + 36 * 60_000, ...over })
const facts = (over: Partial<MorningFacts> = {}): MorningFacts => ({
  day: '2026-12-26',
  night: night(),
  before: [222, 228, 60, 65, 70].map((s) => ({ steps: [exported(s * 1000)] })),
  monthUsd: 25.59,
  capUsd: 30,
  runsOut: '2026-12-28',
  exports: [],
  backup: { problem: null, run: { day: '2026-12-26', at, ms: 41_000, ok: true, where: 'same', bytes: 12_400_000, tables: 38, rows: 51_203, files: 497, by: 'schedule' } },
  joined: [],
  places: 5,
  taken: 0,
  waiting: 0,
  failed: [],
  refused: 0,
  problems: 0,
  ...over,
})

describe('when it is due', () => {
  it('from 7:00 Eastern once the night is over, by 8:30 whatever happened, summer and winter', () => {
    const winter = (t: string) => Date.parse(`2026-12-27T${t}:00-05:00`)
    expect(morningDue(winter('06:59'), true)).toBe(false)
    expect(morningDue(winter('07:00'), true)).toBe(true)
    expect(morningDue(winter('07:00'), false)).toBe(false)
    expect(morningDue(winter('08:29'), false)).toBe(false)
    expect(morningDue(winter('08:30'), false)).toBe(true)
    expect(morningDue(Date.parse('2027-07-01T08:30:00-04:00'), false)).toBe(true)
    expect(easternClock(winter('00:05'))).toEqual({ day: '2026-12-27', minutes: 5 })
    expect(easternClock(Date.parse('2026-12-28T02:00:00Z')).day).toBe('2026-12-27')
  })
})

describe('what it says', () => {
  it('all well: five short lines and a subject that says so', () => {
    const r = morningReport(facts())
    expect(r.subject).toBe('Producer this morning: all well, nothing to do')
    expect(r.needs).toEqual([])
    expect(r.lines).toEqual([
      'Rehearsal: All 2 steps passed in 36 min. $2.40 of AI.',
      'Its cost: $2.40 last night, $25.59 of $30.00 this month. At this rate it runs out on 28 December; after that the nights run without AI until the 1st.',
      'Backup: 26 December: 12.4 MB, 38 tables, 51,203 rows and 497 files, in 41 s.',
      'Nobody new. 0 of 5 trial places taken.',
      'No member’s job failed.',
    ])
  })

  it('a member waiting for an answer comes before everything else', () => {
    const r = morningReport(facts({ problems: 1, refused: 2 }))
    expect(r.subject).toBe('Producer needs you: 1 problem report to answer (and 1 more)')
    expect(r.lines[0]).toBe('A member reported a problem and is waiting for an answer. Operator → Problems has it.')
    expect(morningReport(facts({ problems: 3 })).lines[0]).toBe('3 reports of problems from members are waiting for an answer. Operator → Problems has them.')
  })

  it('an export much slower than usual says how it was made (the 282 s of 26 December)', () => {
    const r = morningReport(facts({ night: night({ steps: [exported(282_000, { how: 'parts', pieces: 12, kept: 0, frozen: 1 })] }) }))
    expect(r.lines).toContain('Slow exports: The short with captions (rehearsal) took 4 min 42 s, usually about 1 min 10 s (made in parts, 0 of 12 pieces reused; it froze once and carried on by itself).')
    // slow is worth reading, not worth getting up for
    expect(r.needs).toEqual([])
    expect(muchSlower(282_000, [60_000, 70_000])).toBeNull()
    expect(muchSlower(20_000, [5000, 5000, 5000])).toBeNull()
    expect(exportMadeLine({ how: 'whole', fellBack: true })).toBe('making it in parts failed, so it was made whole')
    expect(exportMadeLine({ how: 'whole', fellBack: true, why: '240 pictures drawn of 239' })).toBe('making it in parts failed, so it was made whole: 240 pictures drawn of 239')
    expect(exportMadeLine({ how: 'whole' })).toBe('made whole')
  })

  it('a member’s export is held against members’ usual pace for its length', () => {
    const old = [1, 1.1, 0.9, 1].map((p) => ({ space: 'Old', ms: p * 60_000, seconds: 60, fresh: false }))
    const r = morningReport(facts({ exports: [...old, { space: 'Ada Films', ms: 600_000, seconds: 120, fresh: true, made: { how: 'whole' } }, { space: 'Fine', ms: 130_000, seconds: 120, fresh: true }] }))
    expect(r.lines.find((l) => l.startsWith('Slow'))).toBe('Slow exports: An export in “Ada Films” took 10 min, usually about 2 min (made whole).')
  })

  it('a recording that took much longer to hear than usual is said (step 46)', () => {
    const old = [0.1, 0.11, 0.09].map((p) => ({ space: 'Old', ms: p * 600_000, seconds: 600, fresh: false }))
    const r = morningReport(facts({ heard: [...old, { space: 'Ada Films', ms: 360_000, seconds: 600, fresh: true }, { space: 'Fine', ms: 70_000, seconds: 600, fresh: true }] }))
    expect(r.lines).toContain('Slow to hear: 10 min of speech in “Ada Films” took 6 min, usually about 1 min.')
    expect(r.needs).toEqual([])
    // with why, where the system tells
    const why = morningReport(facts({ heard: [...old, { space: 'Ada Films', ms: 360_000, seconds: 600, fresh: true, cpu: { waited: 0.62, held: 0, machine: 0.97 } }] }))
    expect(why.lines.join()).toContain('took 6 min, usually about 1 min (kept waiting for the processor 62% of the time, the whole machine 97% busy).')
    // too few to know what is usual; and nothing to say when nothing was heard
    expect(morningReport(facts({ heard: [old[0]!, { space: 'Ada Films', ms: 360_000, seconds: 600, fresh: true }] })).lines.join()).not.toContain('Slow to hear')
  })

  it('failures come first in the subject, each with its reason, and nothing quoted leaves a member’s space', () => {
    const bad = step('check', { status: 'failed', checks: [{ what: 'Nothing broken in the short', ok: false, detail: 'black for 3 s' }] })
    const r = morningReport(
      facts({
        night: night({ status: 'failed', steps: [step('upload'), bad] }),
        backup: { problem: 'Last night’s backup failed: no room', run: null },
        failed: Array.from({ length: 7 }, () => ({ space: 'Ada Films', what: 'The export', error: 'The clip “Secret launch” is missing' })),
        refused: 1,
      }),
    )
    expect(r.subject).toBe('Producer needs you: 1 rehearsal step failed (and 3 more)')
    expect(r.lines).toContain('The finish check: Nothing broken in the short (black for 3 s)')
    expect(r.lines).toContain('Backup: Last night’s backup failed: no room')
    expect(r.lines.filter((l) => l.startsWith('Failed in'))).toHaveLength(5)
    expect(r.lines).toContain('And 2 more failed. They are in Operator → Jobs.')
    expect(r.lines.join(' ')).not.toMatch(/Secret launch/)
    expect(r.lines).toContain('The website: 1 sign-up or change refused. Operator → Memberships says why.')
  })

  it('says when the night hasn’t run, is still running, was skipped, stopped, or never runs here', () => {
    expect(morningReport(facts({ night: null })).subject).toBe('Producer needs you: last night’s rehearsal hasn’t run')
    expect(morningReport(facts({ night: night({ status: 'running', finishedAt: undefined }) })).needs).toEqual(['the rehearsal is still running'])
    expect(morningReport(facts({ night: night({ status: 'skipped', steps: [], reason: 'the server wasn’t running at its hour' }) })).lines[0]).toBe('Rehearsal: Not run: the server wasn’t running at its hour.')
    expect(morningReport(facts({ night: night({ status: 'stopped', reason: 'the server restarted' }) })).needs).toEqual(['last night’s rehearsal stopped early'])
    expect(morningReport(facts({ night: night({ status: 'failed', steps: [], reason: 'no space' }) })).lines[0]).toBe('Rehearsal: it failed: no space.')
    const off = morningReport(facts({ night: null, nightOff: 'It is switched off on this server (REHEARSAL=off).' }))
    expect(off.needs).toEqual([])
  })

  it('says when a package it runs has a serious published hole, and when the browser for websites is old', () => {
    const r = morningReport(facts({ holes: [{ name: 'sharp', severity: 'high', title: 'A picture can run code', more: 1 }], chromeBehind: 5 }))
    expect(r.subject).toBe('Producer needs you: 1 package with a published security hole (and 1 more)')
    expect(r.lines).toContain('Security: sharp has a hole rated high (and 1 more): A picture can run code. Ask Claude to check whether it reaches Producer and to update it.')
    expect(r.lines).toContain('Security: the Chrome that opens members’ websites is 5 versions behind. Ask Claude to update it.')
    expect(morningReport(facts({ holes: [], chromeBehind: 3 }))).toEqual(morningReport(facts()))
  })

  it('says who joined and who waits', () => {
    const r = morningReport(facts({ taken: 5, waiting: 1, joined: [{ space: 'Bo Studio', trial: true, waiting: true }, { space: 'Harbor', trial: false, waiting: false }] }))
    expect(r.lines).toContain('New: 1 free trial (“Bo Studio”, waiting for a place) and 1 member (“Harbor”). 5 of 5 trial places taken, 1 waiting.')
    expect(r.needs).toEqual([])
  })
})
