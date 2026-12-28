import { describe, expect, it } from 'vitest'
import { captionTracks } from './captions'
import { addAsset, addItem, itemEnd } from './ops'
import { createImageItem, createProject, createTrack, createVideoItem } from './factory'
import { verticalSafeRect } from './safeZones'
import { HOOK_SECONDS, MAX_SHORTS, SHORT_SECONDS, SHORT_SIZE, SHORT_WORDS, type ShortLine, type ShortMoment, applyMomentCheck, checkMoments, cleanLines, cleanWords, momentSeconds, momentCheckParts, momentText, nudgeMoment, overlapping, shortCaptionStyle, shortLines, shortProject, cutawaysOver } from './shorts'
import { checkProject } from './finishCheck'
import type { Asset, ImageItem, Project, TextItem, Transcript, TranscriptWord, VideoItem } from './types'

/** `n` sentences of ten words, each ending in a full stop, 0.6 s apart: about 4.1 s a line. */
function talk(n: number): Transcript {
  const words: TranscriptWord[] = []
  let t = 0.5
  for (let s = 0; s < n; s++) {
    for (let k = 0; k < 10; k++) {
      words.push({ w: k === 9 ? `point${s}.` : k === 0 ? `Sentence${s}` : `w${s}x${k}`, start: Math.round(t * 1000) / 1000, end: Math.round((t + 0.3) * 1000) / 1000 })
      t += 0.35
    }
    t += 0.6
  }
  return { language: 'en', engine: 'whisper', segments: [{ start: words[0].start, end: words[words.length - 1].end, text: words.map((w) => w.w).join(' '), words }] }
}

const T = talk(40)
const lines = shortLines(T)
const asset: Asset = { id: 'rec', kind: 'video', name: 'talk.mp4', src: '/talk.mp4', duration: 170, width: 1920, height: 1080, hasAudio: true, transcript: T }

describe('the titles and hooks, read again', () => {
  const ls: ShortLine[] = ['They all have a military background.', 'I come from an engineering one, with 12 years of it.', 'I thought I would teach.', 'Then I took a class.'].map((text, i) => ({ start: i * 10, end: i * 10 + 9, text }))
  const ms = checkMoments(ls, [{ fromLine: 0, toLine: 1, title: 'The only engineer', hook: 'I’m the engineer', why: 'w' }, { fromLine: 2, toLine: 3, title: 'The class', hook: 'One class changed it all', why: 'w' }])
  const fix = (part: string, text: string, supported = false) => ({ part, text, claims: [{ words: 'only', supported }] })
  const words = (r: { moments: ShortMoment[] }) => r.moments.map((m) => [m.title, m.hook])

  it('gives each short its own words only, with its title and hook by name', () => {
    expect(momentCheckParts(ls, ms)).toEqual([
      { said: `${ls[0].text} ${ls[1].text}`, parts: [{ part: 'title0', text: 'The only engineer' }, { part: 'hook0', text: 'I’m the engineer' }] },
      { said: `${ls[2].text} ${ls[3].text}`, parts: [{ part: 'title1', text: 'The class' }, { part: 'hook1', text: 'One class changed it all' }] },
    ])
    expect(momentCheckParts(ls, [{ ...ms[0], hook: ' ' }])[0].parts.map((p) => p.part)).toEqual(['title0'])
  })
  it('puts right only what it found unsaid, says which and why, and leaves the moment itself alone', () => {
    const r = applyMomentCheck(ls, ms, { parts: [fix('title0', '“An engineer among military crewmates”'), fix('hook0', 'Not wanted', true), fix('hook1', 'Then I took a class')] })
    expect(words(r)).toEqual([['An engineer among military crewmates', 'I’m the engineer'], ['The class', 'Then I took a class']])
    expect(r.fixed).toEqual([{ id: 'm0-1', part: 'title', wrong: 'only' }, { id: 'm2-3', part: 'hook', wrong: 'only' }])
    expect(r.moments[0]).toEqual({ ...ms[0], title: 'An engineer among military crewmates' })
    expect(ms[0].title).toBe('The only engineer')
  })
  it('leaves words as they were when what came back can’t go in', () => {
    const parts = [
      fix('title0', 'the class'), // another short's title
      fix('hook0', 'An engineer for 20 years'), // a number that isn't said in it
      fix('title1', 'x'.repeat(SHORT_WORDS.title + 1)),
      fix('hook1', '  '),
      fix('title9', 'No such short'),
      fix('why0', 'No such part'),
      { part: 'hook1', text: 'No claims given' },
    ]
    expect(applyMomentCheck(ls, ms, { parts })).toEqual({ moments: ms, fixed: [] })
    expect(applyMomentCheck(ls, ms, {})).toEqual({ moments: ms, fixed: [] })
    // one that is said may go in
    expect(applyMomentCheck(ls, ms, { parts: [fix('hook0', 'An engineer for 12 years')] }).moments[0].hook).toBe('An engineer for 12 years')
  })
})

