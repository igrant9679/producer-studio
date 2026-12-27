// Carrying on with your own AI key (roadmap step 43): what the space used and what it would cost elsewhere, each kind
// of work tried on the stored key, and the key taking over when the trial's AI stops. Fake SDK clients, no network.
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import type { AiKeyTestResult, KeyUseCheck, OwnKeyPlan, UsageSummary } from '@producer/core'
import { ctx } from '../context'
import { exportsTable, projects, usageDaily, workspacePlans } from '../db/schema'
import { setKeyClients } from '../ai/keys'
import { getProvider } from '../ai/provider'
import { resolveProvider } from '../ai/resolve'
import { forgetPlan, signedHeaders } from '../services/membership'
import { recordUse } from '../services/metering'
import { Client, setup, signup, type TestEnv } from './helpers'

const SECRET = 'test-provision-secret-0123456789abcdef-ownkey'
const GEMINI_KEY = 'AIzaSyOWNKEY0123456789abcdefgh'
const OPENAI_KEY = 'sk-proj-OWNKEY0123456789abcdef'
const DAY = 86_400_000
let t: TestEnv
let n = 0
/** The Gemini key's models, and what the fake answers (it reads the request to know which work it is). */
let geminiModels: string[] = []
let failPictures = false
let geminiCalls = 0

type Req = { config?: { tools?: unknown[]; responseJsonSchema?: unknown }; contents?: unknown }
beforeAll(async () => {
  t = await setup()
  ctx().config.provisionSecret = SECRET
  ctx().config.membershipUrl = 'https://www.meyousocial.com/join/'
  // every member here is on a trial that has begun (step 40 lets five run at a time)
  ctx().config.trialPlaces = 100
  setKeyClients({
    gemini: () => ({
      models: {
        async generateContentStream(req: Req) {
          geminiCalls++
          const said = JSON.stringify(req)
          const sees = said.includes('image/png')
          if (sees && failPictures) throw new Error(`This model can’t look at pictures (key=${GEMINI_KEY})`)
          const json = sees ? { shape: 'circle', colour: 'red' } : { scenes: [{ title: 'Dawn', narration: 'The light turns.' }, { title: 'Night', narration: 'It turns again.' }] }
          const calls = said.includes('set_captions') && !said.includes('Captions are on')
          return (async function* () {
            const parts = calls ? [{ functionCall: { name: 'set_captions', args: { on: true } } }] : [{ text: said.includes('lighthouse. ') || said.includes('Two scenes') || sees ? JSON.stringify(json) : 'Keeper of the light' }]
            yield { candidates: [{ content: { role: 'model', parts }, finishReason: 'STOP' }], functionCalls: calls ? [{ name: 'set_captions', args: { on: true } }] : undefined, usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 10 } } as never
          })()
        },
        async list() {
          return (async function* () {
            for (const id of geminiModels) yield { name: `models/${id}`, supportedActions: ['generateContent'] } as never
          })()
        },
      },
    }),
    openai: () => ({
      responses: { create: async () => (async function* () {})() as never },
      models: {
        async *list() {
          yield* [{ id: 'gpt-5.5' }, { id: 'gpt-image-2' }]
        },
      },
    }),
  })
})
afterEach(() => {
  geminiModels = ['gemini-3.1-pro-preview', 'gemini-nano-banana-2.1']
  failPictures = false
})
afterAll(() => {
  setKeyClients(undefined)
  ctx().config.provisionSecret = undefined
})

async function call(path: string, body: unknown) {
  const raw = JSON.stringify(body)
  const res = await t.app.request(path, { method: 'POST', headers: { 'content-type': 'application/json', ...signedHeaders(SECRET, raw) }, body: raw })
  return { status: res.status, body: (await res.json()) as any }
}
async function trialMember() {
  const r = await call('/api/provision/signup', { externalId: `own-${Date.now()}-${++n}`, email: `own${Date.now()}${n}@example.com`, name: 'Own Key', plan: 'member', status: 'trialing', workspaceName: `Own ${n}` })
  expect(r.status).toBe(200)
  const browser = new Client(t.app)
  const me = await browser.json('POST', '/api/auth/link', { token: /\/link\/([^?]+)/.exec(r.body.signIn.url)![1] })
  expect(me.status).toBe(200)
  return { ws: r.body.workspace.id as string, browser, userId: me.body.user.id as string }
}
const usage = (ws: string, metric: string, subject: string, amount: number, daysAgo = 0) =>
  ctx().db.insert(usageDaily).values({ workspaceId: ws, userId: '', day: new Date(Date.now() - daysAgo * DAY).toISOString().slice(0, 10), metric, subject, amount, updatedAt: Date.now() })
