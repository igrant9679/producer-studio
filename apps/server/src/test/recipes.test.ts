// Recipes (roadmap step 15): saved, renamed and deleted by whom they should be; a run starts a job for each recording or
// none at all; and a job edits a recording the way a person would with the same choices. The AI, the stock libraries and
// the cut-out model are stand-ins; ffmpeg is real. Transcripts are stored on the recordings, so no whisper runs here.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { eq } from 'drizzle-orm'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { type Project, type Recipe, type RecipeResult, type RecipeSteps, RECIPE_MAX, type Transcript, type TranscriptWord, isCutawayItem, uid } from '@producer/core'
import { type AiProvider, setProvider } from '../ai/provider'
import { recipeRunJob } from '../ai/recipes'
import { STOCK } from '../ai/stock-check'
import { ctx } from '../context'
import { assets, jobs, projects, spaceRecipes } from '../db/schema'
import { type JobRow, getJob } from '../jobs/queue'
import { inlineContext } from '../jobs/worker'
import { setMattingMissingForTests } from '../media/matting'
import { ffmpeg } from '../media/proc'
import { processAsset } from '../media/process'
import { createAssetFromFile } from '../services/assets'
import { type Client, setup, signup } from './helpers'

const real = { ...STOCK }
let owner: Client
let editor: Client
let viewer: Client
let stranger: Client
let ws = ''
let elsewhere = ''
let ownerId = ''
let dir = ''
let clip = ''

const steps = (o: Partial<RecipeSteps> = {}): RecipeSteps => ({ cuts: [], zooms: 'none', voice: false, look: null, captions: null, graphics: false, cutaways: false, shorts: 0, posts: false, ...o })

/** Words 0.3 s long, 0.05 s between; `|n` is a pause. */
function said(script: string): Transcript {
  const words: TranscriptWord[] = []
  let t = 0.4
  for (const tok of script.split(/\s+/).filter(Boolean)) {
    if (tok.startsWith('|')) t += Number(tok.slice(1))
    else {
      words.push({ w: tok, start: Math.round(t * 1000) / 1000, end: Math.round((t + 0.3) * 1000) / 1000 })
      t += 0.35
    }
  }
  return { language: 'en', engine: 'whisper', sounds: [], segments: [{ start: words[0].start, end: words.at(-1)!.end, text: words.map((w) => w.w).join(' '), words }] } as Transcript
}
const SCRIPT =
  'Our price is ninety dollars. |1 Our price is ninety nine dollars a month. |1.5 That covers um everything you could want |1.5 and growth was forty percent last year. |1 ' +
  // sentences with no word in common, so none reads as another take
  Array.from({ length: 14 }, (_, i) => Array.from({ length: 8 }, (_, k) => `w${i}x${k}`).join(' ') + '.').join(' |0.2 ')
const transcript = said(SCRIPT)
const LENGTH = Math.ceil(transcript.segments[0].end + 1)

async function recording(o: { name?: string; kind?: string; status?: string; hasAudio?: boolean; transcript?: Transcript | null; workspaceId?: string; real?: boolean } = {}): Promise<string> {
  if (o.real) {
    const row = await createAssetFromFile({ workspaceId: ws, userId: ownerId, filePath: clip, name: o.name ?? 'My talk.mp4', mime: 'video/mp4', kind: 'video', origin: 'upload' })
    await processAsset(row.id, inlineContext({ id: 't', kind: 'asset.process', workspaceId: ws, userId: ownerId, projectId: null, input: {} }))
    const [now] = await ctx().db.select().from(assets).where(eq(assets.id, row.id))
    await ctx().db.update(assets).set({ meta: { ...now.meta, transcript } }).where(eq(assets.id, row.id))
    return row.id
  }
  const id = uid('as')
  const space = o.workspaceId ?? ws
  const now = Date.now()
  await ctx().db.insert(assets).values({
    id, workspaceId: space, kind: o.kind ?? 'video', name: o.name ?? 'My talk.mp4', mime: 'video/mp4', status: o.status ?? 'ready', sourceKey: `ws/${space}/assets/${id}/source.mp4`,
    meta: { duration: LENGTH, width: 1280, height: 720, hasAudio: o.hasAudio ?? true, ...(o.transcript === null ? {} : { transcript: o.transcript ?? transcript }) },
    createdBy: ownerId, createdAt: now, updatedAt: now,
  })
  return id
}

