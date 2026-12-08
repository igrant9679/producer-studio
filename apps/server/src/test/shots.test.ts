// "Motion-graphics breadth", part 5a: named shots. The camera moves the drawing sandbox runs (media/shotCamera.ts, run
// here as the page runs it), the same moves in the Blender harness (Python, held equal), the shot in the drawing
// prompts, the writer picking one, and the 3D stage's s.shot in the real sandbox (needs the export's Chrome).
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { SHOT_IDS, shotsFor } from '@producer/core'
import { SHOT_DIRECTIONS, buildBlenderPrompt, buildDrawingPrompt, shotBlock, shotHelper } from '../ai/drawn'
import { IdeaScriptSchema, VisualSchema, drawnGuide, toSceneVisual } from '../ai/scenes'
import { HARNESS_PY } from '../media/blender'
import { DrawingError, type DrawingEnv, testDrawing } from '../media/drawing'
import { loadShotCamera } from '../media/shotCamera'
import { ctx } from '../context'
import { setup } from './helpers'

const cam = loadShotCamera()
const python = ['python3', 'python'].find((p) => spawnSync(p, ['-c', 'import sys; sys.exit(0 if sys.version_info >= (3, 8) else 1)'], { stdio: 'ignore' }).status === 0)

let chrome = false
beforeAll(async () => {
  await setup()
  chrome = !!ctx().config.chromePath && fs.existsSync(ctx().config.chromePath!)
}, 120_000)

const env: DrawingEnv = {
  width: 320,
  height: 180,
  fps: 10,
  duration: 2,
  words: [{ w: 'here', start: 0.5 }],
  palette: { canvas: '#101010', accent: '#ff5500', ink: '#ffffff' },
  fonts: { headline: 'Montserrat', body: 'Inter' },
}

describe('the shots’ camera moves', () => {
  it('there is one for every shot core names, and no other', () => {
    expect([...cam.SHOT_NAMES].sort()).toEqual([...SHOT_IDS].sort())
    expect(Object.keys(SHOT_DIRECTIONS).sort()).toEqual([...SHOT_IDS].sort())
  })

  it('a pose runs eased from its first value to its second, holds outside its times, and amount scales how far it strays', () => {
    expect(cam.shotPose('push-in', 0)).toEqual({ dist: 1, yaw: 0, lift: 0, side: 0 })
    expect(cam.shotPose('push-in', 1)).toEqual({ dist: 0.62, yaw: 0, lift: -0.2, side: 0 })
    expect(cam.shotPose('orbit', 0).yaw).toBeCloseTo(-0.6, 12)
    expect(cam.shotPose('orbit', 1).yaw).toBeCloseTo(0.6, 12)
    expect(cam.shotPose('orbit', 0.5).yaw).toBeCloseTo(0, 12)
    // eased: a quarter of the way through time is less than a quarter of the way through the move
    expect(cam.shotPose('push-in', 0.25).dist).toBeGreaterThan(1 - 0.38 * 0.25)
    // the hero eases out: most of the move early
    expect(cam.shotPose('hero', 0.25).lift).toBeGreaterThan(-1.4 + 1.5 * 0.5)
    // amount 0 is the usual camera; 0.5 half the move
    expect(cam.shotPose('orbit', 1, 0)).toEqual({ dist: 1, yaw: 0, lift: 0, side: 0 })
    expect(cam.shotPose('push-in', 1, 0.5).dist).toBeCloseTo(0.81, 12)
    expect(cam.shotK(-1, 0, 2)).toBe(0)
    expect(cam.shotK(1, 0, 2)).toBe(0.5)
    expect(cam.shotK(5, 0, 2)).toBe(1)
    expect(cam.shotK(1, 1, 1)).toBe(1)
    expect(() => cam.shotPose('spin', 0)).toThrow(/unknown shot "spin": use one of push-in/)
  })

  it('a point along a path goes by its length', () => {
    expect(cam.alongPath([[0, 0], [10, 0], [10, 10]], 0)).toEqual([0, 0])
    expect(cam.alongPath([[0, 0], [10, 0], [10, 10]], 0.25)).toEqual([5, 0])
    expect(cam.alongPath([[0, 0], [10, 0], [10, 10]], 0.75)).toEqual([10, 5])
    expect(cam.alongPath([[0, 0], [10, 0], [10, 10]], 1)).toEqual([10, 10])
    expect(cam.alongPath([[0, 0, 0], [0, 4, 3]], 0.5)).toEqual([0, 2, 1.5])
    expect(cam.alongPath([[3, 4]], 0.7)).toEqual([3, 4])
    expect(cam.alongPath([], 0.5)).toBeUndefined()
  })

  it('the 2D camera never shows past the frame’s edge, whatever the shot, time or focus', () => {
    const W = 1920
    const H = 1080
    const c2 = cam.makeCamera2d(W, H, 6)
    for (const name of SHOT_IDS)
      for (const focus of [undefined, [0, 0], [W, H], [W * 0.2, H * 0.8], [W / 2, H / 2]] as Array<[number, number] | undefined>)
        for (const amount of [1, 2, 4])
          for (let t = 0; t <= 6; t += 0.5) {
            const o = c2(t, name, { focus, amount, ...(name === 'follow-path' ? { path: [[50, 50], [W - 50, H / 2], [W / 3, H - 40]] } : {}) })
            const at = `${name} t=${t} focus=${focus} amount=${amount}`
            expect(o.scale, at).toBeGreaterThanOrEqual(1)
            expect(o.scale, at).toBeLessThanOrEqual(1.6)
            expect(o.x, at).toBeLessThanOrEqual(1e-6)
            expect(o.y, at).toBeLessThanOrEqual(1e-6)
            expect(W * o.scale + o.x, at).toBeGreaterThanOrEqual(W - 1e-6)
            expect(H * o.scale + o.y, at).toBeGreaterThanOrEqual(H - 1e-6)
          }
  })

  it('the 2D camera moves as its shot says: a push in closes in, a pull back opens out, an orbit pans, a path is followed', () => {
    const c2 = cam.makeCamera2d(1000, 600, 4)
    expect(c2(0, 'push-in').scale).toBe(1)
    expect(c2(4, 'push-in').scale).toBeGreaterThan(1.15)
    expect(c2(0, 'pull-back').scale).toBeGreaterThan(c2(4, 'pull-back').scale)
    // an orbit pans the other way at its end than at its start
    const a = c2(0, 'orbit')
    const b = c2(4, 'orbit')
    expect(Math.sign(a.x - (500 * (1 - a.scale))) * Math.sign(b.x - (500 * (1 - b.scale)))).toBe(-1)
    // by the whole of its pan (0.6 of a turn's worth: 7.2% of the width each way), the scale grown to cover it
    expect(a.x - 500 * (1 - a.scale)).toBeCloseTo(72, 6)
    expect(b.x - 500 * (1 - b.scale)).toBeCloseTo(-72, 6)
    // start and end are kept: before the start, the first pose
    expect(c2(1, 'push-in', { start: 2, end: 3 }).scale).toBe(1)
    expect(c2(3.5, 'push-in', { start: 2, end: 3 }).scale).toBe(c2(4, 'push-in').scale)
    // a path: the focus travels along it
    const path = [[100, 300], [900, 300]]
    expect(c2(0, 'follow-path', { path }).focus).toEqual([100, 300])
    expect(c2(4, 'follow-path', { path }).focus).toEqual([900, 300])
  })

  it('the Blender harness has the same moves, number for number', ({ skip }) => {
    if (!python) skip()
    const asks: Array<[string, number, number]> = []
    for (const n of SHOT_IDS) for (const k of [0, 0.1, 0.25, 0.5, 0.7, 1]) for (const a of [1, 0.5, 2]) asks.push([n, k, a])
    const r = spawnSync(python!, ['-I', HARNESS_PY(), '--shot', JSON.stringify(asks)], { encoding: 'utf8' })
    expect(r.status, r.stderr).toBe(0)
    const py = JSON.parse(r.stdout) as Array<{ dist: number; yaw: number; lift: number; side: number }>
    asks.forEach(([n, k, a], i) => {
      const js = cam.shotPose(n, k, a)
      for (const key of ['dist', 'yaw', 'lift', 'side'] as const) expect(py[i][key], `${n} ${k} ${a} ${key}`).toBeCloseTo(js[key], 12)
    })
  })
})

