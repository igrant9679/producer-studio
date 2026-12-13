// Who speaks when (roadmap step 16, part 16a): no words and no names, only whose voice is heard from when to when.
// Two small open models on the server's processor (vendor/voices): one hears ten seconds at a time and says which of up
// to three voices is talking in each sixtieth of a second, two at once included; the other turns a stretch of one
// voice into 256 numbers that are close together for the same person. The windows overlap by half; each window's voices
// are then matched across the whole recording by those numbers.
//
// The sound is read from a file of raw samples a window at a time, so a three-hour recording takes no more memory than
// a short one. All times are seconds into the recording.
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import type { SpeakerTurn } from '@producer/core'
import { SERVER_ROOT } from '../config'

export const VOICES_DIR = () => path.join(SERVER_ROOT, 'vendor', 'voices')
export const SEGMENTATION_SHA256 = '057ee564753071c0b09b5b611648b50ac188d50846bff5f01e9f7bbf1591ea25'
export const EMBEDDING_SHA256 = '7bb2f06e9df17cdf1ef14ee8a15ab08ed28e8d0ef5054ee135741560df2ec068'

export const RATE = 16000
/** The segmentation model's window and how far one starts after the last (seconds). */
export const WINDOW = 10
export const HOP = 5
/** The model's answers: one every 270 samples, the first centred 495 samples in. */
const FRAME_STEP = 270 / RATE
const FRAME_FIRST = 495 / RATE
/** Voices the model can tell apart in one window, and its seven answers: nobody, each one, each pair. */
const LOCAL = 3
const POWERSET: ReadonlyArray<readonly number[]> = [[], [0], [1], [2], [0, 1], [0, 2], [1, 2]]

/** Which voice talks in each frame of one window: `frames` × 3, 1 = talking. */
export interface WindowVoices {
  frames: number
  on: Uint8Array
}

export interface VoiceModels {
  /** Ten seconds of sound (160,000 samples, -1..1) to who talks in each frame. */
  segment(samples: Float32Array): Promise<WindowVoices>
  /** Mel features (`frames` × 80, mean taken off) to the voice's numbers. */
  embed(feats: Float32Array, frames: number): Promise<Float32Array>
}

// ---------- the models ----------

const req = createRequire(import.meta.url)
type Ort = typeof import('onnxruntime-node')

/** Why the voice models can't run here (null: they can). */
export function voicesMissing(dir = VOICES_DIR()): string | null {
  for (const f of ['segmentation.onnx', 'embedding.onnx']) if (!fs.existsSync(path.join(dir, f))) return 'The models that tell voices apart aren’t on this server.'
  try {
    req.resolve('onnxruntime-node')
  } catch {
    return 'The runtime the voice models need (onnxruntime-node) isn’t installed on this server.'
  }
  return null
}

let loaded: Promise<VoiceModels> | undefined
/** The real models, loaded once and kept. */
export function loadVoiceModels(dir = VOICES_DIR()): Promise<VoiceModels> {
  loaded ??= (async () => {
    const ort = req('onnxruntime-node') as Ort
    const open = (f: string) => ort.InferenceSession.create(path.join(dir, f), { executionProviders: ['cpu'], graphOptimizationLevel: 'all' })
    const [seg, emb] = await Promise.all([open('segmentation.onnx'), open('embedding.onnx')])
    return {
      async segment(samples) {
        const out = await seg.run({ input_values: new ort.Tensor('float32', samples, [1, 1, samples.length]) })
        const t = out.logits
        return powersetToVoices(t.data as Float32Array, t.dims[1])
      },
      async embed(feats, frames) {
        const out = await emb.run({ feats: new ort.Tensor('float32', feats, [1, frames, MELS]) })
        return out.embs.data as Float32Array
      },
    } satisfies VoiceModels
  })().catch((err) => {
    loaded = undefined
    throw err
  })
  return loaded
}

/** The model's seven scores a frame as three on/off voices a frame. */
export function powersetToVoices(logits: ArrayLike<number>, frames: number): WindowVoices {
  const on = new Uint8Array(frames * LOCAL)
  for (let f = 0; f < frames; f++) {
    let best = 0
    for (let k = 1; k < 7; k++) if (logits[f * 7 + k] > logits[f * 7 + best]) best = k
    for (const v of POWERSET[best]) on[f * LOCAL + v] = 1
  }
  return { frames, on }
}

