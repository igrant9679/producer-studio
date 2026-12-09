// "Motion-graphics breadth", part 5b: a 3D scene's finish (glow and depth of field). What the drawing AI is told, the
// finish reaching the Blender harness and what the harness does with it (stand-ins for Blender's objects), and the
// 3D stage's passes in the real sandbox (needs the export's Chrome): no finish draws exactly as before, glow lights
// up round what glows, depth of field softens what is far from the subject and the painted background.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import sharp from 'sharp'
import { beforeAll, describe, expect, it } from 'vitest'
import { FINISH_LOOK } from '@producer/core'
import { buildBlenderPrompt, buildDrawingPrompt, finishBlock } from '../ai/drawn'
import { HARNESS_PY, blenderSpec } from '../media/blender'
import { type DrawingEnv, testDrawing } from '../media/drawing'
import { ctx } from '../context'
import { setup } from './helpers'

const python = ['python3', 'python'].find((p) => spawnSync(p, ['-c', 'import sys; sys.exit(0 if sys.version_info >= (3, 8) else 1)'], { stdio: 'ignore' }).status === 0)

let chrome = false
beforeAll(async () => {
  await setup()
  chrome = !!ctx().config.chromePath && fs.existsSync(ctx().config.chromePath!)
}, 120_000)

const env: DrawingEnv = {
  width: 960,
  height: 540,
  fps: 10,
  duration: 2,
  words: [{ w: 'here', start: 0.5 }],
  palette: { canvas: '#101010', accent: '#ff5500', ink: '#ffffff' },
  fonts: { headline: 'Montserrat', body: 'Inter' },
}
const cinematic = { name: 'cinematic', ...FINISH_LOOK.cinematic }

