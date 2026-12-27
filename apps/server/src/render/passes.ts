// Faster exports (roadmap step 21): an MP4 made in parts instead of photographing every frame in a browser.
//
// core/passes.ts sorts the frames. Here they are made, side by side:
//   sound     HyperFrames mixes the whole timeline's sound, on a blank page (the same mix as before).
//   pictures  the browser draws each caption, title and graphic once, transparent, as PNGs.
//   full      the browser draws only the frames that need it (transitions, picture in picture, masks), as before.
//   pieces    ffmpeg makes everything else: the recording from its own file, coloured, with the pictures laid over.
// The pieces are encoded alike, joined without encoding again, and the sound is put under them.
//
// Joins must not show. HyperFrames reads a clip as JPEG frames and encodes JPEG screenshots, and that route moves
// colours by a level or two; so a piece takes it too: the recording goes through the same JPEG step and the same
// encoder settings (render/pieces.ts). `piecesMatch` checks this machine's own ffmpeg before the first export is made
// this way, and any failure on the way makes the export whole, as it always was.
import fs from 'node:fs'
import path from 'node:path'
import {
  colourCube,
  compilePictures,
  compileSound,
  compileStretches,
  exportPasses,
  projectDuration,
  STRETCH_LEAD,
  stretchProject,
  type ExportPasses,
  type ExportRequest,
  type PassPiece,
  type PictureRun,
  type Project,
  type Stretch,
} from '@producer/core'
import { CancelledError } from '../jobs/worker'
import { isBt601, toBt601Filters } from '../media/colour'
import { log } from '../log'
import { ffmpeg } from '../media/proc'
import { type AssetRow, localSource } from '../services/assets'
import { type PreparedRender, prepareRenderDir, renderComposition } from './export'
import { SOURCE_PREP } from './sources'
import { blankFrames, emptyPicture, pageStarts } from './blank'
import { keepPiece, pieceKey, prunePieces, takePiece } from './pieceCache'
import { blankPicture, countFrames, encoderArgs, pictureList, pieceCommands, piecesMatch, type PieceSource, runPiece } from './pieces'

/** Switched off, every export is made whole (tests compare the two; an operator can set EXPORT_PASSES=0). */
export const PASSES = { on: process.env.EXPORT_PASSES !== '0' }

/** The pictures' page shows one picture a frame; any rate does. */
const PICTURE_FPS = 30

export interface PassOptions {
  fps: number
  quality: ExportRequest['quality']
  size: { w: number; h: number }
  /** Chrome workers for the browser's parts. */
  workers: number
  /** Pieces made at once, and the threads each may use. */
  pieces: { slots: number; threads: number }
  useProxy?: boolean
  signal?: AbortSignal
  progress?: (f: number, m: string) => void
  render?: typeof renderComposition
  /** Told each time a part stood still and was stopped (step 41b). */
  stuck?: () => void
}

export interface PassResult {
  file: string
  duration: number
  frames: number
  /** Frames the browser drew whole, and pictures it drew once. */
  browserFrames: number
  pictures: number
  pieces: number
  /** Pieces taken from earlier exports instead of made again. */
  kept: number
  seconds: Record<string, number>
}

/** Rough cost of a frame made each way, against a browser frame's 1: only to decide, and to show progress. */
const COST = { full: 1, picture: 0.8, piece: 0.2, start: 40 }

/** Whether making the export in parts saves anything: every start of the browser costs about `COST.start` frames. */
export function worthParts(x: { frames: number; fullFrames: number; pictures: number }): boolean {
  const whole = COST.start + x.frames
  const parts = COST.start * (1 + (x.pictures ? 1 : 0) + (x.fullFrames ? 1 : 0)) + x.fullFrames + x.pictures * COST.picture + (x.frames - x.fullFrames) * COST.piece
  return parts < whole * 0.85
}

const counts = (p: ExportPasses) => ({ frames: p.frames, fullFrames: p.fullFrames, pictures: p.pictures.length })

