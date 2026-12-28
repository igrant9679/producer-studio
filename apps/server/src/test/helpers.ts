// Test harness: in-memory PGlite, temp local storage, the real Hono app, and a tiny cookie-jar client.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Hono } from 'hono'
import type { AppEnv } from '../auth'

export interface TestEnv {
  app: Hono<AppEnv>
  dataDir: string
}

let env: TestEnv | undefined

/** On a real Postgres every test file has a database of its own, made here: nothing another file left is in it. */
async function ownDatabase(at: string): Promise<string> {
  const postgres = (await import('postgres')).default
  const name = `ps_test_${process.pid}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
  const admin = postgres(at, { max: 1, onnotice: () => undefined })
  try {
    await admin.unsafe(`CREATE DATABASE ${name}`)
  } finally {
    await admin.end({ timeout: 5 })
  }
  const url = new URL(at)
  url.pathname = `/${name}`
  return url.href
}

export async function setup(): Promise<TestEnv> {
  if (env) return env
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-test-'))
  process.env.LOG_SILENT = '1'
  // the keyless stock libraries and illustrations are reached through the network: tests that want them turn them on
  process.env.FREE_MEDIA ??= 'off'
  process.env.DATA_DIR = dataDir
  process.env.PGLITE_DIR = 'memory://'
  // TEST_DATABASE_URL runs the suite on a real Postgres (a throwaway one: tests write to it) instead of PGlite
  if (process.env.TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL = await ownDatabase(process.env.TEST_DATABASE_URL)
  else delete process.env.DATABASE_URL
  delete process.env.S3_BUCKET
  delete process.env.ANTHROPIC_API_KEY
  delete process.env.ANTHROPIC_AUTH_TOKEN
  delete process.env.ANTHROPIC_PROFILE
  process.env.ANTHROPIC_CONFIG_DIR = path.join(dataDir, 'no-anthropic-config')
  // abuse limits off unless a test file turns one on (every test user signs up from the same address)
  // new spaces start empty unless a test file turns their sample project on (A-6)
  process.env.SAMPLE_PROJECT ??= '0'
  // proxies in software (the default), whatever video hardware the machine running the tests has
  process.env.HW_ENCODE ??= 'off'
  for (const k of ['AI_CALLS_PER_DAY', 'AI_CALLS_PER_MINUTE', 'SIGNUPS_PER_HOUR_PER_IP', 'SIGNUPS_PER_HOUR', 'DEVICES_PER_HOUR', 'QUEUED_JOBS_PER_WORKSPACE']) process.env[k] ??= '0'
  const { loadConfig } = await import('../config')
  const { initCtx } = await import('../context')
  const { createApp } = await import('../app')
  const { registerHandlers } = await import('../jobs/handlers')
  await initCtx(loadConfig())
  registerHandlers()
  // a shared Postgres keeps rate-limit windows between runs: each test file starts from empty counters
  if (process.env.TEST_DATABASE_URL) await (await import('../limits')).resetLimits()
  env = { app: createApp(), dataDir }
  return env
}

export class Client {
  cookie = ''
  constructor(private app: Hono<AppEnv>) {}

  async req(method: string, url: string, body?: unknown, headers: Record<string, string> = {}): Promise<Response> {
    const h: Record<string, string> = { ...headers }
    if (this.cookie) h.cookie = this.cookie
    let payload: BodyInit | undefined
    if (body instanceof Uint8Array || typeof body === 'string') payload = body as BodyInit
    else if (body !== undefined) {
      payload = JSON.stringify(body)
      h['content-type'] = 'application/json'
    }
    const res = await this.app.request(url, { method, headers: h, body: payload })
    const set = res.headers.get('set-cookie')
    if (set) {
      const m = set.match(/ps_session=([^;]*)/)
      if (m) this.cookie = m[1] ? `ps_session=${m[1]}` : ''
      if (/ps_session=;/.test(set) || /Max-Age=0/i.test(set)) this.cookie = ''
    }
    return res
  }

  async json<T = any>(method: string, url: string, body?: unknown): Promise<{ status: number; body: T }> {
    const res = await this.req(method, url, body)
    const text = await res.text()
    return { status: res.status, body: text ? JSON.parse(text) : undefined }
  }
}

let n = 0
export async function signup(app: Hono<AppEnv>, name = 'Test User'): Promise<{ client: Client; workspaceId: string; email: string }> {
  const client = new Client(app)
  const email = `user${Date.now()}${n++}@example.com`
  const r = await client.json('POST', '/api/auth/signup', { email, password: 'correct-horse-1', name })
  if (r.status !== 200) throw new Error(`signup failed ${r.status} ${JSON.stringify(r.body)}`)
  return { client, workspaceId: r.body.workspaces[0].id, email }
}

/**
 * Claim one queued job by id, the way a worker claims the oldest: on a shared Postgres (TEST_DATABASE_URL) other test
 * files leave jobs queued, so a test that runs its own job claims that one rather than the oldest.
 */
export async function claimJob(id: string, workerId = 'test-worker') {
  const { and, eq, sql } = await import('drizzle-orm')
  const { ctx } = await import('../context')
  const { jobs } = await import('../db/schema')
  const now = Date.now()
  const rows = await ctx()
    .db.update(jobs)
    .set({ status: 'running', lockedBy: workerId, lockedAt: now, startedAt: now, updatedAt: now, attempts: sql`${jobs.attempts} + 1`, message: 'Starting' })
    .where(and(eq(jobs.id, id), eq(jobs.status, 'queued')))
    .returning()
  if (!rows[0]) throw new Error(`job ${id} is not queued`)
  return rows[0]
}

/**
 * Run an assembly job here the way the worker would, and end its row the way the worker would. Tests run no worker,
 * and a job left "queued" for ever would stand in the way of that video's next assembly (one at a time).
 */
export async function produceAssembleHere(jc: import('../jobs/worker').JobContext) {
  const { produceAssemble } = await import('../ai/produce')
  const { ctx } = await import('../context')
  const { jobs } = await import('../db/schema')
  const { eq } = await import('drizzle-orm')
  const end = (status: 'done' | 'error') => ctx().db.update(jobs).set({ status, updatedAt: Date.now() }).where(eq(jobs.id, jc.job.id))
  try {
    const out = await produceAssemble(jc)
    await end('done')
    return out
  } catch (err) {
    await end('error')
    throw err
  }
}
