// A recipe run on one recording (roadmap step 15; core/recipes.ts): the 'recipe.run' job. It does what a person does in
// Clean up this recording, Graphics over footage and Make shorts, with the same code: the words, the cut (the space's AI
// picks the takes), the polished voice, the zooms and the look, the graphics with their cutaways, the captions, the
// shorts. The recording isn't touched; the projects are written last, all at once, so a run that fails leaves nothing
// half made. A step that can't be done is left out and said (`look`), and the rest goes on.
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm'
import {
  type Asset,
  type Beat,
  type GraphicSound,
  type PersonSample,
  type Project,
  type RecipeResult,
  type RecipeSteps,
  applyGraphics,
  applyRecordingLook,
  applyWholeFileCopy,
  beatsForFraming,
  brandCaptionStyle,
  brandPalette,
  captionsFor,
  cutawaysOver,
  editedLength,
  footageInUse,
  graphicIsUsable,
  placeBeats,
  recipeBeats,
  recipeProject,
  recordingEnd,
  recordingItemIds,
  recordingWords,
  runCaptions,
  runCuts,
  runPicture,
  canFrame,
  shortProject,
  wordLines,
} from '@producer/core'
import { ctx } from '../context'
import { assets, projects } from '../db/schema'
import { assetDoc } from '../dto'
import { HttpError } from '../http'
import { CancelledError, type JobContext, subContext } from '../jobs/worker'
import { log } from '../log'
import { type CutawayResult, cutawayAspect, cutawayJob } from '../media/cutaway'
import { trackJob } from '../media/track'
import { polishVoice } from '../media/voice'
import { recordActivity } from '../services/activity'
import { loadAsset } from '../services/assets'
import { getBrandKit } from '../services/brand'
import { footageToUse } from '../services/footage-index'
import { insertProject } from '../services/projects'
import { graphicSounds, recordingFraming, recordingGraphicsPlan } from './graphics'
import { recordingCutPlan } from './recording'
import { shortsPlan } from './shorts'

export interface RecipeRunInput {
  workspaceId: string
  assetId: string
  assetName?: string
  recipeId: string
  recipeName: string
  steps: RecipeSteps
  /** The recordings started together. */
  batch: string
}

const s = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const why = (err: unknown) => (err instanceof Error ? err.message.replace(/\.$/, '').slice(0, 200) : 'it failed')
const clock = (t: number) => {
  const r = Math.round(t)
  return `${Math.floor(r / 60)}:${String(r % 60).padStart(2, '0')}`
}

/** The same job for a step's own handler: its input, and its part of the progress. */
function stepContext(jc: JobContext, from: number, to: number, input: Record<string, unknown>): JobContext {
  return { ...subContext(jc, from, to), job: { ...jc.job, input } }
}

/** A polished copy of the recording's sound made before (here or in the editor): used again rather than made twice. */
async function polishedBefore(workspaceId: string, assetId: string): Promise<Asset | undefined> {
  const [row] = await ctx()
    .db.select()
    .from(assets)
    .where(and(eq(assets.workspaceId, workspaceId), eq(assets.status, 'ready'), isNull(assets.trashedAt), sql`${assets.meta} -> 'derivedFrom' ->> 'assetId' = ${assetId}`, sql`${assets.meta} -> 'derivedFrom' ->> 'tool' = 'voice'`))
    .orderBy(desc(assets.createdAt))
    .limit(1)
  return row ? assetDoc(row) : undefined
}

