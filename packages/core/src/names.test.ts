// Names spelled right (roadmap step 22): what is found, what isn't, and what a change changes.
import { describe, expect, it } from 'vitest'
import { isCommonWord } from './commonWords'
import { createCaptionItem } from './factory'
import { findNames, nameProblem, namesLine, notNames, renameInTranscript, renameWords, soundKey, wordSpot } from './names'
import type { Project, Transcript } from './types'

/** A transcript of one segment per sentence, a word every 0.4 s (a pause of `gap` before a word written as "|"). */
function tr(...sentences: string[]): Transcript {
  let t = 0
  return {
    language: 'en',
    engine: 'test',
    segments: sentences.map((s) => {
      const start = t
      const words: Array<{ w: string; start: number; end: number }> = []
      for (const w of s.split(' ')) {
        if (w === '|') {
          t += 1
          continue
        }
        words.push({ w, start: t, end: t + 0.35 })
        t += 0.4
      }
      return { start, end: t, text: words.map((w) => w.w).join(' '), words }
    }),
  }
}
const list = (...xs: Array<[string, string[]?]>) => xs.map(([right, heardAs = []], i) => ({ id: `n${i}`, right, heardAs }))
const found = (t: Transcript, names: ReturnType<typeof list>) => findNames(t, names, isCommonWord).map((f) => `${f.heard}→${f.right} ${f.how}`)

describe('finding names', () => {
  it('finds a name heard as listed, spelled another way, or sounding alike when it is no everyday word', () => {
    const t = tr('I asked tragedy and then chat GPT about it.', 'We met Christina Kotch and Dahlia Kirshbaum at Goddard.')
    const names = list(['ChatGPT', ['tragedy']], ['Christina Koch'], ['Kirschbaum'])
    expect(found(t, names)).toEqual(['tragedy→ChatGPT listed', 'chat GPT→ChatGPT spelling', 'Christina Kotch→Christina Koch sound', 'Kirshbaum→Kirschbaum sound'])
  })

  it('finds what Whisper made of names it didn’t know (heard on spoken names, 16 Dec 2026)', () => {
    const t = tr('Mogbilly met Jokwin and NIAM at Nuyen.', 'This week I tried Enthropic and MeU Social.')
    const names = list(['Moghbeli'], ['Joaquin'], ['Niamh'], ['Nguyen'], ['Anthropic'], ['MeYouSocial'], ['Perplexity'])
    expect(found(t, names).map((x) => x.split('→')[1])).toEqual(['Moghbeli sound', 'Joaquin sound', 'Niamh sound', 'Nguyen sound', 'Anthropic sound', 'MeYouSocial sound'])
    // a sound said twice with a vowel between counts twice; small numbers are read as words
    expect(found(tr('We tried Superbase and 11 labs.'), list(['Supabase'], ['ElevenLabs']))).toEqual(['Superbase→Supabase sound', '11 labs→ElevenLabs spelling'])
    // two sounds off and spelled far from it: not offered
    expect(found(tr('at hypervelocity'), names)).toEqual([])
  })

  it('never offers an everyday word by sound alone ("cloud" for Claude) until it is listed', () => {
    const t = tr('We keep it all in the cloud.')
    expect(found(t, list(['Claude']))).toEqual([])
    expect(found(t, list(['Claude', ['cloud']]))).toEqual(['cloud→Claude listed'])
  })

  it('leaves a name spelled right alone, and keeps the punctuation around a change', () => {
    const t = tr('ChatGPT said, "tragedy!"')
    const f = findNames(t, list(['ChatGPT', ['tragedy']]), isCommonWord)
    expect(f.map((x) => x.heard)).toEqual(['tragedy'])
    expect(renameInTranscript(t, f).segments[0].text).toBe('ChatGPT said, "ChatGPT!"')
  })

  it('a name is said in one go: never across a pause, never a stretch of everyday words that only sound near it', () => {
    expect(found(tr('chat | GPT'), list(['ChatGPT']))).toEqual([])
    expect(found(tr('chat GPT'), list(['ChatGPT']))).toEqual(['chat GPT→ChatGPT spelling'])
    expect(found(tr('the price is open for all'), list(['OpusClip']))).toEqual([])
    // a name already right isn't offered again with the word after it
    expect(found(tr('We asked ChatGPT today'), list(['ChatGPT']))).toEqual([])
  })

  it('what the person set aside is not offered again', () => {
    const t = tr('tragedy struck when tragedy came up')
    const names = list(['ChatGPT', ['tragedy']])
    const f = findNames(t, names, isCommonWord)
    expect(f).toHaveLength(2)
    expect(findNames(notNames(t, [f[0]]), names, isCommonWord).map((x) => x.start)).toEqual([f[1].start])
  })

  it('sound keys hear consonants, not spelling', () => {
    expect(soundKey('Kirschbaum')).toBe(soundKey('Kirshbaum'))
    expect(soundKey('Leepson')).toBe(soundKey('Lepson'))
    expect(soundKey('Philips')).toBe(soundKey('Filips'))
    expect(soundKey('Koch')).not.toBe(soundKey('Cook'))
  })
})

