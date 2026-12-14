// Review and approve (roadmap step 18): a share link that asks for a decision, who may answer and what is kept, where
// the project's review stands, notes that follow the edit, showing the new version at the same link, and the agents' tools.
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { addAsset, addItem, createProject, createVideoItem, deleteItems, splitItem, timePieces, uid, type Asset, type Project } from '@producer/core'
import { eq } from 'drizzle-orm'
import { ctx } from '../context'
import { assets, comments, exportsTable, projects, shareDecisions, users } from '../db/schema'
import { resetLimits } from '../limits'
import { setMailTransport, type Mail } from '../mail'
import { announceExport, decide } from '../services/review'
import { Client, setup, signup } from './helpers'

let app: Awaited<ReturnType<typeof setup>>['app']
let owner: Client
let ws = ''
let ownerId = ''
let viewer: Client
let key = ''
let readKey = ''

const anon = () => new Client(app)
const main = (p: Project) => p.tracks.find((t) => t.main)!.items

beforeAll(async () => {
  ;({ app } = await setup())
  const s = await signup(app, 'Ada Owner')
  owner = s.client
  ws = (await owner.json('POST', '/api/workspaces', { name: 'Team' })).body.id
  ownerId = (await ctx().db.select().from(users).where(eq(users.email, s.email)))[0].id
  const v = await signup(app, 'Vic Viewer')
  viewer = v.client
  const inv = await owner.json('POST', `/api/workspaces/${ws}/invites`, { email: v.email, role: 'viewer' })
  await viewer.json('POST', `/api/invites/${inv.body.inviteUrl.split('/invite/')[1]}/accept`)
  const make = async (access: string) => (await owner.json('POST', `/api/agents/spaces/${ws}/keys`, { name: 'Laptop', access })).body.secret as string
  key = await make('edit')
  readKey = await make('read')
  ctx().config.limits.agentPerMinute = 10_000
})
beforeEach(() => resetLimits())

async function addClip(): Promise<Asset> {
  const id = uid('as')
  const at = Date.now()
  await ctx().db.insert(assets).values({ id, workspaceId: ws, kind: 'video', name: 'Talk.mp4', mime: 'video/mp4', status: 'ready', origin: 'upload', sourceKey: `x/${id}.mp4`, meta: { duration: 60, hasAudio: true, width: 1920, height: 1080 }, createdBy: ownerId, createdAt: at, updatedAt: at } as never)
  return { id, kind: 'video', name: 'Talk.mp4', src: `/api/media/${id}/source`, duration: 60, width: 1920, height: 1080 }
}

/** A project with a minute of talk on its main track. */
async function talkProject() {
  const clip = await addClip()
  const made = (await owner.json('POST', '/api/projects', { workspaceId: ws, name: 'Launch' })).body
  const doc = addItem(addAsset({ ...createProject({ name: 'Launch' }), id: made.summary.id }, clip), createVideoItem(clip, 0, { id: 'v1', duration: 60 }))
  const saved = await save(made.summary.id, doc, made.version)
  return { id: made.summary.id as string, doc, version: saved }
}
async function save(id: string, project: Project, baseVersion: number): Promise<number> {
  const r = await owner.json('PUT', `/api/projects/${id}`, { project, baseVersion })
  expect(r.status).toBe(200)
  return r.body.version
}
let clock = 0
async function addExport(projectId: string, doc: Project | null, o: { name?: string; format?: string; at?: number } = {}) {
  const a = await addClip()
  const id = uid('ex')
  await ctx().db.insert(exportsTable).values({ id, projectId, workspaceId: ws, assetId: a.id, jobId: null, name: o.name ?? 'Cut 1', resolution: '1080p', fps: 30, format: o.format ?? 'mp4', sizeBytes: 4, duration: 60, createdBy: ownerId, createdAt: o.at ?? Date.now() + ++clock, pieces: doc ? timePieces(doc) : null })
  return id
}
const share = async (projectId: string, b: Record<string, unknown> = {}) => (await owner.json('POST', `/api/projects/${projectId}/share`, b)).body
const reviewOf = async (projectId: string) => (await owner.json('GET', `/api/projects/${projectId}/review`)).body.review
const notes = async (projectId: string) => (await owner.json('GET', `/api/projects/${projectId}/comments`)).body as any[]
function cutOut(p0: Project, a: number, b: number): Project {
  const at = (p: Project, t: number) => main(p).find((i) => t > i.start && t < i.start + i.duration)!.id
  let p = splitItem(p0, at(p0, a), a).project
  p = splitItem(p, at(p, b), b).project
  return deleteItems(p, [main(p).find((i) => Math.abs(i.start - a) < 1e-6)!.id], { ripple: true })
}
function listen() {
  const got: any[] = []
  const stop = ctx().bus.subscribe(ws, (e) => e.event === 'review' && got.push(e.data))
  return { got, stop }
}
async function tool(name: string, args: Record<string, unknown>, k = key) {
  const res = await app.request('/api/mcp', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${k}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) })
  const b = (await res.json()) as any
  if (!b.result) return { isError: true, text: JSON.stringify(b.error), data: undefined as any }
  const text = b.result.content[0].text as string
  return { isError: !!b.result.isError, text, data: text.startsWith('{') ? JSON.parse(text) : undefined }
}

