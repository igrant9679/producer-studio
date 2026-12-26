// An agent and a video from an idea (roadmap step 39): the agent writes the scenes itself, sees the rough cut (the real
// voice, music, stock and captions, with sketches it may draw), changes what is wrong, and has the video made. The space's
// AI is asked nothing on the way: a rough cut costs nothing, and a video whose pictures would have to be paid for isn't
// started from here: the agent gets the price and the page where the person presses Make it.
import * as z from 'zod/v4'
import {
  PRODUCE_LIMITS,
  type ProducerMeta,
  type RoughCutView,
  type SceneVisual,
  type ScriptScene,
  createProject,
  presetCanvasSize,
  roughChanges,
  roughIsCurrent,
  sameVisual,
  uid,
} from '@producer/core'
import { editedSinceAssembly, saveOnLatest } from '../ai/produce'
import { getProvider } from '../ai/provider'
import { ShapeSchema, notMaking, paidWords, roughSheet, roughView, startMake, startRough, unpaidScenes } from '../ai/roughCut'
import { VisualSchema } from '../ai/scenes'
import { ToolError } from '../ai/tools'
import { validVoice } from '../ai/tts'
import { activeJob } from '../jobs/queue'
import { getBrandKit } from '../services/brand'
import type { ProjectRow } from '../services/projects'
import { AssetId, ProjectId, assetOf, jobForAgent, json, newProject, parse, projectOf, r2, settle, usable } from './common'
import type { Agent } from './keys'
import type { ToolAnswer } from './protocol'

const Shows = z.object({
  kind: z
    .enum(['words', 'steps', 'cycle', 'number', 'photo', 'stock', 'recording', 'drawing', 'picture', 'clip'])
    .describe('Free: words (the headline and points), steps, cycle, number, photo and stock (a free stock photo or clip that is searched for), recording (one of the space’s own). Paid by the space when the video is made: drawing (animated), picture (AI still), clip (AI video); these are sketched in the rough cut.'),
  points: z.array(z.string().max(80)).max(5).optional().describe('words: up to 5 short points. steps: 2 to 6. cycle: 3 to 6'),
  value: z.string().max(16).optional().describe('number: the figure, e.g. "3 in 4"'),
  label: z.string().max(80).optional().describe('number: what the figure is'),
  query: z.string().max(120).optional().describe('photo, stock: 2 to 5 plain words for what is seen, e.g. "baker kneading dough"'),
  assetId: AssetId.optional().describe('recording: its id, from list_recordings'),
  prompt: z.string().max(1000).optional().describe('drawing, picture, clip: one or two sentences on who and what is seen, and what happens'),
  sketch: z.array(ShapeSchema).max(28).optional().describe('drawing, picture, clip: your own quick sketch of it for the rough cut, 8 to 18 shapes back to front. The frame’s short side is 90 units (16:9 is 160 wide, 90 tall); x right, y down. Without one a plain stand-in shows.'),
})

const Scene = z.object({
  sceneId: z.string().max(20).optional().describe('A scene the video already has, from get_rough_cut. Leave out for a new one'),
  headline: z.string().max(300).describe('The few words shown on screen'),
  narration: z.string().min(1).max(PRODUCE_LIMITS.narrationChars).describe('What is said over it: one to three spoken sentences'),
  shows: Shows.optional().describe('What is seen. Leave out to keep what an existing scene shows'),
})

export const ROUGH_READ = {
  get_rough_cut: z.object({ projectId: ProjectId }).describe('The rough cut of a video made from an idea: each scene with its time, words and what it shows, a picture of every scene, what would have to be paid for, and whether the person has changed the script since.'),
} as const

export const ROUGH_EDIT = {
  make_rough_cut: z
    .object({
      projectId: ProjectId.optional().describe('Change a video that has a rough cut. Leave out to start a new video'),
      title: z.string().min(1).max(200).optional().describe('The video’s title (needed for a new one)'),
      aspect: z.enum(['16:9', '9:16', '1:1']).optional(),
      tone: z.string().max(60).optional().describe('How it should feel, e.g. Friendly, Calm, Energetic; the music follows it'),
      voice: z.string().max(100).optional().describe('A narrator’s id; the brand’s own when left out'),
      music: z.boolean().optional().describe('false: no music'),
      scenes: z.array(Scene).min(1).max(PRODUCE_LIMITS.scenes).describe('Every scene, in order. A scene left out is dropped'),
    })
    .describe(
      'Make a video from an idea, or change one, as a rough cut to check first: you write the scenes, and it gets the real narration, music, captions and free pictures, with sketches where a picture would cost money. It spends nothing. Answers with a picture of every scene, or a job to wait for; then get_rough_cut. Show the person before make_video.',
    ),
  make_video: z
    .object({ projectId: ProjectId })
    .describe('Make the finished video from its rough cut, once the person has seen it and agreed. One with nothing to pay for starts now and answers with a job. One with drawings, AI pictures or AI clips costs the space money, so it doesn’t start: tell the person the price and give them the link, where they press Make it.'),
} as const