/** Frames of a timeline this long, as HyperFrames counts them. */
export const frameCount = (duration: number, fps: number) => Math.max(1, Math.ceil(Math.round(duration * fps * 1000) / 1000))

/** At most `slots` at a time, in order; the first failure stops the rest from starting. */
async function pool<T>(items: T[], slots: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0
  let failed: unknown
  const lane = async () => {
    while (next < items.length && failed === undefined) await work(items[next++]).catch((err) => (failed ??= err ?? new Error('failed')))
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(slots, items.length)) }, lane))
  if (failed !== undefined) throw failed
}

/**
 * Render the project in parts into `dir`, or null when that isn't possible or wouldn't be quicker. Throws when a part
 * fails: the caller then makes the export whole.
 */
export async function renderInPasses(project: Project, workspaceId: string, dir: string, o: PassOptions): Promise<PassResult | null> {
  if (!PASSES.on) return null
  const duration = projectDuration(project)
  const frames = frameCount(duration, o.fps)
  const scale = o.size.w / project.width
  // a canvas stretched to the output's size: the browser's to draw
  if (Math.abs(project.height * scale - o.size.h) > 0.51) return null
  // a quick look first: most of what decides is known before any file is touched
  if (!worthParts(counts(exportPasses(project, o.fps, frames)))) return null
  if (!(await piecesMatch(dir, o.signal))) return null

  const t0 = Date.now()
  const seconds: Record<string, number> = {}
  const timed = async <T>(name: string, work: () => Promise<T>): Promise<T> => {
    const at = Date.now()
    try {
      return await work()
    } finally {
      seconds[name] = Math.round((Date.now() - at) / 100) / 10
    }
  }
  const render = o.render ?? renderComposition

  const downloads = new Map<string, Promise<string>>()
  const fetch = (row: AssetRow, key: string) => {
    let f = downloads.get(key)
    if (!f) downloads.set(key, (f = localSource(row, path.join(dir, 'sources'), key)))
    return f
  }

  // the sound, and every file as it is: the pieces read the same ones
  const soundDir = path.join(dir, 'sound')
  let sound: ReturnType<typeof compileSound>
  const prep = await timed('gather', () =>
    prepareRenderDir(project, workspaceId, soundDir, {
      useProxy: o.useProxy,
      quality: o.quality,
      signal: o.signal,
      progress: (f, m) => o.progress?.(f * 0.08, m),
      output: o.size,
      fps: o.fps,
      part: { page: (p, c) => (sound = compileSound(p, c))?.html ?? '', soundOnly: true, fetch },
    }),
  )
  const sources = new Map<string, PieceSource | null>()
  for (const t of prep.compiled.tracks) for (const i of t.items) if (i.type === 'video' && !sources.has(i.assetId)) sources.set(i.assetId, pieceSource(prep, i.assetId))
  const passes = exportPasses(prep.compiled, o.fps, frames, (id) => !!sources.get(id))
  if (!worthParts(counts(passes))) return null

  const stretches: Stretch[] = passes.pieces.filter((p) => p.kind === 'full').map((p) => ({ from: p.from, count: p.count }))
  const work = {
    sound: sound ? COST.start : 0,
    pictures: passes.pictures.length ? COST.start + passes.pictures.length * COST.picture : 0,
    full: passes.fullFrames ? COST.start + passes.fullFrames : 0,
    pieces: frames * COST.piece,
  }
  type Part = keyof typeof work
  const parts = Object.keys(work) as Part[]
  const all = parts.reduce((s, k) => s + work[k], 0)
  const done: Record<Part, number> = { sound: 0, pictures: 0, full: 0, pieces: 0 }
  const step = (k: Part, f: number) => {
    done[k] = Math.max(done[k], Math.min(1, f))
    o.progress?.(0.08 + (0.9 * parts.reduce((s, x) => s + done[x] * work[x], 0)) / all, 'Rendering')
  }

  // one part failing stops the others
  const ac = new AbortController()
  const onAbort = () => ac.abort()
  o.signal?.addEventListener('abort', onAbort, { once: true })
  if (o.signal?.aborted) ac.abort()
  const signal = ac.signal
  const piecesDir = path.join(dir, 'pieces')
  const picturesDir = path.join(piecesDir, 'pictures')
  fs.mkdirSync(picturesDir, { recursive: true })
  const fullFile = path.join(dir, 'full.mp4')
  const soundFile = path.join(dir, 'sound.mp4')
  const common = { useProxy: o.useProxy, quality: o.quality, signal, output: o.size, fps: o.fps }
  const share = (n: number) => Math.max(1, Math.min(o.workers, Math.floor(n / 30)))

  const mixSound = async () => {
    if (!sound) return
    // a silent timeline has no sound to lay under the picture: the join takes it only when it is there
    const mix = () => render(soundDir, soundFile, { fps: 1, quality: 'draft', format: 'mp4', workers: 1, signal, stuck: o.stuck, progress: (f) => step('sound', f), project: prep.project })
    // Chrome has failed to start here now and then (twice in a few dozen exports on a busy 4-core machine): the sound
    // is quick to make again, and the whole export slow
    await mix().catch(async (err: unknown) => {
      if (signal.aborted) throw err
      log.warn('the sound of an export in parts is made again', { err })
      return mix()
    })
    step('sound', 1)
  }
  // a picture the browser gave back empty is drawn once more (render/blank.ts), behind one nobody keeps; when that one
  // is empty too, there is nothing in it
  const redrawEmpty = async (images: Project, workers: number) => {
    const empty: number[] = []
    for (const i of pageStarts(passes.pictures.length, workers))
      if (passes.pictures[i].layers.some((l) => l.opacity > 0.02) && (await emptyPicture(path.join(picturesDir, `${i}.png`), signal))) empty.push(i)
    if (!empty.length) return
    log.warn('export: pictures came back empty and are drawn again', { pictures: empty, of: passes.pictures.length, workers })
    const at = path.join(dir, 'drawn-again')
    const list = [passes.pictures[empty[0]], ...empty.map((i) => passes.pictures[i])]
    await prepareRenderDir(images, workspaceId, at, { ...common, part: { page: (p, c) => compilePictures(p, list, PICTURE_FPS, c), fontsOf: project, fetch } })
    const out = path.join(dir, 'drawn-again-out')
    await render(at, out, { fps: PICTURE_FPS, quality: 'standard', format: 'png-sequence', workers: 1, signal, stuck: o.stuck })
    const files = fs.readdirSync(out).filter((f) => /^frame_\d+\.png$/.test(f)).sort()
    if (files.length !== list.length) throw new Error(`${files.length} pictures drawn of ${list.length}`)
    empty.forEach((i, k) => {
      fs.rmSync(path.join(picturesDir, `${i}.png`), { force: true })
      fs.renameSync(path.join(out, files[k + 1]), path.join(picturesDir, `${i}.png`))
    })
  }
  const drawPictures = async () => {
    const at = path.join(dir, 'drawn')
    const images = { ...project, tracks: project.tracks.map((t) => ({ ...t, items: t.items.filter((i) => i.type === 'image') })) } as Project
    await prepareRenderDir(images, workspaceId, at, { ...common, part: { page: (p, c) => compilePictures(p, passes.pictures, PICTURE_FPS, c), fontsOf: project, fetch } })
    const out = path.join(dir, 'drawn-out')
    await render(at, out, { fps: PICTURE_FPS, quality: 'standard', format: 'png-sequence', workers: share(passes.pictures.length), signal, stuck: o.stuck, progress: (f) => step('pictures', f) })
    const files = fs.readdirSync(out).filter((f) => /^frame_\d+\.png$/.test(f)).sort()
    if (files.length !== passes.pictures.length) throw new Error(`${files.length} pictures drawn of ${passes.pictures.length}`)
    files.forEach((f, i) => fs.renameSync(path.join(out, f), path.join(picturesDir, `${i}.png`)))
    await redrawEmpty(images, share(passes.pictures.length))
    step('pictures', 1)
  }
  const drawFull = async () => {
    const at = path.join(dir, 'full')
    const keep = new Set(stretches.flatMap((s) => stretchProject(project, s.from / o.fps, (s.from + s.count) / o.fps).tracks.flatMap((t) => t.items.map((i) => i.id))))
    const part = { ...project, tracks: project.tracks.filter((t) => t.kind !== 'audio').map((t) => ({ ...t, items: t.items.filter((i) => keep.has(i.id)) })) } as Project
    const ready = await prepareRenderDir(part, workspaceId, at, { ...common, part: { page: (p, c) => compileStretches(p, stretches, o.fps, c), fontsOf: project, fetch } })
    const workers = share(passes.fullFrames)
    // encoded once more as pieces: near perfect until then
    const draw = () => render(at, fullFile, { fps: o.fps, quality: o.quality, format: 'mp4', crf: o.quality === 'draft' ? 18 : 6, workers, signal, stuck: o.stuck, progress: (f) => step('full', f), project: ready.project })
    await draw()
    // the first page starts with frames nobody keeps; any other page's first may have come back empty (render/blank.ts)
    const starts = pageStarts(passes.fullFrames + STRETCH_LEAD, workers).filter((n) => n >= STRETCH_LEAD)
    const empty = await blankFrames(fullFile, starts, o.fps, signal)
    if (empty.length) {
      log.warn('export: the browser gave back an empty picture; its frames are drawn again', { frames: empty, of: passes.fullFrames, workers })
      fs.rmSync(fullFile, { force: true, maxRetries: 3 })
      await draw()
    }
    step('full', 1)
  }

  let made = 0
  let kept = 0
  const checkCount = async (i: number) => {
    const got = await countFrames(path.join(piecesDir, `piece-${i}.mp4`), signal)
    if (got !== passes.pieces[i].count) throw new Error(`piece ${i} (${passes.pieces[i].kind}) has ${got} frames of ${passes.pieces[i].count}`)
  }
  const looks = new Map<string, string>()
  const makePiece = async (i: number) => {
    const piece = passes.pieces[i]
    const out = `piece-${i}.mp4`
    if (piece.kind === 'full') {
      const first = STRETCH_LEAD + stretches.slice(0, stretches.findIndex((s) => s.from === piece.from)).reduce((s, x) => s + x.count, 0)
      const few = String(o.pieces.threads)
      const at = ['-threads', few, '-filter_threads', few, '-ss', ((first - 0.25) / o.fps).toFixed(6)]
      await runPiece({ write: [...at, '-i', fullFile, '-frames:v', String(piece.count), '-vf', 'setpts=PTS-STARTPTS', ...encoderArgs(o.quality, o.fps, o.pieces.threads), out] }, piecesDir, signal, { stuck: o.stuck })
    } else {
      const { lists, cubes } = pieceFiles(piece, i, o.fps, project, piecesDir, looks)
      const source = piece.kind === 'video' ? (sources.get(piece.assetId) ?? undefined) : undefined
      const plan = pieceCommands(piece, { fps: o.fps, scale, size: o.size, quality: o.quality, out, source, lists, cubes, threads: o.pieces.threads, background: project.background })
      const key = await pieceKey(plan, piecesDir, out)
      if (takePiece(key, path.join(piecesDir, out))) kept++
      else {
        await runPiece(plan, piecesDir, signal, { stuck: o.stuck })
        await checkCount(i)
        keepPiece(key, path.join(piecesDir, out))
      }
      made += piece.count
      step('pieces', made / frames)
      return
    }
    await checkCount(i)
    made += piece.count
    step('pieces', made / frames)
  }
  const make = (name: string, which: (p: PassPiece) => boolean) => {
    const list = passes.pieces.flatMap((p, i) => (which(p) ? [i] : []))
    return list.length ? timed(name, () => pool(list, o.pieces.slots, makePiece)) : Promise.resolve()
  }
  const drawn = (p: PassPiece) => p.kind === 'still' || (p.kind === 'video' && p.stages.some((s) => 'pictures' in s))

  try {
    const stop = (err: unknown): never => {
      ac.abort()
      throw err
    }
    if (passes.pictures.length) await blankPicture(path.join(picturesDir, 'none.png'), o.size, signal)
    const results = await Promise.allSettled([
      timed('sound', mixSound).catch(stop),
      (async () => {
        if (passes.pictures.length) await timed('pictures', drawPictures)
        const over = make('overlaid', drawn)
        if (stretches.length) await timed('full', drawFull)
        await over
        await make('full pieces', (p) => p.kind === 'full')
      })().catch(stop),
      make('footage', (p) => p.kind === 'video' && !drawn(p)).catch(stop),
    ])
    const bad = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected').map((r) => r.reason as unknown)
    // the others were stopped because of it: the one that isn't a cancel is the cause
    if (bad.length) throw bad.find((e) => !(e instanceof CancelledError)) ?? bad[0]
  } catch (err) {
    if (o.signal?.aborted) throw new CancelledError()
    throw err
  } finally {
    o.signal?.removeEventListener('abort', onAbort)
  }

  const list = path.join(piecesDir, 'pieces.txt')
  fs.writeFileSync(list, passes.pieces.map((_, i) => `file 'piece-${i}.mp4'`).join('\n') + '\n')
  const file = path.join(dir, 'render.mp4')
  const length = (frames / o.fps).toFixed(6)
  await timed('join', () =>
    ffmpeg(
      ['-f', 'concat', '-safe', '0', '-i', list, ...(sound ? ['-t', length, '-i', soundFile] : []), '-map', '0:v:0', ...(sound ? ['-map', '1:a:0?'] : []), '-c', 'copy', '-video_track_timescale', '90000', '-movflags', '+faststart', file],
      { signal: o.signal },
    ),
  )
  const got = await countFrames(file, o.signal)
  if (got !== frames) throw new Error(`the joined video has ${got} frames of ${frames}`)
  seconds.all = Math.round((Date.now() - t0) / 100) / 10
  prunePieces()
  return { file, duration, frames, browserFrames: passes.fullFrames, pictures: passes.pictures.length, pieces: passes.pieces.length, kept, seconds }
}

