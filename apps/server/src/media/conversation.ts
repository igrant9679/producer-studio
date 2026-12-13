// Conversations (roadmap step 16): the 'media.conversation' job. It listens to who speaks when
// (media/diarize.ts), puts each line of the transcript under its speaker (transcribing first when there is none), and,
// for a video, finds where the people sit and whose mouth moves with which voice (media/faces.ts). Nothing leaves the
// server and no AI account is used. What it found is kept with the recording (meta.conversation); the person names each
// voice once, and the browser turns it into shots (core conversation.ts).
//
// Recorded with several cameras, they are lined up by their sound first (media/lineup.ts). What is heard becomes a
// recording of its own (the clearest microphone's, or all of them together when everybody was somewhere else), and the
// conversation, its words and the lined-up cameras are kept with that.
import fs from 'node:fs'
import path from 'node:path'
import {
  type Conversation,
  type ConversationCamera,
  type ConversationPerson,
  type MouthBurst,
  type Seat,
  type SpeakerTurn,
  MAX_PEOPLE,
  cameraTime,
  carryNames,
  findSeats,
  labelTranscript,
  matchLoudness,
  matchSeats,
  mouthTimes,
  peopleOf,
  wordsNeedTiming,
} from '@producer/core'
import { ensureTranscript } from '../ai/speech'
import { whisperAvailable } from '../ai/whisper'
import { HttpError } from '../http'
import { type JobRow, enqueue } from '../jobs/queue'
import { CancelledError, type JobContext } from '../jobs/worker'
import { assertQueueRoom, assertStorageRoom } from '../limits'
import { log } from '../log'
import { type AssetRow, createAssetFromFile, loadAsset, localSource, mergeAssetMeta, tmpDir } from '../services/assets'
import { setAssetTrashed } from '../services/library'
import { type VoiceModels, diarize, loadVoiceModels, voicesMissing } from './diarize'
import { facesMissing, mouthMotion, scanFaces } from './faces'
import { type Loudness, lineUp, loudnessOf } from './lineup'
import { ffmpeg } from './proc'
import { probe, processAsset } from './process'

/** The longest recording whose voices are told apart (seconds). */
export const CONVERSATION_MAX = 3 * 3600

export interface ConversationInput {
  workspaceId: string
  assetId: string
  /** How many people there are, when the person said. */
  count?: number
  /** Several cameras: every recording of the conversation (`assetId` is the first of them). */
  cameras?: string[]
  /** Whose sound to use: one of them, or all together. Absent: the clearest one, or all when they share none. */
  sound?: string
}

/** The most recordings of one conversation lined up together. */
export const CAMERAS_MAX = 6

let testModels: VoiceModels | null = null
/** Tests: stand-ins for the voice models (null: the real ones). */
export function setVoiceModelsForTests(m: VoiceModels | null) {
  testModels = m
}

/** Why conversations can't be worked out here (null: they can). */
export const conversationMissing = (): string | null => (testModels ? null : voicesMissing())

export async function startConversation(a: AssetRow, userId: string, count?: number): Promise<JobRow> {
  if (a.kind === 'image') throw new HttpError(400, 'invalid', 'A picture has nobody talking in it')
  if (a.status !== 'ready') throw new HttpError(409, 'conflict', 'This recording is still being processed')
  if (a.meta?.hasAudio === false) throw new HttpError(400, 'invalid', 'This recording has no sound, so there is nobody to hear')
  if ((a.meta?.duration ?? 0) > CONVERSATION_MAX) throw new HttpError(400, 'invalid', 'A conversation can be at most three hours long')
  const why = conversationMissing()
  if (why) throw new HttpError(501, 'server', why)
  await assertQueueRoom(a.workspaceId)
  return enqueue('media.conversation', { workspaceId: a.workspaceId, assetId: a.id, ...(count ? { count } : {}) }, { workspaceId: a.workspaceId, userId, projectId: a.projectId, message: `Working out who speaks in ${a.name}` })
}

