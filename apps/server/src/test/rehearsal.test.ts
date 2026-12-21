// The nightly rehearsal (roadmap step 26): its own space and account, signed in as a person is; the timetable that
// starts a night only when the hour has come, the month's AI isn't spent and no member's job runs; a night cut short
// by a restart says so; the steps run in order, a member's job pauses a step to be tried again, and a step whose
// recording never came is not run; its space is outside members' limits and the Live site counts; operators only.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { and, eq } from 'drizzle-orm'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { REHEARSAL_EVERY_NIGHT, REHEARSAL_TURNS, uid, type Job, type LiveSite, type RehearsalPlan, type RehearsalStep, type RehearsalStepId, type RehearsalView, type ScriptScene } from '@producer/core'
import { SERVER_ROOT } from '../config'
import { ctx } from '../context'
import { TURN_FILES, fingerprint, turnCodes } from '../rehearsal/code'
import { jobs, memberships, rehearsalNights, sessions, usageDaily, users, workspaces } from '../db/schema'
import { assertStorageRoom, resetLimits } from '../limits'
import { recoverRehearsal, rehearsalHealth, rehearsalTick, startRehearsal, stopRehearsal } from '../rehearsal'
import { BriefSchema, SceneSchema } from '../routes/ai'
import { Night, Pause, drawOnly, membersBusy, readRecordings, type NightControl } from '../rehearsal/night'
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

  it('runs only the steps that need no AI once the month’s AI is spent (step 32)', async () => {
    ctx().config.rehearsal.monthlyUsd = 1
    await ctx().db.insert(usageDaily).values({ workspaceId: REHEARSAL_SPACE, userId: REHEARSAL_USER, day: utcDay(), metric: 'ai.cost_microusd', subject: 'openrouter|x', amount: 1_500_000, updatedAt: Date.now() })
    const now = Date.parse(`${utcDay()}T09:00:00Z`)
    await rehearsalTick(now)
    stopRehearsal('stopped by the test')
    let n: typeof rehearsalNights.$inferSelect | undefined
    for (let i = 0; i < 100; i++) {
      ;[n] = await nightsOn(utcDay())
      if (n?.status !== 'running') break
      await new Promise((r) => setTimeout(r, 100))
    }
    const plan = n!.plan as unknown as RehearsalPlan
    expect(plan.turns).toEqual([])
    expect(plan.steps).toEqual([...REHEARSAL_EVERY_NIGHT])
    expect(plan.note).toMatch(/spent/)
    expect(n!.status).toBe('stopped')
  }, 30_000)

  it('runs the turns an operator asks for, due or not', async () => {
    const r = await O.client.json<RehearsalView>('POST', '/api/operator/rehearsal/run', { turns: ['website', 'nonsense'] })
    stopRehearsal('stopped by the test')
    expect(r.status).toBe(200)
    const [n] = await nightsOn(utcDay())
    const plan = n!.plan as unknown as RehearsalPlan
    expect(plan.turns).toEqual(['website'])
    expect(plan.steps).toContain('website')
    for (let i = 0; i < 100 && (await nightsOn(utcDay()))[0]?.status === 'running'; i++) await new Promise((x) => setTimeout(x, 100))
  }, 30_000)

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
/** The eleven steps a night ran before step 32. */
const OLD_STEPS: RehearsalStepId[] = ['upload', 'transcribe', 'cleanup', 'shorts', 'graphics', 'idea', 'export', 'check', 'post', 'picture', 'trial']
const quiet = (over: Partial<NightControl> = {}): NightControl & { saved: RehearsalStep[] } => {
  const saved: RehearsalStep[] = []
  return { saved, stopped: () => undefined, quiet: async () => undefined, busy: async () => false, saveStep: async (s) => void saved.push(s), ...over }
}

