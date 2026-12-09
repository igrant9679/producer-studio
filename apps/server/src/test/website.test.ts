// A website as B-roll (part 6c): POST /api/website (refused without the person's word that the page is theirs to show,
// and for an address that isn't public, before anything is queued), the 'media.website' job making a video of the
// project, and a scene's "Show a website" visual recorded inside the assembly with the scene's narration (reused while
// the address and words stay the same; a page that can't be shown leaves the scene its words, and says why). The
// capture itself is replaced here (webCapture.test.ts records a real page in Chrome).
import fs from 'node:fs'
import { eq } from 'drizzle-orm'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { Asset, Job, ProjectDocResponse, ScriptScene, VideoItem } from '@producer/core'
import { tts } from '../ai/tts'
import { ctx } from '../context'
import { assets } from '../db/schema'
import { HttpError } from '../http'
import { finishJob, getJob } from '../jobs/queue'
import { inlineContext } from '../jobs/worker'
import { ffmpeg } from '../media/proc'
import type { CaptureOptions } from '../media/webCapture'
import { WEBSITE_JOB, setWebsiteCaptureForTests, setWebsiteGuardForTests, websiteJob } from '../media/website'
import { type Client, claimJob, produceAssembleHere, setup, signup } from './helpers'

let client: Client
let workspaceId = ''
let viewer: Client
const asked: CaptureOptions[] = []
let failWith: Error | undefined

beforeAll(async () => {
  const t = await setup()
  const u = await signup(t.app, 'Websites')
  client = u.client
  workspaceId = u.workspaceId
  viewer = (await signup(t.app, 'Not a member')).client
  vi.spyOn(tts, 'synthesize').mockImplementation(async (_text, out) => {
    await ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=24000', '-t', '1.5', out])
    return { duration: 1.5, sampleRate: 24000 }
  })
  // a page that resolves to a public address (nothing is fetched: the capture is replaced)
  setWebsiteGuardForTests({ resolve: async (h) => (h === 'acme.example' ? ['93.184.216.34'] : Promise.reject(new Error('ENOTFOUND'))) })
  // the capture: a test picture of the size and length asked for, as an MP4
  setWebsiteCaptureForTests(async (o) => {
    asked.push(o)
    if (failWith) throw failWith
    await ffmpeg(['-y', '-v', 'error', '-f', 'lavfi', '-i', `testsrc=size=${o.width}x${o.height}:rate=${o.fps}:duration=${o.duration}`, '-pix_fmt', 'yuv420p', '-c:v', 'libx264', o.outFile])
    return { title: 'Acme · Pricing', url: o.url, keys: [{ t: 0, y: 0 }, { t: 1.2, y: 900, text: 'Pricing plans', word: 'pricing' }], refused: 0, chosenBy: o.choose ? ('ai' as const) : ('code' as const) }
  })
  // a server with the export's browser (the route says so when it hasn't one)
  if (!ctx().config.chromePath || !fs.existsSync(ctx().config.chromePath!)) ctx().config.chromePath = process.execPath
}, 120_000)
afterEach(() => {
  asked.length = 0
  failWith = undefined
})

const newProject = async () => (await client.json<ProjectDocResponse>('POST', '/api/projects', { workspaceId, name: 'Launch', kind: 'producer', width: 1280, height: 720 })).body.project.id

