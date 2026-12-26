// Five free trials at a time, and the website's calls on Operator (roadmap step 40, the owner's answer of 26 Dec 2026:
// "Let's only allow 5 trials"). The next to sign up gets the account and space; only its AI and 14 days wait, first
// come first served. Every call the website makes is kept with its answer, a refused one with why.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { ctx } from '../context'
import { membershipNotices, websiteCalls, workspacePlans, workspaces } from '../db/schema'
import { REHEARSAL_TRIAL_ID } from '../rehearsal/ids'
import { forgetPlan, serverAiHold, signedHeaders, trialInfoOf } from '../services/membership'
import { sweepMembershipNotices } from '../services/notices'
import { fillPlaces, trialsView } from '../services/trials'
import { forgetOldCalls } from '../services/website-calls'
import { setMailTransport } from '../mail'
import { Client, setup, signup, type TestEnv } from './helpers'

const SECRET = 'test-provision-secret-0123456789abcdef-places'
const DAY = 86_400_000
let t: TestEnv
let n = 0

async function call(method: string, path: string, body: unknown, headers?: Record<string, string>) {
  const raw = JSON.stringify(body)
  const res = await t.app.request(path, { method, headers: { 'content-type': 'application/json', ...(headers ?? signedHeaders(SECRET, raw)) }, body: raw })
  const text = await res.text()
  return { status: res.status, body: text ? JSON.parse(text) : undefined }
}
const join = async (status = 'trialing', externalId = `place-${Date.now()}-${++n}`) => {
  const r = await call('POST', '/api/provision/signup', { externalId, email: `place${Date.now()}${++n}@example.com`, name: 'Place Member', plan: 'member', status, workspaceName: `Place ${n}` })
  expect(r.status).toBe(200)
  return { externalId, ws: r.body.workspace.id as string, waiting: r.body.membership.trialWaiting as boolean | undefined, url: r.body.signIn.url as string }
}
const setStatus = (id: string, status: string) => call('PUT', `/api/provision/memberships/${id}`, { status })
const plan = async (ws: string) => (await ctx().db.select().from(workspacePlans).where(eq(workspacePlans.workspaceId, ws)))[0]

beforeAll(async () => {
  t = await setup()
  ctx().config.provisionSecret = SECRET
})
beforeEach(async () => {
  ctx().config.trialPlaces = 2
  ctx().config.operatorEmails = []
  await ctx().db.delete(workspacePlans)
  await ctx().db.delete(websiteCalls)
  forgetPlan()
})
afterAll(() => {
  ctx().config.provisionSecret = undefined
  ctx().config.operatorEmails = []
  setMailTransport(undefined)
})

describe('trial places', () => {
  it('five by default', async () => {
    const { loadConfig } = await import('../config')
    expect(loadConfig({}).trialPlaces).toBe(5)
    expect(loadConfig({ TRIAL_PLACES: '0' }).trialPlaces).toBe(0)
  })

  it('past the limit the space is made and its trial waits; a payment opens the place to whoever waited longest', async () => {
    const [a, b, c] = [await join(), await join(), await join()]
    expect([a.waiting, b.waiting, c.waiting]).toEqual([false, false, true])
    const d = await join()
    expect(d.waiting).toBe(true)
    // the space is there and its member signs in; Home says why the AI waits
    const browser = new Client(t.app)
    expect((await browser.json('POST', '/api/auth/link', { token: /\/link\/([^?]+)/.exec(c.url)![1] })).status).toBe(200)
    const mine = (await browser.json('GET', '/api/workspaces')).body as Array<{ id: string; trial?: { waiting?: boolean } }>
    expect(mine.find((w) => w.id === c.ws)?.trial).toMatchObject({ waiting: true, usedUsd: 0 })
    expect(await serverAiHold(c.ws)).toMatch(/waiting for a place.*your own key/s)
    expect(await serverAiHold(a.ws)).toBeNull()
    // said again by the website: still waiting, still first
    const since = (await plan(c.ws)).trialWaitingSince
    expect((await setStatus(c.externalId, 'trialing')).body.membership.trialWaiting).toBe(true)
    expect((await plan(c.ws)).trialWaitingSince).toBe(since)

    expect((await setStatus(a.externalId, 'active')).status).toBe(200)
    const started = await plan(c.ws)
    expect(started.trialStartedAt).toBeGreaterThanOrEqual(since!)
    expect((await plan(d.ws)).trialStartedAt).toBeNull()
    expect(await serverAiHold(c.ws)).toBeNull()
    expect((await trialInfoOf(c.ws))?.waiting).toBeUndefined()
    // cancelled opens one too
    await setStatus(b.externalId, 'cancelled')
    expect((await plan(d.ws)).trialStartedAt).not.toBeNull()
  })

  it('a trial whose 14 days are over holds no place; a newcomer never passes someone waiting', async () => {
    const [a, , c] = [await join(), await join(), await join()]
    await ctx().db.update(workspacePlans).set({ trialStartedAt: Date.now() - 15 * DAY }).where(eq(workspacePlans.workspaceId, a.ws))
    const e = await join()
    expect(e.waiting).toBe(true)
    expect((await plan(c.ws)).trialStartedAt).not.toBeNull()
  })

  it('two at once share the last place between one of them; a deleted space holds none; 0 is no limit', async () => {
    await join()
    const both = await Promise.all([join(), join()])
    expect(both.filter((x) => x.waiting)).toHaveLength(1)
    const [on, off] = [both.find((x) => !x.waiting)!, both.find((x) => x.waiting)!]
    await ctx().db.delete(workspaces).where(eq(workspaces.id, on.ws))
    await fillPlaces()
    expect((await plan(off.ws)).trialStartedAt).not.toBeNull()
    ctx().config.trialPlaces = 0
    expect((await join()).waiting).toBe(false)
  })

  it('the nightly rehearsal’s trial never waits and holds no place; a paid sign-up needs none', async () => {
    await join()
    expect((await join('trialing', REHEARSAL_TRIAL_ID)).waiting).toBe(false)
    expect((await join()).waiting).toBe(false)
    expect((await trialsView()).taken).toBe(2)
    const paid = await join('active')
    expect(paid.waiting).toBeUndefined()
    expect((await plan(paid.ws)).trialWaitingSince).toBeNull()
  })

  it('the member and the operators are told, each once', async () => {
    const sent: Array<{ to: string; subject: string }> = []
    ctx().config.operatorEmails = ['boss@example.com']
    setMailTransport({ name: 'fake', send: async (m) => void sent.push({ to: m.to, subject: m.subject }) })
    const [a, , c] = [await join(), await join(), await join()]
    await sweepMembershipNotices()
    await sweepMembershipNotices()
    await new Promise((r) => setTimeout(r, 200))
    const of = (re: RegExp) => sent.filter((m) => re.test(m.subject))
    expect(of(/its free AI is waiting for a place/)).toHaveLength(1)
    expect(of(/free trial is waiting for a place$/).filter((m) => m.to === 'boss@example.com')).toHaveLength(1)
    await setStatus(a.externalId, 'active')
    await sweepMembershipNotices()
    await new Promise((r) => setTimeout(r, 200))
    expect(of(/free trial has started/)).toHaveLength(1)
    expect((await ctx().db.select().from(membershipNotices).where(eq(membershipNotices.workspaceId, c.ws))).map((r) => r.key.split(':')[0])).toContain('trial-started')
    setMailTransport(undefined)
  })
})

