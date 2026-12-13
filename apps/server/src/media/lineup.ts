// Several recordings of one conversation lined up by their sound (roadmap step 16, part 16c). Two microphones in one
// room hear the same words, so the moments their loudness jumps match at one offset only: that finds it to a hundredth
// of a second over the whole recording, and matching the waves themselves at moments through it makes it exact and shows
// how far the two clocks drift apart (a phone and a camera differ by up to a few frames an hour).
//
// People who each recorded themselves somewhere else share no sound: nothing matches, and that is said rather than
// guessed at. Files are read in parts: an hour of sound is over a hundred megabytes.
import fs from 'node:fs'

export const RATE = 16000
/** Steps of the loudness curve a second. */
const STEPS = 100

/** Samples from..from+count of raw 16-bit sound (zeros outside it), -1..1. */
export function readSound(file: string, from: number, count: number): Float32Array {
  const out = new Float32Array(count)
  const start = Math.max(0, from)
  const fd = fs.openSync(file, 'r')
  try {
    const want = from + count - start
    if (want <= 0) return out
    const buf = Buffer.alloc(want * 2)
    const n = fs.readSync(fd, buf, 0, want * 2, start * 2) >> 1
    for (let i = 0; i < n; i++) out[start - from + i] = buf.readInt16LE(i * 2) / 32768
  } finally {
    fs.closeSync(fd)
  }
  return out
}

export const soundSeconds = (file: string) => fs.statSync(file).size / 2 / RATE

/** In-place FFT (radix 2; the length is a power of two). */
export function fft(re: Float64Array, im: Float64Array, back = false) {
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
    const a = ((back ? 2 : -2) * Math.PI) / len
    const cos = new Float64Array(half)
    const sin = new Float64Array(half)
    for (let k = 0; k < half; k++) [cos[k], sin[k]] = [Math.cos(a * k), Math.sin(a * k)]
    for (let i = 0; i < n; i += len)
      for (let k = 0; k < half; k++) {
        const p = i + k
        const q = p + half
        const xr = re[q] * cos[k] - im[q] * sin[k]
        const xi = re[q] * sin[k] + im[q] * cos[k]
        re[q] = re[p] - xr
        im[q] = im[p] - xi
        re[p] += xr
        im[p] += xi
      }
  }
  if (back) for (let i = 0; i < n; i++) (re[i] /= n), (im[i] /= n)
}

/** Lets the server answer others: matching an hour of sound takes seconds, and this is its one thread. */
const breathe = () => new Promise<void>((done) => setImmediate(done))

const power = (n: number) => 2 ** Math.ceil(Math.log2(Math.max(2, n)))

/** b against a at every lag: out[k] is the sum of a[i + k] · b[i] (negative lags from the end). `phat`: every frequency counts the same. */
function correlate(a: Float32Array, b: Float32Array, phat = false): Float64Array {
  const n = power(a.length + b.length)
  const ar = new Float64Array(n)
  const ai = new Float64Array(n)
  const br = new Float64Array(n)
  const bi = new Float64Array(n)
  ar.set(a)
  br.set(b)
  fft(ar, ai)
  fft(br, bi)
  for (let i = 0; i < n; i++) {
    const r = ar[i] * br[i] + ai[i] * bi[i]
    const m = ai[i] * br[i] - ar[i] * bi[i]
    const g = phat ? 1 / (Math.hypot(r, m) + 1e-9) : 1
    ar[i] = r * g
    ai[i] = m * g
  }
  fft(ar, ai, true)
  return ar
}

/** A recording's loudness, 100 times a second: for lining up (its jumps), and for telling whose microphone is whose. */
export interface Loudness {
  /** Decibels of each hundredth of a second. */
  db: Float32Array
  seconds: number
  /** The level of its talking, and of its quiet (decibels). */
  talk: number
  quiet: number
}

