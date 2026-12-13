// "Cuts you can trust" (roadmap step 14): cuts placed by the sound, and the finished video's joins.
import { describe, expect, it } from 'vitest'
import { applyFixes, checkProject } from './finishCheck'
import { JOIN_ROOM, clippedJoins, fileFindingsNow, joinChanged, joinStretches, joinsOf, wordsHeard } from './joins'
import { captionLines } from './captionLines'
import { addAsset, addItem, createProject, createVideoItem, cutSourceRanges, findItem, itemEnd, itemWords, mainTrack, removeSilences } from './index'
import type { Asset, CaptionItem, Project, Transcript, TranscriptWord } from './types'
import { quietParts, wordsNeedTiming } from './util'

/** "one two … ", each word half a second long with a tenth between, `n` of them. */
const NAMES = 'alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima mike november oscar papa quebec romeo sierra tango'.split(' ')
const words: TranscriptWord[] = NAMES.map((w, i) => ({ w, start: i * 0.6, end: i * 0.6 + 0.5 }))
const transcript = (ws = words, sounds: Transcript['sounds'] = []): Transcript => ({ language: 'en', engine: 'whisper.cpp', sounds, segments: [{ start: ws[0].start, end: ws[ws.length - 1].end, text: ws.map((w) => w.w).join(' '), words: ws }] })
const asset = (tr = transcript()): Asset => ({ id: 'a1', kind: 'video', name: 'talk.mp4', src: '/a', duration: 12, width: 1920, height: 1080, fps: 30, hasAudio: true, transcript: tr }) as Asset

function project(tr?: Transcript): { p: Project; id: string } {
  let p = addAsset(createProject({ id: 'p1', name: 'P' }), asset(tr))
  const item = createVideoItem(p.assets.a1, 0)
  p = addItem(p, item, mainTrack(p)!.id)
  return { p, id: item.id }
}
/** With echo and foxtrot (2.4 to 3.5) cut out, `off` seconds wrong on the left of the cut. */
const cut = (off = 0) => {
  const { p, id } = project()
  return cutSourceRanges(p, id, [{ start: 2.35 - off, end: 3.55 }])
}
const captioned = (p: Project): Project => {
  const q = structuredClone(p)
  q.tracks.push({ id: 'cap', kind: 'caption', name: 'Captions', items: joinedWords(p).map((w, i) => ({ id: `c${i}`, type: 'caption', start: w.start, duration: w.end - w.start, text: w.w, words: [{ w: w.w, start: 0, end: w.end - w.start }] }) as unknown as CaptionItem) } as never)
  return q
}
const joinedWords = (p: Project) => mainTrack(p)!.items.flatMap((i) => itemWords(p, i.id)).filter((w, i, all) => all.findIndex((x) => x.srcStart === w.srcStart) === i)
const loud = (seconds: number, quiet: Array<[number, number]> = []) => Float32Array.from({ length: Math.round(seconds * 100) }, (_, k) => (quiet.some(([a, b]) => k / 100 >= a && k / 100 < b) ? 0 : 1))
/** Sound, but not enough to say anything by itself. */
const some = (seconds: number) => loud(seconds).map(() => 0.5)
const after = NAMES.filter((w) => w !== 'echo' && w !== 'foxtrot')
const listen = (heard: string[], end = 8) => [{ start: 0, end, words: heard }]

