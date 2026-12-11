import { describe, expect, it } from 'vitest'
import { captionTracks } from './captions'
import { TRANSLATE, addTranslatedTrack, captionLanguages, checkTranslation, linesToTranslate, splitForWidth, translatePrice, translationBatches } from './captionTranslate'
import { createCaptionItem, createProject } from './factory'
import { insertTrack } from './ops'
import type { CaptionItem, Project } from './types'

function withCaptions(lines: Array<[start: number, dur: number, text: string]>): { p: Project; trackId: string } {
  const p = createProject({ id: 'p', width: 1920, height: 1080 })
  const t = insertTrack(p, 'caption')
  t.language = 'en'
  t.captionStyle = { fontSize: 50 } as never
  t.items = lines.map(([s, d, text]) => createCaptionItem(s, d, text))
  return { p, trackId: t.id }
}

describe('captions in other languages (step 11a)', () => {
  it('asks for the lines in order, in batches', () => {
    const { p, trackId } = withCaptions([[2, 1, 'Second'], [0, 1, 'First'], [4, 1, '  ']])
    const lines = linesToTranslate(p, trackId)
    expect(lines.map((l) => l.text)).toEqual(['First', 'Second'])
    const many = Array.from({ length: 95 }, (_, i) => ({ id: `l${i}`, text: 'x' }))
    expect(translationBatches(many).map((b) => b.length)).toEqual([TRANSLATE.batch, TRANSLATE.batch, 95 - 2 * TRANSLATE.batch])
  })

  it('keeps only the lines asked for, once each, with words; the rest are missing', () => {
    const asked = [{ id: 'a', text: 'Hello' }, { id: 'b', text: 'Goodbye' }, { id: 'c', text: 'Thanks' }]
    const { got, missing } = checkTranslation(asked, [
      { id: 'a', text: '  Hola  ' },
      { id: 'a', text: 'Otra vez' },
      { id: 'b', text: ' ' },
      { id: 'z', text: 'No pedida' },
    ])
    expect([...got]).toEqual([['a', 'Hola']])
    expect(missing).toEqual(['b', 'c'])
  })

  it('splits a long translation into pieces of about the caption width, also with no spaces', () => {
    expect(splitForWidth('Corto')).toEqual(['Corto'])
    const long = 'Esta es una frase bastante larga que en español ocupa mucho más espacio que en inglés y no cabe'
    const parts = splitForWidth(long, 40)
    expect(parts.length).toBe(3)
    expect(parts.join(' ')).toBe(long)
    for (const s of parts) expect(s.length).toBeLessThanOrEqual(46)
    const ja = 'これはとても長い日本語の文で、スペースがないので文字数で分けます。'.repeat(3)
    const jp = splitForWidth(ja, 40)
    expect(jp.join('')).toBe(ja)
    expect(jp.length).toBe(Math.ceil(ja.length / 40))
  })

  it('a new track in the language with the same times and style, shown instead; long lines split over their time', () => {
    const { p, trackId } = withCaptions([[0, 2, 'Hi there'], [2, 4, 'A long one'], [6, 1, 'Untranslated']])
    const [a, b] = (p.tracks.find((t) => t.id === trackId)!.items as CaptionItem[])
    const long = 'Una traducción muy larga que no cabe en una sola línea de subtítulos y hay que partirla en dos'
    const r = addTranslatedTrack(p, trackId, 'es', { [a.id]: 'Hola', [b.id]: long })
    const tracks = captionTracks(r.project)
    expect(tracks).toHaveLength(2)
    const es = tracks.find((t) => t.id === r.trackId)!
    expect(es.language).toBe('es')
    expect(es.name).toBe('Captions · Spanish')
    expect(es.captionStyle).toEqual({ fontSize: 50 })
    expect(es.hidden).toBeFalsy()
    expect(tracks.find((t) => t.id === trackId)!.hidden).toBe(true)
    const items = es.items as CaptionItem[]
    expect(items[0]).toMatchObject({ start: 0, duration: 2, text: 'Hola' })
    const split = items.filter((i) => i.start >= 2 && i.start < 6)
    expect(split.length).toBe(2)
    expect(split[0].start).toBe(2)
    expect(split.map((i) => i.text).join(' ')).toBe(long)
    // the pieces fill the line's own time exactly, the longer piece the longer time
    expect(split[1].start + split[1].duration).toBeCloseTo(6, 3)
    expect(split[0].duration / split[1].duration).toBeCloseTo(split[0].text.length / split[1].text.length, 1)
    expect(items.at(-1)).toMatchObject({ start: 6, text: 'Untranslated' })
    expect(r.count).toBe(4)
    expect(captionLanguages(r.project).sort()).toEqual(['en', 'es'])
    // the source is unchanged
    expect((p.tracks.find((t) => t.id === trackId)!.items as CaptionItem[])[0].text).toBe('Hi there')
  })

  it('prices by words and languages; a missing track does nothing', () => {
    const one = translatePrice('anthropic', 'claude-sonnet-5-5', 1000, 1)
    expect(one).toBeGreaterThan(0)
    expect(translatePrice('anthropic', 'claude-sonnet-5-5', 1000, 3)).toBeCloseTo(one * 3, 6)
    expect(translatePrice('anthropic', 'claude-sonnet-5-5', 4000, 1)).toBeGreaterThan(one * 3)
    const { p } = withCaptions([[0, 1, 'x']])
    expect(addTranslatedTrack(p, 'nope', 'es', {})).toMatchObject({ project: p, count: 0 })
  })
})
