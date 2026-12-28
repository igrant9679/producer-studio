import fs from 'node:fs'
import path from 'node:path'
import { Hono } from 'hono'
import { streamSSE } from 'hono/streaming'
import * as z from 'zod/v4'
import { AI_LOOKS, CAPTION_PRESETS, DRAWING_STYLES, FILTERS, FONTS, MAX_AI_CLIPS_FULL_MOTION, MUSIC_LIBRARY, MUSIC_STYLES, PICTURE_MAX, PRODUCE_LIMITS, VOICES, isProfileVoice, profileIdOf, uid, type AssistantRequest, type ProduceCapabilities, type Project, type ScriptScene, type TranscriptionInfo, type VisualKind } from '@producer/core'
import { type AppEnv, requireUser } from '../auth'
import { ctx } from '../context'
import { jobDto } from '../dto'
import { eq } from 'drizzle-orm'
import { memberships, workspaces } from '../db/schema'
import { HttpError, body, notFound, requireRole } from '../http'
import { activeJob, enqueue } from '../jobs/queue'
import { assertQueueRoom, limitAi } from '../limits'
import { inlineContext } from '../jobs/worker'
import { log } from '../log'
import { loadAsset } from '../services/assets'
import { paceLately } from '../services/hearing'
import { getSpaceSettings, patchSpaceSettings } from '../services/settings'
import { assertProjectInWorkspace, insertProject, loadProjectRow, withFreshIds } from '../services/projects'
import { PICTURE_JOB, PICTURE_RENDER_JOB } from '../ai/graphicPicture'
import { runAssistant } from '../ai/assistant'
import { requireProvider } from '../ai/provider'
import { ensureTranscript, synthesizeToAsset } from '../ai/speech'
import { tts, validVoice } from '../ai/tts'
import { transcriptionInfo, whisperAvailable, whisperLanguage } from '../ai/whisper'
import { enqueueRelay } from '../services/voice'
import { generationCapabilities } from '../ai/generate'
import { type AssembleJobInput, MAX_AI_CLIPS, allowedVisualKinds, editedSinceAssembly, saveOnLatest, timelineFingerprint } from '../ai/produce'
import { reviseScene, roughView, startRough } from '../ai/roughCut'
import { VisualSchema } from '../ai/scenes'
import { profileVoices } from './voice'
import { websiteAvailable } from './website'

export const aiRoutes = new Hono<AppEnv>()

aiRoutes.post('/transcribe', async (c) => {
  const u = requireUser(c)
  const b = await body(c, z.object({ assetId: z.string().min(1), language: z.string().max(10).optional() }))
  const a = await loadAsset(b.assetId)
  await requireRole(u.id, a.workspaceId, 'editor')
  // a clip with no sound gets its empty transcript without whisper
  if (a.meta?.hasAudio !== false) {
    if (!whisperAvailable()) throw new HttpError(503, 'server', 'Transcription is not configured on this server')
    whisperLanguage(b.language) // a language the model can't hear is refused now, not in the job
  }
  await assertQueueRoom(a.workspaceId)
  const j = await enqueue('ai.transcribe', b, { workspaceId: a.workspaceId, userId: u.id, projectId: a.projectId, message: `Transcribing ${a.name}` })
  return c.json(jobDto(j))
})

/**
 * "Clean up this recording" (Edit my recording, part 1a): plan the cuts for one clip of someone talking (repeated lines,
 * false starts, pauses, filler words). The job returns the plan; the editor shows it and applies what the person keeps.
 * The space's AI only chooses between takes, so a space without one still gets a plan (keeping every last take).
 */