describe('the shot in the drawing’s prompt', () => {
  const base = { description: 'A lamp turns on', narration: 'Here it is.', headline: 'Light', env }
  it('2D, 3D, Lottie and Blender are each told the shot and how to call its camera', () => {
    const flat = buildDrawingPrompt({ ...base, style: 'watercolour', shot: 'push-in' })
    expect(flat).toContain(`SHOT: Push in. ${SHOT_DIRECTIONS['push-in']}`)
    expect(flat).toContain("env.camera2d(t, 'push-in'")
    expect(flat).toMatch(/the rule wins/)
    const three = buildDrawingPrompt({ ...base, style: 'studio3d', shot: 'orbit' })
    expect(three).toContain('SHOT: Orbit.')
    expect(three).toContain("s.shot('orbit', t,")
    expect(three).not.toContain('env.camera2d')
    const lottie = buildDrawingPrompt({ ...base, style: 'lottie', shot: 'build-up' })
    expect(lottie).toContain('SHOT: Build up.')
    expect(lottie).toContain('Motion graphics have no camera')
    const blender = buildBlenderPrompt({ ...base, shot: 'hero' })
    expect(blender).toContain('SHOT: Hero.')
    expect(blender).toContain("env.shot(st.camera, 'hero'")
    // a path is asked for only in the shot that follows one
    expect(shotHelper('3d', 'follow-path')).toContain('path: [[x, y, z], ...]')
    expect(shotHelper('3d', 'hero')).not.toContain('path')
  })

  it('no shot, one the style can’t use, or a drawing over footage: no SHOT, and the prompt is as it was', () => {
    const none = buildDrawingPrompt({ ...base, style: 'watercolour' })
    expect(none).not.toContain('SHOT:')
    expect(buildDrawingPrompt({ ...base, style: 'lottie', shot: 'orbit' })).toBe(buildDrawingPrompt({ ...base, style: 'lottie' }))
    expect(buildDrawingPrompt({ ...base, style: 'clean', shot: 'hero', overlay: true })).toBe(buildDrawingPrompt({ ...base, style: 'clean', overlay: true }))
    expect(buildBlenderPrompt(base)).not.toContain('SHOT:')
    expect(shotBlock(undefined, 'clean')).toBe('')
  })
})

