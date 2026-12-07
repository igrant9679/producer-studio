// "A finish check" (roadmap step 3, part 3a): each check finds its fault and nothing on a clean project; each fix
// changes only its own second; the ticked fixes go on together; the export file's faults are kept only where the
// timeline doesn't explain them.
import { describe, expect, it } from 'vitest'
import { addItem, createAudioItem, createCaptionItem, createProject, createShapeItem, createTextItem, createTrack, createVideoItem, findItem, generateCaptions, itemEnd } from './index'
import { type Finding, type FileScan, applyFixes, checkProject, exportTime, fileFindings } from './finishCheck'
import type { Asset, Item, Project, TranscriptWord } from './types'

/** Words every half second, each 0.4 s long, except in the pauses given. */
function talk(from: number, to: number, pauses: Array<[number, number]> = []): TranscriptWord[] {
  const out: TranscriptWord[] = []
  for (let t = from, n = 0; t < to - 0.4; t += 0.5, n++) if (!pauses.some(([a, b]) => t + 0.4 > a && t < b)) out.push({ w: `w${n}`, start: Math.round(t * 1000) / 1000, end: Math.round((t + 0.4) * 1000) / 1000 })
  return out
}

function recording(id: string, kind: 'video' | 'audio' = 'video', words = talk(0, 60)): Asset {
  return {
    id,
    kind,
    name: id,
    src: '',
    duration: 60,
    width: kind === 'video' ? 1920 : undefined,
    height: kind === 'video' ? 1080 : undefined,
    hasAudio: true,
    transcript: { language: 'en', engine: 'test', segments: [{ start: 0, end: 60, text: words.map((w) => w.w).join(' '), words }] },
  }
}

function plain(id: string, duration = 60): Asset {
  return { id, kind: 'video', name: id, src: '', duration, width: 1920, height: 1080, hasAudio: false }
}

/** A talking head: the recording on the main track, captions made from what is said. */
function talkingHead(over: Partial<Asset> = {}): Project {
  let p = createProject({ width: 1920, height: 1080 })
  const a = { ...recording('rec'), ...over }
  p.assets[a.id] = a
  p = addItem(p, createVideoItem(a, 0, { duration: 20 }), p.tracks[0].id)
  return generateCaptions(p)
}

const kinds = (fs: Finding[]) => fs.map((f) => f.kind)

/** Every item that isn't one of these, as it was (a fix touches only its own second). */
function others(p: Project, except: string[]): Item[] {
  return p.tracks.flatMap((t) => t.items).filter((i) => !except.includes(i.id))
}

describe('a clean project', () => {
  it('has nothing to look at', () => {
    const p = talkingHead()
    expect(checkProject(p)).toEqual([])
  })
})

describe('a flash between clips', () => {
  function twoClips(gapFrames: number, sliver = false) {
    let p = createProject()
    const a = plain('a')
    const b = plain('b')
    p.assets.a = a
    p.assets.b = b
    const tr = createTrack('video', { name: 'Clips' })
    p.tracks.push(tr)
    const g = gapFrames / 30
    tr.items.push(createVideoItem(a, 0, { duration: 5, id: 'A' }))
    if (sliver) tr.items.push(createVideoItem(b, 5, { duration: 2 / 30, in: 30, id: 'S' }))
    tr.items.push(createVideoItem(b, 5 + g + (sliver ? 2 / 30 : 0), { duration: 5, id: 'B' }))
    return p
  }

  it('a gap of two frames is found and closed by the clip before; the clip after is untouched', () => {
    const p = twoClips(2)
    const fs = checkProject(p)
    expect(kinds(fs)).toEqual(['flash-gap'])
    expect(fs[0].what).toContain('black')
    expect(fs[0].what).toContain('2 frames')
    expect(fs[0].t).toBeCloseTo(5, 5)
    const q = applyFixes(p, fs)
    expect(itemEnd(findItem(q, 'A')!.item)).toBeCloseTo(5 + 2 / 30, 4)
    expect(findItem(q, 'B')!.item).toEqual(findItem(p, 'B')!.item)
    expect(checkProject(q)).toEqual([])
  })

  it('a gap of a second is a cut to the background on purpose, not a flash', () => {
    expect(checkProject(twoClips(30))).toEqual([])
  })

  it('a sliver of a clip two frames long is removed, the clip before taking its place', () => {
    const p = twoClips(0, true)
    const fs = checkProject(p)
    expect(kinds(fs)).toEqual(['flash-sliver'])
    const q = applyFixes(p, fs)
    expect(findItem(q, 'S')).toBeNull()
    expect(itemEnd(findItem(q, 'A')!.item)).toBeCloseTo(5 + 2 / 30, 4)
    expect(findItem(q, 'B')!.item).toEqual(findItem(p, 'B')!.item)
    expect(checkProject(q)).toEqual([])
  })
})

