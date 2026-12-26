// A rough cut before the money is spent (roadmap step 39): the video with its voice, music and free pictures, a sketch
// where a picture would have to be paid for, only what changed sketched again, one scene revised from a comment, and
// the finished video using what the rough cut already made. Kokoro and the AI are stand-ins; the rest is real.
import { and, eq } from 'drizzle-orm'
import sharp from 'sharp'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { type Project, type ProjectDocResponse, type RoughCutView, type ScriptScene, type TextItem, itemEnd, roughFaults } from '@producer/core'
import { ctx } from '../context'
import { assets, jobs } from '../db/schema'
import { type AiProvider, setProvider } from '../ai/provider'
import { setAgentWait } from '../agents/common'
import type { Agent } from '../agents/keys'
import { callAgentTool } from '../agents/tools'
import { SHEET, produceRough } from '../ai/roughCut'
import { tts } from '../ai/tts'
import { getJob } from '../jobs/queue'
import { inlineContext } from '../jobs/worker'
import { ffmpeg } from '../media/proc'
import { Night, readRecordings } from '../rehearsal/night'
import { type Client, produceAssembleHere, setup, signup } from './helpers'

let app: Awaited<ReturnType<typeof setup>>['app']
let client: Client
let workspaceId = ''
let userId = ''
let spoken = 0

const brief = { title: 'Bees at work', audience: 'Families', goal: 'Plant flowers', tone: 'Friendly', template: 'studio-dark', voice: 'af_heart', aspect: '16:9' as const, source: 'idea' as const, idea: 'Why bees matter', visualKinds: ['motion', 'diagram', 'drawn', 'image'] as const, music: 'ambient', cards: true }
const scenes: ScriptScene[] = [
  { id: 's01', title: 'Hook', headline: 'Meet the bee', narration: 'A bee visits a thousand flowers a day.', footage: [], visual: { kind: 'drawn', prompt: 'A bee flies from flower to flower' } },
  { id: 's02', title: 'How', headline: 'Three steps', narration: 'It lands, it drinks, it carries pollen on.', footage: [], visual: { kind: 'diagram', diagram: { type: 'steps', items: ['Lands', 'Drinks', 'Carries'] } } },
  { id: 's03', title: 'Close', headline: 'Plant one flower', narration: 'Plant one flower this week.', footage: [], visual: { kind: 'image', prompt: 'A child plants a flower in a garden' } },
]