// ---------- mel features (as Kaldi makes them, which is what the voice model was trained on) ----------

export const MELS = 80
const FFT = 512
const WIN = 400
const SHIFT = 160

const melOf = (hz: number) => 1127 * Math.log(1 + hz / 700)
const bank: Array<{ from: number; w: Float64Array }> = (() => {
  const lo = melOf(20)
  const hi = melOf(RATE / 2)
  const d = (hi - lo) / (MELS + 1)
  return Array.from({ length: MELS }, (_, m) => {
    const [l, c, r] = [lo + m * d, lo + (m + 1) * d, lo + (m + 2) * d]
    const w: number[] = []
    let from = -1
    for (let k = 0; k < FFT / 2; k++) {
      const x = melOf((k * RATE) / FFT)
      if (x <= l || x >= r) continue
      if (from < 0) from = k
      w.push(x <= c ? (x - l) / (c - l) : (r - x) / (r - c))
    }
    return { from: Math.max(0, from), w: Float64Array.from(w) }
  })
})()
const hamming = Float64Array.from({ length: WIN }, (_, i) => 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (WIN - 1)))
const cosT = Float64Array.from({ length: FFT / 2 }, (_, i) => Math.cos((-2 * Math.PI * i) / FFT))
const sinT = Float64Array.from({ length: FFT / 2 }, (_, i) => Math.sin((-2 * Math.PI * i) / FFT))

function fft(re: Float64Array, im: Float64Array) {
  const n = re.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) {
      ;[re[i], re[j]] = [re[j], re[i]]
      ;[im[i], im[j]] = [im[j], im[i]]
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1
    const stride = n / len
    for (let i = 0; i < n; i += len)
      for (let k = 0; k < half; k++) {
        const wr = cosT[k * stride]
        const wi = sinT[k * stride]
        const a = i + k
        const b = a + half
        const xr = re[b] * wr - im[b] * wi
        const xi = re[b] * wi + im[b] * wr
        re[b] = re[a] - xr
        im[b] = im[a] - xi
        re[a] += xr
        im[a] += xi
      }
  }
}

/** How many mel frames `n` samples make. */
export const melFrames = (n: number) => (n < WIN ? 0 : 1 + Math.floor((n - WIN) / SHIFT))

/** Log-mel features, 80 a frame, a frame every hundredth of a second. */
export function fbank(samples: Float32Array): Float32Array {
  const frames = melFrames(samples.length)
  const out = new Float32Array(frames * MELS)
  const re = new Float64Array(FFT)
  const im = new Float64Array(FFT)
  for (let f = 0; f < frames; f++) {
    const at = f * SHIFT
    let mean = 0
    for (let i = 0; i < WIN; i++) mean += samples[at + i]
    mean /= WIN
    re.fill(0)
    im.fill(0)
    const s = (i: number) => (samples[at + i] - mean) * 32768
    for (let i = 0; i < WIN; i++) re[i] = (s(i) - 0.97 * s(i ? i - 1 : 0)) * hamming[i]
    fft(re, im)
    for (let m = 0; m < MELS; m++) {
      const { from, w } = bank[m]
      let e = 0
      for (let k = 0; k < w.length; k++) e += w[k] * (re[from + k] ** 2 + im[from + k] ** 2)
      out[f * MELS + m] = Math.log(Math.max(e, 1.1920929e-7))
    }
  }
  return out
}

// ---------- telling voices apart ----------

/** One voice in one window: where it talks alone, and its numbers (null: too little of it alone to say whose it is). */
export interface LocalVoice {
  window: number
  local: number
  /** Frames it talks in, and frames it talks in alone. */
  frames: number
  alone: number
  vec: Float32Array | null
}

/** The least clean speech (seconds) a voice needs in a window to help decide who there is. */
export const CLEAN = 1
/** Two voices further apart than this (0 = the same, 1 = nothing alike) are two people. */
export const APART = 0.5
/** A voice heard for less than this (seconds, over the whole recording) is taken as one of the others. */
export const LEAST = 4

