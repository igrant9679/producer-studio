// Ready to post, part 8b: the 'ai.export.thumbs' job. For an export: six frames to pick from (the beat map's moments,
// then evenly through), the person cut out of the chosen one by the built-in model (free), two to five words from the
// space's AI that add to the title (a few cents; the person's own words when they gave some), an optional AI picture
// behind (on the space's picture key, priced first), and the three designs drawn by fixed code and checked at the size
// they are seen in a list (render/thumbnail.ts, core/thumbnails.ts). Kept on the export (exports.thumbs, migration v28);
// the pictures are under the export's asset in storage.
import fs from 'node:fs'
import path from 'node:path'
import { and, eq } from 'drizzle-orm'
import {
  type ExportThumbs,
  type Project,
  type ThumbDesign,
  THUMB_DESIGNS,
  THUMB_SIZES,
  cleanThumbWords,
  shortLines,
  thumbFrameTimes,
  thumbShape,
  thumbWordsProblems,
} from '@producer/core'
import * as z from 'zod/v4'
import { ctx } from '../context'
import { assets, exportsTable, projects } from '../db/schema'
import { CancelledError, type JobContext, subContext } from '../jobs/worker'
import { log } from '../log'
import { builtinMatting, cutOutStill } from '../media/matting'
import { ffmpeg } from '../media/proc'
import { probe } from '../media/process'
import { type PersonBox, cleanCutout, drawThumbnails, personBox } from '../render/thumbnail'
import { assetPrefix, loadAsset, localSource, tmpDir } from '../services/assets'
import { getProvider } from './provider'
import { ensureTranscript } from './speech'

export interface ThumbsInput {
  workspaceId: string
  exportId: string
  /** The frame, seconds into the export (else the one used before, else the first moment something is shown). */
  frameAt?: number
  /** The person's own words (else the ones used before, else the AI's). */
  words?: string
  /** Ask the AI for words again. */
  newWords?: boolean
  /** An AI picture behind: make one, keep the one there is, or none (the default keeps what was there). */
  background?: 'make' | 'keep' | 'none'
}

/** Storage keys of a run's pictures. */
export const thumbKeys = (workspaceId: string, assetId: string, madeAt: number) => {
  const base = `${assetPrefix(workspaceId, assetId)}/thumbs`
  return {
    base,
    frame: (i: number) => `${base}/frames/${i}.jpg`,
    design: (d: ThumbDesign) => `${base}/${madeAt}/${d}.jpg`,
    run: `${base}/${madeAt}/`,
    bg: `${base}/bg.png`,
  }
}

const Answer = z.object({ options: z.array(z.object({ words: z.string().max(60).describe('Two to five words') })).max(5) })

export const THUMB_WORDS_SYSTEM = `You write the words on a video's thumbnail: two to five words, big enough to read on a phone at a glance.
- They must add to the title, not repeat it: a result, a tension, a surprise, or the question the video answers.
- Use the speaker's own language and voice. Never a number or claim the speaker doesn't make.
- No hashtags, no emojis, no quotation marks, no full stop.
Give three different options, the best first.`

