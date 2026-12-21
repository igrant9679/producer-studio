// Backups you have seen work (roadmap step 37). Every night the server copies its database (every table, row by row, as
// Postgres itself writes each row in JSON) and the list of files in storage to a second place, kept 30 days; once a week
// it restores the newest copy into a throwaway database made by Producer's own migrations, checks that the rows, the
// projects and the files it names are all there, and deletes it. This file is the pure part: what a run and a check
// look like, when each is due, and what the Operator page says. The server's services/backups.ts does the work.

/** One night's copy. */
export interface BackupRun {
  /** The UTC day it is the copy of ("2026-12-22"). */
  day: string
  at: number
  ms: number
  ok: boolean
  /** In a second place (BACKUP_S3_*), or the server's own storage until one is set up. */
  where: 'second' | 'same'
  /** Where the database's copy is, in that place. */
  key?: string
  bytes?: number
  tables?: number
  rows?: number
  /** Files in storage, listed beside it. */
  files?: number
  /** 'schedule', or the operator who pressed Back up now. */
  by: string
  error?: string
}

export interface BackupCheck {
  what: string
  ok: boolean
  detail?: string
}

/** One restore check: a copy restored into a throwaway database and looked at. */
export interface RestoreDrill {
  at: number
  ms: number
  ok: boolean
  /** The day of the copy it restored. */
  day?: string
  checks: BackupCheck[]
  by: string
  error?: string
}

/** GET /api/operator/backups */
export interface BackupsView {
  /** Whether the server makes copies (the website's server, on Postgres). */
  enabled: boolean
  off?: string
  where: 'second' | 'same'
  hourUtc: number
  keepDays: number
  running?: 'backup' | 'drill'
  /** Newest first. */
  runs: BackupRun[]
  drills: RestoreDrill[]
}

/** Copies are kept this many days; a restore check runs once this many days have passed since the last good one. */
export const BACKUP_KEEP_DAYS = 30
export const DRILL_EVERY_DAYS = 7
/** How many of each the page keeps to show. */
export const BACKUP_HISTORY = 14

const DAY = 86_400_000

/** Where the database's copy of `day` goes, and its list of files, under the place's prefix. */
export const backupKey = (prefix: string, day: string) => `${prefix}db/${day}.jsonl.gz`
export const filesKey = (prefix: string, day: string) => `${prefix}files/${day}.jsonl.gz`
/** The day a copy is of, from its key (null: not a copy's key). */
export function dayOfKey(key: string): string | null {
  const m = /\/(\d{4}-\d{2}-\d{2})\.jsonl\.gz$/.exec(key)
  return m ? m[1]! : null
}

/** Tonight's copy is due: its hour has come and there is no good copy of today yet. */
export function backupDue(runs: readonly BackupRun[], day: string, hourUtc: number, now: number): boolean {
  if (new Date(now).getUTCHours() < hourUtc) return false
  return !runs.some((r) => r.ok && r.day === day)
}

/** A restore check is due: a good copy exists and the last good check is DRILL_EVERY_DAYS old (or there is none). */
export function drillDue(runs: readonly BackupRun[], drills: readonly RestoreDrill[], now: number): boolean {
  if (!runs.some((r) => r.ok)) return false
  const last = drills.find((d) => d.ok)
  return !last || now - last.at >= DRILL_EVERY_DAYS * DAY - 3600_000
}

/**
 * What is wrong, for the top of the Operator page (null: nothing). The last copy failed, or there has been no good
 * one for two days; the last restore check failed, or none for two weeks.
 */
export function backupProblem(v: Pick<BackupsView, 'enabled' | 'runs' | 'drills'>, now: number): string | null {
  if (!v.enabled) return null
  const last = v.runs[0]
  if (last && !last.ok) return `Last night’s backup failed: ${last.error ?? 'see Operator → Storage'}`
  const good = v.runs.find((r) => r.ok)
  if (!good && v.runs.length) return 'No backup has worked yet.'
  if (good && now - good.at > 2 * DAY) return `No backup for ${Math.floor((now - good.at) / DAY)} days.`
  const drill = v.drills[0]
  if (drill && !drill.ok) return `The last restore check failed: ${drill.error ?? drill.checks.find((c) => !c.ok)?.what ?? 'see Operator → Storage'}`
  const goodDrill = v.drills.find((d) => d.ok)
  if (good && goodDrill && now - goodDrill.at > 2 * DRILL_EVERY_DAYS * DAY) return 'No backup has been restored and checked for two weeks.'
  return null
}

const mb = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.max(0.1, b / 1e6).toFixed(1)} MB`)

/** One copy in a line: "22 December: 12.4 MB, 38 tables, 51,203 rows and 497 files, in 41 s." */
export function backupLine(r: BackupRun): string {
  const day = new Date(`${r.day}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' })
  if (!r.ok) return `${day}: failed${r.error ? `: ${r.error}` : ''}.`
  const parts = [r.bytes !== undefined ? mb(r.bytes) : undefined, r.tables !== undefined ? `${r.tables} tables` : undefined, r.rows !== undefined ? `${r.rows.toLocaleString('en-US')} rows` : undefined, r.files !== undefined ? `${r.files.toLocaleString('en-US')} files` : undefined].filter(Boolean) as string[]
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : (parts[0] ?? 'made')
  return `${day}: ${list}, in ${Math.max(1, Math.round(r.ms / 1000))} s.`
}
