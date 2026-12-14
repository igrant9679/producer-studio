import { describe, expect, it } from 'vitest'
import { addAsset, createProject, createTextItem, createVideoItem, deleteItems, splitItem, addItem, type Asset, type Project, type ReviewDecision } from './index'
import { anchorAt, badgeText, notesProgress, notesRequest, peopleLine, placeAnchor, placeNotes, reviewBadge, reviewLine, reviewState, samePerson, standing, timePieces, type ProjectReview, type TimePiece } from './review'

const d = (name: string, verdict: ReviewDecision['verdict'], at: number): ReviewDecision => ({ id: `${name}${at}`, exportId: 'e', verdict, name, at })
const talk: Asset = { id: 'as_talk', kind: 'video', name: 'talk.mp4', src: '/x', duration: 60, width: 1920, height: 1080 }
const roll: Asset = { id: 'as_roll', kind: 'video', name: 'roll.mp4', src: '/y', duration: 60, width: 1920, height: 1080 }

const edit = (): Project => addItem(addAsset(addAsset(createProject({ name: 'Cut' }), talk), roll), createVideoItem(talk, 0, { id: 'v1', duration: 60 }))
const main = (p: Project) => p.tracks.find((t) => t.main)!.items
/** Cut [a, b) out of the main clip at `a`, closing the gap. */
function cutOut(p0: Project, a: number, b: number): Project {
  const at = (p: Project, t: number) => main(p).find((i) => t > i.start && t < i.start + i.duration)!.id
  let p = splitItem(p0, at(p0, a), a).project
  p = splitItem(p, at(p, b), b).project
  return deleteItems(p, [main(p).find((i) => Math.abs(i.start - a) < 1e-6)!.id], { ripple: true })
}

describe('who answered what (step 18)', () => {
  it('each person’s last answer counts, and one asking for changes outweighs approvals', () => {
    expect(reviewState([])).toBe('waiting')
    expect(reviewState([d('Carla', 'approved', 1)])).toBe('approved')
    expect(reviewState([d('Carla', 'approved', 1), d('Bo', 'changes', 2)])).toBe('changes')
    expect(reviewState([d('Bo', 'approved', 3), d('Carla', 'approved', 1), d(' bo ', 'changes', 2)])).toBe('approved')
    expect(standing([d('Bo', 'changes', 2), d('Carla', 'approved', 1), d('BO', 'approved', 3)]).map((x) => [x.name, x.verdict])).toEqual([['Carla', 'approved'], ['BO', 'approved']])
    expect(samePerson('Ana  Maria', ' ana maria')).toBe(true)
    expect(samePerson('Ana', 'Anna')).toBe(false)
  })

  it('says it in one line, about the people it is about', () => {
    const r = (state: ProjectReview['state'], people: ReviewDecision[], over: Partial<ProjectReview> = {}): ProjectReview => ({ state, exportId: 'e', exportName: 'Cut 2', people, links: [], edited: false, ...over })
    expect(reviewLine(r('waiting', []))).toBe('Waiting for an answer on “Cut 2”')
    expect(reviewLine(r('changes', [d('Carla', 'approved', 1), d('Bo', 'changes', 2)]))).toBe('Bo asked for changes on “Cut 2”')
    expect(reviewLine(r('approved', [d('Carla', 'approved', 1), d('Bo', 'approved', 2)]))).toBe('Carla and Bo approved “Cut 2”')
    expect(peopleLine(['A', 'B', 'C'])).toBe('A, B and C')
    expect(peopleLine(['A', 'B', 'C', 'D'])).toBe('A, B and 2 others')
    // an approval is of what they saw, not of what came after
    const ok = r('approved', [d('Carla', 'approved', 1)])
    expect(badgeText(reviewBadge(ok))).toBe('Approved')
    expect(badgeText(reviewBadge({ ...ok, edited: true }))).toBe('Earlier version approved')
    expect(badgeText(reviewBadge({ ...ok, newer: { exportId: 'f', name: 'Cut 3', at: 1 } }))).toBe('Earlier version approved')
    expect(reviewBadge(r('waiting', [], { edited: true })).stale).toBe(false)
    expect(badgeText(reviewBadge(r('changes', [d('Bo', 'changes', 2)])))).toBe('Changes asked for')
  })
})