describe('recording a website for a graphic (part 6c)', () => {
  it('refuses without the person’s word, for an address that isn’t public, and for someone outside the space', async () => {
    const projectId = await newProject()
    const base = { projectId, url: 'acme.example/pricing', width: 640, height: 720, duration: 4 }
    const no = await client.json<{ error: { message: string } }>('POST', '/api/website', base)
    expect(no.status).toBe(400)
    expect(JSON.stringify(no.body)).toMatch(/yours or one you have the right to show/)
    for (const url of ['http://10.0.0.1/', 'http://169.254.169.254/latest/meta-data', 'http://localhost:3000/', 'file:///etc/passwd', 'javascript:alert(1)', 'nowhere.example']) {
      const r = await client.json('POST', '/api/website', { ...base, url, confirmed: true })
      expect(r.status, url).toBe(400)
    }
    expect([403, 404]).toContain((await viewer.json('POST', '/api/website', { ...base, confirmed: true })).status)
    expect(asked).toEqual([])
  })

  it('records the page at the graphic’s size and length, with the words said over it, as a video of the project', async () => {
    const projectId = await newProject()
    const r = await client.json<Job>('POST', '/api/website', { projectId, url: 'acme.example/pricing', confirmed: true, width: 640, height: 720, duration: 3, words: [{ w: 'our', start: 0.2 }, { w: 'pricing', start: 1.2 }] })
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    const job = await claimJob(r.body.id)
    expect(job.kind).toBe(WEBSITE_JOB)
    const out = await websiteJob(inlineContext({ id: job.id, kind: job.kind as never, workspaceId: job.workspaceId, userId: job.userId, projectId: job.projectId, input: job.input }))
    await finishJob(job.id, out, 'test-worker')
    expect(asked[0]).toMatchObject({ url: 'acme.example/pricing', width: 640, height: 720, duration: 3, fps: 30, words: [{ w: 'our', start: 0.2 }, { w: 'pricing', start: 1.2 }] })
    // code chooses the stops unless the AI was asked
    expect(asked[0].choose).toBeUndefined()
    expect(out.chosenBy).toBe('code')
    const asset = out.asset as Asset
    expect(asset).toMatchObject({ kind: 'video', width: 640, height: 720, name: 'Acme · Pricing (website)' })
    expect(asset.duration).toBeCloseTo(3, 0)
    expect(out.holds).toEqual([{ t: 1.2, text: 'Pricing plans', word: 'pricing' }])
    const row = (await ctx().db.select().from(assets).where(eq(assets.id, asset.id)))[0]
    expect(row).toMatchObject({ projectId, origin: 'web', status: 'ready' })
    expect(row.meta.website).toMatchObject({ url: 'acme.example/pricing', title: 'Acme · Pricing', confirmed: true })
  })

  it('a page that can’t be shown fails the job with the capture’s plain reason', async () => {
    const projectId = await newProject()
    const r = await client.json<Job>('POST', '/api/website', { projectId, url: 'acme.example/login', confirmed: true, width: 640, height: 360, duration: 2 })
    const job = await claimJob(r.body.id)
    failWith = new HttpError(422, 'invalid', 'This page asks for a sign-in, which Producer doesn’t do. Try a public page.')
    await expect(websiteJob(inlineContext({ id: job.id, kind: job.kind as never, workspaceId: job.workspaceId, userId: job.userId, projectId: job.projectId, input: job.input }))).rejects.toThrow(/sign-in/)
    expect((await ctx().db.select().from(assets).where(eq(assets.projectId, projectId))).filter((a) => a.origin === 'web')).toEqual([])
    // the job itself refuses a page nobody said was theirs to show (however the job came to be queued), before opening anything
    failWith = undefined
    const before = asked.length
    const input = { ...(job.input as Record<string, unknown>), confirmed: false }
    await expect(websiteJob(inlineContext({ id: job.id, kind: job.kind as never, workspaceId: job.workspaceId, userId: job.userId, projectId: job.projectId, input }))).rejects.toThrow(/Say the page is yours/)
    expect(asked.length).toBe(before)
  })
})

