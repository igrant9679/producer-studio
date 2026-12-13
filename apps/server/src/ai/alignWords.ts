// Word times that follow the sound (roadmap step 14, part 14b; plans/roadmap-steps-14-19.md on the reports branch).
// Whisper's word times leave hardly any gaps: the silence after a word is counted as part of it, so a pause can't be
// found and a cut at a word's edge can take a piece of its neighbour. Here every word is placed again, all of them
// together: a word lies on sound, the stretch between two words on quiet, a word lasts about as long as it takes to
// say, and it starts near where Whisper heard it. One pass of dynamic programming over 10 ms steps; no model, a
// second or so for an hour of speech.
import fs from 'node:fs'
import type { Transcript, TranscriptWord } from '@producer/core'

/** Levels are read every 10 ms. */
export const STEP = 0.01

/** A word as Whisper gave it. `endsAt` is where its attention left the word (`-dtw`): right to about a tenth of a
 * second, where `start` and `end` can be half a second out. */
export interface HeardWord extends TranscriptWord {
  endsAt?: number
}

export interface AlignOptions {
  /** How far from where Whisper heard it a word may be put (seconds). */
  reach?: number
}

/** Lets other requests in: an hour of speech is a few seconds of counting. */
const breathe = () => new Promise<void>((done) => setImmediate(done))

/**
 * How much like speech each 10 ms of a 16-bit mono WAV sounds, 0 (as quiet as the room gets) to 1 (as loud as the
 * person speaks), measured against the 20 seconds around it, so a noisy room or a quiet speaker is judged by its own
 * level. Rumble is left out. Read in pieces: a long recording never sits in memory whole.
 */
export async function soundLevels(file: string): Promise<Float32Array> {
  const fd = fs.openSync(file, 'r')
  try {
    const size = fs.fstatSync(fd).size
    const head = Buffer.alloc(Math.min(size, 4096))
    fs.readSync(fd, head, 0, head.length, 0)
    if (head.toString('latin1', 0, 4) !== 'RIFF') throw new Error('not a WAV file')
    let at = 12
    let rate = 0
    let from = 0
    let to = 0
    while (at + 8 <= head.length && !from) {
      const id = head.toString('latin1', at, at + 4)
      const len = head.readUInt32LE(at + 4)
      if (id === 'fmt ') {
        if (head.readUInt16LE(at + 10) !== 1 || head.readUInt16LE(at + 22) !== 16) throw new Error('not 16-bit mono')
        rate = head.readUInt32LE(at + 12)
      }
      if (id === 'data') {
        from = at + 8
        // a file that was streamed out can give no length (0 or 4 GB): the rest of the file is the sound
        to = len ? Math.min(size, from + len) : size
      }
      at += 8 + len + (len & 1)
    }
    if (!rate || !from) throw new Error('no sound in the WAV file')
    const hop = Math.round(rate * STEP)
    const n = Math.floor((to - from) / 2 / hop)
    const power = new Float64Array(n + 2)
    const a = Math.exp((-2 * Math.PI * 100) / rate)
    let x1 = 0
    let y1 = 0
    let z1 = 0
    const perRead = 6000 // steps: a minute at a time
    const buf = Buffer.alloc(perRead * hop * 2)
    for (let k = 0; k < n; k += perRead) {
      const steps = Math.min(perRead, n - k)
      let got = 0
      while (got < steps * hop * 2) {
        const r = fs.readSync(fd, buf, got, steps * hop * 2 - got, from + k * hop * 2 + got)
        if (!r) throw new Error('the WAV file ended early')
        got += r
      }
      for (let j = 0; j < steps; j++) {
        let sum = 0
        for (let i = j * hop; i < (j + 1) * hop; i++) {
          const x = buf.readInt16LE(i * 2) / 32768
          const y = a * (y1 + x - x1)
          const z = a * (z1 + y - y1)
          x1 = x
          y1 = y
          z1 = z
          sum += z * z
        }
        power[k + j + 1] = sum / hop
      }
      await breathe()
    }
    const db = new Float32Array(n)
    // smoothed over the steps beside it: 30 ms, longer than one beat of a low voice
    for (let k = 0; k < n; k++) db[k] = 10 * Math.log10((power[k] + 2 * power[k + 1] + power[k + 2]) / 4 + 1e-10)
    const out = new Float32Array(n)
    const block = Math.round(1 / STEP)
    for (let s = 0; s < n; s += block) {
      const near = db.slice(Math.max(0, s - 10 * block), Math.min(n, s + 11 * block)).sort()
      const low = near[Math.floor(near.length * 0.08)]
      // at least 12 dB between the two: a stretch with nothing but the room isn't stretched into speech
      const high = Math.max(low + 12, near[Math.floor(near.length * 0.92)])
      for (let k = s; k < Math.min(n, s + block); k++) out[k] = Math.min(1, Math.max(0, (db[k] - low) / (high - low)))
      if (s % (block * 120) === 0) await breathe()
    }
    return out
  } finally {
    fs.closeSync(fd)
  }
}

