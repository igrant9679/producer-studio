// export.render: compile the project to a HyperFrames composition, lint, render, scale, store as an asset.
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { and, eq, inArray } from 'drizzle-orm'
import { EXPORT_RESOLUTIONS, STRETCH_LEAD, compileStretches, compileToHyperFrames, exportVideoTiming, isAudioFormat, loudnessLufs, projectDuration, projectForExport, languageCaptions, sidecarCaptions, stretchProject, timePieces, videoFacts, type CompileOptions, type ExportPreviewResult, type ExportMade, type ExportRequest, type ExportResult, type Project } from '@producer/core'
import { childEnv } from '../child-env'
import { REPO_ROOT, SERVER_ROOT } from '../config'
import { ctx } from '../context'
import { assets, exportsTable, jobs } from '../db/schema'
import { HttpError } from '../http'
import { newId } from '../ids'
import { scrubPaths } from '../jobs/errors'
import { emitJob } from '../jobs/queue'
import { CancelledError, type JobContext, QUICK_KINDS, workerState } from '../jobs/worker'
import { log } from '../log'
import { type ProbeResult, probe, renderMediaKey, sdrStillArgs } from '../media/process'
import { fewThreads, ffmpeg, run, type RunResult } from '../media/proc'
import { type AssetRow, assetPrefix, createAssetFromFile, localSource, updateAsset } from '../services/assets'
import { recordActivity } from '../services/activity'
import { hydrateAssets, loadProjectRow } from '../services/projects'
import { announceExport } from '../services/review'
import { blankFrames, frameSpreads, isFlat, pageStarts } from './blank'
import { brandFontFaces } from './brandFonts'
import { pointAtPrepared, type PreparedSource, prepareVideoSource, probeSource, shownMatrix, usedWindows, worthTrimming } from './sources'
import { buildFontFaces, fontsUsed } from './fonts'
import { normalizeLoudness } from './loudness'
import type { PassOptions, PassResult } from './passes'
import { makePitchShiftCopies } from './pitch'

const require = createRequire(import.meta.url)

let runtimeJs: Promise<string> | undefined

/** Bundle packages/core/src/runtime.ts to an IIFE (global ProducerRuntime) once per process. */
export function runtimeBundle(): Promise<string> {
  if (!runtimeJs) {
    runtimeJs = (async () => {
      // packaged desktop app: prebuilt bundle (no esbuild / TypeScript sources at runtime)
      if (process.env.RUNTIME_JS && fs.existsSync(process.env.RUNTIME_JS)) return fs.readFileSync(process.env.RUNTIME_JS, 'utf8')
      const esbuild = await import('esbuild')
      const entry = path.join(REPO_ROOT, 'packages', 'core', 'src', 'runtime.ts')
      const r = await esbuild.build({ entryPoints: [entry], bundle: true, format: 'iife', globalName: 'ProducerRuntime', minify: true, write: false, target: 'es2020', platform: 'browser', logLevel: 'silent' })
      return r.outputFiles[0].text
    })()
    runtimeJs.catch(() => (runtimeJs = undefined))
  }
  return runtimeJs
}

export function gsapPath(): string {
  return path.join(path.dirname(require.resolve('gsap/package.json')), 'dist', 'gsap.min.js')
}

export function hyperframesCli(): string {
  const dir = path.dirname(require.resolve('hyperframes/package.json'))
  const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) as { bin?: Record<string, string> | string }
  const bin = typeof pkg.bin === 'string' ? pkg.bin : (pkg.bin?.hyperframes ?? 'bin/hyperframes.mjs')
  return path.join(dir, bin)
}

function assetIdsUsed(project: Project): string[] {
  const p = project
  const ids = new Set<string>()
  for (const t of p.tracks)
    for (const it of t.items) {
      if (it.type === 'video' || it.type === 'image' || it.type === 'audio') ids.add(it.assetId)
      if ((it.type === 'video' || it.type === 'image') && it.background?.type === 'image') ids.add(it.background.assetId)
      // a smooth slow-motion copy the clip's picture plays from (E-17)
      if (it.type === 'video' && it.smooth?.assetId && project.assets[it.smooth.assetId]) ids.add(it.smooth.assetId)
    }
  return [...ids]
}

/**
 * Size for a reversed copy: the source scaled down until it just covers the output frame (the largest a fitted clip
 * is drawn), never up. Even dimensions; undefined when the source size isn't known (it is then kept).
 */
export function reversedSize(srcW: number | undefined, srcH: number | undefined, output: { w: number; h: number }): { w: number; h: number } | undefined {
  if (!srcW || !srcH) return undefined
  const s = Math.min(1, Math.max(output.w / srcW, output.h / srcH))
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2)
  return { w: even(srcW * s), h: even(srcH * s) }
}

/** Frames reversed at a time: ffmpeg's reverse filter keeps every decoded frame of its input in memory. */
const REVERSE_CHUNK_FRAMES = 60

/**
 * Write source `range` of `src`, played backwards, to `out`: reversed a couple of seconds at a time (last chunk
 * first) at the output size and frame rate, then joined, so memory stays at one chunk whatever the clip's length or
 * resolution. The copy is silent (reversed clips are, in the preview too).
 */
export async function reverseRange(src: string, out: string, range: { from: number; to: number }, opts: { size?: { w: number; h: number }; fps: number; toneMap?: string; signal?: AbortSignal }) {
  const parts = `${out}.parts`
  fs.mkdirSync(parts, { recursive: true })
  const fps = Math.min(120, Math.max(1, opts.fps))
  const chunk = Math.max(0.25, REVERSE_CHUNK_FRAMES / fps)
  const len = Math.max(1 / fps, range.to - range.from)
  const n = Math.max(1, Math.ceil(len / chunk - 1e-6))
  // never upscale (a draft reverses the smaller proxy)
  const vf = `${opts.size ? `scale='min(iw,${opts.size.w})':-2,` : ''}fps=${fps},${opts.toneMap ? `${opts.toneMap},` : ''}reverse`
  const list: string[] = []
  try {
    for (let i = n - 1; i >= 0; i--) {
      const start = range.from + i * chunk
      const part = path.join(parts, `${n - 1 - i}.mp4`)
      const t = Math.min(chunk, range.from + len - start)
      // a sliver under half a frame (a range a hair over whole chunks) is no frame at all; written as -t 0, ffmpeg
      // would take it as "to the end of the file" and put the rest of the recording at the copy's start
      if (round3(t) < 0.5 / fps) continue
      await ffmpeg(fewThreads(['-ss', String(round3(start)), '-t', String(round3(t)), '-i', src, '-vf', vf, '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', part], videoThreads()), { signal: opts.signal })
      list.push(`file '${part.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`)
    }
    const listFile = path.join(parts, 'list.txt')
    fs.writeFileSync(listFile, list.join('\n') + '\n')
    await ffmpeg(['-f', 'concat', '-safe', '0', '-i', listFile, '-c', 'copy', '-movflags', '+faststart', out], { signal: opts.signal })
  } finally {
    fs.rmSync(parts, { recursive: true, force: true })
  }
}

const round3 = (n: number) => Math.round(n * 1000) / 1000

/** Threads for an ffmpeg that works alone on a long piece of video: the cores this server may use, not all it can see. */
export const videoThreads = () => Math.min(8, systemCpus())

/** The picture at `at` seconds into a recording, or its last one when it ends before that. */
async function stillOf(src: string, at: number, filters: string[], out: string, signal?: AbortSignal) {
  await ffmpeg(fewThreads(['-ss', String(at), '-i', src, ...filters, '-frames:v', '1', out]), { signal })
  if (!fs.existsSync(out)) await ffmpeg(fewThreads(['-sseof', '-0.1', '-i', src, ...filters, '-frames:v', '1', out]), { signal })
}

