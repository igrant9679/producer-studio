// Recording in Producer (roadmap step 10, part 10b): the teleprompter's script. Shared by the server (which has the
// space's AI write one) and the browser (which shows its price first, and scrolls it at the person's pace).
import { estimateCost } from './usage'

/** A written script: the pace it is written for (words a minute), and the lengths it can be asked for (minutes). */
export const PROMPTER_SCRIPT = { wpm: 140, minutes: { min: 0.5, max: 10, start: 1 } }

/** Roughly what writing a script of `minutes` takes, in tokens: the instructions and topic in, the words out (with room). */
export function scriptTokens(minutes: number): { input: number; output: number } {
  const words = Math.max(1, minutes) * PROMPTER_SCRIPT.wpm
  return { input: 900, output: Math.round(words * 1.5) + 200 }
}

/** Roughly what writing a script of `minutes` costs in US dollars on this provider and model (0: no price known). */
export function scriptPrice(provider: string, model: string | undefined, minutes: number): number {
  if (!model) return 0
  const t = scriptTokens(minutes)
  return estimateCost(provider, model, t.input, t.output)
}

/**
 * A script as the prompter shows it: only the words to say. Markdown, stage directions in brackets, headings and list
 * marks taken out, paragraphs kept (one blank line between), spaces tidied.
 */
export function tidyScript(raw: string): string {
  return raw
    .replace(/\r\n?/g, '\n')
    .split(/\n\s*\n/)
    .map((para) =>
      para
        .split('\n')
        .map((l) => l.replace(/^\s*(#{1,6}\s+|[-*•]\s+|\d+[.)]\s+|>\s*)/, ''))
        .join(' ')
        .replace(/\[[^\]]*\]|\([^)]*(pause|beat|smile|laugh|look|gesture|cut to|b-roll|music)[^)]*\)/gi, '')
        .replace(/\*\*|__|\*|`/g, '')
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .filter(Boolean)
    .join('\n\n')
}