export const normalise = (v: Float32Array): Float32Array => {
  let n = 0
  for (const x of v) n += x * x
  n = Math.sqrt(n) || 1
  return v.map((x) => x / n)
}
const dot = (a: Float32Array, b: Float32Array) => {
  let s = 0
  for (let i = 0; i < a.length; i++) s += a[i] * b[i]
  return s
}

/**
 * Groups of voices: the two closest are joined, again and again, while they are closer than `apart` (the average over
 * their members), or until `count` groups are left when the person said how many people there are. Two voices of one
 * window are never joined: the first model heard them as two people. Returns a group for each vector.
 */
export function groupVoices(vecs: Float32Array[], weights: number[], windows: number[], o: { count?: number; apart?: number } = {}): number[] {
  const n = vecs.length
  if (!n) return []
  const apart = o.apart ?? APART
  // sums of the members' vectors: the average similarity between two groups is the dot product of their means
  const sum = vecs.map((v, i) => v.map((x) => x * weights[i]))
  const weight = [...weights]
  const members = vecs.map((_, i) => [i])
  const inWindows = windows.map((w) => new Set([w]))
  const alive = new Set(vecs.map((_, i) => i))
  const sim: Float32Array[] = vecs.map(() => new Float32Array(n))
  const clash = (a: number, b: number) => {
    const [s, l] = inWindows[a].size < inWindows[b].size ? [inWindows[a], inWindows[b]] : [inWindows[b], inWindows[a]]
    let shared = 0
    for (const w of s) if (l.has(w)) shared++
    // a stray clash is the first model splitting one person in two for a moment; many are two people
    return shared > Math.max(0, s.size * 0.2)
  }
  const set = (a: number, b: number) => {
    sim[a][b] = sim[b][a] = clash(a, b) ? -2 : dot(sum[a], sum[b]) / (weight[a] * weight[b])
  }
  for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) set(i, j)
  const best = new Int32Array(n).fill(-1)
  const look = (i: number) => {
    best[i] = -1
    for (const j of alive) if (j !== i && (best[i] < 0 || sim[i][j] > sim[i][best[i]])) best[i] = j
  }
  for (let i = 0; i < n; i++) look(i)
  while (alive.size > 1) {
    let a = -1
    for (const i of alive) if (best[i] >= 0 && (a < 0 || sim[i][best[i]] > sim[a][best[a]])) a = i
    const b = best[a]
    const s = sim[a][b]
    if (o.count ? alive.size <= o.count : s < 1 - apart) break
    if (s <= -2 && !o.count) break
    for (let k = 0; k < sum[a].length; k++) sum[a][k] += sum[b][k]
    weight[a] += weight[b]
    members[a].push(...members[b])
    for (const w of inWindows[b]) inWindows[a].add(w)
    alive.delete(b)
    for (const j of alive) if (j !== a) set(a, j)
    look(a)
    for (const j of alive) if (j !== a && (best[j] === a || best[j] === b || sim[j][a] > sim[j][best[j]])) look(j)
  }
  const out = new Array<number>(n)
  let g = 0
  for (const i of alive) {
    for (const m of members[i]) out[m] = g
    g++
  }
  return out
}

export interface DiarizeOptions {
  /** Raw 16-bit mono samples at 16 kHz. */
  pcm: string
  models: VoiceModels
  /** How many people there are, when the person said. */
  count?: number
  signal?: AbortSignal
  progress?: (f: number) => void
  apart?: number
}

export interface DiarizeResult {
  turns: SpeakerTurn[]
  /** People found. */
  voices: number
  duration: number
}

/** The most of one voice listened to in a window (hundredths of a second). */
const ENOUGH = 400