describe('a night’s steps', () => {
  it('doesn’t run a step whose recording never came, and says why', async () => {
    const fake = routes((m, p) => (p === '/api/uploads' ? new Error('Uploads are switched off') : {}))
    const ctl = quiet()
    const night = new Night(fake as never, ctl, readRecordings(), '2026-12-17', { steps: OLD_STEPS })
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
    // a step of a turn keeps the code its turn checks (step 36b); the steps of every night don't
    expect(night.steps[5]!.code).toBe(turnCodes().idea)
    expect(night.steps[0]!.code).toBeUndefined()
  }, 30_000)

  it('runs the steps of its plan only, and says why one that needs an export isn’t run', async () => {
    const fake = routes((m, p) => (p === '/api/uploads' ? new Error('Uploads are switched off') : {}))
    const night = new Night(fake as never, quiet(), readRecordings(), '2026-12-17', { steps: ['upload', 'transcribe', 'captions', 'export', 'look', 'sheet'] })
    await night.run()
    expect(night.steps.map((s) => `${s.id} ${s.status}`)).toEqual(['upload failed', 'transcribe skipped', 'captions skipped', 'export skipped', 'look skipped', 'sheet skipped'])
    expect(night.steps[2]!.error).toBe('Not run: the recording for the short wasn’t heard')
    expect(night.steps[5]!.error).toBe('Not run: nothing was exported')
  }, 30_000)

  it('asks for quiet with the AI’s limit only for the steps that use the AI', async () => {
    const asked: boolean[] = []
    const fake = routes((m, p) => (p === '/api/uploads' ? new Error('Uploads are switched off') : {}))
    const night = new Night(fake as never, quiet({ quiet: async (ai) => void asked.push(ai) }), readRecordings(), '2026-12-17', { steps: ['upload', 'idea'] })
    await night.run()
    expect(asked).toEqual([false, true])
  }, 30_000)

  it('sends briefs and scenes the app’s own routes accept, and pays for no more drawings than it needs', async () => {
    const written = ['s1', 's2', 's3'].map((id) => ({ id, title: id, headline: id === 's2' ? 'It falls' : 'A formula', narration: 'Something is said.', footage: [], visual: { kind: 'drawn', prompt: 'x', style: 'clean' } }))
    const drawn: Record<string, number> = {}
    let kinds: string[] = []
    for (const id of ['idea', 'neon', 'papercut', 'pixelart', 'chart3d', 'mathboard', 'physics', 'studio3d', 'website', 'rules'] as const) {
      const fake = routes((m, p, b) => {
        const x = b as { brief?: unknown; scenes?: unknown[] }
        if (p === '/api/projects') return { project: { id: 'p1' }, version: 1 }
        if (p.endsWith('/rules')) return { rule: { id: 'r1' } }
        if (p === '/api/ai/produce/script') {
          kinds = BriefSchema.parse(x.brief).visualKinds ?? []
          return { id: 'script', kind: 'ai.produce.script', status: 'queued' }
        }
        if (p === '/api/jobs/script') return { id: 'script', status: 'done', createdAt: 0, updatedAt: 1, result: { script: { scenes: written.map((s) => (kinds.includes('drawn') ? s : { ...s, visual: { kind: 'motion' } })) } } }
        if (p === '/api/ai/produce/assemble') {
          BriefSchema.parse(x.brief)
          const scenes = SceneSchema.array().parse(x.scenes)
          drawn[id] = scenes.filter((s) => s.visual?.kind === 'drawn').length
          if (id === 'website') expect(scenes[1]!.visual).toMatchObject({ kind: 'website', confirmed: true })
          return new Error('reached the assembly')
        }
        return new Error('reached the end')
      })
      const night = new Night(fake as never, quiet(), readRecordings(), '2026-12-22', { steps: [id] })
      await expect((night as unknown as { step(id: string): Promise<unknown> }).step(id)).rejects.toThrow(/reached|undefined/)
      expect(fake.calls).toContain('GET /api/jobs/script')
    }
    expect(drawn).toEqual({ idea: 1, neon: 1, papercut: 1, pixelart: 1, chart3d: 1, mathboard: 1, physics: 1, studio3d: 2, website: 0 })
  }, 60_000)

  it('draws the scene the style is about, and the first when the writer chose none', () => {
    const scene = (id: string, headline: string, kind: 'drawn' | 'motion') => ({ id, title: id, headline, narration: 'n', footage: [], visual: kind === 'drawn' ? { kind, prompt: 'x' } : { kind } }) as ScriptScene
    const kinds = (s: ScriptScene[]) => s.map((x) => x.visual?.kind)
    expect(kinds(drawOnly([scene('a', 'Stack it', 'drawn'), scene('b', 'It tumbles', 'drawn')], 1, 'clean', /tumbl/i))).toEqual(['motion', 'drawn'])
    expect(kinds(drawOnly([scene('a', 'One', 'motion'), scene('b', 'Two', 'motion')], 1, 'neon'))).toEqual(['drawn', 'motion'])
    expect(drawOnly([], 1, 'neon')).toEqual([])
  })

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
    const night = new Night(fake as never, ctl, readRecordings(), '2026-12-17', { steps: OLD_STEPS })
    // only the idea step: the rest have nothing uploaded
    await expect((night as unknown as { step(id: string): Promise<unknown> }).step('idea')).rejects.toBeInstanceOf(Pause)
    expect(fake.calls.filter((c) => c.endsWith('/cancel'))).toHaveLength(1)
  }, 30_000)
})

