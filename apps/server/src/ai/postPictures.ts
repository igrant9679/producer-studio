// Pictures to post (roadmap step 24): the 'ai.export.pictures' job. Two kinds of work on one export:
//  - 'suggest': every line said (the export's own transcript), six frames to pick from (as the thumbnails offer), and
//    one question to the space's AI, from text only: the lines that stand alone as quotes, and a carousel (a cover and
//    two to six points, each a short heading on a line it points at). The AI names lines by number, so every quote is
//    the line as it was said. Without an AI, code offers lines that could stand alone and no carousel.
//  - 'draw': one set (a quote card or a carousel) drawn in each size asked for, in the brand's colours and fonts, by
//    fixed code (render/postPictures.ts), each picture checked at the width a post has in a phone's feed.
// Kept on the export (exports.pictures, migration v38); the pictures are under the export's asset in storage.
import fs from 'node:fs'
import path from 'node:path'
import { eq } from 'drizzle-orm'
import {
  CAROUSEL,
  KIND_SIZES,
  PICTURE_SETS_MAX,
  QUOTES_OFFERED,
  type PictureLine,
  type PictureSet,
  type PictureSize,
  type PictureSpec,
  type PostPictures,
  type Project,
  pictureCaption,
  planFromAnswer,
  quotableLines,
  shortLines,
  specProblems,
  thumbFrameTimes,
} from '@producer/core'
import * as z from 'zod/v4'
import { ctx } from '../context'
import { exportsTable, projects } from '../db/schema'
import { HttpError } from '../http'
import { CancelledError, type JobContext, subContext } from '../jobs/worker'
import { log } from '../log'
import { ffmpeg } from '../media/proc'
import { probe } from '../media/process'
import { drawPictures, slidesOf } from '../render/postPictures'
import { assetPrefix, loadAsset, localSource, tmpDir } from '../services/assets'
import { getProvider } from './provider'
import { ensureTranscript } from './speech'
import { spokenLanguageNote } from './spokenLanguage'
import { brandLook } from './thumbnails'

export type PicturesInput =
  | { workspaceId: string; exportId: string; action: 'suggest' }
  | { workspaceId: string; exportId: string; action: 'draw'; spec: PictureSpec; setId: string }

/** Storage keys: the frames offered (per suggestion run), and each set's pictures (per drawing). */
export const pictureKeys = (workspaceId: string, assetId: string) => {
  const base = `${assetPrefix(workspaceId, assetId)}/pictures`
  return {
    base,
    frame: (madeAt: number, i: number) => `${base}/frames/${madeAt}/${i}.jpg`,
    frames: (madeAt: number) => `${base}/frames/${madeAt}/`,
    picture: (setId: string, madeAt: number, size: PictureSize, slide: number) => `${base}/sets/${setId}/${madeAt}/${size}-${slide}.jpg`,
    set: (setId: string) => `${base}/sets/${setId}/`,
    run: (setId: string, madeAt: number) => `${base}/sets/${setId}/${madeAt}/`,
  }
}

/** Lines of transcript the AI is given at most (about an hour of talk). */
export const PICTURES_MAX_LINES = 600

const Answer = z.object({
  quotes: z.array(z.object({ line: z.number().int().describe('The number of a line that stands alone as a quote') })).max(QUOTES_OFFERED + 2),
  carousel: z.object({
    cover: z.string().max(120).describe('The cover: what the carousel gives, in at most eight words'),
    points: z
      .array(z.object({ heading: z.string().max(120).describe('At most seven words'), line: z.number().int().describe('The number of the line it quotes') }))
      .max(CAROUSEL.maxPoints + 2),
  }),
})

export const PICTURES_SYSTEM = `You pick the words for pictures posted about a video: quote cards and one carousel. The words come from the video: you point at its numbered lines, and the lines are shown exactly as they were said.
QUOTES: up to six lines that stand alone, read on their own by someone who hasn't seen the video: a strong opinion, a surprising fact, a clear piece of advice or a memorable phrase. Not a line that needs the one before it ("so that's why…", "and then he…"), not a greeting or a sign-off, not a line that is mostly filler.
CAROUSEL: a cover of at most eight words that says what someone gets from swiping (in the speaker's language and voice, a promise the video keeps), then two to six points in the video's order. Each point is a heading of at most seven words and the number of the one line that backs it. Headings say the point plainly; they never add a number, name or claim the line doesn't make.
No hashtags, no emojis, no quotation marks.`