/** The sound of a file as the voice models take it: 16 kHz, one channel, raw. */
export async function voicePcm(file: string, out: string, signal?: AbortSignal): Promise<string> {
  await ffmpeg(['-i', file, '-vn', '-ac', '1', '-ar', '16000', '-f', 's16le', '-acodec', 'pcm_s16le', out], { signal })
  return out
}

/** Several recordings of one conversation: lined up, and heard as one. */
export async function startLineUp(rows: AssetRow[], userId: string, o: { count?: number; sound?: string; projectId?: string } = {}): Promise<JobRow> {
  if (new Set(rows.map((r) => r.id)).size !== rows.length) throw new HttpError(400, 'invalid', 'The same recording was picked twice')
  if (rows.length < 2 || rows.length > CAMERAS_MAX) throw new HttpError(400, 'invalid', `Pick two to ${CAMERAS_MAX === 6 ? 'six' : CAMERAS_MAX} recordings`)
  if (!rows.some((r) => r.kind === 'video')) throw new HttpError(400, 'invalid', 'At least one of the recordings must be a video')
  for (const r of rows) {
    if (r.kind === 'image') throw new HttpError(400, 'invalid', `${r.name} is a picture`)
    if (r.status !== 'ready') throw new HttpError(409, 'conflict', `${r.name} is still being processed`)
    if (r.meta?.hasAudio === false) throw new HttpError(400, 'invalid', `${r.name} has no sound, so it can’t be lined up`)
    if ((r.meta?.duration ?? 0) > CONVERSATION_MAX) throw new HttpError(400, 'invalid', 'A conversation can be at most three hours long')
  }
  if (o.sound && o.sound !== 'all' && !rows.some((r) => r.id === o.sound)) throw new HttpError(400, 'invalid', 'The sound must be one of the recordings')
  const why = conversationMissing()
  if (why) throw new HttpError(501, 'server', why)
  const first = rows[0]
  await assertQueueRoom(first.workspaceId)
  return enqueue(
    'media.conversation',
    { workspaceId: first.workspaceId, assetId: first.id, cameras: rows.map((r) => r.id), ...(o.count ? { count: o.count } : {}), ...(o.sound ? { sound: o.sound } : {}) },
    { workspaceId: first.workspaceId, userId, projectId: o.projectId ?? first.projectId, message: `Lining up ${rows.length} recordings` },
  )
}

/** Decibels between a recording's talking and its quiet: how clear it is. A recorder brought along just for the sound is there for a reason. */
const clarity = (r: AssetRow, l: Loudness) => l.talk - l.quiet + (r.kind === 'audio' ? 6 : 0)

