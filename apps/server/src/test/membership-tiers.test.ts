// What each membership gets (roadmap step 29, the owner's answers of 17 Dec 2026): the same Producer at every tier; a
// 14-day free trial runs on the server's AI up to $10 (TRIAL_AI_USD), a paid membership on the member's own keys; a
// membership that ends leaves the space read-only for 30 days (open, watch, export, download), after which it is listed
// on Operator → Ended memberships for a person to delete. Nothing is deleted on its own.
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { ctx } from '../context'
import { auditLog, usageDaily, workspacePlans, workspaces } from '../db/schema'
import { getProvider } from '../ai/provider'
import { setOpenRouterFetch } from '../ai/openrouter'
import { resolveProvider } from '../ai/resolve'
import { agentOf, createAgentKey } from '../agents/keys'
import { builtinAiEnabled, withActor } from '../services/metering'
import { forgetPlan, serverAiSpend, signedHeaders } from '../services/membership'
import { forgetPlatformAi, setPlatformAi } from '../services/platform-ai'
import { removeKey, writeKey } from '../ai/store'
import { Client, setup, signup, type TestEnv } from './helpers'

const SECRET = 'test-provision-secret-0123456789abcdef-tiers'
const SHARED = 'sk-or-v1-shared-tiers-000000000000'
const DAY = 24 * 3600_000
let t: TestEnv
let n = 0
const ext = () => `tier-sub-${Date.now()}-${++n}`
const mail = () => `tier${Date.now()}${++n}@example.com`
const today = () => new Date().toISOString().slice(0, 10)

const sse = (chunks: unknown[]) => chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join('') + 'data: [DONE]\n\n'
function fakeFetch(url: string): Promise<Response> {
  if (url.endsWith('/models'))
    return Promise.resolve(Response.json({ data: [{ id: 'anthropic/claude-sonnet-5.5', name: 'Sonnet', created: 1790000000, pricing: { prompt: '0.000002', completion: '0.00001' }, architecture: { output_modalities: ['text'] }, supported_parameters: ['tools', 'response_format'] }] }))
  const chunks = [{ choices: [{ delta: { content: 'Hello' }, finish_reason: 'stop' }], usage: { prompt_tokens: 100, completion_tokens: 20, cost: 0.25 } }]
  return Promise.resolve(new Response(sse(chunks), { status: 200, headers: { 'content-type': 'text/event-stream' } }))
}

beforeAll(async () => {
  t = await setup()
  ctx().config.provisionSecret = SECRET
  ctx().config.membershipUrl = 'https://www.meyousocial.com/join/'
  ctx().config.operatorEmails = []
  setOpenRouterFetch(fakeFetch, { noWait: true })
})
afterEach(() => {
  ctx().config.openrouterKey = undefined
  ctx().config.trialAiUsd = 10
  ctx().config.operatorEmails = []
  forgetPlan()
})
afterAll(() => {
  ctx().config.provisionSecret = undefined
  setOpenRouterFetch(undefined)
  forgetPlatformAi()
})

async function call(method: string, path: string, body: unknown) {
  const raw = JSON.stringify(body)
  const res = await t.app.request(path, { method, headers: { 'content-type': 'application/json', ...signedHeaders(SECRET, raw) }, body: raw })
  const text = await res.text()
  return { status: res.status, body: text ? JSON.parse(text) : undefined }
}

/** A member from the website, signed in: their space, its membership id, a browser. */
async function member(status: string, plan = 'member') {
  const externalId = ext()
  const r = await call('POST', '/api/provision/signup', { externalId, email: mail(), name: 'Tier Member', plan, status, workspaceName: `Tier ${n}` })
  expect(r.status).toBe(200)
  const browser = new Client(t.app)
  const token = /\/link\/([^?]+)/.exec(r.body.signIn.url)![1]
  const me = await browser.json('POST', '/api/auth/link', { token })
  expect(me.status).toBe(200)
  return { ws: r.body.workspace.id as string, externalId, browser, userId: me.body.user.id as string }
}

const setStatus = (externalId: string, status: string) => call('PUT', `/api/provision/memberships/${externalId}`, { status })

/** The space uses OpenRouter, with the server's shared key (the server's AI). */
async function onSharedKey(m: { ws: string; browser: Client }) {
  ctx().config.openrouterKey = SHARED
  const r = await m.browser.json('PUT', '/api/ai/settings', { workspaceId: m.ws, defaultProvider: 'openrouter' })
  expect(r.status).toBe(200)
}

const spent = (ws: string, subject: string, metric: string, amount: number) =>
  ctx().db.insert(usageDaily).values({ workspaceId: ws, userId: '', day: today(), metric, subject, amount, updatedAt: Date.now() })

