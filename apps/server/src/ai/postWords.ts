// Ready to post (roadmap step 8, part 8a). An 'ai.export.post' job: the export's own transcript (made once and kept on
// its file, so chapter times are the export's), split into numbered lines, and one question to the space's AI, from
// text only: three titles each built on a line, a description, chapters by line, hashtags and a caption per platform.
// Code checks the answer (core/postWords.ts checkPostWords) and the words are kept on the export (exports.post), where
// the person edits and copies them, and Publisher reads them in step 12. Nothing is posted here.
import { spokenLanguageNote } from './spokenLanguage'
import { eq } from 'drizzle-orm'
import { CHAPTERS_MIN_SECONDS, POST_LIMITS, POST_PLATFORMS, POST_PLATFORM_NAMES, type PostWords, checkPostWords, noPostWords, shortLines } from '@producer/core'
import * as z from 'zod/v4'
import { ctx } from '../context'
import { exportsTable, projects } from '../db/schema'
import { CancelledError, type JobContext, subContext } from '../jobs/worker'
import { log } from '../log'
import { getProvider } from './provider'
import { ensureTranscript } from './speech'

export interface PostWordsInput {
  workspaceId: string
  exportId: string
  /** "Write them again" with what should change: the person's words, which win over the space's rules. */
  note?: string
}

/** Words of transcript the AI is given at most (about two hours of talk); the rest is left out and the note says so. */
export const POST_MAX_WORDS = 24_000

const Answer = z.object({
  titles: z
    .array(
      z.object({
        text: z.string().max(110).describe('A title for YouTube, at most 100 characters'),
        line: z.number().int().describe('The line it is built on, by its number (L12 is 12)'),
      }),
    )
    .max(5),
  description: z.string().max(4800).describe('The video description, without chapters or hashtags'),
  chapters: z
    .array(z.object({ line: z.number().int().describe('The line the chapter starts at'), title: z.string().max(70).describe('Two to six words') }))
    .max(24)
    .describe('Empty for a video under three minutes'),
  hashtags: z.array(z.string().max(40)).max(12).describe('Without the # sign, most relevant first'),
  captions: z.object({
    tiktok: z.string().max(2000),
    instagram: z.string().max(2000),
    linkedin: z.string().max(2800),
  }),
})

export const POST_SYSTEM = `You write what goes with a finished video when it is posted: titles, a description, chapters, hashtags and a caption for each platform. You get the video's transcript in numbered lines with their times, so everything you write is about what the video really says.

Titles (exactly three, all different, so YouTube can test them against each other):
- each at most ${POST_LIMITS.youtube.title} characters, and give the line it is built on (its number);
- make each a different kind: a clear promise, a question, a surprising fact or number from the video;
- never a number, claim or promise the speaker didn't make: if they say they started something, don't write that they "never stopped"; don't make one thing the cause of another unless they do; no clickbait the video doesn't pay off; no quotes around them.

Description: two or three short paragraphs. The first two lines must stand on their own: they show above "more". Plain sentences, no headings, no chapters, no hashtags, no links you invent.

Chapters: only for a video of ${CHAPTERS_MIN_SECONDS / 60} minutes or more, otherwise none. Name where the topic changes, by the line it starts at: the first at the first line, at least three, each part at least 10 seconds long, two to six words each.

Hashtags: up to ten, the most relevant first, specific to the topic (not #fyp or #viral), without the # sign.

Captions: one each for ${POST_PLATFORMS.filter((p) => p !== 'youtube').map((p) => POST_PLATFORM_NAMES[p]).join(', ')}, without hashtags (they are added after):
- TikTok: one or two short lines that make someone watch;
- Instagram Reels: a strong first line, then two or three short lines;
- LinkedIn: a short professional post of three to five sentences: the point of the video and why it matters to someone's work.

Everywhere, the description and captions too: only what the speaker says, no stronger than they say it. Nothing "started it all", "changed everything" or "led to" something else unless they say so.

Write in the speaker's own voice and language. Every number you write must be one the speaker says.`

