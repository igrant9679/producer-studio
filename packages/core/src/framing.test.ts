// Graphics over footage, part 2b: where the person is, which side is free, and whether a graphic covers their face.
import { describe, expect, it } from 'vitest'
import type { Beat } from './beats'
import { COVER_LIMIT, beatsForFraming, cleanPersonBox, faceCovered, framingFromFrames, freeSideOf, sideFor } from './framing'
import { graphicBox } from './overlays'

const W = { width: 1920, height: 1080 }

describe('a person box as the AI gave it', () => {
  it('kept inside the frame and the right way round; a sliver or nonsense is no box', () => {
    expect(cleanPersonBox({ left: 0.6, right: 0.2, top: -0.1, bottom: 1.4 })).toEqual({ left: 0.2, right: 0.6, top: 0, bottom: 1 })
    expect(cleanPersonBox({ left: 0.5, right: 0.51, top: 0, bottom: 1 })).toBeNull()
    expect(cleanPersonBox({ left: Number.NaN, right: 0.5, top: 0, bottom: 1 })).toBeNull()
    expect(cleanPersonBox(null)).toBeNull()
  })
})

describe('which side is free', () => {
  it('the side away from the person; the right when either will do; neither when the person fills the frame', () => {
    expect(freeSideOf({ left: 0.08, right: 0.45, top: 0.1, bottom: 1 })).toBe('right')
    expect(freeSideOf({ left: 0.55, right: 0.92, top: 0.1, bottom: 1 })).toBe('left')
    expect(freeSideOf({ left: 0.43, right: 0.57, top: 0.1, bottom: 1 })).toBe('right')
    expect(freeSideOf({ left: 0.2, right: 0.8, top: 0.1, bottom: 1 })).toBe('neither')
    expect(freeSideOf(null)).toBe('right')
    expect(sideFor({ person: null, free: 'left', from: 'ai' })).toBe('left')
    expect(sideFor({ person: null, free: 'neither', from: 'ai' })).toBe('right')
    expect(sideFor(null)).toBe('right')
  })
})

/** Frames 64 × 36: a flat wall, and a person (detail that changes from frame to frame) in columns [a, b). */
function frames(a: number, b: number, n = 6): Uint8Array[] {
  let seed = 7
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff)
  return Array.from({ length: n }, () => {
    const f = new Uint8Array(64 * 36).fill(120)
    for (let y = 6; y < 36; y++) for (let x = a; x < b; x++) f[y * 64 + x] = Math.round(40 + rnd() * 180)
    return f
  })
}

describe('where the person is, from the picture alone', () => {
  it('the busy, moving part of the frame is the person; the free side is away from them', () => {
    const left = framingFromFrames(frames(6, 26), 64, 36)
    expect(left.from).toBe('picture')
    expect(left.person!.left).toBeLessThan(0.15)
    expect(left.person!.right).toBeGreaterThan(0.35)
    expect(left.person!.right).toBeLessThan(0.48)
    expect(left.person!.top).toBeGreaterThan(0.1)
    expect(left.free).toBe('right')
    const right = framingFromFrames(frames(40, 60), 64, 36)
    expect(right.free).toBe('left')
    const middle = framingFromFrames(frames(14, 50), 64, 36)
    expect(middle.free).toBe('neither')
  })

  it('a still, busy background (a bookshelf) loses to the person, who moves', () => {
    let seed = 3
    const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff)
    const fs = Array.from({ length: 6 }, () => {
      const f = new Uint8Array(64 * 36).fill(120)
      for (let y = 4; y < 36; y++) {
        // the shelf on the right: sharp but the same in every frame
        for (let x = 42; x < 62; x++) f[y * 64 + x] = (x + y) % 2 ? 90 : 170
        // the person on the left: softer detail, different in every frame
        for (let x = 4; x < 24; x++) f[y * 64 + x] = Math.round(40 + rnd() * 180)
      }
      return f
    })
    const out = framingFromFrames(fs, 64, 36)
    expect(out.person!.right).toBeLessThan(0.45)
    expect(out.free).toBe('right')
  })

  it('a flat picture has nobody in it', () => {
    const flat = Array.from({ length: 4 }, () => new Uint8Array(64 * 36).fill(90))
    expect(framingFromFrames(flat, 64, 36)).toEqual({ person: null, free: 'right', from: 'picture' })
    expect(framingFromFrames([], 64, 36).person).toBeNull()
  })
})

describe('whether a graphic covers the face', () => {
  const onRight = { left: 0.55, right: 0.9, top: 0.1, bottom: 1 }
  it('a panel over the person covers their face; the other side and a band below the head do not', () => {
    expect(faceCovered(graphicBox(W, 'panel', 'right'), W, onRight)).toBeGreaterThan(COVER_LIMIT)
    expect(faceCovered(graphicBox(W, 'panel', 'left'), W, onRight)).toBe(0)
    // a band low on the person's side sits over the shoulders, not the head
    expect(faceCovered(graphicBox(W, 'band', 'right'), W, { left: 0.4, right: 0.75, top: 0.08, bottom: 0.7 })).toBeLessThan(COVER_LIMIT)
    expect(faceCovered(graphicBox(W, 'panel', 'right'), W, null)).toBe(0)
  })
})

describe('the moments placed for the framing', () => {
  const b = (id: string, over: Partial<Beat> = {}): Beat => ({ id, start: 1, end: 2, graphic: { kind: 'stat', value: '3×', label: 'faster' }, why: '', on: true, from: 'ai', ...over })
  it('panels go on the free side unless the person chose one; with neither side free a panel becomes a band', () => {
    const out = beatsForFraming([b('a'), b('b', { side: 'right' }), b('c', { graphic: { kind: 'term', text: 'Acme' } })], { person: { left: 0.6, right: 0.9, top: 0, bottom: 1 }, free: 'left', from: 'ai' })
    expect(out.map((x) => x.side)).toEqual(['left', 'right', 'left'])
    const none = beatsForFraming([b('a'), b('w', { layout: 'screen' }), b('t', { graphic: { kind: 'term', text: 'Acme' } })], { person: { left: 0.2, right: 0.8, top: 0, bottom: 1 }, free: 'neither', from: 'picture' })
    expect(none.map((x) => x.layout)).toEqual(['band', 'screen', undefined])
    const same = [b('a')]
    expect(beatsForFraming(same, null)).toBe(same)
  })
})
