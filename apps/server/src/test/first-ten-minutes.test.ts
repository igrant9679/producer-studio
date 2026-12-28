// A trial member's first ten minutes (roadmap step 31): the trial in view on the space (31b) and its end on day 14,
// the notices a membership needs, each mailed once (31c), the sample recording (31a), trials counted apart on the
// Live site (31d), and the nightly rehearsal walking the same path as a new trial member (31e).
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { and, eq } from 'drizzle-orm'
import { SAMPLE_RECORDING_NAME, TRIAL_DAYS, trialLine, type AssetRecord, type OnboardingState, type UsageSummary, type Workspace } from '@producer/core'
import { ctx } from '../context'
import { exportsTable, membershipNotices, usageDaily, users, workspacePlans } from '../db/schema'
import { newId } from '../ids'
import { startWorker, stopWorker } from '../jobs/worker'
import { setMailTransport, type MailTransport } from '../mail'
import { forgetPlan, serverAiHold, signedHeaders } from '../services/membership'
import { sweepMembershipNotices } from '../services/notices'
import { liveSite } from '../services/liveSite'
import { walkTrial } from '../rehearsal/trial'
import { REHEARSAL_TRIAL_ID } from '../rehearsal/ids'
import { Client, setup, signup, type TestEnv } from './helpers'

const SECRET = 'test-provision-secret-0123456789abcdef-first10'
const DAY = 24 * 3600_000
let t: TestEnv
let n = 0
const today = () => new Date().toISOString().slice(0, 10)

type Sent = Parameters<MailTransport['send']>[0]
const sent: Sent[] = []
const fake: MailTransport = { name: 'fake', send: async (m) => void sent.push(m) }

beforeAll(async () => {
  t = await setup()
  ctx().config.provisionSecret = SECRET
  ctx().config.membershipUrl = 'https://www.meyousocial.com/join/'
  ctx().config.publicUrl = 'https://producer.example'
  ctx().config.trialPlaces = 0 // more than five trials here; the limit has its own file (trial-places.test.ts)
  setMailTransport(fake)
  startWorker({ concurrency: 2, heartbeatMs: 200, graceMs: 300 })
})
afterEach(() => {
  sent.length = 0
  forgetPlan()
})
afterAll(async () => {
  ctx().config.provisionSecret = undefined
  ctx().config.publicUrl = undefined
  setMailTransport(undefined)
  await stopWorker()
})

async function call(method: string, path: string, body: unknown) {
  const raw = JSON.stringify(body)
  const res = await t.app.request(path, { method, headers: { 'content-type': 'application/json', ...signedHeaders(SECRET, raw) }, body: raw })
  const text = await res.text()
  return { status: res.status, body: text ? JSON.parse(text) : undefined }
}

/** A member from the website, signed in. */
async function member(status = 'trialing') {
  const externalId = `first10-${Date.now()}-${++n}`
  const email = `first10-${Date.now()}-${n}@example.com`
  const r = await call('POST', '/api/provision/signup', { externalId, email, name: 'New Member', plan: 'member', status, workspaceName: `First ten ${n}` })
  expect(r.status).toBe(200)
  const browser = new Client(t.app)
  const token = /\/link\/([^?]+)/.exec(r.body.signIn.url)![1]
  expect((await browser.json('POST', '/api/auth/link', { token })).status).toBe(200)
  return { ws: r.body.workspace.id as string, externalId, email, browser }
}
const space = async (m: { ws: string; browser: Client }) => (await m.browser.json<Workspace[]>('GET', '/api/workspaces')).body.find((w) => w.id === m.ws)!
/** The trial began `days` ago. */
const trialBegan = (ws: string, days: number) => ctx().db.update(workspacePlans).set({ trialStartedAt: Date.now() - days * DAY }).where(eq(workspacePlans.workspaceId, ws))
/** The server's AI this space has used, in dollars (what OpenRouter said it cost). */
const spend = (ws: string, usd: number) =>
  ctx().db.insert(usageDaily).values({ workspaceId: ws, userId: '', day: today(), metric: 'ai.cost_microusd', subject: 'openrouter-api|anthropic/claude-sonnet-5.5', amount: Math.round(usd * 1e6), updatedAt: Date.now() })
const notices = async (ws: string) => (await ctx().db.select().from(membershipNotices).where(eq(membershipNotices.workspaceId, ws))).map((r) => r.key.split(':')[0]).sort()

