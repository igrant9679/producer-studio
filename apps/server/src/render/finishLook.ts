// "A finish check", part 3b: the AI's look (job export.look). The export's frames, one every two seconds, laid out
// nine to a contact sheet (ffmpeg's tile filter), go to the space's AI with what is said when and what the code's
// checks already found, and one question: what looks wrong? It answers for what code can't judge (text that can't be
// read over the picture, a word misspelt on screen, a picture that looks broken, a jump in colour between clips), each
// at its second and how sure; core lookFindings turns that into findings, a misspelt word on one title or caption with
// its fix. Asked for per check from the finish check, its price shown first (core lookPrice); counted in Usage like
// every AI call (getProvider meters it).
import { eq } from 'drizzle-orm'
import * as z from 'zod/v4'
import {
  type Finding,
  type LookPlan,
  type LookResult,
  type LookSeen,
  type Project,
  LOOK_COLS,
  LOOK_FRAME,
  LOOK_ROWS,
  checkProject,
  heardWords,
  isAudioFormat,
  lookFindings,
  lookPlan,
} from '@producer/core'
import fs from 'node:fs'
import path from 'node:path'
import type { ScriptImage } from '../ai/provider'
import { requireProvider } from '../ai/provider'
import { ctx } from '../context'
import { exportsTable, jobs } from '../db/schema'
import { HttpError, notFound } from '../http'
import type { JobContext } from '../jobs/worker'
import { ffmpegProgress } from '../media/proc'
import { probe } from '../media/process'
import { loadAsset, localSource, tmpDir } from '../services/assets'
import { hydrateAssets, loadProjectRow } from '../services/projects'
import { requestOf } from './finishCheck'

export const LOOK_JOB = 'export.look' as const

export const LookAnswerSchema = z.object({
  seen: z
    .array(
      z.object({
        at: z.number().describe('Seconds into the video of the frame where it shows, from the times given with each sheet'),
        kind: z.enum(['unreadable', 'spelling', 'picture', 'colour', 'other']).describe('unreadable: text on screen that can’t be read (over a busy or similar-coloured picture, too small, cut off); spelling: a word misspelt on screen; picture: a picture that looks broken (stretched, squashed, upside down, black bars, a garbled or glitched frame); colour: a jarring jump in colour or brightness between two clips; other: anything else plainly wrong'),
        what: z.string().max(300).describe('What is wrong, in one plain sentence for the person who made the video, naming what is on screen'),
        sure: z.boolean().describe('true when it is plainly a fault anyone would see; false when it is only worth a look'),
        wrong: z.string().max(60).optional().describe('spelling only: the word exactly as it shows on screen'),
        right: z.string().max(60).optional().describe('spelling only: the word as it should be spelt'),
      }),
    )
    .max(20)
    .describe('What looks wrong, in time order; empty when nothing does'),
})

export const LOOK_SYSTEM =
  'You check finished videos before they are published. You are shown the video as contact sheets: frames in a grid, left to right then top to bottom, with the second of each frame given beside its sheet. Look the way a viewer would. Report only what plainly looks wrong and what code can’t judge: text that can’t be read, a word misspelt on screen, a picture that looks broken, a jarring jump in colour between clips. Don’t judge taste, style or content, and don’t report what you are told is already found. Most videos have nothing wrong: then answer with an empty list.'

/** The seconds of one sheet, as said beside it. */
export function sheetLabel(i: number, count: number, times: number[]): string {
  const at = times.map((t) => `${Math.round(t * 10) / 10} s`).join(', ')
  return `Sheet ${i + 1} of ${count}, frames at ${at} (left to right, then top to bottom):`
}

/** What the AI is asked: what is said when (in the file's seconds), what the code already found, and the question. */
export function lookPrompt(p: Project, o: { range?: { from: number; to: number }; duration: number; plan: LookPlan; found: Finding[] }): string {
  const off = o.range?.from ?? 0
  // what is said, a line every few seconds, in the file's seconds
  const words = heardWords(p).filter((w) => w.start >= off - 0.05 && w.start < off + o.duration)
  const lines: string[] = []
  let cur: { at: number; words: string[] } | undefined
  for (const w of words) {
    const at = w.start - off
    if (!cur || at - cur.at >= 6 || cur.words.length >= 18) {
      if (cur) lines.push(`${Math.round(cur.at)} s: ${cur.words.join(' ')}`)
      cur = { at, words: [] }
    }
    cur.words.push(w.w)
  }
  if (cur) lines.push(`${Math.round(cur.at)} s: ${cur.words.join(' ')}`)
  const said = lines.length ? lines.slice(0, 400).join('\n') : '(nothing is said)'
  const found = o.found.filter((f) => f.t !== undefined).slice(0, 40)
  const known = found.length ? found.map((f) => `${Math.round(f.t! - off)} s: ${f.what}`).join('\n') : '(nothing)'
  const sheets = o.plan.sheets.length
  return `A finished video, ${Math.round(o.duration)} s long, on ${sheets} contact sheet${sheets === 1 ? '' : 's'}: one frame every ${o.plan.every} s.

What is said, by the second it starts:
${said}

Already found by the code's checks (don't report these again):
${known}

What looks wrong? For each thing: the second of the frame where it shows, its kind, what is wrong in one plain sentence, and whether it is plainly a fault (sure) or only worth a look. For a misspelt word give the word exactly as it shows and as it should be. A word that is a name, a brand or deliberately styled is not misspelt. Report each thing once, at the first frame it shows in.`
}