const plan = async (m: { ws: string; browser: Client }) => (await m.browser.json<OwnKeyPlan>('GET', `/api/ai/own-key?workspaceId=${m.ws}`)).body

describe('what a space used, and what it would cost (43)', () => {
  it('counts from the trial’s first day: the kinds of work, the videos, the cost, and the same work on each provider', async () => {
    const m = await trialMember()
    let p = await plan(m)
    expect(p).toMatchObject({ used: [], videos: 0, usedUsd: 0, canEdit: true, trial: { limitUsd: 10 } })
    expect(p.options.map((o) => [o.provider, o.hasKey, o.usd])).toEqual([['anthropic', false, 0], ['gemini', false, 0], ['openai', false, 0], ['openrouter', false, 0]])

    // a script and a drawn scene on the server's Claude: a million tokens in for each, and 100,000 more that didn't say
    await usage(m.ws, 'ai.input_tokens', 'anthropic-api|claude-opus-5', 2_100_000)
    await usage(m.ws, 'use.input', 'script', 1_000_000)
    await usage(m.ws, 'use.input', 'animation', 1_000_000)
    await usage(m.ws, 'use.count', 'script', 1)
    await usage(m.ws, 'use.count', 'animation', 6)
    // before the trial: not its use
    await usage(m.ws, 'use.count', 'writer', 9, 40)
    await usage(m.ws, 'ai.input_tokens', 'anthropic-api|claude-opus-5', 9_000_000, 40)
    const made = await m.browser.json('POST', '/api/projects', { workspaceId: m.ws, name: 'One video' })
    expect(made.status).toBe(200)
    const [proj] = await ctx().db.select().from(projects).where(eq(projects.workspaceId, m.ws)).limit(1)
    for (const id of ['a', 'b'])
      await ctx().db.insert(exportsTable).values({ id: `exp_own_${n}_${id}`, workspaceId: m.ws, projectId: proj!.id, assetId: `as_own_${n}${id}`, name: 'v', resolution: '1080p', fps: 30, format: 'mp4', createdAt: Date.now(), createdBy: m.userId, duration: 10, sizeBytes: 1 })

    p = await plan(m)
    expect(p.used).toEqual(['animation', 'script'])
    // two exports of one project are one video
    expect(p.videos).toBe(1)
    expect(p.usedUsd).toBeCloseTo(10.5)
    expect(p.ranOn).toBe('anthropic-api')
    const usd = Object.fromEntries(p.options.map((o) => [o.provider, o.usd]))
    // Claude: 1.1M at Opus’s $5 and 1M drawn at Fable’s $8; Gemini: 2.1M at $2
    expect(usd.anthropic).toBeCloseTo(13.5)
    expect(usd.gemini).toBeCloseTo(4.2)
  })

  it('real requests say what they were for, once; the Usage page doesn’t count them twice', async () => {
    const m = await trialMember()
    geminiModels = ['gemini-3.1-pro-preview']
    expect((await m.browser.json<AiKeyTestResult>('PUT', '/api/ai/keys/gemini', { workspaceId: m.ws, key: GEMINI_KEY })).body.ok).toBe(true)
    await m.browser.json('PUT', '/api/ai/settings', { workspaceId: m.ws, defaultProvider: 'gemini' })
    await (await getProvider(m.ws, 'writer')).write({ kind: 'headline', prompt: 'hi' }, () => undefined)
    await recordUse(m.ws, 'pictures')
    expect((await plan(m)).used.sort()).toEqual(['pictures', 'writer'])
    const u = (await m.browser.json<UsageSummary>('GET', `/api/usage?workspaceId=${m.ws}`)).body
    expect(u.ai).toMatchObject({ requests: 1, inputTokens: 100, outputTokens: 10 })
    expect(u.jobs.byKind.map((k) => k.kind)).not.toContain('writer')
  })

  it('a viewer or an outsider: members read it, nobody else; only an owner may try a key', async () => {
    const m = await trialMember()
    const other = await signup(t.app, 'stranger')
    expect((await other.client.json('GET', `/api/ai/own-key?workspaceId=${m.ws}`)).status).toBe(404)
    expect((await other.client.json('POST', '/api/ai/keys/gemini/check', { workspaceId: m.ws, use: 'script' })).status).toBe(404)
    expect((await new Client(t.app).json('GET', `/api/ai/own-key?workspaceId=${m.ws}`)).status).toBe(401)
  })
})