export async function recipeRun(jc: JobContext, i: RecipeRunInput): Promise<RecipeResult> {
  const { steps } = i
  const did: string[] = []
  const look: string[] = []
  /** A step that can go wrong without taking the rest with it. */
  const part = async (what: string, fn: () => Promise<void>): Promise<void> => {
    jc.check()
    try {
      await fn()
    } catch (err) {
      if (jc.signal.aborted || err instanceof CancelledError) throw err
      log.warn('recipe: a step was left out', { what, err })
      look.push(`${what}: left out (${why(err)}).`)
    }
  }
  const row = await loadAsset(i.assetId)
  if (row.workspaceId !== i.workspaceId || row.trashedAt) throw new HttpError(404, 'not_found', 'This recording isn’t in the space any more')
  if (row.status !== 'ready') throw new HttpError(409, 'conflict', 'This recording is still being processed')
  const base = row.name.replace(/\.[a-z0-9]{2,5}$/i, '').trim().slice(0, 100) || 'Recording'

  // the words, and the cut planned on them (the recording keeps its transcript, so a second recipe doesn't listen again)
  const duration = row.meta?.duration ?? 0
  const ask = steps.cuts.includes('retake') || steps.cuts.includes('restart')
  const plan = await recordingCutPlan(subContext(jc, 0.02, 0.35), { workspaceId: i.workspaceId, projectId: '', itemId: '', assetId: row.id, start: 0, end: duration }, { ask })
  const source = assetDoc(await loadAsset(row.id))
  const made = recipeProject(source, `${base} (${i.recipeName})`)
  let p: Project = made.project
  const before = editedLength(p, [source.id])
  const speech = plan.lines.length > 0
  if (!speech) look.push('No speech was heard in this recording, so nothing was cut or captioned by what is said.')
  else if (steps.cuts.length) {
    const r = runCuts(p, { ...plan, itemId: made.itemId }, steps.cuts)
    p = r.project
    did.push(r.made ? `${s(r.made, 'cut')}: ${clock(before)} is now ${clock(editedLength(p, [source.id]))}` : 'Nothing needed cutting')
    if (r.left) look.push(`${r.left === 1 ? '1 cut was' : `${r.left} cuts were`} left out because Producer wasn’t sure. Clean up this recording lists them.`)
    if (plan.note) look.push(plan.note)
  }

  // the sound
  const ids = [source.id]
  let sounding: Asset = source
  if (steps.voice && row.meta?.derivedFrom?.tool === 'voice') did.push('Voice polished already')
  else if (steps.voice) {
    await part('The voice polish', async () => {
      const copy = (await polishedBefore(i.workspaceId, source.id)) ?? (await polishVoice(stepContext(jc, 0.35, 0.6, { assetId: source.id, workspaceId: i.workspaceId, tool: 'voice' }))).asset.asset
      const r = applyWholeFileCopy(p, source.id, { ...copy, transcript: copy.transcript ?? source.transcript })
      if (!r.swapped) throw new Error('no clip plays the recording')
      p = r.project
      ids.push(copy.id)
      sounding = p.assets[copy.id]
      did.push('Voice polished')
    })
  }

  // the picture
  p = runPicture(p, ids, steps)
  if (steps.zooms !== 'none') did.push('Zooms added')
  if (steps.look) did.push('Look added')

  const kit = await getBrandKit(i.workspaceId, undefined, { fallback: true })
  if (speech && (steps.graphics || steps.cutaways)) {
    await part('The graphics', async () => {
      const got = await putGraphics(jc, i, p, ids, source.id, brandPalette(kit), look)
      p = got.project
      if (got.graphics) did.push(s(got.graphics, 'graphic'))
      if (got.cutaways) did.push(s(got.cutaways, 'cutaway'))
      if (!got.graphics && !got.cutaways) did.push('No graphics or cutaways')
    })
  }

  if (speech && steps.captions) {
    const r = runCaptions(p, ids, captionsFor(steps.captions, p, brandCaptionStyle(kit, p)))
    p = r.project
    if (r.lines) did.push('Captions added')
  }

  const docs: Array<{ doc: Project; kind: 'video' | 'short' }> = [{ doc: p, kind: 'video' }]
  if (speech && steps.shorts) {
    await part('The shorts', async () => {
      const shorts = await makeShorts(jc, i, p, sounding, look)
      for (const doc of shorts) docs.push({ doc, kind: 'short' })
      if (shorts.length) did.push(s(shorts.length, 'short'))
    })
  }

  jc.check()
  jc.progress(0.98, 'Saving')
  return { recipeId: i.recipeId, recipeName: i.recipeName, assetId: i.assetId, made: await saveAll(jc, docs), did, look, posts: steps.posts }
}

