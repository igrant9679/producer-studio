// How good the AI is (roadmap step 44): an operator scores one recording at a time, the first on its own; what it cost
// is taken off one limit for the whole; members first; a person's answers are kept; its space counts for nobody. The
// scoring itself is stood in for here: scoring.real.test.ts runs it on the real recordings with a stand-in AI.
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ScoreItem, ScoreView } from '@producer/core'
import { ctx } from '../context'
import { assets, auditLog, jobs, platformSettings, usageDaily } from '../db/schema'
import { demosRunning } from '../demos'
import { recoverScoring, scoringRunning, stopScoring } from '../scoring'
import { SCORE_SPACE, SCORE_USER } from '../scoring/ids'
import { isHouseSpace } from '../services/house'
import { utcDay } from '../services/metering'
import { setup, signup, type Client, type TestEnv } from './helpers'

const fake = vi.hoisted(() => ({ hold: undefined as Promise<void> | undefined, fail: undefined as string | undefined, spend: 0, about: 0.2, calls: [] as Array<{ material: string; own?: unknown; only?: string; model?: string }> }))
vi.mock('../scoring/run', async (load) => {
  const real = await load<typeof import('../scoring/run')>()
  class Scoring {
    items: ScoreItem[] = []
    constructor(private run: { id: string; material: string; own?: unknown; only?: string }, private ctl: { go(n?: number): Promise<void>; doing(w: string): void }) {}
    result() {
      return { items: this.items, failed: [], models: ['a-model'] }
    }
    async score() {
      const { resolveProvider } = await import('../ai/resolve')
      const model = (await (await resolveProvider(SCORE_SPACE, 'script')).provider.status().catch(() => undefined))?.model
      fake.calls.push({ material: this.run.material, own: this.run.own, only: this.run.only, model })
      this.ctl.doing('Choosing which takes to keep')
      this.items.push({ id: 'takes-0', part: 'takes', what: 'Line 1', ok: true, by: 'code' })
      if (fake.spend) await ctx().db.insert(usageDaily).values({ day: utcDay(), workspaceId: SCORE_SPACE, userId: SCORE_USER, metric: 'ai.cost_microusd', subject: 'x', amount: fake.spend * 1e6, updatedAt: Date.now() } as typeof usageDaily.$inferInsert)
      await fake.hold
      await this.ctl.go(fake.about)
      if (fake.fail) throw new Error(fake.fail)
      await ctx().storage.put(real.scorePicture(this.run.id, 'graphics-fit-0'), Buffer.from('a picture'))
      this.items.push({ id: 'graphics-fit-0', part: 'graphics', what: 'Graphic 1 fits what is said', ok: null, by: 'person', picture: true, made: '5 engines', said: 'It has 5 engines' })
    }
  }
  return { ...real, Scoring }
})

let env: TestEnv
let O: { client: Client; workspaceId: string; email: string }
let M: { client: Client; workspaceId: string; email: string }
beforeAll(async () => {
  env = await setup()
  O = await signup(env.app, 'Olu Operator')
  M = await signup(env.app, 'Mo Member')
  ctx().config.operatorEmails = [O.email]
  ctx().config.whisperCli ||= 'whisper-cli'
  ctx().config.whisperModel ||= 'model.bin'
}, 60_000)
beforeEach(async () => {
  Object.assign(fake, { hold: undefined, fail: undefined, spend: 0, about: 0.2 })
  fake.calls.length = 0
  await ctx().db.delete(usageDaily).where(eq(usageDaily.workspaceId, SCORE_SPACE))
  await ctx().db.delete(platformSettings).where(eq(platformSettings.key, 'ai-score'))
  await ctx().db.delete(jobs)
})
afterAll(() => void stopScoring('the tests are over'))

const view = async () => (await O.client.json('GET', '/api/operator/score')).body as ScoreView
const run = (material: string) => O.client.json('POST', '/api/operator/score/run', { material })
const settled = () => vi.waitFor(() => expect(scoringRunning()).toBe(false), { timeout: 10_000, interval: 30 })

