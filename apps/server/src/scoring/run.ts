// One recording scored (roadmap step 44): Producer's AI jobs done on it through the website's own routes, as a person
// starts them, and what came back turned into things to score (core aiScore.ts). A part that fails is said and the
// rest goes on. Every price Producer gives is kept beside what the work really cost.
import fsp from 'node:fs/promises'
import path from 'node:path'
import {
  addAsset,
  addItem,
  applyCutPlan,
  createProject,
  createVideoItem,
  drawnTokens,
  estimateCost,
  graphicIsUsable,
  graphicScoreItems,
  pictureSize,
  placeBeats,
  plantTakes,
  postItems,
  postProblems,
  priceItem,
  projectDuration,
  recipePrice,
  recordingWords,
  shortItems,
  takeItems,
  wordLines,
  type AiFeature,
  type Asset,
  type BeatPlan,
  type CutPlan,
  type ExportResult,
  type FinishCheckResult,
  type Job,
  type PlantedTake,
  type PostWords,
  type Project,
  type ProjectDocResponse,
  type RecipeSteps,
  type ScoreItem,
  type ScoreOnly,
  type ScorePart,
  type ScoreRun,
  type ScoredGraphic,
  type ScriptScene,
  type ShortsPlan,
  type Transcript,
  type TranscriptWord,
  type UploadTicket,
} from '@producer/core'
import { getProvider } from '../ai/provider'
import { ctx } from '../context'
import { log } from '../log'
import { runOk } from '../media/proc'
import { RECORDINGS_DIR, drawOnly, readRecordings, spentThisMonth } from '../rehearsal/night'
import { Caller } from '../rehearsal/space'
import { loadAsset, tmpDir } from '../services/assets'
import { SCORE_SPACE, SCORE_USER } from './ids'

const JOB_LIMIT_MS = 45 * 60_000
const nap = (ms: number) => new Promise((r) => setTimeout(r, ms))
const NO_STEPS: RecipeSteps = { cuts: [], zooms: 'none', voice: false, look: null, captions: null, graphics: false, cutaways: false, shorts: 0, posts: false }

/** Stopped by an operator, a release or the limit: the run ends and keeps what it has. */
export class ScoreStop extends Error {}

export interface ScoreControl {
  /** Throws ScoreStop when it was stopped, or what is left of the money doesn't cover the next part (`about`, dollars). */
  go(about?: number): Promise<void>
  /** Throws ScoreStop when it was stopped (asked often, so it looks at nothing else). */
  stopped(): void
  doing(what: string): void
}

/** A drawn scene for each of Producer's own recordings: another style each time, about something anyone can check. */
const DRAWN: Record<string, { style: string; title: string; idea: string }> = {
  c: { style: 'clean', title: 'Why the Moon has phases', idea: 'The Moon makes no light of its own. As it goes round the Earth each month we see more or less of its sunlit half, from new moon to full moon and back.' },
  a: { style: 'papercut', title: 'How a seed becomes a tree', idea: 'A seed holds a tiny plant and its food. With water and warmth it splits, sends a root down and a shoot up, and year by year the shoot grows into a trunk.' },
  b: { style: 'chart3d', title: 'How far the planets are', idea: 'Mercury is about 58 million kilometres from the Sun, the Earth 150 million, Mars 228 million and Jupiter 778 million: each a big step further out.' },
}

/** Where an item's picture is kept. */
export const scorePicture = (run: string, item: string) => `scoring/${run}/${item}`

const spokenWords = (a: Asset): TranscriptWord[] => (a.transcript?.segments ?? []).flatMap((s) => s.words)

export class Scoring {
  private readonly items: ScoreItem[] = []
  private readonly failed: ScoreRun['failed'] = []
  private readonly models = new Set<string>()
  private agree: number | null | undefined
  private call!: Caller

  constructor(
    private readonly run: { id: string; material: string; own?: { asset: Asset }; only?: ScoreOnly },
    private readonly ctl: ScoreControl,
  ) {}

  /** What there is so far (also when it was stopped halfway). */
  result(): Pick<ScoreRun, 'items' | 'failed' | 'models' | 'shortsAgree'> {
    return { items: this.items, failed: this.failed, models: [...this.models], ...(this.agree !== undefined ? { shortsAgree: this.agree } : {}) }
  }

