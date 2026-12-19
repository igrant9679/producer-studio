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
//   check       the finish check on each export: nothing it calls a stand-in, black, frozen or silent
//   post        the words to post for the cleaned recording: written by the AI, nothing in them that wasn't said
//   picture     a quote card from it in all four sizes: passes its readability check, every word said
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import { and, eq, gte, inArray, ne, sql } from 'drizzle-orm'
import {
  REHEARSAL_STEPS,
  SHORT_SECONDS,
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
  type Transcript,
  type TranscriptWord,
  type UploadTicket,
} from '@producer/core'
import { SERVER_ROOT } from '../config'
import { ctx } from '../context'
import { jobs, usageDaily } from '../db/schema'
import { log } from '../log'
import { loadAsset, tmpDir } from '../services/assets'
import { monthStart } from '../services/metering'
import { probe } from '../media/process'
import { runOk } from '../media/proc'
import { Caller, REHEARSAL_SPACE, RouteError } from './space'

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

/** Something to stop the night for: a member's job came along (do the step again later), or it was stopped. */
export class Pause extends Error {}
export class Stop extends Error {}

export interface NightControl {
  /** Throws Stop when the night was stopped. */
  stopped(): void
  /** Wait until no member's job is running or waiting (throws Stop if that takes past the night's end). */
  quiet(): Promise<void>
  /** Is a member's job running or waiting right now? */
  busy(): Promise<boolean>
  /** A step finished: written to the night's row as it goes. */
  saveStep(step: RehearsalStep): Promise<void>
}

interface Made {
  assets: Partial<Record<'a' | 'b' | 'c', Asset>>
  projects: Partial<Record<'cleanup' | 'graphics' | 'idea', string>>
  exports: Partial<Record<'cleanup' | 'graphics' | 'idea', ExportResult>>
}

const JOB_LIMIT_MS = 45 * 60_000
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** What the space's AI has cost this month (usage rows priced), to take a step's cost as the difference. */
async function spentThisMonth(): Promise<number> {
  const rows = await ctx()
    .db.select({ metric: usageDaily.metric, subject: usageDaily.subject, amount: sql<number>`sum(${usageDaily.amount})` })
    .from(usageDaily)
    .where(and(eq(usageDaily.workspaceId, REHEARSAL_SPACE), gte(usageDaily.day, monthStart()), inArray(usageDaily.metric, ['ai.input_tokens', 'ai.output_tokens', 'ai.cost_microusd'])))
    .groupBy(usageDaily.metric, usageDaily.subject)
  return usageCost(rows.map((r) => ({ ...r, amount: Number(r.amount) })))
}
export { spentThisMonth as rehearsalSpentThisMonth }

/** Is a member's job running, or waiting for a slot? (A voice for a desktop waits for that desktop: not counted.) */
export async function membersBusy(): Promise<boolean> {
  const [row] = await ctx()
    .db.select({ n: sql<number>`count(*)::int` })
    .from(jobs)
    .where(and(ne(jobs.workspaceId, REHEARSAL_SPACE), inArray(jobs.status, ['queued', 'running']), ne(jobs.kind, 'voice.relay')))
  return Number(row?.n ?? 0) > 0
}

/** Runs the night's steps in order. */
export class Night {
  readonly steps: RehearsalStep[] = []
  readonly score: RehearsalScore = {}
  private made: Made = { assets: {}, projects: {}, exports: {} }
  private runs: RehearsalJobRun[] = []

  constructor(
    private readonly call: Caller,
    private readonly ctl: NightControl,
    private readonly rec: Recordings,
    private readonly day: string,
  ) {}

