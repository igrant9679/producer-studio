// "Memory", part 4b: the graphics library. Putting graphics on keeps them once (the same one again counts a use, not
// a copy); who may keep, rename and remove; the library's bound (never dropped in silence); a matching moment is offered
// the saved graphic (by code, and by the AI's pick only when it fits); a saved picture is offered drawn, with its
// animation, and rendered again at another length from the library's drawing without the AI. Another space's
// graphics never appear. The render needs the export's Chrome (that part skips without it).
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { Asset, BeatPlan, Job, KeepGraphic, KeepResult, ProjectDocResponse, SavedGraphic, SpaceGraphicsList } from '@producer/core'
import { SAVED_GRAPHICS_MAX, graphicKey } from '@producer/core'
import { type AiProvider, setProvider } from '../ai/provider'
import { PICTURE_JOB, PICTURE_RENDER_JOB, recordingPictureRenderJob } from '../ai/graphicPicture'
import { recordingGraphicsJob } from '../ai/graphics'
import { ctx } from '../context'
import { spaceGraphics } from '../db/schema'
import { enqueue, finishJob, getJob } from '../jobs/queue'
import { inlineContext } from '../jobs/worker'
import { createAssetFromFile, tmpDir } from '../services/assets'
import { type Client, claimJob, setup, signup } from './helpers'
import { eq } from 'drizzle-orm'

type Person = { client: Client; userId: string; workspaceId: string; email: string }
let owner: Person
let editor: Person
let viewer: Person
let stranger: Person
let ws = ''
let chrome = false

async function person(app: Parameters<typeof signup>[0], name: string): Promise<Person> {
  const u = await signup(app, name)
  const userId = (await u.client.json<{ user: { id: string } }>('GET', '/api/auth/me')).body.user.id
  return { ...u, userId }
}

beforeAll(async () => {
  const t = await setup()
  owner = await person(t.app, 'Owner')
  ws = owner.workspaceId
  for (const [role, name] of [['editor', 'Editor'], ['viewer', 'Viewer']] as const) {
    const m = await person(t.app, name)
    const inv = await owner.client.json('POST', `/api/workspaces/${ws}/invites`, { email: m.email, role })
    await m.client.json('POST', `/api/invites/${inv.body.inviteUrl.split('/invite/')[1]}/accept`)
    if (role === 'editor') editor = m
    else viewer = m
  }
  stranger = await person(t.app, 'Stranger')
  chrome = !!ctx().config.chromePath && fs.existsSync(ctx().config.chromePath!)
}, 120_000)

afterEach(() => setProvider(undefined))

const list = async (c = owner.client, id = ws) => (await c.json<SpaceGraphicsList>('GET', `/api/workspaces/${id}/graphics`)).body
async function keep(graphics: KeepGraphic[], c = owner.client, id = ws, projectName = 'Launch video'): Promise<KeepResult> {
  const r = await c.json<KeepResult>('POST', `/api/workspaces/${id}/graphics/keep`, { projectId: 'p1', projectName, graphics })
  expect(r.status, JSON.stringify(r.body)).toBe(200)
  return r.body
}
async function clear(id = ws) {
  await ctx().db.delete(spaceGraphics).where(eq(spaceGraphics.workspaceId, id))
}

const STAT = { kind: 'stat' as const, value: '40%', label: 'of customers renew' }
const TERM = { kind: 'term' as const, text: 'Data 360', sub: 'our platform' }

/** The space's AI for the graphics plan: answers with `beats`; what it was asked is kept. */
function fakePlanner(beats: unknown[]) {
  const asked: Array<{ system: string; prompt: string }> = []
  setProvider({
    id: 'anthropic-key',
    status: async () => ({ available: true, detail: 'fake', model: 'fake' }),
    write: async () => '',
    runAgent: async () => ({ text: '' }),
    structured: (async (req: { system: string; prompt: string }) => {
      asked.push(req)
      return { beats }
    }) as AiProvider['structured'],
  } as AiProvider)
  return asked
}

