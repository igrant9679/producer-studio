// Polish the voice (Edit my recording, part 1b): the polished copy goes in everywhere the recording is used, nothing
// moves, locked clips keep the original; and the before-and-after is played at the same loudness.
import { describe, expect, it } from 'vitest'
import { addAsset, addItem, createAudioItem, createProject, createVideoItem, cutSourceRanges, findItem, itemEnd, separateAudio } from './index'
import { applyWholeFileCopy, matchedVolumes } from './smart'
import type { Asset, Project } from './types'

const rec: Asset = { id: 'rec', kind: 'video', name: 'me.mp4', src: '/rec.mp4', duration: 20, width: 1920, height: 1080, hasAudio: true }
const polished: Asset = { ...rec, id: 'pol', name: 'me (voice polished).mp4', src: '/pol.mp4' }
const ends = (p: Project) => p.tracks.flatMap((t) => t.items.map((i) => [i.id, i.start, itemEnd(i), 'in' in i ? i.in : null]))

function cutRecording(): Project {
  let p = addAsset(createProject({ id: 'p' }), rec)
  p = addItem(p, createVideoItem(rec, 0, { id: 'v', duration: 20 }))
  // the cut left four pieces
  return cutSourceRanges(p, 'v', [{ start: 2, end: 3 }, { start: 8, end: 9.5 }, { start: 15, end: 16 }])
}

describe('using the polished voice', () => {
  it('every piece of the cut recording takes the copy, and nothing moves', () => {
    const p = cutRecording()
    const pieces = p.tracks.flatMap((t) => t.items).filter((i) => 'assetId' in i && i.assetId === 'rec')
    expect(pieces.length).toBe(4)
    const { project, swapped } = applyWholeFileCopy(p, 'rec', polished)
    expect(swapped).toBe(4)
    expect(project.tracks.flatMap((t) => t.items).every((i) => !('assetId' in i) || i.assetId === 'pol')).toBe(true)
    expect(ends(project)).toEqual(ends(p))
    expect(project.assets.pol).toEqual(polished)
  })

  it('a locked piece keeps the original; separated sound follows its picture', () => {
    let p = cutRecording()
    const ids = p.tracks.flatMap((t) => t.items).map((i) => i.id)
    p = { ...p, tracks: p.tracks.map((t) => ({ ...t, items: t.items.map((i) => (i.id === ids[1] ? { ...i, locked: true } : i)) })) }
    p = separateAudio(p, ids[0])
    const { project, swapped } = applyWholeFileCopy(p, 'rec', polished)
    expect((findItem(project, ids[1])!.item as { assetId: string }).assetId).toBe('rec')
    const sound = project.tracks.flatMap((t) => t.items).filter((i) => i.type === 'audio')
    expect(sound.length).toBe(1)
    expect((sound[0] as { assetId: string }).assetId).toBe('pol')
    // three pictures changed; the sound went with its picture
    expect(swapped).toBe(3)
  })

  it('a sound recording takes a sound copy; other media is untouched', () => {
    const voice: Asset = { id: 'snd', kind: 'audio', name: 'voice.wav', src: '/v.wav', duration: 8 }
    const other: Asset = { id: 'oth', kind: 'audio', name: 'music.mp3', src: '/m.mp3', duration: 8 }
    let p = addAsset(addAsset(createProject({ id: 'p' }), voice), other)
    p = addItem(p, createAudioItem(voice, 0, { id: 'a1', duration: 8 }))
    p = addItem(p, createAudioItem(other, 0, { id: 'a2', duration: 8 }))
    const copy: Asset = { ...voice, id: 'snd2', name: 'voice (voice polished).m4a' }
    const { project, swapped } = applyWholeFileCopy(p, 'snd', copy)
    expect(swapped).toBe(1)
    expect((findItem(project, 'a1')!.item as { assetId: string }).assetId).toBe('snd2')
    expect((findItem(project, 'a2')!.item as { assetId: string }).assetId).toBe('oth')
    expect(applyWholeFileCopy(p, 'gone', copy)).toEqual({ project: p, swapped: 0 })
  })
})

describe('the before-and-after', () => {
  it('turns the louder one down to the quieter one’s loudness', () => {
    // 10 dB quieter before: after plays at about a third
    expect(matchedVolumes({ beforeLufs: -26, afterLufs: -16 })).toEqual({ before: 1, after: 0.316 })
    expect(matchedVolumes({ beforeLufs: -10, afterLufs: -16 })).toEqual({ before: 0.501, after: 1 })
    expect(matchedVolumes({ beforeLufs: null, afterLufs: -16 })).toEqual({ before: 1, after: 1 })
    expect(matchedVolumes({ beforeLufs: -60, afterLufs: -16 }).after).toBe(0.05)
  })
})
