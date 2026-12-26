// The rough cut (roadmap step 39; core/roughCut.ts): the ai.produce.rough job, the timeline it is watched as, and one
// scene revised from a comment on a moment of it. It is the assembly's own work (ai/produce.ts: the same voices, music,
// free pictures and timeline) with a sketch wherever a picture, a clip or a drawing would have to be paid for. The voices
// and what was found stay on the script, so making the video afterwards uses them again. The project keeps only what the
// rough cut was made of (ai.rough, small); its timeline is built when it is watched and never replaces the person's own.
import { and, eq, inArray, isNull } from 'drizzle-orm'
import * as z from 'zod/v4'
import {
  PRODUCE_LIMITS,
  type Asset,
  type RoughCut,
  type RoughCutView,
  type RoughSketch,
  type SceneVisual,
  type ScriptScene,
  type SketchShape,
  type VisualKind,
  SKETCH_SHAPES,
  SKETCH_TONES,
  cleanShapes,
  drawingStyleOf,
  drawnTokens,
  estimateCost,
  isBlenderStyle,
  finishOf,
  needsSketch,
  plainShapes,
  sameVisual,
  shotOf,
  sketchFrame,
  sketchKey,
  sketchNote,
  sketchSvg,
  svgUrl,
  videoParts,
  withFound,
} from '@producer/core'
import { ctx } from '../context'
import { assets } from '../db/schema'
import { assetDoc } from '../dto'
import { HttpError, invalid } from '../http'
import type { JobContext } from '../jobs/worker'
import { subContext } from '../jobs/worker'
import { activeJob, enqueue, type JobRow } from '../jobs/queue'
import { assertQueueRoom } from '../limits'
import { log } from '../log'
import { getLook, lookPalette, sizeForAspect } from '../services/looks'
import { type ProjectRow, loadProjectRow } from '../services/projects'
import { normalizeCast } from './cast'
import { type AssembleJobInput, type Brief, type Voice, timelineFingerprint, allowedVisualKinds, brandOf, buildProducerTimeline, footageOf, makeSceneVisuals, makeVideoMusic, narrate, readyLibraryClips, saveOnLatest, sceneSpans, scriptWords, syntheticTranscript } from './produce'
import { requireProvider } from './provider'
import { IDEA_SYSTEM, IdeaScriptSchema, guideFor, libraryLine, toSceneVisual } from './scenes'

export interface RoughJobInput {
  projectId: string
  scenes: ScriptScene[]
  brief?: Brief
  /** 'plain': no AI is asked for anything (sketches drawn by code or given below, stock as the library ranks it). */
  sketch?: 'ai' | 'plain'
  /** Sketches an outside app drew itself, by scene id (cleaned here). */
  sketches?: Record<string, unknown>
  /** Scene ids to narrate again with a fresh take. */
  renarrate?: string[]
}

/** Start a rough cut: one of a video at a time, and not while the video itself is being made (that job is named instead). */
export async function startRough(o: { row: ProjectRow; userId: string } & Omit<RoughJobInput, 'projectId'>): Promise<JobRow> {
  const { row, userId, ...input } = o
  await notMaking(row.id)
  const rough = await activeJob(row.id, 'ai.produce.rough')
  if (rough) throw new HttpError(409, 'conflict', 'A rough cut of this video is already being made.', { reason: 'rough', jobId: rough.id })
  await assertQueueRoom(row.workspaceId)
  return enqueue('ai.produce.rough', { ...input, projectId: row.id }, { workspaceId: row.workspaceId, userId, projectId: row.id, message: 'Making a rough cut' })
}

/** Refused while this video is being assembled (the caller follows that job). */
export async function notMaking(projectId: string): Promise<void> {
  const going = await activeJob(projectId, 'ai.produce.assemble')
  if (going) throw new HttpError(409, 'conflict', 'This video is already being assembled.', { reason: 'assembling', jobId: going.id })
}

/** The scenes making the video would spend the space's money on: AI pictures and clips (one made before may be made
 * again), and drawings that aren't drawn in the video's style yet (one drawn before is only rendered; Blender rents a card). */