describe('a free trial', () => {
  it('runs on the server’s AI until it has used its $10, counting only the server’s keys; Usage shows it', async () => {
    const m = await member('trialing')
    expect(await builtinAiEnabled(m.ws)).toBe(true)
    await onSharedKey(m)
    let r = await resolveProvider(m.ws)
    expect(r.provider.id).toBe('openrouter-api')
    expect((await r.provider.status()).available).toBe(true)
    // a call is metered with what OpenRouter says it cost
    expect(await withActor(undefined, async () => (await getProvider(m.ws)).write({ kind: 'freeform', prompt: 'hi' } as never, () => undefined))).toBe('Hello')
    expect(await serverAiSpend(m.ws, 0)).toBeCloseTo(0.25, 5)

    // the space's own keys never count against the trial: $50 of its own Anthropic key
    await spent(m.ws, 'anthropic-key|claude-sonnet-5.5', 'ai.output_tokens', 5_000_000)
    expect(await serverAiSpend(m.ws, 0)).toBeCloseTo(0.25, 5)
    // the server's Claude key counts at its list price: 1M output tokens of Sonnet 5 = $10, so $10.25 in all
    await spent(m.ws, 'anthropic-api|claude-sonnet-5.5', 'ai.output_tokens', 1_000_000)
    expect(await serverAiSpend(m.ws, 0)).toBeCloseTo(10.25, 5)

    r = await resolveProvider(m.ws)
    const s = await r.provider.status()
    expect(s.available).toBe(false)
    expect(s.detail).toMatch(/free trial has used its \$10 of the server’s AI\. Add your own AI key in Settings → AI/)
    await expect(withActor(undefined, async () => (await getProvider(m.ws)).write({ kind: 'freeform', prompt: 'hi' } as never, () => undefined))).rejects.toThrow(/free trial has used its \$10/)

    const u = await m.browser.json('GET', `/api/usage?workspaceId=${m.ws}&days=30`)
    expect(u.status).toBe(200)
    expect(u.body.builtinAi).toMatchObject({ enabled: true, trial: { usedUsd: 10.25, limitUsd: 10 }, held: expect.stringMatching(/free trial has used its \$10/) })

    // a key of the space's own carries on past the limit, though nobody chose it (the space chose nothing)
    await m.browser.json('PUT', '/api/ai/settings', { workspaceId: m.ws, defaultProvider: null })
    await setPlatformAi({ defaultProvider: 'openrouter' }, 'test')
    expect((await (await resolveProvider(m.ws)).provider.status()).detail).toMatch(/free trial has used its \$10/)
    await writeKey(m.ws, 'gemini', 'AIza-own-key-of-the-space-0000000000')
    r = await resolveProvider(m.ws)
    expect(r.provider.id).toBe('gemini')
    expect(r.choice).toBe('gemini')
    await removeKey(m.ws, 'gemini')
    await setPlatformAi({ defaultProvider: 'anthropic' }, 'test')
    await m.browser.json('PUT', '/api/ai/settings', { workspaceId: m.ws, defaultProvider: 'openrouter' })

    // a larger limit on the server lets it carry on; 0 = no limit
    ctx().config.trialAiUsd = 20
    expect((await (await resolveProvider(m.ws)).provider.status()).available).toBe(true)
    ctx().config.trialAiUsd = 0
    expect((await (await resolveProvider(m.ws)).provider.status()).available).toBe(true)
  })

  it('counts from the day the trial began, and once paid the space runs on its own keys', async () => {
    const m = await member('trialing')
    const [row] = await ctx().db.select().from(workspacePlans).where(eq(workspacePlans.workspaceId, m.ws))
    expect(row.trialStartedAt).toBeGreaterThan(Date.now() - 60_000)
    expect(row.endedAt).toBeNull()
    // AI used before the trial began (the space existed before, its owner claimed the trial later) isn't the trial's
    await ctx().db.insert(usageDaily).values({ workspaceId: m.ws, userId: '', day: new Date(Date.now() - 3 * DAY).toISOString().slice(0, 10), metric: 'ai.cost_microusd', subject: 'openrouter-api|x/y', amount: 30_000_000, updatedAt: Date.now() })
    expect(await serverAiSpend(m.ws, row.trialStartedAt!)).toBe(0)

    await onSharedKey(m)
    expect(await setStatus(m.externalId, 'active')).toMatchObject({ status: 200, body: { membership: { status: 'active' } } })
    expect(await builtinAiEnabled(m.ws)).toBe(false)
    const s = await (await resolveProvider(m.ws)).provider.status()
    expect(s.available).toBe(false)
    expect(s.detail).toMatch(/runs on your own AI keys: add one in Settings → AI/)
    // the trial's start is kept: a second trial (the website's choice to send one) doesn't start a fresh $10
    await setStatus(m.externalId, 'trialing')
    expect((await ctx().db.select().from(workspacePlans).where(eq(workspacePlans.workspaceId, m.ws)))[0].trialStartedAt).toBe(row.trialStartedAt)
  })
})