aiRoutes.post('/recording/cut-plan', async (c) => {
  const u = requireUser(c)
  const b = await body(c, z.object({ projectId: z.string().min(1), itemId: z.string().min(1).max(100), assetId: z.string().min(1), start: z.number().min(0), end: z.number().min(0) }))
  if (!(b.end > b.start)) throw new HttpError(400, 'invalid', 'The clip shows none of the recording')
  const row = await loadProjectRow(b.projectId)
  await requireRole(u.id, row.workspaceId, 'editor')
  const a = await loadAsset(b.assetId)
  if (a.workspaceId !== row.workspaceId) throw notFound('Media not found')
  if (a.kind !== 'video' && a.kind !== 'audio') throw new HttpError(400, 'invalid', 'Only a video or sound clip can be cleaned up by what is said in it')
  if (a.meta?.hasAudio === false) throw new HttpError(400, 'invalid', 'This clip has no sound, so there is nothing said to cut by')
  if (!a.meta?.transcript && !whisperAvailable()) throw new HttpError(503, 'server', 'Transcription is not configured on this server')
  await assertQueueRoom(row.workspaceId)
  await limitAi(u.id, row.workspaceId)
  const j = await enqueue('ai.recording.cut', { ...b, workspaceId: row.workspaceId }, { workspaceId: row.workspaceId, userId: u.id, projectId: row.id, message: `Planning the cut of ${a.name}` })
  return c.json(jobDto(j))
})

/**
 * Shorts from one recording (roadmap step 7, part 7a): the space's AI picks the moments of a recording that would work
 * as shorts on their own, from its transcript. The job returns the plan; the person ticks and nudges, and the browser
 * makes a project for each short. Nothing here changes a project.
 */
aiRoutes.post('/recording/shorts', async (c) => {
  const u = requireUser(c)
  const b = await body(c, z.object({ assetId: z.string().min(1) }))
  const a = await loadAsset(b.assetId)
  await requireRole(u.id, a.workspaceId, 'editor')
  if (a.kind !== 'video') throw new HttpError(400, 'invalid', 'Shorts are made from a video recording')
  if (a.status !== 'ready') throw new HttpError(409, 'conflict', 'This recording is still being processed')
  if (a.meta?.hasAudio === false) throw new HttpError(400, 'invalid', 'This recording has no sound, so there is nothing said to pick moments by')
  if (!a.meta?.transcript && !whisperAvailable()) throw new HttpError(503, 'server', 'Transcription is not configured on this server')
  await assertQueueRoom(a.workspaceId)
  await limitAi(u.id, a.workspaceId)
  const j = await enqueue('ai.recording.shorts', { assetId: a.id, workspaceId: a.workspaceId }, { workspaceId: a.workspaceId, userId: u.id, projectId: a.projectId, message: `Picking moments for shorts from ${a.name}` })
  return c.json(jobDto(j))
})

// The look a space last chose for its recordings (Edit my recording, part 1c), offered first next time. Kept in the
// space's settings document (space_settings.doc.recordingLook): a filter id, or absent.
aiRoutes.get('/recording/look', async (c) => {
  const u = requireUser(c)
  const workspaceId = c.req.query('workspaceId') ?? ''
  await requireRole(u.id, workspaceId, 'viewer')
  const v = (await getSpaceSettings(workspaceId)).recordingLook
  return c.json({ look: typeof v === 'string' && FILTERS.some((f) => f.id === v) ? v : null })
})

aiRoutes.put('/recording/look', async (c) => {
  const u = requireUser(c)
  const b = await body(c, z.object({ workspaceId: z.string().min(1), look: z.enum(FILTERS.map((f) => f.id) as [string, ...string[]]).nullable() }))
  await requireRole(u.id, b.workspaceId, 'editor')
  await patchSpaceSettings(b.workspaceId, { recordingLook: b.look ?? undefined })
  return c.json({ look: b.look })
})

