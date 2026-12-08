import { describe, expect, it } from 'vitest'
import { DRAWING_STYLES } from './drawingStyles'
import { SHOTS, SHOT_IDS, drawingFamily, shotFor, shotLabel, shotOf, shotsFor, varyShots } from './shots'
import type { ScriptScene } from './types'

const drawn = (id: string, shot?: string): ScriptScene => ({ id, title: id, headline: '', narration: 'n', footage: [], visual: { kind: 'drawn', prompt: `p ${id}`, ...(shot ? { shot } : {}) } })
const text = (id: string): ScriptScene => ({ id, title: id, headline: '', narration: 'n', footage: [], visual: { kind: 'motion', points: [] } })
const shotsOf = (scenes: ScriptScene[]) => scenes.map((s) => (s.visual?.kind === 'drawn' ? (s.visual.shot ?? '-') : 'text'))

describe('named shots', () => {
  it('each drawing style belongs to one family, and every family has shots', () => {
    expect(drawingFamily('clean')).toBe('2d')
    expect(drawingFamily('watercolour')).toBe('2d')
    expect(drawingFamily('studio3d')).toBe('3d')
    expect(drawingFamily('isometric3d')).toBe('3d')
    expect(drawingFamily('blender')).toBe('blender')
    expect(drawingFamily('lottie')).toBe('lottie')
    expect(drawingFamily(undefined)).toBe('2d')
    expect(drawingFamily('nonsense')).toBe('2d')
    for (const st of DRAWING_STYLES) expect(shotsFor(st.id).length, st.id).toBeGreaterThanOrEqual(5)
  })

  it('a shot the style can’t use is left to Producer: Lottie has no camera to push, pull or orbit', () => {
    expect(SHOT_IDS).toEqual(SHOTS.map((s) => s.id))
    expect(shotsFor('clean').map((s) => s.id)).toEqual(SHOT_IDS)
    expect(shotsFor('blender').map((s) => s.id)).toEqual(SHOT_IDS)
    expect(shotsFor('lottie').map((s) => s.id)).toEqual(['build-up', 'count-up', 'side-by-side', 'follow-path', 'hero'])
    expect(shotFor('orbit', 'studio3d')).toBe('orbit')
    expect(shotFor('orbit', 'lottie')).toBeUndefined()
    expect(shotFor('hero', 'lottie')).toBe('hero')
    expect(shotFor('auto', 'clean')).toBeUndefined()
    expect(shotFor('spin', 'clean')).toBeUndefined()
    expect(shotOf('pull-back')).toBe('pull-back')
    expect(shotOf(undefined)).toBeUndefined()
    expect(shotLabel('follow-path')).toBe('Follow the path')
  })

  it('the writer’s shots are kept, but never the same twice in a row, and only where the style can use them', () => {
    expect(shotsOf(varyShots([drawn('a', 'orbit'), drawn('b', 'push-in'), drawn('c', 'orbit')], 'clean'))).toEqual(['orbit', 'push-in', 'orbit'])
    // the second of two the same goes to Producer; the third may have it again, since the one before it had none
    expect(shotsOf(varyShots([drawn('a', 'orbit'), drawn('b', 'orbit'), drawn('c', 'orbit')], 'clean'))).toEqual(['orbit', '-', 'orbit'])
    // a scene between them that isn't drawn breaks the run
    expect(shotsOf(varyShots([drawn('a', 'hero'), text('t'), drawn('b', 'hero')], 'clean'))).toEqual(['hero', 'text', 'hero'])
    // Lottie: an orbit is dropped, and the build-up after it stays
    expect(shotsOf(varyShots([drawn('a', 'orbit'), drawn('b', 'build-up'), drawn('c', 'nonsense')], 'lottie'))).toEqual(['-', 'build-up', '-'])
    // a scene with nothing to change is the same object
    const keep = drawn('a', 'hero')
    expect(varyShots([keep], 'clean')[0]).toBe(keep)
    // the rest of the visual is kept
    expect(varyShots([drawn('a', 'hero'), drawn('b', 'hero')], 'clean')[1].visual).toEqual({ kind: 'drawn', prompt: 'p b' })
  })
})