async function plan(lines: Array<{ start: number; end: number; text: string }>, c = owner.client, id = ws): Promise<BeatPlan> {
  const p = await c.json<ProjectDocResponse>('POST', '/api/projects', { workspaceId: id, name: 'Next video', width: 1920, height: 1080 })
  const r = await c.json<{ id: string }>('POST', '/api/ai/recording/graphics-plan', { projectId: p.body.project.id, from: 0, lines, sound: false })
  expect(r.status, JSON.stringify(r.body)).toBe(200)
  const job = (await getJob(r.body.id))!
  return ((await recordingGraphicsJob(inlineContext({ id: job.id, kind: 'ai.recording.graphics', workspaceId: job.workspaceId, userId: job.userId, projectId: job.projectId, input: job.input }))) as { plan: BeatPlan }).plan
}

/** A picture of the space as Add graphics leaves it: the still's job (its drawing kept there) and its animation. */
async function aPicture(id = ws, userId = owner.userId): Promise<{ stillJobId: string; asset: Asset }> {
  const job = await enqueue(PICTURE_JOB, { workspaceId: id, description: 'A paper boat' }, { workspaceId: id, userId })
  await claimJob(job.id)
  const code = 'function draw(ctx, t, env) { ctx.fillStyle = env.palette.accent; ctx.fillRect(env.W * 0.3, env.H * 0.4, env.W * 0.4, env.H * 0.2); }'
  const env = { width: 160, height: 192, fps: 30, duration: 2, words: [], palette: { canvas: '#0b1830', accent: '#ff5a5f', ink: '#f3f5fa' }, fonts: { headline: 'Inter', body: 'Inter' }, transparent: true }
  await finishJob(job.id, { still: 'data:image/webp;base64,AA', plan: 'p', description: 'A paper boat', code, env }, 'test-worker')
  const work = tmpDir('gfx-test')
  const file = path.join(work, 'boat.webm')
  fs.writeFileSync(file, Buffer.from('not really a video'))
  const row = await createAssetFromFile({ workspaceId: id, userId, filePath: file, name: 'A paper boat (drawn)', mime: 'video/webm', kind: 'video', origin: 'ai', status: 'ready', meta: { width: 160, height: 192, duration: 2 } })
  fs.rmSync(work, { recursive: true, force: true })
  return { stillJobId: job.id, asset: { id: row.id, kind: 'video', name: row.name, src: '', width: 160, height: 192, duration: 2 } as Asset }
}

