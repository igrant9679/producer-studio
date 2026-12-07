// "Memory", part 4b: the graphics library. Matching by code (the same kind and words, a picture of the same thing),
// what a moment given a saved graphic looks like (a picture drawn and free, a card in the brand's current colours),
// "Make a new one", and whether a graphic the AI picked fits what is said.
import { describe, expect, it } from 'vitest'
import type { Beat, BeatGraphic } from './beats'
import { applyGraphics, placeBeats } from './overlays'
import { createProject } from './factory'
import { brandPalette } from './sceneStyle'
import { type SavedGraphic, fromSaved, graphicKey, libraryBeat, matchSaved, offerSaved, rankSaved, savedFits, searchSaved, unSaved } from './spaceGraphics'

const saved = (o: Partial<SavedGraphic> & { graphic: BeatGraphic }): SavedGraphic => ({ id: 'g1', name: 'x', uses: 1, lastUsedAt: 1, createdBy: 'u1', createdAt: Date.UTC(2026, 11, 3), ...o })
const beat = (o: Partial<Beat> & { graphic: BeatGraphic }): Beat => ({ id: 'b1', start: 20, end: 24, why: 'w', on: true, from: 'ai', ...o })
const asset = { id: 'a_pic', kind: 'video' as const, name: 'Boat (drawn)', src: 'x', width: 540, height: 960, duration: 6 }

describe('matching a moment with a saved graphic', () => {
  it('matches the same kind and words, whatever the case and punctuation; a term by its words alone', () => {
    expect(graphicKey({ kind: 'stat', value: '40%', label: 'of customers, renew' })).toBe(graphicKey({ kind: 'stat', value: '40%', label: 'Of Customers renew.' }))
    expect(graphicKey({ kind: 'stat', value: '40%', label: 'of customers renew' })).not.toBe(graphicKey({ kind: 'stat', value: '45%', label: 'of customers renew' }))
    expect(graphicKey({ kind: 'term', text: 'RAG', sub: 'Retrieval augmented generation' })).toBe(graphicKey({ kind: 'term', text: 'rag' }))
    expect(graphicKey({ kind: 'term', text: 'RAG' })).not.toBe(graphicKey({ kind: 'list', items: ['RAG', 'x'] }))
    expect(graphicKey({ kind: 'picture', description: 'A paper boat sails across.' })).toBe(graphicKey({ kind: 'picture', description: 'a paper boat sails across' }))
  })

  it('offers the most used of several, skips a picture whose animation is gone, and leaves moments already from the library', () => {
    const term = { kind: 'term' as const, text: 'RAG' }
    const lib = [saved({ id: 'g1', graphic: term, uses: 1 }), saved({ id: 'g2', graphic: { ...term, sub: 'Retrieval' }, uses: 5 }), saved({ id: 'g3', graphic: { kind: 'picture', description: 'A boat' }, picture: { assetId: 'gone', still: 's', rendered: 6 } })]
    const beats = [beat({ id: 'b1', graphic: { kind: 'term', text: 'rag' } }), beat({ id: 'b2', graphic: { kind: 'picture', description: 'a boat' } }), beat({ id: 'b3', graphic: term, library: { id: 'g1', savedAt: 0 } })]
    const m = matchSaved(beats, lib)
    expect([...m.entries()].map(([b, s]) => [b, s.id])).toEqual([['b1', 'g2']])
    expect(rankSaved(lib).map((s) => s.id)).toEqual(['g2', 'g1', 'g3'])
    expect(searchSaved(lib, 'retrieval').map((s) => s.id)).toEqual(['g2'])
  })
})

describe('a moment given a saved graphic', () => {
  it('a picture comes drawn, on and free (its still and animation); "Make a new one" takes it back off', () => {
    const s = saved({ id: 'gp', graphic: { kind: 'picture', description: 'A paper boat sails across' }, layout: 'screen', picture: { assetId: asset.id, still: 'data:image/webp;base64,AA', rendered: 6, asset, canRender: true } })
    const b = beat({ graphic: { kind: 'picture', description: 'a paper boat sails across' }, on: false })
    const [got] = offerSaved([b], [s])
    expect(got).toMatchObject({ on: true, layout: 'screen', library: { id: 'gp', savedAt: s.createdAt }, drawing: { still: s.picture!.still, asset, rendered: 6, saved: 'gp', description: 'A paper boat sails across' } })
    // rendered again at another length only when the library kept its drawing
    const kept = offerSaved([b], [{ ...s, picture: { ...s.picture!, canRender: false } }])[0]
    expect(kept.drawing?.asset).toBe(asset)
    expect(kept.drawing?.saved).toBeUndefined()
    const back = unSaved(got)
    expect(back.library).toBeUndefined()
    expect(back.drawing).toBeUndefined()
    expect(back.on).toBe(false)
    expect(back.graphic).toEqual(b.graphic)
  })

  it('a card is drawn in the brand’s current colours, whatever colours it was put on in', () => {
    const s = saved({ graphic: { kind: 'stat', value: '3×', label: 'faster' } })
    const p = createProject({ width: 1920, height: 1080 })
    const pb = placeBeats([fromSaved(beat({ graphic: { kind: 'stat', value: '3x', label: 'Faster' } }), s)], [], 60)
    const fills = (accent: string) =>
      applyGraphics(p, pb, brandPalette({ colors: [accent, '#111111', '#000000'], fonts: { headline: 'Inter', body: 'Inter' } }))
        .project.tracks.flatMap((t) => t.items)
        .map((i) => JSON.stringify(i))
        .join()
    expect(fills('#ff0055')).toContain('#ff0055')
    expect(fills('#00aa55')).toContain('#00aa55')
    expect(fills('#00aa55')).not.toContain('#ff0055')
  })

  it('put on from the Graphics tab: at the playhead, a picture for the length it was rendered at', () => {
    const s = saved({ id: 'gp', graphic: { kind: 'picture', description: 'A boat' }, picture: { assetId: asset.id, still: 's', rendered: 6, asset } })
    const [pb] = placeBeats([libraryBeat(s, 30)], [], 120)
    expect(pb.start).toBeCloseTo(30, 3)
    expect(pb.duration).toBeCloseTo(6, 3)
    expect(pb.beat.drawing?.asset).toBe(asset)
    const [card] = placeBeats([libraryBeat(saved({ graphic: { kind: 'term', text: 'RAG' } }), 10)], [], 120)
    expect(card.start).toBeCloseTo(10, 3)
    expect(card.duration).toBeCloseTo(4, 3)
  })
})

describe('a saved graphic the AI picked', () => {
  it('fits only when its number is said and most of its words are heard', () => {
    const stat: BeatGraphic = { kind: 'stat', value: '40%', label: 'of customers renew' }
    expect(savedFits(stat, 'and 40 percent of our customers renew every year')).toBe(true)
    expect(savedFits(stat, 'and 45 percent of our customers renew every year')).toBe(false)
    expect(savedFits({ kind: 'term', text: 'Data 360' }, 'we built Data 360 for this')).toBe(true)
    // one word in three heard is enough for a picture, not for a card
    expect(savedFits({ kind: 'term', text: 'Retrieval augmented generation' }, 'we use retrieval here')).toBe(false)
    expect(savedFits({ kind: 'list', items: ['Plan the shoot', 'Light the room', 'Record twice'] }, 'first plan it, then record')).toBe(false)
    expect(savedFits({ kind: 'picture', description: 'A paper boat sailing across a pond' }, 'imagine a little paper boat')).toBe(true)
  })
})
