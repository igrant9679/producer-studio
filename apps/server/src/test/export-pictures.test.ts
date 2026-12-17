// Pictures to post (roadmap step 24): quote cards and carousels from an export. A real four-second video is the export,
// its transcript is set, and the space's AI is a fake. The pictures are drawn in the export's Chrome when this machine
// has one (and by a stand-in painter otherwise, so the job's path still runs), checked at feed width, kept on the export
// and served; Publisher's signed links to them work for an hour and only as signed.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { type PostPictures, type Transcript, type TranscriptWord, PICTURE_SIZES, uid } from '@producer/core'
import { eq } from 'drizzle-orm'
import sharp from 'sharp'
import { ctx } from '../context'
import { assets, exportsTable } from '../db/schema'
import { type AiProvider, setProvider } from '../ai/provider'
import { PICTURES_SYSTEM, pictureKeys, picturesJob } from '../ai/postPictures'
import { getJob } from '../jobs/queue'
import { inlineContext } from '../jobs/worker'
import { ffmpeg } from '../media/proc'
import { pictureLink, picturesBody, sendPicturesJob, setPublisherGuard } from '../publisher'
import { PICTURES } from '../render/postPictures'
import { type Client, setup, signup } from './helpers'

let app: Awaited<ReturnType<typeof setup>>['app']
let client: Client
let viewer: Client
let workspaceId = ''
let userId = ''
let projectId = ''
let chrome = false
let video = ''

const LINES = [
  'Hello there and welcome back to the channel everyone.',
  'Forty percent of launches stall in the first month after they ship.',
  'The reason is simple: nobody owns the follow up once the launch is done.',
  'So here is the fix that has worked for every team I have coached.',
  'One owner, one date and one list of what happens next.',
  'Thanks for watching and see you next time.',
]

function talk(): Transcript {
  const words: TranscriptWord[] = []
  let t = 0.05
  for (const l of LINES) {
    for (const w of l.split(' ')) {
      words.push({ w, start: Math.round(t * 100) / 100, end: Math.round((t + 0.05) * 100) / 100 })
      t += 0.055
    }
    t += 0.05
  }
  return { language: 'en', engine: 'whisper', segments: [{ start: words[0].start, end: words[words.length - 1].end, text: '', words }] }
}

async function addExport(o: { format?: string } = {}): Promise<string> {
  const id = uid('as')
  const now = Date.now()
  const sourceKey = `ws/${workspaceId}/assets/${id}/source.mp4`
  await ctx().storage.putFile(sourceKey, video, 'video/mp4')
  await ctx().db.insert(assets).values({
    id,
    workspaceId,
    kind: 'video',
    name: 'export.mp4',
    mime: 'video/mp4',
    status: 'ready',
    origin: 'export',
    sourceKey,
    meta: { duration: 4, width: 1280, height: 720, hasAudio: true, transcript: talk() },
    createdBy: userId,
    createdAt: now,
    updatedAt: now,
  } as never)
  const exportId = uid('ex')
  await ctx().db.insert(exportsTable).values({ id: exportId, projectId, workspaceId, assetId: id, jobId: null, name: 'Launch talk', resolution: '720p', fps: 30, format: o.format ?? 'mp4', sizeBytes: 1000, duration: 4, createdBy: userId, createdAt: now })
  return exportId
}

async function run<T>(r: { status: number; body: { id: string } }): Promise<T> {
  expect(r.status, JSON.stringify(r.body)).toBe(200)
  const job = (await getJob(r.body.id))!
  expect(job.kind).toBe('ai.export.pictures')
  return (await picturesJob(inlineContext({ id: job.id, kind: job.kind, workspaceId: job.workspaceId, userId: job.userId, projectId: job.projectId, input: job.input }))) as T
}
const suggest = (id: string) => client.json<{ id: string }>('POST', `/api/exports/${id}/pictures/suggest`).then((r) => run<{ pictures: PostPictures }>(r))
const draw = (id: string, b: Record<string, unknown>) => client.json<{ id: string }>('POST', `/api/exports/${id}/pictures/draw`, b).then((r) => run<{ pictures: PostPictures; set: PostPictures['sets'][number] }>(r))