export interface PreparedRender {
  dir: string
  index: string
  files: string[]
  project: Project
  duration: number
  /** The project as the page plays it (its clips pointed at the files prepared for it), and where those files are. */
  compiled: Project
  assetPath: (assetId: string) => string
  /** What each video file is, and the colours it was shown in. */
  read: Map<string, { info: ProbeResult; matrix: string }>
}

/** A page that isn't the whole video (render/passes.ts): what it is made of, and what it can do without. */
export interface RenderPart {
  page: (compiled: Project, opts: CompileOptions) => string
  /** The fonts to bring, when the page draws text its project doesn't hold. */
  fontsOf?: Project
  /** Only the sound and the untouched files: no stills, no reversed copies, colours left as they are. */
  soundOnly?: boolean
  /** A source's file on this machine (so the parts of one export download it once). */
  fetch?: (row: AssetRow, key: string) => Promise<string>
}

/**
 * Write everything the composition needs into `dir`: media (hardlinked/copied or downloaded), freeze-frame stills,
 * reversed clips, runtime.js, gsap.min.js, font files, and index.html.
 */
export async function prepareRenderDir(
  project: Project,
  workspaceId: string,
  dir: string,
  opts: { useProxy?: boolean; quality?: ExportRequest['quality']; signal?: AbortSignal; progress?: (f: number, m: string) => void; output?: { w: number; h: number }; fps?: number; part?: RenderPart } = {},
): Promise<PreparedRender> {
  const part = opts.part
  fs.mkdirSync(path.join(dir, 'assets'), { recursive: true })
  const files: string[] = []
  const ids = assetIdsUsed(project)
  const rows: AssetRow[] = ids.length ? await ctx().db.select().from(assets).where(and(eq(assets.workspaceId, workspaceId), inArray(assets.id, ids))) : []
  const missing = ids.filter((id) => !rows.some((r) => r.id === id))
  if (missing.length) throw new HttpError(409, 'conflict', `The project uses media that is not in this workspace: ${missing.join(', ')}`)
  const notReady = rows.filter((r) => r.status === 'uploading')
  if (notReady.length) throw new HttpError(409, 'conflict', `Some media has not finished uploading: ${notReady.map((r) => r.name).join(', ')}`)
  const rel = new Map<string, string>()
  const localFiles = new Map<string, string>()
  // the source windows the edit uses (P-18): a long S3 source used a little is read in place, never downloaded whole
  const windows = usedWindows(project)
  const storage = ctx().storage
  const inPlace = new Set<string>()
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]
    opts.progress?.(i / Math.max(1, rows.length), `Gathering media (${i + 1}/${rows.length})`)
    const key = renderMediaKey(r, opts.useProxy)
    const name = `${r.id}${path.extname(key) || '.bin'}`
    const dest = path.join(dir, 'assets', name)
    if (r.kind === 'video' && !storage.localPath && storage.presignGet && worthTrimming(windows.get(r.id) ?? [], r.meta?.duration)) {
      localFiles.set(r.id, await storage.presignGet(key, { expiresSec: 6 * 3600 }))
      inPlace.add(r.id)
      continue
    }
    const src = await (part?.fetch ? part.fetch(r, key) : localSource(r, path.join(dir, '.dl'), key))
    if (src !== dest) {
      try {
        fs.linkSync(src, dest)
      } catch {
        fs.copyFileSync(src, dest)
      }
    }
    rel.set(r.id, `assets/${name}`)
    localFiles.set(r.id, dest)
    files.push(`assets/${name}`)
  }
  fs.rmSync(path.join(dir, '.dl'), { recursive: true, force: true })
  // freeze-frame stills, reversed clips and the frames clips hold before their files start
  const freeze = new Map<string, string>()
  const reversed = new Map<string, string>()
  const holds = new Map<string, string>()
  for (let ti = 0; ti < project.tracks.length; ti++)
    for (let ii = 0; ii < project.tracks[ti].items.length; ii++) {
      const it = project.tracks[ti].items[ii]
      if (it.type !== 'video' || part?.soundOnly) continue
      const src = localFiles.get(it.assetId)
      if (!src) continue
      const timing = exportVideoTiming(project, ti, ii)
      // an HDR clip's stills and reversed copy are tone-mapped like its proxy
      const sdr = it.freezeAt !== undefined || timing.hold || (it.reverse && timing.reversed) ? await sdrStillArgs(src, opts.signal) : []
      if (it.freezeAt === undefined && timing.hold) {
        const out = `stills/${it.id}-hold.png`
        fs.mkdirSync(path.join(dir, 'stills'), { recursive: true })
        await stillOf(src, timing.hold.at, sdr, path.join(dir, out), opts.signal)
        holds.set(it.id, out)
        files.push(out)
      }
      if (it.freezeAt !== undefined) {
        const out = `stills/${it.id}.png`
        fs.mkdirSync(path.join(dir, 'stills'), { recursive: true })
        await stillOf(src, Math.max(0, it.freezeAt), sdr, path.join(dir, out), opts.signal)
        freeze.set(it.id, out)
        files.push(out)
      } else if (it.reverse && timing.reversed) {
        const out = `reversed/${it.id}.mp4`
        const a = project.assets[it.assetId]
        await reverseRange(src, path.join(dir, out), timing.reversed, { size: reversedSize(a?.width, a?.height, opts.output ?? { w: project.width, h: project.height }), fps: opts.fps ?? project.fps ?? 30, toneMap: sdr[1], signal: opts.signal })
        reversed.set(it.id, out)
        files.push(out)
      }
    }
  // sound whose pitch follows its speed (E-17)
  const pitch = part && !part.soundOnly ? new Map<string, string>() : await makePitchShiftCopies(project, localFiles, dir, opts.signal)
  files.push(...pitch.values())
  // the video files the render reads: in the colours the editor showed, cut to what the edit uses (render/sources.ts)
  const prepared = new Map<string, PreparedSource[]>()
  const read: PreparedRender['read'] = new Map()
  const videos = rows.filter((r) => r.kind === 'video')
  for (let i = 0; i < videos.length; i++) {
    const r = videos[i]
    const src = localFiles.get(r.id)
    if (!src) continue
    const proxy = renderMediaKey(r, opts.useProxy) !== r.sourceKey
    const info = await probeSource(src, opts.signal)
    const key = renderMediaKey(r, opts.useProxy)
    if (info) {
      const matrix = shownMatrix(info, { proxy, recorded: r.meta?.colorMatrix })
      read.set(r.id, { info, matrix })
      opts.progress?.(0.9 + (i / videos.length) * 0.1, `Preparing video (${i + 1}/${videos.length})`)
      const ps = await prepareVideoSource(src, r.id, windows.get(r.id), dir, { info, matrix, ext: path.extname(key) || '.mp4', keepColours: part?.soundOnly, quality: opts.quality ?? (opts.useProxy ? 'draft' : 'standard'), signal: opts.signal })
      if (ps) {
        prepared.set(r.id, ps)
        const whole = rel.get(r.id)
        ps.forEach((x, k) => {
          rel.set(ps.length > 1 ? `${r.id}~${k + 1}` : r.id, `assets/${x.name}`)
          files.push(`assets/${x.name}`)
        })
        // a clip held as a freeze frame still names the asset: it gets the first window
        if (ps.length > 1) rel.set(r.id, `assets/${ps[0].name}`)
        // the whole file is no longer read
        if (whole && !ps.some((x) => `assets/${x.name}` === whole)) {
          fs.rmSync(path.join(dir, whole), { force: true })
          files.splice(files.indexOf(whole), 1)
        }
        continue
      }
    }
    if (inPlace.has(r.id)) {
      // read in place to be cut, but it couldn't be: download it after all
      const name = `${r.id}${path.extname(key) || '.bin'}`
      await localSource(r, path.join(dir, 'assets', '.dl'), key).then((f) => fs.renameSync(f, path.join(dir, 'assets', name)))
      fs.rmSync(path.join(dir, 'assets', '.dl'), { recursive: true, force: true })
      rel.set(r.id, `assets/${name}`)
      files.push(`assets/${name}`)
    }
  }
  const compiled = pointAtPrepared(project, prepared)
  fs.writeFileSync(path.join(dir, 'runtime.js'), await runtimeBundle())
  fs.copyFileSync(gsapPath(), path.join(dir, 'gsap.min.js'))
  files.push('runtime.js', 'gsap.min.js')
  const fontsIn = part?.fontsOf ?? project
  const fonts = buildFontFaces(fontsUsed(fontsIn), dir)
  files.push(...fonts.files)
  // fonts uploaded to the space for a brand kit (A-21)
  const brand = await brandFontFaces(workspaceId, fontsUsed(fontsIn), dir)
  files.push(...brand.files)
  const assetPath = (id: string) => rel.get(id) ?? ''
  const html = (part?.page ?? compileToHyperFrames)(compiled, {
    assetPath,
    freezeFramePath: (id) => freeze.get(id),
    reversedPath: (id) => reversed.get(id),
    holdFramePath: (id) => holds.get(id),
    pitchShiftPath: (id) => pitch.get(id),
    runtimePath: 'runtime.js',
    gsapPath: 'gsap.min.js',
    fontFaceCss: [fonts.css, brand.css].filter(Boolean).join('\n'),
    outputWidth: opts.output?.w,
    outputHeight: opts.output?.h,
    title: project.name,
  })
  const index = path.join(dir, 'index.html')
  fs.writeFileSync(index, html)
  files.push('index.html')
  return { dir, index, files, project, duration: projectDuration(project), compiled, assetPath, read }
}

