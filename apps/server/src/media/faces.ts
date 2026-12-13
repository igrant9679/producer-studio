// Where the faces are in a recording, and whose mouth is moving (roadmap step 16, part 16b). YuNet (vendor/yunet, MIT)
// finds faces on the server's processor in a few hundredths of a second a picture: a box and five points (the eyes,
// the nose and the corners of the mouth). It says where a face is, never whose.
//
// - scanSeats: pictures from across the recording, their faces gathered into the places people sit.
// - mouthMotion: a burst of pictures while one person talks; how much each mouth in them moves. The seat whose mouth
//   moves while a voice is heard, and rests while others talk, is that voice's (core matchSeats).
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { type FaceBox, type FaceSight, seatAt, type Seat } from '@producer/core'
import { SERVER_ROOT } from '../config'
import { ctx } from '../context'
import { log } from '../log'
import { rawFrames } from './matting'

export const YUNET_PATH = () => path.join(SERVER_ROOT, 'vendor', 'yunet', 'yunet.onnx')
export const YUNET_SHA256 = '8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4'

/** The model looks at 640 × 640; a picture is decoded at twice that, so the mouths keep some detail. */
const SIDE = 640
export const LONG_SIDE = 1280
/** How sure the model must be that it is a face (0..1). */
const SURE = 0.7
const OVERLAP = 0.3

export interface Face {
  /** Pixels of the picture it was found in: left, top, width, height. */
  x: number
  y: number
  w: number
  h: number
  score: number
  /** Right eye, left eye, nose, right and left corner of the mouth: x, y each. */
  marks: number[]
}

/** Finds the faces in one picture (RGB bytes). */
export type FaceModel = (rgb: Uint8Array, w: number, h: number) => Promise<Face[]>

let testModel: FaceModel | null = null
/** Tests: a stand-in for the model (null: the real one). */
export function setFaceModelForTests(m: FaceModel | null) {
  testModel = m
}

const req = createRequire(import.meta.url)
type Ort = typeof import('onnxruntime-node')
let session: Promise<{ ort: Ort; s: import('onnxruntime-node').InferenceSession }> | undefined

/** Why faces can't be found here (null: they can). */
export function facesMissing(file = YUNET_PATH()): string | null {
  if (testModel) return null
  if (!fs.existsSync(file)) return 'The model that finds faces isn’t on this server.'
  try {
    req.resolve('onnxruntime-node')
  } catch {
    return 'The runtime the face model needs (onnxruntime-node) isn’t installed on this server.'
  }
  return null
}

export function faceModel(): FaceModel {
  if (testModel) return testModel
  session ??= (async () => {
    const ort = req('onnxruntime-node') as Ort
    const s = await ort.InferenceSession.create(YUNET_PATH(), { executionProviders: ['cpu'], graphOptimizationLevel: 'all' })
    return { ort, s }
  })().catch((err) => {
    session = undefined
    throw err
  })
  return async (rgb, w, h) => {
    const { ort, s } = await session!
    // shrunk to fit 640 × 640, the rest left black (each pixel the average of the ones it covers)
    const k = Math.max(w, h) / SIDE
    const n = SIDE * SIDE
    const input = new Float32Array(3 * n)
    const tw = Math.min(SIDE, Math.round(w / k))
    const th = Math.min(SIDE, Math.round(h / k))
    for (let y = 0; y < th; y++) {
      const y0 = Math.floor(y * k)
      const y1 = Math.min(h, Math.max(y0 + 1, Math.floor((y + 1) * k)))
      for (let x = 0; x < tw; x++) {
        const x0 = Math.floor(x * k)
        const x1 = Math.min(w, Math.max(x0 + 1, Math.floor((x + 1) * k)))
        let r = 0
        let g = 0
        let b = 0
        for (let yy = y0; yy < y1; yy++)
          for (let xx = x0; xx < x1; xx++) {
            const i = (yy * w + xx) * 3
            r += rgb[i]
            g += rgb[i + 1]
            b += rgb[i + 2]
          }
        const c = (y1 - y0) * (x1 - x0)
        const o = y * SIDE + x
        // blue, green, red, 0..255
        input[o] = b / c
        input[n + o] = g / c
        input[2 * n + o] = r / c
      }
    }
    const out = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, SIDE, SIDE]) })
    const of = (name: string) => out[name].data as Float32Array
    return pickFaces(
      [8, 16, 32].map((stride) => ({ stride, cls: of(`cls_${stride}`), obj: of(`obj_${stride}`), box: of(`bbox_${stride}`), kps: of(`kps_${stride}`) })),
      k,
    )
  }
}

