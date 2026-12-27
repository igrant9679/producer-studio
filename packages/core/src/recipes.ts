// Recipes (roadmap step 15; plans/roadmap-steps-14-19.md on the reports branch): how a person likes a recording
// edited, saved once and run on one recording or several. A recipe is the choices only (which kinds of cut, the zooms,
// the voice polish, the look, the captions' style, graphics, cutaways, how many shorts, the words to post), never a
// project: each run makes a new one from the recording.
//
// - recipeFromProject: the choices read back from an edited recording, for the save window to start from.
// - runCuts, runCaptions, finishRecipe …: the parts of a run that need no server, so they are tested here and the job
//   (server: ai/recipes.ts) only does the listening, the sound, the AI's questions and the saving.
// - recipePrice: what the AI costs for these recordings, said before anything starts.
import { generateCaptions } from './captions'
import type { Beat } from './beats'
import { addAsset, addItem, findItem, itemEnd, mainTrack } from './ops'
import { createProject, createVideoItem } from './factory'
import { PUNCH_STYLES, type PunchStyle, applyPunchIns, punchStyleOf } from './punchIn'
import { FILTERS, captionStyleFromPreset, scaleTextStyle } from './presets'
import { applyRecordingLook, recordingItemIds } from './recordingLook'
import { type CutKind, type CutPlan, applyCutPlan, buildCutPlan } from './retakes'
import { MAX_SHORTS, isCutawayItem } from './shorts'
import { sourceRange } from './speed'
import type { Asset, CaptionStyle, Project } from './types'
import { estimateCost } from './usage'

export const CUT_KINDS: CutKind[] = ['retake', 'restart', 'pause', 'filler']
export const CUT_KIND_NAMES: Record<CutKind, string> = { retake: 'repeated lines', restart: 'false starts', pause: 'pauses', filler: 'filler words' }

/** The captions a recipe keeps: the brand kit's look whatever it is when the recipe runs, or a style as it was. */
export type RecipeCaptions = { from: 'brand' } | { from: 'style'; style: CaptionStyle; canvas: { width: number; height: number } }

export interface RecipeSteps {
  cuts: CutKind[]
  zooms: PunchStyle
  voice: boolean
  /** A filter's id, or none. */
  look: string | null
  captions: RecipeCaptions | null
  graphics: boolean
  cutaways: boolean
  /** How many shorts to make from the recording, at most; 0 = none. */
  shorts: number
  /** Words to post and a thumbnail for each video, when they are exported. */
  posts: boolean
}

export interface Recipe {
  id: string
  name: string
  steps: RecipeSteps
  createdBy: string
  createdByName?: string
  createdAt: number
  updatedAt: number
  /** Recordings it has been run on. */
  uses: number
}

/** GET /api/workspaces/:id/recipes */
export interface RecipeList {
  recipes: Recipe[]
  canEdit: boolean
}

export const RECIPE_MAX = 20
export const RECIPE_NAME_MAX = 60
/** Recordings in one go. */
export const RECIPE_BATCH_MAX = 20

/** What the save window starts from when there is nothing to read the choices from. */
export const DEFAULT_STEPS: RecipeSteps = { cuts: [...CUT_KINDS], zooms: 'none', voice: true, look: null, captions: { from: 'brand' }, graphics: false, cutaways: false, shorts: 0, posts: false }

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** Steps as they can be kept: unknown kinds, looks and styles dropped, the number of shorts in range. */
export function cleanSteps(raw: unknown): RecipeSteps {
  const r = isObject(raw) ? raw : {}
  const cuts = Array.isArray(r.cuts) ? CUT_KINDS.filter((k) => (r.cuts as unknown[]).includes(k)) : []
  const c = isObject(r.captions) ? r.captions : null
  const canvas = c && isObject(c.canvas) && Number(c.canvas.width) >= 16 && Number(c.canvas.height) >= 16 ? { width: Number(c.canvas.width), height: Number(c.canvas.height) } : null
  const n = Math.floor(Number(r.shorts))
  return {
    cuts,
    zooms: PUNCH_STYLES.some((s) => s.style === r.zooms) ? (r.zooms as PunchStyle) : 'none',
    voice: r.voice === true,
    look: FILTERS.some((f) => f.id === r.look) ? (r.look as string) : null,
    captions: !c ? null : c.from === 'style' && isObject(c.style) && isObject(c.style.style) && canvas ? { from: 'style', style: c.style as unknown as CaptionStyle, canvas } : { from: 'brand' },
    graphics: r.graphics === true,
    cutaways: r.cutaways === true,
    shorts: Number.isFinite(n) ? Math.max(0, Math.min(MAX_SHORTS, n)) : 0,
    posts: r.posts === true,
  }
}