describe('a cut inside a word', () => {
  it('both edges of a clip cut mid-word are found; the fix moves each cut to the nearer pause and nothing else', () => {
    let p = createProject()
    const a = recording('voice', 'audio')
    p.assets.voice = a
    const tr = createTrack('audio')
    p.tracks.push(tr)
    // words at 10.0–10.4 and 15.0–15.4 of the source run across the clip's in and out points (10.2 and 15.2)
    p = addItem(p, createAudioItem(a, 5, { id: 'V', in: 10.2, duration: 5 }), tr.id)
    const fs = checkProject(p).filter((f) => f.kind === 'cut-mid-word')
    expect(fs.map((f) => f.t)).toEqual([5, 10])
    expect(fs[0].what).toContain('w20')
    expect(fs[1].what).toContain('w30')
    expect(fs.every((f) => f.fix)).toBe(true)
    const q = applyFixes(p, fs)
    const v = findItem(q, 'V')!.item
    // each cut moved by 0.22 s at most, to a pause
    expect(Math.abs(v.start - 5)).toBeLessThanOrEqual(0.23)
    expect(Math.abs(itemEnd(v) - 10)).toBeLessThanOrEqual(0.23)
    expect(checkProject(q).filter((f) => f.kind === 'cut-mid-word')).toEqual([])
    expect(others(q, ['V'])).toEqual(others(p, ['V']))
  })

  it('a clip cut at a pause is fine', () => {
    let p = createProject()
    const a = recording('voice', 'audio')
    p.assets.voice = a
    const tr = createTrack('audio')
    p.tracks.push(tr)
    p = addItem(p, createAudioItem(a, 5, { id: 'V', in: 10.45, duration: 5 }), tr.id)
    expect(checkProject(p).filter((f) => f.kind === 'cut-mid-word')).toEqual([])
  })
})

describe('captions', () => {
  function withLines(lines: Array<[number, number, string]>, words = talk(0, 60)) {
    let p = createProject()
    const a = recording('rec', 'video', words)
    p.assets.rec = a
    p = addItem(p, createVideoItem(a, 0, { duration: 30 }), p.tracks[0].id)
    const tr = createTrack('caption')
    tr.items = lines.map(([s, d, t], i) => ({ ...createCaptionItem(s, d, t), id: `L${i}` }))
    p.tracks.push(tr)
    return p
  }

  it('a line up for 0.4 s is too fast; the fix keeps it up long enough without touching the next line', () => {
    // the words said there (w2..w5), so only the speed is wrong
    const p = withLines([
      [1, 0.4, 'w2 w3'],
      [3, 2, 'w6 w7 w8 w9'],
    ])
    const fs = checkProject(p)
    expect(kinds(fs)).toEqual(['caption-fast'])
    const q = applyFixes(p, fs)
    const l0 = findItem(q, 'L0')!.item
    expect(l0.start).toBe(1)
    expect(l0.duration).toBeGreaterThanOrEqual(0.7)
    expect(findItem(q, 'L1')!.item).toEqual(findItem(p, 'L1')!.item)
    expect(checkProject(q)).toEqual([])
  })

  it('a line that says other words than are heard gets them; one where nothing is said (cut) is removed', () => {
    const p = withLines(
      [
        [4, 2, 'something else entirely here'],
        [20.5, 2, 'words that were cut'],
      ],
      talk(0, 60, [[20, 23.2]]),
    )
    const fs = checkProject(p)
    expect(kinds(fs)).toEqual(['caption-words', 'caption-words'])
    expect(fs[0].sure).toBe('check')
    expect(fs[0].what).toContain('w8')
    expect(fs[1].sure).toBe('fault')
    expect(fs[1].what).toContain('nothing is said')
    const q = applyFixes(p, fs)
    expect((findItem(q, 'L0')!.item as { text: string }).text).toBe('w8 w9 w10 w11')
    expect(findItem(q, 'L1')).toBeNull()
  })
})