/** The model's grids read as faces (in the picture's pixels, `k` of them to one of the model's), overlaps dropped. */
export function pickFaces(grids: Array<{ stride: number; cls: ArrayLike<number>; obj: ArrayLike<number>; box: ArrayLike<number>; kps: ArrayLike<number> }>, k: number, sure = SURE): Face[] {
  const found: Face[] = []
  for (const g of grids) {
    const cols = SIDE / g.stride
    for (let i = 0; i < g.cls.length; i++) {
      const score = Math.sqrt(Math.min(1, Math.max(0, g.cls[i])) * Math.min(1, Math.max(0, g.obj[i])))
      if (score < sure) continue
      const c = i % cols
      const r = Math.floor(i / cols)
      const w = Math.exp(g.box[i * 4 + 2]) * g.stride
      const h = Math.exp(g.box[i * 4 + 3]) * g.stride
      const x = (c + g.box[i * 4]) * g.stride - w / 2
      const y = (r + g.box[i * 4 + 1]) * g.stride - h / 2
      const marks = Array.from({ length: 10 }, (_, m) => (g.kps[i * 10 + m] + (m % 2 ? r : c)) * g.stride * k)
      found.push({ x: x * k, y: y * k, w: w * k, h: h * k, score, marks })
    }
  }
  const kept: Face[] = []
  for (const f of found.sort((a, b) => b.score - a.score)) {
    const hit = kept.some((o) => {
      const ox = Math.max(0, Math.min(o.x + o.w, f.x + f.w) - Math.max(o.x, f.x))
      const oy = Math.max(0, Math.min(o.y + o.h, f.y + f.h) - Math.max(o.y, f.y))
      const inter = ox * oy
      return inter / (o.w * o.h + f.w * f.h - inter) > OVERLAP
    })
    if (!hit) kept.push(f)
  }
  return kept
}

/** The size pictures are looked at: the long side at most LONG_SIDE, even numbers. */
export function lookSize(width: number, height: number): { w: number; h: number } {
  const k = Math.min(1, LONG_SIDE / Math.max(width, height))
  const even = (v: number) => Math.max(2, Math.round((v * k) / 2) * 2)
  return { w: even(width), h: even(height) }
}

