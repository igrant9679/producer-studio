// What happens on the live site (roadmap step 25): only an operator reads it, it adds up what the server keeps, and it
// carries no content: no space names, titles, file names or the words a failure quoted.
import { eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import { uid, type LiveSite, type OperatorUserDetail } from '@producer/core'
import { ctx } from '../context'
import { assets, exportsTable, jobs, projects, shareLinks, spaceSettings, usageDaily, users, workspaces } from '../db/schema'
import { resetLimits } from '../limits'
import { type Client, setup, signup, type TestEnv } from './helpers'

let t: TestEnv
const DAY = 24 * 3600 * 1000
const now = Date.now()
const ago = (d: number) => now - d * DAY

let A: { client: Client; workspaceId: string; email: string }
let B: { client: Client; workspaceId: string; email: string }

async function job(o: { ws: string; kind: string; status: string; at: number; error?: string; runMs?: number; waitMs?: number }) {
  const id = uid('job')
  await ctx().db.insert(jobs).values({
    id,
    kind: o.kind,
    status: o.status,
    input: { secret: 'Quarterly plan for Acme' },
    workspaceId: o.ws,
    userId: 'u',
    createdAt: o.at,
    updatedAt: o.at + 1000,
    startedAt: o.at + (o.waitMs ?? 0),
    waitMs: o.waitMs ?? 0,
    runMs: o.runMs ?? 1000,
    ...(o.error ? { error: o.error } : {}),
  })
  return id
}

async function project(ws: string, name: string, at: number) {
  const id = uid('p')
  await ctx().db.insert(projects).values({ id, workspaceId: ws, name, doc: {} as never, width: 1920, height: 1080, createdBy: 'u', createdAt: at, updatedAt: at })
  return id
}

beforeAll(async () => {
  t = await setup()
  ctx().config.operatorEmails = []
  A = await signup(t.app, 'Ada Active')
  B = await signup(t.app, 'Bo Browser')
  await ctx().db.update(workspaces).set({ name: 'Secret Space Name' }).where(eq(workspaces.id, A.workspaceId))
  // Ada uploaded a 90 s recording, made a video, exported it twice (one failed) and shared it
  await ctx().db.insert(assets).values({ id: uid('as'), workspaceId: A.workspaceId, kind: 'video', name: 'Board meeting.mp4', mime: 'video/mp4', status: 'ready', origin: 'upload', sourceKey: 'k', meta: { duration: 90 }, createdBy: 'u', createdAt: ago(1), updatedAt: ago(1) })
  const p = await project(A.workspaceId, 'Launch talk', ago(1))
  const ex = await job({ ws: A.workspaceId, kind: 'export.render', status: 'done', at: ago(1), runMs: 45_000, waitMs: 2_000 })
  await ctx().db.insert(exportsTable).values({ id: uid('ex'), projectId: p, workspaceId: A.workspaceId, assetId: 'a', jobId: ex, name: 'Launch talk', resolution: '1080p', fps: 30, format: 'mp4', sizeBytes: 1, duration: 30, createdBy: 'u', createdAt: ago(1) })
  await job({ ws: A.workspaceId, kind: 'export.render', status: 'error', at: ago(2), error: 'Couldn’t export “Launch talk”: a clip is missing', waitMs: 90_000 })
  await ctx().db.insert(shareLinks).values({ token: uid('sh'), projectId: p, createdBy: 'u', createdAt: ago(1) })
  // Bo's space came with a sample project (as every new space does on the live site): it isn't Bo starting a video
  const sample = await project(B.workspaceId, 'Sample project', ago(0))
  await ctx().db.insert(spaceSettings).values({ workspaceId: B.workspaceId, doc: { sampleProjectId: sample }, updatedAt: now }).onConflictDoUpdate({ target: spaceSettings.workspaceId, set: { doc: { sampleProjectId: sample } } })
  // Bo only ran the shorts picker, last week
  await job({ ws: B.workspaceId, kind: 'ai.recording.shorts', status: 'done', at: ago(9) })
  // an old job is outside the four weeks
  await job({ ws: B.workspaceId, kind: 'export.render', status: 'done', at: ago(29) })
  await ctx().db.insert(usageDaily).values({ workspaceId: A.workspaceId, userId: 'u', day: new Date(ago(1)).toISOString().slice(0, 10), metric: 'clip.count', subject: 'gemini|veo', amount: 3, updatedAt: now })
})

async function operator() {
  const O = await signup(t.app, 'Olive Operator')
  ctx().config.operatorEmails = [O.email]
  return O
}

describe('the Live site tab', () => {
  it('is there only for an operator', async () => {
    ctx().config.operatorEmails = []
    expect((await A.client.json('GET', '/api/operator/live')).status).toBe(404)
  })

  it('adds up uploads, jobs, exports, waits and where new spaces stop', async () => {
    const O = await operator()
    const r = await O.client.json<LiveSite>('GET', '/api/operator/live')
    expect(r.status).toBe(200)
    const s = r.body
    expect(s.weeks).toHaveLength(4)
    expect(s.uploads[0]).toMatchObject({ files: 1, spaces: 1, seconds: 90, unmeasured: 0 })
    const exp = s.groups.find((g) => g.id === 'export')!.rows.find((x) => x.kind === 'export.render')!
    expect(exp.weeks[0]).toMatchObject({ started: 2, finished: 1, failed: 1, spaces: 1 })
    expect(exp.weeks[3]!.started).toBe(0)
    expect(exp.failures).toEqual([expect.objectContaining({ reason: 'Couldn’t export “…”: a clip is missing', count: 1 })])
    const shorts = s.groups.find((g) => g.id === 'edit')!.rows.find((x) => x.kind === 'ai.recording.shorts')!
    expect(shorts.weeks[1]).toMatchObject({ started: 1, finished: 1, spaces: 1 })
    expect(s.exportTimes.find((x) => x.id === 'short')).toMatchObject({ count: 1, medianMs: 45_000, slowestMs: 45_000, medianRatio: 1.5 })
    expect(s.waits[0]).toMatchObject({ jobs: 2, slowestMs: 90_000, overMinute: 1 })
    expect(s.clips[0]).toEqual({ clips: 3, spaces: 1 })
    expect(s.activeSpaces[0]).toBe(1)
    expect(s.keptDays).toBeGreaterThan(0)
    // the spaces made just now: Ada's, Bo's and the operator's; each came with a sample project, which isn't starting a video
    expect(s.funnel.spaces).toBe(3)
    expect(Object.fromEntries(s.funnel.steps.map((x) => [x.id, x.count]))).toEqual({ uploaded: 1, project: 1, exported: 1, shared: 1 })
  })

  it('holds no content: no space names, titles, file names, job input or quoted words', async () => {
    const O = await operator()
    const text = JSON.stringify((await O.client.json('GET', '/api/operator/live')).body)
    for (const s of ['Secret Space Name', 'Launch talk', 'Board meeting', 'Acme', A.workspaceId, B.workspaceId, A.email]) expect(text).not.toContain(s)
  })

  it('shows each space’s last week on the person page, as counts', async () => {
    const O = await operator()
    const [ada] = await ctx().db.select().from(users).where(eq(users.email, A.email))
    const d = (await O.client.json<OperatorUserDetail>('GET', `/api/operator/users/${ada!.id}`)).body
    expect(d.memberships.find((m) => m.workspaceId === A.workspaceId)!.week).toEqual({ jobs: 2, failed: 1, exports: 1 })
  })

  it('counts the tools an AI app calls, by name only', async () => {
    resetLimits()
    const key = (await A.client.json('POST', `/api/agents/spaces/${A.workspaceId}/keys`, { name: 'Laptop', access: 'read' })).body.secret as string
    const call = (name: string) =>
      t.app.request('/api/mcp', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: {} } }) })
    expect((await call('list_projects')).status).toBe(200)
    await call('list_projects')
    await new Promise((r) => setTimeout(r, 50))
    const rows = await ctx().db.select().from(usageDaily).where(eq(usageDaily.metric, 'agent.calls'))
    expect(rows.map((r) => [r.workspaceId, r.subject, r.amount])).toEqual([[A.workspaceId, 'list_projects', 2]])
    const O = await operator()
    const s = (await O.client.json<LiveSite>('GET', '/api/operator/live')).body
    expect(s.agents.connected).toBe(1)
    expect(s.agents.weeks[0]).toEqual({ calls: 2, spaces: 1 })
  })
})