describe('Operator → Memberships', () => {
  const operator = async () => {
    const o = await signup(t.app)
    ctx().config.operatorEmails = [o.email.toLowerCase()]
    return o.client
  }

  it('shows places and who waits; an operator starts one past the limit; nobody else can', async () => {
    const [, , c] = [await join(), await join(), await join()]
    const stranger = await signup(t.app)
    expect((await stranger.client.json('GET', '/api/operator/memberships')).status).toBe(404)
    expect((await stranger.client.json('POST', `/api/operator/memberships/${c.ws}/start-trial`)).status).toBe(404)
    const op = await operator()
    const v = (await op.json('GET', '/api/operator/memberships')).body
    expect(v.trials).toMatchObject({ places: 2, taken: 2, waiting: 1 })
    expect(v.trials.trials[2]).toMatchObject({ workspaceId: c.ws, waitingSince: expect.any(Number) })
    const after = await op.json('POST', `/api/operator/memberships/${c.ws}/start-trial`)
    expect(after.body.trials).toMatchObject({ taken: 3, waiting: 0 })
    expect((await op.json('POST', `/api/operator/memberships/${c.ws}/start-trial`)).status).toBe(409)
    expect((await op.json('GET', '/api/operator/audit')).body.items[0].kind).toBe('operator.trial.started')
  })

  it('keeps every call with its answer, never an address, a link or the secret; junk adds one line', async () => {
    const a = await join()
    await call('POST', '/api/provision/ping', {})
    await call('PUT', '/api/provision/memberships/nobody-1', { status: 'active' })
    await call('POST', '/api/provision/signup', { externalId: 'x', email: 'not-an-address', name: 'X', plan: 'member' })
    for (let i = 0; i < 5; i++) await call('POST', '/api/provision/signup', { externalId: `junk-${i}`, email: 'victim@example.com', plan: 'member' }, { 'x-ps-timestamp': String(Math.floor(Date.now() / 1000)), 'x-ps-signature': `sha256=${'0'.repeat(64)}` })
    await call('POST', '/api/provision/elsewhere', {})
    const rows = await ctx().db.select().from(websiteCalls)
    const text = JSON.stringify(rows)
    expect(text).not.toMatch(/@|\/link\/|junk-|places/)
    const junk = rows.filter((r) => r.reason === 'Bad signature')
    expect(junk).toHaveLength(1)
    expect(junk[0].times).toBe(5)
    const calls = (await (await operator()).json('GET', '/api/operator/memberships')).body.calls as Array<{ kind: string; ok: boolean; reason?: string; externalId?: string; said?: string }>
    expect(calls).toHaveLength(6)
    expect(calls.find((c) => c.externalId === a.externalId)).toMatchObject({ kind: 'signup', ok: true, said: 'member, trialing' })
    expect(calls.find((c) => c.kind === 'test')).toMatchObject({ ok: true })
    expect(calls.find((c) => c.kind === 'change')).toMatchObject({ ok: false, externalId: 'nobody-1', reason: expect.stringMatching(/No membership/) })
    expect(calls.find((c) => /email/.test(c.reason ?? ''))).toMatchObject({ kind: 'signup', ok: false })
    expect(calls.find((c) => c.kind === 'other')).toMatchObject({ ok: false })
    // the rehearsal's own nightly sign-up isn't the website's
    await join('trialing', REHEARSAL_TRIAL_ID)
    expect(await ctx().db.select().from(websiteCalls)).toHaveLength(6)
    await forgetOldCalls(Date.now() + 31 * DAY)
    expect(await ctx().db.select().from(websiteCalls)).toHaveLength(0)
  })
})
