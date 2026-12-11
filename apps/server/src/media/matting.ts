// The speaker cut out ("Cut-outs, websites, physics and maths", part 6d): background removal that works with nothing
// installed. MODNet (vendor/modnet, Apache-2.0) runs on the server's processor through onnxruntime-node and says, for
// each pixel, how much of it is the person. media.bgremove uses it when the owner hasn't set BG_REMOVAL_CMD.
//
// One pass, nothing written per frame: ffmpeg decodes the clip at the model's small size, the model works out the mask,
// and a second ffmpeg scales each mask up to the clip's size, merges it in as the alpha channel and encodes VP9 with
// alpha. The model is the slow part (about 0.3-0.6 s a mask on a 4-core processor), so the job times its first masks
// and then works one out every few frames, blending the masks between, so a minute of video takes about five minutes
// whatever the machine: the edge then moves a few times a second rather than every frame. Each new mask is also blended
// a little with the one before, so the edge doesn't shimmer.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { SERVER_ROOT } from '../config'
import { ctx } from '../context'
import { HttpError } from '../http'
import { CancelledError } from '../jobs/worker'
import { log } from '../log'
import { ffmpeg } from './proc'

export const MODNET_PATH = () => path.join(SERVER_ROOT, 'vendor', 'modnet', 'modnet.onnx')
export const MODNET_SHA256 = '07c308cf0fc7e6e8b2065a12ed7fc07e1de8febb7dc7839d7b7f15dd66584df9'

/** The model's short side: 384 (as tested), or 256 on a slow machine. */
export const MASK_SHORT_SIDES = [384, 256] as const
/** Seconds of model time allowed per second of video (the encode takes about 1.5 more; the target is 5). */
export const MODEL_BUDGET = 3
/** At most this many frames between masks (at 30 fps, 4 masks a second). */
export const MAX_STRIDE = 8
/** How much of the mask before is kept in a new one (the edge doesn't shimmer). */
export const SMOOTHING = 0.25

/** VP9 with alpha, fast: the good-quality preset took 10 times the clip's length on its own. */
export const FAST_ALPHA_VIDEO = ['-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-b:v', '0', '-crf', '26', '-deadline', 'realtime', '-cpu-used', '8', '-row-mt', '1', '-auto-alt-ref', '0']

/** Works out one mask: RGB bytes at w x h in, 0..1 per pixel out. */
export type MaskModel = (rgb: Uint8Array, w: number, h: number) => Promise<Float32Array>

let testModel: MaskModel | null = null
/** Tests: a stand-in for the model (null: the real one). */
export function setMattingModelForTests(m: MaskModel | null) {
  testModel = m
}
let testMissing: string | null = null
/** Tests: act as if the model weren't on this server, for this reason (null: look). */
export function setMattingMissingForTests(why: string | null) {
  testMissing = why
}

const req = createRequire(import.meta.url)

/** Whether the built-in cut-out can run here: the model file and the runtime are both present. */
export function builtinMatting(file = MODNET_PATH()): { available: boolean; why?: string } {
  if (testMissing) return { available: false, why: testMissing }
  if (testModel) return { available: true }
  if (!fs.existsSync(file)) return { available: false, why: 'The cut-out model isn’t on this server.' }
  try {
    req.resolve('onnxruntime-node')
  } catch {
    return { available: false, why: 'The cut-out model’s runtime (onnxruntime-node) isn’t installed on this server.' }
  }
  return { available: true }
}

type Ort = typeof import('onnxruntime-node')
let session: Promise<{ ort: Ort; s: import('onnxruntime-node').InferenceSession }> | undefined

/** The real model, loaded once and kept. */
function modnet(): MaskModel {
  session ??= (async () => {
    const ort = req('onnxruntime-node') as Ort
    const s = await ort.InferenceSession.create(MODNET_PATH(), { executionProviders: ['cpu'], graphOptimizationLevel: 'all' })
    return { ort, s }
  })().catch((err) => {
    session = undefined
    throw err
  })
  return async (rgb, w, h) => {
    const { ort, s } = await session!
    const n = w * h
    const input = new Float32Array(3 * n)
    for (let p = 0; p < n; p++) {
      input[p] = rgb[p * 3] / 127.5 - 1
      input[n + p] = rgb[p * 3 + 1] / 127.5 - 1
      input[2 * n + p] = rgb[p * 3 + 2] / 127.5 - 1
    }
    const out = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, h, w]) })
    return out[s.outputNames[0]].data as Float32Array
  }
}