describe('the trial in view (31b)', () => {
  it('the space carries its days and AI left, and Home’s line says so; near the end it says what happens next', async () => {
    const m = await member()
    let w = await space(m)
    expect(w.trial).toMatchObject({ usedUsd: 0, limitUsd: 10 })
    expect(w.trial!.endsAt - w.trial!.startedAt).toBe(TRIAL_DAYS * DAY)
    expect(trialLine(w.trial!)).toEqual({ stage: 'on', text: 'Free trial: 14 days and $10.00 of AI left' })

    await spend(m.ws, 3.6)
    await trialBegan(m.ws, 5)
    forgetPlan(m.ws)
    w = await space(m)
    expect(trialLine(w.trial!).text).toBe('Free trial: 9 days and $6.40 of AI left')

    await trialBegan(m.ws, 12)
    w = await space(m)
    const near = trialLine(w.trial!)
    expect(near.stage).toBe('near')
    expect(near.next).toMatch(/your membership carries on with your own AI key/)
    // Usage knows when it ends too
    const usage = (await m.browser.json<UsageSummary>('GET', `/api/usage?workspaceId=${m.ws}`)).body
    expect(usage.builtinAi.trial).toMatchObject({ endsAt: w.trial!.endsAt })

    // a paid membership has no trial line
    const paid = await member('active')
    expect((await space(paid)).trial).toBeUndefined()
  })

  it('on day 14 with no word from the website, the space stays but the server’s AI stops, until it says “active”', async () => {
    const m = await member()
    expect(await serverAiHold(m.ws)).toBeNull()
    await trialBegan(m.ws, 14.01)
    forgetPlan(m.ws)
    expect(await serverAiHold(m.ws)).toMatch(/^This space’s 14-day free trial ended on .+\. Add your own AI key in Settings → AI/)
    expect(trialLine((await space(m)).trial!).stage).toBe('ended')
    // still a working space: nothing read-only
    expect((await space(m)).readOnly).toBeUndefined()
    expect((await m.browser.json('POST', '/api/projects', { workspaceId: m.ws, name: 'Still mine' })).status).toBe(200)
    // the website says it's paid: own keys, as for any paid member; no trial line
    expect((await call('PUT', `/api/provision/memberships/${m.externalId}`, { status: 'active' })).status).toBe(200)
    expect((await space(m)).trial).toBeUndefined()
  })
})