// Graphics over footage (roadmap step 2, part 2a): the beat map for a recording. The editor sends the recording's lines
// as they play on the timeline (cuts made); the job finds the moments worth a graphic (the space's AI picks them, from
// text only; without one, the numbers and spoken lists code finds) and the space's copies of the graphics' sound.
// Nothing changes the project: the editor shows the beat map and the stills and puts the graphics on on a yes.
aiRoutes.post('/recording/graphics-plan', async (c) => {
  const u = requireUser(c)
  const b = await body(
    c,
    z.object({
      projectId: z.string().min(1),
      from: z.number().min(0),
      sound: z.boolean().optional(),
      lines: z.array(z.object({ start: z.number().min(0), end: z.number().min(0), text: z.string().max(600) })).max(3000),
      look: z.object({ assetId: z.string().min(1).max(80) }).optional(),
    }),
  )
  const row = await loadProjectRow(b.projectId)
  await requireRole(u.id, row.workspaceId, 'editor')
  if (!b.lines.some((l) => l.text.trim())) throw new HttpError(400, 'invalid', 'No speech was found in this recording, so there is nothing to put graphics on')
  await assertQueueRoom(row.workspaceId)
  await limitAi(u.id, row.workspaceId)
  const j = await enqueue('ai.recording.graphics', { ...b, workspaceId: row.workspaceId }, { workspaceId: row.workspaceId, userId: u.id, projectId: row.id, message: 'Finding the moments for graphics' })
  return c.json(jobDto(j))
})

// Graphics over footage, part 2c: a picture over the footage, drawn by the space's AI. Two steps, each on the person's
// yes because the drawing costs real money: the still (the drawing written once, one frame of it back), then the
// animation rendered as a transparent video at the length the graphic is on screen. The drawing's code stays with the
// still's job; the render reads it from there (only this space's job).
aiRoutes.post('/recording/graphics-picture', async (c) => {
  const u = requireUser(c)
  const b = await body(
    c,
    z.object({
      projectId: z.string().min(1),
      description: z.string().trim().min(3).max(PICTURE_MAX),
      words: z.array(z.object({ w: z.string().max(60), start: z.number().min(0), end: z.number().min(0).optional() })).max(400),
      duration: z.number().min(1).max(60),
      size: z.object({ width: z.number().int().min(32).max(1080), height: z.number().int().min(32).max(1080) }),
    }),
  )
  const row = await loadProjectRow(b.projectId)
  await requireRole(u.id, row.workspaceId, 'editor')
  await assertQueueRoom(row.workspaceId)
  await limitAi(u.id, row.workspaceId)
  const j = await enqueue(PICTURE_JOB, { ...b, workspaceId: row.workspaceId }, { workspaceId: row.workspaceId, userId: u.id, projectId: row.id, message: 'Drawing the picture' })
  return c.json(jobDto(j))
})

aiRoutes.post('/recording/graphics-picture/render', async (c) => {
  const u = requireUser(c)
  // the drawing from the still's job, or (part 4b) from a picture saved in the space's graphics library: no AI either way
  const b = await body(
    c,
    z
      .object({ projectId: z.string().min(1), stillJobId: z.string().min(1).max(80).optional(), savedId: z.string().min(1).max(80).optional(), duration: z.number().min(1).max(60), name: z.string().max(120).optional() })
      .refine((x) => !!x.stillJobId !== !!x.savedId, 'Give the still’s job or the saved graphic, one of them'),
  )
  const row = await loadProjectRow(b.projectId)
  await requireRole(u.id, row.workspaceId, 'editor')
  await assertQueueRoom(row.workspaceId)
  const j = await enqueue(PICTURE_RENDER_JOB, { ...b, workspaceId: row.workspaceId }, { workspaceId: row.workspaceId, userId: u.id, projectId: row.id, message: 'Rendering the picture' })
  return c.json(jobDto(j))
})

// What transcription here can do: the language picker's choices and the sentence saying which model is installed (P-20).
aiRoutes.get('/transcription', async (c) => {
  requireUser(c)
  const pace = await paceLately()
  return c.json({ ...transcriptionInfo(), ...(pace ? { pace } : {}) } satisfies TranscriptionInfo)
})