  async score(): Promise<void> {
    this.call = await Caller.open(SCORE_USER, 6)
    try {
      if (this.run.only === 'drawn') return await this.part('drawn', () => this.drawn())
      this.ctl.doing('Getting the recording ready')
      const { asset, planted } = await this.recording()
      const words = spokenWords(asset)
      if (!words.length) throw new Error('No speech was heard in it, so there is nothing to score.')
      let cleaned: string | undefined
      await this.part('takes', async () => void (cleaned = await this.takes(asset, words, planted)))
      await this.part('shorts', () => this.shorts(asset, words))
      await this.part('graphics', () => this.graphics(asset))
      await this.part('post', () => this.post(cleaned))
      if (DRAWN[this.run.material] && !this.run.only) await this.part('drawn', () => this.drawn())
    } finally {
      await this.call.close().catch(() => undefined)
    }
  }

  /** One part: its failure is kept in words and the next goes on; being stopped ends the run. */
  private async part(id: ScorePart, f: () => Promise<void>) {
    await this.ctl.go()
    try {
      await f()
    } catch (e) {
      if (e instanceof ScoreStop) throw e
      const error = (e instanceof Error ? e.message : String(e)).slice(0, 400)
      this.failed.push({ part: id, error })
      log.warn('scoring: a part failed', { run: this.run.id, part: id, err: e })
    }
  }

  // ---- the recording ----

  private async recording(): Promise<{ asset: Asset; planted: PlantedTake[] }> {
    if (this.run.own) return { asset: await this.heard(this.run.own.asset), planted: [] }
    const rec = readRecordings()
    const key = this.run.material as 'a' | 'b' | 'c'
    const file = path.join(RECORDINGS_DIR, rec[key].file)
    const first = await this.heard(await this.upload(file, rec[key].title))
    if (key === 'c') return { asset: first, planted: rec.c.planted }
    // the other two have no retakes: some are put in, at breaths the speech model heard, and it is heard again
    const plan = plantTakes(spokenWords(first), first.duration ?? rec[key].duration, 4)
    if (!plan.planted.length) return { asset: first, planted: [] }
    this.ctl.doing('Putting in lines said twice')
    const dir = tmpDir('scoring')
    try {
      const out = path.join(dir, 'planted.mp4')
      const n = plan.pieces.length
      const graph = [
        ...plan.pieces.flatMap((p, i) => [`[0:v]trim=start=${p.start}:end=${p.end},setpts=PTS-STARTPTS[v${i}]`, `[0:a]atrim=start=${p.start}:end=${p.end},asetpts=PTS-STARTPTS[a${i}]`]),
        `${plan.pieces.map((_, i) => `[v${i}][a${i}]`).join('')}concat=n=${n}:v=1:a=1[v][a]`,
      ].join(';')
      await runOk(ctx().config.ffmpegPath, ['-v', 'error', '-i', file, '-filter_complex', graph, '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', '-y', out], {}, 'ffmpeg')
      return { asset: await this.heard(await this.upload(out, `${rec[key].title}, with retakes`)), planted: plan.planted }
    } finally {
      await fsp.rm(dir, { recursive: true, force: true }).catch(() => undefined)
    }
  }

  private async upload(file: string, name: string): Promise<Asset> {
    const bytes = new Uint8Array(await fsp.readFile(file))
    const t = await this.call.json<UploadTicket>('POST', '/api/uploads', { workspaceId: SCORE_SPACE, filename: `${name}.mp4`, mime: 'video/mp4', size: bytes.byteLength })
    const put = t.url.startsWith('/') ? await this.call.req('PUT', t.url, bytes, t.headers) : await fetch(t.url, { method: 'PUT', headers: t.headers, body: bytes as unknown as BodyInit })
    if (!put.ok) throw new Error(`The upload of ${name} was refused (${put.status}).`)
    await this.call.json('POST', `/api/assets/${t.assetId}/complete`, {})
    const t0 = Date.now()
    for (;;) {
      await nap(1500)
      this.ctl.stopped()
      const a = await this.call.json<{ asset: Asset; status: string; error?: string }>('GET', `/api/assets/${t.assetId}`)
      if (a.status === 'ready') return a.asset
      if (a.status === 'error') throw new Error(`${name}: ${a.error ?? 'it couldn’t be processed'}`)
      if (Date.now() - t0 > 20 * 60_000) throw new Error(`${name} was still processing after 20 minutes.`)
    }
  }