export const ROUGH_TITLES: Record<string, string> = { get_rough_cut: 'See a rough cut', make_rough_cut: 'Make a rough cut', make_video: 'Make the video' }

type Brief = NonNullable<ProducerMeta['brief']>
const page = (base: string | undefined, id: string) => (base ? { url: `${base}/producer/${id}?step=rough` } : {})

/** What the agent said a scene shows, as the script keeps it. */
async function visualOf(a: Agent, s: z.infer<typeof Shows>, where: string): Promise<SceneVisual> {
  const need = <T>(v: T | undefined, what: string): T => {
    if (v === undefined || (typeof v === 'string' && !v.trim())) throw new ToolError(`${where}: “${s.kind}” needs ${what}.`)
    return v
  }
  const raw = async (): Promise<unknown> => {
    switch (s.kind) {
      case 'words':
        return { kind: 'motion', points: s.points ?? [] }
      case 'steps':
      case 'cycle':
        return { kind: 'diagram', diagram: { type: s.kind, items: need(s.points, 'points') } }
      case 'number':
        return { kind: 'diagram', diagram: { type: 'stat', value: need(s.value, 'a value'), label: s.label ?? '' } }
      case 'photo':
      case 'stock':
        return { kind: s.kind, query: need(s.query, 'a query') }
      case 'recording': {
        const row = usable(await assetOf(a, need(s.assetId, 'an assetId')))
        if (row.kind === 'audio') throw new ToolError(`${where}: “${row.name}” is sound only, so there is nothing to see.`)
        return { kind: 'media', assetId: row.id }
      }
      case 'drawing':
        return { kind: 'drawn', prompt: need(s.prompt, 'a prompt') }
      case 'picture':
        return { kind: 'image', prompt: need(s.prompt, 'a prompt') }
      case 'clip':
        return { kind: 'aiVideo', prompt: need(s.prompt, 'a prompt') }
    }
  }
  const r = VisualSchema.safeParse(await raw())
  if (!r.success) throw new ToolError(`${where}: ${s.kind === 'steps' ? 'steps takes 2 to 6 points of up to 60 characters' : s.kind === 'cycle' ? 'cycle takes 3 to 6 points of up to 40 characters' : r.error.issues[0]?.message ?? 'that can’t be shown'}.`)
  return r.data
}

/** An existing scene's visual, in the words the agent uses. */
function showsOf(v: SceneVisual | undefined): Record<string, unknown> {
  if (!v || v.kind === 'footage') return { kind: 'words' }
  if (v.kind === 'motion') return { kind: 'words', points: v.points ?? [] }
  if (v.kind === 'photo' || v.kind === 'stock') return { kind: v.kind, query: v.query, ...(v.assetId ? {} : { notFound: true }) }
  if (v.kind === 'media') return { kind: 'recording', assetId: v.assetId }
  if (v.kind === 'drawn') return { kind: 'drawing', prompt: v.prompt }
  if (v.kind === 'image') return { kind: 'picture', prompt: v.prompt }
  if (v.kind === 'aiVideo') return { kind: 'clip', prompt: v.prompt }
  if (v.kind === 'diagram' && (v.diagram.type === 'steps' || v.diagram.type === 'cycle')) return { kind: v.diagram.type, points: v.diagram.items }
  if (v.kind === 'diagram' && v.diagram.type === 'stat') return { kind: 'number', value: v.diagram.value, label: v.diagram.label }
  return { kind: v.kind, note: 'made in Producer: leave “shows” out to keep it' }
}

const priceOf = async (workspaceId: string, brief: Brief, scenes: ScriptScene[]) => {
  const provider = await getProvider(workspaceId, 'animation').catch(() => null)
  return paidWords(scenes, brief, provider ? { provider: provider.id, model: (await provider.status().catch(() => null))?.model } : undefined)
}