/** The recordings lined up and their sound made into a recording of its own. */
async function makeSound(jc: JobContext, i: ConversationInput, work: string): Promise<{ row: AssetRow; cameras: ConversationCamera[] }> {
  // the job started again after a restart finds what it made
  const id = `as_${jc.job.id}`
  const made = await loadAsset(id).catch(() => null)
  if (made?.status === 'ready' && made.meta?.conversation?.cameras) return { row: made.trashedAt != null ? await setAssetTrashed(made, false) : made, cameras: made.meta.conversation.cameras }
  const rows = await Promise.all(i.cameras!.map(loadAsset))
  const heard: Array<{ row: AssetRow; src: string; file: string; loud: Loudness }> = []
  for (const [k, row] of rows.entries()) {
    jc.check()
    jc.progress(0.01 + (0.07 * k) / rows.length, `Listening to ${row.name}`)
    const src = await localSource(row, work, row.audioKey ?? row.sourceKey)
    const file = await voicePcm(src, path.join(work, `${row.id}.pcm`), jc.signal)
    heard.push({ row, src, file, loud: await loudnessOf(file) })
  }
  // the one the others are lined up with: asked for, or the clearest
  const best = heard.find((h) => h.row.id === i.sound) ?? heard.reduce((a, b) => (clarity(b.row, b.loud) > clarity(a.row, a.loud) ? b : a))
  const found: Array<{ offset: number; drift: number; heard: boolean }> = []
  const tried = new Set<string>()
  for (const [k, h] of heard.entries()) {
    jc.check()
    jc.progress(0.08 + (0.06 * k) / heard.length, 'Lining them up by their sound')
    found.push(h === best ? { offset: 0, drift: 0, heard: true } : await lineUp(best, h))
  }
  // a recording that shares nothing with the clearest one may share it with another that is already in place
  for (let pass = 0; pass < heard.length; pass++)
    for (const [k, h] of heard.entries()) {
      if (found[k].heard) continue
      const via = heard.findIndex((o, n) => n !== k && found[n].heard && o !== best && !tried.has(`${n}:${k}`))
      if (via < 0) continue
      tried.add(`${via}:${k}`)
      jc.check()
      const r = await lineUp(heard[via], h)
      if (r.heard) found[k] = { offset: found[via].offset + r.offset * (1 + found[via].drift), drift: found[via].drift + r.drift, heard: true }
    }
  const alone = found.some((f) => !f.heard)
  const all = i.sound === 'all' || (i.sound === undefined && alone)
  const name = rows.map((r) => r.name.replace(/\.[a-z0-9]{2,4}$/i, '')).join(' + ')
  jc.progress(0.15, 'Putting the sound together')
  const out = path.join(work, 'sound.m4a')
  if (!all) await ffmpeg(['-i', best.src, '-vn', '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', out], { signal: jc.signal })
  else {
    // the latest start of none of them: the sound begins with whichever began first
    const first = Math.min(...found.map((f) => f.offset))
    const loudest = Math.max(...heard.map((h) => h.loud.talk))
    const parts = heard.map((h, k) => {
      const clock = found[k].drift ? `asetrate=${Math.round(48000 / (1 + found[k].drift))},aresample=48000,` : ''
      return `[${k}:a:0]aresample=48000,${clock}aformat=channel_layouts=stereo,volume=${Math.min(20, loudest - h.loud.talk).toFixed(1)}dB,adelay=${Math.round((found[k].offset - first) * 1000)}:all=1[a${k}]`
    })
    const mix = `${parts.join(';')};${heard.map((_, k) => `[a${k}]`).join('')}amix=inputs=${heard.length}:duration=longest:normalize=0,alimiter=limit=0.89:level=disabled[out]`
    await ffmpeg([...heard.flatMap((h) => ['-i', h.src]), '-filter_complex', mix, '-map', '[out]', '-c:a', 'aac', '-b:a', '192k', out], { signal: jc.signal })
    for (const f of found) f.offset -= first
  }
  for (const h of heard) fs.rmSync(h.file, { force: true })
  const cameras = rows
    .map((r, k): ConversationCamera => ({ assetId: r.id, name: r.name, offset: Math.round(found[k].offset * 10000) / 10000, ...(found[k].drift ? { drift: found[k].drift } : {}), ...(found[k].heard ? {} : { heard: false }) }))
    .filter((_, k) => rows[k].kind === 'video')
  await assertStorageRoom(i.workspaceId, fs.statSync(out).size)
  const row =
    made ??
    (await createAssetFromFile({
      id,
      workspaceId: i.workspaceId,
      userId: jc.job.userId,
      projectId: jc.job.projectId,
      filePath: out,
      name: `Conversation sound · ${name.length > 80 ? `${name.slice(0, 79)}…` : name}.m4a`,
      mime: 'audio/mp4',
      kind: 'audio',
      origin: 'ai',
      meta: { conversation: { version: 1, people: [], turns: [], seats: [], cameras }, jobId: jc.job.id },
    }))
  const ready = await processAsset(row.id, { signal: jc.signal, check: () => jc.check(), progress: (f) => jc.progress(0.15 + 0.05 * Math.max(0, f), 'Putting the sound together') })
  return { row: ready, cameras }
}

