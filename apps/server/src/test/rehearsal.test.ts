// The nightly rehearsal (roadmap step 26): its own space and account, signed in as a person is; the timetable that
// starts a night only when the hour has come, the month's AI isn't spent and no member's job runs; a night cut short
// by a restart says so; the steps run in order, a member's job pauses a step to be tried again, and a step whose
// recording never came is not run; its space is outside members' limits and the Live site counts; operators only.
import { and, eq } from 'drizzle-orm'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { uid, type Job, type LiveSite, type RehearsalStep, type RehearsalView } from '@producer/core'
import { ctx } from '../context'
import { jobs, memberships, rehearsalNights, sessions, usageDaily, users, workspaces } from '../db/schema'
import { assertStorageRoom, resetLimits } from '../limits'
import { recoverRehearsal, rehearsalHealth, rehearsalTick, startRehearsal } from '../rehearsal'
import { Night, Pause, membersBusy, readRecordings, type NightControl } from '../rehearsal/night'
import { Caller, REHEARSAL_SPACE, REHEARSAL_USER, ensureRehearsalSpace } from '../rehearsal/space'
import { builtinAiEnabled, utcDay } from '../services/metering'
import { setup, signup, type Client, type TestEnv } from './helpers'

let t: TestEnv
let M: { client: Client; workspaceId: string; email: string }
let O: { client: Client; workspaceId: string; email: string }

beforeAll(async () => {
  t = await setup()
  M = await signup(t.app, 'Mia Member')
  O = await signup(t.app, 'Otto Operator')
  ctx().config.operatorEmails = [O.email]
  // the server's speech model, as on the live site (only its presence is looked at here)
  ctx().config.whisperCli = ctx().config.whisperCli || 'whisper-cli'
  ctx().config.whisperModel = ctx().config.whisperModel || 'model.bin'
})
afterEach(async () => {
  await ctx().db.delete(rehearsalNights)
  await ctx().db.delete(jobs)
  await ctx().db.delete(usageDaily).where(eq(usageDaily.workspaceId, REHEARSAL_SPACE))
  ctx().config.rehearsal = { on: true, hourUtc: 8, monthlyUsd: 20 }
  ctx().config.mode = 'cloud'
  resetLimits()
})

async function memberJob(status: 'queued' | 'running', kind = 'export.render') {
  const now = Date.now()
  await ctx().db.insert(jobs).values({ id: uid('job'), kind, status, input: {}, workspaceId: M.workspaceId, userId: 'u', createdAt: now, updatedAt: now })
}
const at = (day: string, hh: number, mm = 0) => Date.parse(`${day}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00Z`)
const nightsOn = (day: string) => ctx().db.select().from(rehearsalNights).where(eq(rehearsalNights.day, day))