export function unpaidScenes(scenes: ScriptScene[], brief: Brief): ScriptScene[] {
  return scenes.filter((s) => {
    const v = s.visual
    if (v?.kind === 'image' || v?.kind === 'aiVideo') return true
    return v?.kind === 'drawn' && (!v.code || needsSketch(s, brief) || isBlenderStyle(drawingStyleOf(brief.drawingStyle)))
  })
}

/** What making the video would cost, in words: "2 AI drawings (roughly $1.10) and 1 AI clip"; '' for nothing. */
export function paidWords(scenes: ScriptScene[], brief: Brief, on?: { provider: string; model?: string }): string {
  const pay = unpaidScenes(scenes, brief)
  const n = (k: SceneVisual['kind']) => pay.filter((s) => s.visual?.kind === k).length
  const said = (count: number, one: string) => (count ? [`${count} ${one}${count === 1 ? '' : 's'}`] : [])
  const drawn = n('drawn')
  const t = drawnTokens(brief.drawingStyle)
  const each = on?.model ? estimateCost(on.provider, on.model, t.input, t.output) : 0
  const parts = [...said(drawn, 'AI drawing').map((w) => (each ? `${w} (roughly $${(each * drawn).toFixed(2)})` : w)), ...said(n('image'), 'AI picture'), ...said(n('aiVideo'), 'AI clip')]
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : (parts[0] ?? '')
}

/** Make the video without asking the space's AI anything (an outside app started it; unpaidScenes is empty). */
export async function startMake(o: { row: ProjectRow; userId: string; scenes: ScriptScene[]; brief: Brief }): Promise<JobRow> {
  await notMaking(o.row.id)
  const rough = await activeJob(o.row.id, 'ai.produce.rough')
  if (rough) throw new HttpError(409, 'conflict', 'A rough cut of this video is still being made.', { reason: 'rough', jobId: rough.id })
  await assertQueueRoom(o.row.workspaceId)
  const input: AssembleJobInput = { projectId: o.row.id, scenes: o.scenes, brief: o.brief, base: timelineFingerprint(o.row.doc), noAi: true }
  return enqueue('ai.produce.assemble', { ...input }, { workspaceId: o.row.workspaceId, userId: o.userId, projectId: o.row.id, message: 'Assembling' })
}

// ---------------- the sketches ----------------

export const ShapeSchema = z.object({
  shape: z.enum(SKETCH_SHAPES).describe('box, oval, line (straight between its points), curve (smooth through its points) or area (closed)'),
  tone: z.enum(SKETCH_TONES).describe('ink: main outlines; accent: the one thing to look at; mid: secondary lines; light: large soft areas'),
  filled: z.boolean(),
  points: z.array(z.number()).describe('box: x, y, width, height from its top left; oval: centre x, centre y, half width, half height; line, curve, area: x, y of each point in turn'),
})
export const SketchesSchema = z.object({
  sketches: z.array(z.object({ id: z.string().describe('The scene’s id'), shapes: z.array(ShapeSchema).describe('8 to 18 shapes, back to front') })),
})

const SKETCH_SYSTEM =
  'You are a storyboard artist. For each scene you draw one quick thumbnail from a few simple shapes, so that somebody can tell at a glance who and what is in the picture, where they are and what they are doing. It is a rough sketch, never the finished picture.'

export function sketchPrompt(scenes: ScriptScene[], brief: Pick<Brief, 'aspect'>): string {
  const f = sketchFrame(brief.aspect)
  return `Sketch one frame for each scene below, at its most telling moment.

THE FRAME is ${f.width} units wide and ${f.height} tall; x grows right, y grows down, and a unit is the same length both ways (a circle has equal half width and half height).
- Use 8 to 18 shapes a scene, back to front: the setting first (a horizon, a wall, a hill), then the subject, then what it acts on.
- The subject is big and in the middle: at least a third of the frame's height. Keep the top ${Math.round(f.height * 0.2)} units and the bottom ${Math.round(f.height * 0.24)} units clear of anything that matters: the headline and the captions are there.
- People are simple: an oval head, a curve or area for the body, lines for arms and legs in the pose the scene asks for. Animals and objects by the outline that makes them recognisable.
- Exactly one thing is accent. No words, letters or numbers.
- Motion: one curve with a short arrowhead where something moves.

SCENES
${scenes.map((s) => `${s.id} (${s.visual?.kind === 'aiVideo' ? 'a filmed-looking clip' : s.visual?.kind === 'drawn' ? 'an animated drawing' : 'a still picture'}): ${(s.visual as { prompt: string }).prompt}\n  Said over it: "${s.narration}"`).join('\n')}`
}