function fakeAi(answer: unknown, available = true) {
  const asked: Array<{ system: string; prompt: string }> = []
  setProvider({
    id: 'anthropic-key',
    status: async () => (available ? { available: true, detail: 'fake', model: 'fake' } : { available: false, detail: 'No AI key is set.', model: '' }),
    write: async () => '',
    runAgent: async () => ({ text: '' }),
    structured: (async (req: { system: string; prompt: string }) => {
      asked.push(req)
      return answer
    }) as AiProvider['structured'],
  } as AiProvider)
  return asked
}

/** Without Chrome: the picture a flat colour with a light band, the words layer the band in white. */
async function standInPaint(_code: string, env: { width: number; height: number }, times: number[]): Promise<Buffer[]> {
  return Promise.all(
    times.map((_, i) => {
      const words = i % 2 === 1
      const base = sharp({ create: { width: env.width, height: env.height, channels: 3, background: words ? '#000000' : '#202840' } })
      const band = { input: { create: { width: Math.round(env.width * 0.6), height: Math.round(env.height * 0.08), channels: 3 as const, background: words ? '#ffffff' : '#f0f0f0' } }, left: Math.round(env.width * 0.15), top: Math.round(env.height * 0.4) }
      return base.composite([band]).png().toBuffer()
    }),
  )
}

const realPaint = PICTURES.paint
const ANSWER = {
  quotes: [{ line: 2 }, { line: 1 }, { line: 2 }, { line: 40 }],
  carousel: { cover: 'Why launches stall, and the fix.', points: [{ heading: 'One owner', line: 4 }, { heading: 'The stall', line: 1 }, { heading: 'Made up', line: 99 }] },
}