describe('a link that asks (step 18)', () => {
  it('only asks when told to; asking brings notes with it; turning it off leaves the comments setting as it was', async () => {
    const p = await talkProject()
    await addExport(p.id, p.doc)
    const plain = await share(p.id)
    expect(plain.askApproval).toBe(false)
    expect(plain.review).toBeUndefined()
    const page = (await anon().json('GET', `/api/share/${plain.token}`)).body
    expect(page.review).toBeUndefined()
    expect(page.allowComments).toBe(false)
    expect((await anon().json('POST', `/api/share/${plain.token}/decision`, { verdict: 'approved', name: 'Carla' })).status).toBe(403)
    expect(await reviewOf(p.id)).toBeNull()
    // nobody is asked: an export has nothing to say
    const quiet = listen()
    await announceExport(p.id)
    quiet.stop()
    expect(quiet.got).toEqual([])
    const on = (await owner.json('PATCH', `/api/share/${plain.token}`, { askApproval: true })).body
    expect(on).toMatchObject({ askApproval: true, allowComments: false, review: { state: 'waiting', by: [] } })
    const asks = (await anon().json('GET', `/api/share/${plain.token}`)).body
    expect(asks).toMatchObject({ allowComments: true, review: { state: 'waiting', people: [] } })
    expect((await anon().json('POST', `/api/share/${plain.token}/comments`, { body: 'Nice', name: 'Carla', at: 1 })).status).toBe(200)
    expect((await anon().json('GET', `/api/share/${plain.token}/comments`)).status).toBe(200)
    expect((await viewer.json('PATCH', `/api/share/${plain.token}`, { askApproval: false })).status).toBe(403)
    await owner.json('PATCH', `/api/share/${plain.token}`, { askApproval: false })
    expect((await anon().json('GET', `/api/share/${plain.token}/comments`)).status).toBe(403)
    expect(await reviewOf(p.id)).toBeNull()
  })

  it('approve: kept with their name and word, told to whoever made the link, in the lists and the activity; pressed twice is once', async () => {
    const p = await talkProject()
    const exportId = await addExport(p.id, p.doc)
    const link = await share(p.id, { askApproval: true })
    expect(await reviewOf(p.id)).toMatchObject({ state: 'waiting', exportId, people: [], edited: false, links: [{ token: link.token }] })
    const live = listen()
    expect((await anon().json('POST', `/api/share/${link.token}/decision`, { verdict: 'approved', name: '  ' })).status).toBe(400)
    expect((await anon().json('POST', `/api/share/${link.token}/decision`, { verdict: 'maybe', name: 'Carla' })).status).toBe(400)
    const r = await anon().json('POST', `/api/share/${link.token}/decision`, { verdict: 'approved', name: ' Carla ', note: 'Love it' })
    expect(r.status).toBe(200)
    expect(r.body).toEqual({ state: 'approved', people: [{ name: 'Carla', verdict: 'approved', at: expect.any(Number) }] })
    expect((await anon().json('POST', `/api/share/${link.token}/decision`, { verdict: 'approved', name: 'carla' })).body.people).toHaveLength(1)
    live.stop()
    expect(live.got).toHaveLength(1)
    expect(live.got[0]).toMatchObject({ projectId: p.id, projectName: 'Launch', to: [ownerId], decision: { name: 'Carla', verdict: 'approved', note: 'Love it' }, review: { state: 'approved' } })
    // the team reads the word; the page (anyone with the link) doesn't
    expect((await reviewOf(p.id)).people[0].note).toBe('Love it')
    expect(JSON.stringify((await anon().json('GET', `/api/share/${link.token}`)).body)).not.toMatch(/Love it/)
    expect(await notes(p.id)).toEqual([])
    const list = (await viewer.json('GET', `/api/projects?workspaceId=${ws}`)).body
    expect((list.items ?? list).find((x: any) => x.id === p.id).review).toEqual({ state: 'approved', by: ['Carla'], stale: false })
    const shares = (await owner.json('GET', `/api/projects/${p.id}/shares`)).body
    expect(shares[0].review).toEqual({ state: 'approved', by: ['Carla'] })
    const said = (await owner.json('GET', `/api/workspaces/${ws}/activity`)).body.items[0]
    expect(said).toMatchObject({ kind: 'review.approved', actor: { name: 'Carla' }, projectId: p.id })
    expect((await ctx().db.select().from(shareDecisions).where(eq(shareDecisions.projectId, p.id))).length).toBe(1)
  })

  it('ask for changes: says what, here or on a moment; the word joins the notes; another person’s approval doesn’t outweigh it', async () => {
    const p = await talkProject()
    await addExport(p.id, p.doc)
    const link = await share(p.id, { askApproval: true })
    const none = await anon().json('POST', `/api/share/${link.token}/decision`, { verdict: 'changes', name: 'Bo' })
    expect(none.status).toBe(400)
    expect(none.body.error).toMatch(/Say what should change/)
    expect((await reviewOf(p.id)).state).toBe('waiting')
    // a comment by the team isn't the visitor's note
    await owner.json('POST', `/api/projects/${p.id}/comments`, { body: 'Ours', at: 3 })
    expect((await anon().json('POST', `/api/share/${link.token}/decision`, { verdict: 'changes', name: 'Bo' })).status).toBe(400)
    expect((await anon().json('POST', `/api/share/${link.token}/decision`, { verdict: 'changes', name: 'Bo', note: 'Too long overall' })).body.state).toBe('changes')
    const word = (await notes(p.id)).find((n) => n.body === 'Too long overall')
    expect(word).toMatchObject({ author: { name: 'Bo', guest: true } })
    expect(word.at).toBeUndefined()
    expect((await reviewOf(p.id)).people[0].note).toBeUndefined()
    expect((await anon().json('POST', `/api/share/${link.token}/decision`, { verdict: 'approved', name: 'Carla' })).body.state).toBe('changes')
    // with a note of theirs there, no word is needed; and they can change their mind
    expect((await anon().json('POST', `/api/share/${link.token}/decision`, { verdict: 'approved', name: 'Bo' })).body.state).toBe('approved')
    expect((await anon().json('POST', `/api/share/${link.token}/decision`, { verdict: 'changes', name: 'Bo' })).body.state).toBe('changes')
  })

  it('needs what the page needs: the password, a link that has not run out, a project that is there; and has a limit', async () => {
    const p = await talkProject()
    await addExport(p.id, p.doc)
    const link = await share(p.id, { askApproval: true, password: 'open sesame' })
    const say = (c = anon(), k?: string) => c.req('POST', `/api/share/${link.token}/decision`, { verdict: 'approved', name: 'Carla' }, k ? { 'x-share-key': k } : {})
    expect((await say()).status).toBe(401)
    const { key: k } = (await anon().json('POST', `/api/share/${link.token}/unlock`, { password: 'open sesame' })).body
    expect((await say(anon(), k)).status).toBe(200)
    await owner.json('PATCH', `/api/share/${link.token}`, { password: null, expiresAt: Date.now() - 1 })
    expect((await say()).status).toBe(410)
    // run out: nobody is being asked, what they answered still stands
    expect(await reviewOf(p.id)).toMatchObject({ state: 'approved', links: [] })
    await owner.json('PATCH', `/api/share/${link.token}`, { expiresAt: null })
    for (let i = 0; i < 29; i++) await anon().json('POST', `/api/share/${link.token}/decision`, { verdict: 'approved', name: `P${i}` })
    expect((await anon().json('POST', `/api/share/${link.token}/decision`, { verdict: 'approved', name: 'One more' })).status).toBe(429)
    await owner.json('PATCH', `/api/projects/${p.id}`, { trashed: true })
    expect((await say()).status).toBe(404)
    await owner.json('DELETE', `/api/projects/${p.id}`)
    expect(await ctx().db.select().from(shareDecisions).where(eq(shareDecisions.projectId, p.id))).toHaveLength(0)
  })

  it('who may read it: members of the space, not others', async () => {
    const p = await talkProject()
    await addExport(p.id, p.doc)
    await share(p.id, { askApproval: true })
    expect((await viewer.json('GET', `/api/projects/${p.id}/review`)).body.review.state).toBe('waiting')
    expect((await (await signup(app)).client.json('GET', `/api/projects/${p.id}/review`)).status).toBe(404)
    expect((await anon().json('GET', `/api/projects/${p.id}/review`)).status).toBe(401)
    expect((await viewer.json('POST', `/api/projects/${p.id}/review/again`, {})).status).toBe(403)
  })
})