/** The environment HyperFrames runs in: no telemetry or colour codes, the system CA on Windows, its frame cache on the data volume. */
export function hfEnv(): NodeJS.ProcessEnv {
  const env = childEnv()
  // Windows hosts behind TLS inspection need the system trust store for any browser download
  if (process.platform === 'win32' && !/--use-system-ca/.test(env.NODE_OPTIONS ?? '')) env.NODE_OPTIONS = `${env.NODE_OPTIONS ?? ''} --use-system-ca`.trim()
  if (!env.CHROME_PATH && ctx().config.chromePath && process.env.HF_USE_CACHED_CHROME === '1') env.CHROME_PATH = ctx().config.chromePath
  // the frames HyperFrames extracted, kept between exports on the data volume (P-18): the container's own disk is
  // small and goes with every deploy
  env.HYPERFRAMES_EXTRACT_CACHE_DIR ??= ctx().config.renderCacheDir
  // one more try, by HyperFrames itself, of an extraction that met a passing fault (EAGAIN, a busy device)
  env.HF_VIDEO_EXTRACTION_MAX_RETRIES ??= '1'
  env.HYPERFRAMES_NO_TELEMETRY = '1'
  env.DO_NOT_TRACK = '1'
  env.FORCE_COLOR = '0'
  env.NO_COLOR = '1'
  return env
}

const stripAnsi = (s: string) => s.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '')

export async function lintComposition(dir: string, signal?: AbortSignal): Promise<{ errors: string[]; warnings: number }> {
  const r = await run(process.execPath, [hyperframesCli(), 'lint', dir, '--json'], { cwd: dir, env: hfEnv(), signal })
  const out = stripAnsi(r.stdout)
  try {
    const start = out.indexOf('{')
    const j = JSON.parse(out.slice(start)) as { findings?: Array<{ severity?: string; message?: string; code?: string; rule?: string }>; errorCount?: number; warningCount?: number }
    const findings = j.findings ?? []
    const errors = findings.filter((f) => f.severity === 'error').map((f) => `${f.code ?? f.rule ?? 'lint'}: ${f.message ?? ''}`)
    if (!errors.length && (j.errorCount ?? 0) > 0) errors.push(`${j.errorCount} lint error(s)`)
    return { errors, warnings: j.warningCount ?? findings.filter((f) => f.severity === 'warning').length }
  } catch {
    if (r.code !== 0) return { errors: [stripAnsi(r.stderr || r.stdout).trim().slice(-600) || `lint exited ${r.code}`], warnings: 0 }
    return { errors: [], warnings: 0 }
  }
}

const QUALITY: Record<ExportRequest['quality'], string> = { draft: 'draft', standard: 'looks', high: 'delivery' }

/** Parse HyperFrames render progress from a stdout chunk. */
export function parseRenderProgress(chunk: string): number | undefined {
  let last: number | undefined
  // stdout progress bar: "████░░░  64%  Streaming frame 180/281"
  for (const m of chunk.matchAll(/(\d{1,3})%\s+[A-Z][a-z]/g)) last = Number(m[1]) / 100
  if (last !== undefined) return Math.min(1, last)
  // stderr JSON trace lines
  for (const m of chunk.matchAll(/"framesCompleted"\s*:\s*(\d+)[^}]*?"totalFrames"\s*:\s*(\d+)/g)) if (+m[2] > 0) last = +m[1] / +m[2]
  for (const m of chunk.matchAll(/"totalFrames"\s*:\s*(\d+)[^}]*?"framesCompleted"\s*:\s*(\d+)/g)) if (+m[1] > 0) last = +m[2] / +m[1]
  if (last === undefined) for (const m of chunk.matchAll(/(\d+)\s*\/\s*(\d+)\s*frames/gi)) if (+m[2] > 0) last = +m[1] / +m[2]
  return last === undefined ? undefined : Math.min(1, Math.max(0, last))
}

/** Cores the server may use: the container's CPU quota when it has one (Railway reports the host's 48), else the machine's. */
export function systemCpus(): number {
  const all = typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length
  for (const f of ['/sys/fs/cgroup/cpu.max', '/sys/fs/cgroup/cpu/cpu.cfs_quota_us']) {
    try {
      const parts = fs.readFileSync(f, 'utf8').trim().split(/\s+/)
      const quota = Number(parts[0])
      const period = parts.length > 1 ? Number(parts[1]) : Number(fs.readFileSync('/sys/fs/cgroup/cpu/cpu.cfs_period_us', 'utf8').trim())
      if (quota > 0 && period > 0) return Math.max(1, Math.min(all, Math.floor(quota / period)))
    } catch {
      /* not limited, or not Linux */
    }
  }
  return all
}

/**
 * Frame extractions one render runs at once, and the decoder threads each gets: the job slot's share of the cores at
 * two threads each, and of the memory at ~400 MB a decoder (a 4K source's frames are large), between 1 and 8.
 */
export function extractionSlots(o: { cpus: number; memoryMb: number; concurrency: number }): { slots: number; threads: number } {
  const share = Math.max(1, o.concurrency)
  const threads = 2
  const byCpu = Math.floor(o.cpus / share / threads)
  const byMemory = Math.floor((o.memoryMb * 0.35) / 400 / share)
  return { slots: Math.max(1, Math.min(8, byCpu, byMemory)), threads }
}

/**
 * HyperFrames' ffmpeg for one render: scripts/hf-ffmpeg.mjs behind a shell shim in the render folder, so extractions
 * take turns (HyperFrames starts them all at once) and failures name their file. Not on Windows, where Node can't
 * start a shim without a shell; a desktop's few cores never needed it.
 */
export function ffmpegGate(dir: string): NodeJS.ProcessEnv {
  if (process.platform === 'win32') return {}
  const script = path.join(SERVER_ROOT, 'scripts', 'hf-ffmpeg.mjs')
  if (!fs.existsSync(script)) return {}
  const shim = path.join(dir, '.ffmpeg')
  const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`
  fs.writeFileSync(shim, `#!/bin/sh\n${process.versions.electron ? 'ELECTRON_RUN_AS_NODE=1 ' : ''}exec ${q(process.execPath)} ${q(script)} "$@"\n`, { mode: 0o755 })
  const { slots, threads } = extractionSlots({ cpus: systemCpus(), memoryMb: systemMemoryMb(), concurrency: renderShare() })
  return {
    HYPERFRAMES_FFMPEG_PATH: shim,
    PS_FFMPEG_REAL: ctx().config.ffmpegPath,
    PS_FFMPEG_SLOTS: String(slots),
    PS_FFMPEG_THREADS: String(threads),
    PS_FFMPEG_LOCKS: path.join(dir, '.ffmpeg-slots'),
    PS_FFMPEG_LOG: path.join(dir, '.ffmpeg-failures.jsonl'),
  }
}