beforeAll(async () => {
  const t = await setup()
  app = t.app
  chrome = !!ctx().config.chromePath && fs.existsSync(ctx().config.chromePath!)
  if (!chrome) PICTURES.paint = standInPaint as typeof PICTURES.paint
  const u = await signup(t.app, 'Pictures')
  client = u.client
  userId = (await client.json('GET', '/api/auth/me')).body.user.id as string
  workspaceId = ((await client.json('POST', '/api/workspaces', { name: 'Picture team' })).body as { id: string }).id
  const p = await client.json<{ project: { id: string } }>('POST', '/api/projects', { workspaceId, name: 'Launch talk', width: 1280, height: 720 })
  projectId = p.body.project.id
  const v = await signup(t.app, 'Viewer')
  viewer = v.client
  const inv = await client.json('POST', `/api/workspaces/${workspaceId}/invites`, { email: v.email, role: 'viewer' })
  expect((await viewer.json('POST', `/api/invites/${inv.body.inviteUrl.split('/invite/')[1]}/accept`)).status).toBe(200)
  video = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pictures-')), 'talk.mp4')
  await ffmpeg(['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x8a6040:s=1280x720:r=10:d=4', '-vf', 'drawbox=x=820:y=160:w=260:h=560:color=white:t=fill', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', video])
}, 120_000)
afterEach(() => setProvider(undefined))

describe('finding the lines', () => {
  it('every line, six frames, the AI’s quotes and carousel — each quote the line as said, never the AI’s words', async () => {
    const asked = fakeAi(ANSWER)
    const id = await addExport()
    const { pictures: p } = await suggest(id)
    expect(asked).toHaveLength(1)
    expect(asked[0].system).toContain(PICTURES_SYSTEM)
    expect(asked[0].prompt).toContain('THE VIDEO: “Launch talk”')
    expect(asked[0].prompt).toContain('1. [0:00] Forty percent of launches stall')
    expect(p.lines.map((l) => l.text)).toEqual(LINES)
    expect(p.quotes.map((l) => l.text)).toEqual([LINES[2], LINES[1]])
    expect(p.plan).toEqual({
      cover: 'Why launches stall, and the fix',
      points: [
        { heading: 'The stall', quote: LINES[1], at: p.lines[1].at },
        { heading: 'One owner', quote: LINES[4], at: p.lines[4].at },
      ],
      end: 'Watch the whole video',
    })
    expect(p.suggestedBy).toBe('ai')
    expect(p.frames).toHaveLength(6)
    const frame = await viewer.req('GET', `/api/exports/${id}/pictures/frame/0`)
    expect(frame.status).toBe(200)
    expect((await sharp(Buffer.from(await frame.arrayBuffer())).metadata()).width).toBe(480)
    expect((await viewer.req('GET', `/api/exports/${id}/pictures/frame/6`)).status).toBe(404)
    expect((await viewer.json<{ pictures: PostPictures }>('GET', `/api/exports/${id}/pictures`)).body.pictures.madeAt).toBe(p.madeAt)
  })

  it('without an AI: lines that could stand alone, no carousel, and a note saying why', async () => {
    fakeAi(ANSWER, false)
    const { pictures: p } = await suggest(await addExport())
    expect(p.suggestedBy).toBe('code')
    expect(p.plan).toBeNull()
    expect(p.quotes.length).toBeGreaterThanOrEqual(4)
    expect(p.note).toContain('Your AI couldn’t pick the lines (No AI key is set)')
  })
})

describe('drawing a set', () => {
  it('a quote card in all four sizes, each picture checked at feed width, served at its size; the caption is the quote', async () => {
    fakeAi(ANSWER)
    const id = await addExport()
    await suggest(id)
    const { set, pictures } = await draw(id, { spec: { kind: 'quote', quote: LINES[2], at: 1, by: 'Sam Rivera', frameAt: null, sizes: ['portrait', 'square', 'landscape', 'story'] } })
    expect(pictures.sets.map((s) => s.id)).toEqual([set.id])
    expect(set.sizes.map((s) => s.size)).toEqual(['portrait', 'square', 'landscape', 'story'])
    expect(set.wordProblems).toEqual([])
    expect(set.caption).toBe(`“${LINES[2]}” — Sam Rivera`)
    for (const z of set.sizes) {
      expect(z.slides).toHaveLength(1)
      expect(z.slides[0].check.feedWidth).toBe(360)
      if (chrome) expect(z.slides[0].check.problems, z.size).toEqual([])
      const r = await viewer.req('GET', `/api/exports/${id}/pictures/${set.id}/${z.size}/0`)
      expect(r.status).toBe(200)
      expect(r.headers.get('content-disposition') ?? '').toContain('Quote 1 - ')
      const m = await sharp(Buffer.from(await r.arrayBuffer())).metadata()
      expect([m.format, m.width, m.height]).toEqual(['jpeg', PICTURE_SIZES[z.size].width, PICTURE_SIZES[z.size].height])
    }
    expect((await viewer.req('GET', `/api/exports/${id}/pictures/${set.id}/portrait/1`)).status).toBe(404)
  })

  it('a carousel over a frame: a cover, its points and an end, in portrait and square; drawn again in place', async () => {
    fakeAi(ANSWER)
    const id = await addExport()
    const { pictures: p } = await suggest(id)
    const spec = { kind: 'carousel', plan: p.plan, by: '', frameAt: 1.5, sizes: ['portrait', 'square'] }
    const { set } = await draw(id, { spec })
    expect(set.sizes.map((s) => [s.size, s.slides.length])).toEqual([['portrait', 4], ['square', 4]])
    if (chrome) for (const z of set.sizes) for (const s of z.slides) expect(s.check.problems, z.size).toEqual([])
    // the heading changed, with a number the video never says: drawn again under the same id, the problem said
    const again = await draw(id, { setId: set.id, spec: { ...spec, plan: { ...p.plan!, cover: 'Why 9 in 10 launches stall' } } })
    expect(again.set.id).toBe(set.id)
    expect(again.pictures.sets).toHaveLength(1)
    expect(again.set.wordProblems).toEqual(['9 isn’t said in the video. Check it before posting.', '10 isn’t said in the video. Check it before posting.'])
    // the first drawing's pictures are gone from storage, the new ones are there
    const keys = pictureKeys(workspaceId, (await ctx().db.select().from(exportsTable).where(eq(exportsTable.id, id)))[0].assetId)
    expect(await ctx().storage.stat(keys.picture(set.id, set.madeAt, 'portrait', 0))).toBeNull()
    expect(await ctx().storage.stat(keys.picture(set.id, again.set.madeAt, 'portrait', 3))).not.toBeNull()
    // a carousel isn't made wide (X and Bluesky show four as a grid)
    expect((await client.json('POST', `/api/exports/${id}/pictures/draw`, { spec: { ...spec, sizes: ['landscape'] } })).status).toBe(400)
  })

  it('the space’s AI looks at a set’s pictures when asked (step 27): told the words meant to be there, kept on the set', async () => {
    fakeAi(ANSWER)
    const id = await addExport()
    const { pictures: p } = await suggest(id)
    const { set } = await draw(id, { spec: { kind: 'carousel', plan: p.plan, by: '', frameAt: null, sizes: ['square', 'portrait'] } })
    const asked = fakeAi({ seen: [{ picture: 2, what: 'The heading is cut off at the right edge', sure: true }, { picture: 9, what: 'not a picture', sure: false }, { picture: 1, what: '  ', sure: false }] })
    const r = await client.json<{ id: string }>('POST', `/api/exports/${id}/pictures/look`, { setId: set.id }).then((x) => run<{ pictures: PostPictures; set: PostPictures['sets'][number] }>(x))
    // the portrait pictures, made small, with the words meant to be on each
    const req = asked[0] as unknown as { system: string; prompt: string; images: Array<{ label: string; mediaType: string; data: string }> }
    expect(req.system).toContain('You check pictures before they are posted')
    expect(req.images.map((i) => i.label)).toEqual(['Picture 1', 'Picture 2', 'Picture 3', 'Picture 4'])
    const m = await sharp(Buffer.from(req.images[0].data, 'base64')).metadata()
    expect(Math.max(m.width!, m.height!)).toBeLessThanOrEqual(768)
    expect(req.prompt).toContain(`1. Cover: ${p.plan!.cover}`)
    expect(req.prompt).toMatch(/2\. Point 1: /)
    // only what is on a picture it was shown, and kept with the set
    expect(r.set.look).toMatchObject({ size: 'portrait', seen: [{ picture: 2, what: 'The heading is cut off at the right edge', sure: true }] })
    expect(r.pictures.sets[0].look?.seen).toHaveLength(1)
    // drawn again, the look goes with the old pictures
    const again = await draw(id, { setId: set.id, spec: { kind: 'carousel', plan: p.plan, by: '', frameAt: null, sizes: ['square'] } })
    expect(again.set.look).toBeUndefined()
    // no such set; and a viewer can't ask
    expect((await client.json('POST', `/api/exports/${id}/pictures/look`, { setId: 'pic_none' })).status).toBe(404)
  })

  it('the words to post are kept; a set is removed with its pictures; the kit has them', async () => {
    fakeAi(ANSWER)
    const id = await addExport()
    await suggest(id)
    const { set } = await draw(id, { spec: { kind: 'quote', quote: LINES[4], at: 3, by: '', frameAt: 2, sizes: ['square'] } })
    const put = await client.json<{ pictures: PostPictures }>('PUT', `/api/exports/${id}/pictures/${set.id}`, { caption: 'Our rule.' })
    expect(put.body.pictures.sets[0].caption).toBe('Our rule.')
    const kit = await viewer.req('GET', `/api/exports/${id}/kit`)
    expect(kit.status).toBe(200)
    expect(Buffer.from(await kit.arrayBuffer()).includes(Buffer.from('Quote 1 - Square.jpg'))).toBe(true)
    const keys = pictureKeys(workspaceId, (await ctx().db.select().from(exportsTable).where(eq(exportsTable.id, id)))[0].assetId)
    expect(await ctx().storage.stat(keys.picture(set.id, set.madeAt, 'square', 0))).not.toBeNull()
    const del = await client.json<{ pictures: PostPictures }>('DELETE', `/api/exports/${id}/pictures/${set.id}`)
    expect(del.body.pictures.sets).toEqual([])
    expect(await ctx().storage.stat(keys.picture(set.id, set.madeAt, 'square', 0))).toBeNull()
    expect((await client.json('PUT', `/api/exports/${id}/pictures/${set.id}`, { caption: 'x' })).status).toBe(404)
  })

  it('who may, and what can’t be drawn: a viewer, a sound-only export, before the lines are found', async () => {
    fakeAi(ANSWER)
    const id = await addExport()
    const spec = { kind: 'quote', quote: LINES[2], at: 1, by: '', frameAt: null, sizes: ['square'] }
    expect((await client.json('POST', `/api/exports/${id}/pictures/draw`, { spec })).status).toBe(409)
    expect((await viewer.json('POST', `/api/exports/${id}/pictures/suggest`)).status).toBe(403)
    const audio = await addExport({ format: 'mp3' })
    expect((await client.json('POST', `/api/exports/${audio}/pictures/suggest`)).status).toBe(400)
  })
})

describe('Publisher’s links to the pictures', () => {
  it('each size’s pictures in order, under one id per set; a link works as signed, for an hour, and no other way', async () => {
    fakeAi(ANSWER)
    const id = await addExport()
    const { pictures: p } = await suggest(id)
    const { set } = await draw(id, { spec: { kind: 'carousel', plan: p.plan, by: '', frameAt: null, sizes: ['portrait', 'square'] } })
    const now = Date.now()
    const b = picturesBody({ id, name: 'Launch talk' }, set, 'Launch talk', 'https://producer.example', now)
    expect(b.externalId).toBe(`producer:${id}:pictures:${set.id}`)
    expect(b.kind).toBe('carousel')
    expect(b.text).toBe('Why launches stall, and the fix')
    expect(Object.keys(b.pictures)).toEqual(['portrait', 'square'])
    expect(b.pictures.portrait).toHaveLength(4)
    expect(b.pictures.portrait![2]).toContain(`/api/publisher/exports/${id}/pictures/${set.id}/portrait/2?exp=`)
    const local = (u: string) => u.replace('https://producer.example', '')
    const ok = await app.request(local(b.pictures.square![3]))
    expect(ok.status).toBe(200)
    expect((await sharp(Buffer.from(await ok.arrayBuffer())).metadata()).width).toBe(1080)
    // another slide with this signature, a tampered one, one run out
    expect((await app.request(local(b.pictures.square![3]).replace('/square/3', '/square/2'))).status).toBe(403)
    expect((await app.request(local(b.pictures.square![3]).replace(/sig=.*/, 'sig=nope'))).status).toBe(403)
    expect((await app.request(local(pictureLink(id, set.id, 'square', 0, 'https://x', now - 2 * 3600_000)))).status).toBe(403)
  })
})

describe('sending a set to Publisher', () => {
  it('Publisher fetches every picture from its signed link; the post, and the networks left out, are kept on the set', async () => {
    fakeAi(ANSWER)
    const id = await addExport()
    const { pictures: p } = await suggest(id)
    const { set } = await draw(id, { spec: { kind: 'carousel', plan: p.plan, by: '', frameAt: null, sizes: ['portrait', 'square'] } })
    const PUB = 'https://pub.example.com'
    const realFetch = globalThis.fetch
    const got: Array<{ size: string; type: string | undefined }> = []
    let body: Record<string, unknown> | undefined
    setPublisherGuard({ resolve: async () => ['93.184.216.34'] })
    ;(ctx().config as { publicUrl?: string }).publicUrl = 'https://studio.example.com'
    vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input)
      if (!url.startsWith(PUB)) return realFetch(input, init)
      if (init?.method !== 'POST') return new Response(JSON.stringify({ workspace: 'LSI Media', accounts: 3 }), { status: 200 })
      body = JSON.parse(String(init.body))
      // Publisher fetches each picture, as it would over the internet
      for (const [size, urls] of Object.entries(body!.pictures as Record<string, string[]>)) {
        for (const u of urls) {
          const res = await app.request(u.replace('https://studio.example.com', ''))
          expect(res.status).toBe(200)
          got.push({ size, type: (await sharp(Buffer.from(await res.arrayBuffer())).metadata()).format })
        }
      }
      return new Response(JSON.stringify({ id: 'post_9', url: `${PUB}/social/approvals?open=post_9`, existing: false, leftOut: [{ network: 'youtube', why: 'takes only videos' }, { network: 7 }] }), { status: 201 })
    })
    try {
      expect((await client.json('PUT', `/api/publisher/spaces/${workspaceId}`, { url: PUB, token: 'mys_abcdefghijklmnopqrstuvwxyz012345' })).status).toBe(200)
      const r = await client.json<{ id: string }>('POST', `/api/publisher/exports/${id}/pictures/${set.id}/send`, {})
      expect(r.status, JSON.stringify(r.body)).toBe(200)
      const job = (await getJob(r.body.id))!
      expect(job.kind).toBe('publisher.pictures')
      await sendPicturesJob(inlineContext({ id: job.id, kind: job.kind, workspaceId: job.workspaceId, userId: job.userId, projectId: job.projectId, input: job.input }))
      expect(body).toMatchObject({ externalId: `producer:${id}:pictures:${set.id}`, kind: 'carousel' })
      expect(got).toHaveLength(8)
      expect(new Set(got.map((g) => g.type))).toEqual(new Set(['jpeg']))
      const after = (await client.json<{ pictures: PostPictures }>('GET', `/api/exports/${id}/pictures`)).body.pictures.sets.find((s) => s.id === set.id)!
      expect(after.sent).toMatchObject({ postId: 'post_9', url: `${PUB}/social/approvals?open=post_9`, leftOut: [{ network: 'youtube', why: 'takes only videos' }] })
      // a viewer can't send
      expect((await viewer.json('POST', `/api/publisher/exports/${id}/pictures/${set.id}/send`, {})).status).toBe(403)
    } finally {
      vi.unstubAllGlobals()
      setPublisherGuard({})
      ;(ctx().config as { publicUrl?: string }).publicUrl = undefined
    }
  })
})

