// The drawing styles ("Motion-graphics breadth", part 5d adds Pixel art, Neon, Papercut and 3D chart).
import { describe, expect, it } from 'vitest'
import { DRAWING_STYLES, drawingStyleOf, is3dDrawingStyle, isBlenderStyle, isLottieStyle } from './drawingStyles'
import { finishFor, hasFinish, styleFinish } from './finish'
import { drawingFamily, shotsFor } from './shots'

describe('the four newer drawing styles (part 5d)', () => {
  it('are offered with a label and a line, and known as themselves', () => {
    for (const [id, label] of [['pixelart', 'Pixel art'], ['neon', 'Neon'], ['papercut', 'Papercut'], ['chart3d', '3D chart']] as const) {
      const s = DRAWING_STYLES.find((d) => d.id === id)
      expect(s?.label).toBe(label)
      expect(s?.about.length).toBeGreaterThan(30)
      expect(drawingStyleOf(id)).toBe(id)
    }
    expect(new Set(DRAWING_STYLES.map((d) => d.id)).size).toBe(DRAWING_STYLES.length)
    expect(DRAWING_STYLES.find((d) => d.id === 'neon')?.about).toMatch(/flicker on the music’s beat/)
  })

  it('3D chart is a 3D style (the 3D stage, the 3D shots, a finish of its own: Soft glow); the other three are 2D drawings', () => {
    expect(is3dDrawingStyle('chart3d')).toBe(true)
    expect(drawingFamily('chart3d')).toBe('3d')
    expect(shotsFor('chart3d').map((s) => s.id)).toContain('orbit')
    expect(shotsFor('chart3d').map((s) => s.id)).toContain('count-up')
    expect(styleFinish('chart3d')).toBe('soft')
    expect(finishFor('cinematic', 'chart3d')).toBe('cinematic')
    for (const id of ['pixelart', 'neon', 'papercut']) {
      expect(is3dDrawingStyle(id)).toBe(false)
      expect(isBlenderStyle(id) || isLottieStyle(id)).toBe(false)
      expect(drawingFamily(id)).toBe('2d')
      expect(hasFinish(id)).toBe(false)
      expect(shotsFor(id).map((s) => s.id)).toContain('push-in')
    }
  })
})

describe('Blackboard maths ("Cut-outs, websites, physics and maths", part 6a)', () => {
  it('is a 2D drawing style with a label and a line, the 2D shots and no finish', () => {
    const s = DRAWING_STYLES.find((d) => d.id === 'mathboard')
    expect(s?.label).toBe('Blackboard maths')
    expect(s?.about).toMatch(/^Formulas, graphs and working-out written in chalk on a dark board/)
    expect(drawingStyleOf('mathboard')).toBe('mathboard')
    expect(is3dDrawingStyle('mathboard') || isBlenderStyle('mathboard') || isLottieStyle('mathboard')).toBe(false)
    expect(drawingFamily('mathboard')).toBe('2d')
    expect(hasFinish('mathboard')).toBe(false)
    expect(shotsFor('mathboard').map((x) => x.id)).toContain('push-in')
  })
})