describe('the notices (31c)', () => {
  it('a trial that has used four-fifths of its AI, or has three days left: its owner is mailed once each', async () => {
    const m = await member()
    await sweepMembershipNotices()
    expect(sent.filter((s) => s.to === m.email)).toHaveLength(0)

    await spend(m.ws, 8)
    await sweepMembershipNotices()
    const ai = sent.filter((s) => s.to === m.email)
    expect(ai.map((s) => s.subject)).toEqual(['Your Producer Studio free trial has used most of its AI'])
    expect(ai[0].text).toContain('has used $8.00 of its $10.00 of AI')
    expect(ai[0].text).toContain('https://producer.example/ai-key')
    expect(ai[0].text).toContain('https://www.meyousocial.com/join/')
    await sweepMembershipNotices()
    expect(sent.filter((s) => s.to === m.email)).toHaveLength(1)

    // 11½ days in (its start kept: a start moved is a new trial, with its own notices)
    await sweepMembershipNotices(Date.now() + 11.5 * DAY)
    const days = sent.filter((s) => s.to === m.email).slice(1)
    expect(days.map((s) => s.subject)).toEqual([expect.stringMatching(/^Your Producer Studio free trial ends on /)])
    expect(await notices(m.ws)).toEqual(['trial-ai', 'trial-days'])
  })

  it('a membership that ended: what read-only means and until when; seven days before it is listed, a warning; deleted, a confirmation', async () => {
    const m = await member('active')
    expect((await call('PUT', `/api/provision/memberships/${m.externalId}`, { status: 'cancelled' })).status).toBe(200)
    await sweepMembershipNotices()
    await sweepMembershipNotices()
    const ended = sent.filter((s) => s.to === m.email)
    expect(ended.map((s) => s.subject)).toEqual([`First ten ${n} is read-only: its membership ended`])
    expect(ended[0].text).toMatch(/so the space is read-only until \d+ \w+ \d{4}\./)
    expect(ended[0].text).toContain('opened, watched, exported and downloaded')

    // 24 days on: a week before it's listed for deletion
    await ctx().db.update(workspacePlans).set({ endedAt: Date.now() - 24 * DAY }).where(eq(workspacePlans.workspaceId, m.ws))
    forgetPlan(m.ws)
    await sweepMembershipNotices()
    const soon = sent.filter((s) => s.to === m.email).slice(1)
    expect(soon.map((s) => s.subject)).toEqual([expect.stringMatching(/ will be listed for deletion on /)])
    await sweepMembershipNotices()
    expect(sent.filter((s) => s.to === m.email)).toHaveLength(2)

    // past its 30 days, an operator deletes it: the owner is told
    await ctx().db.update(workspacePlans).set({ endedAt: Date.now() - 31 * DAY }).where(eq(workspacePlans.workspaceId, m.ws))
    forgetPlan(m.ws)
    const op = await signup(t.app, 'Operator')
    // with mail on, an operator's address must be confirmed
    await ctx().db.update(users).set({ emailVerifiedAt: Date.now() }).where(eq(users.email, op.email))
    ctx().config.operatorEmails = [op.email]
    try {
      const name = (await space(m)).name
      expect((await op.client.json('POST', `/api/operator/memberships/${m.ws}/delete`, { name })).status).toBe(200)
    } finally {
      ctx().config.operatorEmails = []
    }
    await new Promise((r) => setTimeout(r, 50))
    const gone = sent.filter((s) => s.to === m.email).slice(2)
    expect(gone.map((s) => s.subject)).toEqual([`First ten ${n} has been deleted`])
    expect(gone[0].text).toContain('Your Producer Studio account is still there, with a new, empty space')
  })

  it('a membership that ended long ago is told only what is still ahead of it', async () => {
    const m = await member('active')
    await call('PUT', `/api/provision/memberships/${m.externalId}`, { status: 'expired' })
    // the change itself looks for notices behind the answer, and tells them it ended today: that one first
    await vi.waitFor(() => expect(sent.filter((s) => s.to === m.email)).toHaveLength(1), 5_000)
    sent.length = 0
    await ctx().db.update(workspacePlans).set({ endedAt: Date.now() - 26 * DAY }).where(eq(workspacePlans.workspaceId, m.ws))
    forgetPlan(m.ws)
    await sweepMembershipNotices()
    expect(sent.filter((s) => s.to === m.email).map((s) => s.subject)).toEqual([expect.stringMatching(/ will be listed for deletion on /)])
  })

  it('nothing is sent or used up while mail is off, and a refused mail is tried again the next hour', async () => {
    const m = await member()
    await spend(m.ws, 9)
    setMailTransport(null)
    try {
      expect(await sweepMembershipNotices()).toBe(0)
      expect(await notices(m.ws)).toEqual([])
    } finally {
      setMailTransport(fake)
    }
    const refusing: MailTransport = { name: 'refusing', send: async () => Promise.reject(new Error('provider down')) }
    setMailTransport(refusing)
    try {
      await sweepMembershipNotices()
      expect(await notices(m.ws)).toEqual([])
    } finally {
      setMailTransport(fake)
    }
    await sweepMembershipNotices()
    expect(sent.filter((s) => s.to === m.email)).toHaveLength(1)
    expect(await notices(m.ws)).toEqual(['trial-ai'])
  })
})

describe('the sample recording (31a)', () => {
  it('a new member with nothing to hand gets a minute of a public-domain interview, once; viewers can’t add it', async () => {
    const m = await member()
    const home = (await m.browser.json<OnboardingState>('GET', `/api/workspaces/${m.ws}/onboarding`)).body
    expect(home).toMatchObject({ steps: { video: false, post: false }, sampleRecording: true })
    expect(home.sampleRecordingId).toBeUndefined()

    const added = await m.browser.json<AssetRecord>('POST', `/api/workspaces/${m.ws}/onboarding/sample-recording`, {})
    expect(added.status).toBe(200)
    expect(added.body.asset.name).toBe(SAMPLE_RECORDING_NAME)
    const again = await m.browser.json<AssetRecord>('POST', `/api/workspaces/${m.ws}/onboarding/sample-recording`, {})
    expect(again.body.asset.id).toBe(added.body.asset.id)
    expect((await m.browser.json<OnboardingState>('GET', `/api/workspaces/${m.ws}/onboarding`)).body.sampleRecordingId).toBe(added.body.asset.id)

    let a = added.body
    for (let i = 0; i < 120 && a.status !== 'ready' && a.status !== 'error'; i++) {
      await new Promise((r) => setTimeout(r, 500))
      a = (await m.browser.json<AssetRecord>('GET', `/api/assets/${a.asset.id}`)).body
    }
    expect(a.status).toBe('ready')
    expect(a.asset.duration).toBeCloseTo(61.5, 0)

    // in the bin: offered afresh
    await m.browser.json('DELETE', `/api/assets/${a.asset.id}`)
    expect((await m.browser.json<OnboardingState>('GET', `/api/workspaces/${m.ws}/onboarding`)).body.sampleRecordingId).toBeUndefined()

    const viewer = await signup(t.app, 'Viewer')
    const inv = await m.browser.json('POST', `/api/workspaces/${m.ws}/invites`, { email: viewer.email, role: 'viewer' })
    await viewer.client.json('POST', `/api/invites/${inv.body.inviteUrl.split('/invite/')[1]}/accept`)
    expect((await viewer.client.json('POST', `/api/workspaces/${m.ws}/onboarding/sample-recording`, {})).status).toBe(403)
  }, 90_000)
})

