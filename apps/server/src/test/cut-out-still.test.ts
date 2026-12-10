// The cut-out on one still (part 6d's preview): one frame cut out by the same model at the same size as the whole clip,
// back in a second or two, so the edge can be judged before minutes of processing.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { ctx } from '../context'
import { assetDoc } from '../dto'
import { inlineContext } from '../jobs/worker'
import { STILL_LONG_SIDE, cutOutStill, setMattingMissingForTests, setMattingModelForTests, stillSize } from '../media/matting'
import { ffmpeg } from '../media/proc'
import { processAsset } from '../media/process'
import { STILL_LIMITS } from '../routes/smart'
import { createAssetFromFile } from '../services/assets'
import { Client, setup, signup } from './helpers'

const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
const SPEAKER = path.join(HERE, 'fixtures', 'speaker.mp4')

let client: Client
let app: Awaited<ReturnType<typeof setup>>['app']
let workspaceId: string
let userId: string
let tmp: string
let moving: string
let sound: string

/** A stand-in model: the bright pixels are the person. */
const brightIsPerson = async (rgb: Uint8Array, w: number, h: number) => {
  const m = new Float32Array(w * h)
  for (let p = 0; p < w * h; p++) m[p] = rgb[p * 3] > 128 ? 1 : 0
  return m
}

async function addClip(file: string, name: string, mime: string, kind: 'video' | 'audio') {
  const created = await createAssetFromFile({ workspaceId, userId, filePath: file, name, mime, kind, origin: 'upload' })
  return assetDoc(await processAsset(created.id, inlineContext({ id: 't', kind: 'asset.process', workspaceId, userId, projectId: null, input: {} })))
}

/** A picture's pixels as RGBA, w x h. */
async function rgbaOf(file: string, w: number, h: number): Promise<(x: number, y: number) => [number, number, number, number]> {
  const raw = path.join(tmp, `p-${Math.random().toString(36).slice(2)}.rgba`)
  await ffmpeg(['-i', file, '-frames:v', '1', '-s', `${w}x${h}`, '-pix_fmt', 'rgba', '-f', 'rawvideo', raw])
  const px = fs.readFileSync(raw)
  expect(px.length).toBe(w * h * 4)
  return (x, y) => {
    const i = (y * w + x) * 4
    return [px[i], px[i + 1], px[i + 2], px[i + 3]]
  }
}

