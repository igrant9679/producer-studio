// Speech-to-text with the whisper.cpp CLI (word timings from the full JSON token offsets).
import fs from 'node:fs'
import path from 'node:path'
import type { CpuUse, Transcript, TranscriptSegment, TranscriptionInfo } from '@producer/core'
import { ctx } from '../context'
import { cpuBetween, cpuNow } from '../media/cpuUse'
import { ffmpeg, runOk } from '../media/proc'
import { probe } from '../media/process'
import { HttpError, invalid } from '../http'
import { log } from '../log'
import { type HeardWord, alignTranscript, asHeard, soundLevels } from './alignWords'
import { type Part, SHORT_BELOW, coresHere, partThreads, partsAtOnce, planParts } from './hearParts'

interface WhisperToken {
  text: string
  offsets: { from: number; to: number }
  /** Where the model's attention left the token, in hundredths of a second (`-dtw`); -1 without it. */
  t_dtw?: number
}
interface WhisperSegment {
  text: string
  offsets: { from: number; to: number }
  tokens?: WhisperToken[]
  /** `-di` (stereo diarization): "0", "1", or "?" when it can't tell. */
  speaker?: string
  /** `-tdrz` (a tinydiarize model): the next segment is another speaker's. */
  speaker_turn_next?: boolean
}

export function whisperAvailable(): boolean {
  const { whisperCli, whisperModel } = ctx().config
  return Boolean(whisperCli && whisperModel && fs.existsSync(whisperCli) && fs.existsSync(whisperModel))
}

/** whisper.cpp's `-l` codes. */
const WHISPER_LANGUAGES = new Set(
  'en zh de es ru ko fr ja pt tr pl ca nl ar sv it id hi fi vi he uk el ms cs ro da hu ta no th ur hr bg lt la mi ml cy sk te fa lv bn sr az sl kn et mk br eu is hy ne mn bs kk sq sw gl mr pa si km sn yo so af oc ka be tg sd gu am yi lo uz fo ht ps tk nn mt sa lb my bo tl mg as tt haw ln ha ba jw su yue'.split(' '),
)

/**
 * English-only models (ggml-small.en.bin, ggml-base.en-q5_1.bin, the distil-whisper ones) hear every language as
 * English: they ignore `-l`.
 */
export function whisperMultilingual(model = ctx().config.whisperModel ?? ''): boolean {
  const name = path.basename(model).replace(/\.bin$/i, '')
  return !/\.en(?:[._-]|$)/i.test(name) && !/distil/i.test(name)
}

/**
 * The multilingual model to use for other languages (step 11b): WHISPER_MODEL itself when it is multilingual, else
 * WHISPER_MODEL_MULTI beside it when that is there and multilingual; undefined when the server hears English only.
 */
export function multiModel(): string | undefined {
  const { whisperModel, whisperModelMulti } = ctx().config
  if (whisperModel && whisperMultilingual(whisperModel)) return whisperModel
  if (whisperModelMulti && whisperMultilingual(whisperModelMulti) && fs.existsSync(whisperModelMulti)) return whisperModelMulti
  return undefined
}

/**
 * What transcription on this server can do (P-20), for the language picker and for saying so: the model installed,
 * whether it hears more than English (and can tell which language is spoken), the languages it can be asked for.
 */
export function transcriptionInfo(): TranscriptionInfo {
  const model = ctx().config.whisperModel
  const available = whisperAvailable()
  const multi = available ? multiModel() : undefined
  const multilingual = Boolean(multi)
  const codes = multilingual ? [...WHISPER_LANGUAGES] : ['en']
  const languages = codes.map((code) => ({ code, name: languageName(code) })).sort((a, b) => (a.code === 'en' ? -1 : b.code === 'en' ? 1 : a.name.localeCompare(b.name)))
  const main = model ? path.basename(model) : undefined
  // two models: English on the English one, everything else on the multilingual one beside it
  const both = multi && multi !== model ? path.basename(multi) : undefined
  const file = both ? `${main} + ${both}` : main
  const summary = !available
    ? 'Transcription isn’t set up on this server.'
    : both
      ? `English is transcribed with ${main}; about 100 other languages with ${both}, which also tells which language is spoken.`
      : multilingual
        ? `The speech model (${main}) understands about 100 languages and can tell which one is spoken.`
        : `The speech model (${main}) understands English only: speech in another language comes out as English-sounding nonsense. A multilingual model (such as ggml-small.bin) is needed for other languages.`
  return { available, ...(file ? { model: file } : {}), multilingual, detect: multilingual, languages, summary }
}