describe('a scene that shows a website (part 6c)', () => {
  const brief = { title: 'Launch', audience: 'Founders', goal: 'Sign up', tone: 'Friendly', template: 'studio-dark', voice: 'af_heart', aspect: '16:9' as const, source: 'idea' as const, idea: 'Our new pricing' }
  const load = async (id: string) => (await client.json<ProjectDocResponse>('GET', `/api/projects/${id}`)).body.project
  const assemble = async (projectId: string, scenes: ScriptScene[]) => {
    const r = await client.json<Job>('POST', '/api/ai/produce/assemble', { projectId, scenes, brief })
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    const job = (await getJob(r.body.id))!
    return produceAssembleHere(inlineContext({ id: job.id, kind: 'ai.produce.assemble', workspaceId, userId: job.userId, projectId, input: job.input }))
  }
  const scenes = (visual: ScriptScene['visual']): ScriptScene[] => [
    { id: 's01', title: 'Pricing', headline: 'Simple pricing', narration: 'Our pricing is simple.', footage: [], visual },
    { id: 's02', title: 'Close', headline: 'Try it', narration: 'Try it today.', footage: [], visual: { kind: 'motion', points: ['Try it'] } },
  ]

  it('is offered where the server has the browser to record it', async () => {
    const caps = await client.json<{ kinds: string[] }>('GET', `/api/ai/produce/capabilities?workspaceId=${workspaceId}`)
    expect(caps.body.kinds).toContain('website')
  })

  it('records the page at the video’s size for the scene’s length, timed to its narration, fills the frame, and is reused next time', async () => {
    const id = await newProject()
    const res = await assemble(id, scenes({ kind: 'website', url: 'acme.example/pricing', confirmed: true }))
    expect(res.notes).toBeUndefined()
    expect(asked).toHaveLength(1)
    // the video's frame (the brief's 16:9 makes the project 1920 × 1080)
    expect(asked[0]).toMatchObject({ url: 'acme.example/pricing', width: 1920, height: 1080 })
    expect(asked[0].duration).toBeGreaterThan(1.5)
    // the narration's words, from the scene's start (the voice starts half a second in)
    expect(asked[0].words?.length).toBeGreaterThan(2)
    expect(asked[0].words![0].start).toBeGreaterThanOrEqual(0.5)
    expect(asked[0].words!.map((w) => w.w.toLowerCase().replace(/\W/g, ''))).toContain('pricing')
    const p = await load(id)
    const v = p.ai!.script!.scenes[0].visual as { kind: string; assetId: string; title: string }
    expect([p.width, p.height]).toEqual([1920, 1080])
    expect(v).toMatchObject({ kind: 'website', url: 'acme.example/pricing', confirmed: true, title: 'Acme · Pricing' })
    const shown = p.tracks.find((t) => t.main)!.items.filter((i): i is VideoItem => i.type === 'video' && i.assetId === v.assetId)
    expect(shown.length).toBeGreaterThan(0)
    expect(shown[0].fit).toBe('cover')
    // assembled again with the same address and narration: the recording is reused, nothing recorded again
    await assemble(id, p.ai!.script!.scenes)
    expect(asked).toHaveLength(1)
    // the AI asked to choose the stops: recorded again, with the AI's chooser
    await assemble(id, scenes({ kind: 'website', url: 'acme.example/pricing', confirmed: true, ai: true, assetId: v.assetId }))
    expect(asked).toHaveLength(2)
    expect(asked[0].choose).toBeUndefined()
    expect(typeof asked[1].choose).toBe('function')
    // a changed address is recorded again
    await assemble(id, scenes({ kind: 'website', url: 'acme.example/features', confirmed: true, assetId: v.assetId }))
    expect(asked).toHaveLength(3)
  }, 120_000)

  it('without the person’s word, or when the page can’t be shown, the scene shows its words and says why', async () => {
    const id = await newProject()
    const unconfirmed = await assemble(id, scenes({ kind: 'website', url: 'acme.example/pricing', confirmed: false }))
    expect(asked).toEqual([])
    expect(unconfirmed.notes?.join(' ')).toMatch(/s01: the website wasn’t recorded: say the page is yours/)
    failWith = new HttpError(422, 'invalid', 'This page asks to check you’re human, which Producer doesn’t get past. Try another page.')
    const failed = await assemble(id, scenes({ kind: 'website', url: 'acme.example/pricing', confirmed: true }))
    expect(failed.notes?.join(' ')).toMatch(/s01: the website couldn’t be shown \(This page asks to check you’re human.*\), so the scene shows its words/)
    const p = await load(id)
    // the script keeps what was asked, so the next assembly tries again
    expect(p.ai!.script!.scenes[0].visual).toMatchObject({ kind: 'website', url: 'acme.example/pricing' })
  }, 120_000)
})
