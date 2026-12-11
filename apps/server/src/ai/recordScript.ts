// Recording in Producer (roadmap step 10, part 10b): "Write it for me" for the teleprompter. An 'ai.record.script' job:
// a topic, how long it should take to say, and one question to the space's AI (its writing rules followed) for something
// to say to the camera, in plain spoken sentences, at the prompter's pace. Code checks the length and tidies the text.
import { PROMPTER_SCRIPT, tidyScript } from '@producer/core'
import * as z from 'zod/v4'
import { CancelledError, type JobContext } from '../jobs/worker'
import { getProvider } from './provider'

export const RECORD_SCRIPT_JOB = 'ai.record.script' as const

export interface RecordScriptInput {
  workspaceId: string
  /** What it is about, in the person's words. */
  topic: string
  /** How long it should take to say (minutes). */
  minutes: number
  /** Who it is for, or anything else to keep in mind. */
  note?: string
}

export const RECORD_SCRIPT_SYSTEM = `You write what someone will say to a camera, read from a teleprompter. It is spoken, not read: short sentences, everyday words, one idea at a time, the way the person would say it to one viewer. Open with why it matters to the viewer in the first sentence, not with a greeting or "In this video". End with one clear next step. No headings, no lists, no stage directions, no emojis, nothing in brackets: only the words to say, in short paragraphs. Don't invent facts, numbers, names or quotes the person didn't give; where something specific is needed and you don't know it, say it in general terms.`

/** The question for the AI: the topic, the length in words, and the person's note. */
export function recordScriptPrompt(i: Pick<RecordScriptInput, 'topic' | 'minutes' | 'note'>): string {
  const words = Math.round(i.minutes * PROMPTER_SCRIPT.wpm)
  return [`Topic: ${i.topic.trim()}`, i.note?.trim() ? `Keep in mind: ${i.note.trim()}` : '', `Length: about ${words} words (${i.minutes} minute${i.minutes === 1 ? '' : 's'} at a natural pace). Write the words to say.`].filter(Boolean).join('\n\n')
}

const Answer = z.object({ script: z.string().describe('Only the words to say, in short paragraphs separated by blank lines.') })

/** The 'ai.record.script' job: the script, and the space's rules it followed. */
export async function recordScriptJob(jc: JobContext): Promise<{ script: string; words: number; rules?: number }> {
  const i = jc.job.input as unknown as RecordScriptInput
  jc.progress(0.05, 'Asking your AI')
  const provider = await getProvider(i.workspaceId, 'script', { rules: 'writing' })
  const s = await provider.status()
  if (!s.available) throw new Error(`Writing a script needs your AI, and it isn’t available (${s.detail.replace(/\.$/, '')}). Settings → AI.`)
  try {
    const out = await provider.structured({ system: RECORD_SCRIPT_SYSTEM, prompt: recordScriptPrompt(i), images: [], schema: Answer, signal: jc.signal, onActivity: () => jc.progress(0.5, 'Writing your script'), effort: 'low' })
    const script = tidyScript(out.script)
    if (!script) throw new Error('the answer had no words to say')
    jc.progress(1, 'Script written')
    return { script, words: script.split(/\s+/).filter(Boolean).length, ...(provider.rulesFollowed ? { rules: provider.rulesFollowed } : {}) }
  } catch (err) {
    if (jc.signal.aborted || err instanceof CancelledError) throw err
    throw new Error(`Your AI couldn’t write it (${err instanceof Error ? err.message.replace(/\.$/, '').slice(0, 160) : 'it failed'}). Try again in a moment.`)
  }
}
