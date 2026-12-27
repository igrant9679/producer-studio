// One piece of an export made in parts (render/passes.ts): the ffmpeg commands that make it, and the check that this
// machine's ffmpeg makes it exactly as the browser's route would.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { colourCube, type ExportRequest, type PassPiece, type PictureRun } from '@producer/core'
import { childEnv } from '../child-env'
import { ctx } from '../context'
import { CancelledError } from '../jobs/worker'
import { log } from '../log'
import { fewThreads, killTree, run, runOk } from '../media/proc'
import { engineFfmpeg } from './export'

type Quality = ExportRequest['quality']
export type DrawnPiece = Exclude<PassPiece, { kind: 'full' }>

/** HyperFrames' own encoder settings for each quality (0.8: ENCODER_PRESETS and buildStreamingArgs). */
const ENCODER: Record<Quality, { preset: string; crf: number }> = {
  draft: { preset: 'ultrafast', crf: 28 },
  standard: { preset: 'medium', crf: 16 },
  high: { preset: 'slow', crf: 15 },
}

export function encoderArgs(quality: Quality, fps: number, threads?: number): string[] {
  const { preset, crf } = ENCODER[quality]
  const tune = preset === 'ultrafast' ? 'aq-mode=3' : 'aq-mode=3:aq-strength=0.8:deblock=1,1'
  return [
    '-r', String(fps), '-c:v', 'libx264', '-preset', preset, '-crf', String(crf), '-bf', '0',
    '-x264-params', `${tune}:colorprim=bt709:transfer=bt709:colormatrix=bt709`,
    ...(threads ? ['-threads', String(threads)] : []),
    '-colorspace:v', 'bt709', '-color_primaries:v', 'bt709', '-color_trc:v', 'bt709', '-color_range', 'tv',
    '-video_track_timescale', '90000', '-pix_fmt', 'yuv420p', '-an',
  ]
}

/** What a JPEG screenshot goes through on its way into the video. */
const FROM_JPEG = 'scale=in_range=pc:out_range=tv'
// Inside a piece the picture stays in the JPEG's own values (full range BT.601 YUV) as long as it can: through RGB and
// back moves saturated colours by half a level, where the browser's route doesn't. Only a colour change needs RGB.
const SWS = 'flags=accurate_rnd+full_chroma_int'
/** Full range YUV with a value for every pixel: what overlays are laid in. */
const TO_YUV = `scale=in_range=pc:out_range=pc:in_color_matrix=bt601:out_color_matrix=bt601:${SWS},format=yuv444p`
const TO_RGB = `scale=in_range=pc:in_color_matrix=bt601:${SWS},format=gbrp`
/** Back to a decoded JPEG: full range, BT.601, 4:2:0, and labelled so. */
const AS_JPEG = `scale=in_range=pc:out_range=pc:in_color_matrix=bt601:out_color_matrix=bt601:${SWS},format=yuvj420p,setparams=range=pc:colorspace=bt470bg`

// ---------- where the recording lies ----------

interface Rect {
  x: number
  y: number
  w: number
  h: number
}

const num = (v: number) => String(Math.round(v * 1e4) / 1e4)

/**
 * One value over a piece's frames as an ffmpeg expression of `in`: straight lines, as few as stay within `slack` of
 * every frame's value. (The browser itself rounds a zoom to a fifth of a pixel.)
 */
export function lineExpr(values: number[], slack: number): string {
  for (let s = slack; ; s *= 2) {
    const lines: Array<{ end: number; a: number; k: number }> = []
    for (let i = 0; i < values.length; ) {
      // the longest line from this frame that passes every one after it closely enough
      let lo = -Infinity
      let hi = Infinity
      let j = i + 1
      for (; j < values.length; j++) {
        const l = Math.max(lo, (values[j] - s - values[i]) / (j - i))
        const h = Math.min(hi, (values[j] + s - values[i]) / (j - i))
        if (l > h) break
        ;[lo, hi] = [l, h]
      }
      lines.push({ end: j, a: values[i], k: j === i + 1 ? 0 : (lo + hi) / 2 })
      i = j
    }
    // a command line has an end: a wilder movement is followed a little less closely
    if (lines.length > 40) continue
    let at = 0
    const parts = lines.map((l) => {
      const e = Math.abs(l.k) < 1e-9 ? num(l.a) : `${num(l.a)}+${l.k.toFixed(7)}*(in-${at})`
      at = l.end
      return { end: l.end, e }
    })
    return parts.reduceRight((rest, p, i) => (i === parts.length - 1 ? p.e : `if(lt(in,${p.end}),${p.e},${rest})`), '')
  }
}

