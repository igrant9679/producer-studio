// Smart tools (E-21): what this server can do, and the jobs that make a stabilised, denoised or background-removed copy
// of a clip's media, or a picture sketched in (editors). The editor swaps the copy in when the job is done.
import { Hono } from 'hono'
import * as z from 'zod/v4'
import type { ConversationInfo, JobKind, SmartTool } from '@producer/core'
import { MAX_PEOPLE, NAME_MAX, SKETCH_SECONDS, SKETCH_STYLES, namePeople } from '@producer/core'
import { type AppEnv, requireUser } from '../auth'
import { assetRecord, jobDto } from '../dto'
import { HttpError, body, requireRole } from '../http'
import { enqueue } from '../jobs/queue'
import { assertQueueRoom } from '../limits'
import fs from 'node:fs'
import { ctx } from '../context'
import { builtinMatting, cutOutStill } from '../media/matting'
import { CAMERAS_MAX, conversationMissing, startConversation, startLineUp } from '../media/conversation'
import { TRACK_LIMITS, startTrack } from '../media/track'
import { probe } from '../media/process'
import { smartToolsInfo } from '../media/smartTools'
import { type AssetRow, loadAsset, localSource, mergeAssetMeta, tmpDir } from '../services/assets'
import { assertProjectInWorkspace } from '../services/projects'

/** Mounted at /api/smart-tools. */
export const smartToolsRoutes = new Hono<AppEnv>()

smartToolsRoutes.get('/', async (c) => {
  requireUser(c)
  return c.json(await smartToolsInfo())
})

/** Mounted at /api/assets. */
export const smartRoutes = new Hono<AppEnv>()

const Range = { from: z.number().min(0).max(1e6).optional(), to: z.number().min(0).max(1e6).optional() }
const Level = z.number().min(0).max(100).optional()

const TOOLS: Record<string, { tool: SmartTool; kind: JobKind; schema: z.ZodObject; what: string; kinds: string[] }> = {
  stabilise: { tool: 'stabilise', kind: 'media.stabilise', schema: z.object({ ...Range, smoothing: Level }), what: 'Stabilising', kinds: ['video'] },
  denoise: {
    tool: 'denoise',
    kind: 'media.denoise',
    schema: z.object({ ...Range, target: z.enum(['audio', 'video']), method: z.enum(['afftdn', 'arnndn', 'hqdn3d', 'nlmeans']).optional(), strength: Level, soundOnly: z.boolean().optional() }),
    what: 'Denoising',
    kinds: ['video', 'audio'],
  },
  'remove-background': { tool: 'removeBackground', kind: 'media.bgremove', schema: z.object(Range), what: 'Removing the background of', kinds: ['video'] },
  sketch: {
    tool: 'sketch',
    kind: 'media.sketch',
    schema: z.object({ style: z.enum(SKETCH_STYLES.map((s) => s.id) as [string, ...string[]]).optional(), colour: z.boolean().optional(), seconds: z.number().min(SKETCH_SECONDS.min).max(SKETCH_SECONDS.max).optional() }),
    what: 'Sketching',
    kinds: ['image'],
  },
  // the whole file, so the copy lines up with the original and every piece of a cut recording can take it
  voice: { tool: 'voice', kind: 'media.voice', schema: z.object({}), what: 'Polishing the voice of', kinds: ['video', 'audio'] },
}

const WRONG_KIND: Record<SmartTool, string> = {
  stabilise: 'Stabilisation works on video clips',
  denoise: 'Denoising works on video and sound clips',
  removeBackground: 'Background removal works on video clips',
  sketch: 'Sketch it in works on pictures',
  voice: 'Polish the voice works on video and sound clips',
}