type Ask = { system: string; prompt: string; images?: unknown[] }
/** A stand-in AI answering by what it is asked for: the takes, the framing, the graphics, the shorts. */
function fakeAi(answers: { takes?: unknown; framing?: unknown; beats?: unknown; moments?: unknown; claims?: unknown } = {}, available = true) {
  const asked: string[] = []
  setProvider({
    id: 'anthropic-key',
    status: async () => (available ? { available: true, detail: 'fake', model: 'fake' } : { available: false, detail: 'No AI key is set.', model: '' }),
    write: async () => '',
    runAgent: async () => ({ text: '' }),
    structured: (async (req: Ask) => {
      const what = req.images?.length ? 'framing' : /^You check the title/.test(req.system) ? 'claims' : /THE TRANSCRIPT \(\d+ lines\)/.test(req.prompt) && /short/i.test(req.system.slice(0, 300)) ? 'moments' : /graphic/i.test(req.system.slice(0, 600)) ? 'beats' : 'takes'
      asked.push(what)
      const a = { takes: { decisions: [] }, framing: { people: 0, parts: [] }, beats: { beats: [] }, moments: { moments: [] }, claims: { parts: [] }, ...answers }[what]
      if (a instanceof Error) throw a
      return a
    }) as AiProvider['structured'],
  } as AiProvider)
  return asked
}

let made = 0
async function recipe(s: Partial<RecipeSteps>, name = `Recipe ${++made}`): Promise<Recipe> {
  await ctx().db.delete(spaceRecipes).where(eq(spaceRecipes.workspaceId, ws))
  const r = await owner.json<{ recipe: Recipe }>('POST', `/api/workspaces/${ws}/recipes`, { name, steps: steps(s) })
  expect(r.status, JSON.stringify(r.body)).toBe(200)
  return r.body.recipe
}
const start = (r: Recipe, assetIds: string[], as = owner) => as.json<{ batch: string; jobIds: string[]; message?: string }>('POST', `/api/workspaces/${ws}/recipes/${r.id}/run`, { assetIds })
const ctxOf = (j: JobRow) => inlineContext({ id: j.id, kind: j.kind, workspaceId: j.workspaceId, userId: j.userId, projectId: j.projectId, input: j.input })

/** Runs a recipe on one recording here, the job ending the way the worker ends it. */
async function run(s: Partial<RecipeSteps>, assetId: string): Promise<{ result: RecipeResult; docs: Project[]; job: JobRow }> {
  const r = await start(await recipe(s), [assetId])
  expect(r.status, JSON.stringify(r.body)).toBe(200)
  const job = (await getJob(r.body.jobIds[0]))!
  const result = await recipeRunJob(ctxOf(job))
  await ctx().db.update(jobs).set({ status: 'done', result: result as never }).where(eq(jobs.id, job.id))
  const docs = []
  for (const m of result.made) docs.push((await ctx().db.select().from(projects).where(eq(projects.id, m.projectId)))[0].doc as Project)
  return { result, docs, job }
}
const clips = (p: Project) => p.tracks.flatMap((t) => t.items).filter((i) => i.type === 'video' && !isCutawayItem(i))
const ends = (p: Project) => Math.max(...clips(p).map((i) => i.start + i.duration))