aiRoutes.post('/tts', async (c) => {
  const u = requireUser(c)
  const b = await body(c, z.object({ workspaceId: z.string().min(1), projectId: z.string().optional(), text: z.string().trim().min(1).max(10000), voice: z.string().max(80), speed: z.number().min(0.5).max(2).optional(), name: z.string().max(200).optional(), emotion: z.string().trim().max(200).optional() }))
  await requireRole(u.id, b.workspaceId, 'editor')
  await assertProjectInWorkspace(b.projectId, b.workspaceId)
  const voice = validVoice(b.voice)
  await assertQueueRoom(b.workspaceId)
  // cloud: a cloned/designed voice is generated by the desktop that holds it
  if (isProfileVoice(voice) && ctx().config.mode !== 'desktop') return c.json(jobDto(await enqueueRelay({ ...b, voice, userId: u.id })))
  const j = await enqueue('ai.tts', { ...b, voice }, { workspaceId: b.workspaceId, userId: u.id, projectId: b.projectId, message: 'Generating voice' })
  return c.json(jobDto(j))
})

aiRoutes.get('/voices', async (c) => {
  const u = requireUser(c)
  // built-in Kokoro voices first, then this space's VoiceStudio voices (cloned / designed) with availability here
  const ws = c.req.query('workspaceId')
  return c.json([...VOICES, ...(await profileVoices(u.id, ws || undefined))])
})

const sampleJobs = new Map<string, Promise<string>>()
const SAMPLE_LINE: Record<string, string> = { a: 'Hi, I’m your narrator. Let’s turn this recording into something people want to watch.', b: 'Hello, I’ll be narrating your video today. Shall we make something worth watching?' }

aiRoutes.get('/voices/:id/sample', async (c) => {
  const u = requireUser(c)
  const id = c.req.param('id')
  if (isProfileVoice(id)) {
    // a VoiceStudio voice: its reference / design sample, served by the desktop that holds it
    const { loadVoiceProfile } = await import('./voice')
    const row = await loadVoiceProfile(profileIdOf(id))
    await requireRole(u.id, row.workspaceId, 'viewer')
    if (ctx().config.mode !== 'desktop' || !row.vsProfileId) throw new HttpError(404, 'not_found', 'Preview this voice in Producer Studio on the computer that made it')
    const { vsOk } = await import('../desktop/voicestudio/client')
    const res = await vsOk(`/profiles/${encodeURIComponent(row.vsProfileId)}/audio`, { timeoutMs: 120_000 })
    return new Response(res.body, { headers: { 'Content-Type': res.headers.get('content-type') ?? 'audio/wav', 'Cache-Control': 'private, max-age=60' } })
  }
  const v = VOICES.find((x) => x.id === id)
  if (!v) throw notFound('Unknown voice')
  const dir = path.join(ctx().config.dataDir, 'voice-samples')
  const file = path.join(dir, `${id}.wav`)
  if (!fs.existsSync(file)) {
    let p = sampleJobs.get(id)
    if (!p) {
      fs.mkdirSync(dir, { recursive: true })
      const tmp = `${file}.tmp.wav`
      p = tts
        .synthesize(`${SAMPLE_LINE[id[0]] ?? SAMPLE_LINE.a}`, tmp, { voice: id, speed: 1 })
        .then(() => {
          fs.renameSync(tmp, file)
          return file
        })
        .finally(() => sampleJobs.delete(id))
      sampleJobs.set(id, p)
    }
    await p
  }
  const buf = fs.readFileSync(file)
  return new Response(buf, { headers: { 'Content-Type': 'audio/wav', 'Content-Length': String(buf.length), 'Cache-Control': 'private, max-age=86400' } })
})

/** Workspace whose AI settings apply to the writer: the requested one (editor+), else the user's personal workspace. */
async function writerScope(userId: string, workspaceId: string | undefined): Promise<string | undefined> {
  if (ctx().config.mode === 'desktop') return undefined
  if (workspaceId) {
    await requireRole(userId, workspaceId, 'editor')
    return workspaceId
  }
  const rows = await ctx()
    .db.select({ id: workspaces.id, personal: workspaces.personal })
    .from(memberships)
    .innerJoin(workspaces, eq(workspaces.id, memberships.workspaceId))
    .where(eq(memberships.userId, userId))
  return (rows.find((r) => r.personal) ?? rows[0])?.id
}