  private async heard(asset: Asset): Promise<Asset> {
    if (asset.transcript?.segments?.length) return asset
    this.ctl.doing('Hearing what is said')
    await this.job<{ transcript: Transcript }>(() => this.call.json('POST', '/api/ai/transcribe', { assetId: asset.id }), 'ai.transcribe')
    return (await this.call.json<{ asset: Asset }>('GET', `/api/assets/${asset.id}`)).asset
  }

  // ---- the parts ----

  private async takes(asset: Asset, words: TranscriptWord[], planted: PlantedTake[]): Promise<string> {
    this.ctl.doing('Choosing which takes to keep')
    const made = await this.projectWith(asset, 'Cleaned up')
    const end = asset.duration ?? words[words.length - 1]!.end
    const [r, usd] = await this.costing(() => this.job<{ plan: CutPlan }>(() => this.call.json('POST', '/api/ai/recording/cut-plan', { projectId: made.id, itemId: made.itemId, assetId: asset.id, start: 0, end }), 'ai.recording.cut'))
    // read again: an older recording's words may just have been timed anew for the cut
    const now = spokenWords((await this.call.json<{ asset: Asset }>('GET', `/api/assets/${asset.id}`)).asset)
    const items = takeItems(r.plan, now.length ? now : words, planted)
    this.items.push(...items)
    const lost = planted.length - items.filter((i) => i.id !== 'takes-ai').length
    if (lost > 0) this.failed.push({ part: 'takes', error: `${lost} of the ${planted.length} lines said twice weren’t heard, so they aren’t counted.` })
    // with no repeated line found the AI wasn't asked, and nothing was spent
    if (r.plan.decidedBy === 'ai') await this.price('takes', 'choosing the takes', 'script', usd, (ai) => recipePrice({ ...NO_STEPS, cuts: ['retake', 'restart'] }, [end], ai.provider, ai.model))
    const cleaned = applyCutPlan(made.project, r.plan, new Set(r.plan.cuts.filter((c) => c.on).map((c) => c.id)))
    await this.save(made.id, cleaned, made.version)
    return made.id
  }

  private async shorts(asset: Asset, words: TranscriptWord[]) {
    this.ctl.doing('Picking shorts, twice')
    const plans: ShortsPlan[] = []
    const [, usd] = await this.costing(async () => {
      for (let k = 0; k < 2; k++) plans.push((await this.job<{ plan: ShortsPlan }>(() => this.call.json('POST', '/api/ai/recording/shorts', { assetId: asset.id }), 'ai.recording.shorts')).plan)
    })
    const s = shortItems(plans, words)
    this.items.push(...s.items)
    this.agree = s.agree
    await this.price('shorts', 'picking shorts once', 'script', usd / 2, (ai) => recipePrice({ ...NO_STEPS, shorts: 3 }, [asset.duration ?? 0], ai.provider, ai.model))
  }

  private async graphics(asset: Asset) {
    this.ctl.doing('Finding moments for graphics')
    const made = await this.projectWith(asset, 'Graphics')
    const words = recordingWords(made.project, [asset.id])
    const [r, usd] = await this.costing(() => this.job<{ plan: BeatPlan }>(() => this.call.json('POST', '/api/ai/recording/graphics-plan', { projectId: made.id, from: 0, lines: wordLines(words), look: { assetId: asset.id } }), 'ai.recording.graphics'))
    const beats = r.plan.beats.filter((b) => b.from !== 'person' && b.graphic.kind !== 'website' && graphicIsUsable(b.graphic))
    const rows: ScoredGraphic[] = beats.map((b) => ({ start: b.start, end: b.end, graphic: b.graphic, why: b.why }))
    await this.price('graphics', 'finding the graphics', 'script', usd, (ai) => recipePrice({ ...NO_STEPS, graphics: true }, [asset.duration ?? 0], ai.provider, ai.model))
    // one picture drawn as its still: the part that costs, and what a person says yes to before it is animated
    const i = this.run.only ? -1 : beats.findIndex((b) => b.graphic.kind === 'picture')
    const pb = i < 0 ? undefined : placeBeats([{ ...beats[i]!, on: true }], words, projectDuration(made.project))[0]
    if (pb && pb.beat.graphic.kind === 'picture') {
      await this.ctl.go(1)
      this.ctl.doing('Drawing a picture over the footage')
      const description = pb.beat.graphic.description.slice(0, 300)
      const at = (t: number) => Math.max(0, Math.round((t - pb.start) * 1000) / 1000)
      try {
        const [still, cost] = await this.costing(() =>
          this.job<{ still: string }>(
            () => this.call.json('POST', '/api/ai/recording/graphics-picture', { projectId: made.id, description, words: pb.words.map((w) => ({ w: w.w, start: at(w.start), end: at(w.end) })).slice(0, 400), duration: Math.min(60, Math.max(1, pb.duration)), size: pictureSize(made.project, pb.layout) }),
            'ai.recording.picture',
          ),
        )
        const m = /^data:([\w/+.-]+);base64,(.+)$/s.exec(still.still)
        if (m) {
          await ctx().storage.put(scorePicture(this.run.id, `graphics-fit-${i}`), Buffer.from(m[2]!, 'base64'), { contentType: m[1]! })
          rows[i]!.picture = true
        }
        const t = drawnTokens('clean')
        await this.price('picture', 'drawing a picture over the footage', 'animation', cost, (ai) => estimateCost(ai.provider, ai.model, t.input, t.output))
      } catch (e) {
        if (e instanceof ScoreStop) throw e
        this.failed.push({ part: 'graphics', error: `The picture over the footage: ${e instanceof Error ? e.message : String(e)}`.slice(0, 400) })
      }
    }
    this.items.push(...graphicScoreItems(rows, words, r.plan.note))
  }

