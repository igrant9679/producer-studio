// A website as B-roll ("Cut-outs, websites, physics and maths", part 6c): a public page the person typed and said is
// theirs (or one they have the right to show), recorded as a scroll in its own headless Chrome (media/webCapture.ts,
// every request checked by media/webGuard.ts), made a video of the project. Used by a website graphic over footage
// (the 'media.website' job below) and by a scene's "Show a website" visual (ai/produce.ts, inside the assembly). No AI,
// nothing priced: a browser and ffmpeg.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { websiteLabel } from '@producer/core'
import { assetDoc } from '../dto'
import { HttpError } from '../http'
import type { JobContext } from '../jobs/worker'
import { type AssetRow, createAssetFromFile, tmpDir } from '../services/assets'
import { aiScrollChooser } from '../ai/webSections'
import { processAsset } from './process'
import { type CaptureOptions, type Word, WEB_CAPTURE_MAX_SECONDS, captureWebsite } from './webCapture'
import type { GuardOptions } from './webGuard'

export const WEBSITE_JOB = 'media.website'
const WEBSITE_FPS = 30

export interface WebsiteInput {
  workspaceId: string
  projectId: string
  /** The address the person typed. */
  url: string
  /** The person said the page is theirs or one they have the right to show (the route refuses without). */
  confirmed: true
  /** The size it is recorded at (the video's frame, or a graphic's box). */
  width: number
  height: number
  /** How long the scroll runs (seconds). */
  duration: number
  /** The words said over it, seconds from its start: the scroll holds on what they name. */
  words?: Word[]
  /** The space's AI chooses where it stops (a few cents), else code does. */
  ai?: boolean
}

export interface WebsiteHold {
  t: number
  text?: string
  word?: string
}
export interface WebsiteResult {
  asset: ReturnType<typeof assetDoc>
  title: string
  url: string
  /** Where the scroll held, and the narration's word that chose each hold (for "it holds on …"). */
  holds: WebsiteHold[]
  /** Who chose the stops, and why code did when the AI was asked. */
  chosenBy: 'ai' | 'code'
  note?: string
}

/** Tests: a guard of their own (a resolver table, loopback allowed). Never set in production. */
let testGuard: GuardOptions | undefined
export function setWebsiteGuardForTests(g: GuardOptions | undefined) {
  testGuard = g
}
export const websiteGuard = () => testGuard
/** Tests: the capture itself replaced (the route, the job and the assembly tested without Chrome). */
let testCapture: ((o: CaptureOptions) => ReturnType<typeof captureWebsite>) | undefined
export function setWebsiteCaptureForTests(f: typeof testCapture) {
  testCapture = f
}

/** The words a recording was made for, as a key: a scene whose narration changed is recorded again (its holds move). */
export const wordsKey = (words: Word[]) => words.map((w) => `${w.w}@${Math.round(w.start * 10)}`).join(' ').slice(0, 4000)

/**
 * Records the page and makes it a ready video of the project (processed inside the calling job). Throws a plain
 * HttpError when the page can't be shown (refused address, sign-in wall, error page, too slow).
 */
export async function recordWebsite(
  jc: JobContext,
  o: { workspaceId: string; userId: string; projectId: string; url: string; width: number; height: number; duration: number; words: Word[]; ai?: boolean; onProgress?: (f: number, m: string) => void },
): Promise<{ row: AssetRow; title: string; url: string; holds: WebsiteHold[]; chosenBy: 'ai' | 'code'; note?: string }> {
  const why: { note?: string } = {}
  const say = o.onProgress ?? ((f: number, m: string) => jc.progress(f, m))
  const work = tmpDir('website')
  try {
    say(0.01, 'Opening the page')
    const file = path.join(work, `website-${crypto.randomBytes(4).toString('hex')}.mp4`)
    const r = await (testCapture ?? captureWebsite)({
      url: o.url,
      width: 2 * Math.round(o.width / 2),
      height: 2 * Math.round(o.height / 2),
      fps: WEBSITE_FPS,
      duration: Math.min(WEB_CAPTURE_MAX_SECONDS, o.duration),
      words: o.words,
      outFile: file,
      signal: jc.signal,
      onProgress: (f) => say(0.01 + f * 0.84, f < 0.12 ? 'Opening the page' : f < 0.15 && o.ai ? 'Your AI is choosing where it stops' : 'Recording the scroll'),
      ...(testGuard ? { guard: testGuard } : {}),
      ...(o.ai ? { choose: aiScrollChooser(o.workspaceId, why, jc.signal) } : {}),
    })
    jc.check()
    const name = (r.title || websiteLabel(o.url)).replace(/\s+/g, ' ').trim().slice(0, 120)
    const made = await createAssetFromFile({
      workspaceId: o.workspaceId,
      userId: o.userId,
      projectId: o.projectId,
      filePath: file,
      name: `${name} (website)`.slice(0, 200),
      mime: 'video/mp4',
      kind: 'video',
      origin: 'web',
      meta: { website: { url: o.url, page: r.url, title: r.title, confirmed: true, for: wordsKey(o.words), ai: !!o.ai }, jobId: jc.job.id },
    })
    say(0.88, 'Preparing it for the editor')
    const row = await processAsset(made.id, jc)
    return { row, title: r.title, url: r.url, holds: r.keys.slice(1).map((k) => ({ t: k.t, ...(k.text ? { text: k.text } : {}), ...(k.word ? { word: k.word } : {}) })), chosenBy: r.chosenBy, ...(why.note ? { note: why.note } : {}) }
  } finally {
    fs.rm(work, { recursive: true, force: true }, () => undefined)
  }
}

/** The 'media.website' job (a website graphic over footage): the page recorded at the graphic's size and length. */
export async function websiteJob(jc: JobContext): Promise<WebsiteResult> {
  const i = jc.job.input as unknown as WebsiteInput
  if (i.confirmed !== true) throw new HttpError(400, 'invalid', 'Say the page is yours or one you have the right to show first.')
  const r = await recordWebsite(jc, { workspaceId: i.workspaceId, userId: jc.job.userId, projectId: i.projectId, url: i.url, width: i.width, height: i.height, duration: i.duration, words: i.words ?? [], ai: !!i.ai })
  jc.progress(1, 'The website is recorded')
  return { asset: assetDoc(r.row), title: r.title, url: r.url, holds: r.holds, chosenBy: r.chosenBy, ...(r.note ? { note: r.note } : {}) }
}