describe('trials on the Live site (31d)', () => {
  it('counts trials begun in the four weeks: a first video, a download, a send, and how long the first video took', async () => {
    const before = (await liveSite()).trials
    const a = await member()
    const b = await member()
    await member('active')
    // a's first video two hours in, then downloaded
    const userId = (await a.browser.json('GET', '/api/auth/me')).body.user.id as string
    const started = (await ctx().db.select({ s: workspacePlans.trialStartedAt }).from(workspacePlans).where(eq(workspacePlans.workspaceId, a.ws)))[0].s!
    await ctx().db.insert(exportsTable).values({ id: newId('ex'), projectId: 'p_x', workspaceId: a.ws, assetId: 'as_x', name: 'First', resolution: '1080p', fps: 30, format: 'mp4', sizeBytes: 1, duration: 1, createdBy: userId, createdAt: started + 2 * 3600_000 })
    await ctx().db.insert(usageDaily).values({ workspaceId: a.ws, userId, day: today(), metric: 'export.downloads', subject: '', amount: 1, updatedAt: Date.now() })
    const after = (await liveSite()).trials
    expect(after.started - before.started).toBe(2)
    expect(after.firstVideo - before.firstVideo).toBe(1)
    expect(after.downloaded - before.downloaded).toBe(1)
    expect(after.sent - before.sent).toBe(0)
    expect(after.medianToVideoMs).not.toBeNull()
    void b
  })
})

describe('the rehearsal’s trial member (31e)', () => {
  it('walks the path a new trial member takes, the same member every night, and tidies up', async () => {
    const trialsBefore = (await liveSite()).trials.started
    const first = await walkTrial()
    expect(first.filter((c) => !c.ok)).toEqual([])
    expect(first.map((c) => c.what)).toEqual([
      'Signed up as the website signs up a free trial',
      'Signed in with the website’s one-time link',
      'Home shows the trial: 14 days and all of its AI left',
      'Home offers the four ways in, with the sample recording',
      'The sample recording is ready',
      'It is a minute long',
      'Asking again gives the same one',
      'The server’s AI is on for the trial',
    ])
    expect(first[0].detail).toBe('a new account and space')
    // the next night: the same member, on day one of a trial again, even after a while
    const [plan] = await ctx().db.select().from(workspacePlans).where(eq(workspacePlans.externalId, REHEARSAL_TRIAL_ID))
    await ctx().db.update(workspacePlans).set({ trialStartedAt: Date.now() - 20 * DAY }).where(and(eq(workspacePlans.workspaceId, plan.workspaceId)))
    const second = await walkTrial()
    expect(second.filter((c) => !c.ok)).toEqual([])
    expect(second[0].detail).toBe('the same account and space as before')
    // not a trial on the Live site, and nothing mailed to it: near its end, its notice is passed over (nobody to
    // reach), not tried again every hour
    expect((await liveSite()).trials.started).toBe(trialsBefore)
    await ctx().db.update(workspacePlans).set({ trialStartedAt: Date.now() - 12 * DAY }).where(eq(workspacePlans.workspaceId, plan.workspaceId))
    forgetPlan(plan.workspaceId)
    await sweepMembershipNotices()
    expect(sent).toHaveLength(0)
    expect(await notices(plan.workspaceId)).toEqual(['trial-days'])
  }, 120_000)
})
