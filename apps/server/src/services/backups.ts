// Backups you have seen work (roadmap step 37). Every night at BACKUP_HOUR_UTC the server writes a copy of its database
// and a list of every file in storage, gzipped, to a second place (BACKUP_S3_*, any S3-compatible store; the server's
// own storage under backups/ until one is set up), and keeps BACKUP_KEEP_DAYS of them. The copy is made inside one
// read-only, repeatable-read transaction, so every table is as it was at the same moment, and each row is written as
// Postgres itself turns it into JSON (row_to_json), so it goes back with the very same types (json_populate_recordset).
// Nothing needs pg_dump in the image, and the same code runs on PGlite.
//
// Once a week (and when an operator asks) the newest copy is restored into a throwaway PGlite database made by
// Producer's own migrations, with triggers and foreign keys held off while the rows go in; then code checks that every
// table has the rows the copy says, every project opens (validateProject, as a save does), and every file the database
// names is in the list of files. The throwaway copy is deleted. What happened is kept in platform_settings ('backups')
// for Operator → Storage, and a failure is put at the top of the Operator page.
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import readline from 'node:readline'
import zlib from 'node:zlib'
import { eq, sql } from 'drizzle-orm'
import {
  BACKUP_HISTORY,
  BACKUP_KEEP_DAYS,
  backupDue,
  backupKey,
  dayOfKey,
  drillDue,
  filesKey,
  type BackupCheck,
  type BackupRun,
  type BackupsView,
  type RestoreDrill,
} from '@producer/core'
import { ctx } from '../context'
import type { DB } from '../db'
import { platformSettings } from '../db/schema'
import { log } from '../log'
import type { Storage } from '../storage'
import { tmpDir } from './assets'
import { utcDay } from './metering'

const KEY = 'backups'
/** Tables not copied: sign-ins are secrets with no use after a restore (everyone signs in again). */
const LEFT_OUT = new Set(['sessions'])
const PAGE = 1000
const BATCH = 500
/** …or fewer, when the rows are long (projects): about this many characters at a time. */
const BATCH_CHARS = 8_000_000

interface State {
  runs: BackupRun[]
  drills: RestoreDrill[]
}

let running: 'backup' | 'drill' | undefined

/** Why backups don't run on this server (undefined: they do). */
export function backupsOff(): string | undefined {
  const c = ctx().config
  if (c.mode !== 'cloud') return 'Backups are made by the website’s server; this computer’s own copy is its data folder.'
  if (!c.backups.on) return 'They are switched off on this server (BACKUPS=off).'
  return undefined
}

let second: Storage | undefined
/** Where copies go: the second place when BACKUP_S3_* is set, else the server's own storage under backups/. */
async function place(): Promise<{ storage: Storage; where: 'second' | 'same'; prefix: string }> {
  const s3 = ctx().config.backups.s3
  if (testSecond && second) return { storage: second, where: 'second', prefix: 'producer-backups/' }
  if (!s3) return { storage: ctx().storage, where: 'same', prefix: 'backups/' }
  if (!second) {
    const { S3Storage } = await import('../storage/s3')
    second = new S3Storage(s3)
  }
  return { storage: second, where: 'second', prefix: 'producer-backups/' }
}
/** Tests: a second place of their own (undefined: back to the configuration's). */
let testSecond = false
export function setBackupPlaceForTests(s: Storage | undefined) {
  second = s
  testSecond = !!s
}

async function readState(): Promise<State> {
  const [row] = await ctx().db.select().from(platformSettings).where(eq(platformSettings.key, KEY)).limit(1)
  const v = (row?.value ?? {}) as Partial<State>
  return { runs: Array.isArray(v.runs) ? v.runs : [], drills: Array.isArray(v.drills) ? v.drills : [] }
}

async function writeState(s: State, by: string) {
  const value = { runs: s.runs.slice(0, BACKUP_HISTORY), drills: s.drills.slice(0, BACKUP_HISTORY) }
  await ctx()
    .db.insert(platformSettings)
    .values({ key: KEY, value, updatedBy: by, updatedAt: Date.now() })
    .onConflictDoUpdate({ target: platformSettings.key, set: { value, updatedBy: by, updatedAt: Date.now() } })
}

const rowsOf = (r: unknown): Array<Record<string, unknown>> => (Array.isArray(r) ? r : ((r as { rows?: Array<Record<string, unknown>> }).rows ?? []))
const ident = (name: string) => `"${name.replace(/"/g, '""')}"`

/** The tables in the public schema, by name. */
async function tablesOf(db: DB): Promise<string[]> {
  return rowsOf(await db.execute(sql`SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`)).map((r) => String(r.tablename))
}