  async run(): Promise<void> {
    const needs: Partial<Record<RehearsalStepId, () => string | null>> = {
      transcribe: () => (Object.keys(this.made.assets).length ? null : 'no recording was uploaded'),
      cleanup: () => (this.made.assets.c?.transcript ? null : 'the recording with retakes wasn’t heard'),
      shorts: () => (this.made.assets.a?.transcript ? null : 'the recording for shorts wasn’t heard'),
      graphics: () => (this.made.assets.b?.transcript ? null : 'the recording for graphics wasn’t heard'),
      export: () => (Object.keys(this.made.projects).length ? null : 'no project was made'),
      check: () => (Object.keys(this.made.exports).length ? null : 'nothing was exported'),
      post: () => (this.made.exports.cleanup ? null : 'the cleaned recording wasn’t exported'),
      picture: () => (this.made.exports.cleanup ? null : 'the cleaned recording wasn’t exported'),
      trial: () => (ctx().config.provisionSecret ? null : 'the website’s sign-up isn’t set up on this server (PROVISION_SECRET)'),
    }
    for (const id of REHEARSAL_STEPS) {
      this.ctl.stopped()
      const missing = needs[id]?.()
      if (missing) {
        await this.record({ id, status: 'skipped', startedAt: Date.now(), ms: 0, usd: 0, checks: [], jobs: [], error: `Not run: ${missing}` })
        continue
      }
      let tries = 0
      for (;;) {
        tries++
        await this.ctl.quiet()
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
        await this.record({ id, status: failed ? 'failed' : 'passed', startedAt, ms: Date.now() - startedAt, usd, checks, jobs: this.runs, ...(error ? { error } : {}), ...(tries > 1 ? { tries } : {}) })
        break
      }
    }
  }

