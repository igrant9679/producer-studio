// Ready to post, part 8b: three thumbnails for an export. A real four-second video (a bright "person" on the right of a
// dark picture) is stored as the export; a stand-in cut-out model says bright is person; the space's AI is a fake. The
// designs are drawn in the export's Chrome when this machine has one (and by a stand-in painter otherwise, so the job's
// path is still run), checked at list size, kept on the export, served, and one is made the export's thumbnail.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { type ExportRecord, type ExportThumbs, type Transcript, type TranscriptWord, checkPostWords, postSheet, uid } from '@producer/core'
import { eq } from 'drizzle-orm'
import sharp from 'sharp'
import { ctx } from '../context'
import { assets, exportsTable } from '../db/schema'
import { type AiProvider, setProvider } from '../ai/provider'
import { THUMB_WORDS_SYSTEM, thumbKeys, thumbsJob } from '../ai/thumbnails'
import { getJob } from '../jobs/queue'
import { inlineContext } from '../jobs/worker'
import { setMattingMissingForTests, setMattingModelForTests } from '../media/matting'
import { ffmpeg } from '../media/proc'
import { THUMBS } from '../render/thumbnail'
import { type Client, setup, signup } from './helpers'

let client: Client
let viewer: Client
let workspaceId = ''
let userId = ''
let projectId = ''
let chrome = false
let video = ''
let stranger: Client

const brightIsPerson = async (rgb: Uint8Array, w: number, h: number) => {
  const m = new Float32Array(w * h)
  for (let p = 0; p < w * h; p++) m[p] = rgb[p * 3] > 128 ? 1 : 0
  return m
}

/** Six lines; the second says "forty percent" at 1.2 s. */
function talk(): Transcript {
  const words: TranscriptWord[] = []
  const lines = ['hello there', 'forty percent of launches stall', 'nobody owns the follow up', 'that is the reason', 'so here is the fix', 'thanks for watching']
  let t = 0.1
  for (const l of lines) {
    for (const [k, w] of l.split(' ').entries()) {
      words.push({ w: k === l.split(' ').length - 1 ? `${w}.` : w, start: Math.round(t * 100) / 100, end: Math.round((t + 0.1) * 100) / 100 })
      t += 0.11
    }
    t += 0.05
  }
  return { language: 'en', engine: 'whisper', segments: [{ start: words[0].start, end: words[words.length - 1].end, text: '', words }] }
}

async function addExport(o: { format?: string; name?: string; source?: string } = {}): Promise<string> {
  const id = uid('as')
  const now = Date.now()
  const sourceKey = `ws/${workspaceId}/assets/${id}/source.mp4`
  await ctx().storage.putFile(sourceKey, o.source ?? video, 'video/mp4')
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
  await ctx().db.insert(exportsTable).values({ id: exportId, projectId, workspaceId, assetId: id, jobId: null, name: o.name ?? 'Launch talk', resolution: '720p', fps: 30, format: o.format ?? 'mp4', sizeBytes: 1000, duration: 4, createdBy: userId, createdAt: now })
  return exportId
}

async function make(exportId: string, b: Record<string, unknown> = {}): Promise<ExportThumbs> {
  const r = await client.json<{ id: string }>('POST', `/api/exports/${exportId}/thumbs`, b)
  expect(r.status, JSON.stringify(r.body)).toBe(200)
  const job = (await getJob(r.body.id))!
  expect(job.kind).toBe('ai.export.thumbs')
  return (await thumbsJob(inlineContext({ id: job.id, kind: job.kind, workspaceId: job.workspaceId, userId: job.userId, projectId: job.projectId, input: job.input }))).thumbs
}

function fakeAi(options: string[], available = true) {
  const asked: Array<{ system: string; prompt: string }> = []
  setProvider({
    id: 'anthropic-key',
    status: async () => (available ? { available: true, detail: 'fake', model: 'fake' } : { available: false, detail: 'No AI key is set.', model: '' }),
    write: async () => '',
    runAgent: async () => ({ text: '' }),
    structured: (async (req: { system: string; prompt: string }) => {
      asked.push(req)
      return { options: options.map((words) => ({ words })) }
    }) as AiProvider['structured'],
  } as AiProvider)
  return asked
}