async function answer(row: ProjectRow, view: RoughCutView, base?: string): Promise<ToolAnswer> {
  const now = row.doc.ai?.script?.scenes ?? view.rough.scenes
  const changes = roughChanges(view.rough, row.doc.ai?.brief ?? view.rough.brief, now)
  const cost = await priceOf(row.workspaceId, view.rough.brief, now)
  const picture = await roughSheet(row.workspaceId, view)
  const span = new Map(view.scenes.map((s) => [s.id, s]))
  const text = json({
    projectId: row.id,
    name: row.name,
    ...page(base, row.id),
    seconds: r2(view.scenes.at(-1)?.end ?? 0),
    scenes: view.rough.scenes.map((s) => ({ sceneId: s.id, start: r2(span.get(s.id)!.start), end: r2(span.get(s.id)!.end), headline: s.headline, narration: s.narration, shows: showsOf(s.visual), ...(span.get(s.id)!.sketch ? { sketched: true } : {}) })),
    ...(view.rough.notes?.length ? { notes: view.rough.notes } : {}),
    toPay: cost || 'nothing',
    ...(roughIsCurrent(changes) ? {} : { changedSince: 'The script was changed in Producer after this rough cut. get_rough_cut shows the old one: call make_rough_cut again with the scenes the person wants, or let them update it on the page.' }),
    next: 'Show the person (the link plays it, with sound). Change scenes with make_rough_cut; when they agree, make_video.',
  })
  return { text, ...(picture ? { pictures: [{ name: `${row.name}, scene by scene`, data: picture.toString('base64'), mimeType: 'image/jpeg' }] } : {}) }
}

export async function roughRead(a: Agent, raw: unknown, base?: string): Promise<ToolAnswer> {
  const i = parse('get_rough_cut', ROUGH_READ.get_rough_cut, raw)
  const row = await projectOf(a, i.projectId)
  const going = await activeJob(row.id, 'ai.produce.rough')
  if (going) return { text: json({ ...jobForAgent(going), next: 'It is being made. Call get_rough_cut again in a moment.' }) }
  const view = await roughView(row)
  if (!view) throw new ToolError(row.doc.ai?.status === 'assembled' ? `“${row.name}” is made already: get_timeline reads it.` : `“${row.name}” has no rough cut to see. make_rough_cut makes one.`)
  return answer(row, view, base)
}