smartRoutes.post('/:id/:tool{stabilise|denoise|remove-background|sketch|voice}', async (c) => {
  const u = requireUser(c)
  const t = TOOLS[c.req.param('tool')]
  const a = await loadAsset(c.req.param('id'))
  await requireRole(u.id, a.workspaceId, 'editor')
  const b = (await body(c, t.schema)) as { from?: number; to?: number; target?: 'audio' | 'video'; method?: string }
  if (!t.kinds.includes(a.kind)) throw new HttpError(400, 'invalid', WRONG_KIND[t.tool])
  if (a.status !== 'ready') throw new HttpError(409, 'conflict', 'This clip is still being processed')
  if (b.from !== undefined && b.to !== undefined && b.to <= b.from) throw new HttpError(400, 'invalid', 'The range must end after it starts')
  // say what is missing now, not after the job has waited its turn
  const info = await smartToolsInfo()
  if (t.tool === 'stabilise' && !info.stabilise) throw new HttpError(501, 'server', info.why.stabilise!)
  if (t.tool === 'removeBackground' && !info.removeBackground.available) throw new HttpError(501, 'server', info.why.removeBackground!)
  if (t.tool === 'sketch' && !info.sketch.available) throw new HttpError(501, 'server', info.why.sketch!)
  if (t.tool === 'voice') {
    if (!info.voice.available) throw new HttpError(501, 'server', info.why.voice!)
    if (a.meta?.hasAudio === false) throw new HttpError(400, 'invalid', 'This clip has no sound to polish')
  }
  if (t.tool === 'denoise') {
    if (b.target === 'video' && a.kind !== 'video') throw new HttpError(400, 'invalid', 'A sound clip has no picture to clean')
    const offered: string[] = b.target === 'video' ? info.denoise.video : info.denoise.audio
    if (!offered.length) throw new HttpError(501, 'server', info.why.denoise ?? 'Denoising is not available on this server')
    if (b.method && !offered.includes(b.method)) throw new HttpError(400, 'invalid', `This server can't denoise with ${b.method}: it offers ${offered.join(', ')}`)
    if (b.target === 'audio' && a.meta?.hasAudio === false) throw new HttpError(400, 'invalid', 'This clip has no sound to clean')
  }
  await assertQueueRoom(a.workspaceId)
  const j = await enqueue(t.kind, { ...b, assetId: a.id, workspaceId: a.workspaceId }, { workspaceId: a.workspaceId, userId: u.id, projectId: a.projectId, message: `${t.what} ${a.name}` })
  return c.json(jobDto(j))
})

/** Stills worked out at once on this server, and how many may wait (each holds the processor for a second or two). */
export const STILL_LIMITS = { running: 1, waiting: 4, seconds: 60 }
let stillsRunning = 0
const stillQueue: Array<() => void> = []

/** A turn for one still (waits while another is worked out), released by the function it returns. */
async function stillTurn(): Promise<() => void> {
  if (stillsRunning >= STILL_LIMITS.running) {
    if (stillQueue.length >= STILL_LIMITS.waiting) throw new HttpError(429, 'quota', 'The server is busy with other previews. Try again in a moment.')
    await new Promise<void>((r) => stillQueue.push(r))
  }
  stillsRunning++
  return () => {
    stillsRunning--
    stillQueue.shift()?.()
  }
}

/** Where ffmpeg reads the clip from: its file here, or a short-lived link to the bucket (it seeks, so only the frame is read). */
async function stillInput(row: AssetRow, work: string): Promise<string> {
  const s = ctx().storage
  if (!s.localPath && s.presignGet) return s.presignGet(row.sourceKey, { expiresSec: 600 })
  return localSource(row, work)
}

/**
 * Follow the speaker (roadmap step 7, part 7b): where the person's head is, about twice a second, over parts of a
 * video (a short's moments), from the cut-out model. The job ('media.track') returns the samples; the browser makes the
 * camera from them. 501 without the built-in model.
 */
smartRoutes.post('/:id/track', async (c) => {
  const u = requireUser(c)
  const a = await loadAsset(c.req.param('id'))
  await requireRole(u.id, a.workspaceId, 'editor')
  const range = z.object({ start: z.number().min(0).max(1e6), end: z.number().min(0).max(1e6) }).refine((r) => r.end > r.start && r.end - r.start <= TRACK_LIMITS.rangeSeconds, 'Each part is at most three minutes long')
  const b = await body(c, z.object({ ranges: z.array(range).min(1).max(TRACK_LIMITS.ranges) }))
  const j = await startTrack(a, u.id, b.ranges)
  return c.json(jobDto(j))
})

/**
 * Conversations (roadmap step 16). Who speaks when in a recording and where each sits, as far as it is known: null
 * until the job ('media.conversation') has listened. The names are the person's own; nothing recognises anybody.
 */
smartRoutes.get('/:id/conversation', async (c) => {
  const u = requireUser(c)
  const a = await loadAsset(c.req.param('id'))
  await requireRole(u.id, a.workspaceId, 'viewer')
  const why = conversationMissing()
  const known = a.meta?.conversation
  return c.json({ conversation: known?.people.length ? known : null, ...(why ? { missing: why } : {}) } satisfies ConversationInfo)
})

const Count = z.number().int().min(1).max(MAX_PEOPLE).optional()

