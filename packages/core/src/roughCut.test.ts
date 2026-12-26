import { describe, expect, it } from 'vitest'
import { cleanShapes, needsSketch, plainShapes, roughChanges, roughChangesLine, roughIsCurrent, sketchKey, sketchNote, sketchSvg, svgUrl, withFound } from './roughCut'
import type { ProducerMeta, ScriptScene } from './types'

const brief: NonNullable<ProducerMeta['brief']> = { title: 'T', audience: '', goal: '', tone: '', template: 'studio-dark', voice: 'af_heart', aspect: '16:9' }
const scene = (id: string, visual?: ScriptScene['visual'], more: Partial<ScriptScene> = {}): ScriptScene => ({ id, title: id, headline: 'H', narration: 'Words', footage: [], ...(visual ? { visual } : {}), ...more })
const drawn = scene('s01', { kind: 'drawn', prompt: 'A fox runs' })

describe('what needs a sketch', () => {
  it('is a paid picture not made yet, or a drawing made in another style', () => {
    expect(needsSketch(drawn, brief)).toBe(true)
    expect(needsSketch(scene('a', { kind: 'image', prompt: 'x', assetId: 'as_1' }), brief)).toBe(false)
    expect(needsSketch(scene('a', { kind: 'stock', query: 'x' }), brief)).toBe(false)
    expect(needsSketch(scene('a'), brief)).toBe(false)
    const made = scene('a', { kind: 'drawn', prompt: 'x', assetId: 'as_1', style: 'studio3d' })
    expect(needsSketch(made, { ...brief, drawingStyle: 'studio3d' })).toBe(false)
    expect(needsSketch(made, brief)).toBe(true)
  })
  it('is sketched again when its description, shot, style or shape changes, and not for its words', () => {
    const k = sketchKey(drawn, brief)
    expect(sketchKey({ ...drawn, narration: 'Other' } as ScriptScene, brief)).toBe(k)
    expect(sketchKey(scene('s01', { kind: 'drawn', prompt: 'A fox sleeps' }), brief)).not.toBe(k)
    expect(sketchKey(scene('s01', { kind: 'image', prompt: 'A fox runs' }), brief)).not.toBe(k)
    expect(sketchKey(drawn, { ...brief, aspect: '9:16' })).not.toBe(k)
    expect(sketchKey(drawn, { ...brief, drawingStyle: 'studio3d' })).not.toBe(k)
  })
})

describe('what changed since', () => {
  const scenes = [drawn, scene('s02', { kind: 'motion', points: ['A', 'B'] }), scene('s03', { kind: 'photo', query: 'bakery' })]
  const rough = { brief, scenes }
  it('is nothing for the media found, an empty choice said out loud, or keys in another order', () => {
    const now = [drawn, { ...scenes[1], voice: { assetId: 'v', duration: 1 } }, scene('s03', { kind: 'photo', query: 'bakery', assetId: 'as_9' })]
    const c = roughChanges(rough, { ...brief, captions: true, music: 'off', soundEffects: true }, now)
    expect(roughIsCurrent(c)).toBe(true)
    expect(roughChangesLine(c)).toBe('')
  })
  it('names changed scenes, dropped ones, a new order and the brief', () => {
    const c = roughChanges(rough, { ...brief, voice: 'am_eric' }, [scenes[2], { ...drawn, narration: 'New words' }])
    expect(c).toEqual({ scenes: ['s01'], dropped: 1, moved: true, brief: ['voice'] })
    expect(roughChangesLine(c)).toBe('1 scene changed, 1 dropped, the order changed and the brief’s voice changed since this rough cut.')
    // a new scene is a changed one, and moves nothing
    expect(roughChanges(rough, brief, [...scenes, scene('s04')])).toEqual({ scenes: ['s04'], dropped: 0, moved: false, brief: [] })
  })
  it('puts what was found on scenes that still ask for it, and never touches a paid one', () => {
    const found = [scene('s01', { kind: 'drawn', prompt: 'A fox runs', assetId: 'no' }), { ...scenes[1], voice: { assetId: 'v2', duration: 2 } }, scene('s03', { kind: 'photo', query: 'bakery', assetId: 'as_9' })]
    const out = withFound([drawn, { ...scenes[1], narration: 'Edited meanwhile' }, scenes[2]], found)
    expect(out[0]).toBe(drawn)
    expect(out[1].voice).toBeUndefined()
    expect(out[2].visual).toEqual({ kind: 'photo', query: 'bakery', assetId: 'as_9' })
    expect(withFound([scene('s03', { kind: 'photo', query: 'cafe' })], found)[0].visual).toEqual({ kind: 'photo', query: 'cafe' })
  })
})

describe('the sketch', () => {
  it('keeps shapes that can be drawn, inside the frame or just over it', () => {
    const got = cleanShapes(
      [
        { shape: 'box', tone: 'ink', filled: true, points: [10, 10, 9999, 20] },
        { shape: 'oval', tone: 'pink', filled: 'yes', points: [80, 45, 5, 5, 7] },
        { shape: 'line', tone: 'mid', filled: false, points: [0, 0, 10] },
        { shape: 'curve', tone: 'accent', filled: false, points: [0, 0, 10, 10, 20] },
        { shape: 'star', points: [1, 2, 3, 4] },
        { shape: 'oval', tone: 'ink', points: [1, 2, 'x', 4] },
        { shape: 'box', tone: 'ink', points: [1, 2, -4, 4] },
        null,
      ],
      '16:9',
    )
    expect(got).toEqual([
      { shape: 'box', tone: 'ink', filled: true, points: [10, 10, 200, 20] },
      { shape: 'oval', tone: 'ink', filled: false, points: [80, 45, 5, 5] },
      { shape: 'curve', tone: 'accent', filled: false, points: [0, 0, 10, 10] },
    ])
    expect(cleanShapes('no', '16:9')).toEqual([])
    expect(cleanShapes(Array(99).fill({ shape: 'line', tone: 'ink', filled: false, points: [1, 1, 2, 2] }), '1:1')).toHaveLength(28)
  })
  it('is an SVG of the video’s shape and colours with nothing of anyone’s text in it', () => {
    const pal = { canvas: '#101820', ink: '#ffffff', accent: '"/><script>' }
    for (const aspect of ['16:9', '9:16', '1:1'] as const)
      for (const kind of ['image', 'aiVideo', 'drawn'] as const) {
        const svg = sketchSvg(plainShapes({ kind, prompt: '<b>' }, aspect), aspect, pal)
        expect(svg).toMatch(/^<svg .*<\/svg>$/)
        expect(svg).not.toMatch(/script|<b>|NaN|undefined/)
        expect(cleanShapes(plainShapes({ kind, prompt: 'x' }, aspect), aspect).length).toBeGreaterThanOrEqual(3)
      }
    expect(sketchSvg([], '9:16', pal)).toContain('viewBox="0 0 90 160"')
    expect(svgUrl('<svg/>')).toBe('data:image/svg+xml;charset=utf-8,%3Csvg%2F%3E')
  })
  it('says what will be made, cut at a word', () => {
    expect(sketchNote({ kind: 'aiVideo', prompt: ' A fox\n runs ' })).toBe('Sketch. Will be an AI clip: A fox runs')
    expect(sketchNote({ kind: 'image', prompt: 'one two, three four' }, 9)).toBe('Sketch. Will be an AI picture: one two…')
    expect(sketchNote({ kind: 'photo', query: 'x' })).toBe('')
  })
})
