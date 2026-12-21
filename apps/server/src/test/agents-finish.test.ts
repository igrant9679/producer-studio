// What an agent does once something is ready (roadmap step 13b): shorts from the moments it picks by line number,
// exports and how they are going, a link to share, the words to post (checked by code), and Send to Publisher.
import { beforeAll, describe, expect, it } from 'vitest'
import { postProblems, shortLines, uid, type PostWords, type Project } from '@producer/core'
import { and, eq } from 'drizzle-orm'
import { setAgentWait } from '../agents/common'
import { pickMoments } from '../agents/finish'
import { agentTools } from '../agents/tools'
import { ctx } from '../context'
import { assets, exportsTable, jobs, projects, publisherLinks, shareLinks, users } from '../db/schema'
import { getJob } from '../jobs/queue'
import { resetLimits } from '../limits'
import { type Client, setup, signup } from './helpers'

let app: Awaited<ReturnType<typeof setup>>['app']
let owner: Client
let ws = ''
let ownerId = ''
let key = ''
let readKey = ''
let other: { ws: string; key: string }

let n = 0
async function tool(name: string, args: Record<string, unknown> = {}, k = key) {
  const res = await app.request('/api/mcp', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${k}` }, body: JSON.stringify({ jsonrpc: '2.0', id: ++n, method: 'tools/call', params: { name, arguments: args } }) })
  const b = (await res.json()) as any // eslint-disable-line @typescript-eslint/no-explicit-any
  const text = b.result.content[0].text as string
  let data: any // eslint-disable-line @typescript-eslint/no-explicit-any
  try {
    data = JSON.parse(text)
  } catch {
    data = undefined
  }
  return { isError: !!b.result.isError, text, data }
}

/** Thirty lines, each six seconds of talk and a second's pause; line 4 says a number. */
function transcript() {
  return {
    language: 'en',
    engine: 'test',
    segments: Array.from({ length: 30 }, (_, i) => {
      const said = i === 4 ? 'We asked forty teams why their launch had stalled completely there.' : `This is the point number we make about launching things properly ${String.fromCharCode(97 + (i % 26))}x.`
      const ws_ = said.split(' ')
      const start = i * 7
      return { start, end: start + 6, text: said, words: ws_.map((w, k) => ({ w, start: start + (k * 6) / ws_.length, end: start + ((k + 1) * 6) / ws_.length })) }
    }),
  }
}

async function addAsset(o: { workspaceId?: string; kind?: string; name?: string; origin?: string; said?: boolean } = {}): Promise<string> {
  const id = uid('as')
  const at = Date.now()
  await ctx()
    .db.insert(assets)
    .values({ id, workspaceId: o.workspaceId ?? ws, kind: o.kind ?? 'video', name: o.name ?? 'Talk.mp4', mime: 'video/mp4', status: 'ready', origin: o.origin ?? 'upload', sourceKey: `x/${id}.mp4`, meta: { duration: 210, hasAudio: true, width: 1920, height: 1080, transcript: o.said === false ? { segments: [] } : transcript() }, createdBy: ownerId, createdAt: at, updatedAt: at } as never)
  return id
}

async function addExport(o: { workspaceId?: string; projectId?: string; format?: string; sizeBytes?: number; duration?: number; said?: boolean } = {}) {
  const workspaceId = o.workspaceId ?? ws
  const projectId = o.projectId ?? (await owner.json<{ project: { id: string } }>('POST', '/api/projects', { workspaceId, name: 'Launch talk', width: 1920, height: 1080 })).body.project.id
  const assetId = await addAsset({ workspaceId, origin: 'export', name: 'export.mp4', said: o.said })
  const id = uid('ex')
  await ctx().db.insert(exportsTable).values({ id, projectId, workspaceId, assetId, jobId: null, name: 'Launch talk', resolution: '1080p', fps: 30, format: o.format ?? 'mp4', sizeBytes: o.sizeBytes ?? 5_000_000, duration: o.duration ?? 210, createdBy: ownerId, createdAt: Date.now() })
  return { id, projectId, assetId }
}
const exportRow = async (id: string) => (await ctx().db.select().from(exportsTable).where(eq(exportsTable.id, id)))[0]
const jobsOf = (kind: string) => ctx().db.select().from(jobs).where(and(eq(jobs.workspaceId, ws), eq(jobs.kind, kind)))
const projectDoc = async (id: string) => (await ctx().db.select().from(projects).where(eq(projects.id, id)))[0]

const WORDS = {
  titles: [{ text: 'Why forty launches stalled', line: 4 }, { text: 'What nobody says about launching', line: 2 }],
  description: 'What forty teams told us about launching.\n\nAnd what to do about it. #launch #startups',
  chapters: [{ line: 0, title: 'The point' }, { line: 4, title: 'Forty teams' }, { line: 12, title: 'What to do' }],
  hashtags: ['product'],
  captions: { tiktok: 'Forty teams, one mistake.', linkedin: 'We asked forty teams.' },
}

beforeAll(async () => {
  ;({ app } = await setup())
  const s = await signup(app, 'Ada')
  owner = s.client
  ws = s.workspaceId
  ownerId = (await ctx().db.select().from(users).where(eq(users.email, s.email)))[0].id
  const make = async (c: Client, w: string, access: string) => (await c.json('POST', `/api/agents/spaces/${w}/keys`, { name: 'Laptop', access })).body.secret as string
  key = await make(owner, ws, 'edit')
  readKey = await make(owner, ws, 'read')
  const o = await signup(app, 'Bo')
  other = { ws: o.workspaceId, key: await make(o.client, o.workspaceId, 'edit') }
  ctx().config.limits.agentPerMinute = 10_000
  await resetLimits()
  setAgentWait(0)
})

describe('the tools offered', () => {
  it('a reading key sees exports and words, and can’t make, share or send', async () => {
    const reads = agentTools('read').map((t) => t.name)
    expect(reads).toEqual(expect.arrayContaining(['list_exports', 'get_post', 'get_results']))
    for (const name of ['make_shorts', 'export_video', 'share_export', 'write_post', 'send_to_publisher']) {
      expect(reads).not.toContain(name)
      expect((await tool(name, {}, readKey)).text).toMatch(/only reads/)
    }
    const all = new Map(agentTools('edit').map((t) => [t.name, t]))
    expect(all.get('share_export')!.annotations).toMatchObject({ readOnlyHint: false, openWorldHint: true })
    expect(all.get('send_to_publisher')!.annotations).toMatchObject({ openWorldHint: true, destructiveHint: true })
    expect(all.get('make_shorts')!.annotations).toMatchObject({ readOnlyHint: false, openWorldHint: false })
    expect(all.get('list_exports')!.annotations).toMatchObject({ readOnlyHint: true })
  })
})

describe('make_shorts', () => {
  const lines = () => shortLines(transcript() as never)

  it('code says what it changed and what it left out', () => {
    const { moments, notes } = pickMoments(lines(), [
      { fromLine: 4, toLine: 7, title: 'Good' },
      { fromLine: 6, toLine: 9, title: 'Over it' },
      { fromLine: 12, toLine: 12, title: 'Short' },
      { fromLine: 900, toLine: 901, title: 'Nowhere' },
    ])
    expect(moments.map((m) => m.title)).toEqual(['Good', 'Short'])
    expect(moments[0]).toMatchObject({ fromLine: 4, toLine: 7 })
    expect(moments[1].end - moments[1].start).toBeGreaterThanOrEqual(15)
    expect(notes).toHaveLength(3)
    expect(notes[0]).toMatch(/“Over it”.*left out/)
    expect(notes[1]).toMatch(/“Short” is lines 12–1[34]/)
    expect(notes[2]).toMatch(/“Nowhere”.*left out/)
  })

  it('makes a 9:16 project for each moment, cut to it, captioned, with its hook', async () => {
    const rec = await addAsset()
    const r = await tool('make_shorts', { assetId: rec, followSpeaker: false, moments: [{ fromLine: 4, toLine: 7, title: 'Forty teams', hook: 'Nobody says this' }, { fromLine: 10, toLine: 13, title: 'Second' }] })
    expect(r.isError, r.text).toBe(false)
    expect(r.data.shorts).toHaveLength(2)
    expect(r.data.shorts[0]).toMatchObject({ name: 'Forty teams', lines: [4, 7] })
    expect(r.data.shorts[0].url).toContain(`/edit/${r.data.shorts[0].projectId}`)
    const row = await projectDoc(r.data.shorts[0].projectId)
    expect(row).toMatchObject({ workspaceId: ws, createdBy: ownerId, width: 1080, height: 1920 })
    const items = (row.doc as Project).tracks.flatMap((t) => t.items)
    const clips = items.filter((x) => x.type === 'video')
    expect(clips.length).toBeGreaterThan(0)
    for (const c of clips) expect((c as { in: number }).in).toBeGreaterThanOrEqual(27.9)
    expect(items.some((x) => x.type === 'caption')).toBe(true)
    expect(items.find((x) => x.name === 'Hook')).toMatchObject({ text: 'Nobody says this' })
    // what the options turn off
    const plain = await tool('make_shorts', { assetId: rec, followSpeaker: false, captions: false, showHook: false, moments: [{ fromLine: 4, toLine: 7, title: 'Plain' }] })
    const pi = ((await projectDoc(plain.data.shorts[0].projectId)).doc as Project).tracks.flatMap((t) => t.items)
    expect(pi.some((x) => x.type === 'caption' || x.name === 'Hook')).toBe(false)
  })

  it('makes nothing when no moment holds, or the recording isn’t one', async () => {
    const rec = await addAsset()
    const before = (await ctx().db.select().from(projects).where(eq(projects.workspaceId, ws))).length
    const bad = await tool('make_shorts', { assetId: rec, moments: [{ fromLine: 900, toLine: 901, title: 'Nowhere' }] })
    expect(bad).toMatchObject({ isError: true })
    expect(bad.text).toMatch(/left out/)
    expect((await tool('make_shorts', { assetId: await addAsset({ kind: 'audio' }), moments: [{ fromLine: 0, toLine: 3, title: 'x' }] })).text).toMatch(/isn’t a video/)
    expect((await tool('make_shorts', { assetId: await addAsset({ said: false }), moments: [{ fromLine: 0, toLine: 3, title: 'x' }] })).text).toMatch(/Nothing is said/)
    expect((await tool('make_shorts', { assetId: rec, moments: [{ fromLine: 0, toLine: 3, title: 'x' }] }, other.key)).text).toMatch(/No recording/)
    expect((await ctx().db.select().from(projects).where(eq(projects.workspaceId, ws))).length).toBe(before)
  })

  it('looks for the speaker first, and makes the shorts once that is done', async () => {
    const rec = await addAsset()
    const ask = { assetId: rec, moments: [{ fromLine: 4, toLine: 7, title: 'Followed' }] }
    const before = (await ctx().db.select().from(projects).where(eq(projects.workspaceId, ws))).length
    const first = await tool('make_shorts', ask)
    if (first.data?.shorts) {
      // no cut-out model on this machine: made anyway, and said
      expect(first.data.notes.join(' ')).toMatch(/isn’t followed/)
      return
    }
    expect(first.data).toMatchObject({ ok: false })
    expect(first.data.wait).toMatch(/followJobId/)
    const id = first.data.followJobId as string
    const j = (await getJob(id))!
    expect(j).toMatchObject({ kind: 'media.track', userId: ownerId })
    expect((j.input as { ranges: unknown[] }).ranges).toEqual([{ start: 28, end: 55 }])
    expect((await tool('make_shorts', { ...ask, followJobId: id })).text).toMatch(/Still looking/)
    expect((await ctx().db.select().from(projects).where(eq(projects.workspaceId, ws))).length).toBe(before)
    // the speaker on the left of the picture
    const samples = Array.from({ length: 56 }, (_, i) => ({ t: 28 + i / 2, head: { x: 0.2, y: 0.3 } }))
    await ctx().db.update(jobs).set({ status: 'done', result: { samples, step: 0.5 } } as never).where(eq(jobs.id, id))
    // another recording's job isn't taken for this one
    expect((await tool('make_shorts', { ...ask, assetId: await addAsset(), followJobId: id })).text).toMatch(/isn’t one make_shorts started/)
    const r = await tool('make_shorts', { ...ask, followJobId: id })
    expect(r.isError, r.text).toBe(false)
    expect(r.data.notes).toBeUndefined()
    // the picture moves right, so a speaker on its left is in the middle of the frame; not followed, it stays put
    const places = async (projectId: string) => ((await projectDoc(projectId)).doc as Project).tracks.flatMap((t) => t.items).filter((x) => x.type === 'video').map((x) => Math.round(x.transform.x))
    const followed = await places(r.data.shorts[0].projectId)
    const middle = await places((await tool('make_shorts', { ...ask, followSpeaker: false })).data.shorts[0].projectId)
    expect(middle.length).toBeGreaterThan(0)
    expect(middle.every((x) => x === 0)).toBe(true)
    expect(followed).toHaveLength(middle.length)
    expect(followed.every((x) => x > 100)).toBe(true)
    // looking failed: framed from the middle, and said
    await ctx().db.update(jobs).set({ status: 'error', error: 'no', result: null } as never).where(eq(jobs.id, id))
    expect((await tool('make_shorts', { ...ask, followJobId: id })).data.notes.join(' ')).toMatch(/couldn’t be followed/)
  })
})

describe('exports', () => {
  it('starts one as the person, and get_job says when it is done', async () => {
    const rec = await addAsset()
    const p = (await tool('create_project', { name: 'Wide', assetIds: [rec] })).data.projectId
    const r = await tool('export_video', { projectId: p, resolution: '720p', captions: 'none' })
    expect(r.data).toMatchObject({ kind: 'export.render', status: 'queued' })
    const j = (await getJob(r.data.jobId))!
    expect(j).toMatchObject({ workspaceId: ws, userId: ownerId, projectId: p })
    expect(j.input).toMatchObject({ projectId: p, resolution: '720p', fps: 30, quality: 'standard', format: 'mp4', captions: 'none', name: 'Wide' })
    await ctx().db.update(jobs).set({ status: 'done', result: { exportId: 'ex_made', url: '/x', sizeBytes: 1, duration: 12, format: 'mp4' } } as never).where(eq(jobs.id, j.id))
    expect((await tool('get_job', { jobId: j.id })).data).toMatchObject({ status: 'done', exportId: 'ex_made', seconds: 12 })
    // a tall one takes the Shorts preset
    const s = (await tool('make_shorts', { assetId: rec, followSpeaker: false, moments: [{ fromLine: 4, toLine: 7, title: 'Tall' }] })).data.shorts[0].projectId
    const t = await tool('export_video', { projectId: s })
    expect((await getJob(t.data.jobId))!.input).toMatchObject({ preset: 'shorts', resolution: '1080p', name: 'Tall' })
  })

  it('won’t export an empty project or another space’s', async () => {
    const p = (await tool('create_project', { name: 'Nothing' })).data.projectId
    const before = (await jobsOf('export.render')).length
    expect((await tool('export_video', { projectId: p })).text).toMatch(/empty/)
    expect((await tool('export_video', { projectId: p }, other.key)).text).toMatch(/No project/)
    expect((await jobsOf('export.render')).length).toBe(before)
  })

  it('get_results says how the sent videos did, what can’t be said yet, and nothing of another space’s (step 19)', async () => {
    const e = await addExport()
    const at = Date.now() - 21 * 86_400_000
    const views = (n: number) => ({ state: 'posted' as const, at, accounts: [{ network: 'tiktok', account: 'a1', status: 'posted', postedAt: at, link: 'https://t.example/1', latest: { at, views: n * 4 }, week: { at, views: n } }] })
    const published = { postId: 'p', url: 'https://pub.example.com/p', at, by: ownerId }
    await ctx().db.update(exportsTable).set({ published, results: views(300) }).where(eq(exportsTable.id, e.id))
    for (let i = 0; i < 5; i++) await ctx().db.update(exportsTable).set({ published, results: views(100) }).where(eq(exportsTable.id, (await addExport()).id))
    const r = (await tool('get_results', {}, readKey)).data
    expect(r.videos).toHaveLength(6)
    expect(r.videos.find((v: { exportId: string }) => v.exportId === e.id)).toMatchObject({ stands: 'Posted', againstUsual: 3, accounts: [{ network: 'tiktok', numbers: { views: 1200 } }] })
    expect(r.inCommon).toContain('Too early to say: 0 of the 14')
    expect((await tool('get_results', { limit: 2 })).data.videos).toHaveLength(2)
    expect((await tool('get_results', {}, other.key)).data.videos).toEqual([])
  })

  it('lists a project’s, and only for its space', async () => {
    const e = await addExport()
    const r = (await tool('list_exports', { projectId: e.projectId }, readKey)).data
    expect(r.exports).toEqual([expect.objectContaining({ exportId: e.id, assetId: e.assetId, format: 'mp4', megabytes: 4.77, wordsToPost: false })])
    expect((await tool('list_exports', { projectId: e.projectId }, other.key)).text).toMatch(/No project/)
    for (const name of ['get_post', 'share_export', 'send_to_publisher']) expect((await tool(name, { exportId: e.id }, other.key)).text, name).toMatch(/No export/)
    expect((await tool('write_post', { exportId: e.id, ...WORDS }, other.key)).text).toMatch(/No export/)
    expect((await exportRow(e.id)).post).toBeNull()
    // a project in the trash: its exports aren't offered
    await ctx().db.update(projects).set({ trashedAt: Date.now() }).where(eq(projects.id, e.projectId))
    expect((await tool('share_export', { exportId: e.id })).text).toMatch(/trash/)
    expect(await ctx().db.select().from(shareLinks).where(eq(shareLinks.exportId, e.id))).toHaveLength(0)
  })

  it('shares one link per export, never one that has run out', async () => {
    const e = await addExport()
    const a = (await tool('share_export', { exportId: e.id })).data
    expect(a).toMatchObject({ ok: true, expires: 'never', download: true })
    expect(a.url).toMatch(/^https?:\/\/[^/]+\/r\/[\w-]{20,}$/)
    expect((await tool('share_export', { exportId: e.id })).data.url).toBe(a.url)
    const [row] = await ctx().db.select().from(shareLinks).where(eq(shareLinks.exportId, e.id))
    expect(row).toMatchObject({ createdBy: ownerId, projectId: e.projectId })
    await ctx().db.update(shareLinks).set({ expiresAt: Date.now() - 1000 }).where(eq(shareLinks.token, row.token))
    expect((await tool('share_export', { exportId: e.id })).data.url).not.toBe(a.url)
    // one with a password is given as it is, and said
    const p = await addExport()
    await owner.json('POST', `/api/projects/${p.projectId}/share`, { exportId: p.id, password: 'let me in please' })
    expect((await tool('share_export', { exportId: p.id })).data.opens).toMatch(/password/)
  })
})

describe('the words to post', () => {
  it('keeps what the agent wrote, checked as Ready to post checks it', async () => {
    const e = await addExport()
    expect((await tool('get_post', { exportId: e.id })).data.words).toBeNull()
    const r = await tool('write_post', { exportId: e.id, ...WORDS })
    expect(r.isError, r.text).toBe(false)
    const post = (await exportRow(e.id)).post as PostWords
    expect(post.titles[0]).toMatchObject({ text: 'Why forty launches stalled', line: 4 })
    expect(post.titles[0].quote).toMatch(/forty teams/)
    // chapter times come from the lines; hashtags at the end of the text join the others
    expect(post.chapters).toEqual([{ at: 0, title: 'The point' }, { at: 28, title: 'Forty teams' }, { at: 84, title: 'What to do' }])
    expect(post.hashtags).toEqual(['product', 'launch', 'startups'])
    expect(post.description).not.toContain('#')
    expect(post.duration).toBe(210)
    expect(postProblems(post)).toEqual([])
    expect(r.data.toPutRight).toEqual([])
    const read = (await tool('get_post', { exportId: e.id }, readKey)).data
    expect(read.words.titles[0].text).toBe('Why forty launches stalled')
    // the person sees the same words
    expect((await owner.json('GET', `/api/exports/${e.id}/post`)).body.post.titles[0].text).toBe('Why forty launches stalled')
    expect((await tool('list_exports', { projectId: e.projectId })).data.exports[0].wordsToPost).toBe(true)
  })

  it('says what is wrong: a number nobody says, a line that isn’t there, chapters too close', async () => {
    const e = await addExport()
    const r = await tool('write_post', { exportId: e.id, ...WORDS, titles: [{ text: 'Why 97% of launches stall', line: 4 }] })
    expect(r.data.toPutRight.join(' ')).toMatch(/title0: 97% isn’t said/)
    const gone = await tool('write_post', { exportId: e.id, ...WORDS, titles: [{ text: 'x', line: 30 }] })
    expect(gone).toMatchObject({ isError: true })
    expect(gone.text).toMatch(/30 lines, 0 to 29; there is no line 30/)
    expect((await tool('write_post', { exportId: e.id, ...WORDS, chapters: [{ line: 99, title: 'x' }] })).text).toMatch(/no line 99/)
    const close = await tool('write_post', { exportId: e.id, ...WORDS, chapters: [{ line: 0, title: 'a' }, { line: 1, title: 'b' }] })
    expect(close.data.chapters).toEqual([])
    expect(close.data.chaptersNote).toMatch(/three parts/)
  })

  it('doesn’t write over a person’s edits unless told to', async () => {
    const e = await addExport()
    await tool('write_post', { exportId: e.id, ...WORDS })
    expect((await owner.json('PUT', `/api/exports/${e.id}/post`, { description: 'My own words.' })).status).toBe(200)
    expect((await tool('get_post', { exportId: e.id })).data.words.editedByAPerson).toBe(true)
    expect((await tool('write_post', { exportId: e.id, ...WORDS })).text).toMatch(/Someone has edited/)
    expect(((await exportRow(e.id)).post as PostWords).description).toBe('My own words.')
    expect((await tool('write_post', { exportId: e.id, ...WORDS, replaceEdited: true })).isError).toBe(false)
    expect(((await exportRow(e.id)).post as PostWords).description).toMatch(/^What forty teams/)
  })

  it('has nothing to write about a GIF or silence, and never asks the space’s AI', async () => {
    expect((await tool('write_post', { exportId: (await addExport({ format: 'gif' })).id, ...WORDS })).text).toMatch(/GIF/)
    expect((await tool('write_post', { exportId: (await addExport({ said: false })).id, ...WORDS })).text).toMatch(/Nothing is said/)
    expect((await ctx().db.select().from(jobs).where(eq(jobs.workspaceId, ws))).filter((j) => /^ai\./.test(j.kind))).toEqual([])
  })
})

describe('Send to Publisher', () => {
  const connect = () => ctx().db.insert(publisherLinks).values({ workspaceId: ws, url: 'https://pub.example.com', tokenCiphertext: 'x', tokenIv: 'x', tokenTag: 'x', tokenHint: 'mys_x…', setBy: ownerId, setAt: 1 })

  it('says why it can’t go, then queues it as the person, and gives the post back', async () => {
    const e = await addExport()
    expect((await tool('send_to_publisher', { exportId: e.id })).text).toMatch(/Write the words/)
    await tool('write_post', { exportId: e.id, ...WORDS })
    expect((await tool('send_to_publisher', { exportId: e.id })).text).toMatch(/isn’t connected to Publisher/)
    expect((await tool('get_post', { exportId: e.id })).data.publisher).toMatchObject({ sent: false, ready: false, why: expect.stringMatching(/isn’t connected/) })
    await connect()
    expect((await tool('get_post', { exportId: e.id })).data.publisher).toEqual({ sent: false, ready: true })
    const was = ctx().config.publicUrl
    ;(ctx().config as { publicUrl?: string }).publicUrl = 'https://studio.example.com'
    try {
      const r = await tool('send_to_publisher', { exportId: e.id })
      expect(r.data).toMatchObject({ kind: 'publisher.send', status: 'queued' })
      expect(r.data.note).toBeUndefined()
      const j = (await getJob(r.data.jobId))!
      expect(j).toMatchObject({ userId: ownerId, projectId: e.projectId, input: { exportId: e.id, base: 'https://studio.example.com' } })
      const published = { postId: 'post_1', url: 'https://pub.example.com/social/approvals?open=post_1', at: 1, by: ownerId }
      await ctx().db.update(jobs).set({ status: 'done', result: { exportId: e.id, published } } as never).where(eq(jobs.id, j.id))
      expect((await tool('get_job', { jobId: j.id })).data).toMatchObject({ status: 'done', url: published.url })
      // sent once: asked again, it says where it is
      await ctx().db.update(exportsTable).set({ published }).where(eq(exportsTable.id, e.id))
      expect((await tool('send_to_publisher', { exportId: e.id })).data).toMatchObject({ ok: true, url: published.url, note: expect.stringMatching(/already/) })
      expect((await tool('get_post', { exportId: e.id })).data.publisher).toEqual({ sent: true, url: published.url })
      expect(await jobsOf('publisher.send')).toHaveLength(1)
    } finally {
      ;(ctx().config as { publicUrl?: string }).publicUrl = was
    }
  })
})