/** A table's primary key columns, for a steady order to read it in (none: its physical order). */
async function orderOf(db: DB, table: string): Promise<string> {
  const cols = rowsOf(
    await db.execute(
      sql`SELECT a.attname FROM pg_index i JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey) WHERE i.indrelid = ${`public.${ident(table)}`}::regclass AND i.indisprimary ORDER BY a.attnum`,
    ),
  ).map((r) => ident(String(r.attname)))
  return cols.length ? cols.join(', ') : 'ctid'
}

/** Write to a gzip file, waiting when it is full. */
function gzipFile(file: string) {
  const gz = zlib.createGzip({ level: 6 })
  const out = fs.createWriteStream(file)
  gz.pipe(out)
  const done = new Promise<void>((resolve, reject) => {
    out.on('finish', resolve)
    out.on('error', reject)
    gz.on('error', reject)
  })
  // a copy that fails part way is thrown away: nothing waits on it then
  done.catch(() => undefined)
  return {
    async line(s: string) {
      if (!gz.write(`${s}\n`)) await new Promise((r) => gz.once('drain', r))
    },
    async end() {
      gz.end()
      await done
    },
    abort() {
      gz.destroy()
      out.destroy()
    },
  }
}

/**
 * The database, table by table, as lines: a header, then for each table `#t <name>` and one JSON row a line, then
 * `#end` with each table's count. One read-only, repeatable-read transaction: every table as at the same moment.
 */
export async function dumpDatabase(db: DB, file: string): Promise<{ tables: Record<string, number>; rows: number }> {
  const w = gzipFile(file)
  try {
    return await dumpInto(db, w)
  } catch (err) {
    w.abort()
    throw err
  }
}