describe('the lines', () => {
  it('are the recording’s sentences with their times', () => {
    expect(lines).toHaveLength(40)
    expect(lines[0].text).toBe('Sentence0 w0x1 w0x2 w0x3 w0x4 w0x5 w0x6 w0x7 w0x8 point0.')
    expect(lines[0].start).toBe(0.5)
    expect(lines[1].start).toBeCloseTo(0.5 + 10 * 0.35 + 0.6, 3)
    expect(shortLines({ language: 'en', engine: 'whisper', segments: [] })).toEqual([])
  })
})

describe('the lines without what is said again', () => {
  /** Words 0.35 s apart; '|' is a pause of 0.8 s. */
  const say = (text: string): Transcript => {
    const words: TranscriptWord[] = []
    let t = 1
    for (const w of text.split(/\s+/)) {
      if (w === '|') t += 0.8
      else {
        words.push({ w, start: Math.round(t * 1000) / 1000, end: Math.round((t + 0.3) * 1000) / 1000 })
        t += 0.35
      }
    }
    return { language: 'en', engine: 'whisper', segments: [{ start: 1, end: t, text, words }] }
  }
  const after = 'Nobody had told me that before. | We changed the plan the same week. | Our members noticed it at once. | They wrote to us about it. | We still have those letters today.'
  const captionsOf = (p: Project) => captionTracks(p).flatMap((t) => t.items).map((i) => (i as { text: string }).text).join(' ')
  const make = (t: Transcript, m: Parameters<typeof momentText>[1] & Parameters<typeof shortProject>[0]['moment'], cut = true) => shortProject({ asset: { ...asset, transcript: t }, moment: m, hook: false, punch: 'none', cut })

  it('have a repeated line once, and the moment is as long as the short will be', () => {
    const t = say(`We asked every member what they needed from us. | We asked every member what they needed from us. | ${after}`)
    const clean = cleanLines(t)
    expect(shortLines(t)).toHaveLength(7)
    expect(clean).toHaveLength(6)
    const [m] = checkMoments(clean, [{ fromLine: 0, toLine: 5 }])
    expect(momentText(clean, m).match(/We asked every member/g)).toHaveLength(1)
    // it starts at the take that stays, so nothing of it is cut
    expect(m.start).toBe(shortLines(t)[1].start)
    expect(m.seconds).toBeUndefined()
    expect(captionsOf(make(t, m))).toBe(momentText(clean, m))
  })

  it('leave out a false start, and a length counts without it', () => {
    const t = say(`It was a hard year for us. | You learn a lot about not just -- it's not just about the money. | ${after}`)
    const clean = cleanLines(t)
    expect(clean.map((l) => l.text).join(' ')).toContain("You learn a lot about it's not just about the money.")
    const [m] = checkMoments(clean, [{ fromLine: 0, toLine: 6 }])
    expect(momentSeconds(m)).toBeLessThan(m.end - m.start - 0.5)
    // a short word the cut starts at isn't heard, and isn't in the captions either
    expect(captionsOf(make(t, m))).toBe(momentText(clean, m))
    // a short the person doesn't want cut says it all
    expect(captionsOf(make(t, m, false))).toContain('about not just')
  })

  it('a moment is long enough by what stays: lines are added until it is', () => {
    const twice = 'We asked every single member what they really needed from us this year.'
    const t = say(`I will tell you how. | ${twice} | ${twice} | ${twice} | ${after}`)
    const raw = checkMoments(shortLines(t), [{ fromLine: 0, toLine: 3 }])[0]
    const clean = cleanLines(t)
    const [m] = checkMoments(clean, [{ fromLine: 0, toLine: 1 }])
    expect(raw.end - raw.start).toBeGreaterThanOrEqual(SHORT_SECONDS.min)
    expect(m.toLine).toBeGreaterThan(1)
    expect(momentSeconds(m)).toBeGreaterThanOrEqual(SHORT_SECONDS.min)
  })

  it('a go given up inside the short is cut even when the line was said whole before it starts', () => {
    const t = say(`You learn a lot about it, not just about me. | It is about my teammates too and lifting them up. | You learn a lot about it, not just -- | ${after}`)
    const clean = cleanLines(t)
    const from = clean.findIndex((l) => l.text.startsWith('It is about'))
    const [m] = checkMoments(clean, [{ fromLine: from, toLine: clean.length - 1 }])
    expect(m.fromLine).toBe(from)
    expect(momentText(clean, m)).not.toContain('You learn')
    expect(captionsOf(make(t, m))).toBe(momentText(clean, m))
  })

  it('keep each word in its own line where two lines touch', () => {
    const t = say(`We asked every member what they needed. | We asked every member what they needed. | ${after}`)
    // no gap at all between the words of the rest: each line starts at the moment the one before it ends
    const words = t.segments[0].words.map((w, i, all) => (i >= 14 && all[i + 1] ? { ...w, end: all[i + 1].start } : w))
    const clean = cleanLines({ ...t, segments: [{ ...t.segments[0], words }] })
    expect(clean.map((l) => l.text)).toEqual(['We asked every member what they needed.', ...after.split(' | ')])
  })

  it('are the same lines when nothing is said again, and a list stays', () => {
    expect(cleanLines(T)).toEqual(lines)
    const list = say('We have flooding, we have drought, there are no landslides here.')
    expect(cleanWords(list.segments[0].words)).toHaveLength(11)
    expect(cleanWords([])).toEqual([])
    expect(cleanLines({ language: 'en', engine: 'whisper', segments: [] })).toEqual([])
  })
})