beforeAll(async () => {
  const t = await setup()
  const o = await signup(t.app, 'Olu Owner')
  owner = o.client
  ownerId = (await owner.json('GET', '/api/auth/me')).body.user.id
  ws = (await owner.json('POST', '/api/workspaces', { name: 'Recipes' })).body.id
  const join = async (role: string) => {
    const m = await signup(t.app, role)
    const inv = await owner.json('POST', `/api/workspaces/${ws}/invites`, { email: m.email, role })
    expect((await m.client.json('POST', `/api/invites/${inv.body.inviteUrl.split('/invite/')[1]}/accept`)).status).toBe(200)
    return m.client
  }
  editor = await join('editor')
  viewer = await join('viewer')
  const s = await signup(t.app, 'Stranger')
  stranger = s.client
  elsewhere = s.workspaceId
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'recipes-'))
  clip = path.join(dir, 'talk.mp4')
  await ffmpeg(['-y', '-f', 'lavfi', '-i', `testsrc=size=320x180:rate=10:duration=${LENGTH}`, '-f', 'lavfi', '-i', `sine=frequency=300:sample_rate=48000:d=${LENGTH},volume='if(lt(mod(t,1.5),0.9),0.25,0)':eval=frame`, '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', clip])
}, 120_000)
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))
afterEach(async () => {
  setProvider(undefined)
  setMattingMissingForTests(null)
  Object.assign(STOCK, real)
  await ctx().db.update(jobs).set({ status: 'cancelled' }).where(eq(jobs.status, 'queued'))
})

describe('the saved recipes', () => {
  const url = () => `/api/workspaces/${ws}/recipes`
  it('an editor saves one, everyone in the space sees it, and nobody else', async () => {
    const r = await editor.json('POST', url(), { name: '  Weekly talk ', steps: steps({ cuts: ['pause'], shorts: 99 }) })
    expect(r.status).toBe(200)
    expect(r.body.recipe).toMatchObject({ name: 'Weekly talk', uses: 0, createdByName: 'editor', steps: { cuts: ['pause'], shorts: 10 } })
    const seen = await viewer.json('GET', url())
    expect(seen.body).toMatchObject({ canEdit: false, recipes: [{ name: 'Weekly talk', createdByName: 'editor' }] })
    expect((await owner.json('GET', url())).body.canEdit).toBe(true)
    expect((await stranger.json('GET', url())).status).toBeGreaterThanOrEqual(403)
    expect((await viewer.json('POST', url(), { name: 'Mine', steps: steps({ voice: true }) })).status).toBe(403)
  })
  it('refuses an empty one, a name already taken, and one past the limit', async () => {
    await recipe({ voice: true }, 'Taken')
    expect((await owner.json('POST', url(), { name: 'Nothing', steps: steps({ posts: true }) })).status).toBe(400)
    expect((await owner.json('POST', url(), { name: 'tAkEn', steps: steps({ voice: true }) })).status).toBe(409)
    for (let i = 1; i < RECIPE_MAX; i++) expect((await owner.json('POST', url(), { name: `n${i}`, steps: steps({ voice: true }) })).status).toBe(200)
    expect((await owner.json('POST', url(), { name: 'one more', steps: steps({ voice: true }) })).status).toBe(409)
  })
  it('is changed and deleted by an owner or whoever saved it', async () => {
    const mine = await recipe({ voice: true }, 'The owner’s')
    const theirs = (await editor.json('POST', url(), { name: 'The editor’s', steps: steps({ voice: true }) })).body.recipe as Recipe
    expect((await editor.json('PATCH', `${url()}/${mine.id}`, { name: 'x' })).status).toBe(403)
    expect((await editor.json('DELETE', `${url()}/${mine.id}`)).status).toBe(403)
    expect((await editor.json('PATCH', `${url()}/${theirs.id}`, { name: 'The owner’s' })).status).toBe(409)
    expect((await editor.json('PATCH', `${url()}/${theirs.id}`, { steps: steps() })).status).toBe(400)
    expect((await owner.json('PATCH', `${url()}/${theirs.id}`, { name: 'Renamed', steps: steps({ zooms: 'quick' }) })).body.recipe).toMatchObject({ name: 'Renamed', steps: { zooms: 'quick', voice: false } })
    expect((await editor.json('DELETE', `${url()}/${theirs.id}`)).status).toBe(200)
    // asked for through a space of their own, another space's recipe isn't there
    const away = `/api/workspaces/${elsewhere}/recipes/${mine.id}`
    expect((await stranger.json('PATCH', away, { name: 'Taken over' })).status).toBe(404)
    expect((await stranger.json('DELETE', away)).status).toBe(404)
    expect((await stranger.json('POST', `${away}/run`, { assetIds: [await recording({ workspaceId: elsewhere })] })).status).toBe(404)
    expect((await owner.json('GET', url())).body.recipes.map((r: Recipe) => r.name)).toEqual(['The owner’s'])
  })
})