describe('notes follow the edit (step 18)', () => {
  it('a cut before a note moves it, a cut after doesn’t, and cutting its moment says so at the join', () => {
    const before = edit()
    const a = anchorAt(timePieces(before), 30)!
    expect(a).toMatchObject({ item: 'v1', asset: 'as_talk', src: 30, main: true })
    const earlier = timePieces(cutOut(before, 10, 15))
    expect(placeAnchor(earlier, a, 30).at).toBeCloseTo(25)
    expect(placeAnchor(earlier, a, 30).cut).toBeUndefined()
    expect(placeAnchor(timePieces(cutOut(before, 40, 45)), a, 30).at).toBeCloseTo(30)
    const gone = placeAnchor(timePieces(cutOut(before, 28, 34)), a, 30)
    expect(gone.cut).toBe(true)
    expect(gone.at).toBeCloseTo(28)
  })

  it('keeps to its moment through speed and playing backwards', () => {
    const p = edit()
    const fast = timePieces({ ...p, tracks: p.tracks.map((t) => (t.main ? { ...t, items: [{ ...createVideoItem(talk, 0, { id: 'v1', speed: 2 }), duration: 30 }] } : t)) })
    const a = anchorAt(timePieces(p), 30)!
    expect(placeAnchor(fast, a, 30).at).toBeCloseTo(15)
    const back: TimePiece[] = [{ item: 'v1', asset: 'as_talk', start: 0, duration: 60, from: 60, to: 0, main: true }]
    expect(placeAnchor(back, a, 30).at).toBeCloseTo(30)
    expect(placeAnchor(back, { ...a, src: 10 }, 10).at).toBeCloseTo(50)
  })

  it('reads the main clip, not what lies over it; and the same clip used again elsewhere doesn’t take the note', () => {
    let p = addItem(edit(), { ...createVideoItem(roll, 20, { id: 'o1' }), duration: 20 }, undefined)
    const over = timePieces(p)
    expect(over[0].item).toBe('v1')
    expect(anchorAt(over, 30)!.item).toBe('v1')
    // the talk shown again as a cutaway, with the same moment in it
    const twice: TimePiece[] = [{ item: 'x', asset: 'as_talk', start: 29, duration: 10, from: 25, to: 35 }, { item: 'v9', asset: 'as_talk', start: 0, duration: 55, from: 5, to: 60, main: true }]
    expect(placeAnchor(twice, anchorAt(over, 30)!, 30).at).toBeCloseTo(25)
    // and with the note's own clip still there, it is that one
    expect(placeAnchor([{ ...twice[1], item: 'v1' }, { item: 'v2', asset: 'as_talk', start: 55, duration: 60, from: 0, to: 60, main: true }], anchorAt(over, 30)!, 90).at).toBeCloseTo(25)
  })

  it('a shot swapped for another keeps the note on the item; a clip gone altogether says so; the very end counts', () => {
    const a = { item: 'v1', asset: 'as_talk', src: 30, offset: 30, main: true }
    expect(placeAnchor([{ item: 'v1', asset: 'as_roll', start: 5, duration: 60, from: 0, to: 60, main: true }], a, 30)).toEqual({ at: 35 })
    expect(placeAnchor([{ item: 'v7', asset: 'as_roll', start: 0, duration: 20, from: 0, to: 20, main: true }], a, 30)).toEqual({ at: 20, cut: true })
    expect(placeAnchor([], a, 30)).toEqual({ at: 0, cut: true })
    expect(anchorAt(timePieces(edit()), 60)).toMatchObject({ item: 'v1', src: 60 })
    expect(anchorAt(timePieces(edit()), 75)).toBeUndefined()
  })

  it('titles count and captions don’t; a comment from before has no anchor and keeps its time', () => {
    const p = addItem(createProject({ name: 'T' }), { ...createTextItem(2), id: 't1', duration: 4 })
    expect(anchorAt(timePieces(p), 3)).toEqual({ item: 't1', src: 1, offset: 1 })
    const captions = { ...p, tracks: [{ ...p.tracks[0], id: 'cc', kind: 'caption' as const, main: undefined, items: [{ ...createTextItem(0), id: 'c1', duration: 9 }] }] }
    expect(timePieces(captions)).toEqual([])
    const list = [{ at: 7 }, {}, { at: 3, anchor: { item: 'gone', src: 1, offset: 1 } }]
    expect(placeNotes(list, timePieces(p))).toEqual([{ at: 7 }, {}, { at: 3, cut: true, anchor: { item: 'gone', src: 1, offset: 1 } }])
  })
})

describe('the list (step 18)', () => {
  it('counts threads, not replies', () => {
    expect(notesProgress([{ resolved: { at: 1 } }, {}, { parentId: 'a' }])).toEqual({ total: 2, done: 1, left: 1 })
  })

  it('asks the assistant for the last one first, without the ones whose moment is gone', () => {
    const text = notesRequest([{ at: 5, body: 'Trim the “um”' }, { body: 'Warmer\ncolours', replies: [{ body: 'agreed' }] }, { at: 72.4, body: 'Logo bigger' }, { at: 9, cut: true, body: 'Gone' }])
    expect(text.split('\n').slice(1)).toEqual(['- At 1:12: “Logo bigger”', '- At 0:05: “Trim the “um””', '- The whole video: “Warmer colours / agreed”'])
    expect(notesRequest(Array.from({ length: 30 }, (_, i) => ({ at: i, body: `n${i}` }))).split('\n')).toHaveLength(21)
  })
})