describe('notes follow the edit, and the new version is shown at the same link', () => {
  it('a note keeps its moment through a cut, for the team and on the next version; the page never gets clip ids', async () => {
    const p = await talkProject()
    const first = await addExport(p.id, p.doc, { name: 'Cut 1' })
    const link = await share(p.id, { askApproval: true })
    const opened = (await anon().json('GET', `/api/share/${link.token}`)).body
    const left = (await anon().json('POST', `/api/share/${link.token}/comments`, { body: 'Logo bigger', name: 'Bo', at: 30 })).body
    expect(left.at).toBe(30)
    expect(left.anchor).toBeUndefined()
    await anon().json('POST', `/api/share/${link.token}/comments`, { body: 'Cut this bit', name: 'Bo', at: 12 })
    await anon().json('POST', `/api/share/${link.token}/decision`, { verdict: 'changes', name: 'Bo' })
    const mine = (await notes(p.id)).find((n) => n.body === 'Logo bigger')
    expect(mine.anchor).toMatchObject({ item: 'v1', src: 30, main: true })
    // nothing newer to show yet
    expect((await owner.json('POST', `/api/projects/${p.id}/review/again`, {})).status).toBe(409)
    const shorter = cutOut(p.doc, 10, 15)
    await save(p.id, shorter, p.version)
    // the agent reads the notes where they are now
    const read = (await tool('get_review_notes', { projectId: p.id }, readKey)).data
    expect(read.review).toMatchObject({ state: 'changes', exportId: first, changedSince: false })
    expect(read.notes.map((n: any) => [n.says, Math.round(n.at), !!n.cut, n.from])).toEqual([['Cut this bit', 10, true, 'share link'], ['Logo bigger', 25, false, 'share link']])
    // the second version, at the same link: asks afresh, with the notes on their moments
    const second = await addExport(p.id, shorter, { name: 'Cut 2', at: Date.now() + 60_000 })
    expect(await reviewOf(p.id)).toMatchObject({ state: 'changes', newer: { exportId: second, name: 'Cut 2' } })
    // an export made anywhere (a teammate's, an agent's) is said to whoever has the project open
    const told = listen()
    await announceExport(p.id)
    told.stop()
    expect(told.got).toHaveLength(1)
    expect(told.got[0]).toMatchObject({ projectId: p.id, review: { newer: { exportId: second } } })
    expect(told.got[0].decision).toBeUndefined()
    const live = listen()
    const again = (await owner.json('POST', `/api/projects/${p.id}/review/again`, {})).body.review
    live.stop()
    expect(again).toMatchObject({ state: 'waiting', exportId: second, exportName: 'Cut 2', people: [] })
    expect(again.newer).toBeUndefined()
    expect(live.got).toHaveLength(1)
    expect(live.got[0].decision).toBeUndefined()
    const page = (await anon().json('GET', `/api/share/${link.token}`)).body
    expect(page.review).toEqual({ state: 'waiting', people: [] })
    // the length and the date are the video's, whatever the project is now
    await owner.json('PATCH', `/api/projects/${p.id}`, { name: 'Launch, renamed' })
    expect((await anon().json('GET', `/api/share/${link.token}`)).body.project).toMatchObject({ duration: 60, updatedAt: page.project.updatedAt })
    const onPage = (await anon().json('GET', `/api/share/${link.token}/comments`)).body as any[]
    expect(onPage.map((n) => [n.body, Math.round(n.at), !!n.cut]).sort()).toEqual([['Cut this bit', 10, true], ['Logo bigger', 25, false]])
    expect(JSON.stringify(onPage)).not.toMatch(/anchor|as_/)
    // the first version still open in a tab: neither an answer nor a note about it is taken for the second
    expect(opened.video).toBeTruthy()
    expect(page.video).not.toBe(opened.video)
    for (const [path, b] of [['decision', { verdict: 'approved', name: 'Bo' }], ['decision', { verdict: 'changes', name: 'Bo', note: 'Old one' }], ['comments', { body: 'Old one', name: 'Bo', at: 5 }]] as const) {
      const r = await anon().json('POST', `/api/share/${link.token}/${path}`, { ...b, video: opened.video })
      expect(r.status).toBe(409)
      expect(r.body.details).toEqual({ newVersion: true })
    }
    expect((await notes(p.id)).some((n) => n.body === 'Old one')).toBe(false)
    expect((await reviewOf(p.id)).state).toBe('waiting')
    await anon().json('POST', `/api/share/${link.token}/decision`, { verdict: 'approved', name: 'Bo', video: page.video })
    expect((await reviewOf(p.id)).state).toBe('approved')
  })

  it('an export from before this kept no times: a note there is placed while the project is unchanged, and keeps its time after', async () => {
    const p = await talkProject()
    await addExport(p.id, null)
    const link = await share(p.id, { askApproval: true })
    await anon().json('POST', `/api/share/${link.token}/comments`, { body: 'One', name: 'Bo', at: 30 })
    await ctx().db.update(projects).set({ updatedAt: Date.now() + 60_000 }).where(eq(projects.id, p.id))
    await anon().json('POST', `/api/share/${link.token}/comments`, { body: 'Two', name: 'Bo', at: 30 })
    const l = await notes(p.id)
    expect(l.find((n) => n.body === 'One').anchor).toBeTruthy()
    expect(l.find((n) => n.body === 'Two').anchor).toBeUndefined()
    expect((await reviewOf(p.id)).edited).toBe(true)
  })

  it('a member’s comment is anchored to the saved edit; a reply and one without a time have no anchor', async () => {
    const p = await talkProject()
    const c = (await owner.json('POST', `/api/projects/${p.id}/comments`, { body: 'Here', at: 20 })).body
    expect(c.anchor).toMatchObject({ item: 'v1', src: 20 })
    expect((await owner.json('POST', `/api/projects/${p.id}/comments`, { body: 'Yes', parentId: c.id, at: 20 })).body.anchor).toBeUndefined()
    expect((await owner.json('POST', `/api/projects/${p.id}/comments`, { body: 'All of it' })).body.anchor).toBeUndefined()
    expect((await ctx().db.select().from(comments).where(eq(comments.id, c.id)))[0].anchor).toMatchObject({ offset: 20 })
  })

  it('a link can be pointed at another export of its project: not another project’s, not sound', async () => {
    const p = await talkProject()
    const q = await talkProject()
    await addExport(p.id, p.doc)
    const link = await share(p.id)
    const sound = await addExport(p.id, p.doc, { format: 'mp3' })
    // sound isn't a newer version to show
    expect((await owner.json('GET', `/api/projects/${p.id}/shares`)).body[0].newer).toBeUndefined()
    expect((await owner.json('PATCH', `/api/share/${link.token}`, { exportId: sound })).status).toBe(400)
    const theirs = await addExport(q.id, q.doc)
    expect((await owner.json('PATCH', `/api/share/${link.token}`, { exportId: theirs })).status).toBe(404)
    const next = await addExport(p.id, p.doc, { name: 'Cut 2' })
    expect((await owner.json('GET', `/api/projects/${p.id}/shares`)).body[0].newer).toEqual({ exportId: next, name: 'Cut 2', at: expect.any(Number) })
    expect((await owner.json('PATCH', `/api/share/${link.token}`, { exportId: next })).body).toMatchObject({ exportId: next, exportName: 'Cut 2' })
    expect((await owner.json('POST', `/api/projects/${p.id}/review/again`, {})).status).toBe(409)
  })
})

