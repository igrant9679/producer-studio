// "Cuts you can trust" (roadmap step 14, part 14c): the finish check listens to the finished video. Only the seconds
// around each cut are heard (core joinStretches), one after the other in one file, by the server's own speech model;
// core clippedJoins lists the joins where the word beside the cut came back wrong and sound runs into the cut.
import { type Finding, type Project, clippedJoins, joinStretches, joinsOf } from '@producer/core'
import fs from 'node:fs'
import path from 'node:path'
import { NO_SPACES, soundLevels } from '../ai/alignWords'
import { hearWav, whisperAvailable } from '../ai/whisper'
import { ffmpeg } from '../media/proc'

/** At most this much of an export is listened to (about as long again on the server). */
export const LISTEN_SECONDS = 15 * 60
const RATE = 16000
/** The quiet between two stretches, so the model doesn't run them together. */
const BETWEEN = 1

/** A 16 kHz mono 16-bit WAV with only these stretches, and where each starts in it. */
export function spliceWav(src: string, out: string, stretches: Array<{ start: number; end: number }>): number[] {
  const fd = fs.openSync(src, 'r')
  const to = fs.openSync(out, 'w')
  try {
    const head = Buffer.alloc(4096)
    const n = fs.readSync(fd, head, 0, head.length, 0)
    const data = head.subarray(0, n).indexOf('data', 12, 'latin1')
    if (data < 0) throw new Error('No sound in the file to listen to')
    const from = data + 8
    const size = fs.fstatSync(fd).size
    const starts: number[] = []
    let at = 44
    for (const s of stretches) {
      starts.push((at - 44) / 2 / RATE)
      const a = Math.min(size, from + Math.round(s.start * RATE) * 2)
      const b = Math.min(size, from + Math.round(s.end * RATE) * 2)
      const buf = Buffer.alloc(b - a + BETWEEN * RATE * 2)
      fs.readSync(fd, buf, 0, b - a, a)
      fs.writeSync(to, buf, 0, buf.length, at)
      at += buf.length
    }
    const h = Buffer.alloc(44)
    h.write('RIFF', 0, 'latin1')
    h.writeUInt32LE(at - 8, 4)
    h.write('WAVEfmt ', 8, 'latin1')
    h.writeUInt32LE(16, 16)
    h.writeUInt16LE(1, 20)
    h.writeUInt16LE(1, 22)
    h.writeUInt32LE(RATE, 24)
    h.writeUInt32LE(RATE * 2, 28)
    h.writeUInt16LE(2, 32)
    h.writeUInt16LE(16, 34)
    h.write('data', 36, 'latin1')
    h.writeUInt32LE(at - 44, 40)
    fs.writeSync(to, h, 0, 44, 0)
    return starts
  } finally {
    fs.closeSync(fd)
    fs.closeSync(to)
  }
}

const joinsWord = (n: number) => (n === 1 ? '1 join' : `${n} joins`)

/** Listen to the joins of an exported file. `notes`: what wasn't listened to, and how many joins were. */
export async function listenToJoins(
  p: Project,
  file: string,
  o: { range?: { from: number; to: number }; duration: number; workDir: string; signal?: AbortSignal; progress?: (f: number) => void },
): Promise<{ findings: Finding[]; notes: string[]; joins: number }> {
  const from = o.range?.from ?? 0
  const language = new Map<string, number>()
  const all = joinsOf(p, o.range).filter((j) => {
    const i = p.tracks.flatMap((t) => t.items).find((x) => x.id === j.itemId)
    const tr = i && 'assetId' in i ? p.assets[i.assetId]?.transcript : undefined
    // scripts without spaces have no words to compare
    if (!tr || tr.segments.some((s) => NO_SPACES.test(s.text))) return false
    language.set(tr.language, (language.get(tr.language) ?? 0) + 1)
    return true
  })
  if (!all.length) return { findings: [], notes: [], joins: 0 }
  const cant = (why: string) => ({ findings: [], notes: [`The joins weren’t listened to: ${why}.`], joins: 0 })
  if (!whisperAvailable()) return cant('this server has no speech model')
  let left = LISTEN_SECONDS
  const stretches = joinStretches(all, from, o.duration).filter((s) => (left -= s.end - s.start) >= 0)
  const joins = all.filter((j) => stretches.some((s) => j.t - from >= s.start && j.t - from <= s.end))
  if (!joins.length) return { findings: [], notes: [], joins: 0 }
  const wav = path.join(o.workDir, 'export-16k.wav')
  await ffmpeg(['-y', '-i', file, '-vn', '-ac', '1', '-ar', String(RATE), '-c:a', 'pcm_s16le', wav], { signal: o.signal })
  const levels = await soundLevels(wav)
  const cut = path.join(o.workDir, 'joins-16k.wav')
  const starts = spliceWav(wav, cut, stretches)
  const said = [...language].sort((a, b) => b[1] - a[1])[0][0]
  const heard = await hearWav(cut, said, { workDir: o.workDir, signal: o.signal, progress: o.progress })
  if (!heard) return cant('this server can’t hear that language')
  const words = heard.segments.flatMap((s) => s.words)
  const listened = stretches.map((s, k) => {
    const a = starts[k] - BETWEEN / 2
    const b = starts[k] + (s.end - s.start) + BETWEEN / 2
    return { ...s, words: words.filter((w) => (w.start + w.end) / 2 >= a && (w.start + w.end) / 2 < b).map((w) => w.w) }
  })
  const { findings, unclear } = clippedJoins(p, joins, listened, levels, from)
  const notes: string[] = []
  const sure = joins.length - unclear
  if (sure) notes.push(`Listened to ${joinsWord(sure)}${findings.length ? '' : ': no word sounds clipped'}.`)
  if (unclear) notes.push(`${joinsWord(unclear)} couldn’t be compared with what is said: the project has changed there, or other sound covers the voice.`)
  if (all.length > joins.length) notes.push(`${joinsWord(all.length - joins.length)} weren’t listened to: only the first ${LISTEN_SECONDS / 60} minutes of them are.`)
  return { findings, notes, joins: sure }
}