describe('checking the AI’s moments', () => {
  it('keeps a good moment as whole lines, with its words tidied', () => {
    const [m] = checkMoments(lines, [{ fromLine: 2, toLine: 9, title: '  The   big idea ', hook: 'Stop doing this', why: 'a clear claim' }])
    expect(m).toEqual({ id: 'm2-9', fromLine: 2, toLine: 9, start: lines[2].start, end: lines[9].end, title: 'The big idea', hook: 'Stop doing this', why: 'a clear claim' })
    expect(m.end - m.start).toBeGreaterThanOrEqual(SHORT_SECONDS.min)
    expect(momentText(lines, m).startsWith('Sentence2 ')).toBe(true)
    expect(momentText(lines, m).endsWith('point9.')).toBe(true)
  })

  it('lengthens one that is too short with the lines after, and shortens one that is too long from its end', () => {
    // a sentence whose first word stands apart: the moment starts at that word, not after it
    const apart = lines.map((l, i) => (i === 3 ? { ...l, text: 'My' } : i === 4 ? { ...l, text: 'name is Dalia and I study landslides.' } : l))
    expect(checkMoments(apart, [{ fromLine: 4, toLine: 12 }])[0]).toMatchObject({ fromLine: 3, start: lines[3].start, toLine: 12 })
    expect(checkMoments(apart, [{ fromLine: 5, toLine: 12 }])[0]!.fromLine).toBe(5)
    // a last line the speaker broke off is left out, back to a finished sentence; with nothing long enough before it, it stays
    const off = lines.map((l, i) => (i === 9 ? { ...l, text: 'and it just made sense for me in terms of --' } : l))
    expect(checkMoments(off, [{ fromLine: 2, toLine: 9 }])[0]).toMatchObject({ toLine: 8, end: lines[8].end })
    expect(checkMoments(off, [{ fromLine: 9, toLine: 9 }])[0]!.toLine).toBeGreaterThan(9)
    // stopping inside a sentence: on to its end when that is near, back to the one before when it is broken off later
    const said = (at: Record<number, string>) => lines.map((l, i) => (at[i] ? { ...l, text: at[i] } : l))
    expect(checkMoments(said({ 9: 'So I was always interested in space,', 10: 'and that was that.' }), [{ fromLine: 2, toLine: 9 }])[0]!.toLine).toBe(10)
    const later = said({ 9: 'So I was always interested in space,', 10: 'and engineering', 11: 'just made sense for me in terms of --' })
    expect(checkMoments(later, [{ fromLine: 2, toLine: 9 }])[0]!.toLine).toBe(8)
    // no full stops at all: nothing to go by, so it stays where it was put
    expect(checkMoments(lines.map((l) => ({ ...l, text: l.text.replace(/[.?!]/g, '') })), [{ fromLine: 2, toLine: 9 }])[0]!.toLine).toBe(9)
    const [short] = checkMoments(lines, [{ fromLine: 5, toLine: 5 }])
    expect(short.fromLine).toBe(5)
    expect(short.end - short.start).toBeGreaterThanOrEqual(SHORT_SECONDS.min)
    expect(short.toLine).toBe(8) // four lines of about 4.1 s
    // at the very end there are no lines after: it takes the ones before
    const [last] = checkMoments(lines, [{ fromLine: 39, toLine: 39 }])
    expect(last.toLine).toBe(39)
    expect(last.fromLine).toBe(36)
    const [long] = checkMoments(lines, [{ fromLine: 0, toLine: 39 }])
    expect(long.fromLine).toBe(0)
    expect(long.end - long.start).toBeLessThanOrEqual(SHORT_SECONDS.max)
    expect(long.end - long.start).toBeGreaterThan(SHORT_SECONDS.max - 5)
  })

  it('drops one overlapping a moment listed before it, swaps reversed lines, keeps line numbers inside, and stops at the most', () => {
    const ms = checkMoments(lines, [
      { fromLine: 10, toLine: 16 },
      { fromLine: 14, toLine: 20 },
      { fromLine: 30, toLine: 24 },
      { fromLine: 35, toLine: 400 },
    ])
    expect(ms.map((m) => m.id)).toEqual(['m10-16', 'm24-30', 'm35-39'])
    const many = checkMoments(
      lines,
      Array.from({ length: 13 }, (_, i) => ({ fromLine: i * 3, toLine: i * 3 + 3 })),
      3,
    )
    expect(many).toHaveLength(3)
    expect(MAX_SHORTS).toBe(10)
    expect(checkMoments([], [{ fromLine: 0, toLine: 3 }])).toEqual([])
    expect(checkMoments(lines, [{ fromLine: Number.NaN, toLine: 3 }])).toEqual([])
    // wholly past the end, or before the start: dropped, not pulled onto the last or first lines
    expect(checkMoments(lines, [{ fromLine: 45, toLine: 50 }, { fromLine: -9, toLine: -2 }])).toEqual([])
  })

  it('names one with no title by its first words, and uses the title as the hook when there is none', () => {
    const [m] = checkMoments(lines, [{ fromLine: 2, toLine: 6, title: ' ', why: '' }])
    expect(m.title).toBe(lines[2].text.slice(0, 60))
    expect(m.hook).toBe(m.title)
    expect(m.why).toBe('')
  })
})