describe('mail (step 18)', () => {
  it('goes to the link’s maker unless they turned it off; names the person, never their words; a few a day at most', async () => {
    const sent: Mail[] = []
    setMailTransport({ name: 'fake', send: async (m) => void sent.push(m) })
    try {
      const p = await talkProject()
      await addExport(p.id, p.doc)
      const link = await share(p.id, { askApproval: true })
      const { shareLinks } = await import('../db/schema')
      const row = async () => (await ctx().db.select().from(shareLinks).where(eq(shareLinks.token, link.token)))[0]
      const project = (await ctx().db.select().from(projects).where(eq(projects.id, p.id)))[0]
      const say = async (name: string, verdict: 'approved' | 'changes', note?: string) => {
        const n = sent.length
        await decide(await row(), project, link.exportId, { verdict, name, note })
        for (let i = 0; i < 40 && sent.length === n; i++) await new Promise((r) => setTimeout(r, 10))
      }
      await say('Carla <b>', 'approved', 'buy now at evil.example')
      expect(sent).toHaveLength(1)
      expect(sent[0].subject).toBe('Approved: Launch')
      expect(sent[0].text).toMatch(/Carla <b> approved “Launch”/)
      expect(sent[0].html).toMatch(/Carla &lt;b&gt;/)
      expect(sent[0].text + sent[0].html).not.toMatch(/evil/)
      expect(sent[0].text).toContain(`/edit/${p.id}?tab=comments`)
      await say('Bo', 'changes')
      expect(sent[1].subject).toBe('Changes asked for: Launch')
      await owner.json('PUT', '/api/account/notifications', { emailReviews: false })
      await say('Di', 'approved')
      expect(sent).toHaveLength(2)
      await owner.json('PUT', '/api/account/notifications', { emailReviews: true })
      for (let i = 0; i < 12; i++) await say(`P${i}`, 'approved')
      expect(sent).toHaveLength(10)
    } finally {
      setMailTransport(undefined)
    }
  }, 30_000)
})