/** Write a piece's picture lists and colour tables; returns their names in `dir`. The same look over many cuts is one table. */
function pieceFiles(piece: Exclude<PassPiece, { kind: 'full' }>, i: number, fps: number, project: Project, dir: string, looks: Map<string, string>): { lists: string[]; cubes: string[] } {
  const lists: string[] = []
  const cubes: string[] = []
  const list = (runs: PictureRun[]) => {
    const name = `piece-${i}-${lists.length}.txt`
    fs.writeFileSync(path.join(dir, name), pictureList(runs, fps, (n) => `pictures/${n < 0 ? 'none' : n}.png`))
    lists.push(name)
  }
  if (piece.kind === 'still') list(piece.pictures)
  else
    for (const s of piece.stages) {
      if ('pictures' in s) list(s.pictures)
      else {
        const key = JSON.stringify(s.colour)
        let name = looks.get(key)
        if (!name) {
          looks.set(key, (name = `look-${looks.size}.cube`))
          fs.writeFileSync(path.join(dir, name), colourCube(s.colour, project.luts))
        }
        cubes.push(name)
      }
    }
  return { lists, cubes }
}

/** A clip's file as a piece reads it, or null when only the browser shows it right. */
function pieceSource(prep: PreparedRender, assetId: string): PieceSource | null {
  const rel = prep.assetPath(assetId)
  const read = prep.read.get(assetId.replace(/~\d+$/, ''))
  if (!rel || !read) return null
  const { info, matrix } = read
  // HDR is HyperFrames' to tone-map; a see-through copy shows what is under it
  if (info.kind !== 'video' || info.hdr || info.alpha) return null
  return { file: path.join(prep.dir, rel), colours: isBt601(matrix) || !SOURCE_PREP.colour ? [] : toBt601Filters(matrix, info.colorRange) }
}