smartRoutes.post('/:id/conversation', async (c) => {
  const u = requireUser(c)
  const a = await loadAsset(c.req.param('id'))
  await requireRole(u.id, a.workspaceId, 'editor')
  const b = await body(c, z.object({ count: Count }))
  return c.json(jobDto(await startConversation(a, u.id, b.count)))
})

/** Names given, places in the picture put right. Two given the same name become one person; the transcript follows. */
smartRoutes.patch('/:id/conversation', async (c) => {
  const u = requireUser(c)
  const a = await loadAsset(c.req.param('id'))
  await requireRole(u.id, a.workspaceId, 'editor')
  const b = await body(c, z.object({ people: z.array(z.object({ id: z.string().max(20), name: z.string().max(NAME_MAX * 2).optional(), seat: z.string().max(20).nullable().optional() })).max(MAX_PEOPLE) }))
  if (!a.meta?.conversation?.people.length) throw new HttpError(409, 'conflict', 'Nobody has worked out who speaks in this recording yet')
  const r = namePeople(a.meta.conversation, a.meta.transcript, b.people)
  const row = await mergeAssetMeta(a.id, { conversation: r.conversation, ...(r.transcript ? { transcript: r.transcript } : {}) })
  return c.json({ conversation: r.conversation, asset: assetRecord(row) })
})

/** One conversation recorded with several cameras (or a camera and a recorder): lined up by their sound, then as above. */
smartRoutes.post('/line-up', async (c) => {
  const u = requireUser(c)
  const b = await body(c, z.object({ assetIds: z.array(z.string().max(80)).min(2).max(CAMERAS_MAX), count: Count, sound: z.string().max(80).optional(), projectId: z.string().max(80).optional() }))
  const rows = await Promise.all(b.assetIds.map(loadAsset))
  for (const a of rows) await requireRole(u.id, a.workspaceId, 'editor')
  if (new Set(rows.map((a) => a.workspaceId)).size > 1) throw new HttpError(400, 'invalid', 'The recordings must be in the same space')
  if (b.projectId) await assertProjectInWorkspace(b.projectId, rows[0].workspaceId)
  return c.json(jobDto(await startLineUp(rows, u.id, { count: b.count, sound: b.sound, projectId: b.projectId })))
})

/**
 * The cut-out on one still (part 6d's preview): `at` seconds into the clip's file, the person cut out by the built-in
 * model, back in a second or two as two pictures (the cut-out with transparency, and the frame for a blurred background).
 */
smartRoutes.post('/:id/cut-out-still', async (c) => {
  const u = requireUser(c)
  const a = await loadAsset(c.req.param('id'))
  await requireRole(u.id, a.workspaceId, 'editor')
  const b = await body(c, z.object({ at: z.number().min(0).max(1e6) }))
  if (a.kind !== 'video') throw new HttpError(400, 'invalid', WRONG_KIND.removeBackground)
  if (a.status !== 'ready') throw new HttpError(409, 'conflict', 'This clip is still being processed')
  const builtin = builtinMatting()
  if (!builtin.available) throw new HttpError(501, 'server', `The preview needs Producer’s built-in cut-out model: ${builtin.why ?? 'it isn’t on this server.'}`)
  const release = await stillTurn()
  const work = tmpDir('still')
  // a time limit only: a request's own signal can read as aborted once its body has been read on some Node versions
  const signal = AbortSignal.timeout(STILL_LIMITS.seconds * 1000)
  try {
    const src = await stillInput(a, work)
    const info = await probe(src, signal)
    const width = info.width ?? a.meta?.width ?? 1920
    const height = info.height ?? a.meta?.height ?? 1080
    const duration = info.duration ?? a.meta?.duration
    // the last frame starts a little before the end
    const at = duration ? Math.max(0, Math.min(b.at, duration - 0.1)) : b.at
    const t0 = performance.now()
    const s = await cutOutStill({ input: src, at, width, height, work, signal })
    return c.json({
      at,
      width: s.width,
      height: s.height,
      cutout: `data:image/png;base64,${s.cutout.toString('base64')}`,
      frame: `data:image/jpeg;base64,${s.frame.toString('base64')}`,
      ms: Math.round(performance.now() - t0),
      // the owner's own removal tool makes the whole clip's cut-out, not this model
      ...(ctx().config.bgRemovalCmd ? { note: 'This preview uses Producer’s built-in model; your server’s own removal tool makes the whole clip’s cut-out, so its edge may differ.' } : {}),
    })
  } catch (err) {
    if (signal.aborted) throw new HttpError(504, 'server', 'The preview took too long. Try again, or cut out the whole clip.')
    throw err
  } finally {
    release()
    fs.rm(work, { recursive: true, force: true }, () => undefined)
  }
})
