// "This isn't working" (roadmap step 42): what a member reports is kept as they saw it and emailed so a reply reaches
// them; ids that aren't theirs are dropped; and a project they share opens that project and nothing else of the space.
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { type AuditEntry, type Page, type Problem, type ProblemReport, uid } from '@producer/core'
import { ctx } from '../context'
import { assets, auditLog, jobs, problemReports, projects, rateWindows, users } from '../db/schema'
import { setMailTransport, type Mail } from '../mail'
import { markProblem, pruneProblems, unansweredProblems } from '../services/problems'
import { Client, setup, signup, type TestEnv } from './helpers'

let t: TestEnv
type Who = { client: Client; workspaceId: string; email: string }
let M: Who
let V: Who
let O: Who
let S: Who
const sent: Array<Mail & { replyTo?: string }> = []
const DAY = 24 * 3600_000

beforeAll(async () => {
  t = await setup()
  M = await signup(t.app, 'Mia Member')
  V = await signup(t.app, 'Vic Viewer')
  O = await signup(t.app, 'Olive Operator')
  S = await signup(t.app, 'Stranger')
  const inv = await M.client.json('POST', `/api/workspaces/${M.workspaceId}/invites`, { email: V.email, role: 'viewer' })
  await V.client.json('POST', `/api/invites/${inv.body.inviteUrl.split('/invite/')[1]}/accept`)
  // with mail on, an operator's address must be confirmed
  await ctx().db.update(users).set({ emailVerifiedAt: Date.now() }).where(eq(users.email, O.email))
})
beforeEach(async () => {
  for (const x of [problemReports, rateWindows, auditLog]) await ctx().db.delete(x)
  sent.length = 0
  ctx().config.mode = 'cloud'
  ctx().config.operatorEmails = [O.email]
  ctx().config.operatorMailTo = ['mailbox@example.com']
  ctx().config.publicUrl = 'https://producer.example'
  setMailTransport({ name: 'fake', send: async (m) => void sent.push(m) }, undefined, 'help@example.com')
})
afterAll(() => {
  setMailTransport(undefined)
  Object.assign(ctx().config, { mode: 'cloud', operatorEmails: [], operatorMailTo: [], publicUrl: undefined })
})

const report = (over: Partial<ProblemReport> = {}): ProblemReport => ({ text: 'The export stops.\nEvery time.', page: '/jobs', version: '0.11.0 (index-a)', app: 'web', browser: 'Chrome 141 on Windows', ...over })
const send = (c: Client, over: Partial<ProblemReport> = {}) => c.json('POST', '/api/problems', report(over))
const list = async () => (await O.client.json<Problem[]>('GET', '/api/operator/problems')).body
const clip = async (workspaceId: string) => {
  const id = uid('as')
  const now = Date.now()
  await ctx().db.insert(assets).values({ id, workspaceId, kind: 'video', name: 'Talk.mp4', mime: 'video/mp4', status: 'uploading', origin: 'upload', sourceKey: `x/${id}.mp4`, meta: {}, createdBy: 'u', createdAt: now, updatedAt: now } as never)
  return id
}
const project = async (who: Who, name: string, clipId?: string) => {
  const id = (await who.client.json('POST', '/api/projects', { workspaceId: who.workspaceId, name })).body.summary.id as string
  if (clipId) {
    const [p] = await ctx().db.select().from(projects).where(eq(projects.id, id))
    await ctx().db.update(projects).set({ doc: { ...p.doc, assets: { [clipId]: { id: clipId, kind: 'video', name: 'Talk.mp4' } } } as never }).where(eq(projects.id, id))
  }
  return id
}
/** What the media route says: the clip here has no files yet, so "not available yet" means it was let through. */
const media = async (c: Client, id: string) => ((await c.json('GET', `/api/media/${id}/proxy`)).body.error as string) ?? ''
const LET_THROUGH = /not available yet/