describe('nudging', () => {
  const [m] = checkMoments(lines, [{ fromLine: 4, toLine: 9, title: 'T', hook: 'H', why: 'W' }])
  it('moves an edge by a line and keeps the words', () => {
    expect(nudgeMoment(lines, m, 'start', -1)).toMatchObject({ id: 'm3-9', fromLine: 3, toLine: 9, start: lines[3].start, title: 'T', hook: 'H', why: 'W' })
    expect(nudgeMoment(lines, m, 'end', 1)).toMatchObject({ fromLine: 4, toLine: 10, end: lines[10].end })
    expect(nudgeMoment(lines, m, 'start', 1)).toMatchObject({ fromLine: 5 })
    expect(nudgeMoment(lines, m, 'end', -1)).toMatchObject({ toLine: 8 })
  })
  it('refuses past the recording’s edges, crossing over, or below 5 or above 120 seconds', () => {
    const first = checkMoments(lines, [{ fromLine: 0, toLine: 4 }])[0]
    expect(nudgeMoment(lines, first, 'start', -1)).toBeNull()
    const end = checkMoments(lines, [{ fromLine: 35, toLine: 39 }])[0]
    expect(nudgeMoment(lines, end, 'end', 1)).toBeNull()
    const one = { ...m, fromLine: 4, toLine: 5 }
    expect(nudgeMoment(lines, one, 'end', -1)).toBeNull() // a single line of 3.4 s
    const huge = { ...m, fromLine: 0, toLine: 28 }
    expect(nudgeMoment(lines, huge, 'end', 1)).toBeNull() // 30 lines is past two minutes
  })
  it('says which moments overlap after nudging', () => {
    const a = checkMoments(lines, [{ fromLine: 0, toLine: 5 }])[0]
    const b = checkMoments(lines, [{ fromLine: 6, toLine: 11 }])[0]
    expect(overlapping([a, b]).size).toBe(0)
    const b2 = nudgeMoment(lines, b, 'start', -1)!
    expect([...overlapping([b2, a])]).toEqual([b2.id])
  })
})