type Matched = Array<{ seat: string; match: 'sure' | 'guess' } | null>

/**
 * One seat each from what the sound and the pictures say. What is sure goes first, from either; then the guesses, the
 * pictures' before the sound's; somebody's own camera always before the one with everybody.
 */
export function oneSeatEach(n: number, byEar: Matched, byMouth: Matched, wide: Matched[]): Matched {
  const out: Matched = Array.from({ length: n }, () => null)
  const taken = new Set<string>()
  const give = (m: Matched, only?: 'sure') =>
    m.forEach((x, i) => {
      if (!x || out[i] || taken.has(x.seat) || (only && x.match !== only)) return
      taken.add(x.seat)
      out[i] = x
    })
  for (const m of [byEar, byMouth]) give(m, 'sure')
  for (const m of [byMouth, byEar, ...wide]) give(m)
  return out
}

/** Who sits where in each camera, and who is whose: by whose microphone they are loudest in, then by whose mouth moves. */
async function whoIsOnWhich(jc: JobContext, work: string, c: Conversation, from: number): Promise<Conversation> {
  const cams = c.cameras!
  const seats: Seat[] = []
  const files: Array<{ cam: ConversationCamera; at?: { input: string; width: number; height: number; signal: AbortSignal }; loud: Loudness; duration: number; seats: Seat[] }> = []
  const missing = facesMissing()
  for (const [k, cam] of cams.entries()) {
    jc.check()
    const row = await loadAsset(cam.assetId)
    const part = (f: number) => jc.progress(from + (0.99 - from) * 0.5 * ((k + f) / cams.length), `Looking for who is in ${cam.name}`)
    part(0)
    const pcm = await voicePcm(await localSource(row, work, row.audioKey ?? row.sourceKey), path.join(work, `${row.id}.pcm`), jc.signal)
    const loud = await loudnessOf(pcm)
    fs.rmSync(pcm, { force: true })
    let mine: Seat[] = []
    let at: (typeof files)[number]['at']
    const duration = row.meta?.duration ?? loud.seconds
    if (!missing)
      try {
        const file = await localSource(row, work, row.proxyKey ?? row.sourceKey)
        const info = await probe(file, jc.signal)
        if (info.width && info.height) {
          at = { input: file, width: info.width, height: info.height, signal: jc.signal }
          const found = findSeats(await scanFaces({ ...at, duration, progress: part }))
          // one person who moved about, or a camera somebody moved: whoever is in it most
          mine = found.edited ? [found.seats.reduce((a, b) => (b.share * b.box.h > a.share * a.box.h ? b : a))] : found.seats
        }
      } catch (err) {
        if (jc.signal.aborted) throw err
        log.warn('conversation: a camera’s picture couldn’t be read', { err, assetId: row.id })
      }
    // nobody was found (a profile, a hat, a dark room), but somebody is why the camera was there
    if (!mine.length) mine = [{ id: '', box: { x: 0.5, y: 0.4, w: 0.15, h: 0.25 }, share: 0, at: Math.min(1, duration / 2) }]
    mine = mine.map((s, n) => ({ ...s, id: `s${seats.length + n + 1}`, camera: cam.assetId }))
    seats.push(...mine)
    files.push({ cam, at, loud, duration, seats: mine })
  }
  const n = c.people.length
  const solo = files.filter((f) => f.seats.length === 1)
  const asSeats = (m: ReturnType<typeof matchSeats>, of: Seat[]): Matched => m.map((x) => x && { seat: of[x.seat].id, match: x.match })
  const byEar = asSeats(matchLoudness(c.people.map((_, who) => solo.map((f) => levelOf(c.turns, who, f.cam, f.loud)))), solo.map((f) => f.seats[0]))
  // the pictures are looked at only for what the sound left open
  const sure = byEar.filter((m) => m?.match === 'sure').length >= Math.min(n, solo.length) && solo.length > 1
  const look = files.filter((f) => f.at && (f.seats.length > 1 || !sure))
  const times = mouthTimes(c.turns)
  const bursts = new Map<string, MouthBurst[]>(look.map((f) => [f.cam.assetId, []]))
  for (const [k, b] of times.entries())
    for (const f of look) {
      jc.check()
      jc.progress(from + (0.99 - from) * (0.5 + (0.5 * k) / times.length), 'Seeing whose mouth moves with which voice')
      const start = cameraTime(f.cam, b.start)
      const there = start >= 0 && start + b.seconds <= f.duration
      bursts.get(f.cam.assetId)!.push({ who: b.who, moved: there ? await mouthMotion({ ...f.at!, start, seconds: b.seconds, seats: f.seats }) : f.seats.map(() => null) })
    }
  const ownLook = solo.filter((f) => bursts.has(f.cam.assetId))
  const byMouth = asSeats(matchSeats(times.map((b, k) => ({ who: b.who, moved: ownLook.map((f) => bursts.get(f.cam.assetId)![k].moved[0]) })), n, ownLook.length), ownLook.map((f) => f.seats[0]))
  const wide = look.filter((f) => f.seats.length > 1).map((f) => asSeats(matchSeats(bursts.get(f.cam.assetId)!, n, f.seats.length), f.seats))
  const given = oneSeatEach(n, byEar, byMouth, wide)
  const taken = new Set(given.map((x) => x?.seat))
  const people = c.people.map((p, i): ConversationPerson => ({ ...p, ...given[i] }))
  // one voice and one camera left over belong together
  const left = people.filter((p) => !p.seat)
  const free = solo.filter((f) => !taken.has(f.seats[0].id))
  if (left.length === 1 && free.length === 1 && !wide.length) Object.assign(left[0], { seat: free[0].seats[0].id, match: 'guess' })
  return { ...c, seats, people }
}