/** One AI call sketches this many scenes at most. */
const PER_CALL = 6

/** Shapes for these scenes from the space's AI, by scene id; a scene it didn't answer (or no AI) is left out. */
async function askSketches(workspaceId: string, scenes: ScriptScene[], brief: Brief, signal: AbortSignal): Promise<Map<string, SketchShape[]>> {
  const out = new Map<string, SketchShape[]>()
  if (!scenes.length) return out
  let provider: Awaited<ReturnType<typeof requireProvider>>
  try {
    provider = await requireProvider(workspaceId, 'script')
  } catch {
    return out
  }
  const batches: ScriptScene[][] = []
  for (let i = 0; i < scenes.length; i += PER_CALL) batches.push(scenes.slice(i, i + PER_CALL))
  await Promise.all(
    batches.map(async (batch) => {
      try {
        const got = SketchesSchema.parse(await provider.structured({ system: SKETCH_SYSTEM, prompt: sketchPrompt(batch, brief), images: [], schema: SketchesSchema, signal, effort: 'low' }))
        for (const s of got.sketches) {
          const shapes = cleanShapes(s.shapes, brief.aspect)
          if (shapes.length >= 3 && batch.some((b) => b.id === s.id)) out.set(s.id, shapes)
        }
      } catch (err) {
        if (signal.aborted) return
        log.warn('rough cut: the AI could not sketch', { scenes: batch.map((s) => s.id), err })
      }
    }),
  )
  return out
}

// ---------------- the job ----------------

/** Media of this space that can be shown, by id. */
async function readyAssets(workspaceId: string, ids: string[]): Promise<Map<string, Asset>> {
  const want = [...new Set(ids)]
  if (!want.length) return new Map()
  const rows = await ctx().db.select().from(assets).where(and(eq(assets.workspaceId, workspaceId), inArray(assets.id, want), eq(assets.status, 'ready'), isNull(assets.trashedAt)))
  return new Map(rows.map((r) => [r.id, assetDoc(r)]))
}

const madeId = (v: SceneVisual | undefined) => (v && 'assetId' in v && v.kind !== 'media' ? v.assetId : undefined)