const clock = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`

/** The question for the words: the title, what is said around the frame, and the start of the video. */
export function thumbWordsPrompt(o: { title: string; lines: Array<{ start: number; end: number; text: string }>; at: number }): string {
  const near = o.lines.filter((l) => l.end >= o.at - 8 && l.start <= o.at + 8).map((l) => `[${clock(l.start)}] ${l.text}`)
  let words = 0
  const start: string[] = []
  for (const l of o.lines) {
    words += l.text.split(/\s+/).length
    if (words > 1500) break
    start.push(l.text)
  }
  return `THE TITLE: “${o.title}”\n\nWHAT IS SAID AT THE THUMBNAIL'S FRAME (${clock(o.at)}):\n${near.join('\n') || '(nothing)'}\n\nTHE VIDEO SAYS (from the start):\n${start.join(' ')}\n\nWrite three options for the thumbnail's words.`
}

/** The brand a picture is drawn in: the project's kit, else the space's; its two colours, fonts, logo and name. */
export async function brandLook(workspaceId: string, doc: Project | undefined, work: string): Promise<{ base: string; accent: string; fonts: { headline: string; body: string }; logo?: Buffer; name: string }> {
  const { getBrandKit } = await import('../services/brand')
  const space = await getBrandKit(workspaceId, undefined, { fallback: true }).catch(() => null)
  const pb = doc?.brand
  const colors = pb?.colors?.length ? pb.colors : (space?.colors ?? [])
  const fonts = pb?.fonts ?? space?.fonts ?? { headline: 'Inter', body: 'Inter' }
  let logo: Buffer | undefined
  const logoId = pb?.logoAssetId ?? space?.logoAssetId
  if (logoId) {
    const lr = (await ctx().db.select().from(assets).where(and(eq(assets.id, logoId), eq(assets.workspaceId, workspaceId))).limit(1))[0]
    if (lr && lr.status === 'ready') logo = await localSource(lr, work).then((f) => fs.readFileSync(f)).catch(() => undefined)
  }
  return {
    base: colors[0] ?? '#1d2433',
    accent: colors[1] ?? colors[0] ?? '#ff5a5f',
    fonts: { headline: fonts.headline || 'Inter', body: fonts.body || 'Inter' },
    ...(logo ? { logo } : {}),
    name: space?.name || pb?.name || '',
  }
}

/** The thumbnails for an export (the job's work, also callable inline in tests). Kept on the export. */
export async function makeThumbnails(jc: JobContext, i: ThumbsInput): Promise<ExportThumbs> {
  const ex = (await ctx().db.select().from(exportsTable).where(eq(exportsTable.id, i.exportId)).limit(1))[0]
  if (!ex) throw new Error('That export no longer exists')
  const proj = (await ctx().db.select({ name: projects.name, doc: projects.doc }).from(projects).where(eq(projects.id, ex.projectId)).limit(1))[0]
  const before = ex.thumbs ?? null
  const row = await loadAsset(ex.assetId)
  const madeAt = Date.now()
  const keys = thumbKeys(ex.workspaceId, ex.assetId, madeAt)
  const work = tmpDir('thumbs')
  const notes: string[] = []
  try {
    jc.progress(0.02, 'Reading the export')
    const src = await localSource(row, work)
    const info = await probe(src, jc.signal)
    const width = info.width ?? row.meta?.width ?? 1920
    const height = info.height ?? row.meta?.height ?? 1080
    const duration = info.duration ?? ex.duration
    const shape = thumbShape(width, height)
    // what is said (for the moments, the words and the numbers check); none is fine
    let lines: ReturnType<typeof shortLines> = []
    try {
      lines = shortLines(await ensureTranscript(ex.assetId, subContext(jc, 0.04, 0.4, 'Reading what is said')))
    } catch (err) {
      if (jc.signal.aborted) throw err
      log.info('thumbnails: no transcript; frames are spaced evenly', { err: err instanceof Error ? err.message : String(err) })
    }
    jc.check()
    const said = lines.map((l) => l.text).join(' ')
    // the frames to pick from: made once per export
    let frames = before?.frames ?? []
    if (!frames.length) {
      jc.progress(0.42, 'Finding the moments for a thumbnail')
      frames = thumbFrameTimes(lines, duration)
      for (const [n, f] of frames.entries()) {
        const file = path.join(work, `frame-${n}.jpg`)
        await ffmpeg(['-v', 'error', '-ss', String(f.at), '-i', src, '-frames:v', '1', '-vf', 'scale=480:-2', '-q:v', '4', file], { signal: jc.signal })
        await ctx().storage.putFile(keys.frame(n), file, 'image/jpeg')
      }
    }
    const firstMoment = frames.find((f) => f.why !== 'Part way through') ?? frames[Math.floor(frames.length / 2)]
    const frameAt = Math.max(0, Math.min(duration - 0.05, i.frameAt ?? before?.frameAt ?? firstMoment?.at ?? duration / 2))
    // the frame, and the person cut out of it
    jc.progress(0.5, 'Cutting you out of the frame')
    const size = THUMB_SIZES[shape]
    let frame: Buffer
    let cutout: Buffer | undefined
    let person: PersonBox | null = null
    const builtin = builtinMatting()
    if (builtin.available) {
      const s = await cutOutStill({ input: src, at: frameAt, width, height, work, signal: jc.signal, long: Math.max(size.width, size.height) })
      frame = s.frame
      const clean = await cleanCutout(s.cutout)
      person = await personBox(clean)
      if (person) cutout = clean
    } else {
      const file = path.join(work, 'frame.jpg')
      await ffmpeg(['-v', 'error', '-ss', String(frameAt), '-i', src, '-frames:v', '1', '-q:v', '2', file], { signal: jc.signal })
      frame = fs.readFileSync(file)
      notes.push(`Producer’s cut-out model isn’t on this server (${builtin.why ?? 'missing'}), so there is no cut-out.`)
    }
    if (builtin.available && !person) notes.push('Nobody was found in this frame, so there is no cut-out. Pick a frame with you in it for the cut-out design.')
    // the words
    const title = ex.post?.titles?.[0]?.text?.trim() || proj?.name || ex.name
    let words = i.words !== undefined ? cleanThumbWords(i.words) : i.newWords ? '' : (before?.words ?? '')
    let wordsBy: ExportThumbs['wordsBy'] = i.words !== undefined ? 'person' : (before?.wordsBy ?? 'title')
    let wordOptions = i.words !== undefined || i.newWords ? [] : (before?.wordOptions ?? [])
    let rules: number | undefined = before?.rules
    if (!words) {
      jc.progress(0.6, 'Writing the words')
      try {
        const provider = await getProvider(i.workspaceId, 'script', { rules: 'posts' })
        const st = await provider.status()
        if (!st.available) throw new Error(st.detail.replace(/\.$/, ''))
        const out = await provider.structured({ system: THUMB_WORDS_SYSTEM, prompt: thumbWordsPrompt({ title, lines, at: frameAt }), images: [], schema: Answer, signal: jc.signal, onActivity: () => jc.progress(0.65, 'Writing the words'), effort: 'low' })
        wordOptions = [...new Set(out.options.map((o) => cleanThumbWords(o.words)).filter(Boolean))].slice(0, 3)
        words = wordOptions.find((w) => !thumbWordsProblems(w, title, said).length) ?? wordOptions[0] ?? ''
        wordsBy = 'ai'
        rules = provider.rulesFollowed || undefined
      } catch (err) {
        if (jc.signal.aborted || err instanceof CancelledError) throw err
        log.warn('thumbnails: the AI could not write the words', { err })
        notes.push(`Your AI couldn’t write the words (${err instanceof Error ? err.message.replace(/\.$/, '').slice(0, 140) : 'it failed'}), so the title’s are used. Change them above.`)
      }
      if (!words) {
        words = cleanThumbWords(title)
        wordsBy = 'title'
      }
    }
    const wordProblems = thumbWordsProblems(words, title, said)
    // the AI picture behind
    const bgWanted = i.background ?? (before?.background ? 'keep' : 'none')
    let bg: Buffer | undefined
    let background: ExportThumbs['background']
    if (bgWanted === 'keep' && before?.background) {
      const file = path.join(work, 'bg.png')
      await ctx().storage.download(keys.bg, file)
      bg = fs.readFileSync(file)
      background = before.background
    } else if (bgWanted === 'make') {
      jc.progress(0.72, 'Making the picture behind you')
      try {
        const { generateImage } = await import('./generate/images')
        const g = await generateImage({
          workspaceId: i.workspaceId,
          prompt: `A background picture for a video thumbnail about: ${title}. The thumbnail's words: ${words}. Bold, simple and high-contrast, with plenty of room for big words. No text, no letters, no logos, no people, no faces.`,
          aspect: shape === 'portrait' ? '9:16' : '16:9',
          outDir: work,
          signal: jc.signal,
        })
        bg = fs.readFileSync(g.file)
        await ctx().storage.putFile(keys.bg, g.file, g.mime)
        background = { provider: g.provider }
      } catch (err) {
        if (jc.signal.aborted || err instanceof CancelledError) throw err
        log.warn('thumbnails: no AI picture', { err })
        notes.push(`The picture behind you couldn’t be made (${err instanceof Error ? err.message.replace(/\.$/, '').slice(0, 160) : 'it failed'}).`)
      }
    }
    // the brand: the project's kit, else the space's, and its logo
    jc.progress(0.8, 'Drawing the three designs')
    const look = await brandLook(i.workspaceId, proj?.doc as Project | undefined, work)
    const designs = THUMB_DESIGNS.filter((d) => d !== 'cutout' || person)
    const drawn = await drawThumbnails({
      shape,
      code: { designs, words, base: look.base, accent: look.accent, person, name: look.name },
      images: { frame, cutout, logo: look.logo, bg },
      fonts: look.fonts,
      signal: jc.signal,
    })
    jc.check()
    for (const d of drawn) {
      const file = path.join(work, `${d.design}.jpg`)
      fs.writeFileSync(file, d.jpg)
      await ctx().storage.putFile(keys.design(d.design), file, 'image/jpeg')
    }
    const t: ExportThumbs = {
      shape,
      width: size.width,
      height: size.height,
      frames,
      frameAt: Math.round(frameAt * 100) / 100,
      words,
      wordOptions,
      wordsBy,
      wordProblems,
      ...(background ? { background } : {}),
      person: !!person,
      designs: drawn.map((d) => ({ design: d.design, check: d.check, bytes: d.jpg.length })),
      ...(notes.length ? { note: notes.join(' ') } : {}),
      ...(wordsBy === 'ai' && rules ? { rules } : {}),
      madeAt,
    }
    await ctx().db.update(exportsTable).set({ thumbs: t }).where(eq(exportsTable.id, ex.id))
    // the last run's designs are no longer shown
    if (before) await ctx().storage.deletePrefix(thumbKeys(ex.workspaceId, ex.assetId, before.madeAt).run).catch(() => undefined)
    jc.progress(1, 'Thumbnails ready')
    return t
  } finally {
    fs.rm(work, { recursive: true, force: true, maxRetries: 3 }, () => undefined)
  }
}

/** The 'ai.export.thumbs' job. */
export async function thumbsJob(jc: JobContext): Promise<{ thumbs: ExportThumbs }> {
  return { thumbs: await makeThumbnails(jc, jc.job.input as unknown as ThumbsInput) }
}
