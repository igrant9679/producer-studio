// One night of the rehearsal (roadmap step 26): Producer's main jobs, start to finish, on three public-domain
// recordings, each started through the website's own routes as its account (space.ts), and checked by code.
// The steps and what they check:
//   upload      three recordings uploaded as a browser uploads them; ready, and as long as they should be
//   transcribe  each heard by the speech model; most of what is said is heard (against how it was heard when chosen)
//   cleanup     Clean up this recording on c.mp4, which has retakes put in on purpose: the AI picked the takes; the cut
//               keeps most of it (step 20a's score: each retake said once and whole, still twice, or cut into)
//   shorts      shorts picked twice from a.mp4: each 15 to 75 s, starting and ending on whole sentences (the score:
//               how alike the two pickings are); the first one made into a project as the website makes it
//   graphics    graphics over footage on b.mp4 with one picture drawn by the AI and rendered, put on the timeline
//   idea        a 20-second video from an idea, with a drawn scene, written and assembled
//   export      each of those three exported: finished, as long as its project, and plays from start to end
//   check       the finish check on each export: nothing it calls a stand-in, black, frozen, silent or off the edge
//   post        the words to post for the cleaned recording: written by the AI, nothing in them that wasn't said
//   picture     a quote card from it in all four sizes: passes its readability check, every word said
// Since step 32 the steps that need no AI run every night, and those that do in turns (core planNight): the night's
// plan says which. The steps added then:
//   captions    a short from a.mp4 cut and captioned by code, no AI: whole sentences, captions on (every night)
//   rough       a rough cut of three scenes of our own, no AI: every scene shows something, with no gap, a plain sketch
//               for the drawn one; then made (the drawing as words) at exactly the rough cut's times (every night, step 39)
//   neon … physics, studio3d   a 20-second video from an idea in one drawing style: every drawn scene drawn (a MathJax
//               error or a hang stands in for it, and that fails), the style's own helper used (maths, physics), on
//               the music's beat (Neon), a named shot kept and a new finish rendering only its scene with no AI (3D)
//   website     a public page recorded as a scene: recorded, with its title
//   rules       a rule saved, a script written that follows it (code checks it), and a correction made twice in
//               two scenes offered as a rule (the corrections in the rehearsal's space are cleared first)
//   graphics    now also keeps what it put on in the graphics library, and checks that the next night is offered it
//   look        the AI's look at a short export: it ran, and cost about its price
//   sheet       a picture of six frames from each export, one row each, for the Operator page (every night)
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { and, eq, gte, inArray, ne, notInArray, sql } from 'drizzle-orm'
import {
  REHEARSAL_EVERY_NIGHT,
  SHORT_SECONDS,
  codeMoment,
  lookPrice,
  musicBeats,
  spelledNumbers,
  type LookResult,
  type RehearsalPlan,
  type RuleSuggestion,
  type SavedGraphic,
  type ScriptScene,
  type SceneVisual,
  addAsset,
  addItem,
  applyCutPlan,
  applyGraphics,
  brandPalette,
  createProject,
  createVideoItem,
  graphicIsUsable,
  heardShare,
  pictureSize,
  placeBeats,
  postProblems,
  projectDuration,
  recordingWords,
  roughFaults,
  scoreTakes,
  setPasses,
  shortProject,
  shortsAgreement,
  usageCost,
  wholeSentences,
  wordLines,
  type Asset,
  type Beat,
  type BeatPlan,
  type CutPlan,
  type ExportResult,
  type FinishCheckResult,
  type Job,
  type PictureSet,
  type PlacedBeat,
  type PlantedTake,
  type PostPictures,
  type PostWords,
  type Project,
  type ProjectDocResponse,
  type RehearsalCheck,
  type RehearsalJobRun,
  type RehearsalScore,
  type RehearsalStep,
  type RehearsalStepId,
  type ShortsPlan,
  cleanWords,
  momentSeconds,
  type RoughCutView,
  type Transcript,
  type TranscriptWord,
  type UploadTicket,
} from '@producer/core'
import { SERVER_ROOT } from '../config'
import { ctx } from '../context'
import { jobs, spaceCorrections, spaceRules, usageDaily } from '../db/schema'
import { log } from '../log'
import { loadAsset, tmpDir } from '../services/assets'
import { HOUSE_SPACES } from '../services/house'
import { monthStart } from '../services/metering'
import { probe } from '../media/process'
import { runOk } from '../media/proc'
import { Caller, REHEARSAL_SPACE, RouteError } from './space'
import { turnCodes, turnOfStep } from './code'

/** The recordings and what is known about them (rehearsal/recordings.json beside the server's src). */
export interface Recording {
  file: string
  title: string
  source: string
  duration: number
  /** What is said in it, as heard on the computer that chose it (the same speech model). */
  said: string
}
export interface Recordings {
  a: Recording
  b: Recording
  c: Recording & { planted: PlantedTake[] }
}
export const RECORDINGS_DIR = path.join(SERVER_ROOT, 'rehearsal')
export function readRecordings(): Recordings {
  return JSON.parse(fs.readFileSync(path.join(RECORDINGS_DIR, 'recordings.json'), 'utf8')) as Recordings
}

/** Videos from an idea, one a night by the day of the week: everyday science anyone can check. */
const IDEAS = [
  ['Why the Moon has phases', 'The Moon makes no light of its own. As it goes round the Earth each month we see more or less of its sunlit half, from new moon to full moon and back.'],
  ['How a rainbow forms', 'Sunlight going into raindrops bends, splits into its colours and reflects back out, so with the Sun behind you a rainbow appears opposite it.'],
  ['Why the sky is blue', 'Air scatters blue light from the Sun far more than red light, so blue reaches our eyes from every part of the sky.'],
  ['How plants make food', 'Leaves take in sunlight, water and carbon dioxide and turn them into sugar, giving out oxygen as they do.'],
  ['Why we have seasons', 'The Earth is tilted, so for half the year one half of it leans towards the Sun and gets longer, warmer days.'],
  ['How a lever works', 'A long bar on a pivot lets a small push far from the pivot lift a heavy load close to it.'],
  ['Why ice floats', 'Water expands as it freezes, so ice is lighter than the same amount of liquid water and rises to the top.'],
] as const

/** The rough cut every night makes: the same three scenes, so nothing about them is the AI's (step 39). */
export const ROUGH_SCENES: ScriptScene[] = [
  { id: 's01', title: 'The Moon', headline: 'Why the Moon changes shape', narration: 'The Moon makes no light of its own. What we see is sunlight on it.', footage: [], visual: { kind: 'motion', points: ['No light of its own', 'It reflects the Sun'] } },
  { id: 's02', title: 'The turn', headline: 'Round the Earth', narration: 'As it goes round the Earth, we see more or less of its sunlit half.', footage: [], visual: { kind: 'drawn', prompt: 'The Moon goes round the Earth, half of it lit by the Sun' } },
  { id: 's03', title: 'The phases', headline: 'One month, four phases', narration: 'So each month it goes from new to full, and back again.', footage: [], visual: { kind: 'diagram', diagram: { type: 'cycle', items: ['New', 'First quarter', 'Full', 'Last quarter'] } } },
]

/** Something to stop the night for: a member's job came along (do the step again later), or it was stopped. */
export class Pause extends Error {}
export class Stop extends Error {}

export interface NightControl {
  /** Throws Stop when the night was stopped. */
  stopped(): void
  /** Wait until no member's job is running or waiting (throws Stop if that takes past the night's end; for a step
   * that uses the AI, also once the month's AI is spent). */
  quiet(ai: boolean): Promise<void>
  /** Is a member's job running or waiting right now? */
  busy(): Promise<boolean>
  /** A step finished: written to the night's row as it goes. */
  saveStep(step: RehearsalStep): Promise<void>
}

interface Made {
  assets: Partial<Record<'a' | 'b' | 'c', Asset>>
  /** Projects to export, by the step that made them (captions, cleanup, graphics, idea, neon …), and their names. */
  projects: Record<string, string>
  exports: Record<string, ExportResult>
  names: Record<string, string>
}