describe('starting a run', () => {
  it('makes a job for each recording, each once, with the steps as they are now', async () => {
    const r = await recipe({ voice: true }, 'Batch')
    const [a, b] = [await recording({ name: 'One.mp4' }), await recording({ name: 'Two.mp4' })]
    const s = await start(r, [a, b, a], editor)
    expect(s.body.jobIds).toHaveLength(2)
    await owner.json('PATCH', `/api/workspaces/${ws}/recipes/${r.id}`, { steps: steps({ zooms: 'slow' }) })
    const job = (await getJob(s.body.jobIds[0]))!
    expect(job.kind).toBe('recipe.run')
    expect(job.input).toMatchObject({ assetId: a, recipeName: 'Batch', batch: s.body.batch, steps: { voice: true, zooms: 'none' } })
    const runs = (await viewer.json('GET', `/api/workspaces/${ws}/recipe-runs`)).body.runs.filter((x: { batch: string }) => x.batch === s.body.batch)
    expect(runs.map((x: { assetName: string; status: string }) => [x.assetName, x.status]).sort()).toEqual([['One.mp4', 'queued'], ['Two.mp4', 'queued']])
    expect((await owner.json('GET', `/api/workspaces/${ws}/recipes`)).body.recipes[0].uses).toBe(2)
    expect((await stranger.json('GET', `/api/workspaces/${ws}/recipe-runs`)).status).toBeGreaterThanOrEqual(403)
    // the same recipe on a recording it is already working on
    expect((await start(r, [a])).status).toBe(409)
  })
  it('starts nothing when one of them can’t be edited', async () => {
    const r = await recipe({ voice: true })
    const good = await recording()
    const other = await recording({ workspaceId: elsewhere })
    const binned = await recording()
    await ctx().db.update(assets).set({ trashedAt: Date.now() }).where(eq(assets.id, binned))
    const bad: Array<[string, number]> = [
      [await recording({ kind: 'image' }), 400],
      [await recording({ hasAudio: false }), 400],
      [await recording({ status: 'processing' }), 409],
      [await recording({ status: 'error' }), 409],
      [other, 404],
      [binned, 404],
      ['nope', 404],
    ]
    for (const [id, status] of bad) expect((await start(r, [good, id])).status).toBe(status)
    expect((await ctx().db.select().from(jobs).where(eq(jobs.kind, 'recipe.run'))).filter((j) => j.input.recipeId === r.id)).toEqual([])
    expect((await start(r, [good], viewer)).status).toBe(403)
    expect((await start(r, [])).status).toBe(400)
  })
  it('keeps twenty recordings at once for a space', async () => {
    const r = await recipe({ voice: true })
    const ids = []
    for (let i = 0; i < 21; i++) ids.push(await recording())
    expect((await start(r, ids)).status).toBe(400)
    expect((await start(r, ids.slice(0, 19))).status).toBe(200)
    expect((await start(r, ids.slice(19))).status).toBe(409)
    expect((await start(r, ids.slice(20))).status).toBe(200)
  })
})