aiRoutes.post('/write', async (c) => {
  const u = requireUser(c)
  const b = await body(c, z.object({ kind: z.enum(['voiceover', 'script', 'headline', 'caption', 'rewrite']), prompt: z.string().min(1).max(20000), context: z.string().max(50000).optional(), maxWords: z.number().int().min(1).max(5000).optional(), workspaceId: z.string().max(100).optional() }))
  const scope = await writerScope(u.id, b.workspaceId)
  // the space's writing rules: the scope's space, or on the desktop (no scope) the space the writer was opened in
  if (!scope && b.workspaceId) await requireRole(u.id, b.workspaceId, 'editor')
  const provider = await requireProvider(scope, 'writer', { rules: 'writing', space: scope ?? b.workspaceId })
  await limitAi(u.id, scope)
  return streamSSE(c, async (stream) => {
    const ac = new AbortController()
    stream.onAbort(() => ac.abort())
    try {
      const text = await provider.write(b, (d) => void stream.writeSSE({ event: 'delta', data: JSON.stringify({ text: d }) }), ac.signal)
      await stream.writeSSE({ event: 'done', data: JSON.stringify({ text, ...(provider.rulesFollowed ? { rules: provider.rulesFollowed } : {}) }) })
    } catch (err) {
      if (!ac.signal.aborted) {
        const e = err instanceof HttpError ? { error: err.message, code: err.code } : { error: 'AI request failed', code: 'server' }
        if (!(err instanceof HttpError)) log.error('ai write failed', { err })
        await stream.writeSSE({ event: 'error', data: JSON.stringify(e) })
      }
    }
  })
})

export const BriefSchema = z.object({
  title: z.string().max(200),
  audience: z.string().max(500).default(''),
  goal: z.string().max(1000).default(''),
  tone: z.string().max(200).default('warm'),
  template: z.string().max(60).default('studio-dark'),
  voice: z.string().max(80).default('af_heart'),
  aspect: z.enum(['16:9', '9:16', '1:1']).default('16:9'),
  notes: z.string().max(4000).optional(),
  source: z.enum(['recordings', 'idea']).optional(),
  idea: z.string().max(PRODUCE_LIMITS.ideaChars).optional(),
  lengthSec: z.number().int().min(15).max(600).optional(),
  visualKinds: z.array(z.enum(['motion', 'diagram', 'animation', 'drawn', 'library', 'image', 'photo', 'stock', 'aiVideo'])).max(10).optional(),
  drawingStyle: z.enum(DRAWING_STYLES.map((s) => s.id) as [string, ...string[]]).optional(),
  aiLook: z.enum(AI_LOOKS.map((l) => l.id) as [string, ...string[]]).optional(),
  motion: z.enum(['full']).optional(),
  flow: z.boolean().optional(),
  longShots: z.boolean().optional(),
  brandKitId: z.string().max(80).optional(),
  // a composed style, or a library song ('library': the one that suits the tone; 'library:<id>': that one)
  music: z.enum(['off', 'auto', 'library', ...MUSIC_STYLES.map((m) => m.id), ...MUSIC_LIBRARY.map((t) => `library:${t.id}`)]).optional(),
  logoStamp: z.boolean().optional(),
  soundEffects: z.boolean().optional(),
  // time reveals to the music (part 5c; absent: on whenever there is music)
  onBeat: z.boolean().optional(),
  narration: z.boolean().optional(),
  captions: z.boolean().optional(),
  onScreenText: z.boolean().optional(),
  cards: z.boolean().optional(),
  captionPreset: z.enum(CAPTION_PRESETS.map((c) => c.id) as [string, ...string[]]).optional(),
  captionFont: z.enum(FONTS as unknown as [string, ...string[]]).optional(),
  captionSize: z.enum(['small', 'medium', 'large']).optional(),
  captionPosition: z.enum(['top', 'middle', 'bottom']).optional(),
})