/** Pictures of a file, one at a time: from `start` for `length` seconds, `fps` a second. */
async function* pictures(o: { input: string; w: number; h: number; fps: number; start?: number; length?: number; keyframes?: boolean; signal?: AbortSignal }): AsyncGenerator<Uint8Array> {
  const ff = spawn(
    ctx().config.ffmpegPath,
    [
      '-hide_banner', '-nostdin', '-v', 'error',
      ...(o.keyframes ? ['-skip_frame', 'nokey'] : []),
      ...(o.start !== undefined ? ['-ss', String(Math.round(o.start * 1000) / 1000)] : []),
      ...(o.length !== undefined ? ['-t', String(Math.round(o.length * 1000) / 1000)] : []),
      '-i', o.input, '-map', '0:v:0',
      '-vf', `fps=${o.fps}:start_time=0,scale=${o.w}:${o.h}:flags=area`,
      '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  )
  let err = ''
  ff.stderr!.on('data', (d: Buffer) => (err = (err + d.toString()).slice(-400)))
  const stop = () => ff.kill('SIGKILL')
  o.signal?.addEventListener('abort', stop, { once: true })
  let k = 0
  try {
    for await (const f of rawFrames(ff.stdout!, o.w * o.h * 3)) {
      o.signal?.throwIfAborted()
      k++
      yield f
    }
    if (!k && err) log.warn('faces: no pictures', { start: o.start, err })
  } finally {
    o.signal?.removeEventListener('abort', stop)
    stop()
  }
  o.signal?.throwIfAborted()
}

const boxOf = (f: Face, w: number, h: number): FaceBox => {
  const r = (v: number) => Math.round(v * 10000) / 10000
  return { x: r((f.x + f.w / 2) / w), y: r((f.y + f.h / 2) / h), w: r(f.w / w), h: r(f.h / h) }
}

/** Seconds between the pictures looked at: every two seconds, or longer so a long recording takes 300 at most. */
export const SCAN = { step: 2, most: 300 }
export const scanStep = (duration: number) => Math.max(SCAN.step, Math.ceil(duration / SCAN.most))

/** The faces in pictures from across a recording, by time. */
export async function scanFaces(o: { input: string; width: number; height: number; duration: number; signal?: AbortSignal; progress?: (f: number) => void }): Promise<FaceSight[]> {
  const model = faceModel()
  const { w, h } = lookSize(o.width, o.height)
  const step = scanStep(o.duration)
  const out: FaceSight[] = []
  // a long recording's pictures are far enough apart for its key frames to do (nothing between them is decoded)
  for await (const f of pictures({ input: o.input, w, h, fps: 1 / step, keyframes: step >= 4, signal: o.signal })) {
    const t = out.length * step
    if (t > o.duration) break
    out.push({ t, faces: (await model(f, w, h)).map((x) => boxOf(x, w, h)) })
    o.progress?.(Math.min(1, t / Math.max(step, o.duration)))
  }
  return out
}

/** Pictures a second in a burst: enough to see a mouth open and close (three to eight times a second). */
export const BURST = { fps: 12.5, seconds: 2.4 }
const PATCH = { w: 24, h: 16 }

/** A patch of the picture as small grey numbers, evened out so a change of light isn't movement. */
function patch(rgb: Uint8Array, w: number, h: number, cx: number, cy: number, pw: number, ph: number): Float32Array {
  const out = new Float32Array(PATCH.w * PATCH.h)
  const sx = pw / PATCH.w
  const sy = ph / PATCH.h
  const steps = 3
  let mean = 0
  for (let y = 0; y < PATCH.h; y++)
    for (let x = 0; x < PATCH.w; x++) {
      let s = 0
      for (let a = 0; a < steps; a++)
        for (let b = 0; b < steps; b++) {
          const px = Math.min(w - 1, Math.max(0, Math.round(cx - pw / 2 + (x + (b + 0.5) / steps) * sx)))
          const py = Math.min(h - 1, Math.max(0, Math.round(cy - ph / 2 + (y + (a + 0.5) / steps) * sy)))
          const i = (py * w + px) * 3
          s += rgb[i] * 0.3 + rgb[i + 1] * 0.59 + rgb[i + 2] * 0.11
        }
      mean += out[y * PATCH.w + x] = s / (steps * steps)
    }
  mean /= out.length
  let dev = 0
  for (const v of out) dev += (v - mean) ** 2
  dev = Math.sqrt(dev / out.length) + 4
  return out.map((v) => (v - mean) / dev)
}

/**
 * How different two patches are at their best overlap (a step each way): the points land a little differently in each
 * picture and a head is never quite still, which would look like movement everywhere.
 */
function change(a: Float32Array, b: Float32Array): number {
  let best = Infinity
  for (let dy = -2; dy <= 2; dy++)
    for (let dx = -2; dx <= 2; dx++) {
      let s = 0
      let n = 0
      for (let y = Math.max(0, dy); y < PATCH.h + Math.min(0, dy); y++)
        for (let x = Math.max(0, dx); x < PATCH.w + Math.min(0, dx); x++) {
          s += Math.abs(a[y * PATCH.w + x] - b[(y - dy) * PATCH.w + x - dx])
          n++
        }
      if (s / n < best) best = s / n
    }
  return best
}

/**
 * How much each seat's mouth moves from `start` for a burst: the change in the mouth between pictures, less the change
 * around the eyes (a nod moves both; talking moves the mouth). Null where the seat's face wasn't seen.
 */
export async function mouthMotion(o: { input: string; width: number; height: number; start: number; seconds?: number; seats: Seat[]; signal?: AbortSignal }): Promise<Array<number | null>> {
  const model = faceModel()
  const { w, h } = lookSize(o.width, o.height)
  const before: Array<{ mouth: Float32Array; eyes: Float32Array } | null> = o.seats.map(() => null)
  const sum = o.seats.map(() => ({ mouth: 0, eyes: 0, n: 0 }))
  for await (const f of pictures({ input: o.input, w, h, fps: BURST.fps, start: o.start, length: o.seconds ?? BURST.seconds, signal: o.signal })) {
    const faces = await model(f, w, h)
    const taken = new Map<number, Face>()
    for (const face of faces) {
      const s = seatAt(o.seats, boxOf(face, w, h), o.start)
      if (s < 0) continue
      const had = taken.get(s)
      if (!had || face.score > had.score) taken.set(s, face)
    }
    o.seats.forEach((_, s) => {
      const face = taken.get(s)
      if (!face) return void (before[s] = null)
      const m = face.marks
      // sized by the face, so it doesn't jump with the points; placed by the points
      const size = (face.w + face.h) / 2
      const now = {
        mouth: patch(f, w, h, (m[6] + m[8]) / 2, (m[7] + m[9]) / 2 + size * 0.04, size * 0.5, size * 0.32),
        eyes: patch(f, w, h, (m[0] + m[2]) / 2, (m[1] + m[3]) / 2, size * 0.7, size * 0.32),
      }
      const prev = before[s]
      if (prev) {
        sum[s].mouth += change(prev.mouth, now.mouth)
        sum[s].eyes += change(prev.eyes, now.eyes)
        sum[s].n++
      }
      before[s] = now
    })
  }
  return sum.map((x) => (x.n >= 6 ? Math.round(((x.mouth - 0.6 * x.eyes) / x.n) * 10000) / 10000 : null))
}
