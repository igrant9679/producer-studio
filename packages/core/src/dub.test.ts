import { describe, expect, it } from 'vitest'
import { DUB, dubLines, dubPrice, dubRate, dubTrackName, fitSpeed, isDubTrack, placeDub } from './dub'
import { createCaptionItem, createProject, createVideoItem } from './factory'
import { addAsset, addItem, insertTrack } from './ops'
import type { Asset, Project } from './types'

const talk: Asset = {
  id: 'rec', kind: 'video', name: 'Talk.mp4', src: '/api/media/rec/source', duration: 20, width: 1920, height: 1080, hasAudio: true,
  transcript: { language: 'en', engine: 'whisper.cpp', segments: [{ start: 0, end: 3, text: 'Hello there', words: [] }] },
}
const music: Asset = { id: 'mus', kind: 'audio', name: 'Song.mp3', src: '/api/media/mus/source', duration: 20 }
const dub = (id: string): Asset => ({ id, kind: 'audio', name: `${id}.m4a`, src: `/api/media/${id}/source`, duration: 20, transcript: { language: 'es', engine: 'gemini', segments: [{ start: 0, end: 2, text: 'Hola', words: [] }] } })

function project(): { p: Project; en: string; es: string } {
  let p = createProject({ id: 'p', width: 1920, height: 1080 })
  p = addAsset(addAsset(p, talk), music)
  p = addItem(p, createVideoItem(p.assets.rec, 0, { id: 'v' }))
  const m = insertTrack(p, 'audio')
  m.items.push({ ...createVideoItem(p.assets.rec, 0), type: 'audio', assetId: 'mus', id: 'm' } as never)
  const en = insertTrack(p, 'caption')
  en.language = 'en'
  en.items = [createCaptionItem(0, 2, 'Hello there')]
  const es = insertTrack(p, 'caption')
  es.language = 'es'
  es.hidden = true
  es.items = [createCaptionItem(2, 1.5, 'Gracias por ver'), createCaptionItem(0, 2, '  Hola   a todos '), createCaptionItem(4, 1, ' ')]
  return { p, en: en.id, es: es.id }
}

describe('dubbing (step 11c)', () => {
  it('speaks a caption track’s lines in order, with their times', () => {
    const { p, es } = project()
    expect(dubLines(p, es)).toEqual([
      expect.objectContaining({ text: 'Hola a todos', start: 0, end: 2 }),
      expect.objectContaining({ text: 'Gracias por ver', start: 2, end: 3.5 }),
    ])
    expect(dubLines(p, 'nope')).toEqual([])
  })

  it('a line too long for its time is sped up, but only so far', () => {
    expect(fitSpeed(1.8, 2)).toBe(1)
    expect(fitSpeed(2.2, 2)).toBeCloseTo(1.1, 6)
    expect(fitSpeed(4, 2)).toBe(DUB.maxSpeed)
    expect(fitSpeed(0, 2)).toBe(1)
  })

  it('prices by the words, at Google’s rate for the day (it doubles on 1 January 2027)', () => {
    const lines = [{ text: Array(150).fill('palabra').join(' ') }]
    // 150 words ≈ 60 s ≈ 1500 audio tokens
    expect(dubPrice(lines, new Date('2026-12-11T12:00:00Z'))).toBeCloseTo((1500 * 9) / 1e6, 8)
    expect(dubPrice(lines, new Date('2027-01-02T12:00:00Z'))).toBeCloseTo((1500 * 18) / 1e6, 8)
    expect(dubRate(new Date('2026-12-31T23:00:00Z'))).toBe(9)
  })

  it('placed: its own track in the language, the recording ducks under it, music stays, the captions shown', () => {
    const { p, en, es } = project()
    const r = placeDub(p, dub('dub1'), 'es', es)
    const track = r.project.tracks.find((t) => t.id === r.trackId)!
    expect(track).toMatchObject({ kind: 'audio', name: dubTrackName('es'), language: 'es' })
    expect(track.name).toBe('Dub · Spanish')
    expect(track.items).toHaveLength(1)
    expect(track.items[0]).toMatchObject({ type: 'audio', assetId: 'dub1', start: 0 })
    expect(isDubTrack(track)).toBe(true)
    // the recording's own voice ducks; the music track (no one speaking on it) is left alone
    const video = r.project.tracks.find((t) => t.items.some((i) => i.id === 'v'))!
    expect(video.duck).toBe(DUB.duck)
    expect(r.project.tracks.find((t) => t.items.some((i) => i.id === 'm'))!.duck).toBeUndefined()
    expect(r.project.tracks.find((t) => t.id === es)!.hidden).toBeFalsy()
    expect(r.project.tracks.find((t) => t.id === en)!.hidden).toBe(true)
    expect(r.project.assets.dub1).toBeTruthy()
    // the original is unchanged
    expect(p.tracks.some((t) => t.duck)).toBe(false)
  })

  it('a second dub mutes the first: one language heard at a time; a deeper duck set by hand is kept', () => {
    const { p, es } = project()
    const first = placeDub(p, dub('dub1'), 'es', es)
    first.project.tracks.find((t) => t.items.some((i) => i.id === 'v'))!.duck = 30
    const second = placeDub(first.project, dub('dub2'), 'fr')
    expect(second.project.tracks.find((t) => t.id === first.trackId)!.muted).toBe(true)
    expect(second.project.tracks.find((t) => t.id === second.trackId)!.muted).toBeFalsy()
    expect(second.project.tracks.find((t) => t.items.some((i) => i.id === 'v'))!.duck).toBe(30)
    expect(isDubTrack({ kind: 'audio', name: 'Music', items: [], id: 'x' } as never)).toBe(false)
  })
})