aiRoutes.post('/produce/script', async (c) => {
  const u = requireUser(c)
  const b = await body(c, z.object({ projectId: z.string().min(1), assetIds: z.array(z.string()).max(PRODUCE_LIMITS.recordings).default([]), brief: BriefSchema }))
  // recordings mode needs at least one; idea mode needs the idea (or at least a title)
  if (b.brief.source !== 'idea' && !b.assetIds.length) throw new HttpError(400, 'invalid', 'Add at least one recording, or make the video from an idea')
  if (b.brief.source === 'idea' && !(b.brief.idea?.trim() || b.brief.title.trim())) throw new HttpError(400, 'invalid', 'Describe the idea for the video')
  const row = await loadProjectRow(b.projectId)
  await requireRole(u.id, row.workspaceId, 'editor')
  await requireProvider(row.workspaceId, 'script')
  await assertQueueRoom(row.workspaceId)
  await limitAi(u.id, row.workspaceId)
  const j = await enqueue('ai.produce.script', { ...b, brief: { ...b.brief, voice: validVoice(b.brief.voice) } }, { workspaceId: row.workspaceId, userId: u.id, projectId: row.id, message: 'Writing script' })
  return c.json(jobDto(j))
})

export const SceneSchema = z.object({
  id: z.string().min(1).max(20),
  title: z.string().max(200),
  headline: z.string().max(300),
  narration: z.string().min(1).max(PRODUCE_LIMITS.narrationChars),
  footage: z.array(z.object({ assetId: z.string(), start: z.number().min(0), end: z.number().min(0) })).max(PRODUCE_LIMITS.footagePerScene),
  visuals: z.string().max(2000).optional(),
  visual: VisualSchema.optional(),
  voice: z.object({ assetId: z.string(), duration: z.number() }).optional(),
  narrator: z.object({ voice: z.string().max(80).optional(), speed: z.number().min(0.5).max(2).optional() }).optional(),
})

/**
 * The wizard's brief and script edits, saved to the project's `ai` as they're typed, so another tab or device resumes
 * them. Only `ai` changes (on the latest version): the timeline and everything else stay as they are.
 */
aiRoutes.put('/produce/draft', async (c) => {
  const u = requireUser(c)
  // a scene still being written may have no narration yet
  const DraftScene = SceneSchema.extend({ narration: z.string().max(PRODUCE_LIMITS.narrationChars) })
  const b = await body(c, z.object({ projectId: z.string().min(1), brief: BriefSchema, scenes: z.array(DraftScene).max(100), scriptBrief: BriefSchema.optional() }))
  const row = await loadProjectRow(b.projectId)
  await requireRole(u.id, row.workspaceId, 'editor')
  const brief = { ...b.brief, voice: validVoice(b.brief.voice) }
  // the version it makes says who wrote it (the wizard's script versions list them, A-7)
  const saved = await saveOnLatest(
    row.id,
    (cur) => ({
      ...cur,
      ai: { ...(cur.ai ?? {}), brief, script: { ...(cur.ai?.script ?? {}), scenes: b.scenes, ...(b.scriptBrief ? { brief: b.scriptBrief } : {}) } },
    }),
    5,
    { userId: u.id },
  )
  return c.json({ version: saved.version })
})

/** What Producer AI can make for this space without recordings (which keys exist, whether stock footage is set up). */
aiRoutes.get('/produce/capabilities', async (c) => {
  const u = requireUser(c)
  const ws = c.req.query('workspaceId')
  if (!ws) throw new HttpError(400, 'invalid', 'workspaceId is required')
  await requireRole(u.id, ws, 'viewer')
  const caps = await generationCapabilities(ws)
  const { blenderCapability } = await import('../media/blender')
  const blender = await blenderCapability(ws)
  // a website (part 6c) is the person's choice for a scene, offered where this server has the browser to record it
  const website: VisualKind[] = websiteAvailable().available ? ['website'] : []
  return c.json({ ...caps, kinds: [...(await allowedVisualKinds(ws, ['motion', 'diagram', 'animation', 'drawn', 'library', 'image', 'photo', 'stock', 'aiVideo'])), ...website], maxAiClips: MAX_AI_CLIPS, maxAiClipsFullMotion: MAX_AI_CLIPS_FULL_MOTION, ...(blender ? { blender } : {}) } satisfies ProduceCapabilities)
})

