// Graphics over footage, part 2c: a picture over the footage, drawn by the space's AI. The still: the drawing written
// once on a clear canvas (told so), one frame back as a transparent WebP, the code kept on the server (never sent to
// the editor). The animation: that drawing rendered as a VP9 video with alpha at the graphic's length, made a media
// file of the project; only this space's drawing can be rendered. And the beat map: a picture the AI suggests arrives
// switched off (it costs money), two at most. The drawing needs the export's Chrome (those parts skip without it).
import fs from 'node:fs'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { Asset, Job, ProjectDocResponse } from '@producer/core'
import { type AiProvider, setProvider } from '../ai/provider'
import { OVERLAY_GUIDE } from '../ai/drawn'
import { PICTURE_JOB, PICTURE_RENDER_JOB, type PictureResult, recordingPictureJob, recordingPictureRenderJob } from '../ai/graphicPicture'
import { recordingGraphicsJob } from '../ai/graphics'
import { ctx } from '../context'
import { finishJob, getJob } from '../jobs/queue'
import { inlineContext } from '../jobs/worker'
import { probe } from '../media/process'
import { loadAsset, localSource, tmpDir } from '../services/assets'
import { type Client, claimJob, setup, signup } from './helpers'

let client: Client
let workspaceId = ''
let other: Client
let otherWorkspace = ''
let chrome = false

beforeAll(async () => {
  const t = await setup()
  const u = await signup(t.app, 'Pictures')
  client = u.client
  workspaceId = u.workspaceId
  const o = await signup(t.app, 'Someone else')
  other = o.client
  otherWorkspace = o.workspaceId
  chrome = !!ctx().config.chromePath && fs.existsSync(ctx().config.chromePath!)
}, 120_000)
afterEach(() => setProvider(undefined))

/** A boat: a filled hull with an outline and a halo, sailing right as t goes on; nothing painted behind it. */
const CLEAR = `function draw(ctx, t, env) {
  const x = env.W * (0.2 + 0.5 * env.clamp(t / env.duration, 0, 1));
  ctx.lineWidth = 6; ctx.strokeStyle = env.palette.canvas;
  ctx.beginPath(); ctx.moveTo(x - 40, env.H * 0.55); ctx.lineTo(x + 40, env.H * 0.55); ctx.lineTo(x + 25, env.H * 0.7); ctx.lineTo(x - 25, env.H * 0.7); ctx.closePath();
  ctx.stroke(); ctx.fillStyle = env.palette.accent; ctx.fill(); ctx.lineWidth = 3; ctx.strokeStyle = env.palette.ink; ctx.stroke();
}`

/** The space's AI, drawing CLEAR and happy with it on its look; what it was sent is kept. */
function fakeAnimator() {
  const asked: Array<{ system: string; prompt: string; images: unknown[] }> = []
  setProvider({
    id: 'anthropic-key',
    status: async () => ({ available: true, detail: 'fake', model: 'fake' }),
    write: async () => '',
    runAgent: async () => ({ text: '' }),
    structured: (async (req: { system: string; prompt: string; images: unknown[] }) => {
      asked.push(req)
      return req.prompt.includes('THE CODE YOU WROTE') ? { problems: 'none', changed: false, code: CLEAR } : { plan: 'A paper boat sails across while it is described.', code: CLEAR }
    }) as AiProvider['structured'],
  } as AiProvider)
  return asked
}

async function newProject(c = client, ws = workspaceId): Promise<string> {
  const r = await c.json<ProjectDocResponse>('POST', '/api/projects', { workspaceId: ws, name: 'Talking head', width: 1920, height: 1080 })
  expect(r.status).toBe(200)
  return r.body.project.id
}

/** A queued job of this kind, run here as the worker would (its row ended with the result, as the worker ends it). */
async function runHere<T>(id: string, kind: string, fn: (jc: ReturnType<typeof inlineContext>) => Promise<T>): Promise<T> {
  const job = await claimJob(id)
  expect(job.kind).toBe(kind)
  const out = await fn(inlineContext({ id: job.id, kind: job.kind as never, workspaceId: job.workspaceId, userId: job.userId, projectId: job.projectId, input: job.input }))
  await finishJob(job.id, out, 'test-worker')
  return out
}

