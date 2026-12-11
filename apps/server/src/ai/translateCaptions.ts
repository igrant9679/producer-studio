// Other languages (roadmap step 11, part 11a): an 'ai.captions.translate' job. A caption track's lines go to the space's
// AI in batches, each line with its id; code checks every line came back (core checkTranslation) and asks once more for
// the ones that didn't. The answer is the translation by line id; the editor makes the new caption track from it, with
// the original's timing (core addTranslatedTrack).
import { TRANSLATE, checkTranslation, languageName, translationBatches, type LineToTranslate } from '@producer/core'
import * as z from 'zod/v4'
import { CancelledError, type JobContext } from '../jobs/worker'
import { getProvider } from './provider'

export const TRANSLATE_CAPTIONS_JOB = 'ai.captions.translate' as const

export interface TranslateCaptionsInput {
  workspaceId: string
  /** The language to translate into (BCP 47). */
  language: string
  /** The language the captions are in, when the track says. */
  from?: string
  lines: LineToTranslate[]
}

export function translateSystem(language: string, from?: string): string {
  const to = `${languageName(language)} (${language})`
  return `You translate video captions${from ? ` from ${languageName(from)}` : ''} into ${to}. Each caption line comes with an id; give back every line, once, with its id, translated. Never merge, split, drop or reorder lines: a line that is half a sentence stays half a sentence, carried on in the next line. Write the way people speak in ${languageName(language)}, as subtitles: short, natural and easy to read at a glance, not word for word. Keep names, brands, product names, numbers and units as they are (write numbers the way ${languageName(language)} does). Don't add anything that wasn't said, and no notes or explanations.`
}

export function translatePrompt(lines: LineToTranslate[]): string {
  return `Translate these caption lines. Give back all ${lines.length}, each with its id.\n\n${lines.map((l) => `${l.id}\t${l.text}`).join('\n')}`
}

const Answer = z.object({ lines: z.array(z.object({ id: z.string(), text: z.string().describe('The line, translated.') })) })

/** The 'ai.captions.translate' job: the translation of each line, by id, and how many it couldn't get. */
export async function translateCaptionsJob(jc: JobContext): Promise<{ language: string; lines: Record<string, string>; missing: number; rules?: number }> {
  const i = jc.job.input as unknown as TranslateCaptionsInput
  const name = languageName(i.language)
  jc.progress(0.03, `Translating into ${name}`)
  const provider = await getProvider(i.workspaceId, 'script', { rules: 'writing' })
  const s = await provider.status()
  if (!s.available) throw new Error(`Translating captions needs your AI, and it isn’t available (${s.detail.replace(/\.$/, '')}). Settings → AI.`)
  const batches = translationBatches(i.lines, TRANSLATE.batch)
  const out: Record<string, string> = {}
  let missing = 0
  const ask = async (lines: LineToTranslate[]) => {
    const a = await provider.structured({ system: translateSystem(i.language, i.from), prompt: translatePrompt(lines), images: [], schema: Answer, signal: jc.signal, effort: 'low' })
    return checkTranslation(lines, a.lines)
  }
  try {
    for (const [k, batch] of batches.entries()) {
      if (jc.signal.aborted) throw new CancelledError()
      jc.progress(0.05 + (0.9 * k) / batches.length, `Translating into ${name} (${Math.min(i.lines.length, (k + 1) * TRANSLATE.batch)} of ${i.lines.length} lines)`)
      const first = await ask(batch)
      for (const [id, t] of first.got) out[id] = t
      if (first.missing.length) {
        // once more for the lines that didn't come back; a line still missing keeps its own words
        const again = await ask(batch.filter((l) => first.missing.includes(l.id)))
        for (const [id, t] of again.got) out[id] = t
        missing += again.missing.length
      }
    }
  } catch (err) {
    if (jc.signal.aborted || err instanceof CancelledError) throw err
    throw new Error(`Your AI couldn’t translate the captions into ${name} (${err instanceof Error ? err.message.replace(/\.$/, '').slice(0, 160) : 'it failed'}). Try again in a moment.`)
  }
  jc.progress(1, `Translated into ${name}`)
  return { language: i.language, lines: out, missing, ...(provider.rulesFollowed ? { rules: provider.rulesFollowed } : {}) }
}