/** A scene's own narrator voice is checked like the brief's. */
const withValidVoices = (scenes: ScriptScene[]): ScriptScene[] => scenes.map((s) => (s.narrator?.voice ? { ...s, narrator: { ...s.narrator, voice: validVoice(s.narrator.voice) } } : s))

/** The rough cut (step 39): the video with its voice, music and free pictures, and a sketch where a picture costs money. */
aiRoutes.post('/produce/rough', async (c) => {
  const u = requireUser(c)
  const b = await body(c, z.object({ projectId: z.string().min(1), scenes: z.array(SceneSchema).min(1).max(PRODUCE_LIMITS.scenes), brief: BriefSchema, sketch: z.enum(['ai', 'plain']).optional(), renarrate: z.array(z.string().max(20)).max(PRODUCE_LIMITS.scenes).optional() }))
  const row = await loadProjectRow(b.projectId)
  await requireRole(u.id, row.workspaceId, 'editor')
  if (b.sketch !== 'plain') await limitAi(u.id, row.workspaceId)
  return c.json(jobDto(await startRough({ row, userId: u.id, scenes: withValidVoices(b.scenes), brief: { ...b.brief, voice: validVoice(b.brief.voice) }, ...(b.sketch ? { sketch: b.sketch } : {}), ...(b.renarrate?.length ? { renarrate: b.renarrate } : {}) })))
})

/** The rough cut to watch: null when there is none, or what it was made of is gone (a voice deleted from the library). */
aiRoutes.get('/produce/rough', async (c) => {
  const u = requireUser(c)
  const id = c.req.query('projectId')
  if (!id) throw new HttpError(400, 'invalid', 'projectId is required')
  const row = await loadProjectRow(id)
  await requireRole(u.id, row.workspaceId, 'viewer')
  return c.json(await roughView(row))
})

/** One scene changed as a comment on a moment of the rough cut asks. The caller keeps the script; nothing is saved here. */
aiRoutes.post('/produce/revise', async (c) => {
  const u = requireUser(c)
  const b = await body(c, z.object({ projectId: z.string().min(1), brief: BriefSchema, scenes: z.array(SceneSchema).min(1).max(PRODUCE_LIMITS.scenes), sceneId: z.string().min(1).max(20), comment: z.string().trim().min(1).max(1000), at: z.number().finite().min(0).max(3600).optional() }))
  const row = await loadProjectRow(b.projectId)
  await requireRole(u.id, row.workspaceId, 'editor')
  await limitAi(u.id, row.workspaceId)
  return c.json(await reviseScene({ row, brief: b.brief, scenes: b.scenes, sceneId: b.sceneId, comment: b.comment, at: b.at, signal: c.req.raw.signal }))
})