/** The page a website scene records (a public, steady page about the Moon, like the night's other material). */
export const REHEARSAL_WEBSITE = 'https://en.wikipedia.org/wiki/Lunar_phase'

/** A video from an idea in one drawing style (step 32): what it is about, and what the style should show. */
const STYLED: Record<'neon' | 'papercut' | 'pixelart' | 'chart3d' | 'mathboard' | 'physics' | 'studio3d', { style: string; label: string; title: string; idea: string; uses?: RegExp; usesWhat?: string; /** The scene to draw, when one is about this. */ about?: RegExp }> = {
  neon: { style: 'neon', label: 'Neon', title: 'Why cities glow at night', idea: 'Street lamps, signs and windows send light up into the sky. Dust and water in the air scatter it back down, so a city glows orange on the clouds above it.' },
  papercut: { style: 'papercut', label: 'Papercut', title: 'How a seed becomes a tree', idea: 'A seed holds a tiny plant and its food. With water and warmth it splits, sends a root down and a shoot up, and year by year the shoot grows into a trunk.' },
  pixelart: { style: 'pixelart', label: 'Pixel art', title: 'How a computer adds', idea: 'Inside a computer, numbers are rows of ones and zeros. Tiny switches add two rows column by column, carrying a one to the next column when both are one.' },
  chart3d: { style: 'chart3d', label: '3D chart', title: 'How far the planets are', idea: 'Mercury is about 58 million kilometres from the Sun, the Earth 150 million, Mars 228 million and Jupiter 778 million: each a big step further out.' },
  mathboard: { style: 'mathboard', label: 'Blackboard maths', title: 'How compound interest grows', idea: 'Money that earns 10% a year grows by its interest, and next year the interest earns interest too: after n years it is the start times 1.1 to the power n, so it doubles in about seven years.', uses: /env\.(math|graph|tracker)\s*\(/, usesWhat: 'It writes a formula or draws a graph', about: /formula|equation|graph|curve|power|chart/i },
  physics: { style: 'clean', label: 'physics', title: 'Why a tall tower falls', idea: 'Stack blocks into a tall thin tower and give it a push: once its middle leans past its base, gravity pulls it over and the blocks tumble and pile up on the ground.', uses: /env\.physics(3d)?\s*\(/, usesWhat: 'It uses the physics engine', about: /fall|tumbl|toppl|collaps|pile/i },
  studio3d: { style: 'studio3d', label: '3D studio', title: 'How a lighthouse warns ships', idea: 'A lighthouse turns a bright lamp behind a lens, so its beam sweeps the sea. Each lighthouse flashes in its own pattern, so sailors know where they are.' },
}

const JOB_LIMIT_MS = 45 * 60_000
type Drawn = Extract<SceneVisual, { kind: 'drawn' }>

/**
 * The script with `n` drawn scenes and the rest as animated text: each drawing costs about $1.50 of AI, and one shows
 * whether the style works. The ones `about` matches are kept first; when the writer chose none, the first scene is drawn.
 */
export function drawOnly(scenes: ScriptScene[], n: number, style: string, about?: RegExp): ScriptScene[] {
  const drawn = scenes.filter((s) => s.visual?.kind === 'drawn')
  const pool = drawn.length ? drawn : scenes.slice(0, 1)
  const fits = (s: ScriptScene) => (about?.test(`${s.headline} ${s.narration} ${s.visual?.kind === 'drawn' ? s.visual.prompt : ''}`) ? 0 : 1)
  const keep = new Set([...pool].sort((a, b) => fits(a) - fits(b)).slice(0, n).map((s) => s.id))
  return scenes.map((s) => {
    if (keep.has(s.id)) return s.visual?.kind === 'drawn' ? s : { ...s, visual: { kind: 'drawn', prompt: `${s.headline}. ${s.narration}`.slice(0, 1500), style } }
    return s.visual?.kind === 'drawn' ? { ...s, visual: { kind: 'motion' } } : s
  })
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** What the space's AI has cost this month, or from another day on (usage rows priced), to take a step's cost as the difference. */
export async function spentThisMonth(workspaceId = REHEARSAL_SPACE, from = monthStart()): Promise<number> {
  const rows = await ctx()
    .db.select({ metric: usageDaily.metric, subject: usageDaily.subject, amount: sql<number>`sum(${usageDaily.amount})` })
    .from(usageDaily)
    .where(and(eq(usageDaily.workspaceId, workspaceId), gte(usageDaily.day, from), inArray(usageDaily.metric, ['ai.input_tokens', 'ai.output_tokens', 'ai.cost_microusd'])))
    .groupBy(usageDaily.metric, usageDaily.subject)
  return usageCost(rows.map((r) => ({ ...r, amount: Number(r.amount) })))
}
export { spentThisMonth as rehearsalSpentThisMonth }

/** Is a member's job running, or waiting for a slot? (A voice for a desktop waits for that desktop: not counted.) */
export async function membersBusy(): Promise<boolean> {
  const [row] = await ctx()
    .db.select({ n: sql<number>`count(*)::int` })
    .from(jobs)
    .where(and(notInArray(jobs.workspaceId, HOUSE_SPACES), inArray(jobs.status, ['queued', 'running']), ne(jobs.kind, 'voice.relay')))
  return Number(row?.n ?? 0) > 0
}

/** Runs the night's steps in order. */
export class Night {
  readonly steps: RehearsalStep[] = []
  readonly score: RehearsalScore = {}
  private made: Made = { assets: {}, projects: {}, exports: {}, names: {} }
  private runs: RehearsalJobRun[] = []
  /** The sheet of frames, once made (kept on its step). */
  private sheetOut?: RehearsalStep['sheet']

  constructor(
    private readonly call: Caller,
    private readonly ctl: NightControl,
    private readonly rec: Recordings,
    private readonly day: string,
    private readonly plan: Pick<RehearsalPlan, 'steps'>,
  ) {}

  async run(): Promise<void> {
    const needs: Partial<Record<RehearsalStepId, () => string | null>> = {
      transcribe: () => (Object.keys(this.made.assets).length ? null : 'no recording was uploaded'),
      cleanup: () => (this.made.assets.c?.transcript ? null : 'the recording with retakes wasn’t heard'),
      shorts: () => (this.made.assets.a?.transcript ? null : 'the recording for shorts wasn’t heard'),
      graphics: () => (this.made.assets.b?.transcript ? null : 'the recording for graphics wasn’t heard'),
      captions: () => (this.made.assets.a?.transcript ? null : 'the recording for the short wasn’t heard'),
      website: () => (ctx().config.chromePath ? null : 'this server has no Chrome to record a page with'),
      export: () => (Object.keys(this.made.projects).length ? null : 'no project was made'),
      check: () => (Object.keys(this.made.exports).length ? null : 'nothing was exported'),
      look: () => (Object.keys(this.made.exports).length ? null : 'nothing was exported'),
      sheet: () => (Object.keys(this.made.exports).length ? null : 'nothing was exported'),
      post: () => (this.made.exports.cleanup ? null : 'the cleaned recording wasn’t exported'),
      picture: () => (this.made.exports.cleanup ? null : 'the cleaned recording wasn’t exported'),
      trial: () => (ctx().config.provisionSecret ? null : 'the website’s sign-up isn’t set up on this server (PROVISION_SECRET)'),
    }
    for (const id of this.plan.steps) {
      this.ctl.stopped()
      const missing = needs[id]?.()
      if (missing) {
        await this.record({ id, status: 'skipped', startedAt: Date.now(), ms: 0, usd: 0, checks: [], jobs: [], error: `Not run: ${missing}` })
        continue
      }
      let tries = 0
      for (;;) {
        tries++
        await this.ctl.quiet(!REHEARSAL_EVERY_NIGHT.includes(id))
        const startedAt = Date.now()
        const before = await spentThisMonth()
        this.runs = []
        let checks: RehearsalCheck[] = []
        let error: string | undefined
        try {
          checks = await this.step(id)
        } catch (e) {
          if (e instanceof Stop) throw e
          // a member's job came along: their work first, this step again when they are done
          if (e instanceof Pause && tries < 4) {
            log.info('rehearsal step paused for a member’s job', { step: id, tries })
            continue
          }
          error = e instanceof Pause ? 'members kept the server busy' : e instanceof Error ? e.message : String(e)
          log.warn('rehearsal step failed', { step: id, error })
        }
        const usd = Math.max(0, (await spentThisMonth()) - before)
        const failed = !!error || checks.some((c) => !c.ok)
        await this.record({ id, status: failed ? 'failed' : 'passed', startedAt, ms: Date.now() - startedAt, usd, checks, jobs: this.runs, ...(error ? { error } : {}), ...(tries > 1 ? { tries } : {}), ...(id === 'sheet' && this.sheetOut ? { sheet: this.sheetOut } : {}) })
        break
      }
    }
  }

  private async record(s: RehearsalStep) {
    // the code its turn checks, as this server has it (step 36b)
    const turn = turnOfStep(s.id)
    if (turn) s = { ...s, code: turnCodes()[turn] }
    this.steps.push(s)
    await this.ctl.saveStep(s)
  }

  private step(id: RehearsalStepId): Promise<RehearsalCheck[]> {
    switch (id) {
      case 'upload':
        return this.upload()
      case 'transcribe':
        return this.transcribe()
      case 'cleanup':
        return this.cleanup()
      case 'shorts':
        return this.shorts()
      case 'graphics':
        return this.graphics()
      case 'idea':
        return this.idea()
      case 'export':
        return this.exportAll()
      case 'check':
        return this.finishCheck()
      case 'post':
        return this.post()
      case 'picture':
        return this.picture()
      case 'trial':
        return import('./trial').then((t) => t.walkTrial(() => this.ctl.stopped()))
      case 'captions':
        return this.captions()
      case 'rough':
        return this.rough()
      case 'neon':
      case 'papercut':
      case 'pixelart':
      case 'chart3d':
      case 'mathboard':
      case 'physics':
      case 'studio3d':
        return this.styled(id)
      case 'website':
        return this.website()
      case 'rules':
        return this.rules()
      case 'look':
        return this.look()
      case 'sheet':
        return this.sheet()
    }
  }

  // ---- jobs, as the website waits for them ----

  /** Start a job through its route, then wait for it as the website does; a member's job coming along stops it. */
  private async job<T>(start: () => Promise<{ id: string; kind?: string } | Job>, kind: string, what?: string): Promise<T> {
    const first = (await start()) as Job
    const t0 = Date.now()
    const run: RehearsalJobRun = { kind, jobId: first.id, ...(what ? { what } : {}), status: 'queued', ms: 0 }
    this.runs.push(run)
    for (;;) {
      // every 2 s at first, then every 5 s: a long export isn't asked about a thousand times
      await sleep(Date.now() - t0 < 30_000 ? 2000 : 5000)
      const j = await this.call.json<Job>('GET', `/api/jobs/${first.id}`)
      run.status = j.status
      run.ms = j.status === 'done' || j.status === 'error' ? Math.max(0, j.updatedAt - j.createdAt) : Date.now() - t0
      if (j.status === 'done') {
        const made = kind === 'export.render' ? (j.result as ExportResult | undefined)?.made : undefined
        if (made) run.made = made
        return (j.result ?? {}) as T
      }
      if (j.status === 'error' || j.status === 'cancelled') {
        run.error = j.error ?? j.status
        throw new Error(`${kind}: ${j.error ?? 'it was cancelled'}`)
      }
      const cancel = () => this.call.json('POST', `/api/jobs/${first.id}/cancel`, {}).catch(() => undefined)
      try {
        this.ctl.stopped()
      } catch (e) {
        await cancel()
        run.status = 'cancelled'
        throw e
      }
      if (await this.ctl.busy()) {
        await cancel()
        run.status = 'cancelled'
        run.error = 'stopped for a member’s job'
        throw new Pause()
      }
      if (Date.now() - t0 > JOB_LIMIT_MS) {
        await cancel()
        throw new Error(`${kind} took longer than ${JOB_LIMIT_MS / 60_000} minutes`)
      }
    }
  }

  private async asset(id: string): Promise<Asset> {
    return (await this.call.json<{ asset: Asset }>('GET', `/api/assets/${id}`)).asset
  }

  /** A project with the recording on its timeline, made as New video → Edit my recording makes it. */
  private async projectWith(asset: Asset, name: string): Promise<{ id: string; project: Project; version: number; itemId: string }> {
    const w = asset.width && asset.height ? Math.round(asset.width / 2) * 2 : 1920
    const h = asset.width && asset.height ? Math.round(asset.height / 2) * 2 : 1080
    let p = createProject({ name, width: w, height: h })
    p = addAsset(p, asset)
    const item = createVideoItem(asset, 0)
    p = addItem(p, item)
    const r = await this.call.json<ProjectDocResponse>('POST', '/api/projects', { workspaceId: REHEARSAL_SPACE, name, project: p })
    return { id: r.project.id, project: r.project, version: r.version, itemId: item.id }
  }

  private async save(id: string, project: Project, baseVersion: number) {
    return this.call.json<{ version: number }>('PUT', `/api/projects/${id}`, { project, baseVersion })
  }

  // ---- the steps ----

  private async upload(): Promise<RehearsalCheck[]> {
    const checks: RehearsalCheck[] = []
    for (const key of ['a', 'b', 'c'] as const) {
      const r = this.rec[key]
      const bytes = new Uint8Array(await fsp.readFile(path.join(RECORDINGS_DIR, r.file)))
      const name = `${this.day} ${r.title}`
      const ticket = await this.call.json<UploadTicket>('POST', '/api/uploads', { workspaceId: REHEARSAL_SPACE, filename: `${name}.mp4`, mime: 'video/mp4', size: bytes.byteLength })
      // straight to the bucket when the server keeps files there, as a browser sends them; through the server otherwise
      const put = ticket.url.startsWith('/')
        ? await this.call.req('PUT', ticket.url, bytes, ticket.headers)
        : await fetch(ticket.url, { method: 'PUT', headers: ticket.headers, body: bytes as unknown as BodyInit })
      if (!put.ok) throw new Error(`the upload of ${r.title} was refused (${put.status})`)
      await this.call.json('POST', `/api/assets/${ticket.assetId}/complete`, {})
      const t0 = Date.now()
      let a: { asset: Asset; status: string; error?: string }
      for (;;) {
        await sleep(2000)
        a = await this.call.json('GET', `/api/assets/${ticket.assetId}`)
        if (a.status === 'ready' || a.status === 'error') break
        if (Date.now() - t0 > 20 * 60_000) throw new Error(`${r.title} was still processing after 20 minutes`)
        this.ctl.stopped()
      }
      this.runs.push({ kind: 'asset.process', jobId: ticket.assetId, status: a.status === 'ready' ? 'done' : 'error', ms: Date.now() - t0, ...(a.error ? { error: a.error } : {}) })
      const d = a.asset.duration ?? 0
      checks.push({ what: `${r.title} is ready`, ok: a.status === 'ready', detail: a.status === 'ready' ? `${(Date.now() - t0) / 1000 < 1 ? 'at once' : `in ${Math.round((Date.now() - t0) / 1000)} s`}` : a.error })
      checks.push({ what: `${r.title} is as long as it should be`, ok: Math.abs(d - r.duration) <= 0.5, detail: `${d.toFixed(1)} s (expected ${r.duration.toFixed(1)} s)` })
      if (a.status === 'ready') this.made.assets[key] = a.asset
    }
    return checks
  }

  private async transcribe(): Promise<RehearsalCheck[]> {
    const checks: RehearsalCheck[] = []
    const shares: number[] = []
    for (const key of ['a', 'b', 'c'] as const) {
      const a = this.made.assets[key]
      if (!a) continue
      const r = await this.job<{ transcript: Transcript }>(() => this.call.json('POST', '/api/ai/transcribe', { assetId: a.id }), 'ai.transcribe')
      const heard = r.transcript.segments.map((s) => s.text).join(' ')
      const share = heardShare(this.rec[key].said, heard) ?? 0
      shares.push(share)
      checks.push({ what: `Most of what is said in ${this.rec[key].title} is heard`, ok: share >= 0.85, detail: `${Math.round(share * 100)}% of its words` })
      this.made.assets[key] = await this.asset(a.id)
    }
    this.score.heard = shares.length ? Math.round((shares.reduce((x, y) => x + y, 0) / shares.length) * 1000) / 1000 : null
    return checks
  }

  private async cleanup(): Promise<RehearsalCheck[]> {
    const asset = this.made.assets.c!
    const made = await this.projectWith(asset, `${this.day} Cleaned up`)
    const end = asset.duration ?? this.rec.c.duration
    const r = await this.job<{ plan: CutPlan }>(
      () => this.call.json('POST', '/api/ai/recording/cut-plan', { projectId: made.id, itemId: made.itemId, assetId: asset.id, start: 0, end }),
      'ai.recording.cut',
    )
    const plan = r.plan
    const words: TranscriptWord[] = (asset.transcript?.segments ?? []).flatMap((s) => s.words)
    this.score.takes = scoreTakes(this.rec.c.planted, words, plan.cuts)
    const cleaned = applyCutPlan(made.project, plan, new Set(plan.cuts.filter((c) => c.on).map((c) => c.id)))
    await this.save(made.id, cleaned, made.version)
    this.made.projects.cleanup = made.id
    this.made.names.cleanup = 'The cleaned recording'
    const before = projectDuration(made.project)
    const after = projectDuration(cleaned)
    const t = this.score.takes
    return [
      { what: 'The space’s AI picked the takes', ok: plan.decidedBy === 'ai', detail: plan.decidedBy === 'ai' ? `${plan.groups.length} repeated ${plan.groups.length === 1 ? 'line' : 'lines'} found` : plan.note },
      { what: 'Most of the recording is kept', ok: after >= before * 0.5 && after < before, detail: `${after.toFixed(1)} s of ${before.toFixed(1)} s` },
      { what: 'Retakes put in on purpose', ok: true, detail: `${t.planted}: said once and whole ${t.once}, still twice ${t.twice}, cut into ${t.damaged}` },
    ]
  }

  private async shorts(): Promise<RehearsalCheck[]> {
    const asset = this.made.assets.a!
    // as the shorts say them: without the repeated lines they are cut of
    const words: TranscriptWord[] = cleanWords((asset.transcript?.segments ?? []).flatMap((s) => s.words))
    const plans: ShortsPlan[] = []
    for (let k = 0; k < 2; k++) plans.push((await this.job<{ plan: ShortsPlan }>(() => this.call.json('POST', '/api/ai/recording/shorts', { assetId: asset.id }), 'ai.recording.shorts')).plan)
    this.score.shortsAgree = shortsAgreement(plans[0].moments, plans[1].moments)
    const checks: RehearsalCheck[] = [{ what: 'The space’s AI picked moments', ok: plans.every((p) => p.decidedBy === 'ai' && p.moments.length > 0), detail: [...new Set(plans.map((p) => (p.decidedBy === 'ai' ? `${p.moments.length} moments` : (p.note ?? 'none'))))].join(' and ') }]
    const all = plans.flatMap((p) => p.moments)
    const long = all.filter((m) => momentSeconds(m) < SHORT_SECONDS.min - 0.5 || momentSeconds(m) > SHORT_SECONDS.max + 0.5)
    checks.push({ what: `Each short is ${SHORT_SECONDS.min} to ${SHORT_SECONDS.max} seconds`, ok: !long.length, detail: long.length ? long.map((m) => `“${m.title}” ${momentSeconds(m).toFixed(0)} s`).join('; ') : `${all.length} checked` })
    const broken = all.map((m) => ({ m, w: wholeSentences(words, m.start, m.end) })).filter((x) => !x.w.starts || !x.w.ends)
    checks.push({
      what: 'Each short starts and ends on a whole sentence',
      ok: !broken.length,
      detail: broken.length ? broken.map((x) => `“${x.m.title}”: ${!x.w.starts ? `starts at “${x.w.first}”` : ''}${!x.w.starts && !x.w.ends ? ', ' : ''}${!x.w.ends ? `ends at “${x.w.last}”` : ''}`).join('; ') : `${all.length} checked`,
    })
    const first = plans[0].moments[0]
    if (first) {
      const p = shortProject({ asset, moment: first, name: `${this.day} ${first.title}`, cut: true, captions: true, hook: true })
      await this.call.json<ProjectDocResponse>('POST', '/api/projects', { workspaceId: REHEARSAL_SPACE, name: p.name, width: 1080, height: 1920, project: p })
      const d = projectDuration(p)
      checks.push({ what: 'The first short became a project', ok: d > 0 && d <= first.end - first.start + 0.5, detail: `${d.toFixed(1)} s` })
    }
    return checks
  }

  private async graphics(): Promise<RehearsalCheck[]> {
    const asset = this.made.assets.b!
    const made = await this.projectWith(asset, `${this.day} Graphics`)
    const words = recordingWords(made.project, [asset.id])
    const lines = wordLines(words)
    const until = projectDuration(made.project)
    // what earlier nights kept in the graphics library: the same recording's graphics should be offered from it
    const library = (await this.call.json<{ graphics: SavedGraphic[] }>('GET', `/api/workspaces/${REHEARSAL_SPACE}/graphics`)).graphics
    const r = await this.job<{ plan: BeatPlan; sounds: unknown[] }>(
      () => this.call.json('POST', '/api/ai/recording/graphics-plan', { projectId: made.id, from: 0, lines, look: { assetId: asset.id } }),
      'ai.recording.graphics',
    )
    // what needs no other job: website recordings and cutaway footage are left out of the rehearsal
    let beats: Beat[] = r.plan.beats.filter((b) => b.on && b.graphic.kind !== 'website' && b.graphic.kind !== 'cutaway' && graphicIsUsable(b.graphic))
    const pictures = beats.filter((b) => b.graphic.kind === 'picture')
    beats = beats.filter((b) => b.graphic.kind !== 'picture' || b === pictures[0])
    // the AI chose no picture: one is asked for over a line in the middle, so a drawing is always rehearsed
    if (!pictures.length && lines.length) {
      const line = lines[Math.floor(lines.length / 2)]
      beats.push({ id: 'rehearsal-picture', start: line.start, end: Math.max(line.end, line.start + 4), graphic: { kind: 'picture', description: `A simple drawing of: ${line.text}`.slice(0, 280) }, why: 'rehearsal', on: true, from: 'person' } as Beat)
    }
    const placed: PlacedBeat[] = placeBeats(beats, words, until)
    const pb = placed.find((x) => x.beat.graphic.kind === 'picture')
    let drawn = false
    if (pb && pb.beat.graphic.kind === 'picture') {
      const wordsFrom = pb.words.map((w) => ({ w: w.w, start: Math.max(0, Math.round((w.start - pb.start) * 1000) / 1000), end: Math.max(0, Math.round((w.end - pb.start) * 1000) / 1000) }))
      const still = await this.job<{ still: string; description: string }>(
        () => this.call.json('POST', '/api/ai/recording/graphics-picture', { projectId: made.id, description: (pb.beat.graphic as { description: string }).description.slice(0, 300), words: wordsFrom.slice(0, 400), duration: Math.min(60, Math.max(1, pb.duration)), size: pictureSize(made.project, pb.layout) }),
        'ai.recording.picture',
      )
      const stillJob = this.runs[this.runs.length - 1].jobId
      const rendered = await this.job<{ asset: Asset }>(
        () => this.call.json('POST', '/api/ai/recording/graphics-picture/render', { projectId: made.id, stillJobId: stillJob, duration: Math.min(60, Math.max(1, pb.duration)), name: still.description.slice(0, 120) }),
        'ai.recording.picture.render',
      )
      pb.beat.drawing = { jobId: stillJob, still: still.still, description: still.description, asset: rendered.asset, rendered: pb.duration }
      drawn = !!rendered.asset
    }
    const got = await this.call.json<ProjectDocResponse>('GET', `/api/projects/${made.id}`)
    const put = applyGraphics(got.project, placed, brandPalette(null))
    await this.save(made.id, put.project, got.version)
    this.made.projects.graphics = made.id
    this.made.names.graphics = 'The recording with graphics'
    // kept in the library as the editor keeps them once they are put on (website and cutaway graphics never are)
    const keep = placed.map((x) => ({
      graphic: x.beat.graphic,
      layout: x.layout,
      ...(x.beat.library ? { library: x.beat.library.id } : {}),
      ...(x.beat.graphic.kind === 'picture' && x.beat.drawing?.asset && x.beat.drawing.still.startsWith('data:image/') ? { picture: { assetId: x.beat.drawing.asset.id, still: x.beat.drawing.still, rendered: Math.min(60, Math.max(0.5, x.beat.drawing.rendered ?? x.duration)), ...(x.beat.drawing.jobId ? { stillJobId: x.beat.drawing.jobId } : {}) } } : {}),
    }))
    const kept = keep.length ? await this.call.json<{ added: number; used: number; full: boolean }>('POST', `/api/workspaces/${REHEARSAL_SPACE}/graphics/keep`, { projectId: made.id, projectName: `${this.day} Graphics`, graphics: keep.slice(0, 60) }) : { added: 0, used: 0, full: false }
    const offered = r.plan.beats.filter((b) => b.library).length
    const checks: RehearsalCheck[] = [
      { what: 'The space’s AI found moments for graphics', ok: r.plan.beats.length > 0, detail: `${r.plan.beats.length} found${r.plan.note ? `; ${r.plan.note}` : ''}` },
      { what: 'A picture was drawn and rendered', ok: drawn, detail: pictures.length ? 'one the AI suggested' : 'one asked for over a line' },
      { what: 'The graphics are on the timeline', ok: put.count > 0, detail: `${put.count}` },
      { what: 'They were kept in the graphics library', ok: !keep.length || kept.added + kept.used > 0, detail: `${kept.added} new, ${kept.used} used again${kept.full ? '; the library is full' : ''}` },
    ]
    // the same recording as an earlier night: some of what was kept then should come back "From your library"
    if (library.length >= 3) checks.push({ what: 'Graphics kept on earlier nights were offered from the library', ok: offered > 0, detail: `${offered} of ${r.plan.beats.length} offered; ${library.length} in the library` })
    return checks
  }

  private async idea(): Promise<RehearsalCheck[]> {
    const [title, idea] = IDEAS[new Date(`${this.day}T00:00:00Z`).getUTCDay() % IDEAS.length]
    const brief = { title, source: 'idea', idea, lengthSec: 20, aspect: '16:9', visualKinds: ['drawn', 'motion'], drawingStyle: 'clean', music: 'off' }
    const v = await this.ideaVideo(`${this.day} ${title}`, brief, (x) => drawOnly(x, 1, 'clean'))
    const scenes = v.written
    const d = projectDuration(v.got.project)
    this.made.projects.idea = v.id
    this.made.names.idea = 'The video from an idea'
    return [
      { what: 'The script was written', ok: scenes.length > 0, detail: `${scenes.length} ${scenes.length === 1 ? 'scene' : 'scenes'}` },
      { what: 'It has a drawn scene', ok: scenes.some((x) => x.visual?.kind === 'drawn') },
      { what: 'The video is about the length asked for', ok: d >= 10 && d <= 60, detail: `${d.toFixed(1)} s (asked for 20 s)` },
    ]
  }

  /** A rough cut and the video made from it, with no AI: what is watched before is what is made after. */
  private async rough(): Promise<RehearsalCheck[]> {
    const brief = { title: 'Why the Moon changes shape', source: 'idea', idea: IDEAS[0][1], lengthSec: 20, aspect: '16:9', visualKinds: ['motion', 'diagram', 'drawn'], music: 'off' }
    const made = await this.call.json<ProjectDocResponse>('POST', '/api/projects', { workspaceId: REHEARSAL_SPACE, name: `${this.day} ${brief.title} (a rough cut)`, kind: 'producer', width: 1920, height: 1080 })
    const id = made.project.id
    await this.job(() => this.call.json('POST', '/api/ai/produce/rough', { projectId: id, scenes: ROUGH_SCENES, brief, sketch: 'plain' }), 'ai.produce.rough')
    const v = await this.call.json<RoughCutView | null>('GET', `/api/ai/produce/rough?projectId=${id}`)
    if (!v) return [{ what: 'There is a rough cut to watch', ok: false }]
    const faults = roughFaults(v)
    const sketched = v.scenes.filter((x) => x.sketch).map((x) => x.id)
    // the drawing is made as words: nothing is paid for, and the times are what is compared
    const scenes = v.rough.scenes.map((x) => (x.visual?.kind === 'drawn' ? { ...x, visual: { kind: 'motion' as const, points: [x.headline] } } : x))
    await this.job(() => this.call.json('POST', '/api/ai/produce/assemble', { projectId: id, scenes, brief }), 'ai.produce.assemble')
    const got = await this.call.json<ProjectDocResponse>('GET', `/api/projects/${id}`)
    const times = (p: Project) => p.tracks.flatMap((t) => t.items).filter((i) => i.type === 'audio' && /^s\d/.test(i.name ?? '')).map((i) => `${i.start.toFixed(2)}–${(i.start + i.duration).toFixed(2)}`).join(', ')
    const [was, is] = [times(v.project), times(got.project)]
    return [
      { what: 'Every scene shows something, one after the other', ok: v.scenes.length === ROUGH_SCENES.length && !faults.length, detail: faults.join('; ').slice(0, 300) || `${v.scenes.length} scenes` },
      { what: 'Only the drawn scene is a sketch', ok: sketched.join() === 's02', detail: sketched.join(', ') || 'none' },
      { what: 'It is narrated', ok: was.split(', ').length === ROUGH_SCENES.length, detail: was || 'no voice' },
      { what: 'The video is timed as the rough cut was', ok: !!was && was === is, detail: was === is ? `${projectDuration(got.project).toFixed(1)} s` : `the video: ${is || 'no voice'}` },
      { what: 'The rough cut is gone once the video is made', ok: got.project.ai?.status === 'assembled' && !got.project.ai.rough },
    ]
  }

  private async exportAll(): Promise<RehearsalCheck[]> {
    const checks: RehearsalCheck[] = []
    const names = this.made.names
    for (const [key, id] of Object.entries(this.made.projects)) {
      const got = await this.call.json<ProjectDocResponse>('GET', `/api/projects/${id}`)
      const want = projectDuration(got.project)
      let ex: ExportResult
      try {
        ex = await this.job<ExportResult>(() => this.call.json('POST', `/api/projects/${id}/export`, { resolution: '720p', quality: 'standard', format: 'mp4' }), 'export.render', names[key])
      } catch (e) {
        if (e instanceof Pause || e instanceof Stop) throw e
        checks.push({ what: `${names[key]} exported`, ok: false, detail: e instanceof Error ? e.message : String(e) })
        continue
      }
      this.made.exports[key] = ex
      checks.push({ what: `${names[key]} exported`, ok: true, detail: `${ex.duration.toFixed(1)} s, ${(ex.sizeBytes / 1e6).toFixed(1)} MB in ${Math.round((this.runs[this.runs.length - 1]?.ms ?? 0) / 1000)} s` })
      checks.push({ what: `${names[key]} is as long as its project`, ok: Math.abs(ex.duration - want) <= Math.max(0.5, want * 0.02), detail: `${ex.duration.toFixed(2)} s (project ${want.toFixed(2)} s)` })
      checks.push(await this.plays(ex, names[key]))
    }
    // the other formats people pick (step 27): the first seconds of the video from an idea (or, without it, the cleaned
    // recording) as a WebM and as a GIF. Short: a WebM is encoded whole, one VP9 encoder, about 24× an MP4's time
    const other = this.made.projects.idea ?? this.made.projects.captions ?? Object.values(this.made.projects)[0]
    if (other) {
      for (const f of [
        { format: 'webm', what: 'A WebM of the first 20 seconds', body: { resolution: '720p', quality: 'standard', format: 'webm', range: { from: 0, to: 20 } } },
        { format: 'gif', what: 'A GIF of the first 5 seconds', body: { resolution: '720p', fps: 24, quality: 'draft', format: 'gif', range: { from: 0, to: 5 } } },
      ] as const) {
        let ex: ExportResult
        try {
          ex = await this.job<ExportResult>(() => this.call.json('POST', `/api/projects/${other}/export`, f.body), 'export.render', f.what)
        } catch (e) {
          if (e instanceof Pause || e instanceof Stop) throw e
          checks.push({ what: `${f.what} exported`, ok: false, detail: e instanceof Error ? e.message : String(e) })
          continue
        }
        checks.push({ what: `${f.what} exported`, ok: ex.format === f.format, detail: `${ex.duration.toFixed(1)} s, ${(ex.sizeBytes / 1e6).toFixed(1)} MB in ${Math.round((this.runs[this.runs.length - 1]?.ms ?? 0) / 1000)} s` })
        checks.push(await this.plays(ex, f.what, { sound: f.format !== 'gif' }))
      }
    }
    return checks
  }

  /** The file decoded from start to end with no error, and as long as it says (a GIF: by its frames, and no sound). */
  private async plays(ex: ExportResult, name: string, o: { sound: boolean } = { sound: true }): Promise<RehearsalCheck> {
    const assetId = /\/api\/media\/([^/]+)\//.exec(ex.url)?.[1]
    if (!assetId) return { what: `${name} plays from start to end`, ok: false, detail: 'its file wasn’t found' }
    const row = await loadAsset(assetId)
    const dir = tmpDir('rehearsal')
    try {
      const file = path.join(dir, `export.${ex.format ?? 'mp4'}`)
      await ctx().storage.download(row.sourceKey, file)
      const r = await runOk(ctx().config.ffmpegPath, ['-v', 'error', '-i', file, '-f', 'null', '-'], {}, 'ffmpeg').catch((e: Error) => ({ stderr: e.message }))
      const info = await probe(file)
      const errors = r.stderr.trim()
      const plays = ex.format === 'gif' ? await gifSeconds(file) : (info.duration ?? 0)
      const ok = !errors && Math.abs(plays - ex.duration) <= 0.5 && info.hasAudio === o.sound
      return { what: `${name} plays from start to end`, ok, detail: errors ? errors.split('\n')[0].slice(0, 200) : `${plays.toFixed(1)} s, ${info.width}×${info.height}${info.hasAudio ? ' with sound' : ', no sound'}` }
    } finally {
      await fsp.rm(dir, { recursive: true, force: true }).catch(() => undefined)
    }
  }

  private async finishCheck(): Promise<RehearsalCheck[]> {
    const checks: RehearsalCheck[] = []
    const BROKEN = new Set(['stand-in', 'black', 'freeze', 'silence', 'missing-glyph', 'text-outside'])
    for (const [key, ex] of Object.entries(this.made.exports)) {
      if (!ex) continue
      const r = await this.job<FinishCheckResult>(() => this.call.json('POST', `/api/exports/${ex.exportId}/check`, {}), 'export.check')
      const bad = r.findings.filter((f) => BROKEN.has(f.kind))
      const faults = r.findings.filter((f) => f.sure === 'fault')
      checks.push({
        what: `Nothing broken in ${(this.made.names[key] ?? key).replace(/^The /, 'the ')}`,
        ok: !bad.length,
        detail: bad.length ? bad.map((f) => f.what).join('; ').slice(0, 300) : `${faults.length} ${faults.length === 1 ? 'fault' : 'faults'}, ${r.findings.length - faults.length} to look at${faults.length ? `: ${[...new Set(faults.map((f) => f.kind))].join(', ')}` : ''}`,
      })
    }
    return checks
  }

  private async post(): Promise<RehearsalCheck[]> {
    const ex = this.made.exports.cleanup!
    const r = await this.job<{ post: PostWords }>(() => this.call.json('POST', `/api/exports/${ex.exportId}/post`, {}), 'ai.export.post')
    const problems = postProblems(r.post)
    return [
      { what: 'The space’s AI wrote the words', ok: r.post.decidedBy === 'ai', detail: r.post.decidedBy === 'ai' ? `${r.post.titles.length} titles, ${r.post.hashtags.length} hashtags` : r.post.note },
      { what: 'Nothing in them that wasn’t said', ok: !problems.length, detail: problems.length ? problems.map((p) => `${p.part}: ${p.text}`).join('; ').slice(0, 300) : undefined },
    ]
  }

  private async picture(): Promise<RehearsalCheck[]> {
    const ex = this.made.exports.cleanup!
    const s = await this.job<{ pictures: PostPictures }>(() => this.call.json('POST', `/api/exports/${ex.exportId}/pictures/suggest`, {}), 'ai.export.pictures')
    const q = s.pictures.quotes[0]
    const checks: RehearsalCheck[] = [{ what: 'The space’s AI suggested lines', ok: s.pictures.suggestedBy === 'ai' && !!q, detail: `${s.pictures.quotes.length} lines${s.pictures.note ? `; ${s.pictures.note}` : ''}` }]
    if (!q) return checks
    const d = await this.job<{ pictures: PostPictures; set?: PictureSet }>(
      () => this.call.json('POST', `/api/exports/${ex.exportId}/pictures/draw`, { spec: { kind: 'quote', quote: q.text, at: q.at, by: 'NASA', frameAt: null, sizes: ['portrait', 'square', 'landscape', 'story'] } }),
      'ai.export.pictures',
    )
    const set = d.set ?? d.pictures.sets[d.pictures.sets.length - 1]
    const problems = set ? set.sizes.flatMap((z) => z.slides.flatMap((sl) => sl.check.problems.map((p) => `${z.size}: ${p.text}`))) : []
    checks.push({ what: 'The quote card was drawn in four sizes', ok: !!set && set.sizes.length === 4, detail: set ? `${set.sizes.length}` : 'none came back' })
    checks.push({ what: 'It passes its readability check', ok: !!set && setPasses(set), detail: problems.length ? problems.join('; ').slice(0, 300) : undefined })
    checks.push({ what: 'Every word on it was said', ok: !!set && !set.wordProblems.length, detail: set?.wordProblems.join('; ').slice(0, 300) || undefined })
    return checks
  }
  // ---- step 32 ----

  /** A short from a.mp4 cut and captioned by code, with no AI: every night, so exports have something to export. */
  private async captions(): Promise<RehearsalCheck[]> {
    const asset = this.made.assets.a!
    const words: TranscriptWord[] = (asset.transcript?.segments ?? []).flatMap((s) => s.words)
    const m = codeMoment(words, 15, 40)
    if (!m) return [{ what: 'A stretch of whole sentences was found', ok: false, detail: 'none 15 to 40 seconds long' }]
    const name = `${this.day} Short with captions`
    const p = shortProject({ asset, moment: { id: 'rehearsal', fromLine: 0, toLine: 0, start: m.start, end: m.end, title: name, hook: 'Cut and captioned by code', why: 'rehearsal' }, name, cut: true, captions: true, hook: true })
    const r = await this.call.json<ProjectDocResponse>('POST', '/api/projects', { workspaceId: REHEARSAL_SPACE, name, width: 1080, height: 1920, project: p })
    this.made.projects.captions = r.project.id
    this.made.names.captions = 'The short with captions'
    const d = projectDuration(p)
    const w = wholeSentences(words, m.start, m.end)
    const captions = p.tracks.flatMap((t) => t.items).filter((i) => i.type === 'caption').length
    return [
      { what: 'It starts and ends on a whole sentence', ok: w.starts && w.ends, detail: `“${w.first ?? ''} … ${w.last ?? ''}”, ${(m.end - m.start).toFixed(1)} s` },
      { what: 'The cut keeps most of it', ok: d > 5 && d <= m.end - m.start + 0.5, detail: `${d.toFixed(1)} s` },
      { what: 'It has captions', ok: captions > 0, detail: `${captions}` },
    ]
  }

  /** Script and assemble a 20-second video from an idea (as New video → From an idea does); the scenes as written. */
  private async ideaVideo(name: string, brief: Record<string, unknown>, change: (scenes: ScriptScene[]) => ScriptScene[]) {
    const made = await this.call.json<ProjectDocResponse>('POST', '/api/projects', { workspaceId: REHEARSAL_SPACE, name, kind: 'producer', width: 1920, height: 1080 })
    const s = await this.job<{ script: { scenes: ScriptScene[] }; rules?: number }>(() => this.call.json('POST', '/api/ai/produce/script', { projectId: made.project.id, assetIds: [], brief }), 'ai.produce.script')
    const scenes = change(s.script.scenes)
    const a = await this.job<{ notes?: string[] }>(() => this.call.json('POST', '/api/ai/produce/assemble', { projectId: made.project.id, scenes, brief }), 'ai.produce.assemble')
    const got = await this.call.json<ProjectDocResponse>('GET', `/api/projects/${made.project.id}`)
    return { id: made.project.id, written: scenes, got, notes: a.notes ?? [], after: (got.project.ai?.script?.scenes ?? []) as ScriptScene[] }
  }

  /** A video from an idea in one drawing style: drawn, in the style, with what the style should show. */
  private async styled(id: keyof typeof STYLED): Promise<RehearsalCheck[]> {
    const o = STYLED[id]
    const neon = id === 'neon'
    const brief = { title: o.title, source: 'idea', idea: o.idea, lengthSec: 20, aspect: '16:9', visualKinds: ['drawn', 'motion'], drawingStyle: o.style, music: neon ? 'auto' : 'off', ...(neon ? { onBeat: true } : {}) }
    const v = await this.ideaVideo(`${this.day} ${o.title}`, brief, (scenes) => {
      // the 3D studio's turn draws two (a new finish must leave the other alone), each given a named shot
      if (id === 'studio3d') return drawOnly(scenes, 2, o.style).map((x) => (x.visual?.kind === 'drawn' ? { ...x, visual: { ...x.visual, shot: 'orbit' } } : x))
      return drawOnly(scenes, 1, o.style, o.about)
    })
    this.made.projects[id] = v.id
    this.made.names[id] = `The ${o.label} video`
    const meant = v.after.filter((x) => x.visual?.kind === 'drawn').map((x) => ({ id: x.id, v: x.visual as Drawn }))
    const drawn = meant.filter((x) => x.v.assetId)
    const notes = v.notes.length ? `; ${v.notes.join('; ')}` : ''
    const d = projectDuration(v.got.project)
    const checks: RehearsalCheck[] = [
      { what: 'The script was written', ok: v.written.length > 0, detail: `${v.written.length} ${v.written.length === 1 ? 'scene' : 'scenes'}` },
      { what: 'Every drawn scene was drawn, none stood in for', ok: meant.length > 0 && drawn.length === meant.length, detail: `${drawn.length} of ${meant.length}${notes}`.slice(0, 400) },
      { what: `In the ${o.style} style`, ok: drawn.length > 0 && drawn.every((x) => (x.v.style ?? 'clean') === o.style), detail: [...new Set(drawn.map((x) => x.v.style ?? 'clean'))].join(', ') || undefined },
      { what: 'The video is about the length asked for', ok: d >= 10 && d <= 60, detail: `${d.toFixed(1)} s (asked for 20 s)` },
    ]
    if (o.uses) checks.push({ what: o.usesWhat!, ok: drawn.some((x) => o.uses!.test(x.v.code ?? '')), detail: `in ${drawn.filter((x) => o.uses!.test(x.v.code ?? '')).length} of ${drawn.length} drawn scenes` })
    if (neon) {
      const beats = musicBeats(v.got.project)
      checks.push({ what: 'Its music has a beat', ok: beats.length > 0, detail: `${beats.length} beats` })
      checks.push({ what: 'A drawn scene was drawn to the beat', ok: drawn.some((x) => x.v.beat), detail: `${drawn.filter((x) => x.v.beat).length} of ${drawn.length}` })
    }
    if (id === 'studio3d' && drawn.length) {
      checks.push({ what: 'Each drawn scene kept its named shot', ok: drawn.every((x) => x.v.shot === 'orbit'), detail: drawn.map((x) => x.v.shot ?? 'none').join(', ') })
      // a new finish on one scene: only that scene is rendered again, from its code, with no AI
      const target = drawn[0].id
      const before = new Map(drawn.map((x) => [x.id, x.v.assetId]))
      const scenes = v.after.map((x) => (x.id === target && x.visual?.kind === 'drawn' ? { ...x, visual: { ...x.visual, finish: 'clean' } } : x))
      const spent0 = await spentThisMonth()
      await this.job(() => this.call.json('POST', '/api/ai/produce/assemble', { projectId: v.id, scenes, brief: v.got.project.ai?.brief ?? brief, replace: true }), 'ai.produce.assemble')
      const spent = (await spentThisMonth()) - spent0
      const again = await this.call.json<ProjectDocResponse>('GET', `/api/projects/${v.id}`)
      const now = ((again.project.ai?.script?.scenes ?? []) as ScriptScene[]).filter((x) => x.visual?.kind === 'drawn')
      const changed = now.filter((x) => before.has(x.id) && (x.visual as Drawn).assetId !== before.get(x.id)).map((x) => x.id)
      checks.push({ what: 'A new finish rendered only its scene again', ok: changed.length === 1 && changed[0] === target, detail: changed.length ? `rendered again: ${changed.join(', ')}` : 'nothing was rendered again' })
      checks.push({ what: 'With no AI', ok: spent < 0.005, detail: spent < 0.005 ? undefined : `$${spent.toFixed(3)} spent` })
    }
    return checks
  }

  /** A public page recorded as a scene of a video from an idea. */
  private async website(): Promise<RehearsalCheck[]> {
    const [title, idea] = IDEAS[0]
    // a website is the person's choice for a scene, not one of the kinds the writer may pick from
    const brief = { title, source: 'idea', idea, lengthSec: 20, aspect: '16:9', visualKinds: ['motion'], music: 'off' }
    let at = ''
    const v = await this.ideaVideo(`${this.day} ${title} (a website)`, brief, (scenes) => {
      const i = scenes.length > 1 ? 1 : 0
      if (scenes[i]) {
        at = scenes[i].id
        scenes[i] = { ...scenes[i], visual: { kind: 'website', url: REHEARSAL_WEBSITE, confirmed: true } }
      }
      return scenes
    })
    this.made.projects.website = v.id
    this.made.names.website = 'The video with a website'
    const w = v.after.find((x) => x.id === at)?.visual as Extract<SceneVisual, { kind: 'website' }> | undefined
    const checks: RehearsalCheck[] = [{ what: 'The page was recorded as a scroll', ok: w?.kind === 'website' && !!w.assetId, detail: w?.assetId ? `“${w.title ?? ''}”` : (v.notes.join('; ') || 'no scene was given the page').slice(0, 300) }]
    if (w?.assetId) {
      const a = await this.asset(w.assetId)
      checks.push({ what: 'The recording plays', ok: (a.duration ?? 0) > 1, detail: `${(a.duration ?? 0).toFixed(1)} s, ${a.width}×${a.height}` })
    }
    return checks
  }

  /** A rule saved and followed by the writer; a correction made in two scenes offered as a rule. */
  private async rules(): Promise<RehearsalCheck[]> {
    const base = `/api/workspaces/${REHEARSAL_SPACE}/rules`
    // a clean slate: earlier nights' corrections would already have been offered (and a dismissed one never is again)
    await ctx().db.delete(spaceCorrections).where(eq(spaceCorrections.workspaceId, REHEARSAL_SPACE))
    await ctx().db.delete(spaceRules).where(eq(spaceRules.workspaceId, REHEARSAL_SPACE))
    const checks: RehearsalCheck[] = []
    const { rule } = await this.call.json<{ rule: { id: string } }>('POST', base, { text: 'Write every number as digits (3, not three).', where: 'writing', from: { source: 'settings' } })
    try {
      const made = await this.call.json<ProjectDocResponse>('POST', '/api/projects', { workspaceId: REHEARSAL_SPACE, name: `${this.day} The Moon in numbers`, kind: 'producer', width: 1920, height: 1080 })
      const brief = { title: 'The Moon in numbers', source: 'idea', idea: 'The Moon goes round the Earth in about four weeks. We see eight phases in that time, and its light takes just over one second to reach us.', lengthSec: 20, aspect: '16:9', visualKinds: ['motion'], music: 'off' }
      const s = await this.job<{ script: { scenes: ScriptScene[] }; rules?: number }>(() => this.call.json('POST', '/api/ai/produce/script', { projectId: made.project.id, assetIds: [], brief }), 'ai.produce.script')
      const spelled = spelledNumbers(s.script.scenes.map((x) => `${x.headline} ${x.narration}`).join(' '))
      checks.push({ what: 'The writer was given the space’s rule', ok: (s.rules ?? 0) >= 1, detail: `followed ${s.rules ?? 0}` })
      checks.push({ what: 'The rule was followed: numbers written as digits', ok: !spelled.length, detail: spelled.length ? `spelt out: ${[...new Set(spelled)].join(', ')}` : `${s.script.scenes.length} scenes checked` })
    } finally {
      await this.call.req('DELETE', `${base}/${rule.id}`)
    }
    const correct = (scene: string) =>
      this.call.json<{ kept: number; suggestion?: RuleSuggestion }>('POST', `${base}/corrections`, { kind: 'note', text: 'Keep the narration short.', where: 'writing', occasion: `rehearsal-${this.day}|${scene}`, from: { source: 'rewrite', projectName: 'Nightly rehearsal' } })
    const once = await correct('s1')
    const twice = await correct('s2')
    checks.push({ what: 'A correction made once isn’t offered as a rule', ok: !once.suggestion })
    checks.push({ what: 'Made again in another scene, it is offered as a rule', ok: !!twice.suggestion, detail: twice.suggestion ? `“${twice.suggestion.text}”` : undefined })
    if (twice.suggestion) {
      const saved = await this.call.json<{ rule: { id: string; text: string } }>('POST', base, { text: twice.suggestion.text, where: twice.suggestion.where, from: { source: 'suggestion' }, corrections: twice.suggestion.ids })
      checks.push({ what: 'The suggestion saves as a rule', ok: !!saved.rule?.id })
      if (saved.rule?.id) await this.call.req('DELETE', `${base}/${saved.rule.id}`)
    }
    return checks
  }

  /** The AI's look at a short export's frames: it ran, and cost about its price. */
  private async look(): Promise<RehearsalCheck[]> {
    const key = this.made.exports.captions ? 'captions' : Object.keys(this.made.exports)[0]
    const ex = this.made.exports[key]
    const before = await spentThisMonth()
    const r = await this.job<LookResult>(() => this.call.json('POST', `/api/exports/${ex.exportId}/look`, {}), 'export.look')
    const usd = (await spentThisMonth()) - before
    const checks: RehearsalCheck[] = [{ what: `The AI looked at the frames of ${(this.made.names[key] ?? key).replace(/^The /, 'the ')}`, ok: r.frames > 0, detail: `${r.frames} frames on ${r.sheets} ${r.sheets === 1 ? 'sheet' : 'sheets'}; ${r.findings.length} ${r.findings.length === 1 ? 'finding' : 'findings'}` }]
    if (r.model?.startsWith('claude')) {
      const price = lookPrice('anthropic', r.model, ex.duration)
      checks.push({ what: 'It cost about its price', ok: usd <= Math.max(0.01, price * 1.5), detail: `$${usd.toFixed(3)} (priced at $${price.toFixed(3)})` })
    }
    return checks
  }

  /** Six frames of each export, a row each, as one picture in the space: for the Operator page. */
  private async sheet(): Promise<RehearsalCheck[]> {
    const dir = tmpDir('rehearsal-sheet')
    try {
      const rows: string[] = []
      const files: string[] = []
      for (const [key, ex] of Object.entries(this.made.exports).slice(0, 10)) {
        const assetId = /\/api\/media\/([^/]+)\//.exec(ex.url)?.[1]
        if (!assetId) continue
        const row = await loadAsset(assetId)
        const file = path.join(dir, `${files.length}.${ex.format ?? 'mp4'}`)
        await ctx().storage.download(row.sourceKey, file)
        const out = path.join(dir, `row${files.length}.jpg`)
        // seven frames a video asked for, the first six tiled: fps rounding never leaves the row short
        const vf = `fps=${(7 / Math.max(1, ex.duration)).toFixed(4)},scale=320:180:force_original_aspect_ratio=decrease,pad=320:180:(ow-iw)/2:(oh-ih)/2:color=0x202020,tile=6x1`
        await runOk(ctx().config.ffmpegPath, ['-v', 'error', '-i', file, '-vf', vf, '-frames:v', '1', '-y', out], {}, 'ffmpeg')
        files.push(out)
        rows.push(this.made.names[key] ?? key)
        this.ctl.stopped()
      }
      if (!files.length) return [{ what: 'A sheet of frames was made', ok: false, detail: 'no export’s file was found' }]
      const sheet = path.join(dir, 'sheet.jpg')
      if (files.length === 1) await fsp.copyFile(files[0], sheet)
      else await runOk(ctx().config.ffmpegPath, ['-v', 'error', ...files.flatMap((f) => ['-i', f]), '-filter_complex', `vstack=inputs=${files.length}`, '-q:v', '3', '-y', sheet], {}, 'ffmpeg')
      const asset = await this.uploadFile(new Uint8Array(await fsp.readFile(sheet)), `${this.day} Sheet of frames.jpg`, 'image/jpeg')
      if (!asset.src) return [{ what: 'A sheet of frames was made', ok: false, detail: 'its picture wasn’t kept' }]
      this.sheetOut = { assetId: asset.id, url: asset.src, rows }
      return [{ what: 'A sheet of frames was made', ok: true, detail: `${rows.length} ${rows.length === 1 ? 'video' : 'videos'}, six frames each` }]
    } finally {
      await fsp.rm(dir, { recursive: true, force: true }).catch(() => undefined)
    }
  }

  /** A file uploaded as a browser uploads it, and waited for until it is ready. */
  private async uploadFile(bytes: Uint8Array, filename: string, mime: string): Promise<Asset> {
    const ticket = await this.call.json<UploadTicket>('POST', '/api/uploads', { workspaceId: REHEARSAL_SPACE, filename, mime, size: bytes.byteLength })
    const put = ticket.url.startsWith('/') ? await this.call.req('PUT', ticket.url, bytes, ticket.headers) : await fetch(ticket.url, { method: 'PUT', headers: ticket.headers, body: bytes as unknown as BodyInit })
    if (!put.ok) throw new Error(`the upload of ${filename} was refused (${put.status})`)
    await this.call.json('POST', `/api/assets/${ticket.assetId}/complete`, {})
    const t0 = Date.now()
    for (;;) {
      await sleep(2000)
      const a = await this.call.json<{ asset: Asset; status: string; error?: string }>('GET', `/api/assets/${ticket.assetId}`)
      if (a.status === 'ready') return a.asset
      if (a.status === 'error') throw new Error(`${filename}: ${a.error ?? 'it couldn’t be processed'}`)
      if (Date.now() - t0 > 5 * 60_000) throw new Error(`${filename} was still processing after 5 minutes`)
      this.ctl.stopped()
    }
  }
}

export { RouteError }

/** How long a GIF plays: it has no container length, so its frames at their rate. */
async function gifSeconds(file: string): Promise<number> {
  const r = await runOk(ctx().config.ffprobePath, ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames,avg_frame_rate', '-of', 'json', file], {}, 'ffprobe')
  const st = (JSON.parse(r.stdout) as { streams?: Array<{ nb_read_frames?: string; avg_frame_rate?: string }> }).streams?.[0]
  const [num, den] = (st?.avg_frame_rate ?? '0/1').split('/').map(Number)
  return num && den ? Number(st?.nb_read_frames ?? 0) / (num / den) : 0
}
