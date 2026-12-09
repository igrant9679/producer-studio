// A website as B-roll (part 6c), the AI option: the space's AI chooses where the scroll stops, from the page's headings
// and pictures and the narration's words (a few cents; code chooses by default, for free: media/webCapture.ts
// planScroll). The AI only names pairs (a part of the page, the word it belongs to); code turns them into the scroll with
// the same rules as its own choice (only down the page, a move at most every 1.2 s, not in the first or last moments).
import * as z from 'zod/v4'
import { CancelledError } from '../jobs/worker'
import { log } from '../log'
import type { PageSection, ScrollChooser, Word } from '../media/webCapture'
import { getProvider } from './provider'

const PicksSchema = z.object({
  holds: z
    .array(
      z.object({
        section: z.string().describe('the part of the page to stop on: its id, e.g. S4'),
        word: z.string().describe('the narration word it stops on as it is said: its id, e.g. W12'),
      }),
    )
    .max(12)
    .describe('in the order they are said; empty when no part of the page fits what is said'),
})

export const WEB_SECTIONS_SYSTEM =
  'You choose where a recorded scroll through a web page stops, for a narrated video. The page is shown while the narration plays; the scroll stops on a part of the page as the narration says the word it belongs to. Choose only parts that show what is being said at that moment (the same thing named, or plainly about it), never decoration. The scroll only goes down the page, so later stops are further down. Stop at most every few seconds; fewer, apt stops beat many.'

/** The prompt: the page's parts in order down the page, and the narration's words with their times. */
export function webSectionsPrompt(sections: PageSection[], words: Word[], duration: number): string {
  const parts = sections.map((s, i) => `S${i + 1} · ${s.kind} · ${Math.round(s.top)} px down: ${s.text.replace(/\s+/g, ' ').slice(0, 160)}`)
  const said = words.map((w, i) => `W${i + 1} ${w.start.toFixed(1)}s ${w.w}`)
  return `THE PAGE, top to bottom (${parts.length} parts)\n${parts.join('\n')}\n\nTHE NARRATION over the ${duration.toFixed(1)} s clip (each word with when it is said)\n${said.join('\n')}\n\nGive the stops as pairs of a part and a word.`
}

/**
 * The AI's chooser for a capture, in this space (its AI and its rules for graphics). Answers null when the AI isn't
 * available or fails, so code chooses instead (the reason is put in `why`).
 */
export function aiScrollChooser(workspaceId: string, why: { note?: string }, signal?: AbortSignal): ScrollChooser {
  return async ({ sections, words, duration }) => {
    if (!sections.length || !words.length) return null
    try {
      const provider = await getProvider(workspaceId, 'script', { rules: 'graphics' })
      const s = await provider.status()
      if (!s.available) {
        why.note = `your AI isn’t available (${s.detail.replace(/\.$/, '')}), so code chose where it stops`
        return null
      }
      const out = await provider.structured({ system: WEB_SECTIONS_SYSTEM, prompt: webSectionsPrompt(sections.slice(0, 120), words.slice(0, 400), duration), images: [], schema: PicksSchema, signal, effort: 'low' })
      const picks = out.holds.flatMap((h) => {
        const si = Number(/^S(\d+)$/i.exec(h.section.trim())?.[1]) - 1
        const wi = Number(/^W(\d+)$/i.exec(h.word.trim())?.[1]) - 1
        return sections[si] && words[wi] ? [{ section: si, t: words[wi].start, word: words[wi].w }] : []
      })
      return picks
    } catch (err) {
      if (signal?.aborted || err instanceof CancelledError) throw err
      log.warn('website: the AI could not choose the stops; code chose', { err })
      why.note = `your AI couldn’t choose where it stops (${err instanceof Error ? err.message.replace(/\.$/, '').slice(0, 120) : 'it failed'}), so code chose`
      return null
    }
  }
}