aiRoutes.post('/produce/assemble', async (c) => {
  const u = requireUser(c)
  const b = await body(
    c,
    z.object({
      projectId: z.string().min(1),
      scenes: z.array(SceneSchema).min(1).max(PRODUCE_LIMITS.scenes),
      brief: BriefSchema.optional(),
      replace: z.boolean().optional(),
      intoCopy: z.boolean().optional(),
      renarrate: z.array(z.string().max(20)).max(PRODUCE_LIMITS.scenes).optional(),
    }),
  )
  const row = await loadProjectRow(b.projectId)
  await requireRole(u.id, row.workspaceId, 'editor')
  // One assembly of a video at a time. A second one (another tab, a page that lost touch with the first and offers
  // "Try again", a press whose answer never arrived) would pay for the same voices and drawings again and then fight
  // the first over the timeline: the caller is told which job is already making it, and follows that one. Into a
  // copy is another video.
  if (!b.intoCopy) {
    const going = await activeJob(row.id, 'ai.produce.assemble')
    if (going) throw new HttpError(409, 'conflict', 'This video is already being assembled.', { reason: 'assembling', jobId: going.id })
    const rough = await activeJob(row.id, 'ai.produce.rough')
    if (rough) throw new HttpError(409, 'conflict', 'A rough cut of this video is still being made. Stop it, or wait a moment, then make the video.', { reason: 'rough', jobId: rough.id })
  }
  await assertQueueRoom(row.workspaceId)
  // assembling replaces the whole timeline: ask first when it holds edits made since the last assembly
  if (!b.replace && !b.intoCopy && editedSinceAssembly(row.doc)) {
    throw new HttpError(409, 'conflict', 'This project was edited since it was assembled. Assembling again replaces the whole timeline, including those edits.', { reason: 'edited' })
  }
  let target = row
  if (b.intoCopy) {
    const doc = withFreshIds(row.doc, uid('p'))
    doc.name = `${row.name} copy`.slice(0, 200)
    target = await insertProject({ workspaceId: row.workspaceId, userId: u.id, doc, kind: row.kind })
  }
  // the brief as it is on screen (voice, look, title): not the one the script was written from
  const brief = b.brief ? { ...b.brief, voice: validVoice(b.brief.voice) } : undefined
  const scenes = withValidVoices(b.scenes)
  const input: AssembleJobInput = { projectId: target.id, scenes, ...(brief ? { brief } : {}), base: timelineFingerprint(target.doc), ...(b.renarrate?.length ? { renarrate: b.renarrate } : {}) }
  const j = await enqueue('ai.produce.assemble', { ...input }, { workspaceId: row.workspaceId, userId: u.id, projectId: target.id, message: 'Assembling' })
  return c.json(jobDto(j))
})

aiRoutes.post('/assistant', async (c) => {
  const u = requireUser(c)
  const b = await body(
    c,
    z.object({
      projectId: z.string().min(1),
      project: z.looseObject({ id: z.string(), tracks: z.array(z.unknown()), assets: z.record(z.string(), z.unknown()) }),
      playhead: z.number().min(0).default(0),
      selection: z.array(z.string()).default([]),
      messages: z.array(z.object({ role: z.enum(['user', 'assistant']), text: z.string().max(20000) })).min(1).max(100),
    }),
  )
  const row = await loadProjectRow(b.projectId)
  await requireRole(u.id, row.workspaceId, 'editor')
  const provider = await requireProvider(row.workspaceId, 'assistant', { rules: 'all' })
  await limitAi(u.id, row.workspaceId)
  const wsId = row.workspaceId
  const req = b as unknown as AssistantRequest
  return streamSSE(c, async (stream) => {
    const ac = new AbortController()
    stream.onAbort(() => ac.abort())
    const step = inlineContext({ id: 'assistant', kind: 'ai.transcribe', workspaceId: wsId, userId: u.id, projectId: row.id, input: {} }, ac.signal)
    const env = {
      transcribe: async (assetId: string) => {
        const a = await loadAsset(assetId)
        if (a.workspaceId !== wsId) throw notFound('Asset not found')
        return ensureTranscript(assetId, step, { exact: true })
      },
      tts: async (text: string, voice: string, speed: number) => {
        const r = await synthesizeToAsset({ workspaceId: wsId, userId: u.id, projectId: row.id, text, voice, speed }, step)
        return { asset: r.asset.asset, duration: r.duration }
      },
      desktop: ctx().config.mode === 'desktop',
    }
    try {
      const result = await runAssistant(
        provider,
        { ...req, project: req.project as Project },
        env,
        {
          text: (d) => void stream.writeSSE({ event: 'text', data: JSON.stringify({ delta: d }) }),
          tool: (name, summary) => void stream.writeSSE({ event: 'tool', data: JSON.stringify({ name, summary }) }),
        },
        ac.signal,
      )
      await stream.writeSSE({ event: 'done', data: JSON.stringify(result) })
    } catch (err) {
      if (!ac.signal.aborted) {
        if (!(err instanceof HttpError)) log.error('assistant failed', { err })
        const e = err instanceof HttpError ? { error: err.message, code: err.code } : { error: err instanceof Error ? err.message : 'Assistant failed', code: 'server' }
        await stream.writeSSE({ event: 'error', data: JSON.stringify(e) })
      }
    }
  })
})
