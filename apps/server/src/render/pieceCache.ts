// Pieces of exports made in parts, kept between exports (roadmap step 21): after a small edit only the pieces it
// touched are made again. A piece is known by everything that decides its pixels: the commands that make it, with
// each file they read named by what is in it, and the ffmpeg that runs them. Nothing about the project or the space
// is in the name, so a piece is never handed to an export it doesn't belong to unless its pixels are the same.
//
// Kept in DATA_DIR/cache/export-pieces, at most EXPORT_PIECE_CACHE_GB (default 4; 0 = off), each for at most a week
// since it was last used.
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { ctx } from '../context'
import { log } from '../log'
import { run } from '../media/proc'
import { engineFfmpeg } from './export'
import type { PiecePlan } from './pieces'

/** Bump when anything about how a piece is made changes outside its commands. */
const VERSION = 1
const WEEK = 7 * 86_400_000

export function pieceCacheDir(): string {
  return path.join(ctx().config.dataDir, 'cache', 'export-pieces')
}

function limitBytes(): number {
  const gb = Number(process.env.EXPORT_PIECE_CACHE_GB ?? 4)
  return Number.isFinite(gb) && gb > 0 ? gb * 2 ** 30 : 0
}

let version: Promise<string> | undefined
/** The first line of `ffmpeg -version`: a new ffmpeg may make other pixels. */
function ffmpegVersion(): Promise<string> {
  version ??= run(engineFfmpeg(), ['-hide_banner', '-version']).then((r) => r.stdout.split(/\r?\n/)[0] ?? '', () => 'unknown')
  return version
}

const sums = new Map<string, string>()
/**
 * What is in a file, cheaply: its size and the hash of its first, middle and last megabyte. A recording is large and
 * read once by the piece anyway; a copy of it made for this export (trimmed, converted) is made the same way each time.
 */
export function fileSum(file: string): string {
  const st = fs.statSync(file)
  const known = sums.get(file)
  const stamp = `${st.size}:${st.mtimeMs}`
  if (known?.startsWith(stamp + '=')) return known.slice(stamp.length + 1)
  const h = createHash('sha256').update(String(st.size))
  const fd = fs.openSync(file, 'r')
  try {
    const chunk = Buffer.alloc(Math.min(2 ** 20, st.size))
    for (const at of [0, Math.floor(st.size / 2), Math.max(0, st.size - chunk.length)]) {
      const n = fs.readSync(fd, chunk, 0, chunk.length, at)
      h.update(chunk.subarray(0, n))
    }
  } finally {
    fs.closeSync(fd)
  }
  const sum = h.digest('hex')
  sums.set(file, `${stamp}=${sum}`)
  return sum
}

/**
 * A piece's name in the cache, or undefined when it isn't kept. Every argument that is a file the commands read is
 * named by its contents (a picture list by its pictures' contents); the output's own name is left out.
 */
export async function pieceKey(plan: PiecePlan, dir: string, out: string): Promise<string | undefined> {
  if (!limitBytes()) return undefined
  const named = (arg: string): string => {
    if (arg === out || arg === '-' || arg.startsWith('-')) return arg === out ? '<out>' : arg
    const file = path.isAbsolute(arg) ? arg : path.join(dir, arg)
    if (!/\.(mp4|mov|mkv|webm|m4v|txt|cube|png)$/i.test(arg) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return arg
    if (/\.txt$/i.test(arg)) {
      // a picture list: its lines, with each picture named by what it shows
      const lines = fs.readFileSync(file, 'utf8').replace(/file '([^']+)'/g, (_, f: string) => `file '${fileSum(path.join(path.dirname(file), f))}'`)
      return `list:${createHash('sha256').update(lines).digest('hex')}`
    }
    return `file:${fileSum(file)}`
  }
  const what = JSON.stringify({ v: VERSION, ffmpeg: await ffmpegVersion(), read: plan.read?.map(named), write: plan.write.map(named) })
  return createHash('sha256').update(what).digest('hex')
}

/** Put the kept piece at `to`; false when there is none. */
export function takePiece(key: string | undefined, to: string): boolean {
  if (!key) return false
  const from = path.join(pieceCacheDir(), `${key}.mp4`)
  try {
    fs.copyFileSync(from, to)
    const now = new Date()
    fs.utimesSync(from, now, now)
    return true
  } catch {
    return false
  }
}

/** Keep a piece just made. A failure to keep it is only a slower export next time. */
export function keepPiece(key: string | undefined, file: string): void {
  if (!key) return
  try {
    const dir = pieceCacheDir()
    fs.mkdirSync(dir, { recursive: true })
    const tmp = path.join(dir, `${key}.${process.pid}.${Math.random().toString(36).slice(2)}.part`)
    fs.copyFileSync(file, tmp)
    fs.renameSync(tmp, path.join(dir, `${key}.mp4`))
  } catch (err) {
    log.warn('a piece of an export could not be kept', { err })
  }
}

/** Remove pieces unused for a week, then the least recently used until the cache is within its size. */
export function prunePieces(now = Date.now()): { removed: number; bytes: number } {
  const dir = pieceCacheDir()
  const limit = limitBytes()
  let entries: Array<{ file: string; size: number; used: number }> = []
  try {
    entries = fs.readdirSync(dir).flatMap((name) => {
      const file = path.join(dir, name)
      try {
        const st = fs.statSync(file)
        // a half-written piece older than an hour was left by a process that stopped
        if (name.endsWith('.part')) return now - st.mtimeMs > 3_600_000 ? [{ file, size: st.size, used: 0 }] : []
        return name.endsWith('.mp4') ? [{ file, size: st.size, used: st.mtimeMs }] : []
      } catch {
        return []
      }
    })
  } catch {
    return { removed: 0, bytes: 0 }
  }
  entries.sort((a, b) => a.used - b.used)
  let bytes = entries.reduce((s, e) => s + e.size, 0)
  let removed = 0
  for (const e of entries) {
    if (e.used > now - WEEK && bytes <= limit) break
    try {
      fs.rmSync(e.file, { force: true })
      bytes -= e.size
      removed++
    } catch {
      // in use on Windows: next time
    }
  }
  return { removed, bytes }
}