/** The AI's moments, each cutaway's footage found, laid over the edit. */
async function putGraphics(jc: JobContext, i: RecipeRunInput, p: Project, ids: string[], lookAt: string, pal: ReturnType<typeof brandPalette>, look: string[]) {
  const { steps } = i
  const words = recordingWords(p, ids)
  const clips = recordingItemIds(p, ids)
  const items = p.tracks.flatMap((t) => t.items).filter((x) => clips.includes(x.id))
  const ask = { workspaceId: i.workspaceId, projectId: p.id, lines: wordLines(words), from: Math.min(...items.map((x) => x.start)), look: { assetId: lookAt } }
  const gc = subContext(jc, 0.6, 0.7)
  const framing = await recordingFraming(gc, ask)
  const plan = await recordingGraphicsPlan(gc, ask)
  if (plan.note) look.push(plan.note)
  if (plan.names?.length) look.push(`Check how these names are spelled on the graphics: ${plan.names.join(', ')}. Settings → Names keeps the right spelling.`)
  const { use, undrawn } = recipeBeats(beatsForFraming(plan.beats, framing), steps)
  if (undrawn) look.push(`${undrawn === 1 ? '1 picture your AI suggested was' : `${undrawn} pictures your AI suggested were`} left out: a drawing is made on your yes to its price. Graphics over footage in the editor offers ${undrawn === 1 ? 'it' : 'them'}.`)
  const until = recordingEnd(p, clips)
  const place = (beats: Beat[]) => placeBeats(beats.filter((b) => graphicIsUsable(b.graphic)), words, until)
  const beats = new Map(use.map((b) => [b.id, b]))
  const cuts = place(use).filter((pb) => pb.beat.graphic.kind === 'cutaway')
  let missed = 0
  // step 17: their own footage first (never the recording itself), each moment once
  const inUse = await footageToUse(i.workspaceId, footageInUse(p))
  const taken: string[] = []
  for (const [k, pb] of cuts.entries()) {
    const g = pb.beat.graphic
    if (g.kind !== 'cutaway') continue
    jc.check()
    const from = 0.7 + (0.14 * k) / cuts.length
    const want = { workspaceId: i.workspaceId, projectId: p.id, search: g.search, said: pb.words.map((w) => w.w).join(' ').slice(0, 600), seconds: pb.duration, aspect: cutawayAspect(p.width, p.height), source: 'auto' as const, ...inUse, avoid: taken }
    try {
      const r: CutawayResult = await cutawayJob(stepContext(jc, from, from + 0.14 / cuts.length, want))
      beats.set(pb.beat.id, { ...pb.beat, footage: { search: g.search, source: r.source, asked: 'auto', asset: r.asset, ...(r.at !== undefined ? { at: r.at } : {}), ...(r.credit ? { credit: r.credit } : {}), ...(r.passedOver.length ? { passedOver: r.passedOver } : {}), tried: [r.url] } })
      if (r.source === 'own') taken.push(r.url)
    } catch (err) {
      if (jc.signal.aborted || err instanceof CancelledError) throw err
      log.info('recipe: no footage for a cutaway', { search: g.search, err })
      beats.delete(pb.beat.id)
      missed++
    }
  }
  if (missed) look.push(`${missed === 1 ? '1 cutaway was' : `${missed} cutaways were`} left out: neither your own footage nor free stock showed what is said.`)
  // a cutaway with no room on the timeline was never looked for
  const placed = place([...beats.values()].filter((b) => b.graphic.kind !== 'cutaway' || b.footage))
  let sounds: GraphicSound[] = []
  if (placed.length) {
    sounds = await graphicSounds(jc, ask).catch((err) => {
      if (jc.signal.aborted || err instanceof CancelledError) throw err
      log.warn('recipe: the graphics’ sound could not be prepared', { err })
      return []
    })
  }
  const cutaways = placed.filter((pb) => pb.beat.graphic.kind === 'cutaway').length
  return { project: applyGraphics(p, placed, pal, sounds).project, graphics: placed.length - cutaways, cutaways }
}