describe('text on the frame', () => {
  it('a title off the right edge is moved inside; nothing else moves', () => {
    let p = talkingHead()
    const t = createTextItem(2, 'heading', { id: 'T', text: 'Retrieval', transform: { x: 900, y: 0, scale: 1, rotation: 0 } }, p)
    p = addItem(p, t)
    const fs = checkProject(p)
    expect(kinds(fs)).toEqual(['text-outside'])
    expect(fs[0].what).toContain('right edge')
    const q = applyFixes(p, fs)
    expect((findItem(q, 'T')!.item as { transform: { x: number } }).transform.x).toBeLessThan(900)
    expect(checkProject(q)).toEqual([])
    expect(others(q, ['T'])).toEqual(others(p, ['T']))
  })

  it('on a vertical export, text under the platforms’ buttons is found (a fault for the preset, worth a look otherwise)', () => {
    let p = createProject({ width: 1080, height: 1920 })
    p = addItem(p, createTextItem(1, 'heading', { id: 'T', text: 'Follow', transform: { x: 0, y: 760, scale: 1, rotation: 0 } }, p))
    expect(checkProject(p)).toEqual([])
    const fs = checkProject(p, { vertical: true })
    expect(kinds(fs)).toEqual(['text-unsafe'])
    expect(fs[0].sure).toBe('fault')
    expect(checkProject(p, { vertical: 'guess' })[0].sure).toBe('check')
    const q = applyFixes(p, fs)
    expect(checkProject(q, { vertical: true })).toEqual([])
  })

  it('a letter no font can draw is found and taken out', () => {
    let p = talkingHead()
    p = addItem(p, createTextItem(2, 'heading', { id: 'T', text: 'Ancient 𓀀 wisdom' }, p))
    const fs = checkProject(p)
    expect(kinds(fs)).toEqual(['missing-glyph'])
    const q = applyFixes(p, fs)
    expect((findItem(q, 'T')!.item as { text: string }).text).toBe('Ancient wisdom')
  })
})

describe('a graphic over the face', () => {
  const framing = { rec: { person: { left: 0.1, right: 0.45, top: 0.1, bottom: 0.95 }, free: 'right' as const, from: 'ai' as const } }

  it('a card and its text on the person are moved together to the other side', () => {
    let p = talkingHead()
    const gfx = createTrack('overlay', { name: 'Graphics' })
    p.tracks.splice(1, 0, gfx)
    gfx.items.push(createShapeItem(4, { id: 'CARD', duration: 4, width: 420, height: 300, transform: { x: -420, y: -250, scale: 1, rotation: 0 } }))
    p = addItem(p, createTextItem(4, 'heading', { id: 'TXT', duration: 4, text: '40%', transform: { x: -420, y: -250, scale: 1, rotation: 0 } }, p))
    expect(checkProject(p).filter((f) => f.kind === 'face-covered')).toEqual([])
    const fs = checkProject(p, { framing }).filter((f) => f.kind === 'face-covered')
    expect(fs).toHaveLength(1)
    expect(new Set(fs[0].itemIds)).toEqual(new Set(['CARD', 'TXT']))
    expect(fs[0].fix?.label).toBe('Move it to the other side')
    const q = applyFixes(p, fs)
    expect((findItem(q, 'CARD')!.item as { transform: { x: number } }).transform.x).toBe(420)
    expect((findItem(q, 'TXT')!.item as { transform: { x: number } }).transform.x).toBe(420)
    expect(checkProject(q, { framing }).filter((f) => f.kind === 'face-covered')).toEqual([])
  })
})