/** How loud somebody is in a camera's sound while they talk alone (decibels, against how loud talk is in it). */
export function levelOf(turns: SpeakerTurn[], who: number, cam: ConversationCamera, loud: Loudness): number {
  let sum = 0
  let n = 0
  for (const t of turns) {
    if (t.who !== who || t.end - t.start < 0.6) continue
    for (let s = t.start + 0.1; s < t.end - 0.1; s += 0.05) {
      if (turns.some((o) => o.who !== who && o.start < s + 0.1 && o.end > s - 0.1)) continue
      const v = loud.db[Math.round(cameraTime(cam, s) * 100)]
      if (v === undefined) continue
      sum += 10 ** (v / 10)
      n++
    }
  }
  return 10 * Math.log10((n ? sum / n : 0) + 1e-9) - loud.talk
}

/** Who sits where, and whose voice is whose mouth. Never fails the job: without it the voices are still told apart. */
async function whoIsWhere(jc: JobContext, row: AssetRow, work: string, c: Conversation, from: number): Promise<Conversation> {
  if (row.kind !== 'video') return c
  const why = facesMissing()
  if (why) {
    log.warn('conversation: no faces', { why })
    return c
  }
  try {
    jc.progress(from, 'Looking for who is in the picture')
    // the editing copy is smaller and has every frame
    const file = await localSource(row, work, row.proxyKey ?? row.sourceKey)
    const info = await probe(file, jc.signal)
    if (!info.width || !info.height) return c
    const at = { input: file, width: info.width, height: info.height, signal: jc.signal }
    const sights = await scanFaces({ ...at, duration: info.duration ?? row.meta?.duration ?? 0, progress: (f) => jc.progress(from + (0.99 - from) * 0.5 * f, 'Looking for who is in the picture') })
    const { seats, edited } = findSeats(sights)
    if (!seats.length || edited) return { ...c, seats, ...(edited ? { edited } : {}) }
    const bursts: MouthBurst[] = []
    const times = mouthTimes(c.turns)
    for (const b of times) {
      jc.check()
      jc.progress(from + (0.99 - from) * (0.5 + (0.5 * bursts.length) / times.length), 'Seeing whose mouth moves with which voice')
      bursts.push({ who: b.who, moved: await mouthMotion({ ...at, start: b.start, seconds: b.seconds, seats }) })
    }
    const found = matchSeats(bursts, c.people.length, seats.length)
    return { ...c, seats, people: c.people.map((p, i) => (found[i] ? { ...p, seat: seats[found[i]!.seat].id, match: found[i]!.match } : p)) }
  } catch (err) {
    if (jc.signal.aborted) throw err
    log.warn('conversation: the picture couldn’t be read; the voices are kept', { err, assetId: row.id })
    return c
  }
}