describe('agents work through the notes (step 18)', () => {
  it('reads them, marks them done, answers when told to, and shows the new version at the link reviewers have', async () => {
    const p = await talkProject()
    const first = await addExport(p.id, p.doc)
    expect((await tool('get_review_notes', { projectId: p.id })).data.review.state).toBe('none')
    expect((await tool('share_export', { exportId: first, sameLink: true })).text).toMatch(/No working link asks/)
    const plain = (await tool('share_export', { exportId: first })).data
    expect(plain.asksForApproval).toBe(false)
    // asking needs a link that asks: not the plain one it has
    const asks = (await tool('share_export', { exportId: first, askApproval: true })).data
    expect(asks.asksForApproval).toBe(true)
    expect(asks.url).not.toBe(plain.url)
    expect((await tool('share_export', { exportId: first, askApproval: true })).data.url).toBe(asks.url)
    const token = asks.url.split('/r/')[1]
    const note = (await anon().json('POST', `/api/share/${token}/comments`, { body: 'Logo bigger', name: 'Bo', at: 30, x: 0.75, y: 0.25 })).body
    const reply = (await owner.json('POST', `/api/projects/${p.id}/comments`, { body: 'Which one?', parentId: note.id })).body
    const read = (await tool('get_review_notes', { projectId: p.id }, readKey)).data
    expect(read).toMatchObject({ open: 1, done: 0, notes: [{ id: note.id, at: 30, clock: '0:30', by: 'Bo', says: 'Logo bigger', point: { x: 480, y: -270 }, replies: [{ by: 'Ada Owner', says: 'Which one?' }] }] })
    // a key that only reads doesn't change them
    expect((await tool('finish_note', { projectId: p.id, noteId: note.id }, readKey)).isError).toBe(true)
    expect((await tool('finish_note', { projectId: p.id, noteId: reply.id })).text).toMatch(/That is a reply/)
    expect((await tool('finish_note', { projectId: p.id, noteId: 'cm_nope' })).text).toMatch(/No note/)
    const q = await talkProject()
    expect((await tool('finish_note', { projectId: q.id, noteId: note.id })).text).toMatch(/No note/)
    const done = (await tool('finish_note', { projectId: p.id, noteId: note.id, reply: 'Made it twice the size' })).data
    expect(done).toMatchObject({ ok: true, open: 0, next: expect.stringMatching(/sameLink/) })
    const now = await notes(p.id)
    expect(now.find((n) => n.id === note.id).resolved.by).toBe('Ada Owner (Laptop)')
    expect(now.at(-1)).toMatchObject({ body: 'Made it twice the size', parentId: note.id, author: { id: ownerId } })
    expect((await tool('get_review_notes', { projectId: p.id })).data.notes).toEqual([])
    expect((await tool('get_review_notes', { projectId: p.id, done: true })).data.notes[0].done).toBe(true)
    expect((await tool('finish_note', { projectId: p.id, noteId: note.id, done: false })).data.open).toBe(1)
    expect((await tool('share_export', { exportId: first, sameLink: true })).text).toMatch(/already looking at this export/)
    const second = await addExport(p.id, p.doc, { name: 'Cut 2' })
    const same = (await tool('share_export', { exportId: second, sameLink: true })).data
    expect(same.url).toBe(asks.url)
    expect((await reviewOf(p.id)).exportId).toBe(second)
  })
})
