import { describe, expect, it } from 'vitest'
import { FINISHES, FINISH_IDS, FINISH_LOOK, finishFor, finishLabel, finishOf, hasFinish, styleFinish } from './finish'

describe('a 3D scene’s finish', () => {
  it('each 3D style and Blender has its own; flat styles have none', () => {
    expect(styleFinish('studio3d')).toBe('cinematic')
    expect(styleFinish('clay3d')).toBe('soft')
    expect(styleFinish('isometric3d')).toBe('clean')
    expect(styleFinish('blender')).toBe('soft')
    for (const s of ['clean', 'lottie', undefined, 'nonsense']) {
      expect(hasFinish(s)).toBe(false)
      expect(styleFinish(s)).toBeUndefined()
    }
  })

  it('the person’s choice wins where the style has finishes; anything else is the style’s own', () => {
    expect(finishFor('clean', 'studio3d')).toBe('clean')
    expect(finishFor('cinematic', 'isometric3d')).toBe('cinematic')
    expect(finishFor(undefined, 'studio3d')).toBe('cinematic')
    expect(finishFor('glossy', 'clay3d')).toBe('soft')
    expect(finishFor('cinematic', 'clean')).toBeUndefined()
    expect(finishFor('soft', 'lottie')).toBeUndefined()
    expect(finishOf('soft')).toBe('soft')
    expect(finishOf('Soft')).toBeUndefined()
    expect(finishLabel('cinematic')).toBe('Cinematic')
  })

  it('Clean does nothing, Soft glow only glows, Cinematic glows and focuses; every finish has a look', () => {
    expect(FINISH_IDS).toEqual(FINISHES.map((f) => f.id))
    expect(Object.keys(FINISH_LOOK).sort()).toEqual([...FINISH_IDS].sort())
    expect(FINISH_LOOK.clean).toEqual({ glow: 0, focus: 0 })
    expect(FINISH_LOOK.soft.glow).toBeGreaterThan(0)
    expect(FINISH_LOOK.soft.focus).toBe(0)
    expect(FINISH_LOOK.cinematic.glow).toBeGreaterThan(0)
    expect(FINISH_LOOK.cinematic.focus).toBeGreaterThan(0)
    for (const l of Object.values(FINISH_LOOK)) for (const v of [l.glow, l.focus]) expect(v >= 0 && v <= 1).toBe(true)
  })
})
