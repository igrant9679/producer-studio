// Other languages (roadmap step 11b): the AI is told a recording's language when it isn't English.
import { describe, expect, it } from 'vitest'
import { spokenLanguageNote } from '../ai/spokenLanguage'

describe('the recording’s language in the AI’s question', () => {
  it('says the language, and to write in it, for anything but English', () => {
    expect(spokenLanguageNote('de')).toBe('The recording is in German. Write every word you give back in German, as its speakers would say it; don’t translate anything into English.'.replace('don’t', "don't"))
    expect(spokenLanguageNote('pt-BR')).toContain('in Portuguese')
    for (const none of [undefined, '', 'en', 'en-GB', 'und', 'auto', 'zz']) expect(spokenLanguageNote(none)).toBe('')
  })
})
