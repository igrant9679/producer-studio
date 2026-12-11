// Cutaways (roadmap step 9, part 9a): one cutaway's footage found in the free stock libraries, the space's AI looking at
// each result first, and kept in the project's media. The libraries and the AI are stand-ins here; ffmpeg is real.
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { type BeatLine, CUTAWAY_SECONDS } from '@producer/core'
import { eq } from 'drizzle-orm'
import { ctx } from '../context'
import { assets } from '../db/schema'
import { STOCK } from '../ai/stock-check'
import { beatsFromAnswer } from '../ai/graphics'
import { getJob } from '../jobs/queue'
import { inlineContext } from '../jobs/worker'
import { type CutawayResult, cutawayAspect, cutawayJob } from '../media/cutaway'
import { ffmpeg } from '../media/proc'
import { type Client, setup, signup } from './helpers'

const real = { ...STOCK }
let client: Client
let viewer: Client
let wide = ''
let tall = ''
let work = ''

type Kind = 'video' | 'photo'
/** A library's results of one kind: `n` of them, named by kind and index. */
const results = (kind: Kind, n: number) =>
  Array.from({ length: n }, (_, i) => ({ id: `${kind}-${i}`, url: `https://example/${kind}/${i}`, pageUrl: `https://example/page/${kind}/${i}`, author: `Author ${i}`, authorUrl: '', previewImage: '', duration: kind === 'video' ? 8 : 0, width: 1280, height: 720, kind, source: 'commons' as const, licence: 'CC BY 4.0' }))