/** The recording's best moments, each its own tall project in the recipe's manner. */
async function makeShorts(jc: JobContext, i: RecipeRunInput, p: Project, asset: Asset, look: string[]): Promise<Project[]> {
  const { steps } = i
  const plan = await shortsPlan(subContext(jc, 0.84, 0.88), { workspaceId: i.workspaceId, assetId: i.assetId, repeats: !steps.cuts.includes('retake') || !steps.cuts.includes('restart') })
  if (plan.note) look.push(`Shorts: ${plan.note}`)
  const moments = plan.moments.slice(0, steps.shorts)
  if (!moments.length) return []
  for (const m of moments) if (m.weak) look.push(`The short “${m.title}” may not give what its title promises: ${m.weak.replace(/\.$/, '')}.`)
  if (plan.names?.length) look.push(`Check how these names are spelled in the shorts’ titles and hooks: ${plan.names.join(', ')}. Settings → Names keeps the right spelling.`)
  let samples: PersonSample[] | undefined
  const talk = (await loadAsset(i.assetId)).meta?.conversation
  try {
    if (!canFrame(talk)) samples = (await trackJob(stepContext(jc, 0.88, 0.97, { workspaceId: i.workspaceId, assetId: i.assetId, ranges: moments.map((m) => ({ start: m.start, end: m.end })) }))).samples
  } catch (err) {
    if (jc.signal.aborted || err instanceof CancelledError) throw err
    look.push(`The shorts are framed from the middle, not on the speaker (${why(err)}).`)
  }
  const carried = steps.cutaways ? cutawaysOver(p, asset.id) : []
  return moments.map((m) => {
    const doc = shortProject({ asset, moment: m, name: m.title, cut: steps.cuts, captions: !!steps.captions, hook: true, punch: steps.zooms, samples, conversation: talk, ...(carried.length ? { cutaways: carried } : {}) })
    return steps.look ? (applyRecordingLook(doc, [asset.id], steps.look)?.project ?? doc) : doc
  })
}

/** The projects written at the end. Their ids follow the job's, so one that ran again after a restart writes each once. */
async function saveAll(jc: JobContext, docs: Array<{ doc: Project; kind: 'video' | 'short' }>): Promise<RecipeResult['made']> {
  const { workspaceId, userId } = jc.job
  const idOf = (k: number) => `p_${jc.job.id}_${k}`
  const there = await ctx().db.select({ id: projects.id }).from(projects).where(inArray(projects.id, docs.map((_, k) => idOf(k))))
  const have = new Set(there.map((r) => r.id))
  const out: RecipeResult['made'] = []
  for (const [k, { doc, kind }] of docs.entries()) {
    const id = idOf(k)
    if (!have.has(id)) {
      const row = await insertProject({ workspaceId, userId, doc: { ...doc, id } })
      const said = { id: row.id, version: row.version }
      ctx().bus.publish(workspaceId, 'project', said, { id: row.id, inline: said })
      await recordActivity({ workspaceId, projectId: row.id, actorId: userId, kind: 'project.created', data: { project: row.name } })
    }
    out.push({ projectId: id, name: doc.name, kind, seconds: Math.round(Math.max(0, ...doc.tracks.flatMap((t) => t.items).map((x) => x.start + x.duration)) * 10) / 10 })
  }
  return out
}

export async function recipeRunJob(jc: JobContext): Promise<RecipeResult> {
  return recipeRun(jc, jc.job.input as unknown as RecipeRunInput)
}