describe('scoring (Operator → AI quality)', () => {
  it('is the operator’s: a member gets nothing', async () => {
    for (const [m, p] of [['GET', ''], ['POST', '/run'], ['POST', '/stop'], ['PUT', '/r/i'], ['GET', '/r/i/picture']] as const) expect((await M.client.json(m, `/api/operator/score${p}`, m === 'GET' ? undefined : {})).status).toBe(404)
  })

  it('scores the first recording alone, says what it cost, then lets the others start', async () => {
    const v = await view()
    expect(v).toMatchObject({ enabled: true, spaceId: SCORE_SPACE, limitUsd: 25, spentUsd: 0, runs: [] })
    expect(v.materials.map((m) => m.id)).toEqual(['c', 'a', 'b'])
    expect((await run('a')).status).toBe(409)
    expect((await run('nothing')).status).toBe(404)
    fake.spend = 2.4
    expect((await run('c')).status).toBe(200)
    await settled()
    const after = await view()
    expect(after).toMatchObject({ spentUsd: 2.4, runs: [{ material: 'c', usd: 2.4, models: ['a-model'], items: [{ ok: true }, { ok: null }] }] })
    fake.spend = 0
    expect((await run('a')).status).toBe(200)
    await settled()
    expect((await view()).runs.map((r) => r.material)).toEqual(['a', 'c'])
    expect((await ctx().db.select().from(auditLog).where(eq(auditLog.kind, 'operator.score.run'))).length).toBe(2)
  })

  it('starts nothing the limit may not cover, and stops before a part it can’t pay for', async () => {
    fake.spend = 24
    fake.about = 2
    await run('c')
    await settled()
    const v = await view()
    expect(v.runs[0]!.stopped).toMatch(/what is left of the \$25/)
    expect(v.runs[0]!.items).toHaveLength(1)
    const again = await run('c')
    expect(again.status).toBe(409)
    expect(again.body.error).toMatch(/may not cover/)
  })

  it('scores the words only, and on a model being tried, each kept beside the whole one', async () => {
    const start = (o: object) => O.client.json('POST', '/api/operator/score/run', { material: 'c', ...o })
    await start({})
    await settled()
    // little is left: a whole one is refused, the words alone are not
    fake.spend = 23.5
    await start({ only: 'words' })
    await settled()
    fake.spend = 0
    expect((await start({})).status).toBe(409)
    const { config } = ctx()
    const was = config.aiProvider
    vi.stubEnv('ANTHROPIC_API_KEY', '')
    expect((await start({ only: 'words', trial: true })).status).toBe(409)
    vi.stubEnv('ANTHROPIC_API_KEY', 'sk-ant-test')
    expect((await start({ only: 'words', trial: true })).status).toBe(200)
    await settled()
    vi.unstubAllEnvs()
    expect(config.aiProvider).toBe(was)
    expect(fake.calls.map((c) => [c.only, c.model === 'claude-opus-5-6'])).toEqual([[undefined, false], ['words', false], ['words', true]])
    const runs = (await view()).runs
    expect(runs.map((r) => [r.only, r.trial])).toEqual([['words', 'claude-opus-5-6'], ['words', undefined], [undefined, undefined]])
    const { scoreTrial } = await import('../scoring/ids')
    expect(scoreTrial.model).toBeUndefined()
  })

  it('refuses a second start, stops when asked, and keeps an earlier score a failed run has nothing to replace', async () => {
    let go = () => {}
    fake.hold = new Promise((r) => (go = r))
    await run('c')
    await vi.waitFor(async () => expect((await view()).running).toMatchObject({ material: 'c', doing: 'Choosing which takes to keep' }))
    expect((await run('c')).status).toBe(409)
    expect((await O.client.json('POST', '/api/operator/score/stop', {})).status).toBe(200)
    go()
    await settled()
    expect((await view()).runs[0]).toMatchObject({ stopped: 'an operator stopped it', items: [{ id: 'takes-0' }] })
    expect((await O.client.json('POST', '/api/operator/score/stop', {})).status).toBe(409)
  })

  it('waits for a member’s job, and leaves nothing of its own in the queue', async () => {
    const now = Date.now()
    const job = (id: string, workspaceId: string) => ctx().db.insert(jobs).values({ id, workspaceId, userId: 'u_x', kind: 'export.render', status: 'queued', input: {}, createdAt: now, updatedAt: now } as typeof jobs.$inferInsert)
    await job('j_mo', M.workspaceId)
    await run('c')
    await vi.waitFor(async () => expect((await view()).running?.doing).toBe('Waiting for other jobs to finish'))
    expect(fake.calls).toHaveLength(0)
    await job('j_left', SCORE_SPACE)
    stopScoring('the server was stopped for a release')
    await settled()
    const left = await ctx().db.select({ id: jobs.id, status: jobs.status }).from(jobs)
    expect(left.find((j) => j.id === 'j_left')!.status).toBe('cancelled')
    expect(left.find((j) => j.id === 'j_mo')!.status).toBe('queued')
    await job('j_restart', SCORE_SPACE)
    await recoverScoring()
    expect((await ctx().db.select().from(jobs).where(eq(jobs.id, 'j_restart')))[0]!.status).toBe('cancelled')
  })

  it('keeps a person’s answer and remark, takes it back, and shows what it is about', async () => {
    await run('c')
    await settled()
    const id = (await view()).runs[0]!.id
    const put = (item: string, body: unknown) => O.client.json('PUT', `/api/operator/score/${id}/${item}`, body)
    const said = (await put('graphics-fit-0', { ok: false, note: ' Nobody said that ' })).body as ScoreView
    expect(said.runs[0]!.items[1]).toMatchObject({ ok: false, note: 'Nobody said that' })
    expect(((await put('graphics-fit-0', { ok: null })).body as ScoreView).runs[0]!.items[1]!.ok).toBeNull()
    expect((await put('takes-0', { ok: false })).status).toBe(400)
    expect((await put('gone', { ok: true })).status).toBe(404)
    expect((await put('graphics-fit-0', { ok: 'yes' })).status).toBe(400)
    const pic = await O.client.req('GET', `/api/operator/score/${id}/graphics-fit-0/picture`)
    expect(await pic.text()).toBe('a picture')
    expect(pic.headers.get('content-type')).toBe('image/webp')
    expect((await O.client.req('GET', `/api/operator/score/${id}/takes-0/picture`)).status).toBe(404)
  })

  it('scores an operator’s own recording, not the ones a run put there', async () => {
    const add = (id: string, createdBy: string) => ctx().db.insert(assets).values({ id, workspaceId: SCORE_SPACE, createdBy, mime: 'video/mp4', kind: 'video', name: `${id}.mp4`, status: 'ready', origin: 'upload', sourceKey: `ws/${id}.mp4`, sizeBytes: 5, meta: { duration: 120, width: 1920, height: 1080, hasAudio: true }, createdAt: Date.now(), updatedAt: Date.now() } as typeof assets.$inferInsert)
    await add('as_mine', 'u_olu')
    await add('as_runs', SCORE_USER)
    expect((await view()).materials.map((m) => m.id)).toEqual(['c', 'a', 'b', 'as_mine'])
    await run('c')
    await settled()
    await run('as_mine')
    await settled()
    expect(fake.calls[1]).toMatchObject({ material: 'as_mine', own: { asset: { id: 'as_mine' } } })
    expect((await view()).runs[0]).toMatchObject({ own: true, material: 'as_mine' })
  })

  it('belongs to nobody: outside members’ limits, and apart from the rehearsal’s money', async () => {
    expect(isHouseSpace(SCORE_SPACE)).toBe(true)
    expect(demosRunning()).toBe(false)
    fake.spend = 3
    await run('c')
    await settled()
    expect((await view()).spentUsd).toBe(3)
    const { rehearsalSpentThisMonth } = await import('../rehearsal/night')
    expect(await rehearsalSpentThisMonth()).toBe(0)
  })
})
