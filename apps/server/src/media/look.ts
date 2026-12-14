// What a clip's pictures show, as numbers a search can be compared with (roadmap step 17). A clip is sampled every
// second or two from its small proxy; a picture that hardly differs from the last one looked at is passed by, so an hour
// of one person talking costs a few dozen looks, not two thousand. The model (SigLIP 2, Apache-2.0) runs in a process of
// its own (scripts/look-worker.mjs) at low priority, started when first needed and let go when idle.
import { type ChildProcess, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { childEnv } from '../child-env'
import { SERVER_ROOT } from '../config'
import { ctx } from '../context'
import { CancelledError } from '../jobs/worker'
import { log } from '../log'
import { runOk } from './proc'

/** What the numbers were made with: a clip looked at by another model is looked at again. */
export const LOOK_MODEL = 'siglip2-base-patch16-224-q4/1'
/** The side of the square the model sees, and how many numbers it answers with. */
export const LOOK_SIDE = 224
export const LOOK_DIM = 768
const FRAME_BYTES = LOOK_SIDE * LOOK_SIDE * 3
const FILES = ['vision.onnx', 'text.onnx', 'tokenizer.json', 'tokenizer_config.json']

/** The model's folder, when all of it is there. */
export function lookModelDir(): string | undefined {
  const dir = ctx().config.lookModelDir
  return dir && FILES.every((f) => fs.existsSync(path.join(dir, f))) ? dir : undefined
}

// ---------------- the model's process ----------------

/** What looks at pictures and reads searches: each answer a vector of length 1. */
export interface Looker {
  text(words: string, signal?: AbortSignal): Promise<Float32Array>
  /** `count` pictures, raw RGB one after another in a file. */
  pictures(file: string, count: number, signal?: AbortSignal): Promise<Float32Array[]>
}

const IDLE_MS = 5 * 60_000

class LookEngine implements Looker {
  private child?: ChildProcess
  private readonly pending = new Map<string, { resolve: (v: Float32Array[]) => void; reject: (e: Error) => void }>()
  private seq = 0
  private idle?: NodeJS.Timeout

  async text(words: string, signal?: AbortSignal) {
    return (await this.ask({ type: 'text', texts: [words] }, signal))[0]
  }
  pictures(file: string, count: number, signal?: AbortSignal) {
    return this.ask({ type: 'pictures', file, count }, signal)
  }

  private ask(request: Record<string, unknown>, signal?: AbortSignal): Promise<Float32Array[]> {
    const dir = lookModelDir()
    if (!dir) return Promise.reject(new Error('The picture model is not installed on this server'))
    if (signal?.aborted) return Promise.reject(new CancelledError())
    const child = this.running() ?? this.start(dir)
    const id = String(++this.seq)
    return new Promise<Float32Array[]>((resolve, reject) => {
      const onAbort = () => {
        this.pending.delete(id)
        child.stdin?.write(`${JSON.stringify({ type: 'cancel', id })}\n`)
        reject(new CancelledError())
      }
      const done = () => {
        signal?.removeEventListener('abort', onAbort)
        this.touch()
      }
      this.pending.set(id, {
        resolve: (v) => (done(), resolve(v)),
        reject: (e) => (done(), reject(e)),
      })
      signal?.addEventListener('abort', onAbort, { once: true })
      child.stdin!.write(`${JSON.stringify({ ...request, id })}\n`)
      this.touch()
    })
  }

  private running(): ChildProcess | undefined {
    const c = this.child
    return c && c.exitCode === null && c.signalCode === null && !c.killed && c.stdin?.writable ? c : undefined
  }

  private start(dir: string): ChildProcess {
    const env = childEnv(process.env, { LOOK_MODEL_DIR: dir, LOOK_THREADS: String(ctx().config.lookThreads) })
    const child = spawn(process.execPath, [path.join(SERVER_ROOT, 'scripts', 'look-worker.mjs')], { cwd: SERVER_ROOT, env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    this.child = child
    try {
      if (child.pid) os.setPriority(child.pid, 10)
    } catch {
      /* not allowed here: runs at normal priority */
    }
    // a process that can't start, or dies, fails what it was asked; the next request starts another
    const fail = (why: string) => {
      if (this.child !== child) return
      this.child = undefined
      for (const [id, p] of this.pending) {
        this.pending.delete(id)
        p.reject(new Error(why))
      }
    }
    child.on('error', (err) => fail(`The picture model could not run: ${err.message}`))
    child.stdin!.on('error', () => (fail('The picture model stopped unexpectedly'), child.kill()))
    child.on('exit', (code, sig) => fail(`The picture model stopped unexpectedly (${code ?? sig})`))
    child.stderr!.on('data', (b: Buffer) => log.debug('look worker', { out: b.toString().trim().slice(0, 500) }))
    createInterface({ input: child.stdout! }).on('line', (line) => {
      let m: { id?: string; ok?: boolean; error?: string; vectors?: string[] }
      try {
        m = JSON.parse(line)
      } catch {
        return
      }
      const p = m.id ? this.pending.get(m.id) : undefined
      if (!p) return
      this.pending.delete(m.id!)
      if (m.ok && m.vectors) p.resolve(m.vectors.map(floats))
      else p.reject(new Error(`The picture model failed: ${m.error ?? 'no answer'}`))
    })
    log.info('look worker started', { pid: child.pid })
    return child
  }

  private touch() {
    clearTimeout(this.idle)
    this.idle = setTimeout(() => (this.pending.size ? this.touch() : this.stop()), IDLE_MS)
    this.idle.unref()
  }

  stop() {
    clearTimeout(this.idle)
    const c = this.child
    this.child = undefined
    for (const p of this.pending.values()) p.reject(new CancelledError())
    this.pending.clear()
    c?.kill()
  }
}

function floats(b64: string): Float32Array {
  const b = Buffer.from(b64, 'base64')
  // a copy of its own: a small Buffer shares a pool whose offset needn't suit 32-bit numbers
  return new Float32Array(Uint8Array.from(b).buffer)
}

const engine = new LookEngine()
let forTests: Looker | null = null
/** What looks at pictures and reads searches now. */
export const looker = (): Looker => forTests ?? engine
/** This server can look: the model is installed. */
export const canLook = () => forTests !== null || lookModelDir() !== undefined
export const setLookerForTests = (l: Looker | null) => (forTests = l)
export const stopLooker = () => engine.stop()

// ---------------- sampling a clip ----------------

/** The most pictures taken from one clip: a long one is sampled less often. */
export const MAX_SAMPLES = 900

/** Seconds between the pictures taken from a clip of this length. */
export function lookStep(duration: number): number {
  const step = duration <= 20 ? 0.5 : duration <= 180 ? 1 : 2
  return Math.max(step, Math.ceil((duration / MAX_SAMPLES) * 2) / 2)
}

/** A picture as 16×16 patches of colour: enough to tell whether anything changed (light and dark alone take a red wall for a green one). */
export const GRID = 16
export function gridOf(rgb: Uint8Array, side = LOOK_SIDE): Float32Array {
  const out = new Float32Array(GRID * GRID * 3)
  const cell = side / GRID
  for (let y = 0; y < side; y++) {
    const row = Math.floor(y / cell) * GRID
    for (let x = 0; x < side; x++) {
      const i = (y * side + x) * 3
      const o = (row + Math.floor(x / cell)) * 3
      out[o] += rgb[i]
      out[o + 1] += rgb[i + 1]
      out[o + 2] += rgb[i + 2]
    }
  }
  const n = cell * cell
  for (let i = 0; i < out.length; i++) out[i] /= n
  return out
}

/** Whether two pictures show the same thing as far as a search cares: a person moving a little as they talk does. */
export function looksSame(a: Float32Array, b: Float32Array): boolean {
  let sum = 0
  let moved = 0
  for (let i = 0; i < a.length; i++) {
    const d = Math.abs(a[i] - b[i])
    sum += d
    if (d > 28) moved++
  }
  // measured on real interviews: any looser and a man turning a somersault at the back of a room is not looked at
  return sum / a.length < 8 && moved <= a.length * 0.07
}

export const cosine = (a: Float32Array, b: Float32Array) => {
  let s = 0
  for (let i = 0; i < a.length; i++) s += a[i] * b[i]
  return s
}

/** Two looks this close are one stretch: kept once. */
export const SAME_LOOK = 0.965

/** What was seen in a clip: each stretch's first and last time, and the numbers of its first picture. */
export interface Seen {
  spans: Array<{ from: number; to: number }>
  vectors: Float32Array[]
}

/** The frames' times (seconds from where reading began) that ffmpeg's showinfo printed. */
export function shownTimes(stderr: string): number[] {
  return [...stderr.matchAll(/Parsed_showinfo[^\n]*? n:\s*\d+[^\n]*?pts_time:\s*(-?[\d.]+)/g)].map((m) => Math.max(0, Number(m[1])))
}

/** ffmpeg arguments: pictures `step` seconds apart from part of a clip, squashed to the model's square, as raw RGB. */
export function frameArgs(src: string, out: string, o: { from: number; length: number; step: number; keyframes: boolean }): string[] {
  const pick = `select='isnan(prev_selected_t)+gte(t-prev_selected_t,${(o.step - 0.02).toFixed(2)})'`
  return ['-y', '-hide_banner', '-nostats', ...(o.keyframes ? ['-skip_frame', 'nokey'] : []), '-threads', '1', '-ss', String(o.from), '-t', String(o.length), '-i', src, '-map', '0:v:0', '-an', '-sn', '-vf', `${pick},scale=${LOOK_SIDE}:${LOOK_SIDE}:flags=area,showinfo`, '-fps_mode', 'passthrough', '-f', 'rawvideo', '-pix_fmt', 'rgb24', out]
}

/** Pictures looked at together: how often a search, a cancel or a busy server is made way for. */
const PER_PART = 40

/**
 * Look through a clip's file. `keyframes`: it is our own proxy, whose key frames are half a second apart, so only those
 * are decoded. `pause` is awaited between parts (the server may be busy; the job's lease is renewed).
 */
export async function lookThrough(o: { file: string; work: string; duration: number; image?: boolean; keyframes?: boolean; signal: AbortSignal; pause?: (done: number) => Promise<void> }): Promise<Seen & { sampled: number; looked: number }> {
  const seen: Seen = { spans: [], vectors: [] }
  let sampled = 0
  let looked = 0
  let last: { grid: Float32Array } | undefined
  const step = o.image ? 1 : lookStep(o.duration)
  const partSeconds = step * PER_PART
  const raw = path.join(o.work, 'frames.rgb')
  const fresh = path.join(o.work, 'look.rgb')
  for (let from = 0; from === 0 || from < o.duration - 0.05; from += partSeconds) {
    await o.pause?.(o.duration ? from / o.duration : 0)
    if (o.signal.aborted) throw new CancelledError()
    const args = o.image
      ? ['-y', '-v', 'error', '-i', o.file, '-map', '0:v:0', '-vf', `scale=${LOOK_SIDE}:${LOOK_SIDE}:flags=area`, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', raw]
      : frameArgs(o.file, raw, { from, length: Math.min(partSeconds, o.duration - from), step, keyframes: !!o.keyframes })
    const { stderr } = await runOk(ctx().config.ffmpegPath, args, { signal: o.signal }, 'ffmpeg')
    const data = fs.existsSync(raw) ? fs.readFileSync(raw) : Buffer.alloc(0)
    const times = o.image ? [0] : shownTimes(stderr)
    const n = Math.min(Math.floor(data.length / FRAME_BYTES), times.length)
    // which of them changed: the rest belong to the stretch before
    const news: Array<{ k: number; at: number }> = []
    const same = new Map<number, number>()
    for (let k = 0; k < n; k++) {
      const rgb = data.subarray(k * FRAME_BYTES, (k + 1) * FRAME_BYTES)
      const at = Math.round((from + times[k]) * 100) / 100
      const grid = gridOf(rgb)
      sampled++
      if (last && looksSame(last.grid, grid)) same.set(news.length - 1, at)
      else {
        last = { grid }
        news.push({ k, at })
      }
    }
    // the end of a stretch that began in an earlier part
    const carried = same.get(-1)
    if (carried !== undefined && seen.spans.length) seen.spans[seen.spans.length - 1].to = carried
    if (news.length) {
      fs.writeFileSync(fresh, Buffer.concat(news.map((x) => data.subarray(x.k * FRAME_BYTES, (x.k + 1) * FRAME_BYTES))))
      const vectors = await looker().pictures(fresh, news.length, o.signal)
      looked += news.length
      for (const [i, v] of vectors.entries()) {
        const to = same.get(i) ?? news[i].at
        const before = seen.vectors.length - 1
        if (before >= 0 && cosine(seen.vectors[before], v) >= SAME_LOOK) seen.spans[before].to = to
        else {
          seen.spans.push({ from: news[i].at, to })
          seen.vectors.push(v)
        }
      }
    }
    fs.rmSync(raw, { force: true })
    if (o.image || !o.duration) break
  }
  return { ...seen, sampled, looked }
}

// ---------------- keeping it ----------------

/** Vectors as small whole numbers, one byte each (their direction is what counts, so each has its own scale). */
export function packVectors(vectors: Float32Array[]): string {
  const out = new Int8Array(vectors.length * LOOK_DIM)
  vectors.forEach((v, k) => {
    let top = 0
    for (const x of v) top = Math.max(top, Math.abs(x))
    for (let i = 0; i < LOOK_DIM; i++) out[k * LOOK_DIM + i] = top ? Math.round((v[i] / top) * 127) : 0
  })
  return Buffer.from(out.buffer).toString('base64')
}

export interface Packed {
  bytes: Int8Array
  /** One over each vector's length, so a comparison gives a cosine. */
  scale: Float32Array
}

export function unpackVectors(b64: string): Packed {
  const bytes = new Int8Array(Uint8Array.from(Buffer.from(b64, 'base64')).buffer)
  const scale = new Float32Array(Math.floor(bytes.length / LOOK_DIM))
  for (let k = 0; k < scale.length; k++) {
    let s = 0
    for (let i = k * LOOK_DIM; i < (k + 1) * LOOK_DIM; i++) s += bytes[i] * bytes[i]
    scale[k] = s ? 1 / Math.sqrt(s) : 0
  }
  return { bytes, scale }
}

/** How close a search is to each of a clip's stretches (cosines). */
export function scoresOf(q: Float32Array, p: Packed): number[] {
  const out: number[] = []
  for (let k = 0, o = 0; k < p.scale.length; k++, o += LOOK_DIM) {
    let s = 0
    for (let i = 0; i < LOOK_DIM; i++) s += q[i] * p.bytes[o + i]
    out.push(s * p.scale[k])
  }
  return out
}
