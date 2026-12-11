// Other languages (roadmap step 11, part 11c): dubbing. From a caption track in another language, each line is spoken
// by a voice from the space's own Gemini key (the server, job 'ai.dub'), fitted into the line's time and mixed into
// one sound file with every line at its caption's time. The editor puts it on its own track named for the language
// and sets the recording's tracks to duck under it, so the person's own voice drops while the dub speaks; that
// language's captions are shown. Music and sound effects stay.
import { captionTrack, languageName, showOnlyCaptionTrack } from './captions'
import { createAudioItem } from './factory'
import { addAsset, clone, insertTrack } from './ops'
import type { Asset, CaptionItem, Project, Track } from './types'

export const DUB = {
  /** How much faster a line may be spoken to fit its time; past this it runs on into the pause after. */
  maxSpeed: 1.15,
  /** How far the recording's own voice drops under the dub (dB). */
  duck: 20,
  /** Words a second, roughly, for the price before anything is spoken. */
  wordsPerSecond: 2.5,
  /** Gemini audio is 25 tokens a second. */
  tokensPerSecond: 25,
  /** Lines in one dub. */
  maxLines: 2000,
} as const

/** Gemini's prebuilt voices offered for a dub, with what they sound like (Google's own words). */
export const DUB_VOICES: ReadonlyArray<{ id: string; sound: string }> = [
  { id: 'Kore', sound: 'firm' },
  { id: 'Charon', sound: 'informative' },
  { id: 'Puck', sound: 'upbeat' },
  { id: 'Aoede', sound: 'breezy' },
  { id: 'Achird', sound: 'friendly' },
  { id: 'Sulafat', sound: 'warm' },
  { id: 'Iapetus', sound: 'clear' },
  { id: 'Algieba', sound: 'smooth' },
  { id: 'Gacrux', sound: 'mature' },
  { id: 'Leda', sound: 'youthful' },
  { id: 'Schedar', sound: 'even' },
  { id: 'Zubenelgenubi', sound: 'casual' },
]

export interface DubLine {
  id: string
  text: string
  /** Timeline seconds. */
  start: number
  end: number
}

/** The lines of a caption track to speak, in order, with their times. */
export function dubLines(p: Project, trackId: string): DubLine[] {
  const t = captionTrack(p, trackId)
  if (!t) return []
  return (t.items as CaptionItem[])
    .filter((i) => i.type === 'caption' && i.text.trim())
    .sort((a, b) => a.start - b.start)
    .map((i) => ({ id: i.id, text: i.text.replace(/\s+/g, ' ').trim(), start: i.start, end: i.start + i.duration }))
}

/** US dollars for a million audio tokens on Gemini's speech model at `when` (Google doubles it on 1 January 2027). */
export function dubRate(when: Date = new Date()): number {
  return when.getTime() >= Date.UTC(2027, 0, 1, 8) ? 18 : 9
}

/** Roughly what speaking these lines costs on the space's Gemini key (US dollars). */
export function dubPrice(lines: Array<{ text: string }>, when?: Date): number {
  const words = lines.reduce((n, l) => n + l.text.split(/\s+/).filter(Boolean).length, 0)
  const seconds = words / DUB.wordsPerSecond
  return (seconds * DUB.tokensPerSecond * dubRate(when)) / 1_000_000
}

/** How fast to play a spoken line so it fits its time: 1 when it fits, up to DUB.maxSpeed. */
export function fitSpeed(spoken: number, slot: number): number {
  if (!(spoken > 0) || !(slot > 0) || spoken <= slot) return 1
  return Math.min(DUB.maxSpeed, spoken / slot)
}

/** The dub's track name. */
export const dubTrackName = (language: string) => `Dub · ${languageName(language)}`

/**
 * Put a made dub on the timeline: a new sound track in the language with the dub from 0 (its lines are already at
 * their times), other dubs muted (one language heard at a time), the recording's tracks ducking under it, and the
 * language's captions shown. One edit.
 */
export function placeDub(p0: Project, asset: Asset, language: string, captionTrackId?: string): { project: Project; trackId: string } {
  let p = clone(addAsset(p0, asset))
  // tracks with someone speaking on them (a clip with a transcript) duck under the dub; earlier dubs go quiet
  for (const t of p.tracks) {
    if (isDubTrack(t)) {
      t.muted = true
      continue
    }
    const speaks = t.items.some((i) => (i.type === 'video' || i.type === 'audio') && !!p.assets[i.assetId]?.transcript?.segments?.length && !(i.type === 'audio' && i.tts))
    if (speaks && (t.kind === 'video' || t.kind === 'audio' || t.kind === 'overlay')) t.duck = Math.max(t.duck ?? 0, DUB.duck)
  }
  const track = insertTrack(p, 'audio')
  track.name = dubTrackName(language)
  track.language = language
  const item = createAudioItem(p.assets[asset.id] ?? asset, 0)
  track.items.push(item)
  if (captionTrackId) p = showOnlyCaptionTrack(p, captionTrackId)
  return { project: p, trackId: track.id }
}

/** A track a dub made. */
export function isDubTrack(t: Track): boolean {
  return t.kind === 'audio' && !!t.language && t.name.startsWith('Dub · ')
}
