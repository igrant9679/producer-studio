// Other languages (roadmap step 11b): the AI's questions are in English, so a recording in another language says which
// it is, and that the words given back (titles, hooks, captions) are to be in it too, not translated into English.
import { languageName } from '@producer/core'

/** A sentence for the AI's question when the recording isn't in English; '' for English or an unknown language. */
export function spokenLanguageNote(language: string | undefined): string {
  const code = (language ?? '').trim().toLowerCase().split(/[-_]/)[0]
  if (!code || code === 'en' || code === 'und' || code === 'auto') return ''
  const name = languageName(code)
  if (!name || name === code) return ''
  return `The recording is in ${name}. Write every word you give back in ${name}, as its speakers would say it; don't translate anything into English.`
}