describe('a short’s project', () => {
  const [m] = checkMoments(lines, [{ fromLine: 10, toLine: 17, title: 'Why it works', hook: 'Nobody tells you this', why: 'a claim' }])

  it('is 9:16 with the moment filling the frame, its pauses cut, captions above the buttons, and the hook on top', () => {
    const p = shortProject({ asset, moment: m })
    expect([p.width, p.height]).toEqual([SHORT_SIZE.width, SHORT_SIZE.height])
    expect(p.name).toBe('Why it works')
    const main = p.tracks.find((t) => t.main)!
    const pieces = main.items as VideoItem[]
    // the 0.6 s pauses between sentences are cut: one piece per sentence, back to back
    expect(pieces.length).toBe(8)
    expect(pieces.every((v) => v.fit === 'cover' && v.assetId === 'rec')).toBe(true)
    expect(pieces[0].in).toBeGreaterThanOrEqual(m.start)
    const last = pieces[pieces.length - 1]
    expect(last.in + last.duration).toBeLessThanOrEqual(m.end + 0.2)
    const total = itemEnd(last)
    // seven pauses of 0.65 s, each cut leaving 0.12 s of breath either side
    expect(total).toBeCloseTo(m.end - m.start - 7 * 0.41, 1)
    // captions: lit word by word, above the platforms' buttons
    const [cap] = captionTracks(p)
    expect(cap.captionStyle).toMatchObject({ mode: 'karaoke', position: 0.66 })
    expect(cap.items.length).toBeGreaterThan(5)
    expect(cap.items[0].start).toBeLessThan(1)
    // the hook, for the first seconds, inside what every platform leaves clear
    const hook = p.tracks.flatMap((t) => t.items).find((i) => i.type === 'text') as TextItem
    expect(hook).toMatchObject({ text: 'Nobody tells you this', start: 0, duration: HOOK_SECONDS })
    const safe = verticalSafeRect(1080, 1920)
    const top = hook.transform.y + 1920 / 2
    expect(top).toBeGreaterThan(safe.top)
    expect(top).toBeLessThan(1920 / 4)
    // with its background's padding (drawn outside the box), the hook's box is inside the clear part
    const pad = hook.style.background!.padding
    const cx = hook.transform.x + 540
    expect(cx - hook.style.boxWidth / 2 - pad).toBeGreaterThanOrEqual(safe.left)
    expect(cx + hook.style.boxWidth / 2 + pad).toBeLessThanOrEqual(safe.right)
  })

  it('leaves out what is switched off, and needs a transcript for cuts and captions', () => {
    const p = shortProject({ asset, moment: m, cut: false, captions: false, hook: false, name: 'Plain' })
    expect(p.name).toBe('Plain')
    const [v] = p.tracks.find((t) => t.main)!.items as VideoItem[]
    expect(p.tracks.flatMap((t) => t.items)).toHaveLength(1)
    expect([v.in, v.duration]).toEqual([m.start, Math.round((m.end - m.start) * 1000) / 1000])
    const bare = shortProject({ asset: { ...asset, transcript: undefined }, moment: m, hook: false })
    expect(bare.tracks.flatMap((t) => t.items)).toHaveLength(1)
  })

  it('captions fit the part of the frame every platform leaves clear', () => {
    const s = shortCaptionStyle()
    const safe = verticalSafeRect(1080, 1920)
    // drawn centred: clear of both sides, the button column on the right included
    expect(540 - s.style.boxWidth / 2).toBeGreaterThanOrEqual(safe.left)
    expect(540 + s.style.boxWidth / 2).toBeLessThanOrEqual(safe.right)
    expect(s.position).toBeLessThan(1 - 0.22)
  })

  it('a short as made has nothing for the finish check on a Shorts export: captions and hook clear of the buttons', () => {
    const asset = { id: 'rec', kind: 'video' as const, name: 't.mp4', src: '/t.mp4', duration: 170, width: 1920, height: 1080, hasAudio: true, transcript: T }
    const moment = checkMoments(lines, [{ fromLine: 4, toLine: 9, title: 'A', hook: 'Everyone gets this one thing wrong', why: 'C' }])[0]
    const p = shortProject({ asset, moment })
    const placement = checkProject(p, { vertical: true }).filter((f) => ['caption-unsafe', 'text-unsafe', 'text-outside'].includes(f.kind))
    expect(placement.map((f) => f.what)).toEqual([])
  })
})