/**
 * The ffmpeg HyperFrames itself runs: the real one behind the gate; else the one it is pointed at; else the first on
 * the PATH, as it looks for it. A piece of an export made in parts must come from the same one (render/pieces.ts):
 * two builds of ffmpeg turn a JPEG into video a level apart.
 */
export function engineFfmpeg(): string {
  if (process.platform !== 'win32' && fs.existsSync(path.join(SERVER_ROOT, 'scripts', 'hf-ffmpeg.mjs'))) return ctx().config.ffmpegPath
  const env = hfEnv()
  const set = env.HYPERFRAMES_FFMPEG_PATH?.trim()
  if (set) return set
  for (const dir of (env.PATH ?? env.Path ?? '').split(path.delimiter)) {
    for (const name of process.platform === 'win32' ? ['ffmpeg.exe', 'ffmpeg'] : ['ffmpeg']) {
      const f = path.join(dir.replace(/^"|"$/g, ''), name)
      if (dir && fs.existsSync(f)) return f
    }
  }
  return ctx().config.ffmpegPath
}

/** Bytes a still of `pixels` takes as HyperFrames extracts it (JPEG at its quality 80; camera footage is busier than test patterns). */
const FRAME_BYTES_PER_PIXEL = 0.06

/**
 * Disk the render's frame extraction needs: every second of video the edit uses, at the export's frame rate and no
 * larger than the output. HyperFrames writes them all before it draws the first frame.
 */
export function extractionBytes(project: Project, o: { fps: number; size: { w: number; h: number } }): number {
  let seconds = 0
  for (const [id, list] of usedWindows(project)) {
    if (project.assets[id]?.kind !== 'video') continue
    for (const w of list) seconds += Math.max(0, w.to - w.from)
  }
  return Math.round(seconds * o.fps * o.size.w * o.size.h * FRAME_BYTES_PER_PIXEL)
}

/** Free bytes where a path lives (undefined when it can't be told). */
export async function freeBytes(dir: string): Promise<number | undefined> {
  let p = dir
  while (!fs.existsSync(p) && path.dirname(p) !== p) p = path.dirname(p)
  try {
    const s = await fs.promises.statfs(p)
    return s.bavail * s.bsize
  } catch {
    return undefined
  }
}

const gb = (n: number) => (n >= 10 * 2 ** 30 ? (n / 2 ** 30).toFixed(0) : (n / 2 ** 30).toFixed(1))

/** One line of the gate's log (scripts/hf-ffmpeg.mjs): an extraction that failed, or (`ok`) failed and then worked. */
export interface GateFailure {
  input: string
  code: number | null
  signal: string | null
  tail: string
  tries?: number
  ok?: boolean
  stopped?: boolean
  pids?: string
}

/** The gate's log, read; empty when there is none. */
export function gateFailures(logFile: string): GateFailure[] {
  try {
    return fs.readFileSync(logFile, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l) as GateFailure)
  } catch {
    return []
  }
}

/**
 * ffmpeg's own word on why it stopped: the last line of its output that reads like an error (not its progress or
 * its summary), without server paths or its log tags, short enough to sit in a sentence.
 */