  private async post(cleaned: string | undefined) {
    if (!cleaned) throw new Error('The cleaned recording wasn’t made, so there was nothing to write about.')
    this.ctl.doing('Exporting the cleaned recording')
    const ex = await this.export(cleaned)
    this.ctl.doing('Writing the words to post')
    const r = await this.job<{ post: PostWords }>(() => this.call.json('POST', `/api/exports/${ex.exportId}/post`, {}), 'ai.export.post')
    this.items.push(...postItems(r.post, postProblems(r.post)))
  }

  private async drawn() {
    const o = DRAWN[this.run.material]!
    this.ctl.doing('Writing a video from an idea')
    const brief = { title: o.title, source: 'idea', idea: o.idea, lengthSec: 20, aspect: '16:9', visualKinds: ['drawn', 'motion'], drawingStyle: o.style, music: 'off' }
    const made = await this.call.json<ProjectDocResponse>('POST', '/api/projects', { workspaceId: SCORE_SPACE, name: o.title, kind: 'producer', width: 1920, height: 1080 })
    const id = made.project.id
    const s = await this.job<{ script: { scenes: ScriptScene[] } }>(() => this.call.json('POST', '/api/ai/produce/script', { projectId: id, assetIds: [], brief }), 'ai.produce.script')
    await this.ctl.go(2)
    this.ctl.doing('Drawing a scene')
    const [a, usd] = await this.costing(() => this.job<{ notes?: string[] }>(() => this.call.json('POST', '/api/ai/produce/assemble', { projectId: id, scenes: drawOnly(s.script.scenes, 1, o.style), brief }), 'ai.produce.assemble'))
    const got = await this.call.json<ProjectDocResponse>('GET', `/api/projects/${id}`)
    const scene = ((got.project.ai?.script?.scenes ?? []) as ScriptScene[]).find((x) => x.visual?.kind === 'drawn')
    const v = scene?.visual?.kind === 'drawn' ? scene.visual : undefined
    this.items.push({ id: 'drawn-finished', part: 'drawn', thing: 'scene', what: 'The scene was drawn, not stood in for', ok: !!v?.assetId, by: 'code', ...(a.notes?.length ? { detail: a.notes.join(' ').slice(0, 400) } : {}) })
    const t = drawnTokens(o.style)
    await this.price('drawn', `drawing a scene (${o.style})`, 'animation', usd, (ai) => estimateCost(ai.provider, ai.model, t.input, t.output))
    if (!v?.assetId || !scene) return
    this.ctl.doing('Looking at the drawn scene')
    const item = 'drawn-reads'
    await this.frames(v.assetId, scorePicture(this.run.id, item))
    this.items.push({ id: item, part: 'drawn', thing: 'scene', what: 'The scene can be read, and none of it runs off the picture', ok: null, by: 'person', picture: true, made: v.prompt.slice(0, 1200), said: scene.narration })
    const ex = await this.export(id)
    const check = await this.job<FinishCheckResult>(() => this.call.json('POST', `/api/exports/${ex.exportId}/check`, {}), 'export.check')
    const bad = check.findings.filter((f) => ['stand-in', 'black', 'freeze', 'missing-glyph', 'text-outside'].includes(f.kind))
    this.items.push({ id: 'drawn-check', part: 'drawn', thing: 'scene', what: 'The finish check found nothing broken in its video', ok: !bad.length, by: 'code', ...(bad.length ? { detail: bad.map((f) => f.what).join(' ').slice(0, 400) } : {}) })
  }

