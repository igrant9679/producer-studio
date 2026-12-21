import { describe, expect, it } from 'vitest'
import { backupDue, backupKey, backupLine, backupProblem, dayOfKey, drillDue, filesKey, type BackupRun, type RestoreDrill } from './backups'

const DAY = 86_400_000
const at = Date.parse('2026-12-22T07:30:00Z')
const run = (o: Partial<BackupRun> = {}): BackupRun => ({ day: '2026-12-22', at, ms: 41_000, ok: true, where: 'second', key: 'producer-backups/db/2026-12-22.jsonl.gz', bytes: 12_400_000, tables: 38, rows: 51_203, files: 497, by: 'schedule', ...o })
const drill = (o: Partial<RestoreDrill> = {}): RestoreDrill => ({ at, ms: 60_000, ok: true, day: '2026-12-22', checks: [], by: 'schedule', ...o })

describe('backups (roadmap step 37)', () => {
  it('keeps a day’s copy and its list of files under the place’s prefix, and reads the day back', () => {
    expect(backupKey('backups/', '2026-12-22')).toBe('backups/db/2026-12-22.jsonl.gz')
    expect(filesKey('producer-backups/', '2026-12-22')).toBe('producer-backups/files/2026-12-22.jsonl.gz')
    expect(dayOfKey('producer-backups/db/2026-12-22.jsonl.gz')).toBe('2026-12-22')
    expect(dayOfKey('producer-backups/db/notes.txt')).toBeNull()
  })

  it('makes the night’s copy once its hour has come and there is no good one today', () => {
    expect(backupDue([], '2026-12-22', 7, Date.parse('2026-12-22T06:59:00Z'))).toBe(false)
    expect(backupDue([], '2026-12-22', 7, at)).toBe(true)
    expect(backupDue([run()], '2026-12-22', 7, at)).toBe(false)
    expect(backupDue([run({ ok: false })], '2026-12-22', 7, at)).toBe(true)
    expect(backupDue([run({ day: '2026-12-21' })], '2026-12-22', 7, at)).toBe(true)
  })

  it('checks a restore once there is a copy, then weekly', () => {
    expect(drillDue([], [], at)).toBe(false)
    expect(drillDue([run()], [], at)).toBe(true)
    expect(drillDue([run()], [drill({ at: at - 3 * DAY })], at)).toBe(false)
    expect(drillDue([run()], [drill({ at: at - 7 * DAY })], at)).toBe(true)
    // a failed one doesn't count as checked
    expect(drillDue([run()], [drill({ at: at - DAY, ok: false }), drill({ at: at - 8 * DAY })], at)).toBe(true)
  })

  it('says what needs a look at the top of the Operator page', () => {
    const v = (runs: BackupRun[], drills: RestoreDrill[] = []) => ({ enabled: true, runs, drills })
    expect(backupProblem(v([run()], [drill()]), at)).toBeNull()
    expect(backupProblem(v([]), at)).toBeNull()
    expect(backupProblem({ ...v([run({ ok: false, error: 'Access Denied' })]), enabled: false }, at)).toBeNull()
    expect(backupProblem(v([run({ ok: false, error: 'Access Denied' }), run()]), at)).toBe('Last night’s backup failed: Access Denied')
    expect(backupProblem(v([run({ at: at - 3 * DAY })]), at)).toBe('No backup for 3 days.')
    expect(backupProblem(v([run()], [drill({ ok: false, checks: [{ what: 'Every project opens', ok: false }] })]), at)).toBe('The last restore check failed: Every project opens')
    expect(backupProblem(v([run()], [drill({ at: at - 15 * DAY })]), at)).toBe('No backup has been restored and checked for two weeks.')
  })

  it('puts a copy in a line', () => {
    expect(backupLine(run())).toBe('22 December: 12.4 MB, 38 tables, 51,203 rows and 497 files, in 41 s.')
    expect(backupLine(run({ ok: false, error: 'Access Denied' }))).toBe('22 December: failed: Access Denied.')
  })
})
