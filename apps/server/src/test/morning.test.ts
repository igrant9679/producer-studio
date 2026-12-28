// The morning report (roadmap step 41): one email a day to the operators, once the night is over, from what the server
// kept; and Live site leaving out the rehearsal's own trial member.
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { uid, type LiveSite } from '@producer/core'
import { loadConfig } from '../config'
import { ctx } from '../context'
import { assets, jobs, membershipNotices, rehearsalNights, websiteCalls, workspacePlans } from '../db/schema'
import { setMailTransport, type Mail } from '../mail'
import { REHEARSAL_TRIAL_ID } from '../rehearsal/ids'
import { REHEARSAL_SPACE } from '../rehearsal/space'
import { paceLately } from '../services/hearing'
import { morningFacts, morningTick } from '../services/morning'
import { setup, signup, type Client, type TestEnv } from './helpers'

// npm and Google aren't asked here (packages.test.ts has those)
const found = vi.hoisted(() => ({ holes: undefined as import('@producer/core').PackageHole[] | undefined, behind: undefined as number | undefined }))
vi.mock('../services/packages', () => ({ checkPackages: async () => found.holes, chromeBehind: async () => found.behind }))

let t: TestEnv
type Who = { client: Client; workspaceId: string; email: string }
let M: Who
let O: Who
let R: Who
const sent: Mail[] = []
let refuse = false
const DAY = 86_400_000
const seven = Date.parse('2026-12-27T07:05:00-05:00')
const half = Date.parse('2026-12-27T08:31:00-05:00')

beforeAll(async () => {
  t = await setup()
  M = await signup(t.app, 'Mia Member')
  O = await signup(t.app, 'Otto Operator')
  R = await signup(t.app, 'Trial Rehearsal')
})
beforeEach(async () => {
  for (const x of [membershipNotices, rehearsalNights, jobs, websiteCalls, workspacePlans]) await ctx().db.delete(x)
  sent.length = 0
  refuse = false
  ctx().config.operatorEmails = [O.email]
  ctx().config.operatorMailTo = []
  ctx().config.publicUrl = 'https://producer.example'
  ctx().config.backups.on = false
  ctx().config.rehearsal = { on: true, hourUtc: 8, monthlyUsd: 30 }
  ctx().config.whisperCli = ctx().config.whisperCli || 'whisper-cli'
  ctx().config.whisperModel = ctx().config.whisperModel || 'model.bin'
  setMailTransport({
    name: 'fake',
    send: async (m) => {
      if (refuse) throw new Error('refused')
      sent.push(m)
    },
  })
})
afterAll(() => {
  setMailTransport(undefined)
  ctx().config.operatorEmails = []
  ctx().config.operatorMailTo = []
  ctx().config.publicUrl = undefined
})

const night = (status: string, day = '2026-12-27') =>
  ctx().db.insert(rehearsalNights).values({ id: uid('rh'), day, status, steps: [], score: null, usd: 1.5, startedBy: 'schedule', startedAt: seven - 4 * 3600_000, finishedAt: seven - 3 * 3600_000 })
const failedJob = (workspaceId: string, at: number, kind = 'export.render') =>
  ctx().db.insert(jobs).values({ id: uid('job'), kind, status: 'error', error: 'The clip “Secret” is missing', input: {}, workspaceId, userId: 'u', createdAt: at, updatedAt: at })
const plan = (workspaceId: string, externalId: string, createdAt: number) =>
  ctx().db.insert(workspacePlans).values({ workspaceId, source: 'meyousocial', externalId, plan: 'member', status: 'trialing', seats: null, email: 'someone@example.com', trialStartedAt: createdAt, trialWaitingSince: null, endedAt: null, createdAt, updatedAt: createdAt })