/** Below this a step is quiet enough to lie between words; above it, it is somebody speaking. */
const QUIET = 0.22
/** Between words, a step this loud is a sound of its own. */
const SOUNDING = 0.3
const MAX_WORD = 1.6
/** Whisper's attention moves on to the next word this long before the word is over (measured on twelve recordings). */
const EARLY = 0.08
/** Writing without spaces between words: what Whisper gives as one word is a phrase, so its times are left alone. */
export const NO_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u

/** About how long a word takes to say, before the speaker's own pace (seconds). */
function saying(w: string): number {
  const digits = (w.match(/\d/g) ?? []).length
  const letters = (w.match(/\p{L}/gu) ?? []).length
  return Math.max(0.09, 0.07 + 0.052 * letters + 0.24 * digits)
}

/** The words, each put where the sound says it is. Order and count never change; a word keeps at least 40 ms. */
export async function alignWords(words: readonly HeardWord[], levels: Float32Array, opts: AlignOptions = {}): Promise<TranscriptWord[]> {
  const T = levels.length
  if (!words.length || T < 10) return words.map((w) => ({ w: w.w, start: w.start, end: w.end }))
  const reach = Math.round((opts.reach ?? 0.8) / STEP)
  // what it costs to call a step part of a word, or part of the gap between two
  const wordCost = new Float64Array(T + 1)
  const gapCost = new Float64Array(T + 1)
  for (let k = 0; k < T; k++) {
    wordCost[k + 1] = wordCost[k] + Math.max(0, QUIET - levels[k]) * (1 / QUIET) * 0.1
    gapCost[k + 1] = gapCost[k] + Math.max(0, levels[k] - QUIET) * 0.6
  }
  // words that run into each other still dip where one ends: an edge belongs in the dip, not on a loud step
  const edge = (k: number) => 0.25 * (levels[Math.max(0, k - 1)] + levels[Math.min(T - 1, k)])
  // the speaker's pace: the sound there is, over the time the words should take
  const first = words[0].endsAt !== undefined ? words[0].endsAt - 1 : words[0].start
  const from = Math.min(T - 1, Math.max(0, Math.floor(first / STEP)))
  const to = Math.min(T, Math.ceil((words[words.length - 1].endsAt ?? words[words.length - 1].end) / STEP))
  let loud = 0
  for (let k = from; k < to; k++) if (levels[k] > QUIET) loud++
  const pace = Math.min(3, Math.max(0.5, (loud * STEP) / words.reduce((n, w) => n + saying(w.w), 0)))

  interface Column {
    lo: number
    /** For each end from `lo`: the start that was best. */
    startOf: Int32Array
    /** For each start from `gapLo`: the end of the word before that was best. */
    gapLo: number
    endBefore: Int32Array
  }
  const columns: Column[] = []
  // best cost with the words so far ending at `prevLo + i`
  let prevLo = Math.max(0, from - reach)
  let prev = new Float64Array(1).fill(0)
  for (const [i, w] of words.entries()) {
    if (i % 100 === 99) await breathe()
    const want = saying(w.w) * pace
    const maxLen = Math.round(Math.max(MAX_WORD, 2 * want) / STEP)
    const byEnd = w.endsAt !== undefined
    const anchor = Math.round((byEnd ? w.endsAt! + EARLY : w.start) / STEP)
    const sLo = Math.max(prevLo, Math.min(T - 4, anchor - reach - (byEnd ? Math.round(want / STEP) : 0)))
    const sHi = Math.max(sLo, Math.min(T - 4, anchor + reach))
    // the gap: the cheapest way to have the words before finished and to be at step s
    const gap = new Float64Array(sHi - sLo + 1)
    const endBefore = new Int32Array(sHi - sLo + 1)
    let best = Infinity
    let bestEnd = prevLo
    for (let k = prevLo; k <= sHi; k++) {
      const i = k - prevLo
      if (i < prev.length && prev[i] - gapCost[k] < best) {
        best = prev[i] - gapCost[k]
        bestEnd = k
      }
      if (k >= sLo) {
        gap[k - sLo] = best + gapCost[k]
        endBefore[k - sLo] = bestEnd
      }
    }
    const eLo = sLo + 4
    const eHi = Math.min(T, sHi + maxLen)
    const cost = new Float64Array(eHi - eLo + 1).fill(Infinity)
    const startOf = new Int32Array(eHi - eLo + 1).fill(sLo)
    // how unlike the word each length is
    const lenCost = new Float64Array(maxLen + 1)
    for (let d = 1; d <= maxLen; d++) {
      const r = Math.log((d * STEP) / want)
      lenCost[d] = (r > 0 ? 1.1 : 1.6) * r * r
    }
    // and how far from where it was heard
    const away = (k: number) => (byEnd ? 4 : 2.2) * Math.max(0, Math.abs(k - anchor) * STEP - 0.08)
    for (let s = sLo; s <= sHi; s++) {
      const base = gap[s - sLo] - wordCost[s] + edge(s) + (byEnd ? 0 : away(s))
      if (!Number.isFinite(base)) continue
      const last = Math.min(T, s + maxLen)
      for (let e = s + 4; e <= last; e++) {
        const c = base + wordCost[e] + lenCost[e - s] + edge(e) + (byEnd ? away(e) : 0)
        if (c < cost[e - eLo]) {
          cost[e - eLo] = c
          startOf[e - eLo] = s
        }
      }
    }
    columns.push({ lo: eLo, startOf, gapLo: sLo, endBefore })
    prevLo = eLo
    prev = cost
  }
  // the sound after the last word isn't its gap: another speaker may go on, or music
  let end = prevLo
  for (let i = 0; i < prev.length; i++) if (prev[i] < prev[end - prevLo]) end = prevLo + i
  const out: TranscriptWord[] = new Array(words.length)
  for (let i = words.length - 1; i >= 0; i--) {
    const c = columns[i]
    const start = c.startOf[end - c.lo]
    out[i] = { w: words[i].w, start: Math.round(start * STEP * 1000) / 1000, end: Math.round(end * STEP * 1000) / 1000 }
    end = c.endBefore[start - c.gapLo]
  }
  return out
}