/** The filters that put the recording's picture where the piece shows it, on an output `size` large. */
export function placeFilters(rects: Rect[], covers: boolean, fill: string, size: { w: number; h: number }): string[] {
  const whole = (v: number) => Math.abs(v - Math.round(v)) < 0.03
  const w1 = Math.round(Math.min(...rects.map((r) => r.w)))
  const h1 = Math.round(Math.min(...rects.map((r) => r.h)))
  const r = rects[0]
  const at = { x: Math.round(r.x), y: Math.round(r.y) }
  const scale = (w: number, h: number) => `scale=${w}:${h}:flags=bicubic:in_range=pc:out_range=pc,setsar=1`
  const yuv = (w: number, h: number) => `scale=${w}:${h}:flags=bicubic+accurate_rnd+full_chroma_int:in_range=pc:out_range=pc,format=yuv444p,setsar=1`
  if (!covers) return [scale(w1, h1), TO_RGB, `pad=${size.w}:${size.h}:${at.x}:${at.y}:color=${ffColour(fill)}`]
  if (rects.length === 1 && [r.x, r.y, r.w, r.h].every(whole)) {
    if (!at.x && !at.y && w1 === size.w && h1 === size.h) return [scale(w1, h1)]
    return [yuv(w1, h1), `crop=${size.w}:${size.h}:${-at.x}:${-at.y}`]
  }
  // between pixels, or moving: perspective reads the picture at any place, so a slow zoom doesn't shiver
  const W = Math.max(w1, size.w)
  const H = Math.max(h1, size.h)
  const line = (of: (q: Rect) => number) => `'${lineExpr(rects.map(of), 0.06)}'`
  const left = line((q) => (-q.x / q.w) * W)
  const right = line((q) => ((W - q.x) / q.w) * W)
  const top = line((q) => (-q.y / q.h) * H)
  const bottom = line((q) => ((H - q.y) / q.h) * H)
  return [
    yuv(W, H),
    `perspective=x0=${left}:y0=${top}:x1=${right}:y1=${top}:x2=${left}:y2=${bottom}:x3=${right}:y3=${bottom}:interpolation=cubic:sense=source:eval=${rects.length > 1 ? 'frame' : 'init'}`,
    `crop=${size.w}:${size.h}:0:0`,
  ]
}

/** A CSS colour as ffmpeg writes it. Only #rgb and #rrggbb: an export with any other is made whole. */
export function ffColour(css: string): string {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(css.trim())
  if (!m) throw new Error(`not a plain colour: ${css}`)
  return '0x' + (m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1])
}

// ---------- pieces ----------

/**
 * One layer of a piece's pictures, each for its frames, as a list ffmpeg plays. The first is half a frame short, so
 * every change comes half a frame early and no rounding can make it a frame late.
 */
export function pictureList(runs: PictureRun[], fps: number, file: (picture: number) => string): string {
  const entry = (n: number) => [`file '${file(n)}'`, 'option framerate 90000']
  const lines = ['ffconcat version 1.0']
  runs.forEach((r, i) => {
    const last = i === runs.length - 1
    // a picture file's clock counts 25 a second unless told otherwise: too coarse to change on the right frame
    lines.push(...entry(r.picture), `duration ${((r.frames - (i ? 0 : 0.5) + (last ? 2 : 0)) / fps).toFixed(6)}`)
  })
  // again, so the last one's time is kept
  lines.push(...entry(runs[runs.length - 1].picture))
  return lines.join('\n') + '\n'
}