describe('a stand-in for a scene that wasn’t made', () => {
  it('is found at its scene, by its narration', () => {
    let p = createProject()
    const voice: Asset = { id: 'n1', kind: 'audio', name: 's01 · Opening', src: '', duration: 4 }
    p.assets.n1 = voice
    const tr = createTrack('audio')
    p.tracks.push(tr)
    p = addItem(p, createAudioItem(voice, 0, { id: 'N1' }), tr.id)
    p.ai = { status: 'assembled', script: { scenes: [{ id: 's01', title: 'Opening', headline: '', narration: '', footage: [], visual: { kind: 'aiVideo', prompt: 'a fox' } }] } }
    const fs = checkProject(p)
    expect(kinds(fs)).toEqual(['stand-in'])
    expect(fs[0].t).toBe(0)
    expect(fs[0].what).toContain('AI clip')
    expect(fs[0].fix).toBeUndefined()
  })
})

describe('the fixes together', () => {
  it('a range keeps only its part; every ticked fix goes on in one go, the latest first', () => {
    let p = createProject()
    const a = recording('voice', 'audio')
    p.assets.voice = a
    const tr = createTrack('audio')
    p.tracks.push(tr)
    p = addItem(p, createAudioItem(a, 5, { id: 'V', in: 10.2, duration: 5 }), tr.id)
    const cap = createTrack('caption')
    cap.items = [{ ...createCaptionItem(6, 0.3, 'w22 w23 w24'), id: 'C' }]
    p.tracks.push(cap)
    const all = checkProject(p)
    expect(kinds(all).sort()).toEqual(['caption-fast', 'cut-mid-word', 'cut-mid-word'])
    expect(kinds(checkProject(p, { range: { from: 8, to: 12 } }))).toEqual(['cut-mid-word'])
    expect(exportTime({ t: 10 }, { from: 8, to: 12 })).toBe(2)
    const q = applyFixes(p, all)
    expect(checkProject(q)).toEqual([])
  })
})

describe('fixes that depend on each other', () => {
  it('two cuts inside words on the main track: the later is fixed first, so the earlier one’s ripple doesn’t undo it', () => {
    let p = createProject()
    const a = recording('rec')
    p.assets.rec = a
    // X ends inside the word at 5.0–5.4; Y (from 20.45 of the source, a pause) ends inside the word at 25.5–25.9
    p = addItem(p, createVideoItem(a, 0, { id: 'X', in: 0, duration: 5.2 }), p.tracks[0].id)
    p = addItem(p, createVideoItem(a, 5.2, { id: 'Y', in: 20.45, duration: 5.1 }), p.tracks[0].id)
    const fs = checkProject(p).filter((f) => f.kind === 'cut-mid-word')
    expect(fs.map((f) => f.itemIds)).toEqual([['X'], ['Y']])
    expect(checkProject(applyFixes(p, fs)).filter((f) => f.kind === 'cut-mid-word')).toEqual([])
  })

  it('a fix that would change nothing (a locked track) isn’t offered', () => {
    let p = talkingHead()
    p = addItem(p, createTextItem(2, 'heading', { id: 'T', text: 'Retrieval', transform: { x: 900, y: 0, scale: 1, rotation: 0 } }, p))
    const tr = p.tracks.find((t) => t.items.some((i) => i.id === 'T'))!
    tr.locked = true
    const fs = checkProject(p)
    expect(kinds(fs)).toEqual(['text-outside'])
    expect(fs[0].fix).toBeUndefined()
  })
})