  private async record(s: RehearsalStep) {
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
    }
  }

  // ---- jobs, as the website waits for them ----

  /** Start a job through its route, then wait for it as the website does; a member's job coming along stops it. */
  private async job<T>(start: () => Promise<{ id: string; kind?: string } | Job>, kind: string): Promise<T> {
    const first = (await start()) as Job
    const t0 = Date.now()
    const run: RehearsalJobRun = { kind, jobId: first.id, status: 'queued', ms: 0 }
    this.runs.push(run)
    for (;;) {
      // every 2 s at first, then every 5 s: a long export isn't asked about a thousand times
      await sleep(Date.now() - t0 < 30_000 ? 2000 : 5000)
      const j = await this.call.json<Job>('GET', `/api/jobs/${first.id}`)
      run.status = j.status
      run.ms = j.status === 'done' || j.status === 'error' ? Math.max(0, j.updatedAt - j.createdAt) : Date.now() - t0
      if (j.status === 'done') return (j.result ?? {}) as T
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
    const words: TranscriptWord[] = (asset.transcript?.segments ?? []).flatMap((s) => s.words)
    const plans: ShortsPlan[] = []
    for (let k = 0; k < 2; k++) plans.push((await this.job<{ plan: ShortsPlan }>(() => this.call.json('POST', '/api/ai/recording/shorts', { assetId: asset.id }), 'ai.recording.shorts')).plan)
    this.score.shortsAgree = shortsAgreement(plans[0].moments, plans[1].moments)
    const checks: RehearsalCheck[] = [{ what: 'The space’s AI picked moments', ok: plans.every((p) => p.decidedBy === 'ai' && p.moments.length > 0), detail: [...new Set(plans.map((p) => (p.decidedBy === 'ai' ? `${p.moments.length} moments` : (p.note ?? 'none'))))].join(' and ') }]
    const all = plans.flatMap((p) => p.moments)
    const long = all.filter((m) => m.end - m.start < SHORT_SECONDS.min - 0.5 || m.end - m.start > SHORT_SECONDS.max + 0.5)
    checks.push({ what: `Each short is ${SHORT_SECONDS.min} to ${SHORT_SECONDS.max} seconds`, ok: !long.length, detail: long.length ? long.map((m) => `“${m.title}” ${(m.end - m.start).toFixed(0)} s`).join('; ') : `${all.length} checked` })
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
    return [
      { what: 'The space’s AI found moments for graphics', ok: r.plan.beats.length > 0, detail: `${r.plan.beats.length} found${r.plan.note ? `; ${r.plan.note}` : ''}` },
      { what: 'A picture was drawn and rendered', ok: drawn, detail: pictures.length ? 'one the AI suggested' : 'one asked for over a line' },
      { what: 'The graphics are on the timeline', ok: put.count > 0, detail: `${put.count}` },
    ]
  }

  private async idea(): Promise<RehearsalCheck[]> {
    const [title, idea] = IDEAS[new Date(`${this.day}T00:00:00Z`).getUTCDay() % IDEAS.length]
    const made = await this.call.json<ProjectDocResponse>('POST', '/api/projects', { workspaceId: REHEARSAL_SPACE, name: `${this.day} ${title}`, kind: 'producer', width: 1920, height: 1080 })
    const brief = { title, source: 'idea', idea, lengthSec: 20, aspect: '16:9', visualKinds: ['drawn', 'motion'], drawingStyle: 'clean', music: 'off' }
    const s = await this.job<{ script: { scenes: Array<Record<string, unknown> & { visual?: { kind: string }; headline?: string; narration?: string }> } }>(
      () => this.call.json('POST', '/api/ai/produce/script', { projectId: made.project.id, assetIds: [], brief }),
      'ai.produce.script',
    )
    const scenes = s.script.scenes
    // a drawn scene is what is rehearsed: when the writer chose none, the first scene is drawn
    if (scenes.length && !scenes.some((x) => x.visual?.kind === 'drawn'))
      scenes[0] = { ...scenes[0], visual: { kind: 'drawn', prompt: `${scenes[0].headline ?? ''}. ${scenes[0].narration ?? ''}`.slice(0, 1500), style: 'clean' } as { kind: string } }
    await this.job(() => this.call.json('POST', '/api/ai/produce/assemble', { projectId: made.project.id, scenes, brief }), 'ai.produce.assemble')
    const got = await this.call.json<ProjectDocResponse>('GET', `/api/projects/${made.project.id}`)
    const d = projectDuration(got.project)
    this.made.projects.idea = made.project.id
    return [
      { what: 'The script was written', ok: scenes.length > 0, detail: `${scenes.length} ${scenes.length === 1 ? 'scene' : 'scenes'}` },
      { what: 'It has a drawn scene', ok: scenes.some((x) => x.visual?.kind === 'drawn') },
      { what: 'The video is about the length asked for', ok: d >= 10 && d <= 60, detail: `${d.toFixed(1)} s (asked for 20 s)` },
    ]
  }

  private async exportAll(): Promise<RehearsalCheck[]> {
    const checks: RehearsalCheck[] = []
    const names = { cleanup: 'The cleaned recording', graphics: 'The recording with graphics', idea: 'The video from an idea' } as const
    for (const key of ['cleanup', 'graphics', 'idea'] as const) {
      const id = this.made.projects[key]
      if (!id) continue
      const got = await this.call.json<ProjectDocResponse>('GET', `/api/projects/${id}`)
      const want = projectDuration(got.project)
      let ex: ExportResult
      try {
        ex = await this.job<ExportResult>(() => this.call.json('POST', `/api/projects/${id}/export`, { resolution: '720p', quality: 'standard', format: 'mp4' }), 'export.render')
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
    const other = this.made.projects.idea ?? this.made.projects.cleanup
    if (other) {
      for (const f of [
        { format: 'webm', what: 'A WebM of the first 20 seconds', body: { resolution: '720p', quality: 'standard', format: 'webm', range: { from: 0, to: 20 } } },
        { format: 'gif', what: 'A GIF of the first 5 seconds', body: { resolution: '720p', fps: 24, quality: 'draft', format: 'gif', range: { from: 0, to: 5 } } },
      ] as const) {
        let ex: ExportResult
        try {
          ex = await this.job<ExportResult>(() => this.call.json('POST', `/api/projects/${other}/export`, f.body), 'export.render')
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
    const BROKEN = new Set(['stand-in', 'black', 'freeze', 'silence', 'missing-glyph'])
    for (const [key, ex] of Object.entries(this.made.exports)) {
      if (!ex) continue
      const r = await this.job<FinishCheckResult>(() => this.call.json('POST', `/api/exports/${ex.exportId}/check`, {}), 'export.check')
      const bad = r.findings.filter((f) => BROKEN.has(f.kind))
      const faults = r.findings.filter((f) => f.sure === 'fault')
      checks.push({
        what: `Nothing broken in ${key === 'cleanup' ? 'the cleaned recording' : key === 'graphics' ? 'the recording with graphics' : 'the video from an idea'}`,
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
}

export { RouteError }

/** How long a GIF plays: it has no container length, so its frames at their rate. */
async function gifSeconds(file: string): Promise<number> {
  const r = await runOk(ctx().config.ffprobePath, ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames,avg_frame_rate', '-of', 'json', file], {}, 'ffprobe')
  const st = (JSON.parse(r.stdout) as { streams?: Array<{ nb_read_frames?: string; avg_frame_rate?: string }> }).streams?.[0]
  const [num, den] = (st?.avg_frame_rate ?? '0/1').split('/').map(Number)
  return num && den ? Number(st?.nb_read_frames ?? 0) / (num / den) : 0
}