/** A sound between words counts from this long; a click or a lip smack doesn't. */
const SOUND = 0.08

/** Where something is heard between the words and it is no word: runs of sound, joined over dips under 0.15 s. */
export function soundsBetween(words: readonly TranscriptWord[], levels: Float32Array): Array<{ start: number; end: number }> {
  const out: Array<{ start: number; end: number }> = []
  const sec = (k: number) => Math.round(k * STEP * 1000) / 1000
  const look = (from: number, to: number) => {
    // the last of a word's sound fades out past its end: that is the word, not another sound
    const a = Math.round(from / STEP)
    const b = Math.min(levels.length, Math.round(to / STEP))
    let open = -1
    let last = -1
    const close = () => {
      if (open >= 0 && (last + 1 - open) * STEP >= SOUND) out.push({ start: sec(open), end: sec(last + 1) })
      open = -1
    }
    for (let k = Math.max(0, a); k < b; k++) {
      if (levels[k] > SOUNDING) {
        if (open < 0) open = k
        last = k
      } else if (open >= 0 && (k - last) * STEP > 0.15) close()
    }
    close()
  }
  let at = 0
  for (const w of words) {
    look(at, w.start)
    at = Math.max(at, w.end)
  }
  look(at, levels.length * STEP)
  return out
}

