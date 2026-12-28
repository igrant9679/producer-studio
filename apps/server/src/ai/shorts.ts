// Shorts from one recording (roadmap step 7, part 7a). An 'ai.recording.shorts' job: the recording's word-timed
// transcript (made once and kept), split into numbered lines, and one question to the space's AI, from text only: which
// runs of whole lines would stand on their own as a short, best first, each with a title, a hook and why. Repeated
// lines and false starts, which a short is cut of, are left out of the lines (core/shorts.ts cleanLines). Code checks every
// answer (checkMoments); then the AI reads its titles and hooks again, each beside what is said in its own moment, and what
// isn't said is put right (applyMomentCheck: code decides what may go in). The plan goes back to the person, who ticks and
// nudges; nothing here makes a project. Without a usable AI there are no moments, and the note says why.
import { spokenLanguageNote } from './spokenLanguage'
import { MAX_SHORTS, SHORT_SECONDS, SHORT_WORDS, type PastMoment, type ShortLine, type ShortMoment, type ShortsPlan, applyMomentCheck, askNames, checkMoments, cleanLines, momentCheckParts, respellMoment, shortLines } from '@producer/core'
import * as z from 'zod/v4'
import { CancelledError, type JobContext, subContext } from '../jobs/worker'
import { log } from '../log'
import { pastMoments } from '../results'
import { listNames } from '../services/spaceNames'
import { ClaimsCheck } from './postWords'
import { type AiProvider, getProvider } from './provider'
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
        title: z.string().max(SHORT_WORDS.title).describe('A few words naming the short'),
        hook: z.string().max(SHORT_WORDS.hook).describe('The words on screen in the first seconds, to make someone stop scrolling'),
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
- The title is a few plain words for what is said in the moment, no stronger than it is said. "why" says what makes it work, briefly, so the person can check your pick.`

export const SHORTS_CHECK_SYSTEM = `You check the title and the hook (the words on screen in the first seconds) of short videos before they are made. For each short you get everything that is said in it, then its title and its hook. Someone who sees only that short must find that what they say is true of it.

Go through each title and each hook on its own. For every claim in it, find the speaker's own words in that short that say it, and judge it strictly:
- something they thought, hoped, wanted or nearly did is not something they did or were;
- one thing after another is not one thing because of another: "changed", "led to", "made me", "started it all" need the speaker to say so;
- no more certain, more often or bigger than they say it: "only", "first", "never", "always", "no", "every" only where they say so ("the others are nurses, I'm a doctor" doesn't make them the only doctor);
- no stronger a feeling than they say: "I liked it", "I was interested" or "I was good at it" isn't love, a passion or being hooked. What they say they love is that one thing, not the next thing they mention;
- a background in something, or a time spent in it, is not what they are now;
- a hook that promises or asks something is a claim that this short answers it.

These are fine: the same thing in other words; "she", "I" or a name for the speaker; the well-known full name of an organisation they name; a plain name for what the short is about; anything a rule below asks for.

When a title or hook has a claim that isn't supported, write it again with only that put right: what the speaker does say, about as short, in the same language, still worth stopping for (a title at most ${SHORT_WORDS.title} characters, a hook at most ${SHORT_WORDS.hook}). Add no new claim or number. When all of it is supported, leave its text empty.

Then say of each short, by its number, whether it delivers: does somebody who stopped for its title and hook, as you leave them, get in the short itself what those promise? It doesn't when the answer, the reason, the story's end or the thing named is never said, or only begun. A short that says less than you would like, but what it promises, delivers. Give the reason in a few plain words only when it doesn't.`

/** The second reading's answer: every title and hook, the names in them, and whether each short gives what it promises. */
const ShortsCheck = ClaimsCheck.extend({
  shorts: z
    .array(z.object({ short: z.number().int().describe('Its number (SHORT 1 is 1)'), delivers: z.boolean(), why: z.string().max(200).describe('When it doesn’t: what is promised and never said, in a few words. Otherwise empty') }))
    .max(MAX_SHORTS + 4),
})

/** The second question: each moment's words, then its title and hook by name. */
export function shortsCheckPrompt(lines: ShortLine[], moments: ShortMoment[]): string {
  return `${momentCheckParts(lines, moments).map((m, i) => `SHORT ${i + 1}, everything said in it:\n${m.said}\n\n${m.parts.map((p) => `[${p.part}]\n${p.text}`).join('\n')}`).join('\n\n---\n\n')}\n\nCheck every title and hook, then say of every short whether it delivers.`
}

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

/**
 * The titles and hooks read again beside their moments. Told only to invent nothing, the AI still named shorts for more
 * than was said (the scoring of 27 Dec 2026: "The only engineer on the crew"). When this fails they stay as they were
 * written, and the note says so.
 */
async function checkWords(jc: JobContext, provider: AiProvider, workspaceId: string, lines: ShortLine[], moments: ShortMoment[], language: string | undefined): Promise<{ moments: ShortMoment[]; checked?: ShortsPlan['checked']; names?: string[]; note?: string }> {
  if (!moments.length) return { moments }
  jc.progress(0.88, 'Checking the titles against what is said')
  try {
    const out = await provider.structured({ system: [SHORTS_CHECK_SYSTEM, spokenLanguageNote(language)].filter(Boolean).join('\n\n'), prompt: shortsCheckPrompt(lines, moments), images: [], schema: ShortsCheck, signal: jc.signal, onActivity: () => jc.progress(0.95, 'Checking the titles against what is said'), effort: 'low' })
    const r = applyMomentCheck(lines, moments, out)
    // step 47b: a name the space's list has wrong here is put right; one it doesn't have is asked about
    const { ask, fix } = askNames(out.names, r.moments.flatMap((m) => [m.title, m.hook]), await listNames(workspaceId))
    return { moments: r.moments.map((m) => respellMoment(m, fix)), checked: { fixed: r.fixed }, ...(ask.length ? { names: ask } : {}) }
  } catch (err) {
    if (jc.signal.aborted || err instanceof CancelledError) throw err
    log.warn('shorts: the AI could not check the titles', { err })
    return { moments, note: 'Your AI couldn’t check the titles and hooks against what is said, so read them before you use them.' }
  }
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
    const picked = checkMoments(lines.slice(0, shown), out.moments)
    const { moments, checked, names, note } = await checkWords(jc, provider, i.workspaceId, lines, picked, transcript.language)
    jc.progress(1, 'Moments ready')
    const notes = [
      shown < lines.length ? `The recording is long, so your AI read its first ${Math.round(lines[shown - 1].end / 60)} minutes.` : '',
      !moments.length ? 'Your AI found no moment that would stand on its own as a short.' : moments.length < out.moments.length ? `${out.moments.length - moments.length} of your AI’s picks overlapped or couldn’t be made ${SHORT_SECONDS.min}–${SHORT_SECONDS.max} seconds long, so they are left out.` : '',
      note ?? '',
    ].filter(Boolean)
    return { assetId: i.assetId, lines, moments, decidedBy: 'ai', ...(notes.length ? { note: notes.join(' ') } : {}), ...(provider.rulesFollowed ? { rules: provider.rulesFollowed } : {}), ...(past.length ? { learned: past.length } : {}), ...(checked ? { checked } : {}), ...(names ? { names } : {}) }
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