function languageName(code: string): string {
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) ?? code
  } catch {
    return code
  }
}

/**
 * The `-l` value for a requested language ("fr", "pt-BR", "auto" or nothing). Nothing asked for is auto-detect on a
 * multilingual model and English on an English-only one; a language the model can't hear is refused in words, not
 * transcribed as English gibberish.
 */
export function whisperLanguage(requested: string | undefined, model?: string): string {
  // a model named: that model alone; none: what this server can hear, with both its models
  const multi = model !== undefined ? whisperMultilingual(model) : Boolean(multiModel())
  const code = (requested ?? '').trim().toLowerCase().split(/[-_]/)[0]
  if (!code || code === 'auto') return multi ? 'auto' : 'en'
  if (!WHISPER_LANGUAGES.has(code)) throw invalid(`Transcription doesn't support the language "${requested}".`)
  if (code !== 'en' && !multi)
    throw invalid(
      `Transcription on this server only understands English, so it can't transcribe ${languageName(code)}. Transcribe in English, or install a multilingual Whisper model on the server (WHISPER_MODEL, e.g. ggml-small.bin).`,
    )
  return code
}

/** The models whose attention whisper.cpp knows how to read for word times (`-dtw`), by the model file's name. */
const DTW_MODELS = new Set(['tiny', 'tiny.en', 'base', 'base.en', 'small', 'small.en', 'medium', 'medium.en', 'large-v1', 'large-v2', 'large-v3', 'large-v3-turbo'])

/** `-dtw`'s name for a model file ("ggml-small-q5_1.bin" → "small"); undefined for a model it doesn't know. */
export function dtwModel(file: string): string | undefined {
  const name = path.basename(file).replace(/^ggml-/, '').replace(/\.bin$/, '').replace(/-q\d\w*$/, '')
  return DTW_MODELS.has(name) ? name.replace(/^large-v3-turbo$/, 'large.v3.turbo').replace(/^large-/, 'large.') : undefined
}

export interface WhisperJson {
  transcription?: WhisperSegment[]
  result?: { language?: string }
}

/** What was heard in the parts of a recording, as if it had been heard in one go: each part's times from its own start. */
export function joinParts(heard: ReadonlyArray<{ at: number; json: WhisperJson }>): WhisperJson {
  const moved = (o: { from: number; to: number }, ms: number) => ({ from: o.from + ms, to: o.to + ms })
  return {
    ...(heard[0]?.json.result ? { result: heard[0].json.result } : {}),
    transcription: heard.flatMap(({ at, json }) => {
      const ms = Math.round(at * 1000)
      return (json.transcription ?? []).map((s) => ({
        ...s,
        offsets: moved(s.offsets, ms),
        ...(s.tokens ? { tokens: s.tokens.map((k) => ({ ...k, offsets: moved(k.offsets, ms), ...(k.t_dtw !== undefined && k.t_dtw >= 0 ? { t_dtw: k.t_dtw + ms / 10 } : {}) })) } : {}),
      }))
    }),
  }
}