  // ---- helpers ----

  /** Six frames of a clip in one picture, two rows of three. */
  private async frames(assetId: string, key: string) {
    const row = await loadAsset(assetId)
    const dir = tmpDir('scoring-frames')
    try {
      const file = path.join(dir, 'clip')
      const out = path.join(dir, 'frames.jpg')
      await ctx().storage.download(row.sourceKey, file)
      const seconds = Math.max(1, row.meta?.duration ?? 1)
      const vf = `fps=${(7 / seconds).toFixed(4)},scale=640:360:force_original_aspect_ratio=decrease,pad=640:360:(ow-iw)/2:(oh-ih)/2:color=0x202020,tile=3x2:padding=8:color=0x808080`
      await runOk(ctx().config.ffmpegPath, ['-v', 'error', '-i', file, '-vf', vf, '-frames:v', '1', '-q:v', '3', '-y', out], {}, 'ffmpeg')
      await ctx().storage.put(key, await fsp.readFile(out), { contentType: 'image/jpeg' })
    } finally {
      await fsp.rm(dir, { recursive: true, force: true }).catch(() => undefined)
    }
  }

  private export(projectId: string): Promise<ExportResult> {
    return this.job<ExportResult>(() => this.call.json('POST', `/api/projects/${projectId}/export`, { resolution: '720p', quality: 'standard', format: 'mp4' }), 'export.render')
  }

  /** The price Producer shows for this work, against what it cost. No price is shown for the person's own plan. */
  private async price(id: string, what: string, feature: AiFeature, was: number, said: (ai: { provider: string; model: string }) => number) {
    const p = await getProvider(SCORE_SPACE, feature)
    const model = (await p.status().catch(() => null))?.model
    if (!model) return
    this.models.add(model)
    const usd = said({ provider: p.id, model })
    if (usd > 0) this.items.push(priceItem(id, what, usd, was))
  }

  private async costing<T>(f: () => Promise<T>): Promise<[T, number]> {
    const before = await spentThisMonth(SCORE_SPACE, '2026-01-01')
    const r = await f()
    return [r, Math.max(0, (await spentThisMonth(SCORE_SPACE, '2026-01-01')) - before)]
  }

  private async projectWith(asset: Asset, name: string): Promise<{ id: string; project: Project; version: number; itemId: string }> {
    const even = (n: number | undefined, d: number) => (n ? Math.round(n / 2) * 2 : d)
    let p = createProject({ name, width: even(asset.width, 1920), height: even(asset.height, 1080) })
    p = addAsset(p, asset)
    const item = createVideoItem(asset, 0)
    p = addItem(p, item)
    const r = await this.call.json<ProjectDocResponse>('POST', '/api/projects', { workspaceId: SCORE_SPACE, name: `${name}: ${asset.name}`.slice(0, 120), project: p })
    return { id: r.project.id, project: r.project, version: r.version, itemId: item.id }
  }

  private save(id: string, project: Project, baseVersion: number) {
    return this.call.json('PUT', `/api/projects/${id}`, { project, baseVersion })
  }

  /** Start a job through its route and wait for it, as the website does; stopping the run cancels it. */
  private async job<T>(start: () => Promise<unknown>, kind: string): Promise<T> {
    const first = (await start()) as Job
    const t0 = Date.now()
    for (;;) {
      await nap(Date.now() - t0 < 30_000 ? 1500 : 5000)
      const j = await this.call.json<Job>('GET', `/api/jobs/${first.id}`)
      if (j.status === 'done') return (j.result ?? {}) as T
      if (j.status === 'error' || j.status === 'cancelled') throw new Error(`${kind}: ${j.error ?? 'it was cancelled'}`)
      const cancel = () => this.call.json('POST', `/api/jobs/${first.id}/cancel`, {}).catch(() => undefined)
      try {
        this.ctl.stopped()
      } catch (e) {
        await cancel()
        throw e
      }
      if (Date.now() - t0 > JOB_LIMIT_MS) {
        await cancel()
        throw new Error(`${kind} took longer than ${JOB_LIMIT_MS / 60_000} minutes`)
      }
    }
  }
}