describe('punch-in zooms in a short', () => {
  it('a short gets smooth punch-ins unless told otherwise, and none when asked for none', () => {
    const asset = { id: 'rec', kind: 'video' as const, name: 't.mp4', src: '/t.mp4', duration: 170, width: 1920, height: 1080, hasAudio: true, transcript: T }
    const moment = checkMoments(lines, [{ fromLine: 4, toLine: 9, title: 'A', hook: 'B', why: 'C' }])[0]
    const vids = (p: ReturnType<typeof shortProject>) => p.tracks.flatMap((t) => t.items).filter((i) => i.type === 'video') as Array<{ transform: { scale: number }; keyframes: { scale?: unknown } }>
    const zoomed = vids(shortProject({ asset, moment }))
    expect(zoomed.length).toBeGreaterThan(1)
    expect(zoomed.some((v) => v.transform.scale > 1 || v.keyframes.scale)).toBe(true)
    expect(vids(shortProject({ asset, moment, punch: 'none' })).every((v) => v.transform.scale === 1 && !v.keyframes.scale)).toBe(true)
  })
})

describe('a short of a conversation (step 16)', () => {
  const seat = (id: string, x: number) => ({ id, box: { x, y: 0.4, w: 0.08, h: 0.2 }, share: 1, at: 1 })
  const c = {
    version: 1 as const,
    people: [
      { id: 'p1', name: 'Sam', seconds: 90, sample: { start: 1, end: 4 }, seat: 's1' },
      { id: 'p2', name: 'Ada', seconds: 80, sample: { start: 26, end: 30 }, seat: 's2' },
    ],
    turns: [{ start: 0, end: 25, who: 0 }, { start: 25, end: 170, who: 1 }],
    seats: [seat('s1', 0.25), seat('s2', 0.75)],
  }
  const m = checkMoments(lines, [{ fromLine: 4, toLine: 9, title: 'T', hook: 'H' }])[0]
  const main = (p: Project) => p.tracks.find((t) => t.main)!.items as VideoItem[]
  it('shows whoever is talking, filling the tall frame, and doesn’t also follow one person', () => {
    const samples = Array.from({ length: 341 }, (_, i) => ({ t: i / 2, head: { x: i / 2 < 25 ? 0.3 : 0.7, y: 0.3 } }))
    const p = shortProject({ asset, moment: m, conversation: c, samples })
    const is = main(p)
    expect([...new Set(is.map((i) => i.shot?.label))]).toEqual(['Sam', 'Ada'])
    for (const i of is) {
      expect(i.crop).toBeTruthy()
      expect(i.keyframes?.x).toBeUndefined()
      const w = (1 - i.crop!.left - i.crop!.right) * 1920
      const h = (1 - i.crop!.top - i.crop!.bottom) * 1080
      expect(w / h).toBeCloseTo(1080 / 1920, 1)
    }
  })
  it('is an ordinary short when the recording cuts between people already, or nobody who talks is in the picture', () => {
    for (const x of [{ ...c, edited: true }, { ...c, people: c.people.map(({ seat: _, ...q }) => q) }, null]) expect(main(shortProject({ asset, moment: m, conversation: x })).some((i) => i.shot)).toBe(false)
  })
})

