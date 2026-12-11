// Other languages (roadmap step 11, part 11c): an 'ai.dub' job. Each line of a caption track in another language is
// spoken by a voice on the space's own Gemini key (generate/speech.ts), sped up to fit its time when it runs long (at
// most core DUB.maxSpeed, then it runs on into the pause after), and every line is mixed into one sound file at its
// caption's time. The file becomes an asset with a transcript of the lines as placed, so the recording's tracks can
// duck under it (core placeDub, in the editor).
import fs from 'node:fs'
import path from 'node:path'
import { DUB, fitSpeed, languageName, type DubLine, type Transcript } from '@producer/core'
import { assetDoc } from '../dto'
import { HttpError } from '../http'
import { CancelledError, type JobContext } from '../jobs/worker'
import { ffmpeg } from '../media/proc'
import { probe, processAsset } from '../media/process'
import { createAssetFromFile, tmpDir } from '../services/assets'
import { speakLine, speechKey } from './generate/speech'

export const DUB_JOB = 'ai.dub' as const

export interface DubInput {
  workspaceId: string
  projectId?: string
  language: string
  voice: string
  lines: DubLine[]
}

export interface DubResult {
  asset: ReturnType<typeof assetDoc>
  language: string
  lines: number
  /** Lines spoken faster to fit. */
  sped: number
  /** Lines that still ran on past their time. */
  over: number
  model: string
}

/** atempo for a speed (ffmpeg takes 0.5..2 in one filter). */
export const tempoFilter = (speed: number) => (speed > 1.0005 ? `atempo=${speed.toFixed(4)}` : 'anull')

/** The ffmpeg filter that puts each spoken line at its time and mixes them into one track. */
export function mixFilter(placed: Array<{ at: number; speed: number }>): string {
  const parts = placed.map((p, i) => `[${i}:a]aresample=48000,aformat=channel_layouts=mono,${tempoFilter(p.speed)},adelay=${Math.round(p.at * 1000)}:all=1[l${i}]`)
  return `${parts.join(';')};${placed.map((_, i) => `[l${i}]`).join('')}amix=inputs=${placed.length}:normalize=0:dropout_transition=0[m];[m]apad[out]`
}

export async function dubJob(jc: JobContext): Promise<DubResult> {
  const i = jc.job.input as unknown as DubInput
  const name = languageName(i.language)
  const lines = i.lines.filter((l) => l.text.trim()).sort((a, b) => a.start - b.start)
  if (!lines.length) throw new HttpError(400, 'invalid', 'There are no caption lines to speak.')
  jc.progress(0.02, `Dubbing into ${name}`)
  const key = await speechKey(i.workspaceId)
  const work = tmpDir('dub')
  try {
    const placed: Array<{ file: string; at: number; speed: number; end: number; text: string }> = []
    let model = ''
    let sped = 0
    let over = 0
    for (const [k, l] of lines.entries()) {
      if (jc.signal.aborted) throw new CancelledError()
      jc.progress(0.03 + (0.8 * k) / lines.length, `Speaking line ${k + 1} of ${lines.length} in ${name}`)
      const said = await speakLine({ key, text: l.text, voice: i.voice, outDir: work, name: `line-${k}`, signal: jc.signal })
      model ||= said.model
      // raw 16-bit PCM (a streaming answer's format) is wrapped so ffmpeg can read it
      let file = said.file
      if (said.file.endsWith('.pcm')) {
        file = path.join(work, `line-${k}.wav`)
        await ffmpeg(['-f', 's16le', '-ar', '24000', '-ac', '1', '-i', said.file, file], { signal: jc.signal })
      }
      const seconds = (await probe(file, jc.signal)).duration ?? 0
      if (!(seconds > 0)) throw new HttpError(502, 'server', `Google’s speech for line ${k + 1} couldn’t be read.`)
      const next = lines[k + 1]?.start ?? Infinity
      const slot = Math.max(0.3, l.end - l.start)
      const speed = fitSpeed(seconds, slot)
      if (speed > 1) sped++
      const end = l.start + seconds / speed
      if (end > Math.min(next, l.end) + 0.25) over++
      placed.push({ file, at: l.start, speed, end, text: l.text })
    }
    jc.progress(0.86, 'Putting the lines together')
    const out = path.join(work, 'dub.m4a')
    const script = path.join(work, 'mix.txt')
    fs.writeFileSync(script, `${mixFilter(placed)}`)
    const total = Math.max(...placed.map((p) => p.end)) + 0.5
    await ffmpeg([...placed.flatMap((p) => ['-i', p.file]), '-filter_complex_script', script, '-map', '[out]', '-t', total.toFixed(3), '-c:a', 'aac', '-b:a', '160k', out], { signal: jc.signal })
    jc.check()
    // the lines as placed: the recording ducks under each while it is spoken
    const transcript: Transcript = { language: i.language, engine: `gemini:${model}`, segments: placed.map((p) => ({ start: Math.round(p.at * 1000) / 1000, end: Math.round(p.end * 1000) / 1000, text: p.text, words: [] })) }
    const row = await createAssetFromFile({
      workspaceId: i.workspaceId,
      userId: jc.job.userId,
      projectId: i.projectId ?? null,
      filePath: out,
      name: `Dub · ${name}.m4a`,
      mime: 'audio/mp4',
      kind: 'audio',
      origin: 'ai',
      meta: { generated: { kind: 'dub', prompt: `${lines.length} lines in ${name}, voice ${i.voice}`, provider: 'gemini', model }, transcript, jobId: jc.job.id },
    })
    jc.progress(0.93, 'Preparing it for the editor')
    const ready = await processAsset(row.id, jc)
    jc.progress(1, `Dubbed into ${name}`)
    return { asset: assetDoc(ready), language: i.language, lines: placed.length, sped, over, model }
  } finally {
    fs.rm(work, { recursive: true, force: true }, () => undefined)
  }
}

/** Seconds of speech the dub will be, roughly (for the queue's message). */
export const dubSeconds = (lines: DubLine[]) => lines.reduce((n, l) => n + l.text.split(/\s+/).length, 0) / DUB.wordsPerSecond