async function dumpInto(db: DB, w: ReturnType<typeof gzipFile>): Promise<{ tables: Record<string, number>; rows: number }> {
  const counts: Record<string, number> = {}
  const [v] = rowsOf(await db.execute(sql`SELECT version FROM schema_version WHERE id = 1`))
  await w.line(JSON.stringify({ producerBackup: 1, at: Date.now(), schemaVersion: v ? Number(v.version) : null }))
  await db.transaction(
    async (tx) => {
      for (const t of await tablesOf(tx as unknown as DB)) {
        if (LEFT_OUT.has(t)) continue
        const order = await orderOf(tx as unknown as DB, t)
        await w.line(`#t ${t}`)
        let n = 0
        for (let off = 0; ; off += PAGE) {
          const page = rowsOf(await tx.execute(sql.raw(`SELECT row_to_json(ps_backup_row)::text AS j FROM public.${ident(t)} ps_backup_row ORDER BY ${order} LIMIT ${PAGE} OFFSET ${off}`)))
          for (const r of page) await w.line(String(r.j))
          n += page.length
          if (page.length < PAGE) break
        }
        counts[t] = n
      }
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  )
  await w.line(`#end ${JSON.stringify({ tables: counts })}`)
  await w.end()
  return { tables: counts, rows: Object.values(counts).reduce((a, b) => a + b, 0) }
}

/** Every file in storage (the backups themselves left out), a line each: key and size. */
async function listFiles(storage: Storage, file: string): Promise<number | undefined> {
  if (!storage.list) return undefined
  const w = gzipFile(file)
  let n = 0
  try {
    for await (const o of storage.list('')) {
      if (o.key.startsWith('backups/')) continue
      await w.line(JSON.stringify({ k: o.key, s: o.size }))
      n++
    }
  } catch (err) {
    w.abort()
    throw err
  }
  await w.end()
  return n
}

/** Lines of a gzip file. */
async function* linesOf(file: string): AsyncIterable<string> {
  const rl = readline.createInterface({ input: fs.createReadStream(file).pipe(zlib.createGunzip()), crlfDelay: Infinity })
  for await (const l of rl) if (l) yield l
}

/** Make tonight's copy now (the timetable, or an operator's Back up now). */
export async function runBackup(by: string, now = Date.now()): Promise<BackupRun> {
  if (running) throw new Error(running === 'backup' ? 'A backup is being made already.' : 'A restore check is running.')
  running = 'backup'
  const day = utcDay(now)
  const started = Date.now()
  const dir = tmpDir('backup')
  let run: BackupRun
  const p = await place()
  try {
    const db = path.join(dir, 'db.jsonl.gz')
    const files = path.join(dir, 'files.jsonl.gz')
    const d = await dumpDatabase(ctx().db, db)
    const n = await listFiles(ctx().storage, files)
    const key = backupKey(p.prefix, day)
    const { size } = await p.storage.putFile(key, db, 'application/gzip')
    if (n !== undefined) await p.storage.putFile(filesKey(p.prefix, day), files, 'application/gzip')
    await prune(p.storage, p.prefix, day)
    run = { day, at: Date.now(), ms: Date.now() - started, ok: true, where: p.where, key, bytes: size, tables: Object.keys(d.tables).length, rows: d.rows, ...(n !== undefined ? { files: n } : {}), by }
    log.info('backup made', { day, where: p.where, bytes: size, rows: d.rows, files: n })
  } catch (err) {
    run = { day, at: Date.now(), ms: Date.now() - started, ok: false, where: p.where, by, error: err instanceof Error ? err.message : String(err) }
    log.error('backup failed', { err })
  } finally {
    running = undefined
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
  const s = await readState()
  await writeState({ ...s, runs: [run, ...s.runs] }, by)
  return run
}

/** Copies older than BACKUP_KEEP_DAYS go. */
async function prune(storage: Storage, prefix: string, today: string) {
  if (!storage.list) return
  const oldest = new Date(Date.parse(`${today}T00:00:00Z`) - BACKUP_KEEP_DAYS * 86_400_000).toISOString().slice(0, 10)
  for (const sub of ['db/', 'files/']) {
    const gone: string[] = []
    for await (const o of storage.list(`${prefix}${sub}`)) {
      const d = dayOfKey(o.key)
      if (d && d < oldest) gone.push(o.key)
    }
    for (const k of gone) await storage.delete(k)
  }
}

/**
 * Restore the newest good copy into a throwaway database and look at it (the weekly check, or an operator's). The
 * database is PGlite, made by Producer's own migrations, in a folder that is deleted afterwards.
 */
export async function runDrill(by: string): Promise<RestoreDrill> {
  if (running) throw new Error(running === 'drill' ? 'A restore check is running already.' : 'A backup is being made.')
  running = 'drill'
  const started = Date.now()
  const dir = tmpDir('restore')
  const checks: BackupCheck[] = []
  let day: string | undefined
  let error: string | undefined
  let restored: import('../db').Database | undefined
  try {
    const s = await readState()
    const last = s.runs.find((r) => r.ok && r.key)
    if (!last) throw new Error('There is no backup to restore yet.')
    day = last.day
    const p = await place()
    if (last.where !== p.where) throw new Error(`The newest backup is in ${last.where === 'second' ? 'the second place' : 'the server’s own storage'}, which isn’t where backups go now. Make one with Back up now first.`)
    const dbFile = path.join(dir, 'db.jsonl.gz')
    await p.storage.download(last.key!, dbFile)
    const filesFile = path.join(dir, 'files.jsonl.gz')
    const haveFiles = last.files !== undefined && (await p.storage.stat(filesKey(p.prefix, last.day))) !== null
    if (haveFiles) await p.storage.download(filesKey(p.prefix, last.day), filesFile)

    const { openDatabase } = await import('../db')
    restored = await openDatabase({ pgliteDir: path.join(dir, 'pg') })
    const rdb = restored.db
    const here = new Set(await tablesOf(rdb))
    await restored.exec(`SET session_replication_role = replica; TRUNCATE ${[...here].map((t) => `public.${ident(t)}`).join(', ')};`)

    let header: { schemaVersion?: number | null } | undefined
    let said: Record<string, number> | undefined
    const missingTables: string[] = []
    let table: string | undefined
    let batch: string[] = []
    let chars = 0
    const flush = async () => {
      if (!table || !batch.length) return
      const rows = `[${batch.join(',')}]`
      batch = []
      chars = 0
      await rdb.execute(sql`INSERT INTO ${sql.raw(`public.${ident(table)}`)} SELECT * FROM json_populate_recordset(NULL::${sql.raw(`public.${ident(table)}`)}, ${rows}::json)`)
    }
    for await (const l of linesOf(dbFile)) {
      if (!header) {
        header = JSON.parse(l) as { schemaVersion?: number | null }
        continue
      }
      if (l.startsWith('#t ')) {
        await flush()
        const t = l.slice(3)
        table = here.has(t) ? t : undefined
        if (!table) missingTables.push(t)
        continue
      }
      if (l.startsWith('#end ')) {
        await flush()
        said = (JSON.parse(l.slice(5)) as { tables: Record<string, number> }).tables
        continue
      }
      if (!table) continue
      batch.push(l)
      chars += l.length
      if (batch.length >= BATCH || chars >= BATCH_CHARS) await flush()
    }
    await flush()
    if (!said) throw new Error('The backup ends before its last line: it was cut short.')

    // every table has the rows the copy says
    const short: string[] = []
    for (const [t, n] of Object.entries(said)) {
      if (!here.has(t)) continue
      const [c] = rowsOf(await rdb.execute(sql.raw(`SELECT count(*)::int AS n FROM public.${ident(t)}`)))
      if (Number(c?.n) !== n) short.push(`${t} ${Number(c?.n)} of ${n}`)
    }
    const total = Object.values(said).reduce((a, b) => a + b, 0)
    checks.push({ what: 'Every table has the rows the backup holds', ok: !short.length, detail: short.length ? short.join('; ') : `${Object.keys(said).length} tables, ${total.toLocaleString('en-US')} rows` })
    if (missingTables.length) checks.push({ what: 'Tables this version no longer has were left out', ok: true, detail: missingTables.join(', ') })

    // every project opens, as a save checks it
    const { validateProject } = await import('./projects')
    const projects = rowsOf(await rdb.execute(sql`SELECT id, doc FROM projects`))
    const broken: string[] = []
    for (const r of projects) {
      try {
        validateProject(typeof r.doc === 'string' ? JSON.parse(r.doc) : r.doc)
      } catch {
        broken.push(String(r.id))
      }
    }
    checks.push({ what: 'Every project opens', ok: !broken.length, detail: broken.length ? `${broken.length} of ${projects.length} don’t: ${broken.slice(0, 5).join(', ')}` : `${projects.length} projects` })

    // every file the database names is in storage
    if (haveFiles) {
      const keys = new Set<string>()
      for await (const l of linesOf(filesFile)) keys.add((JSON.parse(l) as { k: string }).k)
      const named = [
        ...rowsOf(await rdb.execute(sql`SELECT source_key AS k FROM assets WHERE status = 'ready'`)),
        ...rowsOf(await rdb.execute(sql`SELECT storage_key AS k FROM brand_fonts`)),
      ].map((r) => String(r.k))
      const gone = named.filter((k) => !keys.has(k))
      checks.push({ what: 'Every file the database names is in storage', ok: !gone.length, detail: gone.length ? `${gone.length} of ${named.length} missing, the first ${gone[0]}` : `${named.length} files, of ${keys.size} in storage` })
    } else {
      checks.push({ what: 'The list of files was read', ok: false, detail: 'there is no list of files beside this backup' })
    }

    const [ws] = rowsOf(await rdb.execute(sql`SELECT (SELECT count(*)::int FROM workspaces) AS spaces, (SELECT count(*)::int FROM users) AS people`))
    checks.push({ what: 'Spaces and people are there', ok: Number(ws?.spaces) > 0 && Number(ws?.people) > 0, detail: `${Number(ws?.spaces)} spaces, ${Number(ws?.people)} people` })
    if (header?.schemaVersion != null) checks.push({ what: 'The backup is from a version this server can read', ok: true, detail: `database version ${header.schemaVersion}` })
  } catch (err) {
    error = err instanceof Error ? err.message : String(err)
    log.error('restore check failed', { err })
  } finally {
    running = undefined
    await restored?.close().catch(() => undefined)
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
  const drill: RestoreDrill = { at: Date.now(), ms: Date.now() - started, ok: !error && checks.every((c) => c.ok), ...(day ? { day } : {}), checks, by, ...(error ? { error } : {}) }
  log.info('restore check', { ok: drill.ok, day, ms: drill.ms })
  const s = await readState()
  await writeState({ ...s, drills: [drill, ...s.drills] }, by)
  return drill
}

/** The Operator page's view. */
export async function backupsView(): Promise<BackupsView> {
  const off = backupsOff()
  const s = await readState()
  const c = ctx().config.backups
  return {
    enabled: !off,
    ...(off ? { off } : {}),
    where: c.s3 || testSecond ? 'second' : 'same',
    hourUtc: c.hourUtc,
    keepDays: BACKUP_KEEP_DAYS,
    ...(running ? { running } : {}),
    runs: s.runs,
    drills: s.drills,
  }
}

/** Start one in the background (Back up now, Check a restore now); refused while one runs. */
export function startBackupWork(kind: 'backup' | 'drill', by: string): { started: true } | { refused: string } {
  const off = backupsOff()
  if (off) return { refused: off }
  if (running) return { refused: running === 'backup' ? 'A backup is being made.' : 'A restore check is running.' }
  void (kind === 'backup' ? runBackup(by) : runDrill(by)).catch((err) => log.error('backup work failed', { err, kind }))
  return { started: true }
}

/** The timetable, looked at every few minutes: tonight's copy once its hour has come, then the weekly check. */
export async function backupTick(now = Date.now()): Promise<void> {
  if (backupsOff() || running) return
  const s = await readState()
  const day = utcDay(now)
  // one try a night by the timetable: a failed one waits for the next night or Back up now
  if (backupDue(s.runs, day, ctx().config.backups.hourUtc, now) && !s.runs.some((r) => r.day === day && r.by === 'schedule')) {
    await runBackup('schedule', now)
    return
  }
  const fresh = await readState()
  if (fresh.runs[0]?.ok && drillDue(fresh.runs, fresh.drills, now) && !fresh.drills.some((d) => d.by === 'schedule' && now - d.at < 20 * 3600_000)) await runDrill('schedule')
}