/** Without Chrome: each frame a flat picture, the words layer a white band, so the job's path still runs. */
async function standInPaint(_code: string, env: { width: number; height: number }, times: number[]): Promise<Buffer[]> {
  return Promise.all(
    times.map((_, i) => {
      const layer = i % 4
      const base = sharp({ create: { width: env.width, height: env.height, channels: 3, background: layer === 0 ? '#202840' : '#000000' } })
      const band = { input: { create: { width: Math.round(env.width * 0.4), height: Math.round(env.height * 0.15), channels: 3 as const, background: '#ffffff' } }, left: 60, top: 100 }
      return (layer === 2 ? base : base.composite([band])).png().toBuffer()
    }),
  )
}

const realPaint = THUMBS.paint

beforeAll(async () => {
  const t = await setup()
  chrome = !!ctx().config.chromePath && fs.existsSync(ctx().config.chromePath!)
  if (!chrome) THUMBS.paint = standInPaint as typeof THUMBS.paint
  const u = await signup(t.app, 'Thumbs')
  client = u.client
  userId = (await client.json('GET', '/api/auth/me')).body.user.id as string
  workspaceId = ((await client.json('POST', '/api/workspaces', { name: 'Thumbnail team' })).body as { id: string }).id
  const p = await client.json<{ project: { id: string } }>('POST', '/api/projects', { workspaceId, name: 'Launch talk', width: 1280, height: 720 })
  projectId = p.body.project.id
  const v = await signup(t.app, 'Viewer')
  viewer = v.client
  stranger = (await signup(t.app, 'Stranger')).client
  const inv = await client.json('POST', `/api/workspaces/${workspaceId}/invites`, { email: v.email, role: 'viewer' })
  expect((await viewer.json('POST', `/api/invites/${inv.body.inviteUrl.split('/invite/')[1]}/accept`)).status).toBe(200)
  // four seconds: dark blue, a white "person" on the right standing on the bottom edge
  video = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'thumbs-')), 'talk.mp4')
  await ffmpeg(['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x182040:s=1280x720:r=10:d=4', '-vf', 'drawbox=x=820:y=160:w=260:h=560:color=white:t=fill', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', video])
}, 120_000)
afterEach(() => {
  setProvider(undefined)
  setMattingModelForTests(null)
  setMattingMissingForTests(null)
})