describe('an agent', () => {
  let keys: { edit: string; read: string }
  let n = 0
  async function tool(name: string, args: Record<string, unknown> = {}, access: 'edit' | 'read' = 'edit') {
    keys ??= { edit: await key('edit'), read: await key('read') }
    const { app } = await setup()
    const res = await app.request('/api/mcp', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${keys[access]}` }, body: JSON.stringify({ jsonrpc: '2.0', id: ++n, method: 'tools/call', params: { name, arguments: args } }) })
    const body = await res.text()
    if (!body.includes('"result"')) throw new Error(`${res.status} ${body}`)
    const r = (JSON.parse(body) as { result: { isError?: boolean; content: Array<{ text: string }> } }).result
    const text = r.content[0].text
    return { isError: !!r.isError, text, data: r.isError ? undefined : JSON.parse(text) }
  }
  const key = async (access: string) => (await owner.json('POST', `/api/agents/spaces/${ws}/keys`, { name: access, access })).body.secret as string

  it('runs a recipe that asks no AI, and follows it', async () => {
    const r = await recipe({ cuts: ['pause'], captions: { from: 'brand' } }, 'Plain')
    const listed = (await tool('list_recipes', {}, 'read')).data
    expect(listed.recipes).toEqual([{ recipeId: r.id, name: 'Plain', does: ['Cut pauses', 'Captions in your brand’s look'], usesAi: false, savedBy: 'Olu Owner', runOn: 0 }])
    const id = await recording({ name: 'For the agent.mp4' })
    expect((await tool('run_recipe', { recipeId: r.id, assetIds: [id] }, 'read')).text).toMatch(/only reads/)
    const s = (await tool('run_recipe', { recipeId: r.id, assetIds: [id] })).data
    expect(s).toMatchObject({ ok: true, started: true, jobs: [expect.any(String)] })
    const job = (await getJob(s.jobs[0]))!
    const result = await recipeRunJob(ctxOf(job))
    await ctx().db.update(jobs).set({ status: 'done', result: result as never }).where(eq(jobs.id, job.id))
    const done = (await tool('get_job', { jobId: job.id })).data
    expect(done).toMatchObject({ status: 'done', projects: [{ projectId: result.made[0].projectId, kind: 'video' }], did: result.did })
    expect((await tool('list_recipes')).data.runs[0]).toMatchObject({ jobId: job.id, recording: 'For the agent.mp4', status: 'done' })
  })
  it('never starts one that spends the space’s AI: the price and a link for the person', async () => {
    fakeAi()
    const r = await recipe({ cuts: ['retake'], shorts: 2 }, 'Costs')
    const [a, b] = [await recording(), await recording()]
    const x = (await tool('run_recipe', { recipeId: r.id, assetIds: [a, b] })).data
    expect(x).toMatchObject({ started: false, price: expect.stringMatching(/roughly .*for these 2 recordings \(about 6 questions\)/) })
    const url = new URL(x.url, 'http://x')
    expect([url.pathname, url.searchParams.get('run'), url.searchParams.get('on')]).toEqual(['/recipes', r.id, `${a},${b}`])
    expect((await ctx().db.select().from(jobs).where(eq(jobs.kind, 'recipe.run'))).filter((j) => j.input.recipeId === r.id)).toEqual([])
    expect((await tool('run_recipe', { recipeId: 'nope', assetIds: [a] })).text).toMatch(/No recipe nope/)
    expect((await tool('run_recipe', { recipeId: r.id, assetIds: [await recording({ workspaceId: elsewhere })] })).text).toMatch(/No recording/)
  })
})

describe('a run', () => {
  it('cuts, zooms, grades and captions into a new project, and leaves the recording alone', async () => {
    const asked = fakeAi()
    const id = await recording({ name: 'Monday talk.mp4' })
    const { result, docs } = await run({ cuts: ['retake', 'restart', 'pause', 'filler'], zooms: 'quick', look: 'warm-gold', captions: { from: 'brand' }, posts: true }, id)
    expect(asked).toEqual(['takes'])
    expect(result.made).toHaveLength(1)
    expect(result.made[0]).toMatchObject({ kind: 'video', name: expect.stringMatching(/^Monday talk \(Recipe \d+\)$/) })
    expect(result.posts).toBe(true)
    const [p] = docs
    expect([p.width, p.height]).toEqual([1280, 720])
    expect(clips(p).length).toBeGreaterThan(1)
    expect(ends(p)).toBeLessThan(LENGTH - 3)
    expect(result.made[0].seconds).toBeCloseTo(ends(p), 0)
    expect(p.tracks.some((t) => t.kind === 'caption' && t.items.length > 3)).toBe(true)
    expect(p.tracks.flatMap((t) => t.items).some((i) => i.type === 'adjustment' && i.name === 'Look: Warm Gold')).toBe(true)
    expect(result.did.join('; ')).toMatch(/^\d+ cuts?: \d:\d\d is now 0:\d\d; Zooms added; Look added; Captions added/)
    const [row] = await ctx().db.select().from(assets).where(eq(assets.id, id))
    expect(row.meta?.transcript).toEqual(transcript)
    expect((await ctx().db.select().from(projects).where(eq(projects.id, result.made[0].projectId)))[0]).toMatchObject({ workspaceId: ws, name: result.made[0].name })
  })
  it('asks no AI when nothing in the recipe needs it', async () => {
    const asked = fakeAi()
    const { result, docs } = await run({ cuts: ['pause', 'filler'] }, await recording())
    expect(asked).toEqual([])
    // the repeated line stays: the recipe doesn't cut those
    expect(clips(docs[0])[0].start).toBe(0)
    expect(result.did).toHaveLength(1)
  })
  it('with no AI: the last take of each repeat stays and the graphics are left out, both said', async () => {
    fakeAi({}, false)
    const { result } = await run({ cuts: ['retake'], graphics: true, captions: { from: 'brand' } }, await recording())
    expect(result.did[0]).toMatch(/^\d+ cut/)
    expect(result.did).toContain('Captions added')
    expect(result.look.join(' ')).toMatch(/No AI key is set/)
  })
  it('says how many cuts it left because they weren’t sure', async () => {
    // “um” run into the words beside it: there is nowhere quiet to cut
    const tight = structuredClone(transcript)
    const w = tight.segments[0].words!
    const k = w.findIndex((x) => x.w === 'um')
    w[k] = { ...w[k], start: w[k - 1].end, end: w[k + 1].start }
    const { result } = await run({ cuts: ['filler'] }, await recording({ transcript: tight }))
    expect(result.look).toEqual([expect.stringMatching(/^1 cut was left out because Producer wasn’t sure/)])
  })
  it('a step that goes wrong is left out and said, and the rest is made', async () => {
    fakeAi({ beats: new Error('the AI is overloaded'), moments: new Error('the AI is overloaded') })
    // a recording whose file can't be read: its voice can't be polished
    const { result, docs } = await run({ cuts: ['pause'], voice: true, graphics: true, shorts: 2, captions: { from: 'brand' } }, await recording())
    expect(result.look).toHaveLength(3)
    expect(result.look[0]).toMatch(/^The voice polish: left out \(.+\)\.$/)
    expect(result.did).not.toContain('Voice polished')
    expect(result.did).toContain('Captions added')
    expect(docs).toHaveLength(1)
  })
  it('run again after a restart, writes its projects once', async () => {
    fakeAi()
    const { result, job } = await run({ cuts: ['pause'] }, await recording())
    const again = await recipeRunJob(ctxOf(job))
    expect(again.made.map((m) => m.projectId)).toEqual(result.made.map((m) => m.projectId))
    expect((await ctx().db.select().from(projects).where(eq(projects.workspaceId, ws))).filter((p) => p.id.includes(job.id))).toHaveLength(1)
  })
  it('a recording with nothing said in it keeps what needs no words', async () => {
    const { result, docs } = await run({ cuts: ['pause'], look: 'noir', captions: { from: 'brand' }, shorts: 2 }, await recording({ transcript: { language: 'en', engine: 'whisper', sounds: [], segments: [] } as never }))
    expect(result.did).toEqual(['Look added'])
    expect(result.look[0]).toMatch(/No speech was heard/)
    expect(clips(docs[0])).toHaveLength(1)
  })
  it('a recording deleted while it waited fails, with nothing made', async () => {
    const id = await recording()
    const r = await start(await recipe({ zooms: 'slow' }), [id])
    await ctx().db.update(assets).set({ trashedAt: Date.now() }).where(eq(assets.id, id))
    const job = (await getJob(r.body.jobIds[0]))!
    await expect(recipeRunJob(ctxOf(job))).rejects.toThrow('This recording isn’t in the space any more')
    expect((await ctx().db.select().from(projects)).filter((p) => p.id.includes(job.id))).toEqual([])
  })

  it('polishes the voice once, puts on graphics and cutaways, and makes the shorts', async () => {
    ctx().config.freeMedia = true
    STOCK.search = (async (q: { media?: string }) => (q.media === 'photo' ? [] : [{ id: 'v1', url: 'https://example/v1', pageUrl: 'https://example/page/v1', author: 'A. Filmer', authorUrl: '', previewImage: '', duration: 8, width: 1280, height: 720, kind: 'video', source: 'commons', licence: 'CC BY 4.0' }])) as typeof STOCK.search
    STOCK.download = (async () => {
      const file = path.join(dir, `stock-${uid('f')}.mp4`)
      await ffmpeg(['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=24:duration=6', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', file])
      return { file, mime: 'video/mp4', provider: 'commons', model: 'v1' }
    }) as unknown as typeof STOCK.download
    STOCK.shows = async () => ({ shows: true, reason: 'boats in a harbour' })
    setMattingMissingForTests('The cut-out model isn’t on this server.')
    const beats = { beats: [{ from: 2, to: 2, kind: 'stat', why: 'a number', value: '40%', label: 'growth' }, { from: 8, to: 9, kind: 'cutaway', why: 'boats', search: 'harbour boats' }, { from: 12, to: 13, kind: 'picture', why: 'a drawing', picture: 'a boat drawn in chalk' }] }
    fakeAi({ beats, moments: { moments: [{ fromLine: 4, toLine: 10, title: 'Boats', hook: 'Boats, today', why: 'boats' }, { fromLine: 11, toLine: 17, title: 'More boats', hook: 'More of them', why: 'more' }] } })
    const id = await recording({ real: true, name: 'Harbour.mp4' })
    const full = { cuts: ['retake', 'pause', 'filler'], voice: true, graphics: true, cutaways: true, captions: { from: 'brand' }, shorts: 1 } satisfies Partial<RecipeSteps>
    const { result, docs } = await run(full, id)
    expect(result.did).toEqual([expect.stringMatching(/cut/), 'Voice polished', '1 graphic', '1 cutaway', 'Captions added', '1 short'])
    expect(result.made.map((m) => [m.kind, m.name])).toEqual([['video', expect.stringMatching(/^Harbour \(/)], ['short', 'Boats']])
    const [p, short] = docs
    const copy = clips(p)[0] as { assetId: string }
    expect(copy.assetId).not.toBe(id)
    expect(p.assets[copy.assetId].transcript?.segments.length).toBe(1)
    expect(p.tracks.flatMap((t) => t.items).filter(isCutawayItem)).toHaveLength(1)
    expect(short.height).toBeGreaterThan(short.width)
    expect((clips(short)[0] as { assetId: string }).assetId).toBe(copy.assetId)
    // said: the drawing left for a person's yes, and the shorts framed without the model
    expect(result.look.join(' ')).toMatch(/1 picture your AI suggested was left out/)
    expect(result.look.join(' ')).toMatch(/framed from the middle/)
    const polished = async () => (await ctx().db.select().from(assets).where(eq(assets.workspaceId, ws))).filter((a) => (a.meta?.derivedFrom as { assetId?: string } | undefined)?.assetId === id).length
    expect(await polished()).toBe(1)
    // a second recipe uses the polished copy there is, and a cutaway nobody filmed is left out
    STOCK.shows = async () => ({ shows: false, reason: 'a car park' })
    const second = await run({ ...full, shorts: 0 }, id)
    expect(await polished()).toBe(1)
    expect(second.result.did).not.toContain('1 cutaway')
    expect(second.result.did).toContain('1 graphic')
    expect(second.result.look.join(' ')).toMatch(/1 cutaway was left out/)
    // run on the polished copy itself, it isn't polished again
    const third = await run({ voice: true, zooms: 'slow' }, copy.assetId)
    expect(third.result.did).toEqual(['Voice polished already', 'Zooms added'])
  }, 180_000)
})