/** Map whisper.cpp `-ojf` output to the core Transcript shape. */
export function mapWhisperJson(data: WhisperJson, language: string): Transcript {
  const segments: TranscriptSegment[] = []
  // speakers where whisper gives them: a channel per speaker, or turns (two voices taking turns)
  const turns = (data.transcription ?? []).some((t) => t.speaker_turn_next)
  let turn = 0
  for (const t of data.transcription ?? []) {
    const who = t.speaker !== undefined ? (/^\d+$/.test(t.speaker.trim()) ? `Speaker ${+t.speaker.trim() + 1}` : undefined) : turns ? `Speaker ${(turn % 2) + 1}` : undefined
    if (t.speaker_turn_next) turn++
    const text = t.text.trim()
    if (!text || /^\[.*\]$|^\(.*\)$/.test(text)) continue
    const words: HeardWord[] = []
    for (const tok of t.tokens ?? []) {
      if (/^\[_.*_?\]$/.test(tok.text.trim()) || /^\[_/.test(tok.text.trim())) continue
      const from = tok.offsets.from / 1000
      const to = tok.offsets.to / 1000
      if (tok.text.startsWith(' ') || !words.length) {
        const w = tok.text.trim()
        if (w) words.push({ w, start: from, end: to })
      } else {
        const last = words[words.length - 1]
        last.w += tok.text.trim()
        last.end = Math.max(last.end, to)
      }
      // a full stop or comma is "heard" in the pause after its word
      if (words.length && tok.t_dtw !== undefined && tok.t_dtw >= 0 && /[\p{L}\p{N}]/u.test(tok.text)) words[words.length - 1].endsAt = tok.t_dtw / 100
    }
    const clean = words
      .filter((w) => w.w && !/^[[(].*[\])]$/.test(w.w))
      .map((w) => ({ w: w.w, start: Math.round(w.start * 1000) / 1000, end: Math.round(Math.max(w.end, w.start + 0.02) * 1000) / 1000, ...(w.endsAt !== undefined ? { endsAt: w.endsAt } : {}) }))
    segments.push({ start: t.offsets.from / 1000, end: t.offsets.to / 1000, text, words: clean, ...(who ? { speaker: who } : {}) })
  }
  return { language: data.result?.language || language, engine: 'whisper.cpp', segments }
}

/** One run of whisper.cpp over a 16 kHz WAV, its result in `<base>.json`. */
const run = (wav: string, model: string, lang: string, base: string, extra: string[], opts: { signal?: AbortSignal; progress?: (f: number) => void; threads?: number }) =>
  runOk(
    ctx().config.whisperCli!,
    ['-m', model, '-f', wav, '-l', lang, '-t', String(opts.threads ?? ctx().config.whisperThreads), '-ojf', '-of', base, '-pp', ...extra],
    {
      signal: opts.signal,
      cwd: path.dirname(ctx().config.whisperCli!),
      onStderr: (s) => {
        const m = s.match(/progress\s*=\s*(\d+)%/g)
        if (m) opts.progress?.(Number(m[m.length - 1].replace(/\D/g, '')) / 100)
      },
    },
    'whisper.cpp',
  )

/** What is said in a 16 kHz WAV, the quick way (its first guess at every word): the finish check's listening to the
 * joins. Null when this server can't hear that language. */
export async function hearWav(wav: string, language: string, opts: { workDir: string; signal?: AbortSignal; progress?: (f: number) => void }): Promise<Transcript | null> {
  const multi = multiModel()
  const lang = language.toLowerCase().split(/[-_]/)[0]
  if (!WHISPER_LANGUAGES.has(lang) || lang === 'auto') return null
  const model = lang === 'en' ? ctx().config.whisperModel : multi
  if (!whisperAvailable() || !model) return null
  const base = path.join(opts.workDir, 'listen')
  await run(wav, model, lang, base, ['-bs', '1', '-bo', '1'], opts)
  return asHeard(mapWhisperJson(JSON.parse(fs.readFileSync(`${base}.json`, 'utf8')), lang))
}

export interface HearOptions {
  language?: string
  workDir: string
  signal?: AbortSignal
  progress?: (f: number) => void
  /** Told what the processor did meanwhile, where the system says (Linux). */
  onCpu?: (c: CpuUse) => void
}

export async function transcribeFile(file: string, opts: HearOptions): Promise<Transcript> {
  const cfg = ctx().config
  if (!whisperAvailable()) throw new HttpError(503, 'server', 'Transcription is not configured on this server (set WHISPER_CLI and WHISPER_MODEL)')
  let lang = whisperLanguage(opts.language)
  // a screen recording without a microphone has nothing to hear (ffmpeg would fail to extract audio from it)
  const info = await probe(file, opts.signal).catch(() => undefined)
  if (info && !info.hasAudio) return silentTranscript(lang)
  const wav = path.join(opts.workDir, 'speech-16k.wav')
  await ffmpeg(['-i', file, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', wav], { signal: opts.signal })
  // which model hears it (step 11b): English on the English model (the best for English), other languages on the
  // multilingual one; not said, the multilingual one tells which language it is first, from the first 30 seconds
  let model = cfg.whisperModel!
  const multi = multiModel()
  if (multi && multi !== model) {
    if (lang === 'auto') {
      const heard = await detectLanguage(wav, multi, opts.workDir, opts.signal)
      lang = heard ?? 'auto'
    }
    if (lang !== 'en') model = multi
  }
  const levels = await soundLevels(wav).catch((err: unknown) => {
    log.warn('transcription: the sound’s levels could not be read; heard whole, the word times as Whisper gives them', { err })
    return undefined
  })
  const json = await hearParts(wav, model, lang, levels, opts)
  const heard = mapWhisperJson(json, lang === 'auto' ? 'und' : lang)
  return followSound(notInSilence(heard, heard.segments.length ? await silences(wav, opts.signal) : []), levels)
}

/** One stretch of sound heard, with the word times its attention gives where the model has them. */
async function hearOne(wav: string, model: string, lang: string, base: string, opts: { signal?: AbortSignal; progress?: (f: number) => void; threads?: number }): Promise<WhisperJson> {
  const dtw = dtwModel(model)
  try {
    await run(wav, model, lang, base, dtw ? ['-dtw', dtw] : [], opts)
  } catch (err) {
    if (!dtw || opts.signal?.aborted) throw err
    // better a transcript with looser times than none
    log.warn('transcription: whisper.cpp failed while reading word times from its attention; hearing it without', { err })
    await run(wav, model, lang, base, [], opts)
  }
  return JSON.parse(await fs.promises.readFile(`${base}.json`, 'utf8')) as WhisperJson
}

/** All of a recording heard: whole when it is short or there are no cores for more, else its parts side by side. */
async function hearParts(wav: string, model: string, lang: string, levels: Float32Array | undefined, opts: HearOptions): Promise<WhisperJson> {
  const cfg = ctx().config
  const seconds = levels ? levels.length / 100 : 0
  const cores = coresHere()
  const desktop = cfg.mode === 'desktop'
  const room = cfg.whisperParts || partsAtOnce(cores, desktop)
  const { threads, atOnce } = partThreads(seconds, room)
  // a language still to be told is told once, from the start; a person's own computer has nobody else on it, and hears a
  // short one sooner whole
  const parts = levels && room > 1 && lang !== 'auto' && !(desktop && seconds < SHORT_BELOW) ? planParts(levels, seconds) : []
  const started = Date.now()
  const before = cpuNow()
  // logged and kept with the job, so a slow night says whether the processor was the reason
  const cpu = () => {
    const c = cpuBetween(before, cpuNow())
    if (c) opts.onCpu?.(c)
    return c ? { cpu: c } : {}
  }
  if (parts.length < 2) {
    const json = await hearOne(wav, model, lang, path.join(opts.workDir, 'whisper'), opts)
    log.info('transcription: heard whole', { seconds: Math.round(seconds), threads: cfg.whisperThreads, tookMs: Date.now() - started, cores, ...cpu() })
    return json
  }
  // one that fails stops the others: they are of no use without it
  const stop = new AbortController()
  const signal = opts.signal ? AbortSignal.any([opts.signal, stop.signal]) : stop.signal
  const done = parts.map(() => 0)
  const tell = (i: number, f: number) => {
    done[i] = Math.max(done[i]!, f)
    opts.progress?.(parts.reduce((n, p, k) => n + (p.end - p.start) * done[k]!, 0) / seconds)
  }
  const heard: WhisperJson[] = []
  let next = 0
  const hear = async () => {
    while (next < parts.length) {
      const i = next++
      const p: Part = parts[i]!
      const file = path.join(opts.workDir, `part-${i}.wav`)
      await ffmpeg(['-ss', String(p.start), '-t', String(p.end - p.start), '-i', wav, '-c:a', 'pcm_s16le', file], { signal })
      heard[i] = await hearOne(file, model, lang, path.join(opts.workDir, `part-${i}`), { signal, threads, progress: (f) => tell(i, f) })
      await fs.promises.rm(file, { force: true })
      tell(i, 1)
    }
  }
  try {
    await Promise.all(Array.from({ length: Math.min(atOnce, parts.length) }, hear))
  } catch (err) {
    stop.abort()
    throw err
  }
  log.info('transcription: heard in parts', { seconds: Math.round(seconds), parts: parts.length, atOnce, threads: Math.min(atOnce, parts.length) * threads, tookMs: Date.now() - started, cores, ...cpu() })
  return joinParts(parts.map((p, i) => ({ at: p.start, json: heard[i]! })))
}

/** The stretches of at least two seconds with no sound at all (below -60 dB: nothing anybody could hear). */
async function silences(wav: string, signal?: AbortSignal): Promise<Array<{ start: number; end: number }>> {
  try {
    const r = await runOk(ctx().config.ffmpegPath, ['-hide_banner', '-nostats', '-i', wav, '-af', 'silencedetect=n=-60dB:d=2', '-f', 'null', '-'], { signal }, 'ffmpeg')
    // 16-bit mono at 16 kHz: 32,000 bytes a second
    return readSilences(`${r.stderr ?? ''}`, fs.statSync(wav).size / 32_000)
  } catch (err) {
    if (signal?.aborted) throw err
    log.warn('transcription: the silences could not be found; every line heard stays', { err })
    return []
  }
}

/** ffmpeg's silencedetect lines. A silence that runs to the end of the file has no end: nothing comes after it. */
export function readSilences(stderr: string, seconds: number): Array<{ start: number; end: number }> {
  const out: Array<{ start: number; end: number }> = []
  for (const m of stderr.matchAll(/silence_(start|end): (-?[\d.]+)/g)) {
    if (m[1] === 'start') out.push({ start: Math.max(0, Number(m[2])), end: Infinity })
    else if (out.length) out[out.length - 1]!.end = Number(m[2]) >= seconds - 0.1 ? Infinity : Number(m[2])
  }
  return out
}

/**
 * Whisper makes words up in silence, often one line over and over ("I think that's a great thing to do", sixteen times
 * in the 31 silent seconds at the end of a recording, found by the scoring on 26 Dec 2026), and they went into captions.
 * A line all of whose words lie in silence is left out. Its times can be half a second out, so a line that comes near
 * any sound stays.
 */
export function notInSilence(tr: Transcript, quiet: ReadonlyArray<{ start: number; end: number }>): Transcript {
  if (!quiet.length) return tr
  const invented = (s: { start: number; end: number }) => quiet.some((q) => s.start >= q.start + (q.start > 0 ? 0.5 : 0) && s.end <= q.end - 0.5)
  const segments = tr.segments.filter((s) => !invented(s))
  if (segments.length < tr.segments.length) log.info('transcription: lines heard in silence were left out', { lines: tr.segments.length - segments.length })
  return { ...tr, segments }
}

/** The transcript with every word put where the sound has it (alignWords.ts); as Whisper timed it when that fails. */
async function followSound(tr: Transcript, levels: Float32Array | undefined): Promise<Transcript> {
  if (!levels) return asHeard(tr)
  try {
    return await alignTranscript(tr, levels)
  } catch (err) {
    log.warn('transcription: the word times could not be matched to the sound; they stay as Whisper gave them', { err })
    return asHeard(tr)
  }
}

/** The language spoken in the first 30 seconds, as whisper.cpp's `-dl` tells it; undefined when it can't say. */
export async function detectLanguage(wav: string, model: string, workDir: string, signal?: AbortSignal): Promise<string | undefined> {
  const cfg = ctx().config
  const head = path.join(workDir, 'speech-head.wav')
  try {
    await ffmpeg(['-i', wav, '-t', '30', '-c:a', 'pcm_s16le', head], { signal })
    const r = await runOk(cfg.whisperCli!, ['-m', model, '-f', head, '-l', 'auto', '-dl', '-t', String(cfg.whisperThreads)], { signal, cwd: path.dirname(cfg.whisperCli!) }, 'whisper.cpp')
    return heardLanguage(`${r.stdout ?? ''}\n${r.stderr ?? ''}`)
  } catch (err) {
    if (signal?.aborted) throw err
    return undefined
  }
}

/** whisper.cpp's "auto-detected language: fr (p = 0.98)" line, as a language code it knows. */
export function heardLanguage(output: string): string | undefined {
  const code = output.match(/auto-detected language:\s*([a-z]{2,3})\b/i)?.[1]?.toLowerCase()
  return code && WHISPER_LANGUAGES.has(code) ? code : undefined
}

/** The transcript of a clip with no sound: no speech, nothing to fail on. */
export function silentTranscript(language = 'en'): Transcript {
  return { language: language === 'auto' ? 'und' : language, engine: 'whisper.cpp', segments: [] }
}
