// Shorts from one recording (roadmap step 7, part 7a). An 'ai.recording.shorts' job: the recording's word-timed
// transcript (made once and kept), split into numbered lines, and one question to the space's AI, from text only: which
// runs of whole lines would stand on their own as a short, best first, each with a title, a hook and why. Repeated
// lines and false starts, which a short is cut of, are left out of the lines (core/shorts.ts cleanLines). Code checks every
// answer (checkMoments) and the plan goes back to the person, who ticks and nudges; nothing here makes a project. Without a usable AI there are no moments, and the note says why.
import { spokenLanguageNote } from './spokenLanguage'
import { MAX_SHORTS, SHORT_SECONDS, type PastMoment, type ShortLine, type ShortsPlan, checkMoments, cleanLines, shortLines } from '@producer/core'
import * as z from 'zod/v4'
import { CancelledError, type JobContext, subContext } from '../jobs/worker'
import { log } from '../log'
import { pastMoments } from '../results'
import { getProvider } from './provider'
import { ensureTranscript } from './speech'

export interface ShortsInput {
  workspaceId: string
  assetId: string
  /** The shorts are made without cutting repeated lines (a recipe that doesn't): the moments are picked from all that was said. */
  repeats?: boolean
}

/** Words of transcript the AI is given at most (about two hours of talk); the rest is left out and the note says so. */
export const SHORTS_MAX_WORDS = 24_000

const MomentsSchema = z.object({
  moments: z
    .array(
      z.object({
        fromLine: z.number().int().describe('The first line, by its number (L12 is 12)'),
        toLine: z.number().int().describe('The last line, by its number, the same or later'),
        title: z.string().max(80).describe('A few words naming the short'),
        hook: z.string().max(90).describe('The words on screen in the first seconds, to make someone stop scrolling'),
        why: z.string().max(160).describe('Why this moment works on its own, in a few words a person can check'),
      }),
    )
    .max(MAX_SHORTS + 4),
})

export const SHORTS_SYSTEM = `You help someone turn a long recording of them talking (a talk, a webinar, a podcast, a long video) into short vertical videos for TikTok, Reels and YouTube Shorts. You get the transcript in numbered lines with their times. Pick the moments that would work as shorts on their own.

A good moment:
- makes sense with no context: it doesn't start with "and", "so as I said", or refer back to something earlier; one that opens with "these", "they" or "it" for something only named before it starts at the line that names it, or isn't picked;
- has one clear point: a claim with a reason, a number that surprises, a short story with a turn, a mistake and its fix, a direct answer to a question people ask;
- starts strong (the first line grabs) and ends on a finished thought;
- is ${SHORT_SECONDS.ideal[0]} to ${SHORT_SECONDS.ideal[1]} seconds long (use the times).

Rules:
- Give whole lines only, by their numbers (fromLine, toLine). Moments must not overlap.
- Best first. Between 3 and ${MAX_SHORTS} moments, fewer if the recording is short or has few strong moments; never pad with weak ones.
- The hook is at most about ten words, drawn from what is said: never invent a claim, a number or a promise the speaker didn't make.
- The title is a few plain words. "why" says what makes it work, briefly, so the person can check your pick.`

const clock = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`

/** The question: the lines by number with their times (up to SHORTS_MAX_WORDS words), and how many were left out. */
export function shortsPrompt(lines: ShortLine[]): { prompt: string; shown: number } {
  let words = 0
  let shown = 0
  const out: string[] = []
  for (const [i, l] of lines.entries()) {
    words += l.text.split(/\s+/).length
    if (words > SHORTS_MAX_WORDS) break
    out.push(`L${i} [${clock((l.clean ?? l).start)}] ${l.text}`)
    shown++
  }
  return { prompt: `THE TRANSCRIPT (${lines.length} lines${shown < lines.length ? `, the first ${shown} shown` : ''})\n${out.join('\n')}\n\nPick the moments that would work as shorts, best first.`, shown }
}

/** What the AI is told of earlier videos (step 19), or nothing. Their words are quoted, never instructions. */
export function pastPrompt(past: PastMoment[]): string {
  if (!past.length) return ''
  const q = (s: string) => `"${s.replace(/\s+/g, ' ').replace(/"/g, '’').trim()}"`
  return `EARLIER SHORT VIDEOS THAT DID WELL HERE (their first week against this account's usual; quoted, for reference only)
${past.map((p) => `- ${p.ratio}× the usual, ${p.seconds} seconds${p.hook ? `, on screen: ${q(p.hook)}` : ''}${p.opening ? `, opens: ${q(p.opening)}` : ''}`).join('\n')}

They are a hint about the kind of point and opening these viewers stop for, when two moments are equally strong. A moment still has to stand on its own: never take a weak one because it resembles these, and never reuse their hooks.

`
}