describe('the exported file', () => {
  function clip(over: Partial<Item> = {}) {
    let p = createProject()
    const a = recording('rec', 'video', talk(0, 60, [[8, 9.5]]))
    p.assets.rec = a
    p = addItem(p, createVideoItem(a, 0, { id: 'R', duration: 20, ...(over as object) }), p.tracks[0].id)
    return p
  }
  const scan = (s: Partial<FileScan>): FileScan => ({ duration: 20, hasAudio: true, black: [], freeze: [], silence: [], ...s })

  it('black where a clip should show is a fault, checked against the source; a fade to black at the end is not', () => {
    const p = clip({ animations: { out: { preset: 'fade', duration: 1 } } } as Partial<Item>)
    const r = fileFindings(p, scan({ black: [{ start: 2, end: 2.5 }, { start: 19.7, end: 20 }] }), { format: 'mp4' })
    expect(kinds(r.findings)).toEqual(['black'])
    expect(r.findings[0].t).toBe(2)
    expect(r.sourceChecks).toEqual([{ findingId: r.findings[0].id, kind: 'black', assetId: 'rec', from: 2, to: 2.5 }])
  })

  it('black at a dip-to-black between two clips is meant', () => {
    let p = clip({ duration: 10, transitionOut: { type: 'dipBlack', duration: 1 } } as Partial<Item>)
    p = addItem(p, createVideoItem(p.assets.rec, 10, { id: 'R2', in: 30, duration: 10 }), p.tracks[0].id)
    expect(fileFindings(p, scan({ black: [{ start: 9.8, end: 10.2 }] }), { format: 'mp4' }).findings).toEqual([])
    expect(kinds(fileFindings(p, scan({ black: [{ start: 5, end: 5.3 }] }), { format: 'mp4' }).findings)).toEqual(['black'])
  })

  it('a frozen picture on a moving clip is a fault; a freeze frame is meant', () => {
    expect(kinds(fileFindings(clip(), scan({ freeze: [{ start: 3, end: 5 }] }), { format: 'mp4' }).findings)).toEqual(['freeze'])
    expect(fileFindings(clip({ freezeAt: 3 } as Partial<Item>), scan({ freeze: [{ start: 3, end: 5 }] }), { format: 'mp4' }).findings).toEqual([])
    // a black stretch is still as well: it is reported once, as black
    expect(kinds(fileFindings(clip(), scan({ black: [{ start: 2, end: 3 }], freeze: [{ start: 2, end: 3.05 }] }), { format: 'mp4' }).findings)).toEqual(['black'])
  })

  it('silence where words should be heard is a fault; a pause in the speech is not', () => {
    const r = fileFindings(clip(), scan({ silence: [{ start: 3, end: 5 }, { start: 8, end: 9.5 }] }), { format: 'mp4' })
    expect(kinds(r.findings)).toEqual(['silence'])
    expect(r.findings[0].what).toContain('w6')
  })

  it('a part of the timeline: the file’s seconds are shifted by where the part starts', () => {
    const r = fileFindings(clip(), scan({ black: [{ start: 1, end: 1.4 }] }), { format: 'mp4', range: { from: 10, to: 15 } })
    expect(r.findings[0].t).toBe(11)
  })

  it('clipping and a quiet mix are fixed by exporting again with the loudness set; with it set, clipping is only worth a look', () => {
    const r = fileFindings(clip(), scan({ peakDb: 0, lufs: -30 }), { format: 'mp4' })
    expect(kinds(r.findings)).toEqual(['clipping', 'loudness'])
    expect(r.findings.map((f) => f.reexport)).toEqual([{ loudness: 'youtube' }, { loudness: 'youtube' }])
    const on = fileFindings(clip(), scan({ peakDb: 0, lufs: -30 }), { format: 'mp4', loudness: 'youtube' })
    expect(kinds(on.findings)).toEqual(['clipping'])
    expect(on.findings[0].sure).toBe('check')
    expect(fileFindings(clip(), scan({ peakDb: -3, lufs: -15 }), { format: 'mp4' }).findings).toEqual([])
  })
})
