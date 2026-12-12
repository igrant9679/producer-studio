// Follow the speaker (roadmap step 7, part 7b): where the person's head is, about twice a second, over parts of a
// recording. The 'media.track' job decodes each part at the cut-out model's small size (ffmpeg seeks to the part, so a
// long recording isn't read whole), runs the model on each frame and keeps the head's place (core/follow.ts
// headFromMask). The browser turns the samples into a camera that follows (followCamera, applyFollow). No new model:
// it is the one the cut-out uses.
import { spawn } from 'node:child_process'
import { type PersonSample, headFromMask } from '@producer/core'
import { ctx } from '../context'
import { HttpError } from '../http'
import { type JobRow, enqueue } from '../jobs/queue'
import { CancelledError, type JobContext } from '../jobs/worker'
import { assertQueueRoom } from '../limits'
import { log } from '../log'
import { type AssetRow, loadAsset, localSource, tmpDir } from '../services/assets'
import { MASK_SHORT_SIDES, builtinMatting, maskModel, maskSize, rawFrames } from './matting'
import { probe } from './process'
import fs from 'node:fs'

export interface TrackRange {
  start: number
  end: number
}

export interface TrackInput {
  workspaceId: string
  assetId: string
  ranges: TrackRange[]
}

/** What one job may ask for: parts, seconds each, seconds in all, and samples at most (the step grows past it). */
export const TRACK_LIMITS = { ranges: 12, rangeSeconds: 180, totalSeconds: 1200, samples: 600, step: 0.5 }

/** Seconds between samples: half a second, or longer so the whole job stays within TRACK_LIMITS.samples. */
export function trackStep(total: number): number {
  return Math.max(TRACK_LIMITS.step, Math.ceil((total / TRACK_LIMITS.samples) * 10) / 10)
}

/** Ranges tidied: inside the file, in order, overlaps merged. */
export function cleanRanges(ranges: TrackRange[], duration: number): TrackRange[] {
  const out: TrackRange[] = []
  for (const r of [...ranges].map((x) => ({ start: Math.max(0, x.start), end: Math.min(duration || x.end, x.end) })).filter((x) => x.end - x.start > 0.05).sort((a, b) => a.start - b.start)) {
    const last = out[out.length - 1]
    if (last && r.start <= last.end) last.end = Math.max(last.end, r.end)
    else out.push({ ...r })
  }
  return out
}

/** Where the recording's file is: a short-lived bucket link (only the parts asked for are read), or a local copy. */
async function inputFor(row: AssetRow, work: string): Promise<string> {
  const s = ctx().storage
  if (!s.localPath && s.presignGet) return s.presignGet(row.sourceKey, { expiresSec: 900 })
  return localSource(row, work)
}

/** The samples for every range, `step` seconds apart from its start up to its end, in source seconds. */
export async function trackPerson(o: { input: () => Promise<string>; width: number; height: number; ranges: TrackRange[]; step: number; signal: AbortSignal; progress?: (f: number) => void }): Promise<PersonSample[]> {
  const model = maskModel()
  const { w, h } = maskSize(o.width, o.height, MASK_SHORT_SIDES[1])
  const bytes = w * h * 3
  const total = o.ranges.reduce((s, r) => s + Math.floor((r.end - r.start) / o.step + 1e-6) + 1, 0)
  const out: PersonSample[] = []
  let done = 0
  for (const r of o.ranges) {
    const input = await o.input()
    const ff = spawn(
      ctx().config.ffmpegPath,
      ['-hide_banner', '-nostdin', '-v', 'error', '-ss', String(r.start), '-t', String(Math.round((r.end - r.start + o.step) * 1000) / 1000), '-i', input, '-map', '0:v:0', '-vf', `fps=${1 / o.step}:start_time=0,scale=${w}:${h}:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    )
    let err = ''
    ff.stderr!.on('data', (d: Buffer) => (err = (err + d.toString()).slice(-400)))
    const stop = () => ff.kill('SIGKILL')
    o.signal.addEventListener('abort', stop, { once: true })
    try {
      let k = 0
      for await (const frame of rawFrames(ff.stdout!, bytes)) {
        if (o.signal.aborted) throw new CancelledError()
        const t = Math.round((r.start + k * o.step) * 1000) / 1000
        k++
        if (t > r.end + 1e-3) break
        out.push({ t, head: headFromMask(await model(frame, w, h), w, h) })
        o.progress?.(Math.min(1, ++done / total))
      }
      if (!k && err) log.warn('track: no frames from a part', { start: r.start, err })
    } finally {
      o.signal.removeEventListener('abort', stop)
      stop()
    }
    if (o.signal.aborted) throw new CancelledError()
  }
  return out
}

/** Start following the person over parts of a video (Make shorts, and an agent's). */
export async function startTrack(a: AssetRow, userId: string, ranges: TrackRange[]): Promise<JobRow> {
  if (ranges.reduce((s, r) => s + r.end - r.start, 0) > TRACK_LIMITS.totalSeconds) throw new HttpError(400, 'invalid', 'At most twenty minutes of a recording can be followed at once')
  if (a.kind !== 'video') throw new HttpError(400, 'invalid', 'Only a video can be followed')
  if (a.status !== 'ready') throw new HttpError(409, 'conflict', 'This recording is still being processed')
  const builtin = builtinMatting()
  if (!builtin.available) throw new HttpError(501, 'server', builtin.why ?? 'The cut-out model isn’t on this server.')
  await assertQueueRoom(a.workspaceId)
  return enqueue('media.track', { workspaceId: a.workspaceId, assetId: a.id, ranges }, { workspaceId: a.workspaceId, userId, projectId: a.projectId, message: `Finding where you are in ${a.name}` })
}

/** The 'media.track' job: `{samples, step}`. */
export async function trackJob(jc: JobContext): Promise<{ samples: PersonSample[]; step: number }> {
  const i = jc.job.input as unknown as TrackInput
  const builtin = builtinMatting()
  if (!builtin.available) throw new HttpError(501, 'server', builtin.why ?? 'The cut-out model isn’t on this server.')
  const row = await loadAsset(i.assetId)
  const work = tmpDir('track')
  try {
    jc.progress(0.01, 'Looking at the recording')
    let width = row.meta?.width
    let height = row.meta?.height
    let duration = row.meta?.duration ?? 0
    if (!width || !height) {
      const info = await probe(await inputFor(row, work), jc.signal)
      width = info.width ?? 1920
      height = info.height ?? 1080
      duration = info.duration ?? duration
    }
    const ranges = cleanRanges(i.ranges, duration)
    const step = trackStep(ranges.reduce((s, r) => s + (r.end - r.start), 0))
    const samples = await trackPerson({
      input: () => inputFor(row, work),
      width,
      height,
      ranges,
      step,
      signal: jc.signal,
      progress: (f) => jc.progress(0.02 + 0.97 * f, 'Finding where you are in the frame'),
    })
    jc.progress(1, 'Done')
    return { samples, step }
  } finally {
    fs.rmSync(work, { recursive: true, force: true })
  }
}