const clock = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`

/** The question: the video's name and length, the lines by number with their times, and the person's note. */
export function postPrompt(lines: Array<{ start: number; text: string }>, o: { name: string; duration: number; note?: string }): { prompt: string; shown: number } {
  let words = 0
  let shown = 0
  const out: string[] = []
  for (const [i, l] of lines.entries()) {
    words += l.text.split(/\s+/).length
    if (words > POST_MAX_WORDS) break
    out.push(`L${i} [${clock(l.start)}] ${l.text}`)
    shown++
  }
  const head = `THE VIDEO: “${o.name}”, ${clock(o.duration)} long${o.duration < CHAPTERS_MIN_SECONDS ? ' (no chapters)' : ''}`
  const transcript = `THE TRANSCRIPT (${lines.length} lines${shown < lines.length ? `, the first ${shown} shown` : ''})\n${out.join('\n')}`
  const note = o.note?.trim() ? `\n\nTHE PERSON ASKED FOR THIS TIME (their words win over any rule): ${o.note.trim()}` : ''
  return { prompt: `${head}\n\n${transcript}${note}\n\nWrite the titles, description, chapters, hashtags and captions.`, shown }
}

/** The words for an export (the job's work, also callable inline in tests). Kept on the export. */
export async function writePostWords(jc: JobContext, i: PostWordsInput): Promise<PostWords> {
  const ex = (await ctx().db.select().from(exportsTable).where(eq(exportsTable.id, i.exportId)).limit(1))[0]
  if (!ex) throw new Error('That export no longer exists')
  const name = (await ctx().db.select({ name: projects.name }).from(projects).where(eq(projects.id, ex.projectId)).limit(1))[0]?.name ?? ex.name
  const save = async (w: PostWords) => {
    await ctx().db.update(exportsTable).set({ post: w }).where(eq(exportsTable.id, ex.id))
    return w
  }
  jc.progress(0.02, 'Reading what is said in the export')
  const transcript = await ensureTranscript(ex.assetId, subContext(jc, 0.02, 0.6, 'Transcribing the export'))
  jc.check()
  const lines = shortLines(transcript)
  // nothing written: kept only when there were no words before (writing again doesn't lose the ones there are)
  const none = async (note: string) => {
    const w = noPostWords(note, ex.duration, Date.now())
    return ex.post ? w : save(w)
  }
  if (!lines.length) return none('Nothing is said in this export, so there are no words to write about it.')
  let provider
  try {
    provider = await getProvider(i.workspaceId, 'script', { rules: 'posts' })
    const s = await provider.status()
    if (!s.available) return none(`Writing these needs your AI, and it isn’t available (${s.detail.replace(/\.$/, '')}). Settings → AI.`)
  } catch (err) {
    return none(`Writing these needs your AI, and it isn’t available (${err instanceof Error ? err.message.replace(/\.$/, '') : 'unknown'}). Settings → AI.`)
  }
  jc.progress(0.65, 'Writing the titles and captions')
  const { prompt, shown } = postPrompt(lines, { name, duration: ex.duration, note: i.note })
  try {
    const out = await provider.structured({ system: [POST_SYSTEM, spokenLanguageNote(transcript.language)].filter(Boolean).join('\n\n'), prompt, images: [], schema: Answer, signal: jc.signal, onActivity: () => jc.progress(0.8, 'Writing the titles and captions'), effort: 'low' })
    // chapters and titles only on lines the AI was shown
    const seen = lines.slice(0, shown)
    const w = checkPostWords(seen, out, ex.duration, Date.now(), {
      ...(provider.rulesFollowed ? { rules: provider.rulesFollowed } : {}),
      ...(shown < lines.length ? { note: `The video is long, so your AI read its first ${Math.round(lines[shown - 1].end / 60)} minutes.` } : {}),
    })
    // what is said, whole, for checking numbers (the AI may have seen less)
    w.said = lines.map((l) => l.text).join(' ')
    jc.progress(1, 'Ready to post')
    return await save(w)
  } catch (err) {
    if (jc.signal.aborted || err instanceof CancelledError) throw err
    log.warn('post words: the AI could not write them', { err })
    return none(`Your AI couldn’t write these (${err instanceof Error ? err.message.replace(/\.$/, '').slice(0, 160) : 'it failed'}). Try again in a moment.`)
  }
}

/** The 'ai.export.post' job. */
export async function postWordsJob(jc: JobContext): Promise<{ post: PostWords }> {
  return { post: await writePostWords(jc, jc.job.input as unknown as PostWordsInput) }
}
