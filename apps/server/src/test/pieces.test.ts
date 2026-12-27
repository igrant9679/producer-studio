// Faster exports (roadmap step 21): the ffmpeg side of an export made in parts. The comparison with a whole export
// on real recordings is in docs/server-status.md → "Faster exports"; here, the parts each piece is built from, and
// the check a server makes of its own ffmpeg before it makes exports this way.
import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fewThreads, ffmpeg } from '../media/proc'
import { frameCount, worthParts } from '../render/passes'
import { checkPieces, countFrames, encoderArgs, ffColour, lineExpr, pictureList, pieceCommands, placeFilters, runPiece } from '../render/pieces'
import { fileSum, keepPiece, pieceCacheDir, pieceKey, prunePieces, takePiece } from '../render/pieceCache'
import { setup } from './helpers'

/** The value of a lineExpr at frame `n`, worked out the way ffmpeg would. */
function evalLine(expr: string, n: number): number {
  const m = /^if\(lt\(in,(\d+)\),/.exec(expr)
  if (!m) return Function('n', `return ${expr.replace(/\bin\b/g, 'n')}`)(n) as number
  // the first line, up to the comma at this level; the rest, up to the closing bracket
  let depth = 0
  let i = m[0].length
  for (; i < expr.length; i++) {
    if (expr[i] === '(') depth++
    else if (expr[i] === ')') depth--
    else if (expr[i] === ',' && depth === 0) break
  }
  return n < Number(m[1]) ? evalLine(expr.slice(m[0].length, i), n) : evalLine(expr.slice(i + 1, -1), n)
}

describe('the parts of a piece', () => {
  it('follows a moving value with a few straight lines, never further off than asked', () => {
    // a slow zoom that eases in and out: what a punch-in does
    const values = Array.from({ length: 120 }, (_, i) => -100 * (0.5 - 0.5 * Math.cos((Math.PI * i) / 119)))
    const expr = lineExpr(values, 0.06)
    expect((expr.match(/if\(/g) ?? []).length).toBeLessThan(40)
    for (let n = 0; n < values.length; n++) expect(Math.abs(evalLine(expr, n) - values[n])).toBeLessThanOrEqual(0.0601)
    // still: one number
    expect(lineExpr([5, 5, 5, 5], 0.06)).toBe('5')
  })

  it('lists each picture for its frames, every change half a frame early and the last one kept', () => {
    const list = pictureList([{ picture: -1, frames: 5 }, { picture: 3, frames: 10 }], 30, (n) => (n < 0 ? 'none.png' : `${n}.png`))
    expect(list.split('\n').filter(Boolean)).toEqual([
      'ffconcat version 1.0',
      "file 'none.png'",
      'option framerate 90000',
      `duration ${(4.5 / 30).toFixed(6)}`,
      "file '3.png'",
      'option framerate 90000',
      `duration ${(12 / 30).toFixed(6)}`,
      "file '3.png'",
      'option framerate 90000',
    ])
  })

  it('places the recording: a straight scale when it fills the frame, a crop at whole pixels, a perspective between them', () => {
    const size = { w: 1920, h: 1080 }
    expect(placeFilters([{ x: 0, y: 0, w: 1920, h: 1080 }], true, '#000', size)).toHaveLength(1)
    const crop = placeFilters([{ x: -96, y: -54, w: 2112, h: 1188 }], true, '#000', size)
    expect(crop.at(-1)).toBe('crop=1920:1080:96:54')
    const moving = placeFilters([{ x: 0, y: 0, w: 1920, h: 1080 }, { x: -0.5, y: -0.25, w: 1921, h: 1080.5 }], true, '#000', size)
    expect(moving.some((f) => f.startsWith('perspective=') && f.includes('eval=frame'))).toBe(true)
    const small = placeFilters([{ x: 240, y: 0, w: 1440, h: 1080 }], false, '#102030', size)
    expect(small.at(-1)).toBe('pad=1920:1080:240:0:color=0x102030')
    expect(ffColour('#abc')).toBe('0xaabbcc')
    expect(() => ffColour('rgba(0,0,0,0.5)')).toThrow()
  })

  it('encodes as HyperFrames does, so pieces join without encoding again', () => {
    const a = encoderArgs('standard', 30, 2).join(' ')
    expect(a).toContain('-preset medium -crf 16 -bf 0')
    expect(a).toContain('aq-mode=3:aq-strength=0.8:deblock=1,1:colorprim=bt709:transfer=bt709:colormatrix=bt709')
    expect(a).toContain('-video_track_timescale 90000 -pix_fmt yuv420p')
    expect(encoderArgs('draft', 30).join(' ')).toContain('-preset ultrafast -crf 28 -bf 0 -x264-params aq-mode=3:colorprim')
  })

  it('makes parts only when that saves time, and counts frames as HyperFrames does', () => {
    expect(worthParts({ frames: 900, fullFrames: 0, pictures: 10 })).toBe(true)
    expect(worthParts({ frames: 900, fullFrames: 850, pictures: 10 })).toBe(false)
    expect(worthParts({ frames: 30, fullFrames: 0, pictures: 30 })).toBe(false)
    expect(frameCount(10, 30)).toBe(300)
    expect(frameCount(10.01, 30)).toBe(301)
  })
})

describe('pieces made by this machine’s ffmpeg', () => {
  let dir: string
  beforeAll(async () => {
    await setup()
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-pieces-'))
  })

  it('come out as the browser’s route would: the check a server makes before its first export in parts', async () => {
    expect(await checkPieces(path.join(dir, 'check'))).toBeUndefined()
  }, 120_000)

  it('a piece of footage has exactly its frames, from the right place in the file', async () => {
    // a counter: frame n of the file is n/30 seconds in, its brightness grows with n
    const file = path.join(dir, 'ramp.mp4')
    await ffmpeg(['-f', 'lavfi', '-i', 'color=c=black:s=320x180:r=30:d=4', '-vf', "geq=lum='N*4':cb=128:cr=128,format=yuv420p", '-frames:v', '60', '-c:v', 'libx264', '-crf', '4', '-g', '15', file])
    const piece = { kind: 'video' as const, from: 0, count: 20, itemId: 'i', assetId: 'a', at: 1, before: 1, covers: true, fill: '#000000', rects: [{ x: 0, y: 0, w: 320, h: 180 }], stages: [] }
    await runPiece(pieceCommands(piece, { fps: 30, scale: 1, size: { w: 320, h: 180 }, quality: 'standard', out: 'piece.mp4', source: { file, colours: [] }, lists: [], cubes: [], background: '#000000' }), dir)
    const out = path.join(dir, 'piece.mp4')
    expect(await countFrames(out)).toBe(20)
    // its first frame is the file's 30th (1 s in): brightness 120 in full range, 119 or so once limited
    const bytes: Buffer[] = []
    await ffmpeg(['-i', out, '-frames:v', '1', '-vf', 'crop=8:8:156:86,scale=in_range=tv:out_range=pc,format=gray', '-f', 'rawvideo', '-'], { onStdoutData: (b) => void bytes.push(b) })
    const mean = [...Buffer.concat(bytes)].reduce((s, v) => s + v, 0) / 64
    expect(Math.abs(mean - 120)).toBeLessThan(6)
  }, 120_000)
})

describe('an ffmpeg that stands still', () => {
  const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ps-still-'))
  // twenty pictures, then nothing, with the line left open: ffmpeg waits for ever, and goes on reporting its last frame
  let server: http.Server
  let still: string[] = []
  beforeAll(async () => {
    await setup()
    const some = path.join(dir(), 'some.mjpeg')
    await ffmpeg(['-f', 'lavfi', '-i', 'color=c=black:s=64x64:r=30', '-frames:v', '20', some])
    server = http.createServer((_, res) => void res.write(fs.readFileSync(some)))
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    still = ['-f', 'mjpeg', '-framerate', '30', '-i', `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, ...out]
  }, 120_000)
  afterAll(() => {
    server?.closeAllConnections()
    server?.close()
  })
  const input = ['-f', 'lavfi', '-i', 'color=c=black:s=64x64:r=30:d=2']
  const out = [...encoderArgs('draft', 30, 2), 'out.mp4']
  const good = [...input, ...out]

  it('is stopped and the piece made again', async () => {
    const d = dir()
    let stood = 0
    let runs = 0
    await runPiece({ get write() { return runs++ ? good : still } }, d, undefined, { quietMs: 2000, stuck: () => void stood++ })
    expect(await countFrames(path.join(d, 'out.mp4'))).toBe(60)
    expect(stood).toBe(1)
  }, 60_000)

  it('is given up on the second time, so the export is made whole', async () => {
    await expect(runPiece({ write: still }, dir(), undefined, { quietMs: 1500 })).rejects.toThrow(/stood still at frame \d+ of a piece, 2 times/)
  }, 60_000)

  it('is watched the same when it reads footage from another', async () => {
    const read = [...input, '-frames:v', '60', '-c:v', 'mjpeg', '-f', 'image2pipe', '-']
    const from = ['-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', '30', '-i', '-']
    const d = dir()
    await runPiece({ read, write: [...from, ...out] }, d, undefined, { quietMs: 5000 })
    expect(await countFrames(path.join(d, 'out.mp4'))).toBe(60)
    await expect(runPiece({ read, write: still }, d, undefined, { quietMs: 1500 })).rejects.toThrow(/stood still/)
  }, 60_000)

  it('is left alone while it gets on, however slowly', async () => {
    const d = dir()
    // sixty frames over some five seconds, a frame or two at a time
    await runPiece({ write: ['-readrate', '0.3', ...input, ...out] }, d, undefined, { quietMs: 2500 })
    expect(await countFrames(path.join(d, 'out.mp4'))).toBe(60)
  }, 60_000)

  it('a cancel ends it at once, and it isn’t tried again', async () => {
    const ac = new AbortController()
    setTimeout(() => ac.abort(), 700)
    await expect(runPiece({ write: still }, dir(), ac.signal, { quietMs: 30_000 })).rejects.toThrow(/cancel/i)
  }, 60_000)

  it('no part of a piece starts more threads than it is given', () => {
    const o = { fps: 30, scale: 1, size: { w: 64, h: 64 }, quality: 'draft' as const, out: 'out.mp4', lists: ['a.txt'], cubes: [], threads: 2, background: '#000000' }
    const { write } = pieceCommands({ kind: 'still', from: 0, count: 30, pictures: [{ picture: 0, frames: 30 }] } as never, o)
    expect(write.slice(0, 2)).toEqual(['-filter_complex_threads', '2'])
    expect(write.join(' ')).toContain('-threads 1 -f concat')
    // footage is read by an ffmpeg of its own: its decoder, its filters and its JPEG writer (the live site ran out of threads there)
    const { read } = pieceCommands({ kind: 'video', from: 0, count: 20, itemId: 'i', assetId: 'a', at: 1, before: 1, covers: true, fill: '#000000', rects: [{ x: 0, y: 0, w: 64, h: 64 }], stages: [] }, { ...o, source: { file: 'in.mp4', colours: [] } })
    expect(read!.slice(0, 4)).toEqual(['-threads', '2', '-filter_threads', '2'])
    expect(read!.join(' ')).toContain('-c:v mjpeg -threads 2 -f image2pipe -')
    // and the single commands of an export
    expect(fewThreads(['-ss', '1', '-i', 'in.mp4', '-frames:v', '1', 'out.png'])).toEqual(['-threads', '2', '-filter_threads', '2', '-ss', '1', '-i', 'in.mp4', '-frames:v', '1', '-threads', '2', 'out.png'])
  })
})

describe('pieces kept between exports', () => {
  let dir: string
  beforeAll(async () => {
    await setup()
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-kept-'))
  })

  it('a piece is known by what is in the files it reads, not by their names', async () => {
    const a = path.join(dir, 'a')
    const b = path.join(dir, 'b')
    for (const d of [a, b]) fs.mkdirSync(path.join(d, 'pictures'), { recursive: true })
    const write = (d: string, picture: string) => {
      fs.writeFileSync(path.join(d, 'clip.mp4'), Buffer.alloc(3_000_000, 7))
      fs.writeFileSync(path.join(d, 'pictures', '0.png'), picture)
      fs.writeFileSync(path.join(d, 'list.txt'), "ffconcat version 1.0\nfile 'pictures/0.png'\nduration 1\n")
    }
    write(a, 'the caption')
    write(b, 'the caption')
    const plan = (d: string) => ({ read: ['-i', path.join(d, 'clip.mp4'), '-'], write: ['-i', '-', '-f', 'concat', '-i', 'list.txt', '-crf', '16', 'piece-3.mp4'] })
    const [ka, kb] = await Promise.all([pieceKey(plan(a), a, 'piece-3.mp4'), pieceKey(plan(b), b, 'piece-3.mp4')])
    expect(ka).toMatch(/^[0-9a-f]{64}$/)
    expect(kb).toBe(ka)
    // another caption, another piece
    fs.writeFileSync(path.join(b, 'pictures', '0.png'), 'another caption')
    expect(await pieceKey(plan(b), b, 'piece-3.mp4')).not.toBe(ka)
    // another encoding, another piece
    expect(await pieceKey({ ...plan(a), write: plan(a).write.map((x) => (x === '16' ? '28' : x)) }, a, 'piece-3.mp4')).not.toBe(ka)
    expect(fileSum(path.join(a, 'clip.mp4'))).toBe(fileSum(path.join(b, 'clip.mp4')))
  })

  it('kept pieces are handed back, and the cache keeps to its size and to a week', () => {
    const made = path.join(dir, 'made.mp4')
    fs.writeFileSync(made, Buffer.alloc(1000, 1))
    const key = 'f'.repeat(64)
    expect(takePiece(key, path.join(dir, 'got.mp4'))).toBe(false)
    keepPiece(key, made)
    expect(takePiece(key, path.join(dir, 'got.mp4'))).toBe(true)
    expect(fs.readFileSync(path.join(dir, 'got.mp4'))).toEqual(fs.readFileSync(made))
    // unused for eight days: gone
    const kept = path.join(pieceCacheDir(), `${key}.mp4`)
    const old = new Date(Date.now() - 8 * 86_400_000)
    fs.utimesSync(kept, old, old)
    expect(prunePieces().removed).toBeGreaterThanOrEqual(1)
    expect(fs.existsSync(kept)).toBe(false)
    // over its size: the least recently used go first
    const was = process.env.EXPORT_PIECE_CACHE_GB
    process.env.EXPORT_PIECE_CACHE_GB = String(2500 / 2 ** 30)
    try {
      for (const [k, ago] of [['a', 3], ['b', 2], ['c', 1]] as const) {
        keepPiece(k.repeat(64), made)
        const t = new Date(Date.now() - ago * 60_000)
        fs.utimesSync(path.join(pieceCacheDir(), `${k.repeat(64)}.mp4`), t, t)
      }
      prunePieces()
      expect(['a', 'b', 'c'].map((k) => fs.existsSync(path.join(pieceCacheDir(), `${k.repeat(64)}.mp4`)))).toEqual([false, true, true])
    } finally {
      if (was === undefined) delete process.env.EXPORT_PIECE_CACHE_GB
      else process.env.EXPORT_PIECE_CACHE_GB = was
    }
  })
})