describe('the joins of a timeline', () => {
  it('are the cuts with a word beside them, each with its place in the recording', () => {
    const joins = joinsOf(cut())
    expect(joins.map((j) => [j.side, j.word, j.t, j.src])).toEqual([
      ['end', 'delta', 2.35, 2.35],
      ['start', 'golf', 2.35, 3.55],
    ])
  })
  it('leave out a recording’s own start and end, and a split with nothing taken out', () => {
    const { p, id } = project()
    expect(joinsOf(p)).toEqual([])
    const split = cutSourceRanges(p, id, [])
    expect(joinsOf(split)).toEqual([])
    const halves = structuredClone(p)
    const t = mainTrack(halves)!
    const a = t.items[0] as ReturnType<typeof createVideoItem>
    t.items = [{ ...a, duration: 3 }, { ...a, id: 'b', start: 3, in: 3, duration: 9 }]
    expect(joinsOf(halves)).toEqual([])
  })
  it('only the exported part, and not a muted clip or one with no word near the cut', () => {
    expect(joinsOf(cut(), { from: 3, to: 6 })).toEqual([])
    const muted = structuredClone(cut())
    for (const i of mainTrack(muted)!.items) (i as { muted?: boolean }).muted = true
    expect(joinsOf(muted)).toEqual([])
    const { p, id } = project(transcript(words.map((w, i) => (i < 5 ? w : { ...w, start: w.start + 2, end: w.end + 2 }))))
    // cut inside a long pause, a second from either word
    expect(joinsOf(cutSourceRanges(p, id, [{ start: 3.6, end: 4 }]))).toEqual([])
  })
  it('are listened to with the seconds around them, near ones together, in the export’s own time', () => {
    const j = (t: number) => ({ ...joinsOf(cut())[0], t })
    expect(joinStretches([j(20), j(28), j(60)], 10, 100)).toEqual([{ start: 5, end: 23 }, { start: 45, end: 55 }])
    expect(joinStretches([j(2), j(99)], 0, 100)).toEqual([{ start: 0, end: 7 }, { start: 94, end: 100 }])
  })
})

describe('which words were heard', () => {
  it('matches the two lines of words', () => {
    expect(wordsHeard(['The', 'cat', 'sat', 'down.'], ['the', 'cap', 'sat', 'down'])).toEqual([true, false, true, true])
    expect(wordsHeard(['one', 'two', 'three'], ['one', 'three'])).toEqual([true, false, true])
    expect(wordsHeard(['one', 'two'], [])).toEqual([false, false])
  })
  it('takes the same words written apart or together as heard', () => {
    expect(wordsHeard(['any', 'one', 'there'], ['anyone', 'there'])).toEqual([true, true, true])
    expect(wordsHeard(['an', 'airport', 'bus'], ['an', 'air', 'port', 'bus'])).toEqual([true, true, true])
    expect(wordsHeard(['we’re', 'off'], ["we're", 'off'])).toEqual([true, true])
  })
})