describe('a paid membership', () => {
  it('uses its own keys; the Usage page says so and points to Settings → AI; an operator can still turn the server’s AI on for it', async () => {
    const m = await member('active', 'steward')
    expect(await builtinAiEnabled(m.ws)).toBe(false)
    await onSharedKey(m)
    // even a space that had it on before (a member before 17 Dec) no longer uses it
    await ctx().db.update(workspacePlans).set({ updatedAt: Date.now() }).where(eq(workspacePlans.workspaceId, m.ws))
    const { setBuiltinAi } = await import('../services/metering')
    await setBuiltinAi(m.ws, true, 'website')
    forgetPlan(m.ws)
    expect((await (await resolveProvider(m.ws)).provider.status()).available).toBe(false)
    const u = await m.browser.json('GET', `/api/usage?workspaceId=${m.ws}&days=30`)
    expect(u.body.builtinAi.held).toMatch(/own AI keys/)
    expect(u.body.builtinAi.trial).toBeUndefined()

    // an operator's yes holds, through the website's next change too
    const op = await signup(t.app, 'Olive Operator')
    ctx().config.operatorEmails = [op.email]
    const { memberships } = await import('../db/schema')
    await ctx().db.insert(memberships).values({ workspaceId: m.ws, userId: (await op.client.json('GET', '/api/auth/me')).body.user.id, role: 'owner', createdAt: Date.now() })
    expect((await op.client.json('PUT', '/api/usage/builtin-ai', { workspaceId: m.ws, enabled: true })).status).toBe(200)
    expect((await (await resolveProvider(m.ws)).provider.status()).available).toBe(true)
    await call('PUT', `/api/provision/memberships/${m.externalId}`, { plan: 'founder', status: 'active' })
    forgetPlan(m.ws)
    expect(await builtinAiEnabled(m.ws)).toBe(true)
    expect((await (await resolveProvider(m.ws)).provider.status()).available).toBe(true)
  })
})