/** The model to use: the real one, or the tests' stand-in. */
export function maskModel(): MaskModel {
  return testModel ?? modnet()
}

/** The size the model works at: the short side `short`, the long one in proportion, both multiples of 32. */
export function maskSize(width: number, height: number, short: number = MASK_SHORT_SIDES[0]): { w: number; h: number } {
  const r32 = (x: number) => Math.max(32, Math.round(x / 32) * 32)
  return width >= height ? { w: r32((width / height) * short), h: r32(short) } : { w: r32(short), h: r32((height / width) * short) }
}

/** Frames between masks so the model's time stays within the budget: 1 (every frame) up to MAX_STRIDE. */
export function chooseStride(secondsPerMask: number, fps: number, budget = MODEL_BUDGET): number {
  if (!(secondsPerMask > 0) || !(fps > 0)) return 1
  return Math.max(1, Math.min(MAX_STRIDE, Math.ceil((secondsPerMask * fps) / budget)))
}

/** The model's 0..1 answer as bytes, a little of the mask before kept (prev null: none). */
export function maskBytes(m: Float32Array, prev: Uint8Array | null, keep = SMOOTHING): Uint8Array {
  const out = new Uint8Array(m.length)
  for (let i = 0; i < m.length; i++) {
    const v = Math.max(0, Math.min(1, m[i])) * 255
    out[i] = Math.round(prev ? v * (1 - keep) + prev[i] * keep : v)
  }
  return out
}

/** The mask a fraction `t` of the way from `a` to `b`. */
export function blendMasks(a: Uint8Array, b: Uint8Array, t: number): Uint8Array {
  if (t <= 0) return a
  if (t >= 1) return b
  const out = new Uint8Array(a.length)
  for (let i = 0; i < a.length; i++) out[i] = Math.round(a[i] + (b[i] - a[i]) * t)
  return out
}

export interface MatteOptions {
  /** The part of the clip, a plain video file. */
  input: string
  /** The cut-out: WebM, VP9 with alpha. */
  out: string
  width: number
  height: number
  fps: number
  /** Seconds (for progress). */
  length: number
  hasAudio: boolean
  signal?: AbortSignal
  progress?: (f: number, message: string) => void
  /** Seconds of model time per second of video (MODEL_BUDGET). */
  budget?: number
  /** Tests: frames between masks, instead of timing the model. */
  stride?: number
}

export interface MatteResult {
  frames: number
  masks: number
  stride: number
  /** The model's short side. */
  size: number
  secondsPerMask: number
}

/**
 * Cut the person out of `input` into `out` (VP9 with alpha, the part's sound kept). Throws CancelledError when the
 * signal aborts; the output is then incomplete and the caller drops the work folder.
 */