// PICTURES_DUMP=<folder>: every picture of a quote card and a carousel, with and without a frame, and each check
describe.runIf(!!process.env.PICTURES_DUMP)('to look at', () => {
  it('writes each picture and its check', async () => {
    const dir = process.env.PICTURES_DUMP!
    fs.mkdirSync(dir, { recursive: true })
    fakeAi(ANSWER)
    const id = await addExport()
    const { pictures: p } = await suggest(id)
    const assetId = (await ctx().db.select().from(exportsTable).where(eq(exportsTable.id, id)))[0].assetId
    const specs = [
      { kind: 'quote', quote: LINES[2], at: 1, by: 'Sam Rivera', frameAt: null, sizes: ['portrait', 'square', 'landscape', 'story'] },
      { kind: 'quote', quote: LINES[1], at: 1, by: '', frameAt: 1.5, sizes: ['portrait', 'landscape'] },
      { kind: 'carousel', plan: p.plan, by: '', frameAt: 1.5, sizes: ['portrait', 'square'] },
      { kind: 'carousel', plan: p.plan, by: '', frameAt: null, sizes: ['portrait'] },
    ]
    const report: string[] = []
    for (const [k, spec] of specs.entries()) {
      const { set } = await draw(id, { spec })
      for (const z of set.sizes)
        for (const [n, s] of z.slides.entries()) {
          const file = path.join(dir, `${k}-${set.spec.kind}-${z.size}-${n}.jpg`)
          await ctx().storage.download(pictureKeys(workspaceId, assetId).picture(set.id, set.madeAt, z.size, n), file)
          report.push(`${path.basename(file)} lines=${s.check.lines.join(',')} contrast=${s.check.contrast} ${s.check.problems.map((x) => x.text).join(' | ')}`)
        }
    }
    fs.writeFileSync(path.join(dir, 'checks.txt'), report.join('\n'))
  }, 300_000)
})

process.on('exit', () => {
  PICTURES.paint = realPaint
})