describe('what each turn checks, as code (step 36b)', () => {
  it('points at files that are there, so a renamed one can’t leave a turn checking nothing', () => {
    const root = path.resolve(SERVER_ROOT, '..', '..')
    for (const t of REHEARSAL_TURNS) {
      expect(TURN_FILES[t.id].length, t.id).toBeGreaterThan(0)
      for (const f of TURN_FILES[t.id]) expect(fs.existsSync(path.join(root, f)), `${t.id}: ${f}`).toBe(true)
    }
    const codes = turnCodes()
    expect(Object.keys(codes).sort()).toEqual(REHEARSAL_TURNS.map((t) => t.id).sort())
    for (const c of Object.values(codes)) expect(c).toMatch(/^[0-9a-f]{12}$/)
  })

  it('changes when a file does, and not for its line endings or its tests', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-code-'))
    try {
      fs.mkdirSync(path.join(dir, 'f'))
      fs.writeFileSync(path.join(dir, 'f', 'a.ts'), 'one\ntwo\n')
      fs.writeFileSync(path.join(dir, 'b.ts'), 'x')
      const first = fingerprint(dir, ['f', 'b.ts', 'gone.ts'])
      fs.writeFileSync(path.join(dir, 'f', 'a.ts'), 'one\r\ntwo\r\n')
      fs.writeFileSync(path.join(dir, 'f', 'a.test.ts'), 'a test')
      expect(fingerprint(dir, ['f', 'b.ts', 'gone.ts'])).toBe(first)
      fs.writeFileSync(path.join(dir, 'b.ts'), 'y')
      expect(fingerprint(dir, ['f', 'b.ts', 'gone.ts'])).not.toBe(first)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('the Operator page’s routes', () => {
  it('are for operators only', async () => {
    expect((await M.client.json('GET', '/api/operator/rehearsal')).status).toBe(404)
    expect((await M.client.json('POST', '/api/operator/rehearsal/run', {})).status).toBe(404)
  })

  it('show the nights and the month’s AI, and refuse to start one while one runs', async () => {
    const now = Date.now()
    const rules: RehearsalStep = { id: 'rules', status: 'passed', startedAt: now, ms: 1000, usd: 0.05, checks: [], jobs: [] }
    await ctx().db.insert(rehearsalNights).values({ id: 'rh9', day: utcDay(), status: 'running', steps: [rules], usd: 0, startedAt: now })
    const v = (await O.client.json<RehearsalView>('GET', '/api/operator/rehearsal')).body
    expect(v).toMatchObject({ enabled: true, hourUtc: 8, capUsd: 20, monthUsd: 0, running: false })
    expect(v.nights.map((n) => n.id)).toEqual(['rh9'])
    // every turn's place in the timetable, and the month's money at its rate (step 36d)
    expect(v.turns?.map((t) => t.id)).toEqual(REHEARSAL_TURNS.map((t) => t.id))
    expect(v.turns?.every((t) => Number.isFinite(t.overdue))).toBe(true)
    // it is the next night's timetable: a turn today's night ran shows as run today, not as never run
    expect(v.turns?.find((t) => t.id === 'rules')).toMatchObject({ lastDay: utcDay(), usd: 0.05, estimate: false })
    expect(v.runsOut).toBeNull()
    expect((await O.client.json('POST', '/api/operator/rehearsal/stop', {})).status).toBe(409)
    const [row] = await ctx().db.select().from(rehearsalNights).where(and(eq(rehearsalNights.id, 'rh9')))
    expect(row!.status).toBe('running')
  })
})