export async function produceRough(jc: JobContext): Promise<{ scenes: ScriptScene[]; notes?: string[] }> {
  const input = jc.job.input as unknown as RoughJobInput
  const row = await loadProjectRow(input.projectId)
  const brief = input.brief ?? row.doc.ai?.brief
  if (!brief || !input.scenes?.length) throw invalid('Write the script first')
  const plain = input.sketch === 'plain'
  // what has to be paid for and isn't there: sketched (one whose picture was deleted since is sketched too)
  const here = await readyAssets(row.workspaceId, input.scenes.flatMap((s) => madeId(s.visual) ?? []))
  const paid = input.scenes.filter((s) => s.visual?.kind === 'image' || s.visual?.kind === 'aiVideo' || s.visual?.kind === 'drawn')
  const toSketch = paid.filter((s) => needsSketch(s, brief) || !here.has(madeId(s.visual)!))
  // only what changed is sketched again
  const had = new Map(Object.values(row.doc.ai?.rough?.sketches ?? {}).map((s) => [s.key, s]))
  const sketches: Record<string, RoughSketch> = {}
  const fresh: ScriptScene[] = []
  for (const s of toSketch) {
    const key = sketchKey(s, brief)
    const given = cleanShapes(input.sketches?.[s.id], brief.aspect)
    const old = had.get(key)
    const shapes = given.length >= 3 ? given : old?.shapes
    sketches[s.id] = { key, note: sketchNote(s.visual), ...(shapes ? { shapes } : {}) }
    if (!shapes && !plain) fresh.push(s)
  }
  // the sketches are asked for while the voices are made
  const stop = new AbortController()
  const onStop = () => stop.abort()
  jc.signal.addEventListener('abort', onStop, { once: true })
  const sketching = askSketches(row.workspaceId, fresh, brief, stop.signal)
  try {
    const voices = await narrate(jc, { row, brief, scenes: input.scenes, renarrate: input.renarrate })
    const { brand } = await brandOf(row.workspaceId, brief)
    const parts = videoParts(brief)
    const [music, made, drawn] = await Promise.all([
      makeVideoMusic({ ...jc, progress: () => undefined }, { workspaceId: row.workspaceId, userId: jc.job.userId, projectId: row.id, jobId: jc.job.id, brief, scenes: input.scenes, voices, seed: brand?.name || row.id }),
      makeSceneVisuals(jc, {
        workspaceId: row.workspaceId,
        userId: jc.job.userId,
        projectId: row.id,
        aspect: brief.aspect,
        scenes: input.scenes,
        voices,
        // (nothing is drawn here; websites are recorded at the video's size)
        drawing: { ...sizeForAspect(brief.aspect), fps: row.doc.fps || 30, pal: lookPalette(getLook(brief.template), brand), silent: !parts.narration, noWords: !parts.onScreenText, style: drawingStyleOf(brief.drawingStyle) },
        leave: new Set(paid.map((s) => s.id)),
        noAi: plain,
      }),
      sketching,
    ])
    for (const [id, shapes] of drawn) sketches[id].shapes = shapes
    jc.check()
    subContext(jc, 0.9, 1, '').progress(0.5, 'Putting the rough cut together')
    const missed = fresh.filter((s) => !drawn.has(s.id)).map((s) => s.id)
    const notes = [...music.notes, ...made.notes, ...(missed.length ? [`${missed.join(', ')}: the AI couldn’t sketch ${missed.length === 1 ? 'this scene' : 'these scenes'}, so a plain stand-in shows where the picture goes`] : [])]
    // the scenes as the script asks for them, with the voices and the media found (what wasn't found shows its words)
    const scenes = made.scenes.map((s): ScriptScene => {
      const v = voices.get(s.id)
      return { ...s, visual: made.asked.get(s.id) ?? s.visual, voice: v ? { assetId: v.asset.id, duration: v.duration } : undefined }
    })
    const rough: RoughCut = {
      at: Date.now(),
      brief,
      scenes: scenes.map((s) => (s.visual?.kind === 'drawn' && s.visual.code ? { ...s, visual: { ...s.visual, code: undefined } } : s)),
      sketches,
      ...(music.music ? { music: music.music.id } : {}),
      ...(notes.length ? { notes } : {}),
    }
    // what was found goes onto the script as it is now (an edit saved meanwhile stays)
    await saveOnLatest(row.id, (cur) => ({ ...cur, ai: { ...(cur.ai ?? {}), rough, ...(cur.ai?.script ? { script: { ...cur.ai.script, scenes: withFound(cur.ai.script.scenes, scenes) } } : { brief, script: { scenes, brief } }) } }), 5, { userId: jc.job.userId })
    jc.progress(1, notes.length ? `Rough cut ready · ${notes.length} thing${notes.length === 1 ? '' : 's'} to know about it` : 'Rough cut ready')
    return { scenes, ...(notes.length ? { notes } : {}) }
  } catch (err) {
    // (a sketch still being asked for is nobody's to wait for)
    stop.abort()
    throw err
  } finally {
    jc.signal.removeEventListener('abort', onStop)
  }
}

// ---------------- watching it ----------------