export interface PieceSource {
  file: string
  /** Filters that bring its colours to what a JPEG of it is read as. */
  colours: string[]
}

export interface PiecePlan {
  /** ffmpeg that reads the recording and writes its frames as JPEGs (none for a piece without footage). */
  read?: string[]
  /** ffmpeg that takes them, draws the rest and writes the piece. */
  write: string[]
}

export interface PieceOptions {
  fps: number
  /** Output px for one canvas px. */
  scale: number
  size: { w: number; h: number }
  quality: Quality
  out: string
  source?: PieceSource
  /** Picture lists and colour tables, in the order the piece's stages use them. */
  lists: string[]
  cubes: string[]
  threads?: number
  background: string
}

/** The two ffmpeg commands of a piece, run in its folder (every other file is named from there). */
export function pieceCommands(piece: DrawnPiece, o: PieceOptions): PiecePlan {
  const inputs: string[] = []
  const graph: string[] = []
  let read: string[] | undefined
  let tail = '0:v'
  // footage nothing touches stays a decoded JPEG; anything else becomes one again at the end
  let space: 'jpeg' | 'yuv' | 'rgb' = 'rgb'
  let n = 1
  // each reader and the filters size themselves for every core they can see (48 on the live site) unless told
  const one = ['-threads', '1']
  const overlay = (list: string) => {
    inputs.push(...one, '-f', 'concat', '-safe', '0', '-i', list)
    graph.push(
      `[${tail}]${space === 'yuv' ? 'null' : TO_YUV}[b${n}]`,
      `[${n}:v]scale=out_range=pc:out_color_matrix=bt601:${SWS},format=yuva444p[p${n}]`,
      `[b${n}][p${n}]overlay=format=yuv444:eof_action=repeat[o${n}]`,
    )
    tail = `o${n++}`
    space = 'yuv'
  }
  if (piece.kind === 'video') {
    const s = o.source
    if (!s) throw new Error('a piece of footage without its file')
    // the frames HyperFrames would extract: from the same place, at the export's rate, at the same JPEG quality
    // (from a frame early, dropped on the other side once ffmpeg's writer has had its say: PassPiece.before)
    const from = piece.at - piece.before / o.fps
    const count = piece.count + piece.before
    read = [
      ...(o.threads ? ['-threads', String(o.threads), '-filter_threads', String(o.threads)] : []), ...(from > 0 ? ['-ss', from.toFixed(6)] : []), '-i', s.file, '-map', '0:v:0', '-an',
      '-vf', [...s.colours, `fps=${o.fps}`, `tpad=stop_mode=clone:stop=${count}`].join(','),
      '-frames:v', String(count), '-q:v', '2', '-c:v', 'mjpeg', ...(o.threads ? ['-threads', String(o.threads)] : []), '-f', 'image2pipe', '-',
    ]
    inputs.push(...one, '-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(o.fps), '-i', '-')
    const rects = piece.rects.map((r) => ({ x: r.x * o.scale, y: r.y * o.scale, w: r.w * o.scale, h: r.h * o.scale }))
    const place = placeFilters(rects, piece.covers, piece.fill, o.size)
    graph.push(`[0:v]${piece.before ? `trim=start_frame=${piece.before},setpts=PTS-STARTPTS,` : ''}${place.join(',')}[v]`)
    tail = 'v'
    space = !piece.covers ? 'rgb' : place.length > 1 ? 'yuv' : 'jpeg'
    let cube = 0
    let list = 0
    for (const stage of piece.stages) {
      if ('colour' in stage) {
        graph.push(`[${tail}]${space === 'rgb' ? '' : `${TO_RGB},`}lut3d=file=${o.cubes[cube++]}:interp=tetrahedral[c${cube}]`)
        tail = `c${cube}`
        space = 'rgb'
      } else overlay(o.lists[list++])
    }
  } else {
    inputs.push('-f', 'lavfi', '-i', `color=c=${ffColour(o.background)}:s=${o.size.w}x${o.size.h}:r=${o.fps}:d=${((piece.count + 2) / o.fps).toFixed(4)},format=gbrp`)
    overlay(o.lists[0])
  }
  graph.push(`[${tail}]${space === 'jpeg' ? '' : `${AS_JPEG},`}${FROM_JPEG}[out]`)
  return { read, write: [...(o.threads ? ['-filter_complex_threads', String(o.threads)] : []), ...inputs, '-filter_complex', graph.join(';'), '-map', '[out]', '-frames:v', String(piece.count), ...encoderArgs(o.quality, o.fps, o.threads), o.out] }
}

/**
 * How long a piece may go without another frame before its ffmpeg counts as stuck, and how often it is tried. On the live
 * site an ffmpeg putting pictures together now and then never ended (23 and 25 Dec 2026: five exports of eighteen), and
 * nothing watched it: the export stood still until the 20 minutes a job is allowed.
 */
export const PIECE_QUIET_MS = 60_000
const PIECE_TRIES = 2

/** Run a piece, once more when its ffmpeg gets stuck. */
export async function runPiece(plan: PiecePlan, dir: string, signal?: AbortSignal, o: { quietMs?: number; stuck?: () => void } = {}): Promise<void> {
  for (let n = 1; ; n++) {
    const ac = new AbortController()
    const stop = () => ac.abort()
    signal?.addEventListener('abort', stop, { once: true })
    if (signal?.aborted) stop()
    let frame = ''
    let moved = Date.now()
    let stuck = false
    let rest = ''
    // ffmpeg goes on reporting while it stands still: only another frame counts
    const report = (s: string) => {
      const lines = (rest + s).split('\n')
      rest = lines.pop()!
      for (const l of lines) {
        const f = /^frame=\s*(\d+)/.exec(l)?.[1]
        if (f === undefined || f === frame) continue
        frame = f
        moved = Date.now()
      }
    }
    const quietMs = o.quietMs ?? PIECE_QUIET_MS
    const timer = setInterval(() => {
      if (Date.now() - moved < quietMs) return
      stuck = true
      stop()
    }, Math.min(5000, quietMs / 4))
    try {
      return await runOnce(plan, dir, ac.signal, report)
    } catch (err) {
      if (!stuck || signal?.aborted) throw err
      log.warn('export: the ffmpeg of a piece stood still and was stopped', { try: n, of: PIECE_TRIES, piece: plan.write.at(-1), frame: Number(frame || 0) })
      o.stuck?.()
      if (n >= PIECE_TRIES) throw new Error(`ffmpeg stood still at frame ${frame || 0} of a piece, ${PIECE_TRIES} times`)
    } finally {
      clearInterval(timer)
      signal?.removeEventListener('abort', stop)
    }
  }
}

/** One ffmpeg, or one reading into another; `report` hears the writer's progress. */
async function runOnce(plan: PiecePlan, dir: string, signal: AbortSignal, report: (s: string) => void): Promise<void> {
  const base = ['-hide_banner', '-loglevel', 'error', '-y']
  const progress = ['-progress', 'pipe:1', '-nostats']
  if (!plan.read) {
    await runOk(engineFfmpeg(), [...base, '-nostdin', ...progress, ...plan.write], { cwd: dir, signal, onStdout: report }, 'ffmpeg')
    return
  }
  if (signal?.aborted) throw new CancelledError()
  await new Promise<void>((resolve, reject) => {
    const opts = { cwd: dir, env: childEnv(process.env), windowsHide: true, detached: process.platform !== 'win32' } as const
    const from = spawn(engineFfmpeg(), [...base, '-nostdin', ...plan.read!], { ...opts, stdio: ['ignore', 'pipe', 'pipe'] })
    const to = spawn(engineFfmpeg(), [...base, ...progress, ...plan.write], { ...opts, stdio: ['pipe', 'pipe', 'pipe'] })
    const said = ['', '']
    const codes: Array<number | undefined> = [undefined, undefined]
    let failed: unknown
    const stop = () => {
      killTree(from.pid)
      killTree(to.pid)
    }
    const end = () => {
      if (codes[0] === undefined || codes[1] === undefined) return
      signal?.removeEventListener('abort', stop)
      if (signal?.aborted) reject(new CancelledError())
      else if (failed) reject(failed as Error)
      // the writer had all it needed; a reader that died early shows as missing frames, which the caller counts
      else if (codes[1] === 0) resolve()
      else reject(new Error(`ffmpeg failed (exit ${codes[0]}/${codes[1]}): ${`${said[0].slice(-400)} | ${said[1].slice(-700)}`.replace(/\s+/g, ' ')}`))
    }
    signal?.addEventListener('abort', stop, { once: true })
    from.stdout.pipe(to.stdin)
    // either side may go first
    to.stdin.on('error', () => undefined)
    from.stdout.on('error', () => undefined)
    to.stdout.on('data', (b: Buffer) => report(b.toString()))
    from.stderr.on('data', (b: Buffer) => (said[0] = (said[0] + b.toString()).slice(-2000)))
    to.stderr.on('data', (b: Buffer) => (said[1] = (said[1] + b.toString()).slice(-2000)))
    ;[from, to].forEach((c, i) => {
      c.on('error', (err) => {
        failed ??= err
        codes[i] ??= -1
        stop()
        end()
      })
      c.on('close', (code) => {
        codes[i] ??= code ?? -1
        if (i === 1 && codes[0] === undefined) killTree(from.pid)
        end()
      })
    })
  })
}

/** The engine's ffmpeg, as media/proc's `ffmpeg` runs the server's. */
function engineRun(args: string[], opts: Parameters<typeof run>[2] = {}) {
  return runOk(engineFfmpeg(), ['-hide_banner', '-nostdin', '-y', ...args], opts, 'ffmpeg')
}

/** Frames in a file's picture, counted from its packets (nothing is decoded). */
export async function countFrames(file: string, signal?: AbortSignal): Promise<number> {
  const r = await runOk(ctx().config.ffprobePath, ['-v', 'error', '-select_streams', 'v:0', '-count_packets', '-show_entries', 'stream=nb_read_packets', '-of', 'csv=p=0', file], { signal }, 'ffprobe')
  return Number(r.stdout.trim().split(/\D/)[0])
}

/** A picture with nothing on it, the size of the others: ffmpeg starts its filters again when a size changes. */
export async function blankPicture(file: string, size: { w: number; h: number }, signal?: AbortSignal): Promise<void> {
  await engineRun(fewThreads(['-f', 'lavfi', '-i', `color=c=black@0:s=${size.w}x${size.h}:r=1:d=1,format=rgba`, '-frames:v', '1', file], 1), { signal })
}

// ---------- does this ffmpeg do it right ----------

let checked: Promise<boolean> | undefined

/** Whether pieces made by this machine's ffmpeg come out as they should: asked once, answered for good. */
export function piecesMatch(dir: string, signal?: AbortSignal): Promise<boolean> {
  checked ??= checkPieces(path.join(dir, 'check')).then(
    (said) => {
      if (said) log.warn('exports are made whole here: ffmpeg does not make pieces as expected', { said })
      return !said
    },
    (err) => {
      log.warn('exports are made whole here: the check of ffmpeg failed', { err })
      return false
    },
  )
  return checked.then((ok) => {
    if (signal?.aborted) throw new CancelledError()
    return ok
  })
}

/**
 * Make a tiny piece twice, plainly and through everything a piece can go through (a colour table that changes
 * nothing, a placing between pixels that moves nothing, a white picture over frames 5 to 7), and compare. Undefined
 * when they agree; otherwise what didn't.
 */
export async function checkPieces(dir: string): Promise<string | undefined> {
  const size = { w: 320, h: 180 }
  const fps = 30
  const count = 12
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })
  try {
    await engineRun(fewThreads(['-f', 'lavfi', '-i', `testsrc2=s=320x180:r=${fps}:d=1`, '-frames:v', '24', '-vf', 'gblur=sigma=4,format=yuv420p', '-c:v', 'libx264', '-crf', '8', '-colorspace', 'smpte170m', path.join(dir, 'in.mp4')]))
    await engineRun(fewThreads(['-f', 'lavfi', '-i', 'color=c=white:s=320x180:r=1:d=1,format=rgba', '-frames:v', '1', path.join(dir, 'white.png')], 1))
    await blankPicture(path.join(dir, 'none.png'), size)
    fs.writeFileSync(path.join(dir, 'same.cube'), colourCube({ css: '', mix: 1 }, undefined, 17))
    const runs = [{ picture: -1, frames: 5 }, { picture: 1, frames: 3 }, { picture: -1, frames: 4 }]
    fs.writeFileSync(path.join(dir, 'list.txt'), pictureList(runs, fps, (n) => (n < 0 ? 'none.png' : 'white.png')))
    const rect = { x: 0, y: 0, w: 320, h: 180 }
    const base = { kind: 'video' as const, from: 0, count, itemId: 'i', assetId: 'a', at: 0.2, before: 1, covers: true, fill: '#000000' }
    const o = { fps, scale: 1, size, quality: 'standard' as const, source: { file: path.join(dir, 'in.mp4'), colours: [] }, threads: 2, background: '#000000' }
    await runPiece(pieceCommands({ ...base, rects: [rect], stages: [] }, { ...o, out: 'plain.mp4', lists: [], cubes: [] }), dir)
    const moved = Array.from({ length: count }, (_, i) => ({ ...rect, x: i === count - 1 ? -0.04 : 0 }))
    await runPiece(pieceCommands({ ...base, rects: moved, stages: [{ pictures: runs }] }, { ...o, out: 'over.mp4', lists: ['list.txt'], cubes: [] }), dir)
    await runPiece(pieceCommands({ ...base, rects: [rect], stages: [{ colour: { css: '', mix: 1 } }] }, { ...o, out: 'look.mp4', lists: [], cubes: ['same.cube'] }), dir)
    const [a, b, c] = await Promise.all(['plain.mp4', 'over.mp4', 'look.mp4'].map((f) => planes(path.join(dir, f), size)))
    if ([a, b, c].some((x) => x.length !== count)) return `${a.length}, ${b.length} and ${c.length} frames of ${count}`
    const apart = (x: Plane, y: Plane, most: number) => {
      const d = [y.y - x.y, y.u - x.u, y.v - x.v]
      return d.some((v) => Math.abs(v) > most) ? d.map((v) => v.toFixed(2)).join(', ') : undefined
    }
    for (let i = 0; i < count; i++) {
      const white = i >= 5 && i < 8
      if (white !== b[i].y > 225) return `the picture ${white ? 'is missing from' : 'shows on'} frame ${i}`
      const over = white ? undefined : apart(a[i], b[i], 0.3)
      if (over) return `frame ${i} with nothing over it differs by ${over}`
      const look = apart(a[i], c[i], 1)
      if (look) return `frame ${i} under a colour change that changes nothing differs by ${look}`
    }
    return undefined
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

/** The mean brightness and colour of every frame. */
interface Plane {
  y: number
  u: number
  v: number
}

async function planes(file: string, size: { w: number; h: number }): Promise<Plane[]> {
  const bytes: Buffer[] = []
  await engineRun(['-loglevel', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'yuv420p', '-'], { onStdoutData: (b) => void bytes.push(b) })
  const all = Buffer.concat(bytes)
  const y = size.w * size.h
  const c = y / 4
  const mean = (from: number, n: number) => {
    let s = 0
    for (let i = from; i < from + n; i++) s += all[i]
    return s / n
  }
  return Array.from({ length: Math.floor(all.length / (y + 2 * c)) }, (_, i) => {
    const at = i * (y + 2 * c)
    return { y: mean(at, y), u: mean(at + y, c), v: mean(at + y + c, c) }
  })
}