export function ffmpegSaid(tail: string): string | undefined {
  const lines = tail
    .split(/\r?\n/)
    .map((l) => scrubPaths(l))
    .filter((l) => l && !/^(frame=|size=|video:|Conversion failed|Exiting normally|Press \[q\]|\[hf-ffmpeg\])/i.test(l))
  const telling = [...lines].reverse().find((l) => /error|invalid|unable|cannot|can.t|could not|failed|no such|denied|unavailable|unrecogni[sz]ed|unknown|not found|killed|too many/i.test(l)) ?? lines.at(-1)
  return (
    telling
      ?.replace(/[|“”"]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 160) || undefined
  )
}

/**
 * Why HyperFrames couldn't read some of the video, in words: the clips (by their names in the project) and the cause
 * ffmpeg gave, from the gate's log. Undefined when nothing was logged. A cause this doesn't know is given in
 * ffmpeg's own words: "ffmpeg couldn't decode it" was said of clips that were fine (found on 19 Nov 2026).
 */
export function extractionFailure(logFile: string, project: Project): string | undefined {
  // an extraction that a later try got past is no failure
  const lines = gateFailures(logFile).filter((l) => !l.ok)
  if (!lines.length) return undefined
  const names = [...new Set(lines.map((l) => {
    const id = path.basename(l.input).replace(/[~.].*$/, '')
    return project.assets[id]?.name ?? path.basename(l.input)
  }))]
  const all = lines.map((l) => l.tail).join('\n')
  const said = lines.map((l) => ffmpegSaid(l.tail)).find(Boolean)
  const cause = /No space left on device|ENOSPC/i.test(all)
    ? 'the server ran out of disk space for its frames'
    : lines.some((l) => l.signal === 'SIGKILL' || l.code === 137) || /Cannot allocate memory|out of memory/i.test(all)
      ? 'the server ran out of memory'
      : /Invalid data found|could not find codec|moov atom not found|Error while decoding|corrupt/i.test(all)
        ? 'the file is damaged or in a format the renderer can’t decode'
        : /Resource temporarily unavailable|EAGAIN|pthread_create/i.test(all)
          ? 'the server was too busy to read them, and trying again didn’t help. Export again in a minute'
          : lines.every((l) => l.stopped)
            ? 'reading them took longer than the renderer allows'
            : said
              ? `ffmpeg stopped with “${said}”`
              : 'ffmpeg stopped without saying why'
  const list = names.slice(0, 3).map((n) => `“${n}”`).join(', ') + (names.length > 3 ? ` and ${names.length - 3} more` : '')
  return `The render couldn’t read the video in ${list}: ${cause}.`
}

/** Memory the server may use: the container's limit when it has one, else the machine's. */
export function systemMemoryMb(): number {
  const total = os.totalmem() / 2 ** 20
  for (const f of ['/sys/fs/cgroup/memory.max', '/sys/fs/cgroup/memory/memory.limit_in_bytes']) {
    try {
      const n = Number(fs.readFileSync(f, 'utf8').trim())
      if (Number.isFinite(n) && n > 0 && n < 2 ** 60) return Math.min(total, n / 2 ** 20)
    } catch {
      /* not limited, or not Linux */
    }
  }
  return total
}

/**
 * Chrome workers for one render. HyperFrames on its own sizes them for the whole machine (half its memory at 1.5 GB
 * each, all but two cores) on every render, so exports running side by side each take all of it; this gives each
 * of the `concurrency` job slots its share, and one worker per 30 frames at most, as HyperFrames does.
 */
export function renderWorkers(o: { memoryMb: number; cpus: number; concurrency: number; frames: number }): number {
  const share = Math.max(1, o.concurrency)
  const byMemory = Math.floor((o.memoryMb * 0.5) / 1536 / share)
  const byCpu = Math.floor(Math.max(1, o.cpus - 2) / share)
  return Math.max(1, Math.min(byMemory, byCpu, Math.floor(o.frames / 30), 24))
}

export function renderArgs(dir: string, out: string, opts: { fps: number; quality: ExportRequest['quality']; format: RenderFormat | 'png-sequence'; workers?: number; crf?: number }): string[] {
  const args = [hyperframesCli(), 'render', dir, '-o', out, '-q', QUALITY[opts.quality], '--fps', String(opts.fps)]
  if (opts.format !== 'mp4') args.push('--format', opts.format)
  if (opts.crf !== undefined) args.push('--crf', String(opts.crf))
  if (opts.workers) args.push('--workers', String(opts.workers))
  const pt = ctx().config.hyperframesProtocolTimeout
  if (pt) args.push('--protocol-timeout', pt)
  return args
}

/**
 * How long the renderer may go without another frame while it draws before it counts as stuck. It gives up on a frame
 * itself after a minute (GAVE_UP: started again too), but may then wait for its browser and its encoder without any limit. (The exports
 * that stood still on the live site in Dec 2026 were a piece's ffmpeg, not this: PIECE_QUIET_MS in pieces.ts.)
 */
export const RENDER_QUIET_MS = 3 * 60_000
const RENDER_TRIES = 2
/** What HyperFrames says when it gives up on a frame that doesn't come (0.8: a minute without one). */
const GAVE_UP = /capture stalled: no frame progress/i

/**
 * Listens to what the renderer prints. While it draws, only another frame means it is getting anywhere: it goes on saying
 * "stage still running" every two minutes whatever happens. Getting ready for the first frame, anything it says but that
 * counts. The rest of its work (reading footage, encoding, putting the file together) can be quiet for long: not judged.
 */
export function renderPulse(): { hear(chunk: string, stream?: 'out' | 'err'): boolean; drawing(): boolean; said(): string } {
  const rest = { out: '', err: '' }
  let bar = ''
  let frames = ''
  let last: string[] = []
  const framing = () => /\bframe \d+\/\d+/i.test(bar)
  const drawing = () => framing() || /Starting frame capture/i.test(bar)
  return {
    /** True when this moved it on. */
    hear(chunk, stream = 'out') {
      const lines = (rest[stream] + stripAnsi(chunk)).split(/[\r\n]+/)
      rest[stream] = lines.pop()!.slice(-8000)
      let moved = false
      for (const line of lines.map((l) => l.trim()).filter(Boolean)) {
        last = [...last, line.slice(0, 400)].slice(-6)
        const b = /\d{1,3}%\s+[A-Z].*/.exec(line)?.[0] ?? bar
        const n = /"framesCompleted"\s*:\s*(\d+)/.exec(line)?.[1] ?? frames
        if (b !== bar || n !== frames || (!framing() && !/"heartbeatIndex"/.test(line))) moved = true
        bar = b
        frames = n
      }
      return moved
    },
    drawing,
    said: () => last.join(' | '),
  }
}

/** Run the renderer once; `quiet` when it was stopped because it stood still while drawing. */
async function runRender(args: string[], env: NodeJS.ProcessEnv, o: { dir: string; quietMs: number; signal?: AbortSignal; progress?: (f: number) => void }): Promise<RunResult | 'quiet'> {
  let buf = ''
  let heard = Date.now()
  let quiet = false
  const pulse = renderPulse()
  const hear = (s: string, stream: 'out' | 'err') => {
    if (pulse.hear(s, stream)) heard = Date.now()
  }
  const ac = new AbortController()
  const stop = () => ac.abort()
  o.signal?.addEventListener('abort', stop, { once: true })
  if (o.signal?.aborted) stop()
  const timer = setInterval(() => {
    if (!pulse.drawing() || Date.now() - heard < o.quietMs) return
    quiet = true
    log.warn('export: the renderer stands still while drawing', { said: pulse.said() })
    stop()
  }, Math.min(5000, o.quietMs / 4))
  try {
    return await run(process.execPath, args, {
      cwd: o.dir,
      env,
      signal: ac.signal,
      onStdout: (s) => {
        hear(s, 'out')
        buf = (buf + stripAnsi(s)).slice(-4000)
        const f = parseRenderProgress(buf)
        if (f === undefined) return
        o.progress?.(f)
      },
      onStderr: (s) => hear(s, 'err'),
    })
  } catch (e) {
    if (quiet && !o.signal?.aborted) return 'quiet'
    throw e
  } finally {
    clearInterval(timer)
    o.signal?.removeEventListener('abort', stop)
  }
}

export async function renderComposition(dir: string, out: string, opts: { fps: number; quality: ExportRequest['quality']; format: RenderFormat | 'png-sequence'; workers?: number; crf?: number; signal?: AbortSignal; progress?: (f: number) => void; project?: Project; quietMs?: number; cli?: string; stuck?: () => void }) {
  const args = renderArgs(dir, out, opts)
  // tests stand in for the renderer
  if (opts.cli) args[0] = opts.cli
  const gate = ffmpegGate(dir)
  let r: RunResult | 'quiet' = 'quiet'
  for (let n = 1; r === 'quiet'; n++) {
    r = await runRender(args, { ...hfEnv(), ...gate }, { dir, quietMs: opts.quietMs ?? RENDER_QUIET_MS, signal: opts.signal, progress: opts.progress })
    // it may give up on the frame by itself first: the same freeze, started again the same way
    if (r !== 'quiet' && !(r.code !== 0 && GAVE_UP.test(`${r.stderr}\n${r.stdout}`))) break
    r = 'quiet'
    log.warn('export: the renderer stood still while drawing and was stopped', { try: n, of: RENDER_TRIES, format: opts.format, workers: opts.workers })
    opts.stuck?.()
    if (n >= RENDER_TRIES) throw new HttpError(503, 'server', 'The renderer stopped partway, twice. Export it again.')
    fs.rmSync(out, { recursive: true, force: true, maxRetries: 3 })
  }
  const tried = gate.PS_FFMPEG_LOG ? gateFailures(gate.PS_FFMPEG_LOG) : []
  if (r.code !== 0 || !fs.existsSync(out)) {
    // the spinner's frames (one line each, joined by carriage returns) would push out what went wrong
    const tail = stripAnsi(`${r.stderr}\n${r.stdout}`).trim().split(/\r?\n|\r/).filter((l) => l.trim() && !/[◐◓◑◒]/.test(l)).slice(-8).join(' | ')
    const read = gate.PS_FFMPEG_LOG && opts.project ? extractionFailure(gate.PS_FFMPEG_LOG, opts.project) : undefined
    // the sentence is for the person; what ffmpeg and the renderer said goes on the job for an operator (error_detail)
    if (read) throw new HttpError(422, 'invalid', read, { ffmpeg: tried.filter((l) => !l.ok), renderer: tail.slice(-1500) })
    throw new Error(`Render failed (exit ${r.code}): ${tail.slice(-900)}`)
  }
  // an extraction that only worked on a later try: the export is fine, and the log says what the first try met
  const again = tried.filter((l) => l.ok)
  if (again.length) log.warn('export: frame extractions that needed another try', { clips: again.length, tries: Math.max(...again.map((l) => l.tries ?? 2)), pids: again[0].pids, said: ffmpegSaid(again[0].tail) ?? again[0].tail.slice(-300) })
}

/** Output size for a resolution preset: scale so the short side matches, even dimensions, never upscale past 4k. */
export function targetSize(w: number, h: number, resolution: ExportRequest['resolution']): { w: number; h: number } {
  const short = EXPORT_RESOLUTIONS.find((r) => r.id === resolution)?.short ?? 1080
  const s = short / Math.min(w, h)
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2)
  return { w: even(w * s), h: even(h * s) }
}

const MIME: Record<ExportRequest['format'], string> = { mp4: 'video/mp4', webm: 'video/webm', gif: 'image/gif', mp3: 'audio/mpeg', wav: 'audio/wav' }

/**
 * Record the export and finish its job in one transaction, unless the job was cancelled meanwhile (or another worker
 * took it over): a cancel that arrives after this finds the job done, one before it leaves no export.
 */
async function saveExport(jobId: string, lockedBy: string | null | undefined, values: typeof exportsTable.$inferInsert, result: ExportResult) {
  const job = await ctx().db.transaction(async (tx) => {
    const [done] = await tx
      .update(jobs)
      .set({ status: 'done', progress: 1, message: 'Done', result: result as never, updatedAt: Date.now(), lockedBy: null })
      .where(and(eq(jobs.id, jobId), eq(jobs.status, 'running'), eq(jobs.cancelRequested, false), lockedBy ? eq(jobs.lockedBy, lockedBy) : undefined))
      .returning()
    if (!done) throw new CancelledError()
    await tx.insert(exportsTable).values(values)
    return done
  })
  emitJob(job)
}

/** What the video was, for Learn from results (step 19). An export never fails for it. */
function factsOf(project: Project) {
  try {
    return videoFacts(project)
  } catch (err) {
    log.warn('export facts not read', { err })
    return null
  }
}

/** The render steps (tests stand in for Chrome). */
export interface RenderSteps {
  lint: typeof lintComposition
  render: typeof renderComposition
  /** Make an MP4 in parts (render/passes.ts), or say null to make it whole; absent = always whole. */
  parts?: (project: Project, workspaceId: string, dir: string, o: PassOptions) => Promise<PassResult | null>
}

const STEPS: RenderSteps = {
  lint: lintComposition,
  render: renderComposition,
  parts: async (...a) => (await import('./passes')).renderInPasses(...a),
}

/**
 * How many long jobs share this machine now, this one included: an export running alone gets all of it (roadmap
 * step 21), one running beside another its half. A job that starts later sees both, so together they never take more
 * than the machine has.
 */
export function renderShare(): number {
  const configured = Math.max(1, ctx().config.workerConcurrency)
  const w = workerState()
  if (!w) return configured
  const long = w.running.filter((r) => !(QUICK_KINDS as readonly string[]).includes(r.kind)).length
  return Math.max(1, Math.min(configured, long))
}

/** Pieces of an export made in parts at once, and the threads each uses: two a piece, on this job's share of the cores. */
export function pieceSlots(o: { cpus: number; share: number }): { slots: number; threads: number } {
  const threads = 2
  return { slots: Math.max(1, Math.min(8, Math.floor(o.cpus / Math.max(1, o.share) / threads))), threads }
}

/**
 * Why an export in parts was given up, in words an operator can act on. It is kept with the export and goes into the morning
 * report, so it never quotes a command or a file: the server's log has the whole error.
 */
export function partsFailure(err: unknown): string {
  const said = err instanceof Error ? err.message : String(err)
  const counted = /^(\d+) pictures drawn of (\d+)$/.exec(said) ?? /^(?:piece \d+ \(\w+\)|the joined video) has \d+ frames of \d+$/.exec(said)
  if (counted) return said
  if (/stood still|stopped partway/i.test(said)) return 'something stood still twice while it drew'
  if (/thread_encoder_init|resource temporarily unavailable|pthread_create|EAGAIN/i.test(said)) return 'the server was short of threads'
  if (/no space left|ENOSPC/i.test(said)) return 'the server’s disk was full'
  if (/^ffmpeg\b/i.test(said)) return 'ffmpeg failed'
  return 'the server’s log says why'
}

/** The export the way it always was: every frame drawn by the browser. */
async function renderWhole(jc: JobContext, steps: RenderSteps, project: Project, workspaceId: string, dir: string, plan: ReturnType<typeof renderPlan>, share: number, stuck?: () => void): Promise<{ raw: string; duration: number }> {
  const tgt = plan.size
  const prep = await prepareRenderDir(project, workspaceId, dir, { useProxy: plan.quality === 'draft', quality: plan.quality, signal: jc.signal, progress: (f, m) => jc.progress(f * 0.08, m), output: tgt, fps: plan.fps })
  jc.check()
  jc.progress(0.09, 'Checking composition')
  const lint = await steps.lint(dir, jc.signal)
  if (lint.errors.length) throw new Error(`Composition lint failed: ${lint.errors.slice(0, 5).join('; ')}`)
  jc.check()
  const raw = path.join(dir, `render.${plan.format}`)
  jc.progress(0.1, 'Rendering')
  // HyperFrames writes every frame of the video it uses before drawing one: said now, not as a failure at 18%
  const need = extractionBytes(project, { fps: plan.fps, size: tgt })
  const free = need > 2 ** 30 ? await freeBytes(ctx().config.renderCacheDir) : undefined
  if (free !== undefined && free < need * 1.15 + 2 ** 30)
    throw new HttpError(
      507,
      'invalid',
      `This export needs about ${gb(need * 1.15 + 2 ** 30)} GB of working space on the server for its video frames, and only ${gb(free)} GB is free. Export at 720p, or a part at a time (In to out), or free some space.`,
    )
  const frames = Math.ceil(prep.duration * plan.fps)
  const workers = renderWorkers({ memoryMb: systemMemoryMb(), cpus: systemCpus(), concurrency: share, frames })
  const draw = (said: string) =>
    steps.render(dir, raw, { fps: plan.fps, quality: plan.quality, format: plan.format, workers, signal: jc.signal, stuck, progress: (f) => jc.progress(0.1 + f * 0.8, said), project: prep.project })
  await draw('Rendering')
  if (plan.soundOnly) return { raw, duration: prep.duration }
  const starts = pageStarts(frames, workers)
  const empty = await emptyFrames(steps, project, workspaceId, dir, raw, starts, plan, jc.signal)
  if (empty.length) {
    log.warn('export: the browser gave back an empty picture; the video is rendered again', { jobId: jc.job.id, frames: empty, of: frames, workers, format: plan.format })
    fs.rmSync(raw, { force: true, maxRetries: 3 })
    await draw('Rendering again')
    const still = await blankFrames(raw, empty, plan.fps, jc.signal).catch(() => [])
    if (still.length) log.warn('export: a picture is still empty after rendering again', { jobId: jc.job.id, frames: still })
  }
  return { raw, duration: prep.duration }
}

/**
 * The frames of a whole render that came back from the browser empty (render/blank.ts). A video may really hold a black
 * frame there (many recordings start on one), so each is drawn once more by itself, behind two frames nobody keeps: when
 * that one is empty too, it is the video's own. Not being able to look never fails an export.
 */
async function emptyFrames(steps: RenderSteps, project: Project, workspaceId: string, dir: string, raw: string, starts: number[], plan: ReturnType<typeof renderPlan>, signal: AbortSignal): Promise<number[]> {
  const at = path.join(dir, 'look')
  try {
    const blank = await blankFrames(raw, starts, plan.fps, signal)
    if (!blank.length) return []
    const stretches = blank.map((from) => ({ from, count: 1 }))
    const keep = new Set(stretches.flatMap((s) => stretchProject(project, s.from / plan.fps, (s.from + 1) / plan.fps).tracks.flatMap((t) => t.items.map((i) => i.id))))
    const part = { ...project, tracks: project.tracks.filter((t) => t.kind !== 'audio').map((t) => ({ ...t, items: t.items.filter((i) => keep.has(i.id)) })) } as Project
    const ready = await prepareRenderDir(part, workspaceId, at, { useProxy: plan.quality === 'draft', quality: plan.quality, signal, output: plan.size, fps: plan.fps, part: { page: (p, c) => compileStretches(p, stretches, plan.fps, c), fontsOf: project } })
    const file = path.join(at, 'look.mp4')
    await steps.render(at, file, { fps: plan.fps, quality: 'draft', format: 'mp4', workers: 1, signal, project: ready.project })
    const drawn = await frameSpreads(file, 0, STRETCH_LEAD + blank.length, plan.fps, signal)
    return blank.filter((_, i) => drawn[STRETCH_LEAD + i] !== undefined && !isFlat(drawn[STRETCH_LEAD + i]))
  } catch (err) {
    if (signal.aborted || err instanceof CancelledError) throw err
    log.warn('export: could not look for empty pictures', { err })
    return []
  } finally {
    fs.rmSync(at, { recursive: true, force: true, maxRetries: 3 })
  }
}

export async function exportRender(jc: JobContext, steps: RenderSteps = STEPS): Promise<ExportResult | ExportPreviewResult> {
  const input = jc.job.input as unknown as ExportRequest & { projectId: string }
  const row = await loadProjectRow(input.projectId)
  const whole = await hydrateAssets(row.doc, row.workspaceId)
  // the range, the platform shape and only the captions that are burned in
  const project = projectForExport(whole, input)
  if (projectDuration(project) <= 0) throw new HttpError(400, 'invalid', input.range ? 'There is nothing on the timeline in that range' : 'The project is empty')
  const plan = renderPlan(project, input)
  const dir = path.join(ctx().config.dataDir, 'renders', jc.job.id)
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })
  try {
    // Render natively at the requested size: the stage is scaled inside the composition so text, shapes and
    // captions are drawn at full resolution and source footage keeps its detail (no post-render upscale).
    const tgt = plan.size
    const share = renderShare()
    const cpus = systemCpus()
    // an MP4 is made in parts when that is quicker (roadmap step 21): footage nothing is drawn over straight from the
    // recording, what is drawn over it once, only the rest by the browser. Anything going wrong there makes it whole.
    let made: { raw: string; duration: number; project?: Project } | undefined
    // how it went, kept with the export's job (step 41b)
    let frozen = 0
    const stuck = () => void frozen++
    let how: ExportMade = { how: 'whole' }
    if (plan.format === 'mp4' && steps.parts) {
      const at = path.join(dir, 'parts')
      try {
        const r = await steps.parts(project, row.workspaceId, at, {
          fps: plan.fps,
          quality: plan.quality,
          size: tgt,
          useProxy: plan.quality === 'draft',
          workers: renderWorkers({ memoryMb: systemMemoryMb(), cpus, concurrency: share, frames: Math.ceil(projectDuration(project) * plan.fps) }),
          pieces: pieceSlots({ cpus, share }),
          signal: jc.signal,
          stuck,
          progress: (f, m) => jc.progress(f * 0.9, m),
        })
        if (r) {
          made = { raw: r.file, duration: r.duration }
          how = { how: 'parts', pieces: r.pieces, kept: r.kept }
          log.info('export made in parts', { jobId: jc.job.id, frames: r.frames, browserFrames: r.browserFrames, pictures: r.pictures, pieces: r.pieces, kept: r.kept, seconds: r.seconds })
        }
      } catch (err) {
        if (jc.signal.aborted || err instanceof CancelledError) throw err
        log.warn('export in parts failed; it is made whole', { jobId: jc.job.id, err })
        how = { how: 'whole', fellBack: true, why: partsFailure(err) }
      }
      if (!made) fs.rmSync(at, { recursive: true, force: true, maxRetries: 3 })
    }
    made ??= await renderWhole(jc, steps, project, row.workspaceId, dir, plan, share, stuck)
    const raw = made.raw
    jc.check()
    // a draft preview is for looking at the edit: it skips loudness, which needs two more passes over the sound
    const lufs = input.format === 'gif' || input.preview ? undefined : loudnessLufs(input.loudness)
    if (lufs !== undefined) jc.progress(0.92, 'Normalising loudness')
    const final = lufs !== undefined ? await normalizeLoudness(raw, path.join(dir, `loud.${plan.format}`), lufs, { format: plan.format, signal: jc.signal }) : raw
    jc.check()
    const prep = { duration: made.duration }
    if (input.preview) return await savePreview(jc, row, final, prep.duration)
    const out = await deliverable(final, input.format, dir, prep.duration, jc.signal)
    const ext = input.format
    const audioOnly = isAudioFormat(input.format)
    jc.progress(0.97, 'Saving export')
    const info = await probe(out, jc.signal).catch(() => null)
    const name = (input.name?.trim() || `${project.name} ${audioOnly ? 'audio' : input.resolution}`).slice(0, 180)
    const assetRow = await createAssetFromFile({
      workspaceId: row.workspaceId,
      userId: jc.job.userId,
      projectId: row.id,
      filePath: out,
      name: `${name}.${ext}`,
      mime: MIME[input.format],
      kind: audioOnly ? 'audio' : input.format === 'gif' ? 'image' : 'video',
      origin: 'render',
      status: 'ready',
      // the job that made it, like voiceovers and Producer AI clips record theirs
      meta: audioOnly
        ? { duration: info?.duration ?? prep.duration, hasAudio: true, jobId: jc.job.id }
        : { duration: info?.duration ?? prep.duration, width: info?.width ?? tgt.w, height: info?.height ?? tgt.h, fps: info?.fps ?? input.fps, hasAudio: info?.hasAudio, jobId: jc.job.id },
    })
    try {
      // cheap thumbnail for the library and the share page's poster: the cover frame picked, else near the start
      if (!audioOnly)
        try {
          const thumb = path.join(dir, 'thumb.jpg')
          const at = String(coverTime(input.coverAt, info?.duration ?? prep.duration))
          // a branded cover (the title and the brand's stamp over the frame) when asked for; the plain frame otherwise,
          // or when the branded one can't be drawn
          let branded = false
          if (input.coverBrand) {
            try {
              const frame = path.join(dir, 'cover-frame.jpg')
              await ffmpeg(fewThreads(['-ss', at, '-i', out, '-frames:v', '1', '-q:v', '2', frame]), { signal: jc.signal })
              await brandCover(row.workspaceId, whole.brand, { frame, width: info?.width ?? tgt.w, height: info?.height ?? tgt.h, title: input.coverBrand.title || whole.name, out: thumb, dir, signal: jc.signal })
              branded = true
            } catch (err) {
              if (jc.signal.aborted) throw err
              log.warn('branded cover failed; the plain cover is used', { err })
            }
          }
          if (!branded) await ffmpeg(fewThreads(['-ss', at, '-i', out, '-frames:v', '1', '-vf', 'scale=-2:360', '-q:v', '4', thumb]), { signal: jc.signal })
          const key = `${assetPrefix(row.workspaceId, assetRow.id)}/thumb.jpg`
          await ctx().storage.putFile(key, thumb, 'image/jpeg')
          await updateAsset(assetRow.id, { thumbKey: key })
        } catch (err) {
          log.warn('export thumbnail failed', { err })
        }
      const exportId = newId('ex')
      const captions = input.captions === 'sidecar' && !audioOnly ? await saveSidecar(whole, input, row.workspaceId, assetRow.id, dir) : false
      if (input.captions !== 'none' && !audioOnly) await saveLanguageFiles(whole, input, row.workspaceId, assetRow.id, dir).catch((err) => log.warn('caption language files failed', { err }))
      jc.check()
      const sizeBytes = assetRow.size
      const duration = info?.duration ?? prep.duration
      const result: ExportResult = { exportId, url: `/api/media/${assetRow.id}/source`, sizeBytes, duration, format: input.format, ...(captions ? { captionsUrl: captionsPath(exportId) } : {}), made: { ...how, ...(frozen ? { frozen } : {}) } }
      await saveExport(
        jc.job.id,
        jc.job.lockedBy,
        { id: exportId, projectId: row.id, workspaceId: row.workspaceId, assetId: assetRow.id, jobId: jc.job.id, name, resolution: audioOnly ? 'audio' : input.resolution, fps: input.fps, format: input.format, sizeBytes, duration, createdBy: jc.job.userId, createdAt: Date.now(), pieces: timePieces(whole), facts: audioOnly ? null : factsOf(project) },
        result,
      )
      await recordActivity({ workspaceId: row.workspaceId, projectId: row.id, actorId: jc.job.userId, kind: 'project.exported', data: { project: row.name, name, format: input.format, resolution: audioOnly ? undefined : input.resolution } })
      if (!audioOnly) await announceExport(row.id).catch((err) => log.warn('review not announced', { err }))
      jc.progress(1, 'Export ready')
      return result
    } catch (err) {
      // cancelled (or failed) after the file was stored: no export, and no video left in the library without one
      await ctx()
        .db.delete(assets)
        .where(eq(assets.id, assetRow.id))
        .catch((e) => log.warn('could not remove an unsaved export', { assetId: assetRow.id, err: e }))
      await ctx().storage.deletePrefix(assetPrefix(row.workspaceId, assetRow.id) + '/').catch(() => undefined)
      throw err
    }
  } finally {
    if (process.env.KEEP_RENDERS !== '1') fs.rm(dir, { recursive: true, force: true, maxRetries: 3 }, () => undefined)
  }
}