describe('a join that sounds clipped', () => {
  const p = cut(0.2)
  const joins = joinsOf(p)
  /** “delta” is cut while it is still said; “golf” starts a moment after the cut. */
  const talking = loud(12, [[2.15, 2.2]])
  it('is listed with its word, its time and a fix', () => {
    const { findings, unclear } = clippedJoins(p, joins, listen(after.map((w) => (w === 'delta' ? 'dell' : w))), talking)
    expect(unclear).toBe(0)
    expect(findings).toHaveLength(1)
    expect(findings[0]).toMatchObject({ kind: 'join-clipped', from: 'file', sure: 'check', t: 2.15, join: { side: 'end', word: 'delta', src: 2.15 } })
    expect(findings[0].what).toContain('“delta” sounds clipped')
  })
  it('isn’t one whose word was heard and runs straight into the word cut away', () => {
    const close = project(transcript(words.map((w) => ({ ...w, end: w.start + 0.6 }))))
    const q = cutSourceRanges(close.p, close.id, [{ start: 2.4, end: 3.6 }])
    expect(joinsOf(q).map((j) => j.glued)).toEqual([true, true])
    expect(clippedJoins(q, joinsOf(q), listen(after), loud(12)).findings).toEqual([])
    // and one that came back wrong is
    expect(clippedJoins(q, joinsOf(q), listen(after.map((w) => (w === 'golf' ? 'off' : w))), loud(12)).findings.map((f) => [f.join!.word, f.fix])).toEqual([['golf', undefined]])
  })
  it('is one with sound where there should be a pause, though the model filled the word in', () => {
    const far = project(transcript(words.map((w, i) => (i < 4 ? w : i < 6 ? { ...w, start: w.start + 0.2, end: w.end + 0.2 } : { ...w, start: w.start + 0.4, end: w.end + 0.4 }))))
    const q = cutSourceRanges(far.p, far.id, [{ start: 2.1, end: 3.9 }])
    const js = joinsOf(q)
    expect(js.map((j) => [j.word, j.glued])).toEqual([['delta', false], ['golf', false]])
    expect(clippedJoins(q, js, listen(after), loud(12, [[2.1, 2.3]])).findings.map((f) => f.join!.word)).toEqual(['delta'])
    expect(clippedJoins(q, js, listen(after), some(12)).findings).toEqual([])
  })
  it('one between words that run together is listed when both the words and the sound say so', () => {
    const close = project(transcript(words.map((w) => ({ ...w, end: w.start + 0.6 }))))
    const q = cutSourceRanges(close.p, close.id, [{ start: 2.4, end: 3.6 }])
    expect(clippedJoins(q, joinsOf(q), listen(after.map((w) => (w === 'golf' ? 'off' : w))), some(12)).findings).toEqual([])
  })
  it('old word times, which hide the pauses, don’t say words run together', () => {
    const { sounds: _s, ...old } = transcript(words.map((w) => ({ ...w, end: w.start + 0.6 })))
    const o = project(old)
    expect(joinsOf(cutSourceRanges(o.p, o.id, [{ start: 2.3, end: 3.6 }])).map((j) => j.glued)).toEqual([false, false])
  })
  it('isn’t one where the cut is in the quiet, whatever the model wrote', () =>
    expect(clippedJoins(p, joins, listen(after.map((w) => (w === 'delta' ? 'dell' : w))), loud(12, [[2.05, 2.2]])).findings).toEqual([]))
  it('isn’t a word the model got wrong somewhere else', () => expect(clippedJoins(p, joins, listen(after.map((w) => (w === 'bravo' ? 'brava' : w))), some(12)).findings).toEqual([]))
  it('says nothing when most of the words are others, and counts those joins', () =>
    expect(clippedJoins(p, joins, listen('quite another thing said here over music all the way along'.split(' ')), loud(12))).toEqual({ findings: [], unclear: 2 }))
  it('in an export of part of the timeline, is placed on the timeline', () => {
    const range = { from: 1, to: 8 }
    const heard = [{ start: 0, end: 6, words: after.slice(1).map((w) => (w === 'delta' ? 'dell' : w)) }]
    expect(clippedJoins(p, joinsOf(p, range), heard, loud(7, [[1.15, 1.2]]), 1).findings.map((f) => f.t)).toEqual([2.15])
  })

  it('gets room from its fix, and the captions after it stay on their words', () => {
    const q = captioned(p)
    const { findings } = clippedJoins(q, joins, listen(after.map((w) => (w === 'delta' ? 'dell' : w))), talking)
    const fixed = applyFixes(q, findings)
    const [left, right] = mainTrack(fixed)!.items
    expect(itemEnd(left)).toBeCloseTo(2.15 + JOIN_ROOM, 3)
    expect(right.start).toBeCloseTo(2.15 + JOIN_ROOM, 3)
    const caps = fixed.tracks.find((t) => t.id === 'cap')!.items as CaptionItem[]
    const golf = itemWords(fixed, right.id).find((w) => w.w === 'golf')!
    expect(caps.find((c) => c.text === 'golf')!.start).toBeCloseTo(golf.start, 2)
    expect(joinChanged(fixed, findings[0])).toBe(true)
    expect(fileFindingsNow(fixed, findings, checkProject(fixed))).toEqual([])
  })
  it('gives the word after the cut room before it', () => {
    const { findings } = clippedJoins(p, joins, listen(after.map((w) => (w === 'golf' ? 'off' : w))), some(12))
    const fixed = applyFixes(p, findings)
    const right = mainTrack(fixed)!.items[1] as { id: string; in: number; start: number }
    expect(right.in).toBeCloseTo(3.55 - JOIN_ROOM, 3)
    expect(right.start).toBeCloseTo(2.15, 3)
  })
  it('follows its clip when an earlier edit moves it, and its fix still lands there', () => {
    const { findings } = clippedJoins(p, joins, listen(after.map((w) => (w === 'delta' ? 'dell' : w))), talking)
    const left = mainTrack(p)!.items[0]
    const earlier = cutSourceRanges(p, left.id, [{ start: 0.5, end: 1.0 }])
    // the cut piece keeps the id on its left part: the right part is another clip, so the finding goes with it
    const own = fileFindingsNow(earlier, findings, [])
    expect(own).toEqual([])
    const trimmed = applyFixes(p, [{ t: 0, fix: { label: '', ops: [{ type: 'trim', itemId: left.id, edge: 'start', t: 0.55 }] } }])
    const moved = fileFindingsNow(trimmed, findings, [])
    expect(moved[0].t).toBeCloseTo(1.6, 2)
    expect(itemEnd(findItem(applyFixes(trimmed, moved), left.id)!.item)).toBeCloseTo(1.6 + JOIN_ROOM, 2)
  })
  it('isn’t said twice when the timeline shows the cut inside the word', () => {
    const { findings } = clippedJoins(p, joins, listen(after.map((w) => (w === 'delta' ? 'dell' : w))), talking)
    const own = checkProject(p)
    expect(own.some((f) => f.kind === 'cut-mid-word')).toBe(true)
    expect(fileFindingsNow(p, findings, own)).toEqual([])
  })
})