const bare = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}']+/gu, '')

/**
 * A transcript's own words (with whatever was corrected in them, its lines and speakers) at the times a new hearing of
 * the same recording gives. A word the new hearing has differently goes between its neighbours, as long as it is.
 */
export function wordsAtTimes(tr: Transcript, fresh: Transcript): Transcript {
  const old = tr.segments.flatMap((s) => s.words)
  const now = fresh.segments.flatMap((s) => s.words)
  if (!old.length || !now.length) return tr
  const a = old.map((w) => bare(w.w))
  const b = now.map((w) => bare(w.w))
  const at: Array<TranscriptWord | undefined> = new Array(old.length)
  let j = 0
  for (let i = 0; i < old.length && j < now.length; ) {
    if (a[i] === b[j]) {
      at[i++] = now[j++]
      continue
    }
    // the nearest place the two agree again
    let step: [number, number] | undefined
    for (let n = 1; n <= 24 && !step; n++)
      for (let x = 0; x <= n; x++)
        if (a[i + x] !== undefined && a[i + x] === b[j + n - x] && a[i + x]) {
          step = [x, n - x]
          break
        }
    i += step?.[0] ?? 1
    j += step?.[1] ?? 1
  }
  const matched = at.filter(Boolean).length
  // another recording, or a transcript rewritten by hand: its own times are the better guess
  if (matched < old.length * 0.6) return tr
  const end = Math.max(now[now.length - 1].end, old[old.length - 1].end)
  const words: TranscriptWord[] = new Array(old.length)
  for (let i = 0; i < old.length; i++) {
    const m = at[i]
    if (m) {
      words[i] = { w: old[i].w, start: m.start, end: m.end }
      continue
    }
    let to = i
    while (to < old.length && !at[to]) to++
    const from = i ? words[i - 1].end : Math.min(old[0].start, at[to]?.start ?? 0)
    const until = Math.max(from, to < old.length ? at[to]!.start : end)
    const total = old.slice(i, to).reduce((n, w) => n + saying(w.w), 0)
    let t = from
    for (let k = i; k < to; k++) {
      const len = Math.min(saying(old[k].w), ((until - from) * saying(old[k].w)) / total)
      words[k] = { w: old[k].w, start: Math.round(t * 1000) / 1000, end: Math.round((t + len) * 1000) / 1000 }
      t += len
    }
    i = to - 1
  }
  let n = 0
  return {
    ...tr,
    sounds: fresh.sounds ?? [],
    segments: tr.segments.map((s) => {
      const ws = words.slice(n, (n += s.words.length))
      return ws.length ? { ...s, start: ws[0].start, end: ws[ws.length - 1].end, words: ws } : s
    }),
  }
}

/** The transcript with the times Whisper gave, and nothing of how they were found. */
export const asHeard = (tr: Transcript): Transcript => ({ ...tr, segments: tr.segments.map((s) => ({ ...s, words: s.words.map(({ w, start, end }) => ({ w, start, end })) })) })

/** A transcript whose words (and the lines they make up) follow the sound. */
export async function alignTranscript(tr: Transcript, levels: Float32Array): Promise<Transcript> {
  if (tr.segments.some((s) => NO_SPACES.test(s.text))) {
    const plain = asHeard(tr)
    return { ...plain, sounds: soundsBetween(plain.segments.flatMap((s) => s.words), levels) }
  }
  const all = await alignWords(tr.segments.flatMap((s) => s.words), levels)
  let at = 0
  return {
    ...tr,
    sounds: soundsBetween(all, levels),
    segments: tr.segments.map((s) => {
      const words = all.slice(at, (at += s.words.length))
      return words.length ? { ...s, start: words[0].start, end: words[words.length - 1].end, words } : s
    }),
  }
}
