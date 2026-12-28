// Ready to post (roadmap step 8, part 8a). An 'ai.export.post' job: the export's own transcript (made once and kept on
// its file, so chapter times are the export's), split into numbered lines, and a question to the space's AI, from
// text only: three titles each built on a line, a description, chapters by line, hashtags and a caption per platform.
// Code checks the answer (core/postWords.ts checkPostWords); then the AI reads its own words again beside the transcript,
// claim by claim, and what the video doesn't say is put right (applyPostCheck: code decides what may go in). The words are kept on the export (exports.post), where
// the person edits and copies them, and Publisher reads them in step 12. Nothing is posted here.
import { spokenLanguageNote } from './spokenLanguage'
import { eq } from 'drizzle-orm'
import { CHAPTERS_MIN_SECONDS, NAMES_ASKED_FOR, POST_LIMITS, POST_PLATFORMS, POST_PLATFORM_NAMES, type PostWords, applyPostCheck, askNames, checkPostWords, noPostWords, postCheckParts, respellPost, shortLines } from '@producer/core'
import * as z from 'zod/v4'
import { ctx } from '../context'
import { exportsTable, projects } from '../db/schema'
import { CancelledError, type JobContext, subContext } from '../jobs/worker'
import { log } from '../log'
import { listNames } from '../services/spaceNames'
import { type AiProvider, getProvider } from './provider'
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

Everywhere, the description and captions too: only what the speaker says, no stronger than they say it. Nothing "started it all", "changed everything" or "led to" something else unless they say so, and what interested them isn't what they loved.

Write in the speaker's own voice and language. Every number you write must be one the speaker says.`

/** A second reading's answer: each part, what it claims, and the part put right (shorts' titles and hooks use it too). */
export const ClaimsCheck = z.object({
  parts: z
    .array(
      z.object({
        part: z.string().describe('The part’s name, exactly as given'),
        claims: z
          .array(
            z.object({
              words: z.string().max(1000).describe('The few words in the part that claim or promise something'),
              said: z.string().max(1000).describe('The speaker’s own few words that say it, copied from the transcript; empty when nobody says it'),
              supported: z.boolean().describe('Whether the speaker says it, at least as strongly'),
            }),
          )
          .max(30),
        text: z.string().max(6000).describe('The whole part put right, when a claim isn’t supported; otherwise empty'),
      }),
    )
    .max(20),
  names: z.array(z.string().max(80)).max(20).describe(`For the parts as they are now, taken together. ${NAMES_ASKED_FOR}`),
})

export const POST_CHECK_SYSTEM = `You check what was written to go with a video before it is posted. You get the video's transcript and each part that was written: titles, a description and captions. Everything a viewer would take as fact, or as a promise of what the video shows, has to be in the transcript.

Go through each part on its own. For every claim in it, find the speaker's own words that say it, and judge it strictly:
- something they thought, hoped, wanted or nearly did is not something they did or were: "I thought I'd be a teacher" doesn't make them a teacher, or say they left teaching;
- one thing after another is not one thing because of another: "led to", "shaped", "sparked", "what X had to do with Y" need the speaker to link the two;
- no more certain, more often or bigger than they say it: "never", "always", "no", "every", "everything", "the thing that" only where they say so ("hardly any" isn't "none");
- no stronger a feeling than they say: "I liked it", "I was interested" or "I was good at it" isn't love, a passion or being hooked. What they say they love is that one thing, not the next thing they mention;
- a title or first line that promises or asks something is a claim that the video answers it. If it doesn't, it isn't supported.

These are fine: the same thing in other words; "she" or a name for the speaker; the well-known full name of an organisation they name; a closing remark that is plainly the writer's own comment and says nothing about the speaker or the facts; anything the person asked for or a rule below asks for.

When a part has a claim that isn't supported, write that whole part again with only that put right: what the speaker does say, as near as you can to the same length, manner and language, still worth clicking. Change nothing else, and add no new claim or number. When all of it is supported, leave its text empty.`

/** The second question: the transcript again, the parts by name, and what the person asked for (theirs to say). */
export function postCheckPrompt(transcript: string, w: Pick<PostWords, 'titles' | 'description' | 'captions'>, note?: string): string {
  const asked = note?.trim() ? `\n\nTHE PERSON ASKED FOR THIS (what they ask for may be in it, said or not): ${note.trim()}` : ''
  return `${transcript}${asked}\n\nWHAT WAS WRITTEN\n${postCheckParts(w).map((p) => `[${p.part}]\n${p.text}`).join('\n\n')}\n\nCheck every part.`
}

const clock = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`

/** The question: the video's name and length, the lines by number with their times, and the person's note. */
export function postPrompt(lines: Array<{ start: number; text: string }>, o: { name: string; duration: number; note?: string }): { prompt: string; shown: number; transcript: string } {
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
  return { prompt: `${head}\n\n${transcript}${note}\n\nWrite the titles, description, chapters, hashtags and captions.`, shown, transcript }
}

/**
 * The words read again beside the transcript, and what the video doesn't say put right. Told only to say what is said,
 * the AI still wrote claims a little stronger (the scoring of 27 Dec 2026: two of twelve); asked for the speaker's own
 * words behind each claim, it has to look. When this fails the words stay as they were written, and the note says so.
 */
async function checkAgain(jc: JobContext, provider: AiProvider, workspaceId: string, w: PostWords, read: string, language: string | undefined, note?: string): Promise<PostWords> {
  if (!postCheckParts(w).length) return w
  jc.progress(0.85, 'Checking them against what is said')
  try {
    const out = await provider.structured({ system: [POST_CHECK_SYSTEM, spokenLanguageNote(language)].filter(Boolean).join('\n\n'), prompt: postCheckPrompt(read, w, note), images: [], schema: ClaimsCheck, signal: jc.signal, onActivity: () => jc.progress(0.95, 'Checking them against what is said'), effort: 'low' })
    const done = applyPostCheck(w, out)
    // step 47b: a name the space's list has wrong here is put right; one it doesn't have is asked about
    const { ask, fix } = askNames(out.names, [...postCheckParts(done).map((p) => p.text), ...done.chapters.map((c) => c.title)], await listNames(workspaceId))
    return { ...respellPost(done, fix), ...(ask.length ? { names: ask } : {}) }
  } catch (err) {
    if (jc.signal.aborted || err instanceof CancelledError) throw err
    log.warn('post words: the AI could not check them', { err })
    return { ...w, note: [w.note, 'Your AI couldn’t check these against the video a second time, so read them before you post.'].filter(Boolean).join(' ') }
  }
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
  const { prompt, shown, transcript: read } = postPrompt(lines, { name, duration: ex.duration, note: i.note })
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
    const checked = await checkAgain(jc, provider, i.workspaceId, w, read, transcript.language, i.note)
    jc.progress(1, 'Ready to post')
    return await save(checked)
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
