// Graphics over footage, part 2c (plans/graphics-over-footage.md on the reports branch): a picture over the footage,
// for something the speaker describes that text and shapes can't show. Two jobs, each on the person's yes, because the
// drawing is the one part of graphics over footage that costs real money:
//   - 'ai.recording.picture': the space's AI writes the drawing once (ai/drawn.ts, the same write → fix → look loop as
//     a drawn scene, told the canvas is clear and the video shows through), and one frame of it comes back as a small
//     transparent WebP for the stills. The code stays with the job (dto.ts jobDto leaves it out).
//   - 'ai.recording.picture.render': the code from that job rendered as a transparent video (VP9 with alpha) at the
//     length the graphic is on screen, made a media file of the project, ready for the timeline.
// The AI is the space's animation model (Settings → AI), counted against the space's monthly AI limits like any call.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { brandPalette } from '@producer/core'
import { and, eq } from 'drizzle-orm'
import { ctx } from '../context'
import { jobs } from '../db/schema'
import { assetDoc } from '../dto'
import { HttpError, notFound } from '../http'
import type { JobContext } from '../jobs/worker'
import { type DrawingEnv, renderDrawing, stillOfDrawing } from '../media/drawing'
import { processAsset } from '../media/process'
import { getBrandKit } from '../services/brand'
import { createAssetFromFile, tmpDir } from '../services/assets'
import { savedDrawing } from '../services/spaceGraphics'
import { writeDrawing } from './drawn'
import { requireProvider } from './provider'

export const PICTURE_JOB = 'ai.recording.picture'
export const PICTURE_RENDER_JOB = 'ai.recording.picture.render'

/** A picture is on screen at most this long (a graphic's own limit), and its animation runs at this rate. */
export const PICTURE_MAX_SECONDS = 15
const PICTURE_FPS = 30

export interface RecordingPictureInput {
  workspaceId: string
  projectId: string
  /** What to draw (the beat's description). */
  description: string
  /** The words said while it shows, seconds from when it appears. */
  words: Array<{ w: string; start: number; end?: number }>
  /** How long it is on screen (seconds). */
  duration: number
  /** The size it is drawn at (core pictureSize: its box's shape). */
  size: { width: number; height: number }
}

export interface RecordingPictureRenderInput {
  workspaceId: string
  projectId: string
  /** The 'ai.recording.picture' job whose drawing is rendered. */
  stillJobId?: string
  /** Part 4b: or a picture saved in the space's graphics library (its drawing kept there). */
  savedId?: string
  /** How long the graphic is on screen now (seconds). */
  duration: number
  /** The beat's description, for the media file's name. */
  name?: string
}

/** What the still job keeps: the still the person sees, and (left out of what the editor is sent) the drawing. */
export interface PictureResult {
  still: string
  plan: string
  description: string
  code?: string
  env?: DrawingEnv
}

const clampSeconds = (s: number) => Math.round(Math.min(PICTURE_MAX_SECONDS, Math.max(1.5, s)) * 100) / 100

/** The 'ai.recording.picture' job: the drawing written, and one frame of it as the still. */
export async function recordingPictureJob(jc: JobContext): Promise<PictureResult> {
  const i = jc.job.input as unknown as RecordingPictureInput
  const ai = await requireProvider(i.workspaceId, 'animation', { rules: 'drawings' })
  const pal = brandPalette(await getBrandKit(i.workspaceId))
  const duration = clampSeconds(i.duration)
  const env: DrawingEnv = {
    width: i.size.width,
    height: i.size.height,
    fps: PICTURE_FPS,
    duration,
    words: i.words.filter((w) => w.start >= 0 && w.start <= duration).slice(0, 400),
    palette: { canvas: pal.canvas, accent: pal.accent, ink: pal.ink },
    fonts: { headline: pal.headlineFont, body: pal.bodyFont },
    transparent: true,
  }
  const narration = env.words.map((w) => w.w).join(' ')
  const drawn = await writeDrawing(ai, {
    description: i.description,
    narration: narration || '(the speaker’s words aren’t known)',
    headline: '',
    env,
    overlay: true,
    signal: jc.signal,
    progress: (f, m) => jc.progress(f * 0.92, m),
  })
  jc.check()
  jc.progress(0.94, 'Drawing the still')
  // the still: the drawing complete, before it fades out (the frame the person judges it by)
  const still = await stillOfDrawing(drawn.code, env, duration * 0.82, jc.signal)
  jc.progress(1, 'The still is drawn')
  return { still: `data:image/webp;base64,${still.toString('base64')}`, plan: drawn.plan, description: i.description, code: drawn.code, env }
}

/** A picture's drawing, to render: what it shows, its code and the env it was drawn in. */
type KeptDrawing = { description: string; code: string; env: DrawingEnv }

/** The drawing kept with the job that drew a picture's still (only this space's). */
async function stillPicture(workspaceId: string, jobId: string): Promise<KeptDrawing> {
  const row = (await ctx().db.select().from(jobs).where(and(eq(jobs.id, jobId), eq(jobs.workspaceId, workspaceId), eq(jobs.kind, PICTURE_JOB))).limit(1))[0]
  if (!row) throw notFound('That picture’s drawing is gone: draw its still again')
  const drawn = row.result as PictureResult | null
  if (row.status !== 'done' || !drawn?.code || !drawn.env) throw new HttpError(409, 'invalid', 'That picture’s still isn’t drawn yet')
  return { description: drawn.description, code: drawn.code, env: drawn.env }
}

/** Part 4b: the drawing of a picture saved in the space's graphics library (only this space's). */
async function savedPicture(workspaceId: string, savedId: string): Promise<KeptDrawing> {
  const saved = await savedDrawing(workspaceId, savedId)
  if (!saved) throw notFound('That picture’s drawing wasn’t kept in the library: use it at its own length, or draw a new one')
  return saved
}

/** The 'ai.recording.picture.render' job: the still job's drawing rendered as a transparent video of the project. */
export async function recordingPictureRenderJob(jc: JobContext): Promise<{ asset: ReturnType<typeof assetDoc> }> {
  const i = jc.job.input as unknown as RecordingPictureRenderInput
  const drawn = i.savedId ? await savedPicture(i.workspaceId, i.savedId) : await stillPicture(i.workspaceId, i.stillJobId ?? '')
  const env: DrawingEnv = { ...drawn.env, duration: clampSeconds(i.duration), transparent: true }
  const work = tmpDir('picture')
  try {
    jc.progress(0.02, 'Rendering the animation')
    const file = path.join(work, `picture-${crypto.randomBytes(4).toString('hex')}.webm`)
    await renderDrawing(drawn.code, env, file, { signal: jc.signal, onProgress: (f) => jc.progress(0.02 + f * 0.8, 'Rendering the animation') })
    const name = (i.name || drawn.description || 'Picture').replace(/\s+/g, ' ').trim().slice(0, 80)
    const made = await createAssetFromFile({
      workspaceId: i.workspaceId,
      userId: jc.job.userId,
      projectId: i.projectId,
      filePath: file,
      name: `${name} (drawn)`.slice(0, 200),
      mime: 'video/webm',
      kind: 'video',
      origin: 'ai',
      meta: { generated: { kind: 'drawn', prompt: drawn.description, provider: 'ai', model: 'code', code: drawn.code }, jobId: jc.job.id },
    })
    jc.progress(0.85, 'Preparing it for the editor')
    const ready = await processAsset(made.id, jc)
    jc.progress(1, 'The animation is ready')
    return { asset: assetDoc(ready) }
  } finally {
    fs.rm(work, { recursive: true, force: true }, () => undefined)
  }
}
