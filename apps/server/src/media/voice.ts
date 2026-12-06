// media.voice: Polish the voice (Edit my recording, part 1b; plans/edit-my-recording.md on the reports branch). A
// copy of a recording's sound, the whole file so it lines up with the original exactly (the picture is copied as it
// is), made in four measured steps:
//  1. the background noise is measured in the pauses the transcript knows (else ffmpeg's own noise-floor estimate);
//  2. rumble below 80 Hz goes, and steady noise (hiss, hum, air conditioning) is removed only when there is some,
//     as strongly as it is loud;
//  3. the speech is brought to level, loud and quiet words are evened out gently, and the pauses between words are
//     lowered by up to 10 dB (a gentle gate, so the evening-out doesn't lift the noise back up);
//  4. the level is set to the online standard, -16 LUFS with peaks under -1.5 dBTP, by two passes of loudnorm the
//     way exports are (one linear gain, measured first).
// Tuned on 6 Dec 2026 with speech under pink noise and 60 Hz hum: speech-to-noise in the pauses went from 30 dB to
// 45 dB, and a clean recording only changes level. Real recordings may want other numbers.
import path from 'node:path'
import type { SmartJobResult, Transcript, VoiceReport } from '@producer/core'
import { HttpError } from '../http'
import type { JobContext } from '../jobs/worker'
import { parseLoudnorm } from '../render/loudness'
import { ffmpeg, ffmpegProgress } from './proc'
import { probe } from './process'
import { runSmartTool } from './smartTools'

/** The online standard (LUFS), the true-peak ceiling (dBTP) and the loudness range loudnorm aims for. */
export const VOICE_LUFS = -16
const TRUE_PEAK = -1.5
const RANGE = 11
/** Noise below this (dBFS, mean level in the pauses) is left alone: a quiet room. */
export const NOISE_GATE_DB = -60
/** The longest the before-and-after plays, seconds. */
const PREVIEW_S = 6

const r1 = (n: number) => Math.round(n * 10) / 10
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n))

/** The pauses between words worth measuring (seconds into the file), longest first, a little in from each word. */
export function pausesOf(t: Transcript | undefined, duration: number, max = 40): Array<{ from: number; to: number }> {
  const words = (t?.segments ?? []).flatMap((s) => s.words).filter((w) => w.w.trim())
  const out: Array<{ from: number; to: number }> = []
  const add = (a: number, b: number) => {
    const from = a + 0.1
    const to = b - 0.1
    if (to - from >= 0.3) out.push({ from: r3(from), to: r3(to) })
  }
  if (!words.length) return []
  add(0, words[0].start)
  for (let i = 0; i + 1 < words.length; i++) add(words[i].end, words[i + 1].start)
  add(words[words.length - 1].end, duration)
  return out.sort((a, b) => b.to - b.from - (a.to - a.from)).slice(0, max)
}
const r3 = (n: number) => Math.round(n * 1000) / 1000

/** The stretch with the most words in it, up to PREVIEW_S long (the start of the file when nothing was said). */
export function previewOf(t: Transcript | undefined, duration: number): { from: number; to: number } {
  const words = (t?.segments ?? []).flatMap((s) => s.words).filter((w) => w.w.trim())
  const len = Math.min(PREVIEW_S, duration)
  if (!words.length) return { from: 0, to: r3(len) }
  let best = { from: Math.max(0, words[0].start - 0.2), n: 0 }
  for (let i = 0; i < words.length; i++) {
    const from = Math.max(0, words[i].start - 0.2)
    let n = 0
    for (let k = i; k < words.length && words[k].end <= from + len; k++) n++
    if (n > best.n) best = { from, n }
  }
  const from = Math.min(best.from, Math.max(0, duration - len))
  return { from: r3(from), to: r3(from + len) }
}

/** The filter chain for a measured recording (before the final loudnorm). */
export function voiceChain(o: { noiseDb: number | null; beforeLufs: number | null }): { chain: string; cleaned: boolean } {
  const parts = ['highpass=f=80']
  const cleaned = o.noiseDb !== null && o.noiseDb > NOISE_GATE_DB
  if (cleaned) {
    // as strong as the noise is loud: -60 dB → 15 dB of reduction, -45 dB → 30 dB
    const nr = Math.round(clamp(o.noiseDb! + 75, 12, 30))
    const nf = Math.round(clamp(o.noiseDb! + 4, -80, -20))
    parts.push(`afftdn=nr=${nr}:nf=${nf}`)
  }
  // to level first, so the evening-out works the same on a quiet recording as on a loud one
  const pre = o.beforeLufs === null ? 0 : r1(clamp(VOICE_LUFS - o.beforeLufs, -10, 20))
  if (pre) parts.push(`volume=${pre}dB`)
  parts.push('acompressor=threshold=-18dB:ratio=1.8:attack=20:release=250:knee=8')
  parts.push('agate=threshold=-40dB:range=0.316:ratio=2:attack=5:release=200:knee=4')
  return { chain: parts.join(','), cleaned }
}