describe('keeping the graphics put on', () => {
  it('keeps each once: the same graphic again counts a use, not a copy; who may keep, rename and remove', async () => {
    await clear()
    expect(await keep([{ graphic: STAT, layout: 'panel' }, { graphic: TERM, layout: 'band' }], editor.client)).toEqual({ added: 2, used: 0, full: 0 })
    // the same words in other case and punctuation, and the same term with another second line: uses, not copies
    expect(await keep([{ graphic: { kind: 'stat', value: '40%', label: 'Of customers, renew.' } }, { graphic: { kind: 'term', text: 'data 360' } }])).toEqual({ added: 0, used: 2, full: 0 })
    const seen = await list(viewer.client)
    expect(seen.canAdd).toBe(false)
    expect(seen.graphics.map((g) => [g.name, g.uses, g.layout, g.createdByName, g.from?.projectName])).toEqual([
      ['40% of customers renew', 2, 'panel', 'Editor', 'Launch video'],
      ['Data 360 (our platform)', 2, 'band', 'Editor', 'Launch video'],
    ])
    expect((await list(editor.client)).canAdd).toBe(true)
    // a viewer can't keep; someone outside the space sees nothing
    expect((await viewer.client.json('POST', `/api/workspaces/${ws}/graphics/keep`, { graphics: [{ graphic: STAT }] })).status).toBe(403)
    expect((await stranger.client.json('GET', `/api/workspaces/${ws}/graphics`)).status).toBe(404)
    expect((await list(stranger.client, stranger.workspaceId)).graphics).toEqual([])
    // the editor renames what they kept; another editor's graphic only an owner changes
    const [stat, term] = seen.graphics
    expect((await editor.client.json('PATCH', `/api/workspaces/${ws}/graphics/${stat.id}`, { name: '  Renewals   stat ' })).body).toEqual({ ok: true, name: 'Renewals stat' })
    const mine = (await keep([{ graphic: { kind: 'term', text: 'Kept by the owner' } }])).added
    expect(mine).toBe(1)
    const owners = (await list()).graphics.find((g) => g.name === 'Kept by the owner')!
    expect((await editor.client.json('DELETE', `/api/workspaces/${ws}/graphics/${owners.id}`)).status).toBe(403)
    expect((await owner.client.json('DELETE', `/api/workspaces/${ws}/graphics/${term.id}`)).status).toBe(200)
    expect((await stranger.client.json('DELETE', `/api/workspaces/${ws}/graphics/${stat.id}`)).status).toBe(404)
    expect((await list()).graphics.map((g) => g.name)).toEqual(['Renewals stat', 'Kept by the owner'])
    // a graphic that can't be drawn is left out
    expect(await keep([{ graphic: { kind: 'list', items: ['only one'] } }])).toEqual({ added: 0, used: 0, full: 0 })
  })

  it('a full library says so: the graphic is counted as not kept, never dropped in silence', async () => {
    await clear()
    const now = Date.now()
    const rows = Array.from({ length: SAVED_GRAPHICS_MAX }, (_, k) => ({ id: `gr_full${k}`, workspaceId: ws, key: graphicKey({ kind: 'term', text: `Term ${k}` }), name: `Term ${k}`, graphic: { kind: 'term' as const, text: `Term ${k}` }, uses: 1, lastUsedAt: now, createdBy: owner.userId, createdAt: now }))
    for (let i = 0; i < rows.length; i += 100) await ctx().db.insert(spaceGraphics).values(rows.slice(i, i + 100))
    expect(await keep([{ graphic: STAT }, { graphic: { kind: 'term', text: 'Term 7' } }])).toEqual({ added: 0, used: 1, full: 1 })
    await clear()
  })

  it('a picture is kept with its animation and its drawing; one of another space’s files is not', async () => {
    await clear()
    const pic = await aPicture()
    const theirs = await aPicture(stranger.workspaceId, stranger.userId)
    const boat = { kind: 'picture' as const, description: 'A paper boat sailing across a bowl of water' }
    expect(await keep([{ graphic: { kind: 'picture', description: 'A cat' }, picture: { assetId: theirs.asset.id, still: 'data:image/webp;base64,AA', rendered: 2, stillJobId: theirs.stillJobId } }])).toEqual({ added: 0, used: 0, full: 0 })
    expect(await keep([{ graphic: boat, layout: 'screen', picture: { assetId: pic.asset.id, still: 'data:image/webp;base64,BB', rendered: 2, stillJobId: pic.stillJobId } }])).toEqual({ added: 1, used: 0, full: 0 })
    const [saved] = (await list()).graphics
    expect(saved.picture).toMatchObject({ assetId: pic.asset.id, still: 'data:image/webp;base64,BB', rendered: 2, canRender: true, asset: { id: pic.asset.id } })
    const row = (await ctx().db.select().from(spaceGraphics).where(eq(spaceGraphics.id, saved.id)))[0]
    expect(row.drawing?.code).toContain('function draw')
    // the drawing never goes to the browser
    expect(JSON.stringify(await list())).not.toContain('function draw')
  })
})

