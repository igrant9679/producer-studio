// A picture the browser gave back empty.
//
// Once in a dozen or so whole exports on a small Linux machine, the first picture Chrome took of a page was the page
// with nothing on it: no footage and no caption, only black (27 Dec 2026; frame 0 of 378, the rest right). The page had
// everything in place, so there is nothing to wait for; what can be done is to look. HyperFrames gives each worker's
// page a run of frames, so only the first frame of each run can be that picture, and those few are quick to read.
import fs from 'node:fs'
import { fewThreads, ffmpeg } from '../media/proc'

/** Small enough to read at once, large enough that a line of captions still shows. */
const W = 64
const H = 36
/** One colour, give or take the encoder's noise. */
const FLAT = 10
/** A picture with something in it: more than the second frame of a fade from black has. */
const FULL = 40

/** The first frame each page draws: HyperFrames shares the frames out in equal runs, one to a worker. */
export function pageStarts(frames: number, workers = 1): number[] {
  const each = Math.ceil(frames / Math.max(1, workers))
  const starts: number[] = []
  for (let at = 0; at < frames; at += each) starts.push(at)
  return starts
}

const spread = (b: Uint8Array) => {
  let lo = 255
  let hi = 0
  for (const v of b) {
    if (v < lo) lo = v
    if (v > hi) hi = v
  }
  return hi - lo
}

/** How much there is in each of `count` frames from frame `first`: the span from the darkest place to the lightest. */
export async function frameSpreads(file: string, first: number, count: number, fps: number, signal?: AbortSignal): Promise<number[]> {
  const raw = `${file}.look-${first}.gray`
  try {
    const seek = first > 0 ? ['-ss', ((first - 0.25) / fps).toFixed(6)] : []
    await ffmpeg(fewThreads([...seek, '-i', file, '-frames:v', String(count), '-an', '-vf', `scale=${W}:${H}:flags=area:out_range=pc,format=gray`, '-f', 'rawvideo', raw]), { signal })
    const all = fs.readFileSync(raw)
    return Array.from({ length: Math.floor(all.length / (W * H)) }, (_, i) => spread(all.subarray(i * W * H, (i + 1) * W * H)))
  } finally {
    fs.rmSync(raw, { force: true })
  }
}

/** Whether the frame at `at` is one flat colour between frames that aren't. */
export const aloneAndFlat = (spreads: number[], at: number): boolean =>
  spreads[at] <= FLAT && spreads[at + 1] > FULL && (at === 0 || spreads[at - 1] > FULL)

export const isFlat = (s: number | undefined): boolean => s !== undefined && s <= FLAT

/** The frames among `starts` that may be empty pictures. A video can hold such a frame itself: the caller finds out. */
export async function blankFrames(file: string, starts: number[], fps: number, signal?: AbortSignal): Promise<number[]> {
  const found: number[] = []
  for (const at of starts) {
    const first = Math.max(0, at - 1)
    if (aloneAndFlat(await frameSpreads(file, first, at - first + 2, fps, signal), at - first)) found.push(at)
  }
  return found
}

/** Whether a PNG the browser drew has nothing in it: every pixel the same, see-through or not. */
export async function emptyPicture(file: string, signal?: AbortSignal): Promise<boolean> {
  const raw = `${file}.look`
  try {
    await ffmpeg(fewThreads(['-i', file, '-frames:v', '1', '-pix_fmt', 'rgba', '-f', 'rawvideo', raw]), { signal })
    const b = fs.readFileSync(raw)
    // every pixel equals the one before it
    return b.length <= 4 || b.subarray(4).equals(b.subarray(0, b.length - 4))
  } finally {
    fs.rmSync(raw, { force: true })
  }
}