describe('a problem report', () => {
  it('is kept as it was shown and emailed to the operators’ mailbox, where a reply goes to the member', async () => {
    const jobId = uid('job')
    const now = Date.now()
    await ctx().db.insert(jobs).values({ id: jobId, kind: 'export.render', status: 'error', input: {}, workspaceId: M.workspaceId, userId: 'u', createdAt: now, updatedAt: now })
    const r = await send(M.client, { workspaceId: M.workspaceId, space: 'Something else', job: { id: jobId, what: 'Rendering export', error: 'It ran out of time.' } })
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    expect(r.body).toEqual({ id: expect.any(String), answerTo: M.email })
    const [p] = await list()
    // the space's name is the server's own
    expect(p).toMatchObject({ text: 'The export stops.\nEvery time.', space: expect.stringMatching(/Mia/), from: { name: 'Mia Member', email: M.email, confirmed: false }, job: { id: jobId, what: 'Rendering export', error: 'It ran out of time.' }, emailed: true })
    expect(p.openUntil).toBeUndefined()
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({ to: 'mailbox@example.com', replyTo: M.email, subject: 'Problem reported: The export stops. Every time.' })
    for (const x of ['The reason given: It ran out of time.', 'Page: /jobs', `From: Mia Member, ${M.email}`, 'isn’t confirmed', 'https://producer.example/operator?tab=problems']) expect(sent[0].text).toContain(x)
  })

  it('drops a job, a space and a project that aren’t theirs, and keeps the words', async () => {
    const theirs = await project(M, 'Secret')
    const jobId = uid('job')
    const now = Date.now()
    await ctx().db.insert(jobs).values({ id: jobId, kind: 'export.render', status: 'error', input: {}, workspaceId: M.workspaceId, userId: 'u', createdAt: now, updatedAt: now })
    const r = await send(S.client, { workspaceId: M.workspaceId, space: 'Mine', job: { id: jobId, what: 'Rendering export' }, openProjectId: theirs })
    expect(r.body).toEqual({ id: expect.any(String), answerTo: S.email, project: false })
    const [p] = await list()
    expect(p).toMatchObject({ space: 'Mine', job: { what: 'Rendering export' } })
    expect([p.workspaceId, p.job?.id, p.openUntil]).toEqual([undefined, undefined, undefined])
    // a viewer may report, and may not show the space's work to anybody
    expect((await send(V.client, { workspaceId: M.workspaceId, openProjectId: theirs })).body.project).toBe(false)
    expect((await O.client.json('GET', `/api/operator/problems/${p.id}/project`)).status).toBe(404)
  })

  it('needs somebody signed in and something said, takes nothing else, and ten an hour', async () => {
    expect((await send(new Client(t.app))).status).toBe(401)
    expect((await send(M.client, { text: '   ' })).status).toBe(400)
    expect((await send(M.client, { text: 'x'.repeat(4001) })).status).toBe(400)
    expect((await send(M.client, { recording: 'x' } as never)).status).toBe(400)
    // an address is cut down to its pattern whatever the browser sent
    await send(M.client, { page: '/r/secret-token' })
    expect((await list())[0].page).toBe('/r/…')
    for (let i = 0; i < 9; i++) expect((await send(M.client)).status).toBe(200)
    expect((await send(M.client)).status).toBe(429)
    expect((await send(V.client)).status).toBe(200)
  })

  it('is kept when no mail goes out, and is read by operators only', async () => {
    setMailTransport(null)
    expect((await send(M.client)).status).toBe(200)
    const [p] = await list()
    expect(p.emailed).toBe(false)
    for (const [method, path] of [['GET', ''], ['POST', `/${p.id}/answered`], ['GET', `/${p.id}/project`]] as const) expect((await M.client.json(method, `/api/operator/problems${path}`, method === 'POST' ? { answered: true } : undefined)).status).toBe(404)
  })

  it('counts as waiting until it is answered, and the answered go last', async () => {
    await send(M.client, { text: 'first' })
    await send(M.client, { text: 'second' })
    const second = (await list()).find((p) => p.text === 'second')!
    expect(await unansweredProblems()).toBe(2)
    const r = await O.client.json<Problem>('POST', `/api/operator/problems/${second.id}/answered`, { answered: true })
    expect(r.body.answeredAt).toBeGreaterThan(0)
    expect(await unansweredProblems()).toBe(1)
    expect((await list()).map((p) => p.text)).toEqual(['first', 'second'])
    expect((await O.client.json('POST', '/api/operator/problems/nope/answered', { answered: true })).status).toBe(404)
  })
})