export async function loudnessOf(file: string): Promise<Loudness> {
  const seconds = soundSeconds(file)
  const hop = RATE / STEPS
  const n = Math.floor((seconds * RATE) / hop)
  const db = new Float32Array(n)
  const PART = 6000
  for (let at = 0; at < n; at += PART) {
    await breathe()
    const x = readSound(file, at * hop, Math.min(PART, n - at) * hop)
    for (let i = 0; i * hop < x.length; i++) {
      let s = 0
      // the difference between neighbours: speech over a room's rumble
      for (let k = i * hop + 1; k < (i + 1) * hop; k++) s += (x[k] - x[k - 1]) ** 2
      db[at + i] = 10 * Math.log10(s / hop + 1e-9)
    }
  }
  const sorted = Float32Array.from(db).sort()
  const q = (f: number) => sorted[Math.min(n - 1, Math.floor(n * f))] ?? -90
  return { db, seconds, talk: q(0.92), quiet: q(0.1) }
}

/** Where the loudness jumps, evened out: what the same words look like through any microphone. */
function jumps(l: Loudness, from = 0, to = l.db.length): Float32Array {
  const out = new Float32Array(to - from)
  const floor = l.quiet + 3
  for (let i = from + 2; i < to; i++) {
    const d = Math.max(l.db[i], floor) - Math.max(l.db[i - 2], floor)
    out[i - from] = Math.max(-12, Math.min(12, d))
  }
  let m = 0
  for (const v of out) m += v
  m /= out.length || 1
  for (let i = 0; i < out.length; i++) out[i] -= m
  return out
}

/** How one recording sits against another: their seconds = its seconds × (1 + drift) + offset. */
export interface LinedUp {
  offset: number
  drift: number
  /** They hear the same thing (false: nothing matched, and the offset means nothing). */
  heard: boolean
  /** Moments whose sound matched exactly, of those tried. */
  matched: number
  tried: number
}

/** The stretch of `b` looked for in `a` (seconds): clocks don't drift far in this, and it is plenty to be sure with. */
const STRETCH = 600
const SPOT = { seconds: 6, reach: 0.12, count: 14 }

/** The offset of `b` near `guess` at `at` (seconds into b), from the waves themselves, and how much it stands out. */
function exact(a: string, b: string, at: number, guess: number): { offset: number; sharp: number } {
  const n = SPOT.seconds * RATE
  const reach = Math.round(SPOT.reach * RATE)
  const from = Math.round((at + guess) * RATE) - reach
  const x = readSound(a, from, n + reach * 2)
  const y = readSound(b, Math.round(at * RATE), n)
  const c = correlate(x, y, true)
  let best = 0
  let sum = 0
  for (let k = 0; k <= reach * 2; k++) {
    sum += c[k] * c[k]
    if (c[k] > c[best]) best = k
  }
  const spread = Math.sqrt(sum / (reach * 2 + 1)) || 1
  return { offset: (from + best) / RATE - Math.round(at * RATE) / RATE, sharp: c[best] / spread }
}

const median = (xs: number[]) => [...xs].sort((p, q) => p - q)[Math.floor(xs.length / 2)] ?? 0

export async function lineUp(a: { file: string; loud: Loudness }, b: { file: string; loud: Loudness }): Promise<LinedUp> {
  const nowhere: LinedUp = { offset: 0, drift: 0, heard: false, matched: 0, tried: 0 }
  if (a.loud.seconds < 5 || b.loud.seconds < 5) return nowhere
  // the liveliest ten minutes of b
  const jb = jumps(b.loud)
  const len = Math.min(jb.length, STRETCH * STEPS)
  let from = 0
  if (len < jb.length) {
    let s = 0
    let most = -1
    for (let i = 0; i < jb.length; i++) {
      s += Math.abs(jb[i]) - (i >= len ? Math.abs(jb[i - len]) : 0)
      if (i >= len - 1 && s > most) [most, from] = [s, i - len + 1]
    }
  }
  const ja = jumps(a.loud)
  const c = correlate(ja, jb.subarray(from, from + len))
  const n = c.length
  // where a starts later than the stretch does, the lag is negative: it is at the far end
  const lag = (k: number) => (k <= ja.length ? k : k - n)
  const least = Math.min(1000, Math.min(ja.length, len) * 0.2)
  const tops: Array<{ k: number; v: number }> = []
  for (let k = 0; k < n; k++) {
    const l = lag(k)
    const over = Math.min(ja.length, l + len) - Math.max(0, l)
    // little overlap makes any two match by chance
    if (over < least) continue
    const v = c[k] / Math.sqrt(over)
    const near = tops.find((t) => Math.abs(lag(t.k) - l) < 30)
    if (near) {
      if (v > near.v) Object.assign(near, { k, v })
    } else if (tops.length < 4) tops.push({ k, v })
    else {
      const low = tops.reduce((p, q) => (q.v < p.v ? q : p))
      if (v > low.v) Object.assign(low, { k, v })
    }
  }
  tops.sort((p, q) => q.v - p.v)
  let best = nowhere
  for (const t of tops.slice(0, 3)) {
    const r = await follow(a, b, (lag(t.k) - from) / STEPS, (from + len / 2) / STEPS)
    if (r.heard && (!best.heard || r.matched / r.tried > best.matched / best.tried)) best = r
    if (best.heard && best.matched >= best.tried * 0.7) break
  }
  return best
}

