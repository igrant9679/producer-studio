// Dubbing (roadmap step 11c): one line spoken by Gemini's speech model on a space's own Gemini key, over the
// Interactions API like Lyria's songs (Google's speech guide, read 11 Dec 2026: `response_format: { type: 'audio' }`,
// `generation_config: { speech_config: [{ voice }] }`; the answer is a 24 kHz mono WAV in `output_audio`). The
// language is the text's own: the model tells it from the words.
import fs from 'node:fs'
import { HttpError } from '../../http'
import { CancelledError } from '../../jobs/worker'
import { mapGeminiError } from '../gemini'
import { songOf } from './music'
import { type GenKey, GEMINI_SPEECH_MODELS, accountProblem, genDeps, outFile, requireKey, tryModels, withoutKey } from './capabilities'

/** A line takes Google a few seconds; past this it has stalled. */
const LINE_TIMEOUT_MS = 90_000

const EXT: Record<string, string> = { 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav', 'audio/mpeg': 'mp3', 'audio/l16': 'pcm' }

/** The space's key for speech, or why there is none (503 with the reason). */
export const speechKey = (workspaceId: string): Promise<GenKey> => requireKey(workspaceId, 'speech')

/** The request for one spoken line. */
export function speechRequest(model: string, text: string, voice: string): Record<string, unknown> {
  return { model, input: text, response_format: { type: 'audio' }, generation_config: { speech_config: [{ voice }] } }
}

/** One line spoken in `voice`, written to `outDir`; the file and the model that spoke it. */
export async function speakLine(o: { key: GenKey; text: string; voice: string; outDir: string; name: string; signal?: AbortSignal }): Promise<{ file: string; mime: string; model: string }> {
  const client = genDeps().gemini(o.key.key)
  const timer = AbortSignal.timeout(LINE_TIMEOUT_MS)
  const signal = o.signal ? AbortSignal.any([o.signal, timer]) : timer
  try {
    const { value, model } = await tryModels(o.key, 'speech', GEMINI_SPEECH_MODELS, async (m) => {
      const it = await client.interactions.create(speechRequest(m.id, o.text, o.voice), { signal })
      if (it.status && ['failed', 'cancelled', 'incomplete'].includes(it.status)) {
        const why = it.errors?.map((e) => e.message).filter(Boolean).join('; ')
        throw new HttpError(502, 'server', `Google didn’t finish speaking the line${why ? `: ${why}` : '.'}`)
      }
      const audio = songOf(it)
      if (!audio) throw new HttpError(502, 'server', 'Google answered without speech (no audio in the answer).')
      void client.interactions.delete?.(it.id, {}, { signal: AbortSignal.timeout(10_000) })?.catch(() => undefined)
      return audio
    })
    const ext = EXT[value.mime] ?? 'wav'
    const file = outFile(o.outDir, o.name, ext)
    fs.writeFileSync(file, Buffer.from(value.data, 'base64'))
    return { file, mime: value.mime, model: model.id }
  } catch (err) {
    if (o.signal?.aborted) throw new CancelledError()
    if (timer.aborted) throw new HttpError(504, 'server', 'Google took longer than 90 seconds to speak one line, so it was stopped.')
    if (err instanceof HttpError) throw withoutKey(err, o.key.key)
    const account = accountProblem('gemini', err)
    if (account) throw account
    try {
      mapGeminiError(err)
    } catch (mapped) {
      throw withoutKey(mapped, o.key.key)
    }
    throw withoutKey(err, o.key.key)
  }
}