export async function matteVideo(o: MatteOptions): Promise<MatteResult> {
  const model = testModel ?? modnet()
  const ff = ctx().config.ffmpegPath
  const total = Math.max(1, Math.round(o.length * o.fps))
  const say = (f: number, m: string) => o.progress?.(Math.max(0, Math.min(1, f)), m)

  // the first few masks at the bigger size tell how fast this machine is; a slow one drops to the smaller size
  let size: number = MASK_SHORT_SIDES[0]
  let { w, h } = maskSize(o.width, o.height, size)

  const decode = (mw: number, mh: number) =>
    spawn(ff, ['-hide_banner', '-nostdin', '-v', 'error', '-i', o.input, '-map', '0:v:0', '-vf', `scale=${mw}:${mh}:flags=area`, '-r', String(o.fps), '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], { stdio: ['ignore', 'pipe', 'pipe'] })

  // measure on the first frame (twice: the first run also loads the model)
  say(0, 'Loading the cut-out model')
  const first = await firstFrame(decode(w, h), w * h * 3, o.signal)
  await model(first, w, h)
  const t0 = performance.now()
  await model(first, w, h)
  let secondsPerMask = (performance.now() - t0) / 1000
  const budget = o.budget ?? MODEL_BUDGET
  let stride = o.stride ?? chooseStride(secondsPerMask, o.fps, budget)
  if (!o.stride && stride > MAX_STRIDE / 2 && size !== MASK_SHORT_SIDES[1]) {
    size = MASK_SHORT_SIDES[1]
    ;({ w, h } = maskSize(o.width, o.height, size))
    const small = await firstFrame(decode(w, h), w * h * 3, o.signal)
    const t1 = performance.now()
    await model(small, w, h)
    secondsPerMask = (performance.now() - t1) / 1000
    stride = chooseStride(secondsPerMask, o.fps, budget)
  }
  log.info('cut-out: pacing', { size, w, h, secondsPerMask: Math.round(secondsPerMask * 1000) / 1000, stride, fps: o.fps })
  const perSecond = Math.round((o.fps / stride) * 10) / 10

  const dec = decode(w, h)
  const enc = spawn(
    ff,
    [
      '-hide_banner', '-nostdin', '-v', 'error', '-y',
      '-i', o.input,
      '-f', 'rawvideo', '-pix_fmt', 'gray', '-s', `${w}x${h}`, '-framerate', String(o.fps), '-i', '-',
      '-filter_complex', `[1:v]scale=${o.width}:${o.height}:flags=bicubic,format=gray[m];[0:v]fps=${o.fps},format=yuv420p[v];[v][m]alphamerge,format=yuva420p[out]`,
      '-map', '[out]', ...(o.hasAudio ? ['-map', '0:a:0?', '-c:a', 'libopus', '-b:a', '160k'] : ['-an']),
      ...FAST_ALPHA_VIDEO, '-shortest', o.out,
    ],
    { stdio: ['pipe', 'ignore', 'pipe'] },
  )
  let encErr = ''
  enc.stderr.on('data', (d: Buffer) => (encErr = (encErr + d.toString()).slice(-2000)))
  enc.stdin.on('error', () => undefined)
  let encClosed = false
  const encDone = new Promise<number>((res) =>
    enc.on('close', (c) => {
      encClosed = true
      res(c ?? 1)
    }),
  )
  const kill = () => {
    dec.kill('SIGKILL')
    enc.kill('SIGKILL')
  }

  // a mask to the encoder; if the encoder has gone (killed when cancelled, or failed), waiting for it to drain would
  // wait for ever, so stop there
  const write = async (m: Uint8Array) => {
    if (encClosed) throw o.signal?.aborted ? new CancelledError() : new Error(`The cut-out couldn’t be encoded: ${encErr.trim().slice(-400)}`)
    if (!enc.stdin.write(m)) await Promise.race([new Promise((r) => enc.stdin.once('drain', r)), encDone])
  }
  const frameBytes = w * h * 3
  let frames = 0
  let masks = 0
  // the last mask worked out and its frame; frames since then wait for the next mask to blend towards
  let last: { i: number; m: Uint8Array } | null = null
  let waiting = 0
  let pendingRgb: Uint8Array | null = null
  try {
    for await (const frame of rawFrames(dec.stdout, frameBytes)) {
      if (o.signal?.aborted) throw new CancelledError()
      const i = frames++
      if (last && i - last.i < stride) {
        waiting++
        pendingRgb = frame
        continue
      }
      const m = maskBytes(await model(frame, w, h), last?.m ?? null)
      masks++
      if (last) for (let k = 1; k <= waiting; k++) await write(blendMasks(last.m, m, k / (i - last.i)))
      await write(m)
      last = { i, m }
      waiting = 0
      pendingRgb = null
      if (masks % 4 === 0) say(i / total, `Cutting out the speaker (the edge ${perSecond} times a second)`)
    }
    // the frames after the last mask: one more mask at the very end, blended towards
    if (last && waiting && pendingRgb) {
      const m = maskBytes(await model(pendingRgb, w, h), last.m)
      masks++
      for (let k = 1; k < waiting; k++) await write(blendMasks(last.m, m, k / waiting))
      await write(m)
    }
    if (o.signal?.aborted) throw new CancelledError()
    if (!frames) throw new Error('The clip gave no frames to cut out')
    say(0.97, 'Saving the cut-out')
    enc.stdin.end()
    const code = await encDone
    if (o.signal?.aborted) throw new CancelledError()
    if (code !== 0) throw new Error(`The cut-out couldn’t be encoded: ${encErr.trim().split(/\r?\n/).slice(-3).join(' | ').slice(-400)}`)
    return { frames, masks, stride, size, secondsPerMask }
  } catch (err) {
    kill()
    // wait for ffmpeg to let go of the file (Windows can't delete an open file)
    await Promise.race([encDone, new Promise((r) => setTimeout(r, 5_000))])
    throw err
  }
}

/** The still preview's long side in pixels (never more than the clip's own). */
export const STILL_LONG_SIDE = 960

/** The still preview's size: the long side STILL_LONG_SIDE (or the clip's, if smaller), both even. */
export function stillSize(width: number, height: number, long = STILL_LONG_SIDE): { w: number; h: number } {
  const k = Math.min(1, long / Math.max(width, height, 1))
  const even = (x: number) => Math.max(2, Math.round((x * k) / 2) * 2)
  return { w: even(width), h: even(height) }
}

export interface CutOutStill {
  /** The person cut out of the frame: PNG with transparency. */
  cutout: Buffer
  /** The frame as it is (for a blurred background, and a before): JPEG. */
  frame: Buffer
  width: number
  height: number
  /** How long the model took. */
  secondsPerMask: number
}

/**
 * The still preview (part 6d's leftover): one frame of the clip at `at` seconds into the file, cut out by the same model
 * at the same size as the whole clip would be, so the edge can be judged in a second or two instead of after minutes.
 * Works in `work` (the caller removes it).
 */
export async function cutOutStill(o: { input: string; at: number; width: number; height: number; work: string; signal?: AbortSignal; /** The pictures' long side (a thumbnail wants more than the preview's). */ long?: number }): Promise<CutOutStill> {
  const model = testModel ?? modnet()
  const { w, h } = maskSize(o.width, o.height)
  const out = stillSize(o.width, o.height, o.long)
  const seek = o.at > 0 ? ['-ss', String(Math.round(o.at * 1000) / 1000)] : []
  // the frame at the model's size, as the video's decoder makes it
  const small = path.join(o.work, 'small.rgb')
  await ffmpeg(['-v', 'error', ...seek, '-i', o.input, '-map', '0:v:0', '-frames:v', '1', '-vf', `scale=${w}:${h}:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', small], { signal: o.signal })
  const rgb = fs.existsSync(small) ? fs.readFileSync(small) : Buffer.alloc(0)
  if (rgb.length < w * h * 3) throw new HttpError(400, 'invalid', 'There’s no picture at that moment of the clip')
  const t0 = performance.now()
  const mask = maskBytes(await model(new Uint8Array(rgb.buffer, rgb.byteOffset, w * h * 3), w, h), null)
  const secondsPerMask = (performance.now() - t0) / 1000
  if (o.signal?.aborted) throw new CancelledError()
  const maskFile = path.join(o.work, 'mask.gray')
  fs.writeFileSync(maskFile, mask)
  // the mask scaled up as the video's encoder scales it, merged in as transparency; the frame itself beside it
  const cut = path.join(o.work, 'cutout.png')
  const frame = path.join(o.work, 'frame.jpg')
  await ffmpeg(
    [
      '-v', 'error', ...seek, '-i', o.input,
      '-f', 'rawvideo', '-pix_fmt', 'gray', '-s', `${w}x${h}`, '-i', maskFile,
      '-filter_complex', `[0:v:0]scale=${out.w}:${out.h}:flags=bicubic,format=rgb24,split[v][f];[1:v]scale=${out.w}:${out.h}:flags=bicubic,format=gray[m];[v][m]alphamerge,format=rgba[cut]`,
      '-map', '[cut]', '-frames:v', '1', cut,
      '-map', '[f]', '-frames:v', '1', '-q:v', '3', frame,
    ],
    { signal: o.signal },
  )
  return { cutout: fs.readFileSync(cut), frame: fs.readFileSync(frame), width: out.w, height: out.h, secondsPerMask }
}

/** The first frame of a decoder, then the decoder is stopped. */
async function firstFrame(dec: ReturnType<typeof spawn>, bytes: number, signal?: AbortSignal): Promise<Uint8Array> {
  try {
    for await (const f of rawFrames(dec.stdout!, bytes)) {
      if (signal?.aborted) throw new CancelledError()
      return f
    }
    throw new Error('The clip gave no frames to cut out')
  } finally {
    dec.kill('SIGKILL')
  }
}

/** Fixed-size frames from a raw video stream. */
export async function* rawFrames(stream: NodeJS.ReadableStream, bytes: number): AsyncGenerator<Uint8Array> {
  let buf: Buffer = Buffer.alloc(0)
  for await (const chunk of stream as AsyncIterable<Buffer>) {
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk
    while (buf.length >= bytes) {
      yield new Uint8Array(buf.subarray(0, bytes))
      buf = buf.subarray(bytes)
    }
  }
}
