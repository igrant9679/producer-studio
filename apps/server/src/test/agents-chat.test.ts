// Finished videos in an AI chat (roadmap step 33): finish_videos exports, checks, links and shows each project, called
// again and again without doing anything twice; and the file ChatGPT's directory reads to know the site is ours.
import { AI_APPS_LINKS, AI_APPS_SECTIONS, shortLines, uid } from '@producer/core'
import { and, eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import { setAgentWait } from '../agents/common'
import { RENEW_MS } from '../agents/oauth'
import { agentTools } from '../agents/tools'
import { ctx } from '../context'
import { assets, exportsTable, jobs, projects, shareLinks, users } from '../db/schema'
import { getJob } from '../jobs/queue'
import { resetLimits } from '../limits'
import { type Client, setup, signup } from './helpers'

let app: Awaited<ReturnType<typeof setup>>['app']
let ws = ''
let ownerId = ''
let key = ''
let readKey = ''
let otherKey = ''

let n = 0
async function tool(name: string, args: Record<string, unknown> = {}, k = key) {
  const res = await app.request('/api/mcp', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${k}` }, body: JSON.stringify({ jsonrpc: '2.0', id: ++n, method: 'tools/call', params: { name, arguments: args } }) })
  const b = (await res.json()) as any // eslint-disable-line @typescript-eslint/no-explicit-any
  const text = b.result.content[0].text as string
  return { isError: !!b.result.isError, text, data: text.startsWith('{') ? JSON.parse(text) : undefined, content: b.result.content as Array<{ type: string; text?: string; data?: string; mimeType?: string }> }
}
const finish = async (projectIds: string[], more: Record<string, unknown> = {}) => (await tool('finish_videos', { projectIds, ...more })).data
const stands = (r: { videos: Array<{ stands: string }> }) => r.videos.map((v) => v.stands)

beforeAll(async () => {
  ;({ app } = await setup())
  const s = await signup(app, 'Ada')
  ws = s.workspaceId
  ownerId = (await ctx().db.select().from(users).where(eq(users.email, s.email)))[0].id
  const make = async (c: Client, w: string, access: string) => (await c.json('POST', `/api/agents/spaces/${w}/keys`, { name: 'Chat', access })).body.secret as string
  key = await make(s.client, ws, 'edit')
  readKey = await make(s.client, ws, 'read')
  const o = await signup(app, 'Bo')
  otherKey = await make(o.client, o.workspaceId, 'edit')
  ctx().config.limits.agentPerMinute = 10_000
  await resetLimits()
  setAgentWait(0)
}, 120_000)

/** Thirty lines, each six seconds of talk and a second's pause. */
function said() {
  const segments = Array.from({ length: 30 }, (_, i) => {
    const text = `This is the point number we make about launching ${String.fromCharCode(97 + (i % 26))}x.`
    const words = text.split(' ')
    return { start: i * 7, end: i * 7 + 6, text, words: words.map((w, k) => ({ w, start: i * 7 + (k * 6) / words.length, end: i * 7 + ((k + 1) * 6) / words.length })) }
  })
  return { language: 'en', engine: 'test', segments }
}

async function shorts(count: number): Promise<string[]> {
  const id = uid('as')
  const now = Date.now()
  await ctx().db.insert(assets).values({ id, workspaceId: ws, kind: 'video', name: 'Talk.mp4', mime: 'video/mp4', status: 'ready', origin: 'upload', sourceKey: `x/${id}.mp4`, meta: { duration: 210, hasAudio: true, width: 1920, height: 1080, transcript: said() }, createdBy: ownerId, createdAt: now, updatedAt: now } as never)
  expect(shortLines(said() as never)).toHaveLength(30)
  const r = await tool('make_shorts', { assetId: id, followSpeaker: false, moments: Array.from({ length: count }, (_, i) => ({ fromLine: i * 5, toLine: i * 5 + 3, title: `Short ${i + 1}` })) })
  expect(r.data.shorts, r.text).toHaveLength(count)
  return r.data.shorts.map((s: { projectId: string }) => s.projectId)
}

const jobsOf = async (kind: string, projectId: string) => (await ctx().db.select().from(jobs).where(and(eq(jobs.projectId, projectId), eq(jobs.kind, kind)))).sort((x, y) => y.createdAt - x.createdAt)

/** The project's newest export answered as the renderer does, its file with a picture. */
async function rendered(projectId: string) {
  const j = (await getJob((await jobsOf('export.render', projectId))[0].id))!
  const assetId = uid('as')
  const thumbKey = `ws/${assetId}/thumb.jpg`
  await ctx().storage.put(thumbKey, Buffer.from('picture'))
  const now = Date.now()
  await ctx().db.insert(assets).values({ id: assetId, workspaceId: ws, projectId, kind: 'video', name: 'out.mp4', mime: 'video/mp4', status: 'ready', origin: 'export', sourceKey: `x/${assetId}.mp4`, thumbKey, meta: { duration: 28 }, createdBy: ownerId, createdAt: now, updatedAt: now } as never)
  const id = uid('ex')
  await ctx().db.insert(exportsTable).values({ id, projectId, workspaceId: ws, assetId, jobId: j.id, name: 'x', resolution: '1080p', fps: 30, format: 'mp4', sizeBytes: 5 * 1024 * 1024, duration: 28, createdBy: ownerId, createdAt: now })
  await ctx().db.update(jobs).set({ status: 'done', result: { exportId: id } } as never).where(eq(jobs.id, j.id))
  return id
}
const checked = async (projectId: string) => {
  const [j] = await jobsOf('export.check', projectId)
  await ctx().db.update(jobs).set({ status: 'done', result: { findings: [], notes: [], joins: 0, request: {} } } as never).where(eq(jobs.id, j.id))
}

describe('finish_videos', () => {
  it('is a tool that reaches outside, and not one for a reading key', async () => {
    expect(agentTools('edit').find((t) => t.name === 'finish_videos')!.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false, openWorldHint: true })
    expect((await tool('finish_videos', {}, readKey)).text).toMatch(/only reads/)
  })

  it('exports, checks, links and shows each one, carrying on where it was', async () => {
    const ids = await shorts(2)
    expect(await finish(ids)).toMatchObject({ finished: false, next: expect.stringMatching(/again/), videos: [{ projectId: ids[0], stands: 'exporting' }, { projectId: ids[1], stands: 'exporting' }] })
    const [a] = await jobsOf('export.render', ids[0])
    expect(a).toMatchObject({ userId: ownerId, input: { preset: 'shorts', resolution: '1080p', format: 'mp4', name: 'Short 1' } })
    // asked again while they run: nothing new
    await finish([...ids, ids[0]])
    expect(await jobsOf('export.render', ids[0])).toHaveLength(1)

    const exA = await rendered(ids[0])
    expect(stands(await finish(ids))).toEqual(['checking', 'exporting'])
    await rendered(ids[1])
    await finish(ids)
    await checked(ids[0])
    const half = await tool('finish_videos', { projectIds: ids })
    expect(stands(half.data)).toEqual(['finished', 'checking'])
    // the pictures wait for the last answer
    expect(half.content).toHaveLength(1)
    await checked(ids[1])

    const done = await tool('finish_videos', { projectIds: ids })
    expect(done.data).toMatchObject({ finished: true, videos: [{ name: 'Short 1', stands: 'finished', exportId: exA, seconds: 28, megabytes: 5 }, { name: 'Short 2', stands: 'finished' }] })
    expect(done.data.next).toBeUndefined()
    const url = done.data.videos[0].reviewLink as string
    expect(url).toMatch(/^https?:\/\/[^/]+\/r\/[\w-]{20,}$/)
    expect(done.content.map((c) => c.type)).toEqual(['text', 'text', 'image', 'text', 'image'])
    expect(done.content[1].text).toContain('Short 1')
    expect(done.content[2]).toMatchObject({ mimeType: 'image/jpeg', data: Buffer.from('picture').toString('base64') })
    // once more: the same link, no second export, check or link
    expect((await finish(ids)).videos[0].reviewLink).toBe(url)
    const links = await ctx().db.select().from(shareLinks).where(eq(shareLinks.projectId, ids[0]))
    expect(links).toHaveLength(1)
    expect(links[0]).toMatchObject({ exportId: exA, askApproval: true })
    expect([(await jobsOf('export.render', ids[0])).length, (await jobsOf('export.check', ids[0])).length]).toEqual([1, 1])

    // changed since: exported again
    await new Promise((r) => setTimeout(r, 5))
    await ctx().db.update(projects).set({ updatedAt: Date.now() }).where(eq(projects.id, ids[0]))
    expect(stands(await finish([ids[0]]))).toEqual(['exporting'])
    expect(await jobsOf('export.render', ids[0])).toHaveLength(2)
  })

  it('makes no link when told not to, and finishes without a check that couldn’t be made', async () => {
    const ids = await shorts(1)
    const o = { reviewLinks: false }
    await finish(ids, o)
    await rendered(ids[0])
    await finish(ids, o)
    await ctx().db.update(jobs).set({ status: 'error', error: 'no' }).where(eq(jobs.id, (await jobsOf('export.check', ids[0]))[0].id))
    const r = await finish(ids, o)
    expect(r).toMatchObject({ finished: true, videos: [{ stands: 'finished', note: expect.stringMatching(/couldn’t be made/) }] })
    expect(r.videos[0].reviewLink).toBeUndefined()
    expect(await jobsOf('export.check', ids[0])).toHaveLength(1)
    expect(await ctx().db.select().from(shareLinks).where(eq(shareLinks.projectId, ids[0]))).toEqual([])
  })

  it('says when an export failed instead of trying for ever, and starts nothing when one of them isn’t here', async () => {
    const [id] = await shorts(1)
    await finish([id])
    await ctx().db.update(jobs).set({ status: 'error', error: 'It broke.' }).where(eq(jobs.id, (await jobsOf('export.render', id))[0].id))
    expect(await finish([id])).toMatchObject({ finished: false, videos: [{ stands: 'failed', why: expect.any(String), next: expect.stringMatching(/export_video/) }] })
    expect(await jobsOf('export.render', id)).toHaveLength(1)
    // started again by export_video: picked up from there
    await new Promise((r) => setTimeout(r, 5))
    await tool('export_video', { projectId: id })
    expect(stands(await finish([id]))).toEqual(['exporting'])
    const [fresh] = await shorts(1)
    expect((await tool('finish_videos', { projectIds: [fresh, 'p_nowhere'] })).text).toMatch(/No project p_nowhere/)
    expect((await tool('finish_videos', { projectIds: [fresh] }, otherKey)).text).toMatch(/No project/)
    expect(await jobsOf('export.render', fresh)).toHaveLength(0)
  })

  it('waits its turn when the space’s queue is full', async () => {
    const ids = await shorts(2)
    await ctx().db.update(jobs).set({ status: 'cancelled' }).where(and(eq(jobs.workspaceId, ws), eq(jobs.status, 'queued')))
    const limits = ctx().config.limits
    const was = limits.queuedJobsPerWorkspace
    limits.queuedJobsPerWorkspace = 1
    try {
      const r = await finish(ids)
      expect(stands(r)).toEqual(['exporting', 'waiting'])
      expect(r.next).toMatch(/again/)
    } finally {
      limits.queuedJobsPerWorkspace = was
    }
  })
})

describe('/ai-apps, the page the directories link to', () => {
  it('reads without an account or a script, with the site’s own address to connect to', async () => {
    const r = await app.request('/ai-apps')
    const html = await r.text()
    expect(r.status).toBe(200)
    expect(r.headers.get('content-type')).toMatch(/^text\/html/)
    expect(r.headers.get('content-security-policy')).toMatch(/default-src 'none'/)
    expect(html).toMatch(/https?:\/\/[^<"]+\/api\/mcp<\/code>/)
    for (const s of AI_APPS_SECTIONS) expect(html).toContain(`id="${s.id}"`)
    expect(html).toContain('<b>Add custom connector</b>')
    expect(html).toContain(AI_APPS_LINKS.privacy)
    expect(html).not.toMatch(/<script|\*\*/)
  })
  it('says of a connection only what is so', () => {
    const all = JSON.stringify(AI_APPS_SECTIONS)
    expect(all).toContain(`${RENEW_MS / 86_400_000} days`)
    // no tool deletes, invites, buys or changes settings
    expect(agentTools('edit').map((t) => t.name).filter((x) => /^(delete_(?!items)|invite|buy|remove_(project|media|recording|member))|settings/.test(x))).toEqual([])
  })
})

describe('ChatGPT’s directory proving the site is ours', () => {
  it('serves the token as it is, and nothing until it is set', async () => {
    expect((await app.request('/.well-known/openai-apps-challenge')).status).toBe(404)
    ctx().config.openaiAppsChallenge = 'tok-123'
    const r = await app.request('/.well-known/openai-apps-challenge')
    ctx().config.openaiAppsChallenge = undefined
    expect([r.status, await r.text()]).toEqual([200, 'tok-123'])
    expect(r.headers.get('content-type')).toMatch(/^text\/plain/)
  })
})