describe('the morning report', () => {
  it('goes out once, after 7:00 when the night is over, to the operators only', async () => {
    await night('passed')
    expect(await morningTick(seven - 10 * 60_000)).toBe(false)
    expect(await morningTick(seven)).toBe(true)
    expect(await morningTick(seven + 5 * 60_000)).toBe(false)
    expect(await morningTick(half)).toBe(false)
    expect(sent.map((m) => m.to)).toEqual([O.email])
    expect(sent[0].text).toMatch(/\/operator\?tab=rehearsal/)
    expect(await morningTick(seven + DAY)).toBe(false)
    expect(await morningTick(half + DAY)).toBe(true)
  })

  it('goes to OPERATOR_MAIL_TO instead when it is set, which makes nobody an operator', async () => {
    expect(loadConfig({ MODE: 'cloud', OPERATOR_EMAILS: 'a@x.y', OPERATOR_MAIL_TO: ' Info@X.y, two@x.y ' } as NodeJS.ProcessEnv)).toMatchObject({ operatorEmails: ['a@x.y'], operatorMailTo: ['info@x.y', 'two@x.y'] })
    ctx().config.operatorMailTo = [M.email]
    await night('passed')
    expect(await morningTick(seven)).toBe(true)
    expect(sent.map((m) => m.to)).toEqual([M.email])
    expect((await M.client.json('GET', '/api/operator/memberships')).status).toBe(404)
  })

  it('waits for last night’s backup too, and says when there is none', async () => {
    ctx().config.backups.on = true
    await night('passed')
    expect(await morningTick(seven)).toBe(false)
    expect(await morningTick(half)).toBe(true)
    expect(sent[0].subject).toBe('Producer needs you: last night’s backup wasn’t made')
  })

  it('waits for a night that is still going until 8:30, then says so', async () => {
    await night('running')
    expect(await morningTick(seven)).toBe(false)
    expect(await morningTick(half)).toBe(true)
    expect(sent[0].subject).toBe('Producer needs you: the rehearsal is still running')
  })

  it('is tried again when the mail was refused, and never sent while mail is off or nobody is an operator', async () => {
    refuse = true
    expect(await morningTick(half)).toBe(false)
    refuse = false
    expect(await morningTick(half + 5 * 60_000)).toBe(true)
    setMailTransport(null)
    expect(await morningTick(half + DAY)).toBe(false)
    ctx().config.operatorEmails = []
    expect(await morningTick(half + DAY)).toBe(false)
  })

  it('says when a package it runs has a serious published hole, and sends as usual when nobody could be asked', async () => {
    await night('passed')
    found.holes = [{ name: 'sharp', severity: 'high', title: 'A picture can run code', more: 0 }]
    found.behind = 6
    try {
      expect(await morningTick(half)).toBe(true)
    } finally {
      found.holes = found.behind = undefined
    }
    expect(sent[0].subject).toMatch(/1 package with a published security hole \(and /)
    expect(sent[0].text).toMatch(/sharp has a hole rated high: A picture can run code/)
    expect(sent[0].text).toMatch(/6 versions behind/)
    expect(await morningTick(half + DAY)).toBe(true)
    expect(sent[1].text).not.toMatch(/Security:/)
  })

  it('says when a recording took much longer to hear than they usually do, by its length', async () => {
    await night('passed')
    const heard = async (i: number, seconds: number, ms: number, at: number, input: Record<string, unknown> = {}, result?: Record<string, unknown>) => {
      const id = uid('as')
      await ctx().db.insert(assets).values({ id, workspaceId: M.workspaceId, kind: 'audio', status: 'ready', name: `Heard ${i}`, mime: 'audio/mp4', size: 1, sourceKey: `k${i}`, origin: 'upload', meta: { duration: seconds }, createdBy: 'u', createdAt: at, updatedAt: at })
      await ctx().db.insert(jobs).values({ id: uid('job'), kind: 'ai.transcribe', status: 'done', input: { assetId: id, ...input }, ...(result ? { result } : {}), runMs: ms, workspaceId: M.workspaceId, userId: 'u', createdAt: at, updatedAt: at })
    }
    for (const i of [1, 2, 3]) await heard(i, 600, 60_000, half - (4 + i) * DAY)
    // nothing was heard in this one: its words were kept
    await heard(4, 600, 50, half - 3 * DAY, { keep: true })
    await heard(5, 600, 400_000, half - 3600_000, {}, { cpu: { cores: 1.7, waited: 0.62, held: 0, machine: 0.97 } })
    expect((await morningFacts(half)).heard).toHaveLength(4)
    // what is told before the next one: from the quickest to the slowest of them
    expect(await paceLately(half)).toEqual({ from: 0.59, to: 3.92 })
    expect(await morningTick(half)).toBe(true)
    expect(sent[0].text).toMatch(/Slow to hear: 10 min of speech in “[^”]+” took 6 min 40 s, usually about 1 min \(kept waiting for the processor 62% of the time, the whole machine 97% busy\)\./)
  })

  it('says what happened since the last one: joins, failures and refusals, never an address, the rehearsal’s own left out', async () => {
    await night('passed')
    await morningTick(half - DAY)
    sent.length = 0
    await failedJob(M.workspaceId, half - 2 * DAY)
    await failedJob(M.workspaceId, half - 3600_000)
    await failedJob(REHEARSAL_SPACE, half - 3600_000)
    await plan(M.workspaceId, 'mysa-1', half - 3600_000)
    await plan(R.workspaceId, REHEARSAL_TRIAL_ID, half - 3600_000)
    await failedJob(R.workspaceId, half - 3600_000)
    const call = (status: number, kind: string) => ctx().db.insert(websiteCalls).values({ id: uid('wc'), at: half - 1000, kind, status, reason: 'x', externalId: null, said: null, times: 1 })
    await call(409, 'signup')
    await call(401, 'signup')
    await call(404, 'change')
    const f = await morningFacts(half)
    expect(f.failed).toHaveLength(1)
    expect(f.joined).toHaveLength(1)
    expect(f.refused).toBe(1)
    expect(await morningTick(half)).toBe(true)
    expect(sent[0].text).toMatch(/The export\. The clip “…” is missing/)
    expect(sent[0].text).toMatch(/1 of 5 trial places taken/)
    expect(sent[0].text).not.toMatch(/someone@example\.com|Secret/)
  })
})

describe('Live site', () => {
  it('leaves out the rehearsal’s trial member everywhere (41c)', async () => {
    // with mail on, an operator’s address must be confirmed first
    setMailTransport(null)
    const now = Date.now()
    await plan(R.workspaceId, REHEARSAL_TRIAL_ID, now)
    await failedJob(R.workspaceId, now, 'ai.recording.shorts')
    await failedJob(M.workspaceId, now, 'ai.recording.shorts')
    const live = (await O.client.json<LiveSite>('GET', '/api/operator/live')).body
    expect(live.groups.flatMap((g) => g.rows).find((r) => r.kind === 'ai.recording.shorts')?.weeks[0]?.started).toBe(1)
    await ctx().db.delete(jobs).where(eq(jobs.workspaceId, R.workspaceId))
  })
})