// ---------- export options: range, audio only, captions, cover, draft preview (E-5, E-23) ----------

/** What HyperFrames itself renders: an audio-only export renders a small video and keeps its sound. */
export type RenderFormat = 'mp4' | 'webm' | 'gif'

/** Short side of a draft preview, and of the picture rendered only for its sound. */
export const PREVIEW_SHORT = 360
const AUDIO_RENDER_SHORT = 144
/** Frame rate of a draft preview (fast, smooth enough to judge a transition), and of an audio-only render. */
const PREVIEW_FPS = 24
const AUDIO_RENDER_FPS = 10

/** Size with short side `short` (never above the project's), even dimensions. */
export function shortSideSize(w: number, h: number, short: number): { w: number; h: number } {
  const s = Math.min(1, short / Math.min(w, h))
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2)
  return { w: even(w * s), h: even(h * s) }
}

/** How the composition is rendered for a request: a full export at its size, a small fast draft, or just for the sound. */
export function renderPlan(p: Pick<Project, 'width' | 'height'>, input: ExportRequest): { size: { w: number; h: number }; fps: number; quality: ExportRequest['quality']; format: RenderFormat; soundOnly?: boolean } {
  if (input.preview) return { size: shortSideSize(p.width, p.height, PREVIEW_SHORT), fps: Math.min(PREVIEW_FPS, input.fps), quality: 'draft', format: 'mp4' }
  if (isAudioFormat(input.format)) return { size: shortSideSize(p.width, p.height, AUDIO_RENDER_SHORT), fps: AUDIO_RENDER_FPS, quality: 'draft', format: 'mp4', soundOnly: true }
  return { size: targetSize(p.width, p.height, input.resolution), fps: input.fps, quality: input.quality, format: input.format as RenderFormat }
}