describe('making the thumbnails', () => {
  it('offers six frames, cuts the person out, takes the AI’s best words, draws three designs and keeps them on the export', async () => {
    setMattingModelForTests(brightIsPerson)
    const asked = fakeAi(['The launch talk', 'Nobody owns it', 'The real fix'])
    const id = await addExport()
    const t = await make(id)
    // the words: the first option only repeats the title, so the second is used
    expect(asked).toHaveLength(1)
    expect(asked[0].system).toBe(THUMB_WORDS_SYSTEM)
    expect(asked[0].prompt).toContain('THE TITLE: “Launch talk”')
    expect(t.wordOptions).toEqual(['The launch talk', 'Nobody owns it', 'The real fix'])
    expect(t.words).toBe('Nobody owns it')
    expect(t.wordsBy).toBe('ai')
    expect(t.wordProblems).toEqual([])
    // the frames: the moment "forty percent" is said first among them
    expect(t.frames).toHaveLength(6)
    const num = t.frames.find((f) => f.why.startsWith('A number'))!
    expect(num.why).toContain('forty percent')
    expect(t.frameAt).toBe(num.at)
    expect([t.shape, t.width, t.height]).toEqual(['landscape', 1280, 720])
    expect(t.person).toBe(true)
    expect(t.designs.map((d) => d.design)).toEqual(['cutout', 'brand', 'headline'])
    for (const d of t.designs) {
      expect(d.bytes).toBeGreaterThan(1000)
      expect(d.bytes).toBeLessThan(2 * 1024 * 1024)
      expect(d.check.listWidth).toBe(170)
    }
    const row = (await ctx().db.select().from(exportsTable).where(eq(exportsTable.id, id)))[0]
    expect(row.thumbs?.madeAt).toBe(t.madeAt)
    // served: a design at full size, a frame small, both to a viewer
    const design = await viewer.req('GET', `/api/exports/${id}/thumbs/design/cutout`)
    expect(design.status).toBe(200)
    const meta = await sharp(Buffer.from(await design.arrayBuffer())).metadata()
    expect([meta.format, meta.width, meta.height]).toEqual(['jpeg', 1280, 720])
    const frame = await viewer.req('GET', `/api/exports/${id}/thumbs/frame/0`)
    expect(frame.status).toBe(200)
    expect((await sharp(Buffer.from(await frame.arrayBuffer())).metadata()).width).toBe(480)
    expect((await viewer.req('GET', `/api/exports/${id}/thumbs/frame/6`)).status).toBe(404)
    expect((await viewer.req('GET', `/api/exports/${id}/thumbs/design/nope`)).status).toBe(404)
    const g = await viewer.json<{ thumbs: ExportThumbs; picture: { why?: string } }>('GET', `/api/exports/${id}/thumbs`)
    expect(g.body.thumbs.words).toBe('Nobody owns it')
    expect(g.body.picture.why).toBeTruthy()
  })

  it.runIf(true)('in Chrome: all three designs pass the four checks at list size, and the cut-out puts the person on the right', async ({ skip }) => {
    if (!chrome) skip()
    setMattingModelForTests(brightIsPerson)
    fakeAi(['Nobody owns it'])
    const t = await make(await addExport())
    for (const d of t.designs) {
      expect(d.check.problems, d.design).toEqual([])
      expect(Math.min(...d.check.lines), d.design).toBeGreaterThanOrEqual(8)
      expect(d.check.contrast, d.design).toBeGreaterThanOrEqual(3)
    }
  })

  it('the person’s own words are drawn as they are, with what is wrong with them said; the AI isn’t asked', async () => {
    setMattingModelForTests(brightIsPerson)
    const asked = fakeAi(['never used'])
    const id = await addExport()
    const t = await make(id, { words: '“70% stall.”' })
    expect(asked).toHaveLength(0)
    expect(t.words).toBe('70% stall')
    expect(t.wordsBy).toBe('person')
    expect(t.wordProblems).toEqual(['70% isn’t said in the video. Check it before posting.'])
    // again with another frame: the words and frames stay (not made again), the frame changes, the last run's pictures go
    const assetId = (await ctx().db.select().from(exportsTable).where(eq(exportsTable.id, id)))[0].assetId
    const frame0 = `ws/${workspaceId}/assets/${assetId}/thumbs/frames/0.jpg`
    await ctx().storage.put(frame0, Buffer.from('kept'), { contentType: 'image/jpeg' })
    const again = await make(id, { frameAt: 3 })
    expect((await ctx().storage.stat(frame0))?.size).toBe(4)
    expect(asked).toHaveLength(0)
    expect(again.words).toBe('70% stall')
    expect(again.frameAt).toBe(3)
    expect(again.frames).toEqual(t.frames)
    expect(await ctx().storage.stat(`ws/${workspaceId}/assets/${(await ctx().db.select().from(exportsTable).where(eq(exportsTable.id, id)))[0].assetId}/thumbs/${t.madeAt}/brand.jpg`)).toBeNull()
    // new words from the AI when asked
    fakeAi(['The real fix'])
    expect((await make(id, { newWords: true })).words).toBe('The real fix')
  })

  it('nobody in the frame: no cut-out design, and the note says why', async () => {
    setMattingModelForTests(async (_rgb, w, h) => new Float32Array(w * h))
    fakeAi(['Nobody owns it'])
    const t = await make(await addExport())
    expect(t.person).toBe(false)
    expect(t.designs.map((d) => d.design)).toEqual(['brand', 'headline'])
    expect(t.note).toContain('Nobody was found in this frame')
  })

  it('without the cut-out model or an AI: the frame as it is, the title’s words, and notes saying so', async () => {
    setMattingMissingForTests('the model file is missing')
    fakeAi([], false)
    const t = await make(await addExport())
    expect(t.designs.map((d) => d.design)).toEqual(['brand', 'headline'])
    expect(t.words).toBe('Launch talk')
    expect(t.wordsBy).toBe('title')
    expect(t.note).toContain('cut-out model isn’t on this server (the model file is missing)')
    expect(t.note).toContain('Your AI couldn’t write the words (No AI key is set)')
  })
})