/** A data: URL's bytes in a file. */
function saveDataUrl(url: string, name: string, mime: string): string {
  expect(url.startsWith(`data:${mime};base64,`)).toBe(true)
  const f = path.join(tmp, name)
  fs.writeFileSync(f, Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'))
  return f
}

beforeAll(async () => {
  const t = await setup()
  app = t.app
  const u = await signup(t.app)
  client = u.client
  workspaceId = u.workspaceId
  userId = (await client.json('GET', '/api/auth/me')).body.user.id
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-still-'))
  // black, with a white box on the left for the first second and on the right after it
  moving = path.join(tmp, 'moving.mp4')
  await ffmpeg([
    '-f', 'lavfi', '-i', 'color=c=black:s=320x180:r=10:d=2',
    '-vf', 'drawbox=x=0:y=0:w=160:h=180:color=white:t=fill:enable=lt(t\\,1),drawbox=x=160:y=0:w=160:h=180:color=white:t=fill:enable=gte(t\\,1)',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', moving,
  ])
  sound = path.join(tmp, 'tone.wav')
  await ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', sound])
}, 120_000)

afterEach(() => {
  setMattingModelForTests(null)
  setMattingMissingForTests(null)
  ctx().config.bgRemovalCmd = undefined
  Object.assign(STILL_LIMITS, { running: 1, waiting: 4, seconds: 60 })
})

describe('the still’s size', () => {
  it('is at most STILL_LONG_SIDE on its long side, in proportion, both even, and never bigger than the clip', () => {
    expect(STILL_LONG_SIDE).toBe(960)
    expect(stillSize(1920, 1080)).toEqual({ w: 960, h: 540 })
    expect(stillSize(1080, 1920)).toEqual({ w: 540, h: 960 })
    expect(stillSize(3840, 2160)).toEqual({ w: 960, h: 540 })
    expect(stillSize(640, 360)).toEqual({ w: 640, h: 360 })
    expect(stillSize(961, 541)).toEqual({ w: 960, h: 540 })
    expect(stillSize(1001, 333)).toEqual({ w: 960, h: 320 })
  })
})

describe('one frame, with a stand-in model', () => {
  it('cuts out the frame at the time asked for, the person kept and the rest clear, with the frame beside it', async () => {
    setMattingModelForTests(brightIsPerson)
    for (const [at, kept, gone] of [
      [0.5, 60, 260],
      [1.5, 260, 60],
    ] as const) {
      const work = fs.mkdtempSync(path.join(tmp, 'w-'))
      const s = await cutOutStill({ input: moving, at, width: 320, height: 180, work })
      expect([s.width, s.height]).toEqual([320, 180])
      expect(s.secondsPerMask).toBeGreaterThanOrEqual(0)
      const cut = path.join(work, 'check.png')
      fs.writeFileSync(cut, s.cutout)
      const px = await rgbaOf(cut, 320, 180)
      expect(px(kept, 90)[3], `at ${at}: kept`).toBeGreaterThan(240)
      expect(px(kept, 90)[0], `at ${at}: the person’s own colour`).toBeGreaterThan(200)
      expect(px(gone, 90)[3], `at ${at}: gone`).toBeLessThan(15)
      // the frame is the picture as it is: white where the person is, black elsewhere, no transparency
      const frame = path.join(work, 'check.jpg')
      fs.writeFileSync(frame, s.frame)
      const f = await rgbaOf(frame, 320, 180)
      expect(f(kept, 90)[0]).toBeGreaterThan(200)
      expect(f(gone, 90)[0]).toBeLessThan(40)
      expect(f(gone, 90)[3]).toBe(255)
    }
  })

  it('works the mask out at the size the whole clip’s cut-out uses, and shows the still at the preview size', async () => {
    const sizes: string[] = []
    setMattingModelForTests(async (rgb, w, h) => {
      sizes.push(`${w}x${h}`)
      return brightIsPerson(rgb, w, h)
    })
    const big = path.join(tmp, 'big.mp4')
    await ffmpeg(['-f', 'lavfi', '-i', 'color=c=white:s=1920x1080:r=5:d=1', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', big])
    const s = await cutOutStill({ input: big, at: 0.2, width: 1920, height: 1080, work: fs.mkdtempSync(path.join(tmp, 'w-')) })
    expect(sizes).toEqual(['672x384'])
    expect([s.width, s.height]).toEqual([960, 540])
  })

  it('says so when there is no picture at that time', async () => {
    setMattingModelForTests(brightIsPerson)
    await expect(cutOutStill({ input: moving, at: 30, width: 320, height: 180, work: fs.mkdtempSync(path.join(tmp, 'w-')) })).rejects.toThrow(/no picture at that moment/)
  })
})

describe('the route', () => {
  it('gives the cut-out and the frame for a time in the clip, kept inside the clip', async () => {
    setMattingModelForTests(brightIsPerson)
    const clip = await addClip(moving, 'moving.mp4', 'video/mp4', 'video')
    const r = await client.json('POST', `/api/assets/${clip.id}/cut-out-still`, { at: 1.5 })
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    expect(r.body).toMatchObject({ at: 1.5, width: 320, height: 180 })
    expect(r.body.ms).toBeGreaterThanOrEqual(0)
    expect(r.body.note).toBeUndefined()
    const px = await rgbaOf(saveDataUrl(r.body.cutout, 'route.png', 'image/png'), 320, 180)
    expect(px(260, 90)[3]).toBeGreaterThan(240)
    expect(px(60, 90)[3]).toBeLessThan(15)
    saveDataUrl(r.body.frame, 'route.jpg', 'image/jpeg')
    // past the end: the last frame
    const end = await client.json('POST', `/api/assets/${clip.id}/cut-out-still`, { at: 99 })
    expect(end.status).toBe(200)
    expect(end.body.at).toBeCloseTo(1.9, 1)
  })

  it('says the preview is the built-in model’s when the owner has a removal tool of their own', async () => {
    setMattingModelForTests(brightIsPerson)
    ctx().config.bgRemovalCmd = 'node tool.mjs {in} {out}'
    const clip = await addClip(moving, 'moving2.mp4', 'video/mp4', 'video')
    const r = await client.json('POST', `/api/assets/${clip.id}/cut-out-still`, { at: 0.5 })
    expect(r.status).toBe(200)
    expect(r.body.note).toMatch(/built-in model; your server’s own removal tool/)
  })

  it('refuses a clip with no picture, a missing model, a bad time, a busy server and anyone who can’t edit', async () => {
    setMattingModelForTests(brightIsPerson)
    const tone = await addClip(sound, 'tone.wav', 'audio/wav', 'audio')
    const r1 = await client.json('POST', `/api/assets/${tone.id}/cut-out-still`, { at: 0 })
    expect(r1.status).toBe(400)
    expect(r1.body.error).toMatch(/video clips/)
    const clip = await addClip(moving, 'moving3.mp4', 'video/mp4', 'video')
    expect((await client.json('POST', `/api/assets/${clip.id}/cut-out-still`, { at: -1 })).status).toBe(400)
    expect((await client.json('POST', `/api/assets/${clip.id}/cut-out-still`, {})).status).toBe(400)
    setMattingMissingForTests('The cut-out model isn’t on this server.')
    const r2 = await client.json('POST', `/api/assets/${clip.id}/cut-out-still`, { at: 0 })
    expect(r2.status).toBe(501)
    expect(r2.body.error).toMatch(/built-in cut-out model: The cut-out model isn’t on this server/)
    setMattingMissingForTests(null)
    Object.assign(STILL_LIMITS, { running: 0, waiting: 0 })
    const r3 = await client.json('POST', `/api/assets/${clip.id}/cut-out-still`, { at: 0 })
    expect(r3.status).toBe(429)
    expect(r3.body.error).toMatch(/busy with other previews/)
    Object.assign(STILL_LIMITS, { running: 1, waiting: 4 })
    // someone from another space isn't told the clip exists
    const other = await signup(app)
    expect((await other.client.json('POST', `/api/assets/${clip.id}/cut-out-still`, { at: 0 })).status).toBe(404)
  })

  it('works out one still at a time and lets the next one in after it', async () => {
    let inside = 0
    let most = 0
    setMattingModelForTests(async (rgb, w, h) => {
      most = Math.max(most, ++inside)
      await new Promise((r) => setTimeout(r, 150))
      inside--
      return brightIsPerson(rgb, w, h)
    })
    const clip = await addClip(moving, 'moving4.mp4', 'video/mp4', 'video')
    const rs = await Promise.all([0.2, 0.6, 1.2].map((at) => client.json('POST', `/api/assets/${clip.id}/cut-out-still`, { at })))
    expect(rs.map((r) => r.status)).toEqual([200, 200, 200])
    expect(most).toBe(1)
  })

  it('stops a still that takes too long', async () => {
    STILL_LIMITS.seconds = 0.3
    setMattingModelForTests(async (rgb, w, h) => {
      await new Promise((r) => setTimeout(r, 600))
      return brightIsPerson(rgb, w, h)
    })
    const clip = await addClip(moving, 'moving5.mp4', 'video/mp4', 'video')
    const r = await client.json('POST', `/api/assets/${clip.id}/cut-out-still`, { at: 0.5 })
    expect(r.status).toBe(504)
    expect(r.body.error).toMatch(/took too long/)
  })
})

describe('the real model on a real person', () => {
  it('cuts the speaker out of one frame: face and shirt kept, the wall and the sign gone', async () => {
    const clip = await addClip(SPEAKER, 'speaker.mp4', 'video/mp4', 'video')
    const r = await client.json('POST', `/api/assets/${clip.id}/cut-out-still`, { at: 1 })
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    expect([r.body.width, r.body.height]).toEqual([640, 360])
    const a = await rgbaOf(saveDataUrl(r.body.cutout, 'speaker.png', 'image/png'), 640, 360)
    expect(a(290, 180)[3]).toBeGreaterThan(200) // face
    expect(a(250, 260)[3]).toBeGreaterThan(200) // shirt
    expect(a(390, 50)[3]).toBeLessThan(40) // purple wall
    expect(a(40, 60)[3]).toBeLessThan(40) // the sign
    if (process.env.PS_KEEP_STILL) fs.copyFileSync(path.join(tmp, 'speaker.png'), process.env.PS_KEEP_STILL)
  }, 120_000)
})