describe('what the drawing AI is told', () => {
  it('a finish that does something is explained for 3D and Blender; Clean, none, 2D and motion graphics get nothing', () => {
    expect(finishBlock(undefined, '3d')).toBe('')
    expect(finishBlock({ name: 'clean', glow: 0, focus: 0 }, '3d')).toBe('')
    expect(finishBlock(cinematic, '2d')).toBe('')
    expect(finishBlock(cinematic, 'lottie')).toBe('')
    const c = finishBlock(cinematic, '3d')
    expect(c).toMatch(/^\nFINISH: Cinematic\. Producer finishes the picture after it is drawn/)
    expect(c).toMatch(/s\.glow\(k\)/)
    expect(c).toMatch(/s\.focus\(objectOrPoint\)/)
    const soft = finishBlock({ name: 'soft', ...FINISH_LOOK.soft }, '3d')
    expect(soft).toMatch(/FINISH: Soft glow/)
    expect(soft).toMatch(/s\.glow/)
    expect(soft).not.toMatch(/focus/)
    const b = finishBlock(cinematic, 'blender')
    expect(b).toMatch(/env\.focus\(obj\)/)
    expect(b).toMatch(/don't set up the compositor yourself/)
    expect(b).not.toMatch(/s\.glow|s\.focus/)
    // the Hero's sweep of light, in 3D with a glow only
    expect(finishBlock(cinematic, '3d', 'hero')).toMatch(/raise s\.glow to about 1\.8/)
    expect(finishBlock(cinematic, '3d', 'orbit')).not.toMatch(/1\.8/)
    expect(finishBlock(cinematic, 'blender', 'hero')).not.toMatch(/1\.8/)
    expect(finishBlock({ name: 'x', glow: 0, focus: 0.6 }, '3d', 'hero')).not.toMatch(/1\.8/)
  })

  it('the drawing and Blender prompts carry it; a drawing over footage does not', () => {
    const o = { description: 'A lamp', narration: 'Here it is.', headline: 'Lamp', env: { ...env, finish: cinematic } }
    expect(buildDrawingPrompt({ ...o, style: 'studio3d' })).toContain('FINISH: Cinematic.')
    expect(buildDrawingPrompt({ ...o, style: 'studio3d', overlay: true })).not.toContain('FINISH:')
    expect(buildDrawingPrompt({ ...o, style: 'clean' })).not.toContain('FINISH:')
    expect(buildDrawingPrompt({ ...o, env, style: 'studio3d' })).not.toContain('FINISH:')
    expect(buildBlenderPrompt(o)).toContain('FINISH: Cinematic.')
    expect(buildBlenderPrompt({ ...o, env })).not.toContain('FINISH:')
  })
})

describe('the Blender harness’s finish', () => {
  it('the spec carries the finish only when there is one', () => {
    expect(blenderSpec({ ...env, finish: cinematic }, 'render').finish).toEqual(cinematic)
    expect('finish' in blenderSpec(env, 'render')).toBe(false)
  })

  it('glow puts a bloom Glare between the render and the output (Blender 5 and older); focus turns on the camera’s depth of field on the right thing', ({ skip }) => {
    if (!python) skip()
    const script = String.raw`
import json, runpy, sys
h = runpy.run_path(sys.argv[1], run_name='harness')

class Sock:
    def __init__(self, name): self.name = name; self.default_value = None
class Socks(list):
    def get(self, name): return next((s for s in self if s.name == name), None)
class Node:
    def __init__(self, kind, blender5):
        self.bl_idname = kind
        names = {'CompositorNodeGlare': ['Image', 'Type', 'Threshold', 'Strength'] if blender5 else ['Image'], 'NodeGroupOutput': ['Image'], 'CompositorNodeComposite': ['Image']}.get(kind, [])
        self.inputs = Socks(Sock(n) for n in names)
        self.outputs = Socks([Sock('Image')])
        if kind == 'CompositorNodeGlare' and not blender5:
            self.glare_type = 'STREAKS'; self.threshold = 1.0; self.mix = 0.0
class Nodes(list):
    def __init__(self, blender5): self.b5 = blender5
    def new(self, kind): n = Node(kind, self.b5); self.append(n); return n
class Links(list):
    def new(self, a, b): self.append((a, b))
class Iface:
    def __init__(self): self.sockets = []
    def new_socket(self, **k): self.sockets.append(k)
class Tree:
    def __init__(self, blender5): self.nodes = Nodes(blender5); self.links = Links(); self.interface = Iface()
class Groups:
    def new(self, name, kind): return Tree(True)
class Data: node_groups = Groups()
class Bpy: data = Data()
class Scene5: compositing_node_group = None
class Scene4:
    def __init__(self): self.use_nodes = False; self.node_tree = Tree(False)

out = {}
s5 = Scene5()
out['b5'] = h['finish_glow'](Bpy(), s5, 0.5)
g = next(n for n in s5.compositing_node_group.nodes if n.bl_idname == 'CompositorNodeGlare')
out['b5_type'] = g.inputs.get('Type').default_value
out['b5_strength'] = g.inputs.get('Strength').default_value
out['b5_threshold'] = g.inputs.get('Threshold').default_value
out['b5_links'] = len(s5.compositing_node_group.links)
out['b5_again'] = h['finish_glow'](Bpy(), s5, 0.5)
s4 = Scene4()
out['b4'] = h['finish_glow'](Bpy(), s4, 0.5)
g4 = next(n for n in s4.node_tree.nodes if n.bl_idname == 'CompositorNodeGlare')
out['b4_type'] = g4.glare_type
out['b4_mix'] = round(g4.mix, 3)
out['b4_use_nodes'] = s4.use_nodes

class Dof: use_dof = False; focus_object = None; aperture_fstop = 0
class CamData:
    def __init__(self): self.dof = Dof()
class Cam:
    def __init__(self): self.data = CamData()
class Scene:
    def __init__(self): self.camera = Cam()
class Ob:
    def __init__(self, name, loc): self.name = name; self.location = loc
class Env:
    focus_ = None; shot_target_ = None; stage_target_ = (0.0, 0.0, 1.0)
    def empty_(self, name, loc): return Ob(name, loc)
e = Env(); sc = Scene()
out['dof'] = h['finish_focus'](None, sc, e, 0.6)
out['dof_on'] = sc.camera.data.dof.use_dof
out['dof_obj'] = sc.camera.data.dof.focus_object.name
out['dof_loc'] = list(sc.camera.data.dof.focus_object.location)
out['dof_fstop'] = sc.camera.data.dof.aperture_fstop
e2 = Env(); e2.shot_target_ = Ob('ShotTarget', (1, 2, 3)); sc2 = Scene()
h['finish_focus'](None, sc2, e2, 1.0)
out['dof_shot'] = sc2.camera.data.dof.focus_object.name
out['dof_fstop1'] = sc2.camera.data.dof.aperture_fstop
e3 = Env(); e3.focus_ = Ob('Lamp', (0, 0, 0)); e3.shot_target_ = Ob('ShotTarget', (1, 2, 3)); sc3 = Scene()
h['finish_focus'](None, sc3, e3, 0.6)
out['dof_focus'] = sc3.camera.data.dof.focus_object.name
sc4 = Scene(); sc4.camera.data.dof.use_dof = True
out['dof_own'] = h['finish_focus'](None, sc4, Env(), 0.6)
# apply_finish: parts with nothing to do are skipped, a failure is said and the rest still runs
out['none'] = h['apply_finish'](None, Scene5(), Env(), None)
out['soft'] = h['apply_finish'](Bpy(), Scene5(), Env(), {'glow': 0.5, 'focus': 0})
sc5 = Scene()
out['broken'] = h['apply_finish'](None, sc5, Env(), {'glow': 0.5, 'focus': 0.6})
out['broken_dof'] = sc5.camera.data.dof.use_dof
print(json.dumps(out))
`
    const r = spawnSync(python!, ['-I', '-c', script, HARNESS_PY()], { encoding: 'utf8' })
    expect(r.stderr).toBe('')
    const o = JSON.parse(r.stdout)
    expect(o.b5).toBe('')
    expect(o.b5_type).toBe('Bloom')
    expect(o.b5_strength).toBeCloseTo(0.7, 6)
    expect(o.b5_threshold).toBe(0.9)
    expect(o.b5_links).toBe(2)
    expect(o.b5_again).toBe('the scene has its own compositing')
    expect(o.b4).toBe('')
    expect(o.b4_type).toBe('BLOOM')
    expect(o.b4_mix).toBe(-0.3)
    expect(o.b4_use_nodes).toBe(true)
    expect(o.dof).toBe('')
    expect(o.dof_on).toBe(true)
    expect(o.dof_obj).toBe('FocusTarget')
    expect(o.dof_loc).toEqual([0, 0, 1])
    expect(o.dof_fstop).toBe(2.8)
    expect(o.dof_shot).toBe('ShotTarget')
    expect(o.dof_fstop1).toBe(1.68)
    expect(o.dof_focus).toBe('Lamp')
    expect(o.dof_own).toBe('the scene sets its own depth of field')
    expect(o.none).toEqual([])
    expect(o.soft).toEqual([])
    expect(o.broken).toEqual([expect.stringMatching(/^glow skipped \(failed: /)])
    expect(o.broken_dof).toBe(true)
  })
})

// --- the 3D stage in the real sandbox -----------------------------------------------------------------------------------

/** Luminance rows of a frame (JPEG). */
async function grey(jpeg: Buffer): Promise<{ w: number; h: number; px: Uint8Array }> {
  const { data, info } = await sharp(jpeg).greyscale().raw().toBuffer({ resolveWithObject: true })
  return { w: info.width, h: info.height, px: new Uint8Array(data) }
}
const mean = (g: { px: Uint8Array }) => g.px.reduce((a, b) => a + b, 0) / g.px.length
/** How sharp a region is: the mean of squared differences between neighbouring pixels across its rows. */
function edges(g: { w: number; h: number; px: Uint8Array }, x0: number, x1: number, y0: number, y1: number): number {
  let sum = 0
  let n = 0
  for (let y = Math.floor(y0 * g.h); y < Math.floor(y1 * g.h); y++)
    for (let x = Math.floor(x0 * g.w); x < Math.floor(x1 * g.w) - 1; x++) {
      const d = g.px[y * g.w + x + 1] - g.px[y * g.w + x]
      sum += d * d
      n++
    }
  return sum / n
}

// a glowing ring and a plain box on a dark backdrop; GLOW is s.glow's value
const glowCode = (glow = 1) => `function draw(ctx, t, env) {
  ctx.fillStyle = '#101010'; ctx.fillRect(0, 0, env.W, env.H);
  const s = env.stage3d('main', (THREE, st) => {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(1.2, 0.08, 16, 64), env.material3d('#ff5500', 'glow')); ring.position.set(0, 1.2, 0);
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.8, 0.8), env.material3d('#3d7aff', 'matte')); box.position.set(0, 1.2, 0);
    st.add(ring, box); return { ring };
  }, { ground: false });
  s.glow(${glow});
  s.render(ctx);
}`

// a bright box in plain materials only, nothing made to glow
const boxOnlyCode = `function draw(ctx, t, env) {
  ctx.fillStyle = '#101010'; ctx.fillRect(0, 0, env.W, env.H);
  const s = env.stage3d('main', (THREE, st) => {
    const box = new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.4, 1.4), env.material3d('#ffe08a', 'matte')); box.position.set(0, 1.2, 0); box.rotation.y = 0.6;
    st.add(box); return {};
  }, { ground: false });
  s.render(ctx);
}`

// a dark box near (left, in focus) and the same box far behind (right), striped paper painted across the top
// (lines: the near box is drawn as its edges only, a line object, not a mesh)
const focusCode = (how: 'focus' | 'shot' | 'none', lines = false) => `function draw(ctx, t, env) {
  ctx.fillStyle = '#d8d4cc'; ctx.fillRect(0, 0, env.W, env.H);
  ctx.fillStyle = '#202020'; for (let x = 0; x < env.W; x += 24) ctx.fillRect(x, 0, 12, env.H * 0.15);
  const s = env.stage3d('main', (THREE, st) => {
    const near = ${lines ? "new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1.4, 1.4, 1.4)), new THREE.LineBasicMaterial({ color: '#181818' }))" : "new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.4, 1.4), env.material3d('#181818', 'matte'))"}; near.position.set(-1.8, 1.2, 0); near.rotation.y = 0.5;
    const far = new THREE.Mesh(new THREE.BoxGeometry(4, 4, 4), env.material3d('#181818', 'matte')); far.position.set(9, 2, -26); far.rotation.y = 0.5;
    st.add(near, far); return { near, far };
  }, { ground: false });
  // (the shot names the subject; the camera is put back where the plain picture has it, so the halves compare)
  ${how === 'focus' ? 's.focus(s.parts.near);' : how === 'shot' ? "s.shot('orbit', t, { target: s.parts.near, amount: 0 }); s.camera.position.set(0, 2.2, 9); s.camera.lookAt(0, 0.8, 0);" : ''}
  s.render(ctx);
}`

describe('the 3D stage’s finish', () => {
  it('no finish, or one that does nothing, draws exactly as before; a glow draws the same frame every time', async ({ skip }) => {
    if (!chrome) skip()
    const [plain] = await testDrawing(glowCode(), env, [1])
    const [none] = await testDrawing(glowCode(), { ...env, finish: { name: 'clean', glow: 0, focus: 0 } }, [1])
    expect(none.equals(plain)).toBe(true)
    const soft = { ...env, finish: { name: 'soft', ...FINISH_LOOK.soft } }
    const [a] = await testDrawing(glowCode(), soft, [1])
    const [b] = await testDrawing(glowCode(), soft, [1])
    expect(a.equals(b)).toBe(true)
    expect(a.equals(plain)).toBe(false)
  }, 240_000)

  it('glow lights up round what glows, over the 2D frame, and s.glow(0) puts it out', async ({ skip }) => {
    if (!chrome) skip()
    const soft = { ...env, finish: { name: 'soft', glow: 1, focus: 0 } }
    const plain = await grey((await testDrawing(glowCode(), env, [1]))[0])
    const lit = await grey((await testDrawing(glowCode(), soft, [1]))[0])
    const out = await grey((await testDrawing(glowCode(0), soft, [1]))[0])
    // light spreads round the ring: brighter overall, and in the dark just outside it
    expect(mean(lit)).toBeGreaterThan(mean(plain) + 1.5)
    // the backdrop's pixels (dark in the plain picture): lit up where the glow spreads over them
    const dark = [...plain.px.keys()].filter((i) => plain.px[i] < 25)
    const backdrop = (g: typeof plain) => dark.reduce((t, i) => t + g.px[i], 0) / dark.length
    expect(dark.length).toBeGreaterThan(plain.px.length / 2)
    expect(backdrop(lit)).toBeGreaterThan(backdrop(plain) + 1)
    // the corners stay as dark as the backdrop: the glow is round the ring, not a wash
    expect(Math.abs(lit.px[5 * lit.w + 5] - plain.px[5 * plain.w + 5])).toBeLessThanOrEqual(3)
    // s.glow(0): no glow, close to the plain picture
    expect(Math.abs(mean(out) - mean(plain))).toBeLessThan(1)
    // a scene with nothing made to glow: no glow at all, however bright its colours
    const plainBox = await grey((await testDrawing(boxOnlyCode, env, [1]))[0])
    const softBox = await grey((await testDrawing(boxOnlyCode, soft, [1]))[0])
    expect(Math.abs(mean(softBox) - mean(plainBox))).toBeLessThan(0.5)
  }, 240_000)

  it('depth of field: the subject stays sharp, what is far behind it and the painted paper go soft; the shot’s target is the subject', async ({ skip }) => {
    if (!chrome) skip()
    const deep = { ...env, finish: { name: 'cinematic', glow: 0, focus: 1 } }
    const plain = await grey((await testDrawing(focusCode('focus'), env, [1]))[0])
    const focused = await grey((await testDrawing(focusCode('focus'), deep, [1]))[0])
    const shot = await grey((await testDrawing(focusCode('shot'), deep, [1]))[0])
    const near = (g: typeof plain) => edges(g, 0.05, 0.45, 0.25, 0.95)
    const far = (g: typeof plain) => edges(g, 0.55, 0.95, 0.25, 0.95)
    const paper = (g: typeof plain) => edges(g, 0, 1, 0.02, 0.12)
    expect(near(focused)).toBeGreaterThan(near(plain) * 0.8)
    expect(far(focused)).toBeLessThan(far(plain) * 0.6)
    expect(paper(focused)).toBeLessThan(paper(plain) * 0.7)
    // focused by the shot's target instead of s.focus: the same subject stays sharp
    expect(near(shot)).toBeGreaterThan(near(plain) * 0.8)
    expect(far(shot)).toBeLessThan(far(plain) * 0.6)
  }, 240_000)

  it('glow and depth together (one render gives both): the same sharp subject and soft distance; a subject drawn in lines keeps its depth and stays sharp', async ({ skip }) => {
    if (!chrome) skip()
    const both = { ...env, finish: { name: 'cinematic', glow: 0.6, focus: 1 } }
    const near = (g: Awaited<ReturnType<typeof grey>>) => edges(g, 0.05, 0.45, 0.25, 0.95)
    const far = (g: Awaited<ReturnType<typeof grey>>) => edges(g, 0.55, 0.95, 0.25, 0.95)
    const plain = await grey((await testDrawing(focusCode('focus'), env, [1]))[0])
    const finished = await grey((await testDrawing(focusCode('focus'), both, [1]))[0])
    expect(near(finished)).toBeGreaterThan(near(plain) * 0.8)
    expect(far(finished)).toBeLessThan(far(plain) * 0.6)
    const plainLines = await grey((await testDrawing(focusCode('focus', true), env, [1]))[0])
    const finishedLines = await grey((await testDrawing(focusCode('focus', true), both, [1]))[0])
    expect(near(plainLines)).toBeGreaterThan(20)
    // (thin lines lose a little where the sharp area meets the soft: without their depth they go fully soft)
    expect(near(finishedLines)).toBeGreaterThan(near(plainLines) * 0.6)
    expect(far(finishedLines)).toBeLessThan(far(plainLines) * 0.6)
    // the paper just round the sharp dark box: softened, but not darkened by the box smearing onto it
    const round = [...plain.px.keys()].filter((i) => {
      const x = i % plain.w, y = Math.floor(i / plain.w)
      if (x < 0.05 * plain.w || x > 0.45 * plain.w || y < 0.25 * plain.h || plain.px[i] < 180) return false
      for (const d of [-6, -3, 3, 6]) if (plain.px[i + d] !== undefined && plain.px[i + d] < 60) return true
      return false
    })
    const at = (g: typeof plain) => round.reduce((t, i) => t + g.px[i], 0) / round.length
    expect(round.length).toBeGreaterThan(100)
    expect(at(finished)).toBeGreaterThan(at(plain) - 8)
    // and the glow still lights the dark round what glows with the depth of field on
    const dark = await grey((await testDrawing(glowCode(), env, [1]))[0])
    const lit = await grey((await testDrawing(glowCode(), both, [1]))[0])
    const black = [...dark.px.keys()].filter((i) => dark.px[i] < 25)
    const backdrop = (g: typeof dark) => black.reduce((t, i) => t + g.px[i], 0) / black.length
    // (+0.93 when the whole file runs, more alone: the threshold sits under both, well above the ~0 of no glow)
    expect(backdrop(lit)).toBeGreaterThan(backdrop(dark) + 0.5)
  }, 240_000)
})

describe('the 2D glow (env.glow)', () => {
  // a pale bar on a dark page, with or without a glow round it
  const barCode = (glow: string) => `function draw(ctx, t, env) {
  ctx.fillStyle = '#101010'; ctx.fillRect(0, 0, env.W, env.H);
  const bar = () => { ctx.fillStyle = '#ffd0a0'; ctx.fillRect(env.W * 0.3, env.H * 0.45, env.W * 0.4, env.H * 0.1); };
  ${glow}
}`
  it('lights the dark round what it draws in its colour, leaves the far corners, and strength 2 is brighter', async ({ skip }) => {
    if (!chrome) skip()
    const plain = await grey((await testDrawing(barCode('bar();'), env, [1]))[0])
    const lit = await grey((await testDrawing(barCode("env.glow(ctx, '#ff6a00', 30, bar);"), env, [1]))[0])
    const strong = await grey((await testDrawing(barCode("env.glow(ctx, '#ff6a00', 30, bar, 2);"), env, [1]))[0])
    // just above the bar: dark in the plain picture, lit by the glow
    const above = (g: typeof plain) => g.px[Math.floor(g.h * 0.43) * g.w + Math.floor(g.w / 2)]
    expect(above(plain)).toBeLessThan(25)
    expect(above(lit)).toBeGreaterThan(above(plain) + 6)
    expect(above(strong)).toBeGreaterThan(above(lit) + 5)
    expect(Math.abs(lit.px[5 * lit.w + 5] - plain.px[5 * plain.w + 5])).toBeLessThanOrEqual(3)
  }, 240_000)
})