/** A frame's box for this picture: landscape frames 480 by 270, a tall picture turned round, a square one 360 by 360. */
export function frameBox(width?: number, height?: number): { w: number; h: number } {
  if (!width || !height) return LOOK_FRAME
  const r = width / height
  if (r > 1.1) return LOOK_FRAME
  if (r < 0.9) return { w: LOOK_FRAME.h, h: LOOK_FRAME.w }
  return { w: 360, h: 360 }
}

/** ffmpeg's arguments for the sheets: from the middle of the first frame's step, one frame each step, fitted in its box, nine to a sheet. */
export function sheetArgs(file: string, out: string, plan: LookPlan, box: { w: number; h: number }): string[] {
  const vf = [
    `fps=1/${plan.every}`,
    `scale=${box.w}:${box.h}:force_original_aspect_ratio=decrease`,
    `pad=${box.w}:${box.h}:(ow-iw)/2:(oh-ih)/2:color=0x202020`,
    `tile=${LOOK_COLS}x${LOOK_ROWS}:padding=4:margin=4:color=white`,
  ].join(',')
  return ['-y', '-v', 'error', '-ss', String(plan.every / 2), '-i', file, '-map', '0:v:0', '-vf', vf, '-q:v', '4', path.join(out, 'sheet-%03d.jpg')]
}

/** The contact sheets of a file, as pictures for the AI (in order, each labelled with its frames' seconds). */
export async function contactSheets(file: string, work: string, o: { plan: LookPlan; width?: number; height?: number; duration: number; signal?: AbortSignal; progress?: (f: number) => void }): Promise<ScriptImage[]> {
  const out = path.join(work, 'sheets')
  fs.mkdirSync(out, { recursive: true })
  await ffmpegProgress(sheetArgs(file, out, o.plan, frameBox(o.width, o.height)), o.duration, (f) => o.progress?.(f), { signal: o.signal })
  const files = fs.readdirSync(out).filter((f) => f.endsWith('.jpg')).sort()
  // the file can come out a frame short of the plan at its very end: label each sheet by the plan's seconds
  const sheets = o.plan.sheets.slice(0, files.length)
  return files.slice(0, sheets.length).map((f, i) => ({ label: sheetLabel(i, sheets.length, sheets[i]), mediaType: 'image/jpeg' as const, data: fs.readFileSync(path.join(out, f)).toString('base64') }))
}

/** The 'export.look' job: {exportId}. */
export async function exportLookJob(jc: JobContext): Promise<LookResult> {
  const { exportId } = jc.job.input as { exportId: string }
  const ex = (await ctx().db.select().from(exportsTable).where(eq(exportsTable.id, exportId)).limit(1))[0]
  if (!ex || ex.workspaceId !== jc.job.workspaceId) throw notFound('That export is gone')
  const made = ex.jobId ? (await ctx().db.select({ input: jobs.input }).from(jobs).where(eq(jobs.id, ex.jobId)).limit(1))[0] : undefined
  const request = requestOf(ex, made?.input)
  if (isAudioFormat(request.format)) throw new HttpError(400, 'invalid', 'A sound file has no picture to look at')
  const provider = await requireProvider(ex.workspaceId, 'script', { rules: 'check' })
  const row = await loadProjectRow(ex.projectId)
  const project = await hydrateAssets(row.doc, row.workspaceId)
  const work = tmpDir('finish-look')
  try {
    jc.progress(0.02, 'Reading the export')
    const file = await localSource(await loadAsset(ex.assetId), work)
    jc.check()
    const info = await probe(file, jc.signal)
    if (!info.width) throw new HttpError(400, 'invalid', 'The export has no picture to look at')
    const duration = info.duration ?? 0
    const plan = lookPlan(duration)
    const images = await contactSheets(file, work, { plan, width: info.width, height: info.height, duration, signal: jc.signal, progress: (f) => jc.progress(0.05 + f * 0.3, 'Laying out the frames') })
    jc.check()
    if (!images.length) throw new HttpError(500, 'server', 'No frames could be taken from the export')
    const range = request.range
    const found = checkProject(project, { range })
    jc.progress(0.4, `The AI is looking at ${images.length} sheet${images.length === 1 ? '' : 's'}`)
    let tick = 0
    const answer = await provider.structured({
      system: LOOK_SYSTEM,
      prompt: lookPrompt(project, { range, duration, plan, found }),
      images,
      schema: LookAnswerSchema,
      signal: jc.signal,
      effort: 'low',
      // a long answer is alive, not stalled: creep towards the end while it arrives
      onActivity: () => jc.progress(Math.min(0.95, 0.4 + 0.5 * (1 - 1 / (1 + ++tick / 200))), 'The AI is looking'),
    })
    jc.check()
    const seen = LookAnswerSchema.parse(answer).seen as LookSeen[]
    const frames = plan.sheets.slice(0, images.length).flat().length
    const model = await provider
      .status()
      .then((s) => s.model)
      .catch(() => undefined)
    jc.progress(1, seen.length ? `The AI saw ${seen.length} thing${seen.length === 1 ? '' : 's'}` : 'The AI saw nothing wrong')
    return { exportId: ex.id, findings: lookFindings(project, seen, { range, duration }), frames, sheets: images.length, every: plan.every, ...(model ? { model } : {}), ...(provider.rulesFollowed ? { rules: provider.rulesFollowed } : {}), checkedAt: Date.now() }
  } finally {
    fs.rmSync(work, { recursive: true, force: true })
  }
}