const clock = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`

/** The question: the title and the numbered lines. */
export function picturesPrompt(title: string, lines: PictureLine[]): string {
  const shown = lines.slice(0, PICTURES_MAX_LINES)
  return `THE VIDEO: “${title}”\n\nWHAT IS SAID (${lines.length} lines${shown.length < lines.length ? `, the first ${shown.length} shown` : ''}):\n${shown.map((l, i) => `${i}. [${clock(l.at)}] ${l.text}`).join('\n')}\n\nPick the quotes and write the carousel.`
}

const exportRow = async (id: string) => {
  const ex = (await ctx().db.select().from(exportsTable).where(eq(exportsTable.id, id)).limit(1))[0]
  if (!ex) throw new HttpError(404, 'not_found', 'That export no longer exists')
  return ex
}

/** Change the export's pictures as they are now (two jobs on one export don't undo each other). */
async function update(exportId: string, fn: (p: PostPictures | null) => PostPictures): Promise<PostPictures> {
  return ctx().db.transaction(async (tx) => {
    const row = (await tx.select({ pictures: exportsTable.pictures }).from(exportsTable).where(eq(exportsTable.id, exportId)).for('update').limit(1))[0]
    if (!row) throw new HttpError(404, 'not_found', 'That export no longer exists')
    const next = fn(row.pictures ?? null)
    await tx.update(exportsTable).set({ pictures: next }).where(eq(exportsTable.id, exportId))
    return next
  })
}

/** The lines, frames and suggestions for an export. Sets already made are kept. */
export async function suggestPictures(jc: JobContext, i: { workspaceId: string; exportId: string }): Promise<PostPictures> {
  const ex = await exportRow(i.exportId)
  const proj = (await ctx().db.select({ name: projects.name }).from(projects).where(eq(projects.id, ex.projectId)).limit(1))[0]
  const title = ex.post?.titles?.[0]?.text?.trim() || proj?.name || ex.name
  const row = await loadAsset(ex.assetId)
  const madeAt = Date.now()
  const keys = pictureKeys(ex.workspaceId, ex.assetId)
  const work = tmpDir('pictures')
  const notes: string[] = []
  try {
    jc.progress(0.02, 'Reading the export')
    const src = await localSource(row, work)
    const info = await probe(src, jc.signal)
    const duration = info.duration ?? ex.duration
    let lines: PictureLine[] = []
    let language: string | undefined
    try {
      const t = await ensureTranscript(ex.assetId, subContext(jc, 0.04, 0.45, 'Reading what is said'))
      language = t.language
      lines = shortLines(t).map((l) => ({ at: Math.round(l.start * 100) / 100, text: l.text.trim() })).filter((l) => l.text)
    } catch (err) {
      if (jc.signal.aborted) throw err
      log.info('pictures: no transcript', { err: err instanceof Error ? err.message : String(err) })
    }
    jc.check()
    // the frames to pick from
    jc.progress(0.5, 'Finding frames')
    const frames = thumbFrameTimes(lines.map((l) => ({ start: l.at, end: l.at + 2, text: l.text })), duration)
    if (info.width) {
      for (const [n, f] of frames.entries()) {
        const file = path.join(work, `frame-${n}.jpg`)
        await ffmpeg(['-v', 'error', '-ss', String(f.at), '-i', src, '-frames:v', '1', '-vf', 'scale=480:-2', '-q:v', '4', file], { signal: jc.signal })
        await ctx().storage.putFile(keys.frame(madeAt, n), file, 'image/jpeg')
      }
    }
    let quotes: PictureLine[] = []
    let plan: PostPictures['plan'] = null
    let suggestedBy: PostPictures['suggestedBy'] = 'code'
    let rules: number | undefined
    if (!lines.length) notes.push('Nothing is said in this export, so there are no lines to quote.')
    else {
      jc.progress(0.6, 'Picking the lines')
      try {
        const provider = await getProvider(i.workspaceId, 'script', { rules: 'posts' })
        const st = await provider.status()
        if (!st.available) throw new Error(st.detail.replace(/\.$/, ''))
        const out = await provider.structured({
          system: [PICTURES_SYSTEM, spokenLanguageNote(language)].filter(Boolean).join('\n\n'),
          prompt: picturesPrompt(title, lines),
          images: [],
          schema: Answer,
          signal: jc.signal,
          onActivity: () => jc.progress(0.7, 'Picking the lines'),
          effort: 'low',
        })
        const shown = Math.min(lines.length, PICTURES_MAX_LINES)
        const seen = new Set<number>()
        for (const q of out.quotes) {
          if (q.line < 0 || q.line >= shown || seen.has(q.line)) continue
          seen.add(q.line)
          quotes.push(lines[q.line])
        }
        quotes = quotes.slice(0, QUOTES_OFFERED)
        plan = planFromAnswer({ cover: out.carousel.cover, points: out.carousel.points.filter((p) => p.line >= 0 && p.line < shown) }, lines)
        suggestedBy = 'ai'
        rules = provider.rulesFollowed || undefined
        if (!plan) notes.push('Your AI didn’t find enough points for a carousel. Write your own below.')
      } catch (err) {
        if (jc.signal.aborted || err instanceof CancelledError) throw err
        log.warn('pictures: the AI could not pick the lines', { err })
        notes.push(`Your AI couldn’t pick the lines (${err instanceof Error ? err.message.replace(/\.$/, '').slice(0, 140) : 'it failed'}), so these are lines that could stand alone, spread through the video.`)
      }
      if (!quotes.length) quotes = quotableLines(lines)
    }
    jc.progress(0.95, 'Keeping them')
    let oldFrames: number | undefined
    const next = await update(ex.id, (p) => {
      oldFrames = p?.madeAt
      return {
        lines,
        frames: info.width ? frames : [],
        quotes,
        plan,
        suggestedBy,
        sets: p?.sets ?? [],
        ...(notes.length ? { note: notes.join(' ') } : {}),
        ...(rules ? { rules } : {}),
        madeAt,
      }
    })
    if (oldFrames && oldFrames !== madeAt) await ctx().storage.deletePrefix(keys.frames(oldFrames)).catch(() => undefined)
    jc.progress(1, 'Lines ready')
    return next
  } finally {
    fs.rm(work, { recursive: true, force: true, maxRetries: 3 }, () => undefined)
  }
}

/** Draw one set in each size it asks for; kept on the export (a set with the same id is replaced). */
export async function drawPictureSet(jc: JobContext, i: { workspaceId: string; exportId: string; spec: PictureSpec; setId: string }): Promise<{ pictures: PostPictures; set: PictureSet }> {
  const ex = await exportRow(i.exportId)
  const before = ex.pictures
  if (!before) throw new HttpError(409, 'conflict', 'Find the lines first')
  const proj = (await ctx().db.select({ doc: projects.doc }).from(projects).where(eq(projects.id, ex.projectId)).limit(1))[0]
  const spec = i.spec
  const sizes = spec.sizes.filter((s) => KIND_SIZES[spec.kind].includes(s))
  if (!sizes.length) throw new HttpError(400, 'invalid', 'Choose at least one size')
  const row = await loadAsset(ex.assetId)
  const keys = pictureKeys(ex.workspaceId, ex.assetId)
  const madeAt = Date.now()
  const work = tmpDir('pictures')
  try {
    let frame: Buffer | undefined
    if (spec.frameAt != null) {
      jc.progress(0.05, 'Taking the frame')
      const src = await localSource(row, work)
      const file = path.join(work, 'frame.jpg')
      const at = Math.max(0, Math.min(ex.duration - 0.05, spec.frameAt))
      await ffmpeg(['-v', 'error', '-ss', String(at), '-i', src, '-frames:v', '1', '-q:v', '2', file], { signal: jc.signal })
      frame = fs.readFileSync(file)
    }
    const look = await brandLook(i.workspaceId, proj?.doc as Project | undefined, work)
    const slides = slidesOf(spec)
    const drawn: PictureSet['sizes'] = []
    for (const [k, size] of sizes.entries()) {
      jc.progress(0.1 + (0.8 * k) / sizes.length, `Drawing the ${size} pictures`)
      const out = await drawPictures({ size, code: { slides, base: look.base, accent: look.accent, name: look.name }, images: { frame, logo: look.logo }, fonts: look.fonts, signal: jc.signal })
      jc.check()
      for (const [n, s] of out.entries()) {
        const file = path.join(work, `${size}-${n}.jpg`)
        fs.writeFileSync(file, s.jpg)
        await ctx().storage.putFile(keys.picture(i.setId, madeAt, size, n), file, 'image/jpeg')
      }
      drawn.push({ size, slides: out.map((s) => ({ bytes: s.jpg.length, check: s.check })) })
    }
    const said = before.lines.map((l) => l.text).join(' ')
    let replaced: PictureSet | undefined
    let dropped: PictureSet[] = []
    let set!: PictureSet
    const pictures = await update(ex.id, (p) => {
      const cur = p ?? before
      replaced = cur.sets.find((s) => s.id === i.setId)
      set = {
        id: i.setId,
        spec: { ...spec, sizes },
        sizes: drawn,
        wordProblems: specProblems(spec, said),
        caption: replaced?.caption && replaced.spec.kind === spec.kind ? replaced.caption : pictureCaption(spec, ex.post?.hashtags),
        madeAt,
        ...(replaced?.sent ? { sent: replaced.sent } : {}),
      }
      let sets = replaced ? cur.sets.map((s) => (s.id === i.setId ? set : s)) : [set, ...cur.sets]
      // too many: the oldest not sent go
      while (sets.length > PICTURE_SETS_MAX) {
        const old = [...sets].reverse().find((s) => !s.sent && s.id !== i.setId)
        if (!old) break
        dropped.push(old)
        sets = sets.filter((s) => s !== old)
      }
      return { ...cur, sets }
    })
    if (replaced) await ctx().storage.deletePrefix(keys.run(replaced.id, replaced.madeAt)).catch(() => undefined)
    for (const d of dropped) await ctx().storage.deletePrefix(keys.set(d.id)).catch(() => undefined)
    dropped = []
    jc.progress(1, 'Pictures ready')
    return { pictures, set }
  } finally {
    fs.rm(work, { recursive: true, force: true, maxRetries: 3 }, () => undefined)
  }
}

/** The 'ai.export.pictures' job. */
export async function picturesJob(jc: JobContext): Promise<{ pictures: PostPictures; set?: PictureSet }> {
  const i = jc.job.input as unknown as PicturesInput
  if (i.action === 'draw') return drawPictureSet(jc, i)
  return { pictures: await suggestPictures(jc, i) }
}
