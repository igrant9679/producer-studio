// The built-in speaker cut-out (part 6d): the vendored model, the pacing and smoothing sums, and the real model run on
// two seconds of a real person (public-domain NASA footage, fixtures/speaker.mp4) through the Remove background job.
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { SmartJobResult } from '@producer/core'
import { ctx } from '../context'
import { assetDoc } from '../dto'
import { inlineContext } from '../jobs/worker'
import { cutOutNote, removeBackground } from '../media/bgremove'
import {
  MAX_STRIDE,
  MODNET_PATH,
  MODNET_SHA256,
  blendMasks,
  builtinMatting,
  chooseStride,
  maskBytes,
  maskSize,
  matteVideo,
  setMattingModelForTests,
} from '../media/matting'
import { ffmpeg } from '../media/proc'
import { probe, processAsset } from '../media/process'
import { createAssetFromFile, loadAsset } from '../services/assets'
import { Client, claimJob, setup, signup } from './helpers'

const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
const SPEAKER = path.join(HERE, 'fixtures', 'speaker.mp4')

let client: Client
let workspaceId: string
let userId: string
let tmp: string

beforeAll(async () => {
  const t = await setup()
  const u = await signup(t.app)
  client = u.client
  workspaceId = u.workspaceId
  userId = (await client.json('GET', '/api/auth/me')).body.user.id
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-matting-'))
}, 120_000)

afterEach(() => {
  setMattingModelForTests(null)
  ctx().config.bgRemovalCmd = undefined
})