/** Stand-in libraries: `videos` and `photos` results for any search; each download a real small file. */
function libraries(o: { videos: number; photos: number; shows?: (id: string) => boolean }) {
  const searched: Array<{ media: string; query: string; aspect: string }> = []
  const got: string[] = []
  STOCK.search = (async (q: { media?: string; query: string; aspect: string; skip?: string[] }) => {
    searched.push({ media: q.media ?? 'video', query: q.query, aspect: q.aspect })
    if (q.skip?.length) return []
    return q.media === 'photo' ? results('photo', o.photos) : results('video', o.videos)
  }) as typeof STOCK.search
  STOCK.download = (async (pick: { id: string; kind?: Kind }) => {
    got.push(pick.id)
    const video = pick.kind === 'video'
    const file = path.join(work, `${pick.id}-${got.length}.${video ? 'mp4' : 'jpg'}`)
    if (video) await ffmpeg(['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=24:duration=3', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', file])
    else await ffmpeg(['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=teal:size=640x360', '-frames:v', '1', file])
    return { file, mime: video ? 'video/mp4' : 'image/jpeg', provider: 'commons', model: pick.id }
  }) as typeof STOCK.download
  const looked: string[] = []
  STOCK.shows = async (q) => {
    const id = got[got.length - 1]
    looked.push(id)
    return (o.shows ?? (() => true))(id) ? { shows: true, reason: 'boats in a harbour' } : { shows: false, reason: 'a car park' }
  }
  return { searched, got, looked }
}

async function find(projectId: string, b: Record<string, unknown> = {}): Promise<{ result: CutawayResult; input: Record<string, unknown> }> {
  const r = await client.json<{ id: string }>('POST', '/api/cutaways', { projectId, search: 'harbour at dawn', said: 'the harbour at dawn is where it began', seconds: 4, ...b })
  expect(r.status, JSON.stringify(r.body)).toBe(200)
  const job = (await getJob(r.body.id))!
  expect(job.kind).toBe('media.cutaway')
  const input = job.input as Record<string, unknown>
  return { result: await cutawayJob(inlineContext({ id: job.id, kind: job.kind, workspaceId: job.workspaceId, userId: job.userId, projectId: job.projectId, input: job.input })), input }
}

beforeAll(async () => {
  const t = await setup()
  ctx().config.freeMedia = true
  work = path.join(ctx().config.dataDir, 'cutaways-test')
  fs.mkdirSync(work, { recursive: true })
  const u = await signup(t.app, 'Cutaways')
  client = u.client
  const workspaceId = ((await client.json('POST', '/api/workspaces', { name: 'Cutaway team' })).body as { id: string }).id
  wide = (await client.json<{ project: { id: string } }>('POST', '/api/projects', { workspaceId, name: 'Talk', width: 1280, height: 720 })).body.project.id
  tall = (await client.json<{ project: { id: string } }>('POST', '/api/projects', { workspaceId, name: 'Short', width: 1080, height: 1920 })).body.project.id
  const v = await signup(t.app, 'Viewer')
  viewer = v.client
  const inv = await client.json('POST', `/api/workspaces/${workspaceId}/invites`, { email: v.email, role: 'viewer' })
  expect((await viewer.json('POST', `/api/invites/${inv.body.inviteUrl.split('/invite/')[1]}/accept`)).status).toBe(200)
}, 120_000)
afterEach(() => Object.assign(STOCK, real))

describe('a cutaway’s footage (step 9)', () => {
  it('passes over clips that don’t show it, keeps the first that does in the project’s media, with its credit', async () => {
    const lib = libraries({ videos: 4, photos: 0, shows: (id) => id !== 'video-0' })
    const { result, input } = await find(wide)
    expect(input.aspect).toBe('16:9')
    expect(lib.searched[0]).toMatchObject({ media: 'video', query: 'harbour at dawn', aspect: '16:9' })
    expect(lib.got).toEqual(['video-0', 'video-1'])
    expect(result.passedOver).toEqual(['a car park'])
    expect(result.url).toBe('https://example/video/1')
    expect(result.credit).toMatchObject({ author: 'Author 1', url: 'https://example/page/video/1', licence: 'CC BY 4.0' })
    expect(result.photo).toBeUndefined()
    expect(result.asset.kind).toBe('video')
    const row = (await ctx().db.select().from(assets).where(eq(assets.id, result.asset.id)))[0]
    expect(row.origin).toBe('stock')
    expect(row.projectId).toBe(wide)
    expect(row.status).toBe('ready')
  })

  it('Another skips the ones already used; a tall project searches tall footage', async () => {
    const lib = libraries({ videos: 3, photos: 0 })
    const { result, input } = await find(tall, { avoid: ['https://example/video/0'] })
    expect(input.aspect).toBe('9:16')
    expect(lib.got).toEqual(['video-1'])
    expect(result.url).toBe('https://example/video/1')
  })

  it('when no clip shows it, a photo, said as such; when nothing does, says so in words', async () => {
    libraries({ videos: 2, photos: 2, shows: (id) => id.startsWith('photo') })
    const { result } = await find(wide)
    expect(result.photo).toBe(true)
    expect(result.asset.kind).toBe('image')
    expect(result.passedOver).toEqual([])
    libraries({ videos: 1, photos: 1, shows: () => false })
    const err = await find(wide).catch((e: Error) => e)
    expect(err).toBeInstanceOf(Error)
    expect((err as Error).message).toMatch(/harbour at dawn/)
  })

  it('editors only, a few words to search for, and no longer than a cutaway can be', async () => {
    libraries({ videos: 1, photos: 0 })
    expect((await viewer.json('POST', '/api/cutaways', { projectId: wide, search: 'harbour at dawn', seconds: 4 })).status).toBe(403)
    expect((await client.json('POST', '/api/cutaways', { projectId: wide, search: 'ab', seconds: 4 })).status).toBe(400)
    expect((await client.json('POST', '/api/cutaways', { projectId: wide, search: 'harbour', seconds: CUTAWAY_SECONDS.max * 2 + 1 })).status).toBe(400)
    expect((await client.json('GET', '/api/cutaways')).body).toEqual({ available: true })
  })

  it('reads the shape of any project', () => {
    expect(cutawayAspect(1920, 1080)).toBe('16:9')
    expect(cutawayAspect(1080, 1920)).toBe('9:16')
    expect(cutawayAspect(1080, 1080)).toBe('1:1')
  })
})

describe('the graphics AI picks cutaways (step 9)', () => {
  const lines: BeatLine[] = [
    { start: 1, end: 5, text: 'Hello and welcome.' },
    { start: 12, end: 18, text: 'We started out at the harbour at dawn.' },
    { start: 20, end: 26, text: 'Forty percent of the boats were gone.' },
  ]
  it('takes its search words, on the whole screen, offered switched on', () => {
    const beats = beatsFromAnswer(lines, [
      { from: 2, to: 2, kind: 'cutaway', why: 'a place: the harbour', search: 'harbour at dawn with fishing boats' },
      { from: 3, to: 3, kind: 'cutaway', why: 'no words', search: '' },
    ])
    expect(beats).toHaveLength(1)
    expect(beats[0]).toMatchObject({ start: 12, end: 18, graphic: { kind: 'cutaway', search: 'harbour at dawn with fishing boats' }, on: true, from: 'ai' })
  })
})