describe('a project shared with a report', () => {
  it('opens that project and its clips to an operator, read-only, and nothing else of the space', async () => {
    const [used, other] = [await clip(M.workspaceId), await clip(M.workspaceId)]
    const shared = await project(M, 'Launch', used)
    const secret = await project(M, 'Secret', other)
    expect(await media(M.client, used)).toMatch(LET_THROUGH)
    expect(await media(O.client, used)).not.toMatch(LET_THROUGH)
    expect((await send(M.client, { workspaceId: M.workspaceId, openProjectId: shared })).body.project).toBe(true)
    const [p] = await list()
    expect(p.openUntil).toBeGreaterThan(Date.now() + 29 * DAY)
    expect(sent[0].text).toContain('They let you open the project')

    const got = await O.client.json('GET', `/api/operator/problems/${p.id}/project`)
    expect(got.body).toMatchObject({ name: 'Launch', project: { id: shared } })
    expect(await media(O.client, used)).toMatch(LET_THROUGH)
    expect(await media(O.client, other)).not.toMatch(LET_THROUGH)
    expect(await media(S.client, used)).not.toMatch(LET_THROUGH)
    // the app's own routes stay shut, to read or to change
    for (const id of [shared, secret]) expect((await O.client.json('GET', `/api/projects/${id}`)).status).toBe(404)
    expect((await O.client.json('PATCH', `/api/projects/${shared}`, { name: 'x' })).status).toBe(404)
    expect((await O.client.json('GET', `/api/projects?workspaceId=${M.workspaceId}`)).status).toBe(404)

    // the space's owner sees that it was shared, and each opening
    const log = (await M.client.json<Page<AuditEntry>>('GET', `/api/workspaces/${M.workspaceId}/audit`)).body.items
    expect(log.map((e) => [e.kind, e.actor?.email])).toEqual([['operator.problem.project', O.email], ['problem.project.shared', M.email]])

    // answered: shut, and marking it unanswered again doesn't open it
    await O.client.json('POST', `/api/operator/problems/${p.id}/answered`, { answered: true })
    await O.client.json('POST', `/api/operator/problems/${p.id}/answered`, { answered: false })
    expect((await O.client.json('GET', `/api/operator/problems/${p.id}/project`)).status).toBe(404)
    expect(await media(O.client, used)).not.toMatch(LET_THROUGH)
  })

  it('ends after 30 days, and when the project moves to another space', async () => {
    const used = await clip(M.workspaceId)
    const id = await project(M, 'Launch', used)
    await send(M.client, { openProjectId: id })
    const [p] = await list()
    await ctx().db.update(projects).set({ workspaceId: S.workspaceId }).where(eq(projects.id, id))
    expect((await O.client.json('GET', `/api/operator/problems/${p.id}/project`)).status).toBe(404)
    await ctx().db.update(projects).set({ workspaceId: M.workspaceId }).where(eq(projects.id, id))
    expect((await O.client.json('GET', `/api/operator/problems/${p.id}/project`)).status).toBe(200)
    await ctx().db.update(problemReports).set({ openUntil: Date.now() - 1 })
    expect((await O.client.json('GET', `/api/operator/problems/${p.id}/project`)).status).toBe(404)
    expect(await media(O.client, used)).not.toMatch(LET_THROUGH)
    expect((await list())[0].openUntil).toBeUndefined()
  })
})

describe('how long it is kept', () => {
  it('ninety days after the answer, a year whatever happened, and no longer than the account', async () => {
    const now = Date.now()
    for (const text of ['old answer', 'new answer', 'a year', 'waiting']) await send(M.client, { text })
    const by = new Map((await list()).map((p) => [p.text, p.id]))
    await markProblem(by.get('old answer')!, true, now - 91 * DAY)
    await markProblem(by.get('new answer')!, true, now - 89 * DAY)
    await ctx().db.update(problemReports).set({ at: now - 366 * DAY }).where(eq(problemReports.id, by.get('a year')!))
    expect(await pruneProblems(now)).toBe(2)
    expect((await list()).map((p) => p.text).sort()).toEqual(['new answer', 'waiting'])
    const gone = await signup(t.app, 'Gone')
    await send(gone.client, { text: 'goodbye', workspaceId: gone.workspaceId })
    await ctx().db.delete(users).where(eq(users.email, gone.email))
    expect((await list()).map((p) => p.text)).not.toContain('goodbye')
  })
})

describe('on a desktop', () => {
  it('says what to do when it isn’t linked, and may pass one on when it is', async () => {
    ctx().config.mode = 'desktop'
    const r = await send(M.client)
    expect(r.status).toBe(409)
    expect(r.body.error).toMatch(/isn’t linked to producerstudio\.app/)
    ctx().config.mode = 'cloud'
    expect(await list()).toEqual([])
    const { deviceMayUse } = await import('../auth')
    expect(deviceMayUse('POST', '/api/problems')).toBe(true)
    expect(deviceMayUse('GET', '/api/operator/problems')).toBe(false)
  })
})