describe('trying the key on what the space uses (43)', () => {
  const check = async (m: { ws: string; browser: Client }, provider: string, use: string) => m.browser.json<KeyUseCheck>('POST', `/api/ai/keys/${provider}/check`, { workspaceId: m.ws, use })

  it('really does the four writing ones, looks up the media, and says what would stop; it isn’t the member’s use', async () => {
    const m = await trialMember()
    geminiModels = ['gemini-3.1-pro-preview', 'gemini-nano-banana-2.1']
    expect((await check(m, 'gemini', 'script')).status).toBe(404)
    await m.browser.json('PUT', '/api/ai/keys/gemini', { workspaceId: m.ws, key: GEMINI_KEY })
    for (const use of ['writer', 'script', 'assistant', 'animation']) expect((await check(m, 'gemini', use)).body, use).toMatchObject({ use, ok: true, tried: true })
    const before = geminiCalls
    expect((await check(m, 'gemini', 'pictures')).body).toMatchObject({ ok: true, tried: false })
    expect((await check(m, 'gemini', 'clips')).body).toMatchObject({ ok: false, detail: expect.stringMatching(/isn’t offered a model for AI video clips/) })
    expect(geminiCalls).toBe(before)
    expect((await plan(m)).used).toEqual([])

    failPictures = true
    const bad = (await check(m, 'gemini', 'animation')).body
    expect(bad).toMatchObject({ ok: false, tried: true })
    expect(JSON.stringify(bad)).not.toContain(GEMINI_KEY)
  })

  it('knows what a provider can’t do without asking it, and an answer of nothing isn’t a pass', async () => {
    const m = await trialMember()
    await m.browser.json('PUT', '/api/ai/keys/openai', { workspaceId: m.ws, key: OPENAI_KEY })
    expect((await check(m, 'openai', 'dubbing')).body).toEqual({ use: 'dubbing', ok: false, tried: false, detail: 'OpenAI doesn’t do this in Producer. A Google Gemini key does.' })
    expect((await check(m, 'openai', 'pictures')).body).toMatchObject({ ok: true, tried: false })
    expect((await check(m, 'openai', 'script')).body.ok).toBe(false)
    expect((await check(m, 'fal', 'clips')).status).toBe(400)
    expect((await check(m, 'openai', 'nonsense')).status).toBe(400)
  })
})

describe('the key takes over by itself (43)', () => {
  it('the trial’s AI first; the key once the trial is over, even when the server’s AI had been chosen by name', async () => {
    const m = await trialMember()
    ctx().config.openrouterKey = 'sk-or-v1-shared-own-000000000000'
    try {
      expect((await m.browser.json('PUT', '/api/ai/settings', { workspaceId: m.ws, defaultProvider: 'openrouter' })).status).toBe(200)
      geminiModels = ['gemini-3.1-pro-preview']
      await m.browser.json('PUT', '/api/ai/keys/openai', { workspaceId: m.ws, key: OPENAI_KEY })
      await m.browser.json('PUT', '/api/ai/keys/gemini', { workspaceId: m.ws, key: GEMINI_KEY })
      expect((await resolveProvider(m.ws, 'script')).provider.id).toBe('openrouter-api')
      await ctx().db.update(workspacePlans).set({ trialStartedAt: Date.now() - 15 * DAY }).where(eq(workspacePlans.workspaceId, m.ws))
      forgetPlan(m.ws)
      expect((await resolveProvider(m.ws, 'script')).provider.id).toBe('gemini')
      // with no key of its own it still says why
      await m.browser.json('DELETE', `/api/ai/keys/gemini?workspaceId=${m.ws}`)
      await m.browser.json('DELETE', `/api/ai/keys/openai?workspaceId=${m.ws}`)
      expect((await (await resolveProvider(m.ws, 'script')).provider.status()).detail).toMatch(/free trial ended/)
    } finally {
      ctx().config.openrouterKey = undefined
    }
  })
})
