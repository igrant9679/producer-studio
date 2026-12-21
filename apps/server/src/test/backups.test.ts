// Backups you have seen work (roadmap step 37): a copy of the database and the list of files, made at its hour once a
// night, kept in the second place (or the server's own storage until one is set up); restored into a throwaway database
// by Producer's own migrations and checked: every table's rows, every project opens, every file named is there; a file
// gone missing or a copy cut short fails the check; copies older than 30 days go; operators only.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import { backupProblem, type BackupsView } from '@producer/core'
import { ctx } from '../context'
import { brandFonts, platformSettings, projects } from '../db/schema'
import { backupTick, backupsView, runBackup, runDrill, setBackupPlaceForTests } from '../services/backups'
import { utcDay } from '../services/metering'
import { LocalStorage } from '../storage/local'
import { setup, signup, type Client, type TestEnv } from './helpers'

let env: TestEnv
let O: { client: Client; workspaceId: string; email: string }
let M: { client: Client; workspaceId: string; email: string }

beforeAll(async () => {
  env = await setup()
  O = await signup(env.app, 'Olu Operator')
  M = await signup(env.app, 'Mo Member')
  ctx().config.operatorEmails = [O.email]
  // a project and a file in storage, so there is something to restore and to find
  const made = await M.client.json('POST', '/api/projects', { workspaceId: M.workspaceId, name: 'Kept safe' })
  expect(made.status).toBe(200)
  await ctx().storage.put(`ws/${M.workspaceId}/brand-fonts/f1.woff2`, Buffer.from('font'))
  await ctx().db.insert(brandFonts).values({ id: 'bf_1', workspaceId: M.workspaceId, family: 'Kept', format: 'woff2', storageKey: `ws/${M.workspaceId}/brand-fonts/f1.woff2`, sizeBytes: 4, createdAt: Date.now() })
}, 60_000)

const reset = async () => {
  await ctx().db.delete(platformSettings).where(eq(platformSettings.key, 'backups'))
  setBackupPlaceForTests(undefined)
}