describe('changing them', () => {
  it('a name of more words than were heard spreads over the same time', () => {
    const t = tr('try producer studios today')
    const [f] = findNames(t, list(['Producer Studio', ['producer studios']]), isCommonWord)
    const out = renameInTranscript(t, [f])
    expect(out.segments[0].words.map((w) => w.w)).toEqual(['try', 'Producer', 'Studio', 'today'])
    const one = renameInTranscript(tr('we use Me You Social daily'), [{ seg: 0, from: 2, to: 4, right: 'MeYouSocial' }])
    expect(one.segments[0].words.map((w) => [w.w, w.start, w.end])).toEqual([
      ['we', 0, 0.35],
      ['use', 0.4, 0.75],
      ['MeYouSocial', 0.8, 1.95],
      ['daily', 2, 2.35],
    ])
  })

  it('captions made from the transcript change with it; the rest of the project does not', () => {
    const t = tr('I asked tragedy about it')
    const cap = createCaptionItem(10, 2, 'I asked tragedy about it', t.segments[0].words.map((w) => ({ ...w })))
    const p = {
      tracks: [
        { id: 'v', kind: 'video', name: 'Video', items: [{ id: 'clip', type: 'video', assetId: 'a', start: 10, duration: 5, in: 0, out: 5, speed: 1 }] },
        { id: 'c', kind: 'caption', name: 'Captions', items: [cap] },
        { id: 't', kind: 'text', name: 'Text', items: [] },
      ],
      assets: { a: { id: 'a', kind: 'video', name: 'a.mp4', duration: 5, transcript: t } },
    } as unknown as Project
    const at = wordSpot(t, 0.8)!
    const out = renameWords(p, 'a', [{ seg: at.seg, from: at.i, to: at.i, right: 'ChatGPT' }])
    const c = out.tracks[1].items[0] as typeof cap
    expect(c.text).toBe('I asked ChatGPT about it')
    expect(c.words?.map((w) => w.w)).toEqual(['I', 'asked', 'ChatGPT', 'about', 'it'])
    expect(out.assets.a.transcript!.segments[0].text).toBe('I asked ChatGPT about it')
    expect(out.tracks[0]).toBe(p.tracks[0])
    expect(out.tracks[2]).toBe(p.tracks[2])
  })

  it('a name split over two captions goes whole into the first; a caption left with no words goes', () => {
    const t = tr('showed me Me You Social.')
    const w = t.segments[0].words
    const a = createCaptionItem(0, 1.2, 'showed me Me', w.slice(0, 3).map((x) => ({ ...x })))
    const b = createCaptionItem(1.2, 0.8, 'You Social.', w.slice(3).map((x) => ({ ...x, start: x.start - 1.2, end: x.end - 1.2 })))
    const p = {
      tracks: [
        { id: 'v', kind: 'audio', name: 'Audio', items: [{ id: 'clip', type: 'audio', assetId: 'a', start: 0, duration: 3, in: 0, out: 3, speed: 1 }] },
        { id: 'c', kind: 'caption', name: 'Captions', items: [a, b] },
      ],
      assets: { a: { id: 'a', kind: 'audio', name: 'a.wav', duration: 3, transcript: t } },
    } as unknown as Project
    const out = renameWords(p, 'a', [{ seg: 0, from: 2, to: 4, right: 'MeYouSocial' }])
    const caps = out.tracks[1].items as Array<typeof a>
    expect(caps.map((c) => c.text)).toEqual(['showed me MeYouSocial.'])
    expect(caps[0].duration).toBeCloseTo(1.95, 3)
    expect(caps[0].words?.at(-1)).toMatchObject({ w: 'MeYouSocial.', start: 0.8, end: 1.95 })
  })
})

describe('the list', () => {
  it('says what can’t be saved', () => {
    expect(nameProblem('x', [])).toMatch(/two letters/)
    expect(nameProblem('ChatGPT', ['chat gpt'])).toMatch(/spelled another way/)
    expect(nameProblem('ChatGPT', ['tragedy'])).toBeNull()
  })

  it('the writer’s line has the spellings only', () => {
    expect(namesLine(list(['ChatGPT', ['tragedy']], ['Producer Studio']))).toBe("This space's names, products and words, spelled exactly like this wherever you write them: ChatGPT; Producer Studio.")
    expect(namesLine([])).toBe('')
  })
})