/** Who speaks when, over a whole recording. Throws the signal's reason when it aborts. */
export async function diarize(o: DiarizeOptions): Promise<DiarizeResult> {
  const fd = fs.openSync(o.pcm, 'r')
  try {
    const total = Math.floor(fs.fstatSync(fd).size / 2)
    const duration = total / RATE
    const size = WINDOW * RATE
    const hop = HOP * RATE
    const windows = total <= size ? 1 : 1 + Math.ceil((total - size) / hop)
    const segs: WindowVoices[] = []
    const locals: LocalVoice[] = []
    const raw = Buffer.alloc(size * 2)
    for (let w = 0; w < windows; w++) {
      o.signal?.throwIfAborted()
      raw.fill(0)
      fs.readSync(fd, raw, 0, size * 2, w * hop * 2)
      const samples = new Float32Array(size)
      for (let i = 0; i < size; i++) samples[i] = raw.readInt16LE(i * 2) / 32768
      const seg = await o.models.segment(samples)
      segs.push(seg)
      const feats = seg.on.includes(1) ? fbank(samples) : null
      for (let v = 0; v < LOCAL && feats; v++) {
        let frames = 0
        let alone = 0
        for (let f = 0; f < seg.frames; f++) {
          if (!seg.on[f * LOCAL + v]) continue
          frames++
          if (seg.on[f * LOCAL] + seg.on[f * LOCAL + 1] + seg.on[f * LOCAL + 2] === 1) alone++
        }
        if (!frames) continue
        // the mel frames it talks alone in (all of its own, when it never does)
        const keep: number[] = []
        const only = alone * FRAME_STEP >= 0.3
        const mf = feats.length / MELS
        for (let m = 0; m < mf; m++) {
          const t = (m * SHIFT + WIN / 2) / RATE
          const f = Math.min(seg.frames - 1, Math.max(0, Math.round((t - FRAME_FIRST) / FRAME_STEP)))
          if (!seg.on[f * LOCAL + v]) continue
          if (only && seg.on[f * LOCAL] + seg.on[f * LOCAL + 1] + seg.on[f * LOCAL + 2] !== 1) continue
          keep.push(m)
        }
        // the middle few seconds are as telling as all of it, and take half the time
        if (keep.length > ENOUGH) keep.splice(0, keep.length, ...keep.slice((keep.length - ENOUGH) >> 1, ((keep.length - ENOUGH) >> 1) + ENOUGH))
        let vec: Float32Array | null = null
        if (keep.length >= 25) {
          const x = new Float32Array(keep.length * MELS)
          const mean = new Float64Array(MELS)
          keep.forEach((m, k) => {
            for (let b = 0; b < MELS; b++) mean[b] += x[k * MELS + b] = feats[m * MELS + b]
          })
          for (let b = 0; b < MELS; b++) mean[b] /= keep.length
          for (let k = 0; k < keep.length; k++) for (let b = 0; b < MELS; b++) x[k * MELS + b] -= mean[b]
          vec = normalise(await o.models.embed(x, keep.length))
        }
        locals.push({ window: w, local: v, frames, alone, vec })
      }
      o.progress?.((w + 1) / windows)
    }
    const voiceOf = assignVoices(locals, o)
    const turns = stitch(segs, voiceOf, duration)
    return { turns, voices: new Set(turns.map((t) => t.who)).size, duration }
  } finally {
    fs.closeSync(fd)
  }
}

