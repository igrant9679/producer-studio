// Cutaways (roadmap step 9, part 9b): a cutaway's footage from the media library (the made clip whose words best match
// the search) or an AI clip made from the search words by the space's own video model. The video model and the library's
// makers are stand-ins here; ffmpeg is real.
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import { ctx } from '../context'
import { assets } from '../db/schema'
import { getJob } from '../jobs/queue'
import { inlineContext, type JobContext } from '../jobs/worker'
import { type CutawayResult, cutawayJob, cutawayPrompt } from '../media/cutaway'
import { ffmpeg } from '../media/proc'
import { LIBRARY_MAKERS, forgetLibraryInfo, makeLibraryJob } from '../services/media-library'
import { type Client, setup, signup } from './helpers'

// the space's video model: a fal.ai Wan at $0.08 a second, for spaces that have one
const hasVideo = new Set<string>()
vi.mock('../ai/generate/capabilities', async (orig) => {
  const real = (await orig()) as typeof import('../ai/generate/capabilities')
  return {
    ...real,
    generationCapabilities: async (ws: string) => {
      const caps = await real.generationCapabilities(ws)
      return hasVideo.has(ws) ? { ...caps, video: { provider: 'fal', model: 'wan-2.2', maxSeconds: 8, pricePerSecond: 0.08 } } : { ...caps, video: undefined }
    },
  }
})
const asked: Array<{ prompt: string; aspect: string; seconds: number }> = []
vi.mock('../ai/produce', async (orig) => {
  const real = (await orig()) as typeof import('../ai/produce')
  return {
    ...real,
    makeAiClip: async (o: { prompt: string; aspect: string; seconds: number; outDir: string }) => {
      asked.push({ prompt: o.prompt, aspect: o.aspect, seconds: o.seconds })
      const file = path.join(o.outDir, 'ai.mp4')
      await ffmpeg(['-y', '-v', 'error', '-f', 'lavfi', '-i', `testsrc=size=320x180:rate=24:duration=${o.seconds}`, '-pix_fmt', 'yuv420p', '-c:v', 'libx264', file])
      return { file, mime: 'video/mp4', provider: 'fal', model: 'wan-2.2', seconds: o.seconds }
    },
  }
})

const real = { ...LIBRARY_MAKERS }
let client: Client
let workspaceId = ''
let userId = ''
let project = ''

async function make(id: string) {
  const jc = { job: { id: `j_${id}`, kind: 'library.make', workspaceId, userId, input: { item: id } }, signal: new AbortController().signal, progress: () => undefined, check: () => undefined } as unknown as JobContext
  await makeLibraryJob(jc)
}

async function find(b: Record<string, unknown>): Promise<CutawayResult> {
  const r = await client.json<{ id: string }>('POST', '/api/cutaways', { projectId: project, search: 'typing on a laptop', seconds: 4, ...b })
  expect(r.status, JSON.stringify(r.body)).toBe(200)
  const job = (await getJob(r.body.id))!
  return cutawayJob(inlineContext({ id: job.id, kind: job.kind, workspaceId: job.workspaceId, userId: job.userId, projectId: job.projectId, input: job.input }))
}

beforeAll(async () => {
  const t = await setup()
  ctx().config.freeMedia = true
  const u = await signup(t.app, 'Cutaway sources')
  client = u.client
  workspaceId = u.workspaceId
  userId = (await client.json<{ user: { id: string } }>('GET', '/api/auth/me')).body.user.id
  project = (await client.json<{ project: { id: string } }>('POST', '/api/projects', { workspaceId, name: 'Talk', width: 1280, height: 720 })).body.project.id
  LIBRARY_MAKERS.motion = async (o) => {
    const file = path.join(o.outDir, 'clip.mp4')
    await ffmpeg(['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=24:duration=2', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', file])
    return { file, mime: 'video/mp4', seconds: 2, provider: 'gemini', model: 'gemini-omni-1.2-flash' }
  }
}, 120_000)
afterAll(() => {
  Object.assign(LIBRARY_MAKERS, real)
  forgetLibraryInfo()
})

describe('where a cutaway’s footage comes from (step 9b)', () => {
  it('says which sources the space has: no library clips and no video model at first', async () => {
    const r = await client.json<{ available: boolean; sources: unknown }>('GET', `/api/cutaways?workspaceId=${workspaceId}`)
    expect(r.body.sources).toEqual({ stock: true, own: 0, library: 0 })
  })

  it('the media library: the made clip whose words match, the space’s copy, then none other; nothing unrelated', async () => {
    // nothing made yet: refused before any job
    expect((await client.json('POST', '/api/cutaways', { projectId: project, search: 'typing on a laptop', seconds: 4, source: 'library' })).status).toBe(404)
    await make('laptop-typing')
    await make('city-dusk')
    forgetLibraryInfo()
    expect((await client.json<{ sources: { library: number } }>('GET', `/api/cutaways?workspaceId=${workspaceId}`)).body.sources.library).toBe(2)
    const r = await find({ source: 'library' })
    expect(r).toMatchObject({ source: 'library', clipId: 'laptop-typing', title: 'Typing at Work', url: 'library:laptop-typing', passedOver: [] })
    const row = (await ctx().db.select().from(assets).where(eq(assets.id, r.asset.id)))[0]
    expect(row.workspaceId).toBe(workspaceId)
    expect(r.asset.kind).toBe('video')
    // Another: no other clip is about typing
    const again = await client.json<{ error?: { message: string } }>('POST', '/api/cutaways', { projectId: project, search: 'typing on a laptop', seconds: 4, source: 'library', avoid: ['library:laptop-typing'] })
    expect(again.status).toBe(404)
    expect(JSON.stringify(again.body)).toMatch(/No other clip in the media library is about “typing on a laptop”/)
    // a search no clip shares a word with: none, not the nearest
    expect((await client.json('POST', '/api/cutaways', { projectId: project, search: 'harbour at dawn', seconds: 4, source: 'library' })).status).toBe(404)
  }, 120_000)

  it('an AI clip: only with a video model; made from the words at the cutaway’s length and the video’s shape; priced in GET', async () => {
    const no = await client.json('POST', '/api/cutaways', { projectId: project, search: 'harbour at dawn', seconds: 4, source: 'ai' })
    expect(no.status).toBe(400)
    expect(JSON.stringify(no.body)).toMatch(/no AI video model/)
    hasVideo.add(workspaceId)
    expect((await client.json<{ sources: unknown }>('GET', `/api/cutaways?workspaceId=${workspaceId}`)).body.sources).toEqual({ stock: true, own: 0, library: 2, ai: { provider: 'fal', model: 'wan-2.2', maxSeconds: 8, pricePerSecond: 0.08 } })
    const r = await find({ search: 'harbour at dawn', seconds: 4.3, source: 'ai' })
    expect(asked.at(-1)).toEqual({ prompt: cutawayPrompt('harbour at dawn'), aspect: '16:9', seconds: 5 })
    expect(asked.at(-1)!.prompt).toMatch(/showing harbour at dawn\. .*No words, captions/)
    expect(r).toMatchObject({ source: 'ai', passedOver: [] })
    expect(r.url).toMatch(/^ai:/)
    const row = (await ctx().db.select().from(assets).where(eq(assets.id, r.asset.id)))[0]
    expect(row.origin).toBe('ai')
    expect(row.projectId).toBe(project)
  }, 120_000)
})