describe('the writer picks a shot', () => {
  it('is shown the shots the video’s style can use', () => {
    const flat = drawnGuide('clean')
    for (const s of shotsFor('clean')) expect(flat).toContain(`${s.id} (`)
    const lottie = drawnGuide('lottie')
    expect(lottie).toContain('build-up (')
    expect(lottie).not.toContain('orbit (')
    expect(flat).toMatch(/never the same shot in two scenes in a row/)
  })

  it('its pick is kept on the scene; auto, nothing or nonsense leave it to the drawing AI', () => {
    const blank = IdeaScriptSchema.shape.scenes.element.shape.visual.parse({
      kind: 'drawn', points: [], diagramType: 'none', items: [], details: [], values: [], unit: '', center: '', leftTitle: '', leftPoints: [], rightTitle: '', rightPoints: [], prompt: 'A lamp turns on', query: '', mediaId: '', libraryId: '', animStyle: 'none', objects: [], labels: [],
    })
    // a reply without the field still reads
    expect(blank.shot).toBe('auto')
    expect(toSceneVisual(blank, ['drawn'])).toEqual({ kind: 'drawn', prompt: 'A lamp turns on' })
    expect(toSceneVisual({ ...blank, shot: 'orbit' }, ['drawn'])).toEqual({ kind: 'drawn', prompt: 'A lamp turns on', shot: 'orbit' })
    expect(IdeaScriptSchema.shape.scenes.element.shape.visual.parse({ ...blank, shot: 'spin' }).shot).toBe('auto')
    // a saved scene keeps its shot, and only a known one
    expect(VisualSchema.parse({ kind: 'drawn', prompt: 'p', shot: 'hero' })).toEqual({ kind: 'drawn', prompt: 'p', shot: 'hero' })
    expect(VisualSchema.safeParse({ kind: 'drawn', prompt: 'p', shot: 'spin' }).success).toBe(false)
  })
})

describe('the shots in the sandbox', () => {
  it('2D: env.camera2d moves the picture, the same at the same time; an unknown shot says which there are', async ({ skip }) => {
    if (!chrome) skip()
    const code = `function draw(ctx, t, env) {
      const cam = env.camera2d(t, 'push-in', { focus: [env.W / 2, env.H / 2] });
      cam.apply(ctx);
      ctx.fillStyle = env.palette.accent; ctx.fillRect(env.W / 2 - 20, env.H / 2 - 20, 40, 40);
    }`
    const [a, b] = await testDrawing(code, env, [0, 2])
    expect(a.equals(b)).toBe(false)
    const [again] = await testDrawing(code, env, [2])
    expect(again.equals(b)).toBe(true)
    const err = (await testDrawing(`function draw(ctx, t, env) { env.camera2d(t, 'spin') }`, env, [0]).catch((e) => e)) as DrawingError
    expect(err).toBeInstanceOf(DrawingError)
    expect(err.message).toMatch(/unknown shot "spin"/)
  })

  it('3D: s.shot poses the camera from its usual place, the distance and height the shot says', async ({ skip }) => {
    if (!chrome) skip()
    // the drawing checks the camera itself and fails when it is wrong (frames would only show that it moved)
    const code = `function draw(ctx, t, env) {
      const s = env.stage3d('main', (THREE, st) => { const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), env.material3d('#ff5500', 'matte')); st.add(m); return { m }; });
      const home = Math.hypot(1.4, 9);
      const r = s.shot('orbit', t, {});
      const d = r.position.distanceTo(r.target);
      if (Math.abs(d - 0.85 * home) > 1e-6) throw new Error('orbit distance ' + d);
      if (Math.abs(r.position.y - (0.8 + 0.85 * 1.4)) > 1e-6) throw new Error('orbit height ' + r.position.y);
      if (t === 0 && !(r.position.x < -1)) throw new Error('orbit starts to the left: ' + r.position.x);
      if (t >= env.duration && !(r.position.x > 1)) throw new Error('orbit ends to the right: ' + r.position.x);
      const h = s.shot('hero', 0, { target: [0, 1, 0] });
      if (Math.abs(h.position.y - Math.max(0.15, 1 + 0.9 * 1.2 - 1.4)) > 1e-6) throw new Error('hero starts low: ' + h.position.y);
      const p = s.shot('follow-path', env.duration, { path: [[-2, 0.5, 0], [2, 0.5, 0]] });
      if (p.target.distanceTo(new env.THREE.Vector3(2, 0.5, 0)) > 1e-6) throw new Error('the path ends at its last point');
      s.shot('orbit', t, {});
      s.render(ctx);
    }`
    const [a, b] = await testDrawing(code, env, [0, 2])
    expect(a.equals(b)).toBe(false)
  }, 120_000)
})