/** Each window's voices given a person: `window:local` → person. */
export function assignVoices(locals: LocalVoice[], o: { count?: number; apart?: number } = {}): Map<string, number> {
  const out = new Map<string, number>()
  const good = locals.filter((l) => l.vec && l.alone * FRAME_STEP >= CLEAN)
  const usable = good.length ? good : locals.filter((l) => l.vec)
  if (!usable.length) {
    for (const l of locals) out.set(`${l.window}:${l.local}`, 0)
    return out
  }
  const secs = usable.map((l) => Math.max(0.1, l.alone * FRAME_STEP))
  const groups = groupVoices(usable.map((l) => l.vec!), secs, usable.map((l) => l.window), o)
  const k = Math.max(...groups) + 1
  const weight = new Array<number>(k).fill(0)
  groups.forEach((g, i) => (weight[g] += secs[i]))
  // a person heard for a moment only is one of the others, unless the person said how many there are
  let keep = weight.map((w, g) => ({ w, g })).sort((a, b) => b.w - a.w)
  if (o.count) keep = keep.slice(0, o.count)
  else keep = keep.filter((x, i) => i === 0 || x.w >= LEAST)
  const centres = keep.map(({ g }) => {
    const c = new Float32Array(usable[0].vec!.length)
    groups.forEach((gg, i) => {
      if (gg === g) for (let d = 0; d < c.length; d++) c[d] += usable[i].vec![d] * secs[i]
    })
    return normalise(c)
  })
  // every voice to its nearest person, two voices of one window to two people (the longest first)
  const byWindow = new Map<number, LocalVoice[]>()
  for (const l of locals) byWindow.set(l.window, [...(byWindow.get(l.window) ?? []), l])
  for (const ls of byWindow.values()) {
    const pairs = ls.flatMap((l) => (l.vec ? centres.map((c, p) => ({ l, p, s: dot(l.vec!, c) })) : [])).sort((a, b) => b.s - a.s)
    const usedPeople = new Set<number>()
    const done = new Set<LocalVoice>()
    for (const { l, p } of pairs) {
      if (done.has(l) || usedPeople.has(p)) continue
      out.set(`${l.window}:${l.local}`, p)
      done.add(l)
      usedPeople.add(p)
    }
    // more voices than people, or a moment too short to hear whose it is: the nearest person, or the window's main one
    for (const l of ls) {
      if (done.has(l)) continue
      const near = pairs.find((x) => x.l === l)
      const main = [...ls].filter((x) => done.has(x)).sort((a, b) => b.frames - a.frames)[0]
      const p = near?.p ?? (main ? out.get(`${main.window}:${main.local}`) : undefined)
      if (p !== undefined) out.set(`${l.window}:${l.local}`, p)
    }
  }
  return out
}

/** Pauses inside one person's turn up to this long (seconds) don't end it, and a turn shorter than this isn't one. */
export const TURN = { gap: 0.35, least: 0.2 }

/** The windows laid over each other: in each frame the people most windows hear, as turns in time order. */
export function stitch(segs: WindowVoices[], voiceOf: Map<string, number>, duration: number): SpeakerTurn[] {
  const people = Math.max(0, ...voiceOf.values()) + 1
  const n = Math.ceil(duration / FRAME_STEP) + 1
  const votes = new Float32Array(n * people)
  const heard = new Float32Array(n)
  const count = new Float32Array(n)
  segs.forEach((seg, w) => {
    const row = new Uint8Array(people)
    for (let f = 0; f < seg.frames; f++) {
      const i = Math.round((w * HOP + FRAME_FIRST + f * FRAME_STEP) / FRAME_STEP)
      if (i < 0 || i >= n) continue
      // a window hears its middle best
      const x = (f + 0.5) / seg.frames
      const trust = 0.2 + Math.min(1, 4 * Math.min(x, 1 - x))
      row.fill(0)
      let c = 0
      for (let v = 0; v < LOCAL; v++) {
        const p = seg.on[f * LOCAL + v] ? voiceOf.get(`${w}:${v}`) : undefined
        if (p === undefined || row[p]) continue
        row[p] = 1
        c++
        votes[i * people + p] += trust
      }
      heard[i] += trust
      count[i] += c * trust
    }
  })
  const turns: SpeakerTurn[] = []
  const open = new Array<SpeakerTurn | null>(people).fill(null)
  for (let i = 0; i < n; i++) {
    const c = heard[i] ? Math.round(count[i] / heard[i]) : 0
    const order = Array.from({ length: people }, (_, p) => p).sort((a, b) => votes[i * people + b] - votes[i * people + a])
    const t = i * FRAME_STEP
    for (let r = 0; r < c; r++) {
      const p = order[r]
      if (!votes[i * people + p]) continue
      const cur = open[p]
      if (cur && t - cur.end <= TURN.gap) cur.end = t + FRAME_STEP / 2
      else turns.push((open[p] = { start: Math.max(0, t - FRAME_STEP / 2), end: t + FRAME_STEP / 2, who: p }))
    }
  }
  const kept = turns.filter((t) => t.end - t.start >= TURN.least).sort((a, b) => a.start - b.start || a.end - b.end)
  // numbered in the order they are first heard
  const order = new Map<number, number>()
  for (const t of kept) if (!order.has(t.who)) order.set(t.who, order.size)
  const r3 = (v: number) => Math.round(v * 1000) / 1000
  return kept.map((t) => ({ start: r3(t.start), end: r3(Math.min(duration, t.end)), who: order.get(t.who)! }))
}
