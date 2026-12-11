// Other languages (roadmap step 11, part 11a): captions translated into other languages by the space's AI. The AI is
// asked a batch of lines at a time, each with its id; code checks every line came back (none dropped, merged or
// empty), and each language becomes its own caption track with the original's timing. A translation that runs long is
// split over the same time, so it still fits the caption's width.
import { addCaptionTrack, captionTrack, captionTracks, languageName } from './captions'
import { createCaptionItem } from './factory'
import type { CaptionItem, Project } from './types'
import { estimateCost } from './usage'

/** The languages offered, most asked for first; any other BCP 47 code works too. */
export const CAPTION_LANGUAGES: ReadonlyArray<string> = [
  'es', 'fr', 'de', 'pt', 'it', 'nl', 'pl', 'sv', 'da', 'no', 'fi', 'ru', 'uk', 'tr', 'ar', 'he', 'hi', 'bn', 'ur',
  'id', 'ms', 'vi', 'th', 'fil', 'zh-Hans', 'zh-Hant', 'ja', 'ko', 'el', 'cs', 'ro', 'hu', 'sw', 'en',
]

export const TRANSLATE = {
  /** Languages at once. */
  most: 5,
  /** Lines per question. */
  batch: 40,
  /** Characters on one caption line before a translation is split over its time. */
  width: 42,
  /** A line longer than this many caption lines' worth is split in two (or more) over its time. */
  linesPer: 2,
} as const

export interface LineToTranslate {
  id: string
  text: string
}

/** The lines of a caption track to translate, in order, with their ids. */
export function linesToTranslate(p: Project, trackId: string): LineToTranslate[] {
  const t = captionTrack(p, trackId)
  if (!t) return []
  return (t.items as CaptionItem[])
    .filter((i) => i.type === 'caption' && i.text.trim())
    .sort((a, b) => a.start - b.start)
    .map((i) => ({ id: i.id, text: i.text.trim() }))
}

/** The lines in batches for the AI. */
export function translationBatches(lines: LineToTranslate[], size: number = TRANSLATE.batch): LineToTranslate[][] {
  const out: LineToTranslate[][] = []
  for (let i = 0; i < lines.length; i += size) out.push(lines.slice(i, i + size))
  return out
}

/**
 * Check one batch's answer: every line asked for came back once, with words. Returns the translations by id, and the
 * ids that are missing (asked again), never lines it didn't ask for.
 */
export function checkTranslation(asked: LineToTranslate[], answer: Array<{ id: string; text: string }>): { got: Map<string, string>; missing: string[] } {
  const want = new Set(asked.map((l) => l.id))
  const got = new Map<string, string>()
  for (const a of answer) {
    const text = (a.text ?? '').replace(/\s+/g, ' ').trim()
    if (want.has(a.id) && text && !got.has(a.id)) got.set(a.id, text)
  }
  return { got, missing: asked.filter((l) => !got.has(l.id)).map((l) => l.id) }
}

/** A translation split into pieces of about the caption's width, at spaces (or anywhere, for scripts with none). */
export function splitForWidth(text: string, width: number = TRANSLATE.width * TRANSLATE.linesPer): string[] {
  if (text.length <= width) return [text]
  const parts = Math.ceil(text.length / width)
  const target = text.length / parts
  const words = text.split(' ')
  if (words.length < parts) {
    // no spaces to split at (Chinese, Japanese, Thai): even pieces
    const out: string[] = []
    for (let i = 0; i < parts; i++) out.push(text.slice(Math.round(i * target), Math.round((i + 1) * target)))
    return out.filter(Boolean)
  }
  const out: string[] = []
  let cur = ''
  for (const w of words) {
    if (cur && (cur + ' ' + w).length > target * 1.15 && out.length < parts - 1) {
      out.push(cur)
      cur = w
    } else cur = cur ? cur + ' ' + w : w
  }
  if (cur) out.push(cur)
  return out
}

/**
 * A new caption track in `language` with the source track's lines translated: the same times and style, shown instead
 * of the others. A long line is split over its own time, by length. A line with no translation keeps its own words.
 */
export function addTranslatedTrack(p0: Project, sourceTrackId: string, language: string, texts: Map<string, string> | Record<string, string>): { project: Project; trackId?: string; count: number } {
  const src = captionTrack(p0, sourceTrackId)
  if (!src) return { project: p0, count: 0 }
  const tr = texts instanceof Map ? texts : new Map(Object.entries(texts))
  const name = `Captions · ${languageName(language)}`
  const { project: p, trackId } = addCaptionTrack(p0, { language, name, style: src.captionStyle })
  const track = p.tracks.find((t) => t.id === trackId)!
  const items: CaptionItem[] = []
  for (const line of (src.items as CaptionItem[]).filter((i) => i.type === 'caption').sort((a, b) => a.start - b.start)) {
    const text = tr.get(line.id) ?? line.text
    const pieces = splitForWidth(text)
    const total = pieces.reduce((n, s) => n + s.length, 0) || 1
    let at = line.start
    pieces.forEach((s, k) => {
      const d = k === pieces.length - 1 ? line.start + line.duration - at : (line.duration * s.length) / total
      items.push(createCaptionItem(Math.round(at * 1000) / 1000, Math.round(d * 1000) / 1000, s))
      at += d
    })
  }
  track.items = items
  return { project: p, trackId, count: items.length }
}

/** Languages the project already has a caption track in. */
export function captionLanguages(p: Project): string[] {
  return captionTracks(p).map((t) => t.language).filter((l): l is string => !!l)
}

/** Roughly what translating `words` words into `languages` languages costs on the space's AI (US dollars). */
export function translatePrice(provider: string, model: string, words: number, languages: number): number {
  const batches = Math.max(1, Math.ceil(words / (TRANSLATE.batch * 8)))
  // the lines with their ids in, the same again out (other languages take more tokens than English)
  const input = batches * 500 + Math.round(words * 1.6)
  const output = Math.round(words * 2.4) + batches * 60
  return estimateCost(provider, model, input, output) * languages
}