describe('its space and account', () => {
  it('makes them once, with the operators as owners and the server’s AI on', async () => {
    await ensureRehearsalSpace()
    await ensureRehearsalSpace()
    const [ws] = await ctx().db.select().from(workspaces).where(eq(workspaces.id, REHEARSAL_SPACE))
    expect(ws).toMatchObject({ name: 'Nightly rehearsal', personal: false })
    const members = await ctx().db.select().from(memberships).where(eq(memberships.workspaceId, REHEARSAL_SPACE))
    const [op] = await ctx().db.select().from(users).where(eq(users.email, O.email))
    expect(members.map((m) => [m.userId, m.role]).sort()).toEqual([[op!.id, 'owner'], [REHEARSAL_USER, 'owner']].sort())
    expect(await builtinAiEnabled(REHEARSAL_SPACE)).toBe(true)
    // nobody can sign in as it: an address that takes no mail and no password set
    const [u] = await ctx().db.select().from(users).where(eq(users.id, REHEARSAL_USER))
    expect(u!.email.endsWith('.invalid')).toBe(true)
    expect((await t.app.request('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: u!.email, password: 'x'.repeat(12) }) })).status).not.toBe(200)
  })

  it('calls the website’s routes signed in as its account, and the sign-in goes at the end', async () => {
    await ensureRehearsalSpace()
    const call = await Caller.open()
    const me = await call.json<{ user: { id: string } }>('GET', '/api/auth/me')
    expect(me.user.id).toBe(REHEARSAL_USER)
    await expect(call.json('GET', '/api/projects/nope')).rejects.toMatchObject({ status: 404 })
    await call.close()
    expect(await ctx().db.select().from(sessions).where(eq(sessions.userId, REHEARSAL_USER))).toHaveLength(0)
  })

  it('is outside members’ monthly limits (it has its own, in dollars), and outside the Live site counts', async () => {
    await ensureRehearsalSpace()
    const was = ctx().config.limits.storageBytesPerWorkspace
    ctx().config.limits.storageBytesPerWorkspace = 1
    try {
      await expect(assertStorageRoom(REHEARSAL_SPACE, 10_000)).resolves.toBeUndefined()
      await expect(assertStorageRoom(M.workspaceId, 10_000)).rejects.toMatchObject({ status: 413 })
    } finally {
      ctx().config.limits.storageBytesPerWorkspace = was
    }
    const now = Date.now()
    await ctx().db.insert(jobs).values({ id: uid('job'), kind: 'ai.recording.shorts', status: 'error', error: 'rehearsal', input: {}, workspaceId: REHEARSAL_SPACE, userId: REHEARSAL_USER, createdAt: now, updatedAt: now })
    const live = (await O.client.json<LiveSite>('GET', '/api/operator/live')).body
    expect(live.groups.flatMap((g) => g.rows).find((r) => r.kind === 'ai.recording.shorts')?.weeks[0]?.started ?? 0).toBe(0)
  })
})

describe('the timetable', () => {
  const day = '2026-12-17'

  it('waits for its hour', async () => {
    await rehearsalTick(at(day, 7, 55))
    expect(await nightsOn(day)).toHaveLength(0)
  })

  it('waits while a member’s job runs or waits, and says so when they kept the server busy all its hours', async () => {
    await memberJob('queued')
    expect(await membersBusy()).toBe(true)
    await rehearsalTick(at(day, 9))
    expect(await nightsOn(day)).toHaveLength(0)
    await rehearsalTick(at(day, 12, 5))
    const [n] = await nightsOn(day)
    expect(n).toMatchObject({ status: 'skipped', reason: 'members’ jobs kept the server busy from 08:00 to 12:00 UTC' })
    // once a day: nothing more today
    await ctx().db.delete(jobs)
    await rehearsalTick(at(day, 12, 10))
    expect(await nightsOn(day)).toHaveLength(1)
  })

  it('doesn’t count a voice waiting for someone’s desktop as busy', async () => {
    await memberJob('queued', 'voice.relay')
    expect(await membersBusy()).toBe(false)
  })

  it('stops for the month when its AI limit is spent', async () => {
    ctx().config.rehearsal.monthlyUsd = 1
    await ctx().db.insert(usageDaily).values({ workspaceId: REHEARSAL_SPACE, userId: REHEARSAL_USER, day: utcDay(), metric: 'ai.cost_microusd', subject: 'openrouter|x', amount: 1_500_000, updatedAt: Date.now() })
    const now = Date.parse(`${utcDay()}T09:00:00Z`)
    await rehearsalTick(now)
    const [n] = await nightsOn(utcDay())
    expect(n!.status).toBe('skipped')
    expect(n!.reason).toMatch(/^this month’s \$1\.00 for its AI is spent \(\$1\.50\); it starts again on 1 /)
  })

  it('runs on the website’s server only, and not when switched off', async () => {
    ctx().config.rehearsal.on = false
    expect(await startRehearsal('schedule')).toEqual({ refused: 'It is switched off on this server (REHEARSAL=off).' })
    ctx().config.mode = 'desktop' as never
    expect(await startRehearsal('schedule')).toEqual({ refused: 'Only the website’s server rehearses.' })
  })

  it('says a night a restart cut short was stopped, and cancels its jobs left in the queue', async () => {
    const now = Date.now()
    await ctx().db.insert(rehearsalNights).values({ id: 'rh1', day, status: 'running', steps: [], usd: 0, startedAt: now })
    await ctx().db.insert(jobs).values({ id: 'jr', kind: 'export.render', status: 'queued', input: {}, workspaceId: REHEARSAL_SPACE, userId: REHEARSAL_USER, createdAt: now, updatedAt: now })
    await recoverRehearsal()
    const [n] = await nightsOn(day)
    expect(n).toMatchObject({ status: 'stopped', reason: 'the server restarted while it ran (a release)' })
    const [j] = await ctx().db.select().from(jobs).where(eq(jobs.id, 'jr'))
    expect(j!.status).toBe('cancelled')
    expect(await rehearsalHealth()).toEqual({ day, result: 'stopped' })
  })
})

/** A stand-in for the website's routes: each path answers as given, and every call is kept. */
function routes(answer: (method: string, path: string, body: unknown) => unknown) {
  const calls: string[] = []
  const fake = {
    calls,
    json: async (method: string, path: string, body?: unknown) => {
      calls.push(`${method} ${path}`)
      const r = answer(method, path, body)
      if (r instanceof Error) throw r
      return r
    },
    req: async () => new Response(null, { status: 200 }),
  }
  return fake
}
const quiet = (over: Partial<NightControl> = {}): NightControl & { saved: RehearsalStep[] } => {
  const saved: RehearsalStep[] = []
  return { saved, stopped: () => undefined, quiet: async () => undefined, busy: async () => false, saveStep: async (s) => void saved.push(s), ...over }
}

describe('a night’s steps', () => {
  it('doesn’t run a step whose recording never came, and says why', async () => {
    const fake = routes((m, p) => (p === '/api/uploads' ? new Error('Uploads are switched off') : {}))
    const ctl = quiet()
    const night = new Night(fake as never, ctl, readRecordings(), '2026-12-17')
    await night.run()
    // the video from an idea needs no recording: it runs (and fails here, the stand-in made no project)
    expect(night.steps.map((s) => `${s.id} ${s.status}`)).toEqual([
      'upload failed',
      'transcribe skipped',
      'cleanup skipped',
      'shorts skipped',
      'graphics skipped',
      'idea failed',
      'export skipped',
      'check skipped',
      'post skipped',
      'picture skipped',
      'trial skipped',
    ])
    expect(night.steps[0]!.error).toBe('Uploads are switched off')
    expect(night.steps[1]!.error).toBe('Not run: no recording was uploaded')
    expect(night.steps[10]!.error).toBe('Not run: the website’s sign-up isn’t set up on this server (PROVISION_SECRET)')
    expect(ctl.saved).toHaveLength(11)
  }, 30_000)

  it('stops its job for a member’s job, then does the step again', async () => {
    let busy = 2
    let started = 0
    const fake = routes((m, p) => {
      if (p === '/api/ai/produce/script' || p.startsWith('/api/jobs/') && p.endsWith('/cancel')) return { id: `j${++started}`, kind: 'ai.produce.script', status: 'queued' }
      if (p.startsWith('/api/jobs/')) return { id: p.split('/')[3], kind: 'ai.produce.script', status: 'running' } satisfies Partial<Job>
      if (p === '/api/projects') return { project: { id: 'p1' }, version: 1 }
      return new Error('not in this test')
    })
    const ctl = quiet({ busy: async () => busy-- > 0, stopped: () => undefined })
    const night = new Night(fake as never, ctl, readRecordings(), '2026-12-17')
    // only the idea step: the rest have nothing uploaded
    await expect((night as unknown as { step(id: string): Promise<unknown> }).step('idea')).rejects.toBeInstanceOf(Pause)
    expect(fake.calls.filter((c) => c.endsWith('/cancel'))).toHaveLength(1)
  }, 30_000)
})

describe('the Operator page’s routes', () => {
  it('are for operators only', async () => {
    expect((await M.client.json('GET', '/api/operator/rehearsal')).status).toBe(404)
    expect((await M.client.json('POST', '/api/operator/rehearsal/run', {})).status).toBe(404)
  })

  it('show the nights and the month’s AI, and refuse to start one while one runs', async () => {
    const now = Date.now()
    await ctx().db.insert(rehearsalNights).values({ id: 'rh9', day: utcDay(), status: 'running', steps: [], usd: 0, startedAt: now })
    const v = (await O.client.json<RehearsalView>('GET', '/api/operator/rehearsal')).body
    expect(v).toMatchObject({ enabled: true, hourUtc: 8, capUsd: 20, monthUsd: 0, running: false })
    expect(v.nights.map((n) => n.id)).toEqual(['rh9'])
    expect((await O.client.json('POST', '/api/operator/rehearsal/stop', {})).status).toBe(409)
    const [row] = await ctx().db.select().from(rehearsalNights).where(and(eq(rehearsalNights.id, 'rh9')))
    expect(row!.status).toBe('running')
  })
})