describe('the library offered first', () => {
  const said = [
    { start: 0.5, end: 3, text: 'Hello and welcome back.' },
    { start: 20, end: 24, text: 'Last year 40% of customers renew their plan.' },
    { start: 50, end: 54, text: 'And 45% of customers renew a second time.' },
  ]

  it('without an AI, a number code finds is offered the saved one with the same words; other words are not', async () => {
    await clear()
    await keep([{ graphic: { kind: 'stat', value: '40%', label: 'of customers renew their plan' }, layout: 'band' }])
    const [savedStat] = (await list()).graphics
    setProvider({ id: 'anthropic-key', status: async () => ({ available: false, detail: 'no key' }) } as unknown as AiProvider)
    const out = await plan(said)
    expect(out.beats.find((b) => b.start === 20)).toMatchObject({ graphic: { kind: 'stat', value: '40%', label: 'of customers renew their plan' }, library: { id: savedStat.id }, layout: 'band' })
    expect(out.beats.find((b) => b.start === 50)?.library).toBeUndefined()
  })

  it('the AI is shown the saved graphics and picks one; a pick that doesn’t fit what is said is not reused', async () => {
    await clear()
    await keep([{ graphic: STAT, layout: 'band' }, { graphic: TERM }], editor.client)
    await keep([{ graphic: STAT }])
    const saved = (await list()).graphics
    const stat = saved.find((g) => g.graphic.kind === 'stat')!
    // the other space's graphics never reach this plan
    await keep([{ graphic: { kind: 'term', text: 'Someone else’s secret' } }], stranger.client, stranger.workspaceId)
    const asked = fakePlanner([
      { from: 2, to: 2, kind: 'stat', why: 'a number: 40%', saved: 'G1' },
      { from: 3, to: 3, kind: 'stat', why: 'a number: 45%', value: '45%', label: 'renew a second time', saved: 'G1' },
    ])
    const out = await plan(said)
    const prompt = asked[0].prompt
    expect(prompt).toContain('THE SPACE’S SAVED GRAPHICS (2, most used first)')
    expect(prompt).toContain('- G1: A number: 40% of customers renew\n- G2: A term or name: Data 360 (our platform)')
    expect(prompt).not.toContain('Someone else’s secret')
    const [a, b] = out.beats.filter((x) => x.start >= 20)
    expect(a).toMatchObject({ graphic: STAT, library: { id: stat.id, savedAt: stat.createdAt }, layout: 'band' })
    // 45% is said, not 40%: the AI's own graphic, not the saved one
    expect(b.library).toBeUndefined()
    expect(b.graphic).toMatchObject({ kind: 'stat', value: '45%' })
  })

  it('a saved picture comes drawn, with its animation, and is rendered again at another length without the AI', async ({ skip }) => {
    await clear()
    const pic = await aPicture()
    const boat = { kind: 'picture' as const, description: 'A paper boat sailing across a bowl of water' }
    await keep([{ graphic: boat, picture: { assetId: pic.asset.id, still: 'data:image/webp;base64,BB', rendered: 2, stillJobId: pic.stillJobId } }])
    const [saved] = (await list()).graphics as SavedGraphic[]
    const asked = fakePlanner([{ from: 2, to: 2, kind: 'picture', why: 'a picture: a boat', picture: 'A paper boat sailing across a bowl of water.' }])
    const out = await plan([{ start: 0.5, end: 3, text: 'Hello.' }, { start: 20, end: 24, text: 'Picture a paper boat sailing across a bowl of water.' }])
    expect(asked.length).toBe(1)
    const b = out.beats.find((x) => x.start === 20)!
    // on, though the AI's own pictures start off: it costs nothing
    expect(b).toMatchObject({ on: true, library: { id: saved.id }, drawing: { jobId: '', still: 'data:image/webp;base64,BB', rendered: 2, saved: saved.id, asset: { id: pic.asset.id } } })
    // only this space's saved drawing can be rendered
    const p = await owner.client.json<ProjectDocResponse>('POST', '/api/projects', { workspaceId: ws, name: 'Boat', width: 1920, height: 1080 })
    const theirs = await stranger.client.json('POST', '/api/ai/recording/graphics-picture/render', { projectId: p.body.project.id, savedId: saved.id, duration: 3 })
    expect([403, 404]).toContain(theirs.status)
    expect((await owner.client.json('POST', '/api/ai/recording/graphics-picture/render', { projectId: p.body.project.id, duration: 3 })).status).toBe(400)
    if (!chrome) return skip()
    const rr = await owner.client.json<Job>('POST', '/api/ai/recording/graphics-picture/render', { projectId: p.body.project.id, savedId: saved.id, duration: 3, name: 'boat' })
    expect(rr.status, JSON.stringify(rr.body)).toBe(200)
    const job = await claimJob(rr.body.id)
    expect(job.kind).toBe(PICTURE_RENDER_JOB)
    const made = await recordingPictureRenderJob(inlineContext({ id: job.id, kind: job.kind as never, workspaceId: job.workspaceId, userId: job.userId, projectId: job.projectId, input: job.input }))
    expect(asked.length).toBe(1)
    expect(made.asset.duration).toBeGreaterThan(2.7)
    expect(made.asset.duration).toBeLessThan(3.3)
    // and another space's saved id finds nothing
    const other = await recordingPictureRenderJob(inlineContext({ id: 'x', kind: PICTURE_RENDER_JOB as never, workspaceId: stranger.workspaceId, userId: stranger.userId, projectId: null, input: { workspaceId: stranger.workspaceId, projectId: 'p', savedId: saved.id, duration: 3 } })).catch((e: Error) => e)
    expect(other).toBeInstanceOf(Error)
  }, 120_000)
})