describe('captions over the pauses', () => {
  it('stay up over a short one and go after a long one', () => {
    const ws = ['one', 'two.', 'three', 'four.', 'five', 'six.'].map((w, i) => ({ w, start: i * 0.5 + (i > 1 ? 0.4 : 0) + (i > 3 ? 2 : 0), end: i * 0.5 + 0.5 + (i > 1 ? 0.4 : 0) + (i > 3 ? 2 : 0) }))
    const lines = captionLines(ws, 2, 1 / 30)
    expect(lines.map((l) => [l.start, Math.round((l.start + l.duration) * 100) / 100])).toEqual([[0, 1.4], [1.4, 2.55], [4.4, 5.55]])
  })
})

describe('quiet between words', () => {
  it('is a gap less the sounds in it', () => {
    const tr = { sounds: [{ start: 2, end: 2.4 }, { start: 9, end: 9.5 }] }
    expect(quietParts(tr, 1, 4)).toEqual([{ start: 1, end: 2 }, { start: 2.4, end: 4 }])
    expect(quietParts(tr, 2.1, 2.3)).toEqual([])
    expect(quietParts({}, 1, 4)).toEqual([{ start: 1, end: 4 }])
  })
  it('Remove pauses cuts those, before the first word and after the last too, and keeps what makes a sound', () => {
    const ws = [{ w: 'Hello', start: 2, end: 2.5 }, { w: 'there', start: 5, end: 5.5 }]
    const { p, id } = project(transcript(ws, [{ start: 3.5, end: 4 }]))
    // one fixed level for everyone, which the words know better than
    p.assets.a1.silences = [{ start: 2.2, end: 5.2 }]
    const spans = mainTrack(removeSilences(p, id, 0.6, 0.1))!.items.map((i) => {
      const v = i as { in: number; duration: number }
      return [v.in, v.in + v.duration].map((n) => Math.round(n * 100) / 100)
    })
    expect(spans).toEqual([[0, 0.1], [1.9, 2.6], [3.4, 4.1], [4.9, 5.6], [11.9, 12]])
  })
  it('a transcript from before the times were matched needs them; one from a file or matched already doesn’t', () => {
    const { sounds: _s, ...old } = transcript()
    expect(wordsNeedTiming(old)).toBe(true)
    expect(wordsNeedTiming(transcript())).toBe(false)
    expect(wordsNeedTiming({ ...old, engine: 'import' })).toBe(false)
    expect(wordsNeedTiming(undefined)).toBe(false)
  })
})