async function makeRough(a: Agent, raw: unknown, base?: string): Promise<ToolAnswer> {
  const i = parse('make_rough_cut', ROUGH_EDIT.make_rough_cut, raw)
  let row = i.projectId ? await projectOf(a, i.projectId) : undefined
  const was = row?.doc.ai
  if (row && (!was?.brief || was.brief.source !== 'idea')) throw new ToolError(`“${row.name}” wasn’t made from an idea, so it has no scenes to write. Leave projectId out to start a new video.`)
  if (!row && !i.title) throw new ToolError('A new video needs a title.')
  if (row) {
    // refused before anything is saved: a script changed under a rough cut being made would read as changed since
    await notMaking(row.id)
    const going = await activeJob(row.id, 'ai.produce.rough')
    if (going) throw new ToolError(`A rough cut of “${row.name}” is still being made (job ${going.id}): get_job until it is done, then change it.`)
  }
  const old = new Map((was?.script?.scenes ?? []).map((s) => [s.id, s]))
  const used = new Set(i.scenes.flatMap((s) => s.sceneId ?? []))
  if (used.size !== i.scenes.filter((s) => s.sceneId).length) throw new ToolError('The same sceneId is there twice: leave it out for the new scene.')
  let n = 0
  const newId = () => {
    let id: string
    do id = `s${String(++n).padStart(2, '0')}`
    while (used.has(id) || old.has(id))
    return id
  }
  const scenes: ScriptScene[] = []
  const sketches: Record<string, unknown> = {}
  for (const [k, s] of i.scenes.entries()) {
    const before = s.sceneId ? old.get(s.sceneId) : undefined
    if (s.sceneId && !before) throw new ToolError(`No scene ${s.sceneId} in this video. get_rough_cut has the ones there are; leave sceneId out for a new one.`)
    const id = before?.id ?? newId()
    const want = s.shows ? await visualOf(a, s.shows, `Scene ${k + 1}`) : undefined
    // the same thing asked for again keeps what was found or made for it (and what only a person can choose, like a shot)
    const same = !!want && !!before && (sameVisual(want, before.visual) || (want.kind === 'drawn' && before.visual?.kind === 'drawn' && want.prompt.trim() === before.visual.prompt.trim()))
    const visual = !want || same ? (before?.visual ?? { kind: 'motion' as const, points: [] }) : want
    scenes.push({ title: s.headline.slice(0, 80), footage: [], ...before, id, headline: s.headline, narration: s.narration, visual })
    if (s.shows?.sketch?.length) sketches[id] = s.shows.sketch
  }
  const kit = row ? undefined : await getBrandKit(a.workspaceId, undefined, { fallback: true }).catch(() => undefined)
  const brief: Brief = {
    ...(was?.brief ?? { title: '', audience: '', goal: '', tone: 'Friendly', template: 'studio-dark', voice: kit?.voice ?? 'af_heart', aspect: '16:9', source: 'idea', idea: i.title ?? '', music: 'library', soundEffects: true, logoStamp: true }),
    ...(i.title ? { title: i.title } : {}),
    ...(i.tone ? { tone: i.tone } : {}),
    ...(i.aspect ? { aspect: i.aspect } : {}),
    ...(i.music === undefined ? {} : { music: i.music ? 'library' : 'off' }),
  }
  brief.voice = validVoice(i.voice ?? brief.voice)
  const ai = (cur?: ProducerMeta): ProducerMeta => ({ ...(cur ?? {}), brief, script: { ...(cur?.script ?? {}), scenes, brief }, status: cur?.status ?? 'scripted' })
  if (row) {
    await saveOnLatest(row.id, (cur) => ({ ...cur, ai: ai(cur.ai) }), 5, { userId: a.user.id })
    row = await projectOf(a, row.id)
  } else {
    const size = presetCanvasSize(brief.aspect, 1080)
    const doc = createProject({ id: uid('p'), name: brief.title, width: size.width, height: size.height })
    row = await newProject(a, { ...doc, ai: ai() }, 'producer')
  }
  const job = await settle((await startRough({ row, userId: a.user.id, scenes, brief, sketch: 'plain', ...(Object.keys(sketches).length ? { sketches } : {}) })).id)
  if (job.status === 'done') {
    row = await projectOf(a, row.id)
    const view = await roughView(row)
    if (view) return answer(row, view, base)
  }
  return { text: json({ projectId: row.id, ...page(base, row.id), ...jobForAgent(job), next: job.status === 'queued' || job.status === 'running' ? 'About a minute. Then get_rough_cut shows it.' : 'It wasn’t made: put right what the error says and call make_rough_cut again with this projectId.' }) }
}

async function makeVideo(a: Agent, raw: unknown, base?: string): Promise<ToolAnswer> {
  const i = parse('make_video', ROUGH_EDIT.make_video, raw)
  const row = await projectOf(a, i.projectId)
  const { rough, brief, script } = row.doc.ai ?? {}
  if (!rough) throw new ToolError(row.doc.ai?.status === 'assembled' ? `“${row.name}” is made already. finish_videos exports it.` : `“${row.name}” has no rough cut yet: make_rough_cut first, and show the person.`)
  if (!script || !brief || !roughIsCurrent(roughChanges(rough, brief, script.scenes))) throw new ToolError('The script was changed after the rough cut, so nobody has seen it as it is now. Make the rough cut again first.')
  if (editedSinceAssembly(row.doc)) throw new ToolError(`“${row.name}” has a timeline somebody edited, and making the video would replace it. The person can choose on its page in Producer.`)
  const pay = unpaidScenes(script.scenes, brief)
  if (pay.length)
    return { text: json({ ok: true, started: false, price: await priceOf(a.workspaceId, brief, script.scenes), scenes: pay.map((s) => s.id), ...page(base, row.id), next: 'Tell the person the price and give them the link: they press Make it there. Nothing has started. To pay nothing, change those scenes to a free kind with make_rough_cut.' }) }
  const j = await settle((await startMake({ row, userId: a.user.id, scenes: script.scenes, brief })).id)
  return { text: json({ ok: true, started: true, projectId: row.id, ...jobForAgent(j), ...(base ? { url: `${base}/edit/${row.id}` } : {}), next: j.status === 'done' ? 'It is made. finish_videos exports, checks and shares it.' : 'get_job until it is done; then finish_videos exports, checks and shares it.' }) }
}

export const roughEdit = (a: Agent, name: keyof typeof ROUGH_EDIT, raw: unknown, base?: string): Promise<ToolAnswer> => (name === 'make_video' ? makeVideo(a, raw, base) : makeRough(a, raw, base))