describe('cutaways carried into a short (step 9c)', () => {
  // an edit of the recording: its 30–40 s cut out, a photo cutaway over 5 s and a stock clip over 45 s (35 s on the timeline)
  const stock: Asset = { id: 'stock', kind: 'video', name: 'Cutaway', src: '/s.mp4', duration: 10, width: 1280, height: 720 }
  const photo: Asset = { id: 'photo', kind: 'image', name: 'Cutaway', src: '/p.jpg', width: 1280, height: 720 }
  function edited() {
    let p = createProject({ name: 'Talk', width: 1920, height: 1080 })
    p = addAsset(addAsset(addAsset(p, asset), stock), photo)
    p = addItem(p, createVideoItem(p.assets.rec, 0, { in: 0, duration: 30 }))
    p = addItem(p, createVideoItem(p.assets.rec, 30, { in: 40, duration: 100 }), p.tracks[0].id)
    const track = createTrack('overlay', { name: 'Graphics 1' })
    track.items.push(createImageItem(p.assets.photo, 5, { name: 'Cutaway · a harbour', duration: 3 }), createVideoItem(p.assets.stock, 35, { name: 'Cutaway · fishing boats', in: 0.5, duration: 4, volume: 0 }), createVideoItem(p.assets.stock, 60, { name: 'Logo sting', duration: 2 }))
    return { ...p, tracks: [...p.tracks, track] }
  }
  const [m] = checkMoments(lines, [{ fromLine: 9, toLine: 17, title: 'Boats', hook: 'Boats' }])

  it('finds the cutaways over a recording by the source time they start over; nothing else on the tracks', () => {
    expect(cutawaysOver(edited(), 'rec')).toEqual([
      { asset: photo, at: 5, duration: 3, in: 0, name: 'Cutaway · a harbour' },
      { asset: stock, at: 45, duration: 4, in: 0.5, name: 'Cutaway · fishing boats' },
    ])
    expect(cutawaysOver(edited(), 'other')).toEqual([])
  })

  it('a short keeps the ones inside its moment, over the same words, silent, under its captions and hook', () => {
    expect(m.start).toBeLessThan(45)
    const s = shortProject({ asset, moment: m, cut: false, punch: 'none', cutaways: cutawaysOver(edited(), 'rec') })
    const names = s.tracks.map((t) => t.name)
    const k = s.tracks.findIndex((t) => t.name === 'Cutaways')
    expect(k).toBeGreaterThan(0)
    const items = s.tracks[k].items as VideoItem[]
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ type: 'video', assetId: 'stock', name: 'Cutaway · fishing boats', in: 0.5, duration: 4, volume: 0, fit: 'cover' })
    expect(items[0].start).toBeCloseTo(45 - m.start, 2)
    expect(s.assets.stock).toEqual(stock)
    expect(s.assets.photo).toBeUndefined()
    // over the recording, under the captions and the hook
    const capt = s.tracks.findIndex((t) => t.kind === 'caption')
    const hook = s.tracks.findIndex((t) => t.items.some((i) => i.name === 'Hook'))
    expect(capt).toBeGreaterThan(k)
    expect(hook).toBeGreaterThan(k)
    expect(names.indexOf('Cutaways')).toBe(k)
    // cut short at the short's end; less than 1.5 s left, none
    const nearEnd = [{ asset: stock, at: m.end - 2.5, duration: 4, in: 0, name: 'Cutaway · end' }, { asset: photo, at: m.end - 1, duration: 3, in: 0, name: 'Cutaway · too late' }]
    const e = shortProject({ asset, moment: m, cut: false, punch: 'none', cutaways: nearEnd })
    const left = e.tracks.find((t) => t.name === 'Cutaways')!.items
    expect(left.map((i) => i.name)).toEqual(['Cutaway · end'])
    expect(left[0].start + left[0].duration).toBeCloseTo(m.end - m.start, 2)
    // on its own, the one with a second left is still left out
    const late = shortProject({ asset, moment: m, cut: false, punch: 'none', cutaways: [nearEnd[1]] })
    expect(late.tracks.some((t) => t.name === 'Cutaways')).toBe(false)
    // none inside the moment: no empty track
    const outside = shortProject({ asset, moment: m, cut: false, punch: 'none', cutaways: [{ asset: stock, at: 5, duration: 4, in: 0, name: 'Cutaway · early' }] })
    expect(outside.tracks.some((t) => t.name === 'Cutaways')).toBe(false)
    // a photo pushes in as on the edit
    const ph = shortProject({ asset, moment: m, cut: false, punch: 'none', cutaways: [{ asset: photo, at: 45, duration: 3, in: 0, name: 'Cutaway · harbour' }] })
    const img = ph.tracks.find((t) => t.name === 'Cutaways')!.items[0] as ImageItem
    expect(img.type).toBe('image')
    expect(img.keyframes?.scale?.at(-1)?.value).toBeGreaterThan(1)
  })

  it('with the pauses cut, a cutaway still starts over its words; none given, no track', () => {
    const s = shortProject({ asset, moment: m, cutaways: cutawaysOver(edited(), 'rec') })
    const c = s.tracks.find((t) => t.name === 'Cutaways')!.items[0]
    const rec = s.tracks.flatMap((t) => t.items).filter((i): i is VideoItem => i.type === 'video' && i.assetId === 'rec')
    const over = rec.find((r) => c.start >= r.start && c.start < r.start + r.duration)!
    expect(over.in + (c.start - over.start) * (over.speed ?? 1)).toBeCloseTo(45, 1)
    expect(shortProject({ asset, moment: m }).tracks.some((t) => t.name === 'Cutaways')).toBe(false)
  })
})