describe('a night’s copy', () => {
  it('copies every table and lists the files, in the server’s own storage until a second place is set up', async () => {
    await reset()
    const run = await runBackup('test')
    expect(run).toMatchObject({ ok: true, where: 'same', key: `backups/db/${utcDay()}.jsonl.gz`, by: 'test' })
    expect(run.tables).toBeGreaterThan(20)
    expect(run.rows).toBeGreaterThan(5)
    expect(run.files).toBeGreaterThan(0)
    expect(await ctx().storage.stat(run.key!)).not.toBeNull()
    expect(await ctx().storage.stat(`backups/files/${utcDay()}.jsonl.gz`)).not.toBeNull()
    // sign-ins are left out; the backups aren't listed among the files they back up
    const v = await backupsView()
    expect(v).toMatchObject({ enabled: true, where: 'same', hourUtc: 7, keepDays: 30 })
    expect(v.runs[0]!.ok).toBe(true)
  }, 60_000)

  it('restores it into a throwaway database and finds everything there', async () => {
    const d = await runDrill('test')
    expect(d.error).toBeUndefined()
    expect(d.checks.map((c) => `${c.what}: ${c.ok}`)).toEqual([
      'Every table has the rows the backup holds: true',
      'Every project opens: true',
      'Every file the database names is in storage: true',
      'Spaces and people are there: true',
      'The backup is from a version this server can read: true',
    ])
    expect(d.ok).toBe(true)
    expect(d.checks[1]!.detail).toMatch(/^\d+ projects$/)
    // the live database is untouched by it
    expect((await ctx().db.select().from(projects).where(eq(projects.workspaceId, M.workspaceId))).length).toBeGreaterThan(0)
  }, 120_000)

  it('fails the check when a file the database names is gone, and says which', async () => {
    await ctx().storage.delete(`ws/${M.workspaceId}/brand-fonts/f1.woff2`)
    await runBackup('test')
    const d = await runDrill('test')
    expect(d.ok).toBe(false)
    const files = d.checks.find((c) => c.what === 'Every file the database names is in storage')!
    expect(files.ok).toBe(false)
    expect(files.detail).toContain(`ws/${M.workspaceId}/brand-fonts/f1.woff2`)
    expect(backupProblem(await backupsView(), Date.now())).toMatch(/^The last restore check failed: Every file/)
    await ctx().storage.put(`ws/${M.workspaceId}/brand-fonts/f1.woff2`, Buffer.from('font'))
  }, 120_000)

  it('fails the check for a copy cut short', async () => {
    await reset()
    const run = await runBackup('test')
    const file = path.join(os.tmpdir(), `ps-cut-${Date.now()}.gz`)
    await ctx().storage.download(run.key!, file)
    const whole = fs.readFileSync(file)
    await ctx().storage.put(run.key!, whole.subarray(0, Math.floor(whole.length / 2)))
    fs.rmSync(file, { force: true })
    const d = await runDrill('test')
    expect(d.ok).toBe(false)
    expect(d.error).toBeTruthy()
  }, 120_000)

  it('goes to the second place when there is one, and old copies go after 30 days', async () => {
    await reset()
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-second-'))
    const second = new LocalStorage(dir)
    setBackupPlaceForTests(second)
    try {
      await second.put('producer-backups/db/2026-01-01.jsonl.gz', Buffer.from('old'))
      await second.put('producer-backups/files/2026-01-01.jsonl.gz', Buffer.from('old'))
      const run = await runBackup('test')
      expect(run).toMatchObject({ ok: true, where: 'second', key: `producer-backups/db/${utcDay()}.jsonl.gz` })
      expect(await second.stat(run.key!)).not.toBeNull()
      expect(await second.stat('producer-backups/db/2026-01-01.jsonl.gz')).toBeNull()
      expect(await second.stat('producer-backups/files/2026-01-01.jsonl.gz')).toBeNull()
      expect((await backupsView()).where).toBe('second')
      expect((await runDrill('test')).ok).toBe(true)
    } finally {
      setBackupPlaceForTests(undefined)
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }, 120_000)
})

describe('the timetable', () => {
  it('makes the night’s copy once its hour has come, once, then the weekly check', async () => {
    await reset()
    const day = utcDay()
    const at = (h: number) => Date.parse(`${day}T${String(h).padStart(2, '0')}:30:00Z`)
    await backupTick(at(6))
    expect((await backupsView()).runs).toHaveLength(0)
    await backupTick(at(7))
    let v = await backupsView()
    expect(v.runs.map((r) => `${r.day} ${r.by} ${r.ok}`)).toEqual([`${day} schedule true`])
    expect(v.drills).toHaveLength(0)
    // the next look: no second copy today, and the restore check is due (there has never been one)
    await backupTick(at(7) + 600_000)
    v = await backupsView()
    expect(v.runs).toHaveLength(1)
    expect(v.drills.map((d) => `${d.by} ${d.ok}`)).toEqual(['schedule true'])
    await backupTick(at(8))
    expect((await backupsView()).drills).toHaveLength(1)
  }, 180_000)
})

describe('the Operator page’s routes', () => {
  it('are for operators only, show the copies and start one', async () => {
    expect((await M.client.json('GET', '/api/operator/backups')).status).toBe(404)
    const v = (await O.client.json<BackupsView>('GET', '/api/operator/backups')).body
    expect(v.enabled).toBe(true)
    const r = await O.client.json<BackupsView>('POST', '/api/operator/backups/run', { kind: 'backup' })
    expect(r.status).toBe(200)
    expect(r.body.running).toBe('backup')
    expect((await O.client.json('POST', '/api/operator/backups/run', { kind: 'drill' })).status).toBe(409)
    for (let i = 0; i < 100 && (await backupsView()).running; i++) await new Promise((res) => setTimeout(res, 100))
    expect((await backupsView()).running).toBeUndefined()
  }, 60_000)
})