/** The rough cut to watch, built now from what it was made of; null when there is none, or its voices or pictures are gone. */
export async function roughView(row: Pick<ProjectRow, 'id' | 'workspaceId' | 'doc'>): Promise<RoughCutView | null> {
  const rough = row.doc.ai?.rough
  if (!rough?.scenes?.length) return null
  const { brief, scenes, sketches } = rough
  const parts = videoParts(brief)
  const media = await readyAssets(row.workspaceId, [
    ...scenes.flatMap((s) => [s.voice?.assetId ?? [], madeId(s.visual) ?? [], s.visual?.kind === 'animation' ? s.visual.objects.flatMap((o) => o.assetId ?? []) : []].flat()),
    ...(rough.music ? [rough.music] : []),
  ])
  const voices = new Map<string, Voice>()
  const generated = new Map<string, Asset>()
  const shown = new Map<string, { asset: Asset; note: string }>()
  const { brand, logo } = await brandOf(row.workspaceId, brief)
  const pal = lookPalette(getLook(brief.template), brand)
  for (const s of scenes) {
    const v = s.voice && media.get(s.voice.assetId)
    if (parts.narration) {
      if (!v || !s.voice) return null
      const heard = v.transcript ?? syntheticTranscript(s.narration, s.voice.duration)
      voices.set(s.id, { asset: { ...v, transcript: heard.engine === 'estimate' ? heard : scriptWords(s.narration, heard) }, duration: s.voice.duration })
    }
    const sk = sketches[s.id]
    if (sk) {
      const f = sketchFrame(brief.aspect)
      const src = svgUrl(sketchSvg(sk.shapes?.length ? sk.shapes : plainShapes(s.visual, brief.aspect), brief.aspect, pal))
      shown.set(s.id, { note: sk.note, asset: { id: `sketch_${s.id}`, kind: 'image', name: 'Sketch', src, thumbnail: src, mime: 'image/svg+xml', width: f.width * 8, height: f.height * 8 } })
      continue
    }
    const made = media.get(madeId(s.visual) ?? '')
    if (made) generated.set(s.id, made)
    else if (s.visual?.kind === 'image' || s.visual?.kind === 'aiVideo' || s.visual?.kind === 'drawn') return null
  }
  const music = rough.music ? media.get(rough.music) : undefined
  const { ai: _ai, ...doc } = row.doc
  const project = buildProducerTimeline({ project: doc, brief, scenes, footage: await footageOf(row.workspaceId, scenes), voices, generated, illustrations: media, brand, logo, sketches: shown, ...(music ? { sound: { music } } : {}) })
  const spans = sceneSpans(scenes, voices, parts.cards).spans
  const picture = (s: ScriptScene): string | undefined => {
    const a = shown.get(s.id)?.asset ?? generated.get(s.id) ?? (s.visual?.kind === 'media' ? project.assets[s.visual.assetId] : undefined) ?? (s.visual?.kind === 'animation' ? media.get(s.visual.objects.find((o) => o.assetId)?.assetId ?? '') : undefined)
    return a?.thumbnail ?? (a?.kind === 'image' ? a.src : undefined)
  }
  return {
    rough,
    project,
    scenes: scenes.map((s, i) => ({ id: s.id, start: spans[i].start, end: spans[i].end, ...(picture(s) ? { picture: picture(s) } : {}), ...(shown.has(s.id) ? { sketch: true } : {}) })),
  }
}

/** The biggest picture an app is sent. */
const SHEET_MAX = 300 * 1024