// THUMBS_DUMP=<folder>: the designs for a real person (fixtures/speaker.mp4, with the real cut-out model), landscape and
// as a short's cover, written there to be looked at.
describe.runIf(!!process.env.THUMBS_DUMP)('a real speaker, to look at', () => {
  it('writes each design and its check', async () => {
    const dir = process.env.THUMBS_DUMP!
    fs.mkdirSync(dir, { recursive: true })
    const speaker = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1')), 'fixtures', 'speaker.mp4')
    const tall = path.join(dir, 'tall.mp4')
    await ffmpeg(['-y', '-v', 'error', '-i', speaker, '-vf', 'crop=202:360,scale=360:640', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', tall])
    for (const [name, src] of [['wide', speaker], ['tall', tall]] as const) {
      fakeAi([process.env.THUMBS_WORDS ?? 'Nobody owns the follow-up'])
      const id = await addExport({ source: src })
      const t = await make(id, { frameAt: 1 })
      for (const d of t.designs) {
        const r = await client.req('GET', `/api/exports/${id}/thumbs/design/${d.design}`)
        fs.writeFileSync(path.join(dir, `${name}-${d.design}.jpg`), Buffer.from(await r.arrayBuffer()))
        console.log(name, d.design, JSON.stringify(d.check))
      }
    }
  }, 120_000)
})

describe('the cut-out', () => {
  it('keeps the person and drops the specks the model leaves in the background', async () => {
    const { cleanCutout, personBox } = await import('../render/thumbnail')
    const w = 200
    const h = 120
    const px = Buffer.alloc(w * h * 4)
    const fill = (x0: number, y0: number, x1: number, y1: number) => {
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) px.set([200, 180, 160, 255], (y * w + x) * 4)
    }
    fill(120, 20, 180, 120) // the person
    fill(10, 10, 16, 16) // a speck
    fill(150, 0, 152, 4) // a speck above the head, apart from it
    px.set([200, 180, 160, 20], (100 * w + 40) * 4) // haze, nearly clear
    const png = await sharp(px, { raw: { width: w, height: h, channels: 4 } }).png().toBuffer()
    const clean = await cleanCutout(png)
    const a = (await sharp(clean).extractChannel(3).raw().toBuffer())
    expect(a[12 * w + 12]).toBe(0)
    expect(a[1 * w + 150]).toBe(0)
    expect(a[60 * w + 150]).toBe(255)
    expect(a[100 * w + 40]).toBe(0)
    // the box is the person's alone
    expect(await personBox(clean)).toMatchObject({ x: 0.6, y: 0.1667, w: 0.3, h: 0.8333 })
    // one part: nothing to change
    px.fill(0)
    fill(120, 20, 180, 120)
    const one = await sharp(px, { raw: { width: w, height: h, channels: 4 } }).png().toBuffer()
    expect(await cleanCutout(one)).toBe(one)
  })
})

describe('the post kit (part 8c)', () => {
  /** Another tool reads the zip back: Python's zipfile checks every file's CRC and lists the names and sizes. */
  function unzip(file: string): Array<{ name: string; size: number }> | null {
    for (const py of ['python3', 'python']) {
      const r = spawnSync(py, ['-c', 'import sys,zipfile,json;z=zipfile.ZipFile(sys.argv[1]);bad=z.testzip();print(json.dumps({"bad":bad,"files":[{"name":i.filename,"size":i.file_size} for i in z.infolist()]}))', file], { encoding: 'utf8' })
      if (r.status === 0 && r.stdout) {
        const out = JSON.parse(r.stdout) as { bad: string | null; files: Array<{ name: string; size: number }> }
        expect(out.bad).toBeNull()
        return out.files
      }
    }
    return null
  }

  it('streams the video, the thumbnails (the chosen one first), the caption file and the words in one zip', async () => {
    fakeAi(['Nobody owns it'])
    setMattingModelForTests(brightIsPerson)
    const id = await addExport({ name: 'Launch: the talk' })
    await make(id)
    expect((await client.json('POST', `/api/exports/${id}/thumbs/choose`, { design: 'headline' })).status).toBe(200)
    const ex = (await ctx().db.select().from(exportsTable).where(eq(exportsTable.id, id)))[0]
    const capKey = `ws/${workspaceId}/assets/${ex.assetId}/captions.srt`
    await ctx().storage.put(capKey, Buffer.from('1\n00:00:00,100 --> 00:00:01,000\nHello there.\n'), { contentType: 'application/x-subrip' })
    const a = (await ctx().db.select().from(assets).where(eq(assets.id, ex.assetId)))[0]
    // and every language's captions (step 11a)
    const esKey = `ws/${workspaceId}/assets/${ex.assetId}/captions.es.srt`
    await ctx().storage.put(esKey, Buffer.from('1\n00:00:00,100 --> 00:00:01,000\nHola.\n'), { contentType: 'application/x-subrip' })
    await ctx().db.update(assets).set({ meta: { ...(a.meta as object), captions: { key: capKey, format: 'srt' }, captionLanguages: [{ language: 'es', key: esKey, format: 'srt' }] } } as never).where(eq(assets.id, ex.assetId))
    const post = checkPostWords([{ start: 0, end: 4, text: 'Forty percent of launches stall.' }], { titles: [{ text: 'Why 40% of launches stall', line: 0 }], description: 'What I learned.', chapters: [], hashtags: ['launch'], captions: { tiktok: 'The stall.', instagram: 'Why.', linkedin: 'What I learned.' } }, 4, 1000)
    await ctx().db.update(exportsTable).set({ post }).where(eq(exportsTable.id, id))

    // a viewer may take it; someone from another space may not
    const r = await viewer.req('GET', `/api/exports/${id}/kit`)
    expect(r.status).toBe(200)
    expect(r.headers.get('content-type')).toBe('application/zip')
    expect(r.headers.get('content-disposition')).toContain('post kit.zip')
    const zip = Buffer.from(await r.arrayBuffer())
    expect(zip.length).toBe(Number(r.headers.get('content-length')))
    const file = path.join(os.tmpdir(), `kit-${id}.zip`)
    fs.writeFileSync(file, zip)
    const files = unzip(file)
    if (files) {
      expect(files.map((f) => f.name)).toEqual(['Launch the talk.mp4', 'thumbnail.jpg', 'thumbnail - You, cut out.jpg', 'thumbnail - Brand.jpg', 'Launch the talk.srt', 'Launch the talk.es.srt', 'words to post.txt'])
      expect(files[0].size).toBe((await ctx().storage.stat(ex.assetId ? `ws/${workspaceId}/assets/${ex.assetId}/source.mp4` : ''))!.size)
      expect(files.reduce((n, f) => n + f.size, 0)).toBeLessThan(zip.length)
    }
    // the chosen design is thumbnail.jpg, byte for byte; the words are the sheet
    const t = (await ctx().db.select().from(exportsTable).where(eq(exportsTable.id, id)))[0].thumbs!
    const headline = await ctx().storage.getStream(thumbKeys(workspaceId, ex.assetId, t.madeAt).design('headline'))
    const chunks: Buffer[] = []
    for await (const c of headline) chunks.push(Buffer.from(c))
    expect(zip.includes(Buffer.concat(chunks))).toBe(true)
    expect(zip.includes(Buffer.from(postSheet(post, 'Launch: the talk')))).toBe(true)
    fs.rmSync(file, { force: true })
    // someone from another space isn't told it exists
    expect((await stranger.req('GET', `/api/exports/${id}/kit`)).status).toBe(404)
  })

  it('without thumbnails made, takes the export’s own picture; without words, leaves them out', async () => {
    const id = await addExport({ name: 'Plain' })
    const ex = (await ctx().db.select().from(exportsTable).where(eq(exportsTable.id, id)))[0]
    const thumbKey = `ws/${workspaceId}/assets/${ex.assetId}/thumb.jpg`
    await ctx().storage.put(thumbKey, await sharp({ create: { width: 64, height: 36, channels: 3, background: '#336699' } }).jpeg().toBuffer(), { contentType: 'image/jpeg' })
    await ctx().db.update(assets).set({ thumbKey } as never).where(eq(assets.id, ex.assetId))
    const r = await client.req('GET', `/api/exports/${id}/kit`)
    expect(r.status).toBe(200)
    const file = path.join(os.tmpdir(), `kit-${id}.zip`)
    fs.writeFileSync(file, Buffer.from(await r.arrayBuffer()))
    const files = unzip(file)
    if (files) expect(files.map((f) => f.name)).toEqual(['Plain.mp4', 'thumbnail.jpg'])
    fs.rmSync(file, { force: true })
    expect((await client.req('GET', `/api/exports/nope/kit`)).status).toBe(404)
  })
})

describe('the JPG', () => {
  it('is the best quality that fits under YouTube’s 2 MB', async () => {
    const { drawThumbnails } = await import('../render/thumbnail')
    const real = THUMBS.paint
    // a picture of noise (as big as a JPG gets), and a plain one
    const noise = await sharp(Buffer.from(Array.from({ length: 1280 * 720 * 3 }, (_, i) => (i * 7919 + ((i * i) % 251)) % 256)), { raw: { width: 1280, height: 720, channels: 3 } }).png().toBuffer()
    const plain = await sharp({ create: { width: 1280, height: 720, channels: 3, background: '#203050' } }).png().toBuffer()
    try {
      for (const full of [noise, plain]) {
        THUMBS.paint = (async (_c: string, _e: unknown, times: number[]) => times.map((_, i) => (i % 4 === 0 ? full : plain))) as typeof THUMBS.paint
        const [d] = await drawThumbnails({ shape: 'landscape', code: { designs: ['brand'], words: 'Nobody owns it', base: '#203050', accent: '#ff5a5f', person: null, name: '' }, images: { frame: plain }, fonts: { headline: 'Inter', body: 'Inter' } })
        expect(d.jpg.length).toBeLessThan(2 * 1024 * 1024)
        const q90 = await sharp(full).jpeg({ quality: 90, mozjpeg: true }).toBuffer()
        if (q90.length < 2 * 1024 * 1024) expect(d.jpg.length).toBe(q90.length)
        else expect(d.jpg.length).toBeGreaterThan((await sharp(full).jpeg({ quality: 60, mozjpeg: true }).toBuffer()).length - 1)
      }
    } finally {
      THUMBS.paint = real
    }
  })
})

describe('choosing one, and who may', () => {
  it('makes the design the export’s thumbnail (the library’s picture and the share poster); lists say which', async () => {
    setMattingModelForTests(brightIsPerson)
    fakeAi(['Nobody owns it'])
    const id = await addExport()
    await make(id)
    expect((await viewer.json('POST', `/api/exports/${id}/thumbs/choose`, { design: 'brand' })).status).toBe(403)
    const r = await client.json<{ thumbs: ExportThumbs }>('POST', `/api/exports/${id}/thumbs/choose`, { design: 'headline' })
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    expect(r.body.thumbs.chosen).toBe('headline')
    const row = (await ctx().db.select().from(exportsTable).where(eq(exportsTable.id, id)))[0]
    const asset = (await ctx().db.select().from(assets).where(eq(assets.id, row.assetId)))[0]
    expect(asset.thumbKey).toBe(`ws/${workspaceId}/assets/${row.assetId}/thumb.jpg`)
    expect((await ctx().storage.stat(asset.thumbKey!))?.size).toBe(r.body.thumbs.designs.find((d) => d.design === 'headline')!.bytes)
    const list = await client.json<ExportRecord[]>('GET', `/api/exports?projectId=${projectId}`)
    expect(list.body.find((e) => e.exportId === id)?.chosenThumb).toBe('headline')
    expect(list.body.find((e) => e.exportId === id)).not.toHaveProperty('thumbs')
    const space = await client.json<{ items: Array<ExportRecord> }>('GET', `/api/workspaces/${workspaceId}/exports`)
    if (space.status === 200) expect(JSON.stringify(space.body)).not.toContain('"frames"')
    expect((await client.json('POST', `/api/exports/${id}/thumbs/choose`, { design: 'nope' })).status).toBe(400)
  })

  it('refuses a sound-only export, keeping a picture there isn’t, an AI picture with no picture key, and a viewer', async () => {
    const mp3 = await addExport({ format: 'mp3' })
    expect((await client.json('POST', `/api/exports/${mp3}/thumbs`, {})).body.error).toContain('only sound')
    const id = await addExport()
    expect((await client.json('POST', `/api/exports/${id}/thumbs`, { background: 'keep' })).status).toBe(409)
    const make = await client.json('POST', `/api/exports/${id}/thumbs`, { background: 'make' })
    expect(make.status).toBe(503)
    expect((await viewer.json('POST', `/api/exports/${id}/thumbs`, {})).status).toBe(403)
    expect((await client.json('GET', `/api/exports/${id}/thumbs`)).body.thumbs).toBeNull()
    expect((await client.req('GET', `/api/exports/${id}/thumbs/design/brand`)).status).toBe(404)
  })
})

afterEach(() => {
  if (chrome) THUMBS.paint = realPaint
})