const BOAT = { description: 'A paper boat sailing across a bowl of water', words: [{ w: 'a', start: 0.1 }, { w: 'paper', start: 0.4 }, { w: 'boat', start: 0.8, end: 1.1 }], duration: 1.6, size: { width: 160, height: 192 } }

describe('a picture over the footage', () => {
  it('the still: drawn once on a clear canvas, looked at on grey, one transparent frame back; the code stays on the server', async ({ skip }) => {
    if (!chrome) skip()
    const asked = fakeAnimator()
    const projectId = await newProject()
    // the space's rules for drawings reach the AI that draws ("Memory"); a rule for writing doesn't
    const add = async (text: string, where: string) => (await client.json<{ rule: { id: string } }>('POST', `/api/workspaces/${workspaceId}/rules`, { text, where })).body.rule.id
    const ruleIds = [await add('Draw in flat colours.', 'drawings'), await add('Write short sentences.', 'writing')]
    const r = await client.json<Job>('POST', '/api/ai/recording/graphics-picture', { projectId, ...BOAT })
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    const out = await runHere(r.body.id, PICTURE_JOB, recordingPictureJob).finally(async () => {
      for (const id of ruleIds) await client.json('DELETE', `/api/workspaces/${workspaceId}/rules/${id}`)
    })
    expect(asked[0].system).toContain('1. Draw in flat colours.')
    expect(asked[0].system).not.toContain('Write short sentences.')
    // told it is over footage, on a clear canvas, then shown its frames on grey
    expect(asked[0].prompt).toContain(OVERLAY_GUIDE)
    expect(asked[0].prompt).toContain('160 x 192 px (vertical), 1.6 s, 30 fps, clear (transparent)')
    expect(asked[0].prompt).toContain('boat@0.80')
    expect(asked[0].prompt).not.toContain('HEADLINE SHOWN ABOVE IT')
    expect(asked[1].prompt).toContain('shown on plain grey')
    expect(asked[1].images.length).toBeGreaterThan(0)
    // the still: a WebP that keeps its transparency
    expect(out.still.startsWith('data:image/webp;base64,')).toBe(true)
    const webp = Buffer.from(out.still.slice(out.still.indexOf(',') + 1), 'base64')
    expect(webp.subarray(0, 4).toString()).toBe('RIFF')
    expect(webp.subarray(8, 12).toString()).toBe('WEBP')
    expect(webp.includes(Buffer.from('ALPH')) || webp.includes(Buffer.from('VP8L'))).toBe(true)
    expect(out.code).toBe(CLEAR)
    expect(out.env).toMatchObject({ width: 160, height: 192, transparent: true, duration: 1.6 })
    // the editor gets the still, not the code
    const shown = await client.json<Job<Partial<PictureResult>>>('GET', `/api/jobs/${r.body.id}`)
    expect(shown.body.result?.still).toBe(out.still)
    expect(shown.body.result?.description).toBe(BOAT.description)
    expect(shown.body.result?.code).toBeUndefined()
    expect(shown.body.result?.env).toBeUndefined()

    // the animation: rendered from the kept drawing at the graphic's length, a transparent video of the project
    const rr = await client.json<Job>('POST', '/api/ai/recording/graphics-picture/render', { projectId, stillJobId: r.body.id, duration: 2, name: 'boat' })
    expect(rr.status, JSON.stringify(rr.body)).toBe(200)
    const asksBefore = asked.length
    const made = await runHere(rr.body.id, PICTURE_RENDER_JOB, recordingPictureRenderJob)
    expect(asked.length).toBe(asksBefore)
    const asset = made.asset as Asset
    expect(asset.kind).toBe('video')
    expect(asset.width).toBe(160)
    expect(asset.height).toBe(192)
    expect(asset.duration).toBeGreaterThan(1.8)
    expect(asset.duration).toBeLessThan(2.3)
    const row = (await loadAsset(asset.id))!
    expect(row.workspaceId).toBe(workspaceId)
    expect(row.projectId).toBe(projectId)
    expect(row.meta?.alpha).toBe(true)
    expect(row.meta?.generated).toMatchObject({ kind: 'drawn', prompt: BOAT.description, code: CLEAR })
    const work = tmpDir('picture-test')
    try {
      const p = await probe(await localSource(row, work, row.sourceKey))
      expect(p.codec).toBe('vp9')
    } finally {
      fs.rmSync(work, { recursive: true, force: true })
    }

    // another space can't render this space's drawing, even knowing its job
    const theirs = await newProject(other, otherWorkspace)
    const steal = await other.json<Job>('POST', '/api/ai/recording/graphics-picture/render', { projectId: theirs, stillJobId: r.body.id, duration: 2 })
    expect(steal.status).toBe(200)
    await expect(runHere(steal.body.id, PICTURE_RENDER_JOB, recordingPictureRenderJob)).rejects.toThrow(/draw its still again/)
  }, 240_000)

  it('asks are checked: a description, a size it can draw, an editor of the project', async () => {
    const projectId = await newProject()
    const bad = await client.json('POST', '/api/ai/recording/graphics-picture', { projectId, ...BOAT, description: 'x' })
    expect(bad.status).toBe(400)
    const huge = await client.json('POST', '/api/ai/recording/graphics-picture', { projectId, ...BOAT, size: { width: 4000, height: 2000 } })
    expect(huge.status).toBe(400)
    const notTheirs = await other.json('POST', '/api/ai/recording/graphics-picture', { projectId, ...BOAT })
    expect([403, 404]).toContain(notTheirs.status)
    // a still that was never drawn can't be rendered
    const none = await client.json<Job>('POST', '/api/ai/recording/graphics-picture/render', { projectId, stillJobId: 'job_nope', duration: 3 })
    expect(none.status).toBe(200)
    await expect(runHere(none.body.id, PICTURE_RENDER_JOB, recordingPictureRenderJob)).rejects.toThrow(/draw its still again/)
  })

  it('the AI’s suggested pictures arrive switched off, two at most', async () => {
    setProvider({
      id: 'anthropic-key',
      status: async () => ({ available: true, detail: 'fake', model: 'fake' }),
      write: async () => '',
      runAgent: async () => ({ text: '' }),
      structured: (async () => ({
        beats: [
          { from: 1, to: 1, kind: 'picture', why: 'a picture: the boat', picture: 'A paper boat on a bowl of water' },
          { from: 2, to: 2, kind: 'picture', why: 'a picture: the bowl', picture: 'A bowl filling with water' },
          { from: 3, to: 3, kind: 'picture', why: 'a picture: a third', picture: 'A third drawing' },
          { from: 4, to: 4, kind: 'stat', why: 'a number', value: '40%', label: 'growth' },
        ],
      })) as AiProvider['structured'],
    } as AiProvider)
    const projectId = await newProject()
    const lines = [
      { start: 3, end: 6, text: 'Imagine a paper boat on a bowl of water.' },
      { start: 30, end: 33, text: 'Now the bowl fills up.' },
      { start: 60, end: 63, text: 'And a third thing.' },
      { start: 90, end: 93, text: 'We grew 40 percent.' },
    ]
    const r = await client.json<Job>('POST', '/api/ai/recording/graphics-plan', { projectId, from: 0, lines, sound: false })
    const out = await runHere(r.body.id, 'ai.recording.graphics', recordingGraphicsJob)
    expect(out.plan.beats.map((b) => [b.graphic.kind, b.on])).toEqual([
      ['picture', false],
      ['picture', false],
      ['stat', true],
    ])
    expect(out.plan.beats[0].graphic).toEqual({ kind: 'picture', description: 'A paper boat on a bowl of water' })
  })
})