/** An AI that answers each structured() call with `answer`, and keeps what it was asked. */
const asked: Array<{ system: string; prompt: string }> = []
function ai(answer: (req: { system: string; prompt: string }) => unknown) {
  setProvider({
    id: 'anthropic-key',
    status: async () => ({ available: true, detail: 'fake', model: 'fake' }),
    write: async () => '',
    runAgent: async () => ({ text: '' }),
    structured: (async (req: { system: string; prompt: string }) => {
      asked.push({ system: req.system, prompt: req.prompt })
      return answer(req)
    }) as AiProvider['structured'],
  } as unknown as AiProvider)
}
const shapes = [
  { shape: 'line', tone: 'mid', filled: false, points: [10, 66, 150, 66] },
  { shape: 'oval', tone: 'ink', filled: true, points: [80, 45, 14, 9] },
  { shape: 'oval', tone: 'accent', filled: true, points: [110, 55, 6, 6] },
]
/** Sketches every scene it is asked for. */
const sketcher = (req: { prompt: string }) => ({ sketches: [...req.prompt.matchAll(/^(s\d+) \(/gm)].map((m) => ({ id: m[1], shapes })) })

beforeAll(async () => {
  const t = await setup()
  app = t.app
  const u = await signup(t.app, 'Rough')
  client = u.client
  workspaceId = u.workspaceId
  userId = (await client.json<{ user: { id: string } }>('GET', '/api/auth/me')).body.user.id
  vi.spyOn(tts, 'synthesize').mockImplementation(async (_text, out) => {
    spoken++
    await ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=24000', '-t', '1.6', out])
    return { duration: 1.6, sampleRate: 24000 }
  })
})
afterEach(() => {
  setProvider(undefined)
  asked.length = 0
  spoken = 0
})

const newProject = async () => (await client.json<ProjectDocResponse>('POST', '/api/projects', { workspaceId, name: 'Bees', kind: 'producer', width: 1920, height: 1080 })).body.project.id
const load = async (id: string) => (await client.json<ProjectDocResponse>('GET', `/api/projects/${id}`)).body
const view = async (id: string) => (await client.json<RoughCutView | null>('GET', `/api/ai/produce/rough?projectId=${id}`)).body
const draft = (id: string, sc: ScriptScene[]) => client.json('PUT', '/api/ai/produce/draft', { projectId: id, scenes: sc, brief })

async function rough(projectId: string, sc = scenes, body: Record<string, unknown> = {}) {
  const r = await client.json('POST', '/api/ai/produce/rough', { projectId, scenes: sc, brief, ...body })
  expect(r.status, JSON.stringify(r.body)).toBe(200)
  const job = (await getJob(r.body.id))!
  const end = (status: 'done' | 'error') => ctx().db.update(jobs).set({ status, updatedAt: Date.now() }).where(eq(jobs.id, job.id))
  try {
    const out = await produceRough(inlineContext({ id: job.id, kind: 'ai.produce.rough', workspaceId, userId, projectId, input: job.input }))
    await end('done')
    return out
  } catch (err) {
    await end('error')
    throw err
  }
}
const textsIn = (p: Project) => p.tracks.flatMap((t) => t.items).filter((i): i is TextItem => i.type === 'text')
const madeHere = async (projectId: string) => (await ctx().db.select().from(assets).where(eq(assets.projectId, projectId))).map((a) => a.kind)

describe('a rough cut', () => {
  it('has the voice, music and captions, the free pictures as they will be, and a sketch where money would be spent', async () => {
    ai(sketcher)
    const id = await newProject()
    const before = (await load(id)).project
    const out = await rough(id)
    expect(out.notes).toBeUndefined()
    // one call, for the two scenes that would be paid for
    expect(asked).toHaveLength(1)
    expect(asked[0].prompt).toContain('s01 (an animated drawing): A bee flies from flower to flower')
    expect(asked[0].prompt).toContain('s03 (a still picture)')
    expect(asked[0].prompt).not.toContain('s02')
    const v = (await view(id))!
    expect(roughFaults(v)).toEqual([])
    expect(v.scenes.map((s) => [s.id, !!s.sketch])).toEqual([['s01', true], ['s02', false], ['s03', true]])
    expect(v.scenes[0].picture).toMatch(/^data:image\/svg\+xml/)
    // the sketches are pictures on the main track, still, with the line that says what will be made
    const main = v.project.tracks.find((t) => t.items.some((i) => i.type === 'image'))!
    const pics = main.items.filter((i) => i.type === 'image')
    expect(pics).toHaveLength(2)
    expect(pics.every((i) => !i.effects?.length)).toBe(true)
    expect(textsIn(v.project).map((t) => t.text)).toContain('Sketch. Will be an AI drawing: A bee flies from flower to flower')
    // voices, captions and music
    const all = v.project.tracks.flatMap((t) => t.items)
    expect(all.filter((i) => i.type === 'audio').length).toBeGreaterThanOrEqual(4)
    expect(all.some((i) => i.type === 'caption')).toBe(true)
    // the person's own timeline is as it was; nothing but sound was put in the library
    const now = await load(id)
    expect(now.project.tracks).toEqual(before.tracks)
    expect(now.project.ai?.status).not.toBe('assembled')
    expect(new Set(await madeHere(id))).toEqual(new Set(['audio']))
    // the script has its voices, for the video to use
    expect(now.project.ai?.script?.scenes.every((s) => s.voice?.assetId)).toBe(true)
  }, 90_000)

  it('sketches only what changed, voices only new words, and the finished video uses the same voices and timing', async () => {
    ai(sketcher)
    const id = await newProject()
    await rough(id)
    expect(spoken).toBe(3)
    asked.length = 0
    const next = scenes.map((s) => (s.id === 's03' ? { ...s, narration: 'Plant two flowers this week.', visual: { kind: 'image' as const, prompt: 'A child plants two flowers' } } : s))
    await draft(id, next)
    await rough(id, next)
    expect(asked).toHaveLength(1)
    expect(asked[0].prompt).toContain('A child plants two flowers')
    expect(asked[0].prompt).not.toContain('A bee flies')
    expect(spoken).toBe(4)
    const v = (await view(id))!
    // made as text: the money is not spent in a test, the timing is what is compared
    const plain = next.map((s) => ({ ...s, visual: { kind: 'motion' as const, points: [s.headline, 'Bees'] } }))
    const r = await client.json('POST', '/api/ai/produce/assemble', { projectId: id, scenes: plain, brief })
    expect(r.status).toBe(200)
    const job = (await getJob(r.body.id))!
    await produceAssembleHere(inlineContext({ id: job.id, kind: 'ai.produce.assemble', workspaceId, userId, projectId: id, input: job.input }))
    expect(spoken).toBe(4)
    const done = (await load(id)).project
    expect(done.ai?.rough).toBeUndefined()
    expect(done.ai?.status).toBe('assembled')
    expect(await view(id)).toBeNull()
    const voiceStarts = (p: Project) => p.tracks.flatMap((t) => t.items).filter((i) => i.type === 'audio' && /^s\d/.test(i.name ?? '')).map((i) => [i.start, itemEnd(i)])
    expect(voiceStarts(done).length).toBe(3)
    expect(voiceStarts(done)).toEqual(voiceStarts(v.project))
  }, 90_000)

  it('with no AI, or one that can’t sketch, a plain stand-in shows and says so', async () => {
    ai(() => ({ nonsense: true }))
    const id = await newProject()
    const out = await rough(id)
    expect(out.notes?.[0]).toMatch(/^s01, s03: the AI couldn’t sketch these scenes/)
    expect(roughFaults((await view(id))!)).toEqual([])
    asked.length = 0
    const other = await newProject()
    expect((await rough(other, scenes, { sketch: 'plain' })).notes).toBeUndefined()
    expect(asked).toHaveLength(0)
    expect(roughFaults((await view(other))!)).toEqual([])
  }, 90_000)

  it('is none once a voice it plays is gone, and one at a time', async () => {
    const id = await newProject()
    expect(await view(id)).toBeNull()
    await rough(id, scenes, { sketch: 'plain' })
    const voice = (await load(id)).project.ai!.script!.scenes[0].voice!.assetId
    await ctx().db.update(assets).set({ trashedAt: Date.now() }).where(eq(assets.id, voice))
    expect(await view(id)).toBeNull()
    const ask = () => client.json('POST', '/api/ai/produce/rough', { projectId: id, scenes, brief, sketch: 'plain' })
    const first = await ask()
    expect(first.status).toBe(200)
    const second = await ask()
    expect(second.status).toBe(409)
    expect(second.body.details).toMatchObject({ reason: 'rough', jobId: first.body.id })
    // nor is the video made over it
    expect((await client.json('POST', '/api/ai/produce/assemble', { projectId: id, scenes, brief })).status).toBe(409)
    await ctx().db.update(jobs).set({ status: 'canceled' }).where(eq(jobs.id, first.body.id))
  }, 90_000)

  it('is refused to people outside the space', async () => {
    const id = await newProject()
    const o = await signup(app, 'Other')
    expect((await o.client.json('POST', '/api/ai/produce/rough', { projectId: id, scenes, brief })).status).toBeGreaterThanOrEqual(403)
    expect((await o.client.json('GET', `/api/ai/produce/rough?projectId=${id}`)).status).toBeGreaterThanOrEqual(403)
    expect((await o.client.json('POST', '/api/ai/produce/revise', { projectId: id, scenes, brief, sceneId: 's01', comment: 'x' })).status).toBeGreaterThanOrEqual(403)
  })
})

describe('a comment on a moment', () => {
  const flat = { kind: 'motion', points: [], diagramType: 'none', items: [], details: [], values: [], unit: '', center: '', leftTitle: '', leftPoints: [], rightTitle: '', rightPoints: [], prompt: '', query: '', mediaId: '', libraryId: '', shot: 'auto', animStyle: 'none', objects: [], labels: [] }
  const revise = (id: string, sceneId: string, comment: string, sc = scenes) => client.json('POST', '/api/ai/produce/revise', { projectId: id, scenes: sc, brief, sceneId, comment, at: 1.25 })

  it('changes that scene as asked, and leaves its picture when the comment isn’t about it', async () => {
    const id = await newProject()
    ai(() => ({ changed: 'The line is shorter.', title: 'Hook', headline: 'Meet the bee', narration: 'A bee visits a thousand flowers.', keepPicture: true, visual: { ...flat, points: ['ignored'] } }))
    const made: ScriptScene[] = [{ ...scenes[0], visual: { ...scenes[0].visual, code: 'x()', assetId: 'as_1' } as ScriptScene['visual'], voice: { assetId: 'as_v', duration: 2 } }, ...scenes.slice(1)]
    const r = await revise(id, 's01', 'Shorter please', made)
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    expect(r.body.changed).toBe('The line is shorter.')
    expect(r.body.scene).toMatchObject({ id: 's01', narration: 'A bee visits a thousand flowers.', visual: { kind: 'drawn', assetId: 'as_1', code: 'x()' } })
    expect(r.body.scene.voice).toBeUndefined()
    expect(asked[0].prompt).toContain('made 1.3 seconds into the scene')
    expect(asked[0].prompt).toContain('Shorter please')
    // the drawing's code isn't sent along
    expect(asked[0].prompt).not.toContain('x()')
  })

  it('gives the scene another picture when that is what was asked, and says when the scene is gone', async () => {
    const id = await newProject()
    ai(() => ({ changed: 'It shows the steps as text.', title: 'Hook', headline: 'Meet the bee', narration: scenes[0].narration, keepPicture: false, visual: { ...flat, points: ['One bee', 'A thousand flowers'] } }))
    const r = await revise(id, 's01', 'Just words here')
    expect(r.body.scene.visual).toEqual({ kind: 'motion', points: ['One bee', 'A thousand flowers'] })
    expect((await revise(id, 's09', 'Hm')).status).toBe(400)
  })
})

describe('the nightly rehearsal’s rough cut', () => {
  it('passes on this server, with no AI', async () => {
    ai(sketcher)
    // the night's own calls, in this test's space, with each job run where it is started
    const call = {
      json: async (method: string, path: string, body?: Record<string, unknown>) => {
        const r = await client.json(method as 'POST', path, body && 'workspaceId' in body ? { ...body, workspaceId } : body)
        if (r.status !== 200) throw new Error(JSON.stringify(r.body))
        if (path.startsWith('/api/ai/produce/') && method === 'POST') {
          const job = (await getJob(r.body.id))!
          const jc = inlineContext({ id: job.id, kind: job.kind, workspaceId, userId, projectId: job.projectId!, input: job.input })
          if (job.kind === 'ai.produce.rough') await produceRough(jc)
          else await produceAssembleHere(jc)
          await ctx().db.update(jobs).set({ status: 'done', updatedAt: Date.now() }).where(eq(jobs.id, job.id))
        }
        return r.body
      },
    }
    const ctl = { stopped: () => undefined, quiet: async () => undefined, busy: async () => false, saveStep: async () => undefined }
    const night = new Night(call as never, ctl, readRecordings(), '2026-12-25', { steps: ['rough'] })
    await night.run()
    expect(night.steps[0]!.error).toBeUndefined()
    expect(night.steps[0]!.checks.filter((k) => !k.ok)).toEqual([])
    expect(night.steps[0]).toMatchObject({ id: 'rough', status: 'passed' })
    expect(asked).toHaveLength(0)
  }, 90_000)
})

describe('an agent', () => {
  const agent = () => ({ workspaceId, user: { id: userId, name: 'Rough' }, access: 'edit', key: { id: 'k', name: 'Test' } }) as unknown as Agent
  const tool = async (name: string, args: Record<string, unknown>, a = agent()) => {
    const r = (await callAgentTool(a, name, args, 'https://x.test'))!
    let data: any
    try {
      data = JSON.parse(r.text)
    } catch {
      data = undefined
    }
    return { ...r, data }
  }
  /** Run the job an answer names, as the worker would. */
  const run = async (projectId: string, kind: string) => {
    const job = (await ctx().db.select().from(jobs).where(and(eq(jobs.projectId, projectId), eq(jobs.kind, kind), eq(jobs.status, 'queued'))))[0]!
    const jc = inlineContext({ id: job.id, kind: job.kind, workspaceId, userId, projectId, input: job.input })
    if (kind === 'ai.produce.rough') await produceRough(jc)
    else await produceAssembleHere(jc)
    await ctx().db.update(jobs).set({ status: 'done', updatedAt: Date.now() }).where(eq(jobs.id, job.id))
  }
  beforeAll(() => {
    setAgentWait(0)
    vi.spyOn(SHEET, 'paint').mockImplementation(async (_c, env) => sharp({ create: { width: env.width, height: env.height, channels: 3, background: '#234' } }).png().toBuffer())
  })

  it('writes a video’s scenes, sees it, changes one, and is told the price instead of spending it', async () => {
    ai(() => {
      throw new Error('the space’s AI was asked')
    })
    const made = await tool('make_rough_cut', {
      title: 'Bees at work',
      scenes: [
        { headline: 'Meet the bee', narration: 'A bee visits a thousand flowers a day.', shows: { kind: 'drawing', prompt: 'A bee flies between flowers', sketch: shapes } },
        { headline: 'Three steps', narration: 'It lands, it drinks, it carries pollen on.', shows: { kind: 'steps', points: ['Lands', 'Drinks', 'Carries'] } },
      ],
    })
    expect(made.isError, made.text).toBeFalsy()
    const id = made.data.projectId as string
    expect(made.data.url).toBe(`https://x.test/producer/${id}?step=rough`)
    expect((await tool('get_rough_cut', { projectId: id })).data.next).toMatch(/being made/)
    // one at a time
    expect((await tool('make_rough_cut', { projectId: id, scenes: [{ sceneId: 's01', headline: 'x', narration: 'x' }] })).isError).toBe(true)
    await run(id, 'ai.produce.rough')
    const seen = await tool('get_rough_cut', { projectId: id })
    expect(seen.data.scenes.map((s: any) => [s.sceneId, s.shows.kind, !!s.sketched])).toEqual([['s01', 'drawing', true], ['s02', 'steps', false]])
    expect(seen.data.toPay).toMatch(/^1 AI drawing/)
    expect(seen.pictures).toHaveLength(1)
    // its own sketch is the one shown
    expect(decodeURIComponent((await view(id))!.scenes[0].picture!)).toContain('ellipse')
    // the price, and nothing started
    const pay = await tool('make_video', { projectId: id })
    expect(pay.isError, pay.text).toBeFalsy()
    expect(pay.data).toMatchObject({ ok: true, started: false, scenes: ['s01'], url: `https://x.test/producer/${id}?step=rough` })
    expect(await ctx().db.select().from(jobs).where(and(eq(jobs.projectId, id), eq(jobs.kind, 'ai.produce.assemble')))).toHaveLength(0)
    // a free picture instead; the other scene is as it was
    spoken = 0
    const again = await tool('make_rough_cut', { projectId: id, scenes: [{ sceneId: 's01', headline: 'Meet the bee', narration: 'A bee visits a thousand flowers a day.', shows: { kind: 'number', value: '1,000', label: 'flowers a day' } }, { sceneId: 's02', headline: 'Three steps', narration: 'It lands, it drinks, it carries pollen on.' }] })
    expect(again.isError, again.text).toBeFalsy()
    await run(id, 'ai.produce.rough')
    expect(spoken).toBe(0)
    const now = await tool('get_rough_cut', { projectId: id })
    expect(now.data.toPay).toBe('nothing')
    expect(now.data.scenes[1].shows).toEqual({ kind: 'steps', points: ['Lands', 'Drinks', 'Carries'] })
    const go = await tool('make_video', { projectId: id })
    expect(go.data).toMatchObject({ ok: true, started: true })
    await run(id, 'ai.produce.assemble')
    expect((await load(id)).project.ai?.status).toBe('assembled')
    expect((await tool('get_rough_cut', { projectId: id })).text).toMatch(/is made already/)
    expect(asked).toHaveLength(0)
  }, 90_000)

  it('keeps a drawing already made when the same thing is asked for, and has the video wait for a changed script', async () => {
    const id = await newProject()
    ai(sketcher)
    const drawn: ScriptScene[] = [{ ...scenes[0], visual: { kind: 'drawn', prompt: 'A bee flies from flower to flower', shot: 'orbit' } }, scenes[1]]
    await draft(id, drawn)
    const r = await tool('make_rough_cut', { projectId: id, scenes: [{ sceneId: 's01', headline: 'Meet the bee', narration: 'A bee visits a thousand flowers a day.', shows: { kind: 'drawing', prompt: 'A bee flies from flower to flower' } }] })
    expect(r.isError, r.text).toBeFalsy()
    await run(id, 'ai.produce.rough')
    const saved = (await load(id)).project.ai!.script!.scenes
    expect(saved).toHaveLength(1)
    expect(saved[0].visual).toMatchObject({ kind: 'drawn', shot: 'orbit' })
    await draft(id, [{ ...saved[0], narration: 'Something else is said.' }])
    expect((await tool('get_rough_cut', { projectId: id })).data.changedSince).toBeTruthy()
    const go = await tool('make_video', { projectId: id })
    expect(go).toMatchObject({ isError: true })
    expect(go.text).toMatch(/changed after the rough cut/)
  }, 90_000)

  it('says what is wrong with a scene, and only reads with a key that reads', async () => {
    const one = (shows: Record<string, unknown>) => tool('make_rough_cut', { title: 'T', scenes: [{ headline: 'h', narration: 'n', shows }] })
    expect((await one({ kind: 'steps', points: ['One'] })).text).toBe('Scene 1: steps takes 2 to 6 points of up to 60 characters.')
    expect((await one({ kind: 'photo' })).text).toBe('Scene 1: “photo” needs a query.')
    expect((await one({ kind: 'recording', assetId: 'as_nope' })).isError).toBe(true)
    expect((await tool('make_rough_cut', { scenes: [{ headline: 'h', narration: 'n' }] })).text).toBe('A new video needs a title.')
    expect((await tool('make_video', { projectId: await newProject() })).text).toMatch(/no rough cut yet/)
    expect((await tool('make_video', { projectId: 'x' }, { ...agent(), access: 'read' })).text).toMatch(/only reads/)
  }, 60_000)
})