/** From a rough offset that holds at `middle` (seconds into b): the exact one at moments outwards from there, and the line through them. */
async function follow(a: { file: string; loud: Loudness }, b: { file: string; loud: Loudness }, rough: number, middle: number): Promise<LinedUp> {
  const lo = Math.max(0, -rough)
  const hi = Math.min(b.loud.seconds, a.loud.seconds - rough) - SPOT.seconds
  const wide = Math.max(0, hi - lo)
  const spots: number[] = []
  for (let i = 0; i < SPOT.count; i++) {
    // the loudest few seconds of each part: silence matches nothing
    const p0 = lo + (wide * i) / SPOT.count
    const p1 = lo + (wide * (i + 1)) / SPOT.count
    let at = p0
    let most = -Infinity
    for (let t = p0; t <= p1; t += 1) {
      let s = 0
      for (let k = Math.floor(t * STEPS); k < (t + SPOT.seconds) * STEPS; k += 5) s += Math.max(0, (b.loud.db[k] ?? -90) - b.loud.quiet) + Math.max(0, (a.loud.db[k + Math.round(rough * STEPS)] ?? -90) - a.loud.quiet)
      if (s > most) [most, at] = [s, t]
    }
    spots.push(at)
  }
  const got: Array<{ t: number; offset: number }> = []
  const order = [...new Set(spots)].sort((p, q) => Math.abs(p - middle) - Math.abs(q - middle))
  for (const [k, t] of order.entries()) {
    // nothing in the first few, and there is nothing to find
    if (k === 5 && !got.length) return { offset: 0, drift: 0, heard: false, matched: 0, tried: k }
    // the nearest exact one so far says where to look: the drift between neighbours is far less than the reach
    const near = got.length ? got.reduce((p, q) => (Math.abs(q.t - t) < Math.abs(p.t - t) ? q : p)).offset : rough
    await breathe()
    const r = exact(a.file, b.file, t, near)
    if (r.sharp > SHARP) got.push({ t, offset: r.offset })
  }
  const slopes = got.flatMap((p, i) => got.slice(i + 1).filter((q) => Math.abs(q.t - p.t) > 20).map((q) => (q.offset - p.offset) / (q.t - p.t)))
  const drift = slopes.length >= 3 ? median(slopes) : 0
  const offset = got.length ? median(got.map((g) => g.offset - drift * g.t)) : rough
  // moments that agree on one line: chance peaks fall anywhere in the reach
  const on = got.filter((g) => Math.abs(g.offset - drift * g.t - offset) < 0.012).length
  const small = Math.abs(drift * b.loud.seconds) < 0.01
  return {
    offset: Math.round((small ? median(got.map((g) => g.offset)) || offset : offset) * 10000) / 10000,
    drift: small || Math.abs(drift) > 0.001 ? 0 : Math.round(drift * 1e7) / 1e7,
    heard: Math.abs(drift) <= 0.001 && on >= Math.max(3, order.length * 0.4),
    matched: on,
    tried: order.length,
  }
}
/** A peak this many times the rest of what it was chosen from is the same sound, not chance. */
const SHARP = 7