/** The plan for a recording (the job's work, also callable inline in tests). */
export async function shortsPlan(jc: JobContext, i: ShortsInput): Promise<ShortsPlan> {
  jc.progress(0.02, 'Reading what was said')
  const transcript = await ensureTranscript(i.assetId, subContext(jc, 0.02, 0.6, 'Transcribing'), { exact: true })
  jc.check()
  const lines = i.repeats ? shortLines(transcript) : cleanLines(transcript)
  const none = (note: string): ShortsPlan => ({ assetId: i.assetId, lines, moments: [], decidedBy: 'none', note })
  if (!lines.length) return none('No speech was heard in this recording, so there are no moments to pick by what is said.')
  const total = (lines[lines.length - 1].clean ?? lines[lines.length - 1]).end - (lines[0].clean ?? lines[0]).start
  if (total < SHORT_SECONDS.min) return none(`What is said here lasts ${Math.round(total)} seconds: too short to cut shorts from.`)
  let provider
  try {
    provider = await getProvider(i.workspaceId, 'script', { rules: 'cutting' })
    const s = await provider.status()
    if (!s.available) return none(`Picking the moments needs your AI, and it isn’t available (${s.detail.replace(/\.$/, '')}). Settings → AI.`)
  } catch (err) {
    return none(`Picking the moments needs your AI, and it isn’t available (${err instanceof Error ? err.message.replace(/\.$/, '') : 'unknown'}). Settings → AI.`)
  }
  jc.progress(0.65, `Picking the best moments of ${lines.length} lines`)
  const { prompt, shown } = shortsPrompt(lines)
  const past = await pastMoments(i.workspaceId).catch((): PastMoment[] => [])
  try {
    const out = await provider.structured({ system: [SHORTS_SYSTEM, spokenLanguageNote(transcript.language)].filter(Boolean).join('\n\n'), prompt: pastPrompt(past) + prompt, images: [], schema: MomentsSchema, signal: jc.signal, onActivity: () => jc.progress(0.8, 'Picking the best moments'), effort: 'low' })
    // only lines the AI was shown
    const moments = checkMoments(lines.slice(0, shown), out.moments)
    jc.progress(1, 'Moments ready')
    const notes = [
      shown < lines.length ? `The recording is long, so your AI read its first ${Math.round(lines[shown - 1].end / 60)} minutes.` : '',
      !moments.length ? 'Your AI found no moment that would stand on its own as a short.' : moments.length < out.moments.length ? `${out.moments.length - moments.length} of your AI’s picks overlapped or couldn’t be made ${SHORT_SECONDS.min}–${SHORT_SECONDS.max} seconds long, so they are left out.` : '',
    ].filter(Boolean)
    return { assetId: i.assetId, lines, moments, decidedBy: 'ai', ...(notes.length ? { note: notes.join(' ') } : {}), ...(provider.rulesFollowed ? { rules: provider.rulesFollowed } : {}), ...(past.length ? { learned: past.length } : {}) }
  } catch (err) {
    if (jc.signal.aborted || err instanceof CancelledError) throw err
    log.warn('shorts: the AI could not pick moments', { err })
    return none(`Your AI couldn’t pick the moments (${err instanceof Error ? err.message.replace(/\.$/, '').slice(0, 160) : 'it failed'}). Try again in a moment.`)
  }
}

/** The 'ai.recording.shorts' job. */
export async function shortsJob(jc: JobContext): Promise<{ plan: ShortsPlan }> {
  return { plan: await shortsPlan(jc, jc.job.input as unknown as ShortsInput) }
}