/** The thumbnail's time: the cover picked (inside the file), else 1 s in or half way. */
/** The branded cover: the project's brand kit (else the space's), its logo when it has one, drawn by render/cover.ts. */
async function brandCover(workspaceId: string, projectBrand: Project['brand'], o: { frame: string; width: number; height: number; title: string; out: string; dir: string; signal: AbortSignal }) {
  const [{ getBrandKit }, { brandedCover }] = await Promise.all([import('../services/brand'), import('./cover')])
  const space = await getBrandKit(workspaceId, undefined, { fallback: true }).catch(() => null)
  const brand = { name: space?.name || projectBrand?.name || '', colors: projectBrand?.colors?.length ? projectBrand.colors : (space?.colors ?? []), fonts: projectBrand?.fonts ?? space?.fonts ?? { headline: 'Inter', body: 'Inter' } }
  const logoId = projectBrand?.logoAssetId ?? space?.logoAssetId
  let logo: string | undefined
  if (logoId) {
    const lr = (await ctx().db.select().from(assets).where(and(eq(assets.id, logoId), eq(assets.workspaceId, workspaceId))).limit(1))[0]
    if (lr && lr.status === 'ready') logo = await localSource(lr, o.dir).catch(() => undefined)
  }
  await brandedCover({ frame: o.frame, width: o.width, height: o.height, title: o.title, brand, logo, out: o.out, signal: o.signal })
}