/** The code that paints the sheet: every scene a cell with its picture (or its words), its id, time and headline. */
export function sheetCode(o: { cells: Array<{ id: string; time: string; headline: string; points: string[]; note?: string }>; cols: number; cell: { w: number; h: number }; pal: { canvas: string; ink: string; accent: string } }): string {
  return `const O = ${JSON.stringify(o)};
function lines(ctx, text, max, most) {
  const out = []; let line = '';
  for (const word of String(text).split(/\\s+/).filter(Boolean)) {
    const next = line ? line + ' ' + word : word;
    if (ctx.measureText(next).width > max && line) { out.push(line); line = word; } else line = next;
  }
  if (line) out.push(line);
  if (out.length > most) { out.length = most; out[most - 1] += '\u2026'; }
  return out;
}
function draw(ctx, t, env) {
  ctx.fillStyle = '#15171c'; ctx.fillRect(0, 0, env.W, env.H);
  const gap = 12, foot = 48, w = O.cell.w, h = O.cell.h;
  O.cells.forEach((c, i) => {
    const x = gap + (i % O.cols) * (w + gap), y = gap + Math.floor(i / O.cols) * (h + foot + gap);
    ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
    ctx.fillStyle = O.pal.canvas; ctx.fillRect(x, y, w, h);
    const pic = env.image(c.id);
    if (pic) {
      const k = Math.max(w / pic.width, h / pic.height);
      ctx.drawImage(pic, x + (w - pic.width * k) / 2, y + (h - pic.height * k) / 2, pic.width * k, pic.height * k);
    } else {
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = O.pal.ink;
      ctx.font = '700 24px "' + env.fonts.headline + '", sans-serif';
      const head = lines(ctx, c.headline, w * 0.86, 3);
      const all = head.length * 28 + c.points.length * 20;
      let at = y + h / 2 - all / 2 + 14;
      for (const l of head) { ctx.fillText(l, x + w / 2, at); at += 28; }
      ctx.font = '500 15px "' + env.fonts.body + '", sans-serif'; ctx.fillStyle = O.pal.accent;
      for (const p of c.points) { ctx.fillText(lines(ctx, p, w * 0.86, 1)[0] || '', x + w / 2, at); at += 20; }
    }
    ctx.restore();
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#ffffff'; ctx.font = '700 15px "' + env.fonts.body + '", sans-serif';
    ctx.fillText(lines(ctx, c.id + '  ' + c.time + '  ' + c.headline, w, 1)[0] || '', x, y + h + 18);
    ctx.fillStyle = '#aab0bb'; ctx.font = '500 13px "' + env.fonts.body + '", sans-serif';
    ctx.fillText(lines(ctx, c.note || '', w, 1)[0] || '', x, y + h + 36);
  });
}`
}

/** Test hook: what paints the sheet (the real one is the sandboxed browser). */
export const SHEET = {
  async paint(code: string, env: import('../media/drawing').DrawingEnv): Promise<Buffer> {
    const { testDrawing } = await import('../media/drawing')
    return (await testDrawing(code, env, [0]))[0]
  },
}

const POINTS_SHOWN = 5
function pointsOf(v: SceneVisual | undefined): string[] {
  if (v?.kind === 'motion') return (v.points ?? []).slice(0, POINTS_SHOWN)
  if (v?.kind === 'animation') return v.objects.map((x) => x.label || x.name).slice(0, POINTS_SHOWN)
  if (v?.kind !== 'diagram') return []
  const d = v.diagram
  if (d.type === 'stat') return [`${d.value} ${d.label}`.trim()]
  if (d.type === 'compare') return [d.left.title, d.right.title]
  return d.items.map((x) => (typeof x === 'string' ? x : x.label)).slice(0, POINTS_SHOWN)
}