describe('the vendored model', () => {
  it('is the published file, byte for byte, with its licence and provenance', () => {
    const file = MODNET_PATH()
    expect(crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')).toBe(MODNET_SHA256)
    const dir = path.dirname(file)
    expect(fs.readFileSync(path.join(dir, 'LICENSE'), 'utf8')).toMatch(/Apache License\s+Version 2\.0/)
    expect(fs.readFileSync(path.join(dir, 'PROVENANCE.md'), 'utf8')).toContain(MODNET_SHA256)
    expect(builtinMatting()).toEqual({ available: true })
    expect(builtinMatting(path.join(dir, 'gone.onnx'))).toEqual({ available: false, why: 'The cut-out model isn’t on this server.' })
  })
})

describe('the sums', () => {
  it('works the mask out at a small size in proportion, in multiples of 32', () => {
    expect(maskSize(1920, 1080)).toEqual({ w: 672, h: 384 })
    expect(maskSize(1920, 1080, 256)).toEqual({ w: 448, h: 256 })
    expect(maskSize(1080, 1920)).toEqual({ w: 384, h: 672 })
    expect(maskSize(640, 360)).toEqual({ w: 672, h: 384 })
    expect(maskSize(1000, 1000)).toEqual({ w: 384, h: 384 })
  })

  it('spaces the masks out to keep the model within its time, never more than MAX_STRIDE apart', () => {
    // 0.1 s a mask at 30 fps is 3 s a second of video: every frame fits the budget of 3
    expect(chooseStride(0.1, 30)).toBe(1)
    expect(chooseStride(0.11, 30)).toBe(2)
    expect(chooseStride(0.3, 30)).toBe(3)
    expect(chooseStride(0.6, 30)).toBe(6)
    expect(chooseStride(5, 30)).toBe(MAX_STRIDE)
    expect(chooseStride(0.6, 30, 6)).toBe(3)
    expect(chooseStride(0, 30)).toBe(1)
    expect(chooseStride(0.5, 0)).toBe(1)
  })

  it('turns the model’s answer into bytes, keeping a quarter of the mask before', () => {
    const m = new Float32Array([0, 0.5, 1, -0.2, 1.4])
    expect([...maskBytes(m, null)]).toEqual([0, 128, 255, 0, 255])
    const prev = new Uint8Array([255, 255, 0, 100, 0])
    // 0.75 of the new and 0.25 of the old
    expect([...maskBytes(m, prev)]).toEqual([64, 159, 191, 25, 191])
    expect([...maskBytes(m, prev, 0)]).toEqual([0, 128, 255, 0, 255])
  })

  it('blends the masks between two worked out', () => {
    const a = new Uint8Array([0, 100, 255])
    const b = new Uint8Array([200, 100, 55])
    expect([...blendMasks(a, b, 0.25)]).toEqual([50, 100, 205])
    expect([...blendMasks(a, b, 0.5)]).toEqual([100, 100, 155])
    expect(blendMasks(a, b, 0)).toBe(a)
    expect(blendMasks(a, b, 1)).toBe(b)
  })

  it('says how often the edge was worked out, and the weak spots', () => {
    expect(cutOutNote(1, 30)).toBe('The edge was worked out every frame. It works best with one person filling a good part of the picture; hair and fast hands can come out soft.')
    expect(cutOutNote(4, 30)).toMatch(/^The edge was worked out 7\.5 times a second\. .*hair and fast hands/)
  })
})

/** A clip of `w` x `h` at `fps` for `secs`: left half black, right half white. */
async function halves(file: string, w: number, h: number, fps: number, secs: number) {
  await ffmpeg(['-f', 'lavfi', '-i', `color=c=black:s=${w}x${h}:r=${fps}:d=${secs}`, '-vf', `drawbox=x=${w / 2}:y=0:w=${w / 2}:h=${h}:color=white:t=fill`, '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', file])
}

/** The alpha of one frame of a VP9 alpha WebM, w x h. */
async function alphaAt(file: string, t: number, w: number, h: number): Promise<(x: number, y: number) => number> {
  const raw = path.join(tmp, `a-${Math.random().toString(36).slice(2)}.rgba`)
  await ffmpeg(['-c:v', 'libvpx-vp9', '-ss', String(t), '-i', file, '-frames:v', '1', '-pix_fmt', 'rgba', '-f', 'rawvideo', raw])
  const px = fs.readFileSync(raw)
  return (x, y) => px[(y * w + x) * 4 + 3]
}

describe('cutting out, with a stand-in model', () => {
  it('works out a mask every few frames, blends the ones between, and keeps the clip’s size and length', async () => {
    const input = path.join(tmp, 'halves.mp4')
    await halves(input, 320, 180, 10, 2)
    // the stand-in: the bright pixels are the person
    const seen: number[] = []
    setMattingModelForTests(async (rgb, w, h) => {
      seen.push(w * 1000 + h)
      const out = new Float32Array(w * h)
      for (let p = 0; p < w * h; p++) out[p] = rgb[p * 3] > 128 ? 1 : 0
      return out
    })
    const out = path.join(tmp, 'halves.webm')
    const said: string[] = []
    // a mask every 4 frames (the pacing is timed in the next test)
    const r = await matteVideo({ input, out, width: 320, height: 180, fps: 10, length: 2, hasAudio: false, stride: 4, progress: (_f, m) => said.push(m) })
    expect(r.frames).toBe(20)
    expect(r.stride).toBe(4)
    expect(r.size).toBe(384)
    // frames 0, 4, 8, 12, 16 and the last
    expect(r.masks).toBe(6)
    expect(seen.every((s) => s === 672 * 1000 + 384)).toBe(true)
    expect(said).toContain('Loading the cut-out model')
    const info = await probe(out)
    expect(info.alpha).toBe(true)
    expect(info.width).toBe(320)
    expect(info.height).toBe(180)
    expect(info.duration).toBeCloseTo(2, 1)
    const a = await alphaAt(out, 1, 320, 180)
    expect(a(40, 90)).toBeLessThan(20)
    expect(a(280, 90)).toBeGreaterThan(235)
  }, 120_000)

  it('keeps each mask with its own frame when the person moves, between masks and after the last', async () => {
    // the bright half is on the left for frames 0-9, the right for 10-16, the left again for 17-19
    const input = path.join(tmp, 'moving.mp4')
    await ffmpeg(['-f', 'lavfi', '-i', 'color=c=black:s=320x180:r=10:d=2', '-vf', "drawbox=x=0:y=0:w=160:h=180:color=white:t=fill:enable='lt(n,10)+gte(n,17)',drawbox=x=160:y=0:w=160:h=180:color=white:t=fill:enable='between(n,10,16)'", '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', input])
    setMattingModelForTests(async (rgb, w, h) => {
      const out = new Float32Array(w * h)
      for (let p = 0; p < w * h; p++) out[p] = rgb[p * 3] > 128 ? 1 : 0
      return out
    })
    const out = path.join(tmp, 'moving.webm')
    // masks at frames 0, 4, 8, 12, 16 and 19
    const r = await matteVideo({ input, out, width: 320, height: 180, fps: 10, length: 2, hasAudio: false, stride: 4 })
    expect(r.masks).toBe(6)
    // frame 3, between the masks of 0 and 4: the left
    const early = await alphaAt(out, 0.25, 320, 180)
    expect(early(60, 90)).toBeGreaterThan(200)
    expect(early(260, 90)).toBeLessThan(60)
    // frame 17, between the masks of 16 (right) and 19 (left again): still mostly the right, a third of the way over
    const late = await alphaAt(out, 1.65, 320, 180)
    expect(late(60, 90)).toBeLessThan(140)
    expect(late(260, 90)).toBeGreaterThan(110)
  }, 120_000)

  it('stops working out masks once the encoder has failed', async () => {
    const input = path.join(tmp, 'halves-fail.mp4')
    await halves(input, 320, 180, 30, 4)
    let calls = 0
    setMattingModelForTests(async (_rgb, w, h) => {
      calls++
      await new Promise((r) => setTimeout(r, 5))
      return new Float32Array(w * h)
    })
    // a folder that doesn't exist: the encoder gives up at once
    const out = path.join(tmp, 'no-such-folder', 'x.webm')
    await expect(matteVideo({ input, out, width: 320, height: 180, fps: 30, length: 4, hasAudio: false, stride: 1 })).rejects.toThrow(/couldn’t be encoded/)
    expect(calls).toBeLessThan(60)
  }, 120_000)

  it('keeps the sound', async () => {
    const input = path.join(tmp, 'halves-sound.mp4')
    await ffmpeg(['-f', 'lavfi', '-i', 'color=c=black:s=320x180:r=10:d=1', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:d=1', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', input])
    setMattingModelForTests(async (_rgb, w, h) => new Float32Array(w * h).fill(1))
    const out = path.join(tmp, 'sound.webm')
    await matteVideo({ input, out, width: 320, height: 180, fps: 10, length: 1, hasAudio: true, stride: 2 })
    expect((await probe(out)).hasAudio).toBe(true)
    const silent = path.join(tmp, 'silent.webm')
    await matteVideo({ input, out: silent, width: 320, height: 180, fps: 10, length: 1, hasAudio: false, stride: 2 })
    expect((await probe(silent)).hasAudio).toBe(false)
  }, 120_000)

  it('drops to the smaller size on a slow machine', async () => {
    const input = path.join(tmp, 'halves-slow.mp4')
    await halves(input, 320, 180, 30, 1)
    const sizes = new Set<string>()
    setMattingModelForTests(async (rgb, w, h) => {
      sizes.add(`${w}x${h}`)
      // slow at the bigger size (1 s a mask at 30 fps is 10 s a second of video), quick at the smaller
      await new Promise((r) => setTimeout(r, w > 500 ? 1000 : 2))
      return new Float32Array(w * h).fill(1)
    })
    const r = await matteVideo({ input, out: path.join(tmp, 'slow.webm'), width: 320, height: 180, fps: 30, length: 1, hasAudio: false })
    expect(r.size).toBe(256)
    expect(sizes).toEqual(new Set(['672x384', '448x256']))
    expect(r.stride).toBe(1)
  }, 120_000)

  it('stops when cancelled and lets go of the file', async () => {
    const input = path.join(tmp, 'halves-cancel.mp4')
    await halves(input, 320, 180, 30, 4)
    const ac = new AbortController()
    let n = 0
    setMattingModelForTests(async (_rgb, w, h) => {
      if (++n === 6) ac.abort()
      return new Float32Array(w * h)
    })
    const out = path.join(tmp, 'cancel.webm')
    await expect(matteVideo({ input, out, width: 320, height: 180, fps: 30, length: 4, hasAudio: false, signal: ac.signal })).rejects.toThrow(/cancel/i)
    // Windows can't delete a file ffmpeg still holds
    if (fs.existsSync(out)) fs.rmSync(out)
    expect(fs.existsSync(out)).toBe(false)
  }, 120_000)
})

describe('the real model on a real person', () => {
  it('cuts the speaker out of the clip through Remove background, with no command set', async () => {
    expect(ctx().config.bgRemovalCmd).toBeUndefined()
    const created = await createAssetFromFile({ workspaceId, userId, filePath: SPEAKER, name: 'speaker.mp4', mime: 'video/mp4', kind: 'video', origin: 'upload' })
    const clip = assetDoc(await processAsset(created.id, inlineContext({ id: 't', kind: 'asset.process', workspaceId, userId, projectId: null, input: {} })))
    const r = await client.json('POST', `/api/assets/${clip.id}/remove-background`, { from: 0.5, to: 1.5 })
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    const res: SmartJobResult = await removeBackground(inlineContext(await claimJob(r.body.id)))
    expect(res).toMatchObject({ tool: 'removeBackground', offset: 0.5 })
    expect(res.note).toMatch(/hair and fast hands/)
    const row = await loadAsset(res.asset.asset.id)
    expect(row.mime).toBe('video/webm')
    expect(row.meta.alpha).toBe(true)
    const file = ctx().storage.localPath!(row.sourceKey)
    const info = await probe(file)
    expect(info.alpha).toBe(true)
    expect([info.width, info.height]).toEqual([640, 360])
    expect(info.duration).toBeCloseTo(1, 1)
    // the man's face and shirt stay, the purple wall behind him and the dark sign to the left go
    const a = await alphaAt(file, 0.5, 640, 360)
    expect(a(290, 180)).toBeGreaterThan(200) // face
    expect(a(250, 260)).toBeGreaterThan(200) // shirt
    expect(a(390, 50)).toBeLessThan(40) // purple wall
    expect(a(40, 60)).toBeLessThan(40) // the sign
    if (process.env.PS_KEEP_MATTE) fs.copyFileSync(file, process.env.PS_KEEP_MATTE)
  }, 300_000)
})