export function coverTime(coverAt: number | undefined, duration: number): number {
  if (coverAt === undefined || !Number.isFinite(coverAt)) return Math.min(1, duration / 2)
  return Math.round(Math.max(0, Math.min(coverAt, duration - 0.05)) * 1000) / 1000
}

/** ffmpeg arguments that keep only the sound of `src`, `duration` long, as MP3 (192 kb/s) or 16-bit WAV. */
export function audioArgs(src: string, out: string, format: 'mp3' | 'wav', duration: number): string[] {
  const codec = format === 'mp3' ? ['-c:a', 'libmp3lame', '-b:a', '192k'] : ['-c:a', 'pcm_s16le']
  return ['-i', src, '-vn', '-map', '0:a:0', '-t', String(Math.round(duration * 1000) / 1000), ...codec, out]
}

/** The file the person downloads: the render itself, or its sound for an audio-only export. */
async function deliverable(render: string, format: ExportRequest['format'], dir: string, duration: number, signal?: AbortSignal): Promise<string> {
  if (!isAudioFormat(format)) return render
  const info = await probe(render, signal).catch(() => null)
  if (info && !info.hasAudio) throw new HttpError(400, 'invalid', 'There is no sound to export here: every clip is muted or silent')
  const out = path.join(dir, `audio.${format}`)
  await ffmpeg(audioArgs(render, out, format, duration), { signal })
  return out
}

export const captionsPath = (exportId: string) => `/api/exports/${exportId}/captions`

/** Every language's captions as files beside the export (step 11a), for the post kit; nothing when no track says its language. */
async function saveLanguageFiles(whole: Project, input: ExportRequest, workspaceId: string, assetId: string, dir: string): Promise<void> {
  const format = input.captionFormat ?? 'srt'
  const files = languageCaptions(projectForExport(whole, { range: input.range }), format)
  if (!files.length) return
  const saved: Array<{ language: string; key: string; format: 'srt' | 'vtt' }> = []
  for (const f of files) {
    const safe = f.language.replace(/[^A-Za-z0-9-]/g, '')
    const file = path.join(dir, `captions.${safe}.${format}`)
    fs.writeFileSync(file, f.text)
    const key = `${assetPrefix(workspaceId, assetId)}/captions.${safe}.${format}`
    await ctx().storage.putFile(key, file, format === 'srt' ? 'application/x-subrip' : 'text/vtt')
    saved.push({ language: safe, key, format })
  }
  await updateAsset(assetId, { meta: { captionLanguages: saved } })
}

/** Write the export's sidecar captions next to its file; false when the range has no caption lines. */
async function saveSidecar(whole: Project, input: ExportRequest, workspaceId: string, assetId: string, dir: string): Promise<boolean> {
  const format = input.captionFormat ?? 'srt'
  // from the same range of the edit, before the captions were left out of the picture
  const text = sidecarCaptions(projectForExport(whole, { range: input.range }), format, input.captionTrackId)
  if (!text.replace(/^WEBVTT\s*/, '').trim()) return false
  const file = path.join(dir, `captions.${format}`)
  fs.writeFileSync(file, text)
  const key = `${assetPrefix(workspaceId, assetId)}/captions.${format}`
  await ctx().storage.putFile(key, file, format === 'srt' ? 'application/x-subrip' : 'text/vtt')
  await updateAsset(assetId, { meta: { captions: { key, format } } })
  return true
}

/** Where a project's draft preview is kept: only the latest (each new draft replaces the one before). */
export const previewPrefix = (workspaceId: string, projectId: string) => `ws/${workspaceId}/previews/${projectId}/`
export const previewKey = (workspaceId: string, projectId: string, jobId: string) => `${previewPrefix(workspaceId, projectId)}${jobId}.mp4`

async function savePreview(jc: JobContext, row: { id: string; workspaceId: string }, file: string, duration: number): Promise<ExportPreviewResult> {
  jc.progress(0.97, 'Saving the draft')
  await ctx().storage.deletePrefix(previewPrefix(row.workspaceId, row.id)).catch(() => undefined)
  const { size } = await ctx().storage.putFile(previewKey(row.workspaceId, row.id, jc.job.id), file, 'video/mp4')
  jc.check()
  return { previewUrl: `/api/projects/${row.id}/previews/${jc.job.id}`, sizeBytes: size, duration }
}