/** Every scene of a rough cut in one picture (a JPEG), for an app that can't play it; undefined when it can't be painted. */
export async function roughSheet(workspaceId: string, view: RoughCutView): Promise<Buffer | undefined> {
  try {
    const sharp = (await import('sharp')).default
    const { brief, scenes } = view.rough
    const { brand } = await brandOf(workspaceId, brief)
    const pal = lookPalette(getLook(brief.template), brand)
    const f = sketchFrame(brief.aspect)
    const cols = Math.min(scenes.length, brief.aspect === '16:9' ? (scenes.length > 12 ? 4 : 3) : 5)
    const w = brief.aspect === '16:9' ? 320 : 200
    const cell = { w, h: Math.round((w * f.height) / f.width) }
    const keys = new Map(
      (await ctx().db.select({ id: assets.id, thumbKey: assets.thumbKey }).from(assets).where(and(eq(assets.workspaceId, workspaceId), inArray(assets.id, ['-', ...scenes.flatMap((s) => madeId(s.visual) ?? (s.visual?.kind === 'media' ? s.visual.assetId : []))])))).map((r) => [r.id, r.thumbKey]),
    )
    const images: Record<string, string> = {}
    for (const s of scenes) {
      const at = view.scenes.find((x) => x.id === s.id)
      let raw: Buffer | undefined
      if (at?.sketch && at.picture) raw = Buffer.from(decodeURIComponent(at.picture.slice(at.picture.indexOf(',') + 1)))
      else {
        const key = keys.get(madeId(s.visual) ?? (s.visual?.kind === 'media' ? s.visual.assetId : ''))
        if (key) {
          const parts: Buffer[] = []
          for await (const d of await ctx().storage.getStream(key)) parts.push(d as Buffer)
          raw = Buffer.concat(parts)
        }
      }
      if (raw) images[s.id] = `data:image/jpeg;base64,${(await sharp(raw).resize(cell.w, cell.h, { fit: 'cover' }).jpeg({ quality: 85 }).toBuffer()).toString('base64')}`
    }
    const clock = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`
    const cells = view.scenes.map((x) => {
      const s = scenes.find((y) => y.id === x.id)!
      return { id: x.id, time: clock(x.start), headline: s.headline || s.title, points: pointsOf(s.visual), ...(x.sketch ? { note: view.rough.sketches[x.id]?.note } : {}) }
    })
    const even = (n: number) => Math.ceil(n / 2) * 2
    const env = { width: even(12 + cols * (cell.w + 12)), height: even(12 + Math.ceil(cells.length / cols) * (cell.h + 48 + 12)), duration: 0.1, fps: 10, words: [], palette: { canvas: pal.canvas, accent: pal.accent, ink: pal.ink }, fonts: { headline: pal.headlineFont, body: pal.bodyFont }, images }
    const png = await SHEET.paint(sheetCode({ cells, cols, cell, pal: { canvas: pal.canvas, ink: pal.ink, accent: pal.accent } }), env)
    for (const quality of [82, 65, 45]) {
      const jpg = await sharp(png).jpeg({ quality }).toBuffer()
      if (jpg.length <= SHEET_MAX) return jpg
    }
    return undefined
  } catch (err) {
    log.warn('no picture of a rough cut', { err })
    return undefined
  }
}

// ---------------- a comment on a moment ----------------

const RevisedSchema = z.object({
  changed: z.string().describe('What you changed, in one short plain sentence to the person, e.g. "The scene now shows a stock photo of a bakery."'),
  title: IdeaScriptSchema.shape.scenes.element.shape.title,
  headline: IdeaScriptSchema.shape.scenes.element.shape.headline,
  narration: IdeaScriptSchema.shape.scenes.element.shape.narration,
  keepPicture: z.boolean().describe('true when the comment asks for nothing about what is shown: the visual stays exactly as it is and what you put in visual is ignored'),
  visual: IdeaScriptSchema.shape.scenes.element.shape.visual,
})

/** Kinds that cost nothing to use: a comment may ask for any of them, ticked in the brief or not. */
const FREE: VisualKind[] = ['motion', 'diagram', 'animation', 'library', 'photo', 'stock']

const bare = (v: SceneVisual | undefined) => (v ? JSON.stringify(v, (k, x) => (k === 'code' || k === 'assetId' || k === 'credit' || k === 'passedOver' || k === 'icon' ? undefined : x)) : 'none')

export function revisePrompt(o: { brief: Brief; scenes: ScriptScene[]; scene: ScriptScene; comment: string; at?: number; kinds: VisualKind[]; library: Awaited<ReturnType<typeof readyLibraryClips>>; cast: string[] }): string {
  const parts = videoParts(o.brief)
  return `The person is watching a rough cut of a narrated video and commented on one scene. Change that scene, and only what the comment asks for: everything else in it stays word for word.

THE VIDEO: "${o.brief.title}", ${o.brief.aspect}, tone ${o.brief.tone || 'warm, plain'}${o.brief.audience ? `, for ${o.brief.audience}` : ''}
${o.scenes.map((s) => `${s.id === o.scene.id ? '>> ' : '   '}${s.id} ${s.headline || s.title}: ${s.narration}`).join('\n')}

THE SCENE (${o.scene.id})
- title: ${o.scene.title}
- headline: ${o.scene.headline}
- narration: ${o.scene.narration}
- what it shows: ${bare(o.scene.visual)}
${o.cast.length ? `\nCHARACTERS THAT RETURN (call each by exactly this name in a prompt): ${o.cast.join('; ')}\n` : ''}
THE COMMENT${o.at !== undefined ? `, made ${o.at.toFixed(1)} seconds into the scene` : ''}
${o.comment}

VISUALS YOU MAY USE
${o.kinds.map((k) => guideFor(k, { look: false, full: o.brief.motion === 'full', drawingStyle: o.brief.drawingStyle })).join('\n')}${o.library.length && o.kinds.includes('library') ? `\n\nLIBRARY CLIPS\n${o.library.map(libraryLine).join('\n')}` : ''}

- Sketches in the rough cut only stand in for the picture: a comment about what a sketch shows is about the prompt behind it.
- Set keepPicture to true unless the comment is about what is shown, or the new words make the picture wrong.
- Keep the kind of visual the scene has unless the comment asks for another, or for something that kind can't show.
- ${parts.narration ? 'Narration is spoken: keep it about as long as it was unless the comment asks for shorter or longer.' : 'Nobody speaks: narration describes what the viewer sees and is never heard.'}
- Fill every visual field; use empty strings, empty lists and "none" for fields that don't apply.`
}

/** One scene, changed as a comment on it asks (one small AI call). */
export async function reviseScene(o: { row: ProjectRow; brief: Brief; scenes: ScriptScene[]; sceneId: string; comment: string; at?: number; signal?: AbortSignal }): Promise<{ scene: ScriptScene; changed: string }> {
  const scene = o.scenes.find((s) => s.id === o.sceneId)
  if (!scene) throw invalid('That scene isn’t in the script any more')
  const ws = o.row.workspaceId
  const provider = await requireProvider(ws, 'script', { rules: 'writing' })
  const chosen = await allowedVisualKinds(ws, o.brief.visualKinds, { fullMotion: o.brief.motion === 'full' })
  const free = await allowedVisualKinds(ws, FREE)
  const now = scene.visual?.kind
  const kinds = [...new Set([...chosen, ...free, ...(now && now !== 'footage' && now !== 'media' && now !== 'website' ? [now] : [])])].filter((k) => videoParts(o.brief).onScreenText || (k !== 'motion' && k !== 'diagram'))
  const library = kinds.includes('library') ? await readyLibraryClips() : []
  const raw = await provider.structured({
    system: IDEA_SYSTEM,
    prompt: revisePrompt({ ...o, scene, kinds, library, cast: normalizeCast(o.row.doc.ai?.script?.cast).map((c) => c.name) }),
    images: [],
    schema: RevisedSchema,
    signal: o.signal,
    effort: 'low',
  })
  const r = RevisedSchema.safeParse(raw)
  if (!r.success) throw new HttpError(502, 'server', 'The AI’s answer couldn’t be read. Try again, or change the scene by hand.')
  const line = (s: string, max: number) => s.replace(/\s+/g, ' ').trim().slice(0, max)
  const narration = line(r.data.narration, PRODUCE_LIMITS.narrationChars) || scene.narration
  let visual = scene.visual
  if (!r.data.keepPicture) {
    const next = toSceneVisual(r.data.visual, kinds, [r.data.headline], [], library)
    // the same picture asked for again keeps what was found or made for it, and a drawing keeps its finish
    if (!sameVisual(next, scene.visual)) visual = next.kind === 'drawn' && scene.visual?.kind === 'drawn' ? { ...next, ...(shotOf(next.shot) ? {} : scene.visual.shot ? { shot: scene.visual.shot } : {}), ...(finishOf(scene.visual.finish) ? { finish: scene.visual.finish } : {}) } : next
  }
  return {
    scene: { ...scene, title: line(r.data.title, 200) || scene.title, headline: line(r.data.headline, 300), narration, ...(visual ? { visual } : {}), ...(narration !== scene.narration ? { voice: undefined } : {}) },
    changed: line(r.data.changed, 300) || 'The scene was changed.',
  }
}