describe('a membership that ends', () => {
  it('leaves the space read-only for 30 days: nothing changes, but it opens, exports and shares; renewing makes it a working space again', async () => {
    const m = await member('active')
    const p = (await m.browser.json('POST', '/api/projects', { workspaceId: m.ws, name: 'Keep me' })).body.summary
    expect(p?.id).toBeTruthy()
    const key = await createAgentKey({ workspaceId: m.ws, userId: m.userId, name: 'Claude', access: 'edit' })
    expect((await agentOf(key.secret))?.access).toBe('edit')

    await setStatus(m.externalId, 'cancelled')
    const [row] = await ctx().db.select().from(workspacePlans).where(eq(workspacePlans.workspaceId, m.ws))
    expect(row.endedAt).toBeGreaterThan(Date.now() - 60_000)
    // the space list says so, with the dates
    const me = await m.browser.json('GET', '/api/workspaces')
    const listed = me.body.find((w: { id: string }) => w.id === m.ws)
    expect(listed.readOnly).toEqual({ endedAt: row.endedAt, until: row.endedAt! + 30 * DAY })

    // nothing changes: a new project, a rename, an upload ticket
    const made = await m.browser.json('POST', '/api/projects', { workspaceId: m.ws, name: 'New' })
    expect(made.status).toBe(403)
    expect(made.body.error).toMatch(/membership ended on .*read-only until .*open, watch, export and download/)
    expect((await m.browser.json('PATCH', `/api/workspaces/${m.ws}`, { name: 'Renamed' })).status).toBe(403)
    // …and an AI app's key only reads
    expect((await agentOf(key.secret))?.access).toBe('read')

    // it opens, and an export gets past the door (this empty project is refused for being empty, not for the space)
    expect((await m.browser.json('GET', `/api/projects/${p.id}`)).status).toBe(200)
    const ex = await m.browser.json('POST', `/api/projects/${p.id}/export`, { format: 'mp4' })
    expect(ex.status).toBe(400)
    expect(ex.body.error).toMatch(/project is empty/)
    // the owner can still renew it
    expect((await m.browser.json('POST', `/api/workspaces/${m.ws}/membership/claim`)).status).toBe(200)

    // a second "ended" keeps the first date
    await setStatus(m.externalId, 'expired')
    expect((await ctx().db.select().from(workspacePlans).where(eq(workspacePlans.workspaceId, m.ws)))[0].endedAt).toBe(row.endedAt)

    // renewed: a working space, the end forgotten
    await setStatus(m.externalId, 'active')
    expect((await ctx().db.select().from(workspacePlans).where(eq(workspacePlans.workspaceId, m.ws)))[0].endedAt).toBeNull()
    expect((await m.browser.json('POST', '/api/projects', { workspaceId: m.ws, name: 'New' })).status).toBe(200)
    expect((await agentOf(key.secret))?.access).toBe('edit')
    expect((await m.browser.json('GET', '/api/workspaces')).body.find((w: { id: string }) => w.id === m.ws).readOnly).toBeUndefined()
  })

  it('after 30 days is listed on Operator → Ended memberships; a person deletes it by typing its name, never before', async () => {
    const m = await member('active', 'contributor')
    await setStatus(m.externalId, 'cancelled')
    const op = await signup(t.app, 'Olive Operator')
    // operators only
    expect((await m.browser.json('GET', '/api/operator/memberships')).status).toBe(404)
    ctx().config.operatorEmails = [op.email]

    let list = await op.client.json('GET', '/api/operator/memberships')
    expect(list.status).toBe(200)
    expect(list.body.readOnly.find((x: { workspaceId: string }) => x.workspaceId === m.ws)).toMatchObject({ plan: 'contributor', status: 'cancelled', owners: [expect.stringMatching(/@example\.com$/)] })
    expect(list.body.toDelete.find((x: { workspaceId: string }) => x.workspaceId === m.ws)).toBeUndefined()
    const name = (await ctx().db.select({ name: workspaces.name }).from(workspaces).where(eq(workspaces.id, m.ws)))[0].name
    // still in its 30 days: refused
    const early = await op.client.json('POST', `/api/operator/memberships/${m.ws}/delete`, { name })
    expect(early.status).toBe(409)
    expect(early.body.error).toMatch(/still in its 30 read-only days/)

    // 31 days on
    await ctx().db.update(workspacePlans).set({ endedAt: Date.now() - 31 * DAY }).where(eq(workspacePlans.workspaceId, m.ws))
    forgetPlan(m.ws)
    list = await op.client.json('GET', '/api/operator/memberships')
    expect(list.body.toDelete.find((x: { workspaceId: string }) => x.workspaceId === m.ws)).toBeTruthy()
    // the space says it is waiting to be deleted
    const tried = await m.browser.json('POST', '/api/projects', { workspaceId: m.ws, name: 'New' })
    expect(tried.body.error).toMatch(/30 read-only days are over and it is waiting to be deleted/)
    // nothing is deleted on its own, and a wrong name deletes nothing
    expect((await op.client.json('POST', `/api/operator/memberships/${m.ws}/delete`, { name: 'Something else' })).status).toBe(400)
    expect((await ctx().db.select().from(workspaces).where(eq(workspaces.id, m.ws))).length).toBe(1)
    // the owner, not an operator, gets nothing from this route
    ctx().config.operatorEmails = []
    expect((await m.browser.json('POST', `/api/operator/memberships/${m.ws}/delete`, { name })).status).toBe(404)
    ctx().config.operatorEmails = [op.email]

    const done = await op.client.json('POST', `/api/operator/memberships/${m.ws}/delete`, { name })
    expect(done.status).toBe(200)
    expect((await ctx().db.select().from(workspaces).where(eq(workspaces.id, m.ws))).length).toBe(0)
    expect((await ctx().db.select().from(workspacePlans).where(eq(workspacePlans.workspaceId, m.ws))).length).toBe(0)
    // it was the member's personal space: their account stays, with a new, empty one of the same name and no membership
    const left = (await m.browser.json('GET', '/api/workspaces')).body
    expect(left).toEqual([expect.objectContaining({ name, personal: true, role: 'owner' })])
    expect(left[0].readOnly).toBeUndefined()
    expect((await m.browser.json('GET', `/api/workspaces/${left[0].id}/membership`)).body.membership).toBeUndefined()
    const a = await ctx().db.select().from(auditLog).where(eq(auditLog.kind, 'operator.space.deleted'))
    expect(a.some((x) => x.workspaceId === m.ws)).toBe(true)
    // an active membership's space is never deleted from here
    const other = await member('active')
    const otherName = (await ctx().db.select({ name: workspaces.name }).from(workspaces).where(eq(workspaces.id, other.ws)))[0].name
    expect((await op.client.json('POST', `/api/operator/memberships/${other.ws}/delete`, { name: otherName })).status).toBe(409)
  })
})
