import path from 'node:path'
import { Readable } from 'node:stream'
import { type Context, Hono } from 'hono'
import { and, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm'
import * as z from 'zod/v4'
import { type EmptyTrashResult, type TrashResult, type UploadTicket, followNames } from '@producer/core'
import { type AppEnv, requireUser } from '../auth'
import { ctx } from '../context'
import { DEMO_SPACE, DEMO_USER } from '../demos/ids'
import { assets } from '../db/schema'
import { assetEditable, assetRecord, jobDto } from '../dto'
import { changedMeanwhile, checkIfMatch, matchRequired } from '../etag'
import { HttpError, body, invalid, requireRole, memberRole, notFound } from '../http'
import { sharedClip } from '../services/problems'
import { newId } from '../ids'
import { assertStorageRoom } from '../limits'
import { cancelJobsOfAsset, enqueue } from '../jobs/queue'
import { waveformKey } from '../media/process'
import { assertVariant, serveObject, type Variant } from '../media/serve'
import { waveformBytes } from '../media/waveform'
import { type AssetRow, assetDirs, assetPrefix, emitAsset, extFor, hashObject, kindFromMime, loadAsset, updateAsset, uploadMime } from '../services/assets'
import { PartSizeError, UploadTooLargeError } from '../storage'
import { dropSession, finishSession, MULTIPART_MAX_PARTS, openSession, partBytes, partUrls, planOf, sessionOf, SINGLE_PUT_MAX, uploadedParts } from '../services/uploads'
import { abortUpload } from '../services/asset-recovery'
import { assertProjectInWorkspace } from '../services/projects'
import { afterCursor, pageOrder, pageQuery, toPage } from '../paging'
import { assetUsage, removeAssets, setAssetTrashed, trashedAssets } from '../services/library'

export const uploadRoutes = new Hono<AppEnv>()

uploadRoutes.post('/', async (c) => {
  const u = requireUser(c)
  const b = await body(
    c,
    z.object({
      workspaceId: z.string().min(1),
      filename: z.string().min(1).max(300),
      mime: z.string().max(120).default('application/octet-stream'),
      size: z.number().int().min(0),
      projectId: z.string().optional(),
      /** Client-generated global id (desktop replicas keep their asset ids). */
      assetId: z.string().regex(/^[A-Za-z0-9_-]{6,80}$/).optional(),
      sha256: z.string().regex(/^[a-f0-9]{64}$/i).optional(),
      /** Desktop replicas keep how the asset was made (generated voiceovers stay in Voice Studio's history). */
      origin: z.enum(['upload', 'tts', 'voicestudio', 'dub', 'ai', 'stock', 'freeze']).optional(),
      tts: z.object({ text: z.string().max(10000), voice: z.string().max(80), speed: z.number().min(0.5).max(2) }).optional(),
      /** Send it in parts that can be resumed (P-5). */
      multipart: z.boolean().optional(),
      /** The size of each part in MB, 5 to 64 (step 28: smaller parts lose less on a weak connection); default 16. */
      partMb: z.number().int().min(5).max(64).optional(),
    }),
  )
  await requireRole(u.id, b.workspaceId, 'editor')
  await assertProjectInWorkspace(b.projectId, b.workspaceId)
  let retry: AssetRow | undefined
  if (b.assetId) {
    const existing = (await ctx().db.select().from(assets).where(eq(assets.id, b.assetId)).limit(1))[0]
    if (existing) {
      // a replica re-pushing its own asset learns it's there; another workspace's id gets a plain conflict
      if (existing.workspaceId !== b.workspaceId) throw new HttpError(409, 'conflict', 'This asset id is taken')
      // ...unless its earlier upload never arrived (connection dropped, or given up on without the file): send it again
      const arrived = existing.status !== 'uploading' && (existing.status !== 'error' || (await ctx().storage.stat(existing.sourceKey)))
      if (arrived) throw new HttpError(409, 'conflict', 'This asset already exists', { exists: true, asset: assetRecord(existing), sha256: existing.sha256 ?? undefined })
      retry = existing
    }
  }
  const max = ctx().config.maxUploadBytes
  if (b.size > max) throw new HttpError(413, 'quota', `File is larger than the ${Math.round(max / 1024 / 1024)} MB upload limit`)
  await assertStorageRoom(b.workspaceId, b.size - (retry?.size ?? 0))
  const mime = uploadMime(b.mime, b.filename)
  if (!mime) throw new HttpError(415, 'invalid', 'Only video, audio and image files can be uploaded')
  // a bucket takes at most 5 GB in one PUT: anything bigger goes in parts
  if (!b.multipart && ctx().storage.presignPut && b.size > SINGLE_PUT_MAX)
    throw new HttpError(413, 'quota', 'Files over 5 GB have to be sent in parts, which this version of the app can’t do. Update the app and upload it again.')
  if (retry) {
    // same row and storage key; a fresh ticket (and a fresh clock for the abandoned-upload sweep)
    const [row] = await ctx()
      .db.update(assets)
      .set({ status: 'uploading', error: null, size: b.size, sha256: b.sha256?.toLowerCase() ?? retry.sha256, updatedAt: Date.now() })
      .where(eq(assets.id, retry.id))
      .returning()
    emitAsset(row)
    return c.json(await uploadTicket(row, b.size, b.multipart, b.partMb))
  }
  const ext = extFor(b.filename, mime)
  const id = b.assetId ?? newId('as')
  const key = `${assetPrefix(b.workspaceId, id)}/source${ext}`
  const now = Date.now()
  const [row] = await ctx()
    .db.insert(assets)
    .values({
      id,
      workspaceId: b.workspaceId,
      projectId: b.projectId ?? null,
      kind: kindFromMime(mime, b.filename),
      name: path.basename(b.filename).slice(0, 200),
      mime,
      size: b.size,
      status: 'uploading',
      origin: b.origin ?? 'upload',
      sourceKey: key,
      meta: b.tts ? { tts: b.tts } : {},
      sha256: b.sha256?.toLowerCase() ?? null,
      createdBy: u.id,
      createdAt: now,
      updatedAt: now,
    })
    .returning()
  emitAsset(row)
  return c.json(await uploadTicket(row, b.size, b.multipart, b.partMb))
})

/**
 * The demo videos' own browser opens this server as 127.0.0.1, an address the bucket's CORS rightly refuses: what its
 * account uploads goes through this server (and what it plays comes through it, below).
 */
const throughServer = (row: Pick<AssetRow, 'createdBy' | 'workspaceId'>) => row.createdBy === DEMO_USER && row.workspaceId === DEMO_SPACE

/** Where the file goes: one signed PUT, or (`multipart`, P-5) a resumable upload in parts. */
async function uploadTicket(row: AssetRow, size: number, multipart?: boolean, partMb?: number): Promise<UploadTicket> {
  const storage = ctx().storage
  const { id, sourceKey: key, mime } = row
  if (multipart) {
    const { session, done } = await openSession(row, size, partMb)
    return { assetId: id, url: `/api/uploads/${id}/parts`, method: 'PUT', headers: {}, multipart: planOf(session, done) }
  }
  // sent in one piece this time: parts of an earlier try are no longer needed
  const old = await sessionOf(id)
  if (old) await dropSession(old)
  return storage.presignPut && !throughServer(row)
    ? { assetId: id, url: await storage.presignPut(key, mime, { size }), method: 'PUT', headers: { 'content-type': mime } }
    : { assetId: id, url: `/api/uploads/${id}/data`, method: 'PUT', headers: { 'content-type': mime } }
}

/** A resumable upload's session, for an editor of its space, while the clip is still being uploaded. */
async function openUpload(c: Context<AppEnv>) {
  const u = requireUser(c)
  const row = await loadAsset(c.req.param('assetId') ?? '')
  await requireRole(u.id, row.workspaceId, 'editor')
  const session = await sessionOf(row.id)
  if (!session) throw new HttpError(409, 'conflict', 'This clip has no upload in parts under way. Start the upload again.')
  if (row.status !== 'uploading') throw new HttpError(409, 'conflict', row.status === 'error' ? 'This upload was stopped. Choose the file again to carry on.' : 'This upload has already been completed')
  return { row, session }
}

// Which parts of a resumable upload have arrived (a client carrying on after a drop or a reload).
uploadRoutes.get('/:assetId/parts', async (c) => {
  const { session } = await openUpload(c)
  return c.json(planOf(session, await uploadedParts(session)))
})

// URLs for parts of a resumable upload: each takes exactly its part's bytes.
uploadRoutes.post('/:assetId/parts', async (c) => {
  const { session } = await openUpload(c)
  const b = await body(c, z.object({ parts: z.array(z.number().int().min(1).max(MULTIPART_MAX_PARTS)).min(1).max(100) }))
  return c.json({ parts: await partUrls(session, b.parts) })
})

// Local-storage target for one part: exactly its bytes, or nothing is kept.
uploadRoutes.put('/:assetId/parts/:n', async (c) => {
  const { session } = await openUpload(c)
  const n = Number(c.req.param('n'))
  const size = partBytes(session, n)
  if (!size) throw invalid(`There is no part ${c.req.param('n')}`)
  const storage = ctx().storage
  if (!storage.putPart) throw new HttpError(409, 'conflict', 'Parts of this upload go straight to storage: ask for their URLs')
  const raw = c.req.raw.body
  if (!raw) throw invalid('Empty upload body')
  try {
    await storage.putPart(session.key, session.uploadId, n, Readable.fromWeb(raw as import('node:stream/web').ReadableStream), size)
    return c.json({ ok: true, partNumber: n, size })
  } catch (err) {
    if (err instanceof UploadTooLargeError) throw new HttpError(413, 'quota', `Part ${n} is larger than the ${size} bytes it should be`)
    if (err instanceof PartSizeError) throw new HttpError(400, 'invalid', `Part ${n} arrived cut short: send it again`)
    throw err
  }
})

// Local-storage upload target: stream the request body to disk with a size cap.
uploadRoutes.put('/:assetId/data', async (c) => {
  const u = requireUser(c)
  const row = await loadAsset(c.req.param('assetId'))
  await requireRole(u.id, row.workspaceId, 'editor')
  if (row.status !== 'uploading') throw new HttpError(409, 'conflict', 'This upload has already been completed')
  const raw = c.req.raw.body
  if (!raw) throw invalid('Empty upload body')
  const max = ctx().config.maxUploadBytes
  try {
    const { size } = await ctx().storage.put(row.sourceKey, Readable.fromWeb(raw as import('node:stream/web').ReadableStream), { contentType: row.mime, maxBytes: max })
    await ctx().db.update(assets).set({ size, updatedAt: Date.now() }).where(eq(assets.id, row.id))
    return c.json({ ok: true, size })
  } catch (err) {
    if (err instanceof UploadTooLargeError) throw new HttpError(413, 'quota', err.message)
    throw err
  }
})

export const assetRoutes = new Hono<AppEnv>()

/**
 * Empty the media trash (A-14): the only way clips are removed for good by hand. All trashed clips of the space, or
 * only `ids` (each must be in the trash). Exports made of them go too.
 */
assetRoutes.post('/trash/empty', async (c) => {
  const u = requireUser(c)
  const b = await body(c, z.object({ workspaceId: z.string().min(1), ids: z.array(z.string().max(100)).max(1000).optional() }))
  await requireRole(u.id, b.workspaceId, 'editor')
  const rows = await trashedAssets(b.workspaceId, b.ids)
  if (b.ids && rows.length !== new Set(b.ids).size) throw new HttpError(409, 'conflict', 'Only clips in the trash can be deleted for good. Move them to the trash first.')
  const res: EmptyTrashResult = await removeAssets(rows)
  return c.json(res)
})

assetRoutes.post('/:id/complete', async (c) => {
  const u = requireUser(c)
  const row = await loadAsset(c.req.param('id'))
  await requireRole(u.id, row.workspaceId, 'editor')
  if (row.status !== 'uploading' && row.status !== 'error') return c.json(assetRecord(row))
  // a resumable upload: its parts become the file (refused, naming what's missing, until all have arrived)
  const session = await sessionOf(row.id)
  if (session) await finishSession(session)
  const st = await ctx().storage.stat(row.sourceKey)
  if (!st) throw new HttpError(409, 'conflict', 'Upload has not arrived yet — PUT the file to the ticket URL first')
  // the bucket only takes the signed length, but tickets from before that (or other storage) could carry more
  const max = ctx().config.maxUploadBytes
  if (st.size > max) {
    await ctx().storage.delete(row.sourceKey).catch(() => undefined)
    const msg = `This file is larger than the ${Math.round(max / 1024 / 1024)} MB upload limit`
    await updateAsset(row.id, { status: 'error', error: `${msg}.` })
    throw new HttpError(413, 'quota', msg)
  }
  // content hash: computed here for local storage (streamed), or by asset.process for S3
  let hash = row.sha256
  if (ctx().storage.localPath) {
    const actual = await hashObject(row.sourceKey)
    if (hash && hash !== actual) throw new HttpError(400, 'invalid', 'Uploaded bytes do not match the declared sha256')
    hash = actual
  }
  // one conditional update: of two `complete` calls at once, only one moves the clip on and queues processing
  const [claimed] = await ctx()
    .db.update(assets)
    .set({ status: 'processing', size: st.size, error: null, sha256: hash, updatedAt: Date.now() })
    .where(and(eq(assets.id, row.id), inArray(assets.status, ['uploading', 'error'])))
    .returning()
  if (!claimed) return c.json(assetRecord(await loadAsset(row.id)))
  emitAsset(claimed)
  await enqueue('asset.process', { assetId: row.id }, { workspaceId: row.workspaceId, userId: u.id, projectId: row.projectId, message: 'Processing upload' })
  return c.json(assetRecord(claimed))
})

// The browser's PUT to storage failed (refused, network, tab closing): say so now instead of "processing" forever.
assetRoutes.post('/:id/abort', async (c) => {
  const u = requireUser(c)
  const row = await loadAsset(c.req.param('id'))
  await requireRole(u.id, row.workspaceId, 'editor')
  const b = await body(c, z.object({ reason: z.string().max(300).optional() }))
  // a resumable upload stopped by the person (a dropped connection doesn't call this: it carries on later) loses its parts
  const session = await sessionOf(row.id)
  if (session) await dropSession(session)
  await abortUpload(row.id, b.reason ?? '')
  return c.json(assetRecord(await loadAsset(row.id)))
})

assetRoutes.get('/', async (c) => {
  const u = requireUser(c)
  const workspaceId = c.req.query('workspaceId')
  if (!workspaceId) throw invalid('workspaceId is required')
  await requireRole(u.id, workspaceId, 'viewer')
  const kind = c.req.query('kind')
  const { limit, after } = pageQuery(c)
  // the library, or (?trashed=1) the media trash
  const conds = [eq(assets.workspaceId, workspaceId), c.req.query('trashed') === '1' ? isNotNull(assets.trashedAt) : isNull(assets.trashedAt)]
  if (kind) conds.push(eq(assets.kind, kind))
  // on the screens of the demo videos, only what was uploaded: not the clips and exports of the demos made before
  if (u.id === DEMO_USER && workspaceId === DEMO_SPACE) conds.push(eq(assets.origin, 'upload'))
  const from = afterCursor(assets.createdAt, assets.id, after)
  if (from) conds.push(from)
  const rows = await ctx()
    .db.select()
    .from(assets)
    .where(and(...conds))
    .orderBy(...pageOrder(assets.createdAt, assets.id))
    .limit(limit + 1)
  // light records: a list of clips never carries their transcripts (GET /api/assets/:id does)
  return c.json(toPage(rows, limit, (r) => [r.createdAt, r.id], (r) => assetRecord(r, { light: true })))
})

assetRoutes.get('/:id', async (c) => {
  const u = requireUser(c)
  const row = await loadAsset(c.req.param('id'))
  await requireRole(u.id, row.workspaceId, 'viewer')
  const rec = assetRecord(row)
  c.header('ETag', rec.etag!)
  return c.json(rec)
})

/** A clip's transcript as a desktop sends one it made (PATCH /api/assets/:id). */
const TranscriptSchema = z.object({
  language: z.string().max(40),
  engine: z.string().max(80),
  segments: z
    .array(
      z.object({
        start: z.number(),
        end: z.number(),
        text: z.string().max(20_000),
        words: z.array(z.object({ w: z.string().max(400), start: z.number(), end: z.number() })).max(10_000),
        speaker: z.string().max(120).optional(),
      }),
    )
    .max(50_000),
  sounds: z.array(z.object({ start: z.number(), end: z.number() })).max(50_000).optional(),
})

assetRoutes.patch('/:id', async (c) => {
  const u = requireUser(c)
  const row = await loadAsset(c.req.param('id'))
  await requireRole(u.id, row.workspaceId, 'editor')
  const b = await body(
    c,
    z
      .object({ name: z.string().trim().min(1).max(200).optional(), transcript: TranscriptSchema.optional(), projectId: z.string().max(80).nullable().optional() })
      .refine((x) => x.name !== undefined || x.transcript !== undefined || x.projectId !== undefined, 'Nothing to change'),
  )
  // which project's Media panel lists it (null: the library only); not a versioned edit, so no If-Match
  if (b.projectId !== undefined && b.name === undefined && b.transcript === undefined) {
    if (b.projectId) await assertProjectInWorkspace(b.projectId, row.workspaceId)
    const moved = assetRecord(await updateAsset(row.id, { projectId: b.projectId }))
    c.header('ETag', moved.etag!)
    return c.json(moved)
  }
  checkIfMatch(c, assetEditable(row), 'This clip')
  // with If-Match, the write only lands while the name and transcript are still the ones just checked
  const t = row.meta?.transcript
  const only = matchRequired(c)
    ? and(eq(assets.name, row.name), t ? sql`(${assets.meta}->'transcript') = ${JSON.stringify(t)}::jsonb` : sql`(${assets.meta}->'transcript') IS NULL`)
    : undefined
  // somebody renamed on the transcript is renamed in its conversation too
  const talk = row.meta?.conversation
  const people = talk && b.transcript ? { conversation: followNames(talk, t, b.transcript) } : {}
  const rec = assetRecord(
    await updateAsset(row.id, { ...(b.name !== undefined ? { name: b.name } : {}), ...(b.transcript ? { meta: { transcript: b.transcript, ...people } } : {}) }, { only, otherwise: () => changedMeanwhile('This clip') }),
  )
  c.header('ETag', rec.etag!)
  return c.json(rec)
})

/** Delete = into the media trash (A-14): nothing is removed, and projects using the clip keep playing it. */
assetRoutes.delete('/:id', async (c) => {
  const u = requireUser(c)
  const row = await loadAsset(c.req.param('id'))
  await requireRole(u.id, row.workspaceId, 'editor')
  const saved = row.trashedAt != null ? row : await setAssetTrashed(row, true)
  const usage = await assetUsage(row.id, row.workspaceId)
  const res: TrashResult = { ok: true, trashedAt: saved.trashedAt!, usedIn: usage.projects.length }
  return c.json(res)
})

assetRoutes.post('/:id/restore', async (c) => {
  const u = requireUser(c)
  const row = await loadAsset(c.req.param('id'))
  await requireRole(u.id, row.workspaceId, 'editor')
  return c.json(assetRecord(row.trashedAt == null ? row : await setAssetTrashed(row, false), { light: true }))
})

/** Which of the space's projects use the clip (shown before it is deleted, and in the trash). */
assetRoutes.get('/:id/usage', async (c) => {
  const u = requireUser(c)
  const row = await loadAsset(c.req.param('id'))
  await requireRole(u.id, row.workspaceId, 'viewer')
  return c.json(await assetUsage(row.id, row.workspaceId))
})

/**
 * A ready clip copied (or moved: the original goes in the trash) into another space the person edits. A job
 * (asset.copy), so a big file never holds the request: the answer is the job, its result the new clip.
 */
assetRoutes.post('/:id/copy', async (c) => {
  const u = requireUser(c)
  const row = await loadAsset(c.req.param('id'))
  await requireRole(u.id, row.workspaceId, 'editor')
  const b = await body(c, z.object({ workspaceId: z.string().min(1), move: z.boolean().optional() }))
  await requireRole(u.id, b.workspaceId, 'editor')
  if (b.workspaceId === row.workspaceId) throw invalid('Pick another space to copy it to')
  if (row.status !== 'ready') throw new HttpError(409, 'conflict', `“${row.name}” is still ${row.status === 'error' ? 'failed' : 'processing'}: only finished clips can be copied`)
  await assertStorageRoom(b.workspaceId, row.size)
  const j = await enqueue('asset.copy', { assetId: row.id, workspaceId: b.workspaceId, move: !!b.move }, { workspaceId: row.workspaceId, userId: u.id, projectId: null, message: `${b.move ? 'Moving' : 'Copying'} ${row.name}` })
  return c.json(jobDto(j))
})

/**
 * Replace a clip's file in place (A-14): the clip keeps its id and name, so every project using it plays the new
 * file. The new file is uploaded beside the old one; only `replace/complete` swaps them and processes it again. It
 * must be the same kind of media (a video for a video), or the projects' clips would no longer fit.
 */
assetRoutes.post('/:id/replace', async (c) => {
  const u = requireUser(c)
  const row = await loadAsset(c.req.param('id'))
  await requireRole(u.id, row.workspaceId, 'editor')
  const b = await body(c, z.object({ filename: z.string().min(1).max(300), mime: z.string().max(120).default('application/octet-stream'), size: z.number().int().min(0), sha256: z.string().regex(/^[a-f0-9]{64}$/i).optional() }))
  if (row.status === 'uploading' || row.status === 'processing') throw new HttpError(409, 'conflict', 'This clip is still being uploaded or processed. Replace it once it’s ready.')
  const max = ctx().config.maxUploadBytes
  if (b.size > max) throw new HttpError(413, 'quota', `File is larger than the ${Math.round(max / 1024 / 1024)} MB upload limit`)
  const mime = uploadMime(b.mime, b.filename)
  if (!mime) throw new HttpError(415, 'invalid', 'Only video, audio and image files can be uploaded')
  const kind = kindFromMime(mime, b.filename)
  if (kind !== row.kind) throw new HttpError(400, 'invalid', `Replace a ${row.kind} with another ${row.kind}: projects use this clip as one.`)
  const key = `${assetPrefix(row.workspaceId, row.id)}/source-${Date.now().toString(36)}${extFor(b.filename, mime)}`
  await updateAsset(row.id, { meta: { replacing: { key, mime, name: path.basename(b.filename).slice(0, 200), size: b.size, sha256: b.sha256?.toLowerCase(), startedAt: Date.now() } } })
  const storage = ctx().storage
  const ticket: UploadTicket = storage.presignPut
    ? { assetId: row.id, url: await storage.presignPut(key, mime, { size: b.size }), method: 'PUT', headers: { 'content-type': mime } }
    : { assetId: row.id, url: `/api/assets/${row.id}/replace/data`, method: 'PUT', headers: { 'content-type': mime } }
  return c.json(ticket)
})

// Local-storage target for a replacement file.
assetRoutes.put('/:id/replace/data', async (c) => {
  const u = requireUser(c)
  const row = await loadAsset(c.req.param('id'))
  await requireRole(u.id, row.workspaceId, 'editor')
  const next = row.meta?.replacing
  if (!next) throw new HttpError(409, 'conflict', 'Start the replacement first')
  const raw = c.req.raw.body
  if (!raw) throw invalid('Empty upload body')
  try {
    const { size } = await ctx().storage.put(next.key, Readable.fromWeb(raw as import('node:stream/web').ReadableStream), { contentType: next.mime, maxBytes: ctx().config.maxUploadBytes })
    return c.json({ ok: true, size })
  } catch (err) {
    if (err instanceof UploadTooLargeError) throw new HttpError(413, 'quota', err.message)
    throw err
  }
})

assetRoutes.post('/:id/replace/complete', async (c) => {
  const u = requireUser(c)
  const row = await loadAsset(c.req.param('id'))
  await requireRole(u.id, row.workspaceId, 'editor')
  const next = row.meta?.replacing
  if (!next) throw new HttpError(409, 'conflict', 'Start the replacement first')
  const storage = ctx().storage
  const st = await storage.stat(next.key)
  if (!st) throw new HttpError(409, 'conflict', 'The new file has not arrived yet — PUT it to the ticket URL first')
  const max = ctx().config.maxUploadBytes
  if (st.size > max) {
    await storage.delete(next.key).catch(() => undefined)
    throw new HttpError(413, 'quota', `This file is larger than the ${Math.round(max / 1024 / 1024)} MB upload limit`)
  }
  let hash = next.sha256 ?? null
  if (storage.localPath) {
    const actual = await hashObject(next.key)
    if (hash && hash !== actual) throw new HttpError(400, 'invalid', 'Uploaded bytes do not match the declared sha256')
    hash = actual
  }
  // the old file's processing stops; the clip then points at the new file with nothing derived from the old one
  await cancelJobsOfAsset(row.id)
  const old = [row.sourceKey, row.proxyKey, row.thumbKey, row.filmstripKey, row.audioKey, row.meta?.waveformFull ? waveformKey(row) : null].filter((k): k is string => !!k && k !== next.key)
  const [saved] = await ctx()
    .db.update(assets)
    .set({ sourceKey: next.key, mime: next.mime, size: st.size, sha256: hash, status: 'processing', error: null, proxyKey: null, thumbKey: null, filmstripKey: null, audioKey: null, meta: {}, updatedAt: Date.now() })
    .where(eq(assets.id, row.id))
    .returning()
  for (const k of old) await storage.delete(k).catch(() => undefined)
  emitAsset(saved)
  await enqueue('asset.process', { assetId: row.id }, { workspaceId: row.workspaceId, userId: u.id, projectId: row.projectId, message: 'Processing the new file' })
  return c.json(assetRecord(saved))
})

/** Storage key + content type for a media variant, with the documented fallbacks. */
export function variantTarget(row: AssetRow, variant: Variant): { key: string; contentType: string; filename?: string } | null {
  switch (variant) {
    case 'source':
      return { key: row.sourceKey, contentType: row.mime, filename: row.name }
    case 'proxy':
      // a picture's "proxy" is the PNG copy of a format browsers can't draw (TIFF); a sound's, the AAC copy of one
      // they can't play (AIFF, WMA, AMR)
      if (row.proxyKey) return { key: row.proxyKey, contentType: row.kind === 'image' ? (row.proxyKey.endsWith('.jpg') ? 'image/jpeg' : 'image/png') : row.proxyKey.endsWith('.webm') ? 'video/webm' : 'video/mp4' }
      if (row.kind === 'audio' && row.audioKey) return { key: row.audioKey, contentType: 'audio/mp4' }
      return { key: row.sourceKey, contentType: row.mime }
    case 'thumb':
      return row.thumbKey ? { key: row.thumbKey, contentType: 'image/jpeg' } : row.kind === 'image' ? { key: row.sourceKey, contentType: row.mime } : null
    case 'filmstrip':
      return row.filmstripKey ? { key: row.filmstripKey, contentType: 'image/jpeg' } : null
    case 'audio':
      return row.audioKey ? { key: row.audioKey, contentType: 'audio/mp4' } : { key: row.sourceKey, contentType: row.mime }
    case 'waveform':
      return row.meta?.waveformFull ? { key: waveformKey(row), contentType: 'application/octet-stream' } : null
  }
}

export const mediaRoutes = new Hono<AppEnv>()

mediaRoutes.on(['GET', 'HEAD'], '/:assetId/:variant', async (c) => {
  const u = requireUser(c)
  const row = await loadAsset(c.req.param('assetId'))
  // a member; or an operator, for a clip of a project shared with a problem report (step 42)
  if (!(await memberRole(u.id, row.workspaceId)) && !(await sharedClip(u, row))) throw notFound()
  const variant = assertVariant(c.req.param('variant'))
  const target = variantTarget(row, variant)
  if (variant === 'waveform' && !target && row.meta?.waveform?.length) {
    // a clip processed before the full waveform became a file: every peak is still in its metadata
    return c.body(new Uint8Array(waveformBytes(row.meta.waveform)), 200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'private, max-age=3600' })
  }
  if (!target || (row.status === 'uploading' && target.key === row.sourceKey)) throw new HttpError(404, 'not_found', 'This media variant is not available yet')
  if (ctx().config.mode === 'desktop') {
    // cloud media on a desktop replica: fetched on first use (202 while downloading)
    const { desktopMediaResponse } = await import('../desktop/media')
    const r = await desktopMediaResponse(c, row, target.key)
    if (r) return r
  }
  // an export saved with Download (not a range request for more of it): counted, for "ready to post" (step 31)
  if (row.origin === 'render' && c.req.method === 'GET' && c.req.query('download') === '1' && !/^bytes=[1-9]/.test(c.req.header('range') ?? '')) {
    const { recordUsage } = await import('../services/metering')
    void recordUsage([{ workspaceId: row.workspaceId, userId: u.id, metric: 'export.downloads', amount: 1 }]).catch(() => undefined)
  }
  // the editor fetch()es the waveform: through this server, not a redirect to a bucket that may not allow CORS
  // and so does everything the demo videos' browser plays: a colour look or a level can't be drawn from another origin
  return serveObject(c, target, variant === 'waveform' || u.id === DEMO_USER ? { redirect: false } : {})
})