/** The 'media.conversation' job: `{assetId, conversation, transcript}`. */
export async function conversationJob(jc: JobContext) {
  const i = jc.job.input as unknown as ConversationInput
  const why = conversationMissing()
  if (why) throw new HttpError(501, 'server', why)
  const work = tmpDir('conversation')
  let made: string | undefined
  try {
    const laid = i.cameras ? await makeSound(jc, i, work) : undefined
    const row = laid?.row ?? (await loadAsset(i.assetId))
    if (laid) made = row.id
    const cameras = laid?.cameras ?? row.meta?.conversation?.cameras
    const begin = laid ? 0.2 : 0
    // the words first: hearing them takes longest, and without them the lines can't go under their speakers
    const had = row.meta?.transcript
    const hear = !had || wordsNeedTiming(had)
    const words = begin + (1 - begin) * (hear ? 0.5 : 0.02)
    const transcript = had || whisperAvailable() ? await ensureTranscript(row.id, { signal: jc.signal, check: () => jc.check(), progress: (f, m) => jc.progress(begin + (words - begin) * Math.max(0, f), m) }, { exact: true }) : undefined
    jc.progress(words, 'Telling the voices apart')
    const pcm = await voicePcm(await localSource(row, work, row.audioKey ?? row.sourceKey), path.join(work, 'voices.pcm'), jc.signal)
    const ears = cameras || row.kind === 'video' ? words + (1 - words) * 0.6 : 0.97
    const heard = await diarize({
      pcm,
      models: testModels ?? (await loadVoiceModels()),
      count: i.count && Math.min(MAX_PEOPLE, i.count),
      signal: jc.signal,
      progress: (f) => jc.progress(words + (ears - words) * f, 'Telling the voices apart'),
    })
    if (!heard.turns.length) throw new HttpError(422, 'invalid', 'Nobody is heard talking in this recording')
    let c: Conversation = { version: 1, people: peopleOf(heard.turns), turns: heard.turns, seats: [], ...(cameras ? { cameras } : {}) }
    c = cameras ? await whoIsOnWhich(jc, work, c, ears) : await whoIsWhere(jc, row, work, c, ears)
    // the latest the recording has: a name given or a line corrected while this ran isn't lost
    const now = await loadAsset(row.id)
    c = carryNames(now.meta?.conversation, c)
    const base = now.meta?.transcript ?? transcript
    const labelled = base && labelTranscript(base, c.turns, c.people.map((p) => p.name))
    await mergeAssetMeta(row.id, { conversation: c, ...(labelled ? { transcript: labelled } : {}) })
    jc.progress(1, `${c.people.length} ${c.people.length === 1 ? 'person' : 'people'} heard`)
    return { assetId: row.id, conversation: c, ...(labelled ? { transcript: labelled } : {}) }
  } catch (err) {
    // a sound nobody will use isn't left in the library (the trash keeps it for a while)
    if (made) await loadAsset(made).then((r) => setAssetTrashed(r, true)).catch((e) => log.warn('conversation: its sound could not be put away', { err: e }))
    if (jc.signal.aborted) throw err instanceof CancelledError ? err : new CancelledError()
    throw err
  } finally {
    fs.rm(work, { recursive: true, force: true }, () => undefined)
  }
}