/** The mean level (dBFS) of `ranges` of a file's sound; null when ffmpeg says nothing usable. */
async function meanLevel(src: string, stream: string, ranges: Array<{ from: number; to: number }> | null, signal: AbortSignal): Promise<number | null> {
  const select = ranges ? `aselect='${ranges.map((r) => `between(t,${r.from},${r.to})`).join('+')}',` : ''
  const r = await ffmpeg(['-i', src, '-map', stream, '-vn', '-af', `${select}volumedetect`, '-f', 'null', '-'], { signal })
  const m = /mean_volume:\s*(-?[\d.]+|-inf) dB/.exec(r.stderr)
  if (!m) return null
  return m[1] === '-inf' ? -91 : Number(m[1])
}

/** ffmpeg's own estimate of the noise floor (dBFS), for a recording with no transcript. */
async function noiseFloor(src: string, stream: string, signal: AbortSignal): Promise<number | null> {
  const r = await ffmpeg(['-i', src, '-map', stream, '-vn', '-af', 'astats=measure_perchannel=none', '-f', 'null', '-'], { signal })
  const all = [...r.stderr.matchAll(/Noise floor dB:\s*(-?[\d.]+|-inf)/g)]
  const v = all.at(-1)?.[1]
  if (v === undefined) return null
  return v === '-inf' ? -91 : Number(v)
}

async function loudness(src: string, stream: string, chain: string | null, signal: AbortSignal) {
  const af = `${chain ? `${chain},` : ''}loudnorm=I=${VOICE_LUFS}:TP=${TRUE_PEAK}:LRA=${RANGE}:print_format=json`
  const r = await ffmpeg(['-i', src, '-map', stream, '-vn', '-af', af, '-f', 'null', '-'], { signal })
  return parseLoudnorm(r.stderr)
}

export async function polishVoice(jc: JobContext): Promise<SmartJobResult> {
  return runSmartTool('voice', jc, async ({ row, src, work, progress }) => {
    const info = await probe(src, jc.signal)
    if (!info.hasAudio) throw new HttpError(400, 'invalid', 'This clip has no sound to polish')
    const dur = info.duration ?? row.meta?.duration ?? 1
    const stream = `0:${info.audioStream ?? 'a:0'}`
    const transcript = row.meta?.transcript
    // 1. how loud it is, and how much noise there is in the pauses
    progress(0.02, 'Measuring the sound')
    const before = await loudness(src, stream, null, jc.signal)
    const beforeLufs = before && before.i > -70 ? r1(before.i) : null
    if (beforeLufs === null) throw new HttpError(400, 'invalid', 'This clip’s sound is silent, so there is no voice to polish')
    jc.check()
    progress(0.15, 'Measuring the background noise')
    const pauses = pausesOf(transcript, dur)
    const pauseSeconds = pauses.reduce((n, p) => n + p.to - p.from, 0)
    const noise = pauseSeconds >= 0.8 ? await meanLevel(src, stream, pauses, jc.signal) : await noiseFloor(src, stream, jc.signal)
    const noiseDb = noise === null ? null : r1(noise)
    jc.check()
    // 2-3. the chain, then 4. measured through it for one linear gain to -16 LUFS
    const { chain, cleaned } = voiceChain({ noiseDb, beforeLufs })
    progress(0.3, cleaned ? 'Removing the background noise' : 'Evening out the voice')
    const m = await loudness(src, stream, chain, jc.signal)
    if (!m) throw new Error('Couldn’t measure the polished sound')
    jc.check()
    const final = `${chain},loudnorm=I=${VOICE_LUFS}:TP=${TRUE_PEAK}:LRA=${RANGE}:measured_I=${m.i}:measured_TP=${m.tp}:measured_LRA=${m.lra}:measured_thresh=${m.thresh}:offset=${m.offset}:linear=true:print_format=summary`
    const soundOnly = row.kind === 'audio'
    // the picture is copied as it is, so the copy keeps the original's container (WebM sound must be Opus)
    const ext = soundOnly ? '.m4a' : path.extname(src).toLowerCase() || '.mp4'
    const out = path.join(work, `voice${ext}`)
    const sound = ext === '.webm' ? ['-c:a', 'libopus', '-b:a', '160k'] : ['-c:a', 'aac', '-b:a', '192k']
    const fast = ['.mp4', '.m4a', '.mov', '.m4v'].includes(ext) ? ['-movflags', '+faststart'] : []
    const args = soundOnly
      ? ['-i', src, '-map', stream, '-vn', '-af', final, '-ar', '48000', ...sound, ...fast, out]
      : ['-i', src, '-map', `0:${info.videoStream ?? 'v:0'}`, '-map', stream, '-c:v', 'copy', '-af', final, '-ar', '48000', ...sound, ...fast, out]
    await ffmpegProgress(args, dur, (f) => progress(0.35 + f * 0.6, 'Polishing the voice'), { signal: jc.signal, cwd: work })
    const voice: VoiceReport = { noiseDb, cleaned, beforeLufs, afterLufs: VOICE_LUFS, preview: previewOf(transcript, dur) }
    return { file: out, mime: soundOnly ? 'audio/mp4' : row.mime, kind: soundOnly ? 'audio' : 'video', offset: 0, voice }
  })
}