/** A recipe with nothing to do can't be saved. */
export const recipeIsEmpty = (s: RecipeSteps) => !s.cuts.length && s.zooms === 'none' && !s.voice && !s.look && !s.captions && !s.graphics && !s.cutaways && !s.shorts

const list = (xs: string[]) => (xs.length < 2 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`)

/** What a recipe does, a few words a step, in the order it does them. */
export function recipeSays(s: RecipeSteps): string[] {
  const out: string[] = []
  if (s.cuts.length) out.push(`Cut ${list(s.cuts.map((k) => CUT_KIND_NAMES[k]))}`)
  if (s.zooms !== 'none') out.push(`${PUNCH_STYLES.find((z) => z.style === s.zooms)?.label ?? 'Zooms'} zooms`)
  if (s.voice) out.push('Polish the voice')
  if (s.look) out.push(`${FILTERS.find((f) => f.id === s.look)?.name ?? s.look} look`)
  if (s.captions) out.push(s.captions.from === 'brand' ? 'Captions in your brand’s look' : 'Captions in a look you saved')
  if (s.graphics) out.push('Graphics')
  if (s.cutaways) out.push('Cutaways, from your own footage first')
  if (s.shorts) out.push(s.shorts === 1 ? '1 short' : `Up to ${s.shorts} shorts`)
  if (s.posts) out.push('Words to post with the export')
  return out
}

// ---- reading the choices back from an edit ---------------------------------------------------------------------------

/** The recording in a project: the media with words that plays longest on the timeline, or undefined. */
export function projectRecording(p: Project): string | undefined {
  const seconds = new Map<string, number>()
  for (const t of p.tracks)
    for (const it of t.items)
      if (it.type === 'video' && it.freezeAt === undefined && p.assets[it.assetId]?.transcript) seconds.set(it.assetId, (seconds.get(it.assetId) ?? 0) + it.duration)
  return [...seconds.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]
}

/** A kind of cut was made when at least half of what a plan would cut of that kind is off the timeline. */
function kindsCut(p: Project, assetId: string): CutKind[] {
  const a = p.assets[assetId]
  if (!a?.transcript) return [...CUT_KINDS]
  const pieces = p.tracks.flatMap((t) => t.items).filter((i) => (i.type === 'video' || i.type === 'audio') && i.assetId === assetId).map((i) => sourceRange(i as Parameters<typeof sourceRange>[0]))
  const from = Math.min(...pieces.map((r) => r.start))
  const to = Math.max(...pieces.map((r) => r.end))
  const plan = buildCutPlan(a.transcript, { itemId: '', assetId, range: { start: from, end: to } })
  // nothing of that kind in this recording says nothing about the next one: it stays on
  return CUT_KINDS.filter((kind) => {
    const cuts = plan.cuts.filter((c) => c.kind === kind && c.on)
    if (!cuts.length) return true
    const gone = cuts.filter((c) => !pieces.some((r) => r.start < (c.start + c.end) / 2 && r.end > (c.start + c.end) / 2))
    return gone.length >= cuts.length / 2
  })
}

/** A copy Polish the voice made says so in its name (server: media/smartTools.ts). */
export const isPolishedCopy = (name: string) => / \(voice polished\)(\.\w+)?$/.test(name)

/** The choices an edited recording shows, for the save window to start from. */
export function recipeFromProject(p: Project): RecipeSteps {
  const assetId = projectRecording(p)
  if (!assetId) return structuredClone(DEFAULT_STEPS)
  const items = p.tracks.flatMap((t) => t.items)
  const zooms = punchStyleOf(p, assetId)
  const look = items.find((i) => i.type === 'adjustment' && (i.name ?? '').startsWith('Look: ') && i.filter)
  // the first captions in the language that is spoken, not a translation's
  const language = p.assets[assetId]?.transcript?.language
  const caps = p.tracks.filter((t) => t.kind === 'caption' && t.items.length && t.captionStyle)
  const track = caps.find((t) => !t.language || t.language === language) ?? caps[0]
  return cleanSteps({
    cuts: kindsCut(p, assetId),
    zooms: zooms === 'own' ? 'smooth' : zooms,
    voice: isPolishedCopy(p.assets[assetId].name),
    look: look?.type === 'adjustment' ? look.filter?.id : null,
    captions: track?.captionStyle ? { from: 'style', style: structuredClone(track.captionStyle), canvas: { width: p.width, height: p.height } } : null,
    graphics: p.tracks.some((t) => /^Graphic(s| text) \d+$/.test(t.name) && t.items.some((i) => !isCutawayItem(i))),
    cutaways: items.some(isCutawayItem),
    shorts: 0,
    posts: false,
  })
}

// ---- a run, the parts that need no server ----------------------------------------------------------------------------

/** The new project for a recording: its own size, the whole recording on the main track. */
export function recipeProject(asset: Asset, name: string): { project: Project; itemId: string } {
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2)
  const size = asset.width && asset.height ? { width: even(asset.width), height: even(asset.height) } : { width: 1920, height: 1080 }
  let p = createProject({ name, ...size })
  p = addAsset(p, asset)
  const clip = createVideoItem(p.assets[asset.id], 0, { name: asset.name })
  p = addItem(p, clip, mainTrack(p)?.id)
  return { project: p, itemId: clip.id }
}

/** The cuts of the recipe's kinds that the plan has switched on, made. */
export function runCuts(p: Project, plan: CutPlan, kinds: readonly CutKind[]): { project: Project; made: number; left: number } {
  const want = plan.cuts.filter((c) => kinds.includes(c.kind))
  const on = new Set(want.filter((c) => c.on).map((c) => c.id))
  return { project: on.size ? applyCutPlan(p, plan, on) : p, made: on.size, left: want.length - on.size }
}

/** The zooms, then the look over the recording. */
export function runPicture(p0: Project, assetIds: string[], s: Pick<RecipeSteps, 'zooms' | 'look'>): Project {
  let p = p0
  if (s.zooms !== 'none') for (const id of assetIds) p = applyPunchIns(p, id, { style: s.zooms })
  if (s.look) p = applyRecordingLook(p, assetIds, s.look)?.project ?? p
  return p
}

/** A saved caption style at another canvas: sizes follow the canvas's shorter side, the box stays inside it. */
export function captionsFor(c: RecipeCaptions, canvas: { width: number; height: number }, brand: CaptionStyle): CaptionStyle {
  if (c.from === 'brand') return brand
  const style = structuredClone(c.style)
  const k = Math.min(canvas.width, canvas.height) / Math.min(c.canvas.width, c.canvas.height)
  // a style made for a tall video is laid out for one: on a wide one (or the other way round) the preset's own box is right
  const turned = canvas.width > canvas.height !== c.canvas.width > c.canvas.height
  scaleTextStyle(style.style, k, canvas.width * 0.92)
  if (turned) style.style.boxWidth = captionStyleFromPreset(style.preset, canvas).style.boxWidth
  return style
}

/** Captions from what is said, over the recording's clips. */
export function runCaptions(p: Project, assetIds: string[], style: CaptionStyle): { project: Project; lines: number } {
  const project = generateCaptions(p, { itemIds: recordingItemIds(p, assetIds), style })
  return { project, lines: project.tracks.filter((t) => t.kind === 'caption').reduce((n, t) => n + t.items.length, 0) }
}

/**
 * The AI's graphics a run puts on without asking: the ones it has switched on, of the kinds the recipe wants. A picture
 * still to be drawn costs money a person says yes to one at a time, so only drawings already in the library go on.
 */
export function recipeBeats(beats: Beat[], s: Pick<RecipeSteps, 'graphics' | 'cutaways'>): { use: Beat[]; undrawn: number } {
  const wanted = beats.filter((b) => b.graphic.kind !== 'website' && (b.graphic.kind === 'cutaway' ? s.cutaways : s.graphics))
  // a picture is suggested switched off, waiting for its price: that is the yes a recipe can't give
  const undrawn = (b: Beat) => b.graphic.kind === 'picture' && !b.drawing?.asset
  return { use: wanted.filter((b) => b.on && !undrawn(b)), undrawn: wanted.filter(undrawn).length }
}

// ---- what it costs ---------------------------------------------------------------------------------------------------

/** Words a minute of talk has, about. */
const WORDS_A_SECOND = 2.5
const TOKENS_A_WORD = 1.5
/** One cutaway in this many seconds, about (the AI spaces them at least 30 apart). */
const CUTAWAY_EVERY = 45

/**
 * About what the AI reads and writes for one recording. What it writes grows with the recording, and was set by what
 * two-minute ones really cost (the scoring of 26 Dec 2026, which found these prices two and a half times too high).
 */
export function recipeTokens(s: RecipeSteps, seconds: number): { input: number; output: number; questions: number } {
  const said = Math.ceil(Math.max(0, seconds) * WORDS_A_SECOND * TOKENS_A_WORD)
  let input = 0
  let output = 0
  let questions = 0
  const ask = (i: number, o: number) => {
    input += i
    output += o
    questions++
  }
  if (s.cuts.includes('retake') || s.cuts.includes('restart')) ask(700 + said, 500)
  if (s.graphics || s.cutaways) {
    ask(2800 + said, Math.min(4000, 400 + 3 * seconds))
    // where the person is in the frame: one strip of small pictures
    ask(1900, 150)
  }
  // each moment of their own footage, then each stock result, is looked at before it is used; about three looks a cutaway
  if (s.cutaways) for (let k = 0; k < 3 * Math.max(1, Math.floor(seconds / CUTAWAY_EVERY)); k++) ask(1700, 150)
  if (s.shorts) {
    ask(1100 + said, Math.min(1800, 500 + seconds))
    // their titles and hooks, read again beside what is said in each (at most ten moments of about 45 seconds)
    ask(900 + Math.min(said, 1700), Math.min(1200, 300 + seconds))
  }
  return { input, output, questions }
}

/** About what the AI costs for these recordings, in US dollars (0: none is asked, no price is known, or the person's own plan). */
export function recipePrice(s: RecipeSteps, seconds: number[], provider: string, model: string | undefined): number {
  if (!model) return 0
  return seconds.reduce((n, d) => {
    const t = recipeTokens(s, d)
    return n + estimateCost(provider, model, t.input, t.output)
  }, 0)
}

/** What a run asks of the space's AI, in words (the run window, and an agent before a person says yes). */
export function recipePriceWords(s: RecipeSteps, seconds: number[], ai: { provider: string; model?: string } | null | undefined): string {
  const asks = seconds.reduce((n, d) => n + recipeTokens(s, d).questions, 0)
  if (!asks) return 'No AI is asked, so it costs nothing on your AI key.'
  const usd = ai ? recipePrice(s, seconds, ai.provider, ai.model) : 0
  const q = asks === 1 ? 'about 1 question' : `about ${asks} questions`
  const who = seconds.length === 1 ? 'this recording' : `these ${seconds.length} recordings`
  return usd > 0 ? `Your space’s AI: roughly $${usd < 0.01 ? '0.01' : usd < 10 ? usd.toFixed(2) : usd.toFixed(0)} for ${who} (${q}).` : `Your space’s AI is asked ${q} for ${who}.`
}

// ---- how a run went --------------------------------------------------------------------------------------------------

export interface RecipeMade {
  projectId: string
  name: string
  kind: 'video' | 'short'
  seconds: number
}

/** A 'recipe.run' job's result: the projects it made, what was done, and what a person should look at. */
export interface RecipeResult {
  recipeId: string
  recipeName: string
  assetId: string
  made: RecipeMade[]
  did: string[]
  look: string[]
  posts: boolean
}

/** One recording of a run, as the list shows it. */
export interface RecipeRunItem {
  jobId: string
  batch: string
  assetId: string
  assetName: string
  recipeId: string
  recipeName: string
  status: 'queued' | 'running' | 'done' | 'error' | 'cancelled'
  progress: number
  message?: string
  error?: string
  result?: RecipeResult
  createdAt: number
}

/** The whole recording's seconds and the edit's. */
export function editedLength(p: Project, assetIds: string[]): number {
  const ends = recordingItemIds(p, assetIds).map((id) => itemEnd(findItem(p, id)!.item))
  return ends.length ? Math.max(...ends) : 0
}
