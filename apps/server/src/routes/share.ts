import { Hono, type Context } from 'hono'
import crypto from 'node:crypto'
import { and, desc, eq, getTableColumns, inArray, isNull, sql } from 'drizzle-orm'
import * as z from 'zod/v4'
import { CAROUSEL, HEADING, KIND_SIZES, PICTURE_SIZE_LIST, type PictureSize, type PictureSpec, QUOTE, pictureFileName, ASPECT_RATIOS, CHAPTERS_MAX, POST_TITLES, THUMB_DESIGNS, THUMB_DESIGN_NAMES, THUMB_FRAMES, THUMB_PICTURE_CENTS, type ThumbDesign, ZIP_MAX_BYTES, ZipWriter, applyPostEdit, crc32, postSheet, isAudioFormat, SHARE_PASSWORD_MAX, SHARE_PASSWORD_MIN, type ShareLinkDetails, type ShareLinkSettings, type SharedPage, type UpdateShareRequest, COMMENT_NAME_MAX, DECISION_NOTE_MAX, type PublisherSendView, sendProblem } from '@producer/core'
import { type AppEnv, clientIp, hashPassword, requireUser, verifyPassword } from '../auth'
import { ctx } from '../context'
import { assets, exportsTable, jobs, projects, shareLinks, users } from '../db/schema'
import { previewKey } from '../render/export'
import { exportDto, jobDto, projectSummary } from '../dto'
import { HttpError, body, invalid, notFound, requireRole } from '../http'
import { newId, randomToken } from '../ids'
import { enqueue } from '../jobs/queue'
import { assertQueueRoom, hit, limitAi } from '../limits'
import { getProvider, requireProvider } from '../ai/provider'
import { contentDisposition, serveObject } from '../media/serve'
import { recordActivity } from '../services/activity'
import { assetPrefix, loadAsset, updateAsset } from '../services/assets'
import { thumbKeys } from '../ai/thumbnails'
import { pictureKeys } from '../ai/postPictures'
import { pictureKey } from '../ai/generate/capabilities'
import { addComment, announceComment, commentDtos, NewCommentSchema, projectComments } from '../services/comments'
import { loadProjectRow } from '../services/projects'
import { announceReview, decide, decisionsOn, exportPieces, latestVideos, linkReview, linkStanding, projectReview, shareUrl, takesNotes } from '../services/review'
import { variantTarget } from './assets'
import { whisperAvailable } from '../ai/whisper'
import { loadLink as loadPublisherLink } from '../publisher'

const ExportSchema = z.object({
  resolution: z.enum(['720p', '1080p', '1440p', '4k']).default('1080p'),
  fps: z.union([z.literal(24), z.literal(25), z.literal(30), z.literal(50), z.literal(60)]).default(30),
  quality: z.enum(['draft', 'standard', 'high']).default('standard'),
  format: z.enum(['mp4', 'webm', 'gif', 'mp3', 'wav']).default('mp4'),
  name: z.string().max(200).optional(),
  loudness: z.enum(['off', 'youtube', 'podcast', 'broadcast']).optional(),
  range: z
    .object({ from: z.number().min(0).max(1e6), to: z.number().min(0).max(1e6) })
    .refine((r) => r.to - r.from >= 0.1, 'The range must be at least 0.1 s long')
    .optional(),
  aspect: z.enum(ASPECT_RATIOS.map((a) => a.id) as [string, ...string[]]).optional(),
  captions: z.enum(['burn', 'sidecar', 'none']).optional(),
  captionFormat: z.enum(['srt', 'vtt']).optional(),
  captionTrackId: z.string().max(100).optional(),
  coverAt: z.number().min(0).max(1e6).optional(),
  coverBrand: z.object({ title: z.string().trim().max(120) }).optional(),
  preset: z.string().max(40).optional(),
  preview: z.boolean().optional(),
})

/** Mounted at /api/projects (export + share sub-routes). */
export const projectExportRoutes = new Hono<AppEnv>()

projectExportRoutes.post('/:id/export', async (c) => {
  const u = requireUser(c)
  const row = await loadProjectRow(c.req.param('id'))
  await requireRole(u.id, row.workspaceId, 'editor', { whenReadOnly: 'allow' })
  const b = await body(c, ExportSchema)
  if (row.duration <= 0) throw new HttpError(400, 'invalid', 'The project is empty — add something to the timeline first')
  if (b.range && b.range.from >= row.duration) throw new HttpError(400, 'invalid', 'That range starts after the end of the video')
  await assertQueueRoom(row.workspaceId)
  const j = await enqueue('export.render', { ...b, projectId: row.id }, { workspaceId: row.workspaceId, userId: u.id, projectId: row.id, message: b.preview ? 'Waiting to render the draft' : 'Waiting to render' })
  return c.json(jobDto(j))
})

/** The latest draft preview (export with `preview`): only that project's, only while it is the latest. */
projectExportRoutes.on(['GET', 'HEAD'], '/:id/previews/:jobId', async (c) => {
  const u = requireUser(c)
  const row = await loadProjectRow(c.req.param('id'))
  await requireRole(u.id, row.workspaceId, 'viewer')
  const job = (await ctx().db.select().from(jobs).where(eq(jobs.id, c.req.param('jobId'))).limit(1))[0]
  if (!job || job.projectId !== row.id || job.kind !== 'export.render' || job.status !== 'done') throw notFound('This draft is not available')
  return serveObject(c, { key: previewKey(row.workspaceId, row.id, job.id), contentType: 'video/mp4', filename: `${row.name} draft.mp4` }, { cache: 'private, max-age=300' })
})

type ShareRow = typeof shareLinks.$inferSelect

const SettingsSchema = z.object({
  expiresAt: z.number().min(0).max(4e12).nullable().optional(),
  password: z.string().min(SHARE_PASSWORD_MIN, `A password needs at least ${SHARE_PASSWORD_MIN} characters`).max(SHARE_PASSWORD_MAX).nullable().optional(),
  allowDownload: z.boolean().optional(),
  allowComments: z.boolean().optional(),
  askApproval: z.boolean().optional(),
})

/** The links with their project, export and creator names (A-16). */
async function linkDetails(rows: ShareRow[], now = Date.now()): Promise<ShareLinkDetails[]> {
  const db = ctx().db
  const live = rows.filter((r) => r.exportId)
  if (!live.length) return []
  const ps = await db.select({ id: projects.id, name: projects.name }).from(projects).where(inArray(projects.id, [...new Set(live.map((r) => r.projectId))]))
  const exs = await db.select({ id: exportsTable.id, name: exportsTable.name, createdAt: exportsTable.createdAt }).from(exportsTable).where(inArray(exportsTable.id, live.map((r) => r.exportId!)))
  const us = await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, [...new Set(live.map((r) => r.createdBy))]))
  const pName = new Map(ps.map((p) => [p.id, p.name]))
  const eName = new Map(exs.map((e) => [e.id, e.name]))
  const made = new Map(exs.map((e) => [e.id, e.createdAt]))
  const answers = await decisionsOn(live.filter((r) => r.askApproval).map((r) => r.token))
  const latest = await latestVideos(ps.map((p) => p.id))
  const newer = (r: ShareRow) => {
    const l = latest.get(r.projectId)
    return l && l.createdAt > (made.get(r.exportId!) ?? Infinity) ? { newer: { exportId: l.id, name: l.name, at: l.createdAt } } : {}
  }
  const uName = new Map(us.map((u) => [u.id, u.name]))
  return live.map((r) => ({
    token: r.token,
    url: shareUrl(r.token),
    exportId: r.exportId!,
    createdAt: r.createdAt,
    projectId: r.projectId,
    projectName: pName.get(r.projectId) ?? '',
    ...(eName.has(r.exportId!) ? { exportName: eName.get(r.exportId!) } : {}),
    createdBy: { id: r.createdBy, name: uName.get(r.createdBy) ?? 'Someone' },
    views: r.views,
    ...(r.lastViewedAt ? { lastViewedAt: r.lastViewedAt } : {}),
    expiresAt: r.expiresAt ?? null,
    expired: r.expiresAt != null && r.expiresAt <= now,
    hasPassword: !!r.passwordHash,
    allowDownload: r.allowDownload,
    allowComments: r.allowComments,
    askApproval: r.askApproval,
    ...(r.askApproval ? { review: linkStanding(answers, r) } : {}),
    ...newer(r),
  }))
}

/** The columns a settings change writes, and the words for the activity feed. */
async function settingsPatch(b: ShareLinkSettings): Promise<{ set: Partial<ShareRow>; changes: string[] }> {
  const set: Partial<ShareRow> = {}
  const changes: string[] = []
  if (b.expiresAt !== undefined) {
    set.expiresAt = b.expiresAt
    changes.push(b.expiresAt === null ? 'no expiry' : 'expiry set')
  }
  if (b.password !== undefined) {
    set.passwordHash = b.password === null ? null : await hashPassword(b.password)
    changes.push(b.password === null ? 'password removed' : 'password set')
  }
  if (b.allowDownload !== undefined) {
    set.allowDownload = b.allowDownload
    changes.push(b.allowDownload ? 'downloads on' : 'downloads off')
  }
  if (b.allowComments !== undefined) {
    set.allowComments = b.allowComments
    changes.push(b.allowComments ? 'comments on' : 'comments off')
  }
  if (b.askApproval !== undefined) {
    set.askApproval = b.askApproval
    changes.push(b.askApproval ? 'asks for approval' : 'no longer asks for approval')
  }
  return { set, changes }
}

/**
 * An export's link: the one it has, or a new one (`another`: a new one whatever there is; `live`: not one that has run
 * out). Used by Share and by an agent's share_export.
 */
export async function shareExport(row: Pick<typeof projects.$inferSelect, 'id' | 'name' | 'workspaceId' | 'updatedAt'>, exportId: string, userId: string, settings: ShareLinkSettings, o: { another?: boolean; live?: boolean } = {}): Promise<ShareLinkDetails> {
  if (!o.another) {
    const had = await ctx().db.select().from(shareLinks).where(and(eq(shareLinks.projectId, row.id), eq(shareLinks.exportId, exportId))).orderBy(shareLinks.createdAt)
    const now = Date.now()
    // asked to ask for approval: a link that only shows the video isn't it
    const fits = settings.askApproval ? had.filter((l) => l.askApproval) : had
    const existing = o.live ? fits.find((l) => l.expiresAt == null || l.expiresAt > now) : fits[0]
    if (existing) return (await linkDetails([existing]))[0]
  }
  const { set } = await settingsPatch(settings)
  const link: ShareRow = { token: randomToken(18), projectId: row.id, exportId, createdBy: userId, createdAt: Date.now(), expiresAt: null, passwordHash: null, allowDownload: true, allowComments: false, askApproval: false, views: 0, lastViewedAt: null, ...set }
  await ctx().db.insert(shareLinks).values(link)
  await recordActivity({ workspaceId: row.workspaceId, projectId: row.id, actorId: userId, kind: 'share.created', data: { project: row.name } })
  if (link.askApproval) await announceReview(row)
  return (await linkDetails([link]))[0]
}

/**
 * A share link always shows one finished export: the one asked for, else the latest. Sharing the same export again
 * returns its existing link rather than a new one, unless `new` asks for another (other settings for other people).
 * With nothing exported yet there is nothing to share.
 */
projectExportRoutes.post('/:id/share', async (c) => {
  const u = requireUser(c)
  const row = await loadProjectRow(c.req.param('id'))
  await requireRole(u.id, row.workspaceId, 'editor', { whenReadOnly: 'allow' })
  const b = await body(c, SettingsSchema.extend({ exportId: z.string().optional(), new: z.boolean().optional() }))
  let exportId: string
  if (b.exportId) {
    const ex = (await ctx().db.select().from(exportsTable).where(eq(exportsTable.id, b.exportId)).limit(1))[0]
    if (!ex || ex.projectId !== row.id) throw notFound('Export not found')
    exportId = ex.id
  } else {
    const latest = (await ctx().db.select().from(exportsTable).where(eq(exportsTable.projectId, row.id)).orderBy(desc(exportsTable.createdAt)).limit(1))[0]
    if (!latest) throw new HttpError(409, 'conflict', 'Export the video first: a share link shows a finished export.')
    exportId = latest.id
  }
  return c.json(await shareExport(row, exportId, u.id, b, { another: b.new }))
})

projectExportRoutes.get('/:id/shares', async (c) => {
  const u = requireUser(c)
  const row = await loadProjectRow(c.req.param('id'))
  await requireRole(u.id, row.workspaceId, 'viewer')
  const rows = await ctx().db.select().from(shareLinks).where(eq(shareLinks.projectId, row.id)).orderBy(desc(shareLinks.createdAt))
  return c.json(await linkDetails(rows))
})

/** Mounted at /api/workspaces: every project's links in a space (the Share links page). */
export const workspaceShareRoutes = new Hono<AppEnv>()

workspaceShareRoutes.get('/:id/shares', async (c) => {
  const u = requireUser(c)
  const wsId = c.req.param('id')
  await requireRole(u.id, wsId, 'viewer')
  const rows = await ctx()
    .db.select({ link: shareLinks })
    .from(shareLinks)
    .innerJoin(projects, eq(projects.id, shareLinks.projectId))
    .where(and(eq(projects.workspaceId, wsId), isNull(projects.trashedAt)))
    .orderBy(desc(shareLinks.createdAt))
    .limit(500)
  return c.json(await linkDetails(rows.map((r) => r.link)))
})

export const exportRoutes = new Hono<AppEnv>()

exportRoutes.get('/', async (c) => {
  const u = requireUser(c)
  const projectId = c.req.query('projectId')
  if (!projectId) throw invalid('projectId is required')
  const row = await loadProjectRow(projectId)
  await requireRole(u.id, row.workspaceId, 'viewer')
  const { post: _post, thumbs: _thumbs, ...cols } = getTableColumns(exportsTable)
  const rows = await ctx().db.select({ ...cols, hasPost: sql<boolean>`${exportsTable.post} IS NOT NULL`, chosenThumb: sql<string | null>`${exportsTable.thumbs} ->> 'chosen'` }).from(exportsTable).where(eq(exportsTable.projectId, projectId)).orderBy(desc(exportsTable.createdAt)).limit(100)
  // which exports have a sidecar caption file beside them
  const files = rows.length ? await ctx().db.select({ id: assets.id, meta: assets.meta }).from(assets).where(inArray(assets.id, rows.map((r) => r.assetId))) : []
  const withCaptions = new Set(files.filter((f) => f.meta?.captions).map((f) => f.id))
  return c.json(rows.map((r) => exportDto(r, withCaptions.has(r.assetId), !!r.hasPost, r.chosenThumb)))
})

/** The finish check (roadmap step 3): watch an export for faults the timeline doesn't explain (job export.check). */
exportRoutes.post('/:id/check', async (c) => {
  const u = requireUser(c)
  const ex = (await ctx().db.select().from(exportsTable).where(eq(exportsTable.id, c.req.param('id'))).limit(1))[0]
  if (!ex) throw notFound('Export not found')
  await requireRole(u.id, ex.workspaceId, 'editor')
  await loadProjectRow(ex.projectId)
  await assertQueueRoom(ex.workspaceId)
  const j = await enqueue('export.check', { exportId: ex.id }, { workspaceId: ex.workspaceId, userId: u.id, projectId: ex.projectId, message: 'Waiting to check the export' })
  return c.json(jobDto(j))
})

/** The finish check's AI look (part 3b): the space's AI looks at the export's frames (job export.look, priced, asked for per check). */
exportRoutes.post('/:id/look', async (c) => {
  const u = requireUser(c)
  const ex = (await ctx().db.select().from(exportsTable).where(eq(exportsTable.id, c.req.param('id'))).limit(1))[0]
  if (!ex) throw notFound('Export not found')
  await requireRole(u.id, ex.workspaceId, 'editor')
  await loadProjectRow(ex.projectId)
  if (isAudioFormat(ex.format as Parameters<typeof isAudioFormat>[0])) throw new HttpError(400, 'invalid', 'A sound file has no picture to look at')
  await requireProvider(ex.workspaceId, 'script')
  await assertQueueRoom(ex.workspaceId)
  await limitAi(u.id, ex.workspaceId)
  const j = await enqueue('export.look', { exportId: ex.id }, { workspaceId: ex.workspaceId, userId: u.id, projectId: ex.projectId, message: 'Waiting for the AI to look at the export' })
  return c.json(jobDto(j))
})

/** An export by id, with the caller's role checked (and its project not deleted). */
async function exportFor(c: Context<AppEnv>, role: 'viewer' | 'editor') {
  const u = requireUser(c)
  const ex = (await ctx().db.select().from(exportsTable).where(eq(exportsTable.id, c.req.param('id') ?? '')).limit(1))[0]
  if (!ex) throw notFound('Export not found')
  await requireRole(u.id, ex.workspaceId, role)
  await loadProjectRow(ex.projectId)
  return { u, ex }
}

/**
 * Ready to post (roadmap step 8, part 8a): the space's AI writes three titles, a description, chapters, hashtags and a
 * caption per platform from the export's transcript (job ai.export.post), kept on the export. `note`: "write them
 * again" with what should change.
 */
exportRoutes.post('/:id/post', async (c) => {
  const { u, ex } = await exportFor(c, 'editor')
  const b = await body(c, z.object({ note: z.string().trim().max(500).optional() }))
  if (ex.format === 'gif') throw new HttpError(400, 'invalid', 'A GIF has no sound, so there is nothing said to write about')
  const a = await loadAsset(ex.assetId)
  if (a.meta?.hasAudio === false) throw new HttpError(400, 'invalid', 'This export has no sound, so there is nothing said to write about')
  if (!a.meta?.transcript && !whisperAvailable()) throw new HttpError(503, 'server', 'Transcription is not configured on this server')
  await assertQueueRoom(ex.workspaceId)
  await limitAi(u.id, ex.workspaceId)
  const j = await enqueue('ai.export.post', { workspaceId: ex.workspaceId, exportId: ex.id, ...(b.note ? { note: b.note } : {}) }, { workspaceId: ex.workspaceId, userId: u.id, projectId: ex.projectId, message: `Writing the words to post for ${ex.name}` })
  return c.json(jobDto(j))
})

/** The words to post for an export, or null before any were written. */
exportRoutes.get('/:id/post', async (c) => {
  const { ex } = await exportFor(c, 'viewer')
  // step 12b: Send to Publisher's state (web only: the desktop's videos aren't reachable by Publisher)
  const cloud = ctx().config.mode !== 'desktop'
  const send: PublisherSendView | null = cloud ? { connected: !!(await loadPublisherLink(ex.workspaceId)), problem: sendProblem(ex), published: ex.published ?? null, ...(ex.results ? { results: ex.results } : {}) } : null
  return c.json({ post: ex.post ?? null, send })
})

const Title = z.object({ text: z.string().max(300), line: z.number().int().min(0).max(1e6), quote: z.string().max(4000) })
const PostEditSchema = z.object({
  titles: z.array(Title).max(POST_TITLES).optional(),
  description: z.string().max(10_000).optional(),
  chapters: z.array(z.object({ at: z.number().min(0).max(1e6), title: z.string().max(200) })).max(CHAPTERS_MAX).optional(),
  hashtags: z.array(z.string().max(100)).max(40).optional(),
  captions: z.object({ youtube: z.string().max(10_000), tiktok: z.string().max(10_000), instagram: z.string().max(10_000), linkedin: z.string().max(10_000) }).partial().optional(),
})

/** The person's edits to the words (the one Save). */
exportRoutes.put('/:id/post', async (c) => {
  const { ex } = await exportFor(c, 'editor')
  if (!ex.post) throw new HttpError(409, 'conflict', 'Nothing has been written for this export yet')
  const e = await body(c, PostEditSchema)
  const next = applyPostEdit(ex.post, e, Date.now())
  await ctx().db.update(exportsTable).set({ post: next }).where(eq(exportsTable.id, ex.id))
  return c.json({ post: next })
})

/**
 * Ready to post, part 8b: three thumbnails for an export (job ai.export.thumbs): frames to pick from, the person cut out
 * (free), words from the space's AI (or the person's), an optional AI picture behind (priced first), each design
 * checked at the size it is seen in a list. `background`: 'make' a picture, 'keep' the one there is, or 'none'.
 */
exportRoutes.post('/:id/thumbs', async (c) => {
  const { u, ex } = await exportFor(c, 'editor')
  const b = await body(
    c,
    z.object({
      frameAt: z.number().min(0).max(1e6).optional(),
      words: z.string().trim().min(1).max(80).optional(),
      newWords: z.boolean().optional(),
      background: z.enum(['make', 'keep', 'none']).optional(),
    }),
  )
  if (isAudioFormat(ex.format)) throw new HttpError(400, 'invalid', 'This export is only sound, so it has no picture for a thumbnail')
  if (b.background === 'keep' && !ex.thumbs?.background) throw new HttpError(409, 'conflict', 'There is no picture behind you to keep yet')
  if (b.background === 'make') {
    const k = await pictureKey(ex.workspaceId)
    if ('why' in k) throw new HttpError(503, 'server', k.why)
  }
  await assertQueueRoom(ex.workspaceId)
  if ((!b.words && (b.newWords || !ex.thumbs?.words)) || b.background === 'make') await limitAi(u.id, ex.workspaceId)
  const j = await enqueue('ai.export.thumbs', { workspaceId: ex.workspaceId, exportId: ex.id, ...b }, { workspaceId: ex.workspaceId, userId: u.id, projectId: ex.projectId, message: `Making the thumbnails for ${ex.name}` })
  return c.json(jobDto(j))
})

/** An export's thumbnails (null before any were made), and what an AI picture behind would cost, or why it can't be made. */
exportRoutes.get('/:id/thumbs', async (c) => {
  const { ex } = await exportFor(c, 'viewer')
  const k = await pictureKey(ex.workspaceId).catch(() => ({ why: 'Your space has no picture key.' }))
  const picture = 'why' in k ? { why: k.why } : { provider: k.provider, cents: THUMB_PICTURE_CENTS[k.provider as 'openai' | 'gemini'] ?? null }
  return c.json({ thumbs: ex.thumbs ?? null, picture })
})

/** One of the frames offered, or one of the designs (?download=1 to save it). */
exportRoutes.on(['GET', 'HEAD'], '/:id/thumbs/:kind/:name', async (c) => {
  const { ex } = await exportFor(c, 'viewer')
  const t = ex.thumbs
  if (!t) throw notFound('This export has no thumbnails yet')
  const keys = thumbKeys(ex.workspaceId, ex.assetId, t.madeAt)
  const { kind, name } = c.req.param()
  if (kind === 'frame') {
    const n = Number(name)
    if (!Number.isInteger(n) || n < 0 || n >= Math.min(THUMB_FRAMES, t.frames.length)) throw notFound('No such frame')
    return serveObject(c, { key: keys.frame(n), contentType: 'image/jpeg' }, { cache: 'private, max-age=3600' })
  }
  if (kind === 'design') {
    const d = name as ThumbDesign
    if (!THUMB_DESIGNS.includes(d) || !t.designs.some((x) => x.design === d)) throw notFound('No such design')
    return serveObject(c, { key: keys.design(d), contentType: 'image/jpeg', filename: `${ex.name} - thumbnail.jpg` }, { cache: 'private, max-age=3600' })
  }
  throw notFound('Not found')
})

/** Make a design the export's thumbnail: the one the library shows and the share page's poster. */
exportRoutes.post('/:id/thumbs/choose', async (c) => {
  const { ex } = await exportFor(c, 'editor')
  const { design } = await body(c, z.object({ design: z.enum(THUMB_DESIGNS as [ThumbDesign, ...ThumbDesign[]]) }))
  const t = ex.thumbs
  if (!t || !t.designs.some((x) => x.design === design)) throw new HttpError(409, 'conflict', 'That design hasn’t been made for this export')
  const key = `${assetPrefix(ex.workspaceId, ex.assetId)}/thumb.jpg`
  await ctx().storage.copy(thumbKeys(ex.workspaceId, ex.assetId, t.madeAt).design(design), key, 'image/jpeg')
  await updateAsset(ex.assetId, { thumbKey: key })
  const next = { ...t, chosen: design }
  await ctx().db.update(exportsTable).set({ thumbs: next }).where(eq(exportsTable.id, ex.id))
  return c.json({ thumbs: next })
})

// ---------- Pictures to post (roadmap step 24) ----------

const Sizes = z.array(z.enum(PICTURE_SIZE_LIST as [PictureSize, ...PictureSize[]])).min(1).max(4)
const Spec = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('quote'), quote: z.string().trim().min(1).max(QUOTE.maxChars * 2), at: z.number().min(0).max(1e6), by: z.string().trim().max(60), frameAt: z.number().min(0).max(1e6).nullable(), sizes: Sizes }),
  z.object({
    kind: z.literal('carousel'),
    plan: z.object({
      cover: z.string().trim().min(1).max(HEADING.maxChars * 2),
      points: z.array(z.object({ heading: z.string().trim().min(1).max(HEADING.maxChars * 2), quote: z.string().trim().min(1).max(QUOTE.maxChars * 2), at: z.number().min(0).max(1e6) })).min(CAROUSEL.minPoints).max(CAROUSEL.maxPoints),
      end: z.string().trim().max(HEADING.maxChars * 2),
    }),
    by: z.string().trim().max(60),
    frameAt: z.number().min(0).max(1e6).nullable(),
    sizes: Sizes,
  }),
])

const pictureExport = (ex: typeof exportsTable.$inferSelect) => {
  if (isAudioFormat(ex.format) || ex.format === 'gif') throw new HttpError(400, 'invalid', 'This export has no picture and words to make pictures from')
}

/** The export's pictures: the lines and frames to make them from, what was suggested, and the sets made (null before). */
exportRoutes.get('/:id/pictures', async (c) => {
  const { ex } = await exportFor(c, 'viewer')
  // whether a set can go to Publisher from here (web only, and connected)
  const publisher = ctx().config.mode === 'desktop' ? null : { connected: !!(await loadPublisherLink(ex.workspaceId)) }
  // the space's AI for the look at a set (step 27), so the window can say its price before it is asked
  const ai = await getProvider(ex.workspaceId, 'script')
    .then(async (p) => {
      const st = await p.status()
      // OpenRouter here is text only: it can't see pictures
      return st.available && p.id !== 'none' && !p.id.startsWith('openrouter') ? { provider: p.id as string, ...(st.model ? { model: st.model } : {}) } : null
    })
    .catch(() => null)
  return c.json({ pictures: ex.pictures ?? null, publisher, ai })
})

/** Find the lines: every line said, frames, and the AI's quotes and carousel (job ai.export.pictures, 'suggest'). */
exportRoutes.post('/:id/pictures/suggest', async (c) => {
  const { u, ex } = await exportFor(c, 'editor')
  pictureExport(ex)
  await assertQueueRoom(ex.workspaceId)
  await limitAi(u.id, ex.workspaceId)
  const j = await enqueue('ai.export.pictures', { workspaceId: ex.workspaceId, exportId: ex.id, action: 'suggest' }, { workspaceId: ex.workspaceId, userId: u.id, projectId: ex.projectId, message: `Finding lines for pictures of ${ex.name}` })
  return c.json(jobDto(j))
})

/** Draw a set (a quote card or a carousel) in the sizes asked for; `setId` draws one again. No AI. */
exportRoutes.post('/:id/pictures/draw', async (c) => {
  const { u, ex } = await exportFor(c, 'editor')
  pictureExport(ex)
  const b = await body(c, z.object({ setId: z.string().regex(/^[A-Za-z0-9_-]{4,60}$/).optional(), spec: Spec }))
  if (!ex.pictures) throw new HttpError(409, 'conflict', 'Find the lines first')
  if (b.setId && !ex.pictures.sets.some((s) => s.id === b.setId)) throw notFound('Those pictures aren’t there any more')
  const spec = b.spec as PictureSpec
  if (!spec.sizes.every((s) => KIND_SIZES[spec.kind].includes(s))) throw invalid(`A ${spec.kind === 'quote' ? 'quote card' : 'carousel'} is made in ${KIND_SIZES[spec.kind].join(', ')}`)
  if (spec.frameAt != null && spec.frameAt > ex.duration) throw invalid('That frame is after the end of the video')
  await assertQueueRoom(ex.workspaceId)
  const setId = b.setId ?? newId('pic').replace(/[^A-Za-z0-9_-]/g, '')
  const j = await enqueue('ai.export.pictures', { workspaceId: ex.workspaceId, exportId: ex.id, action: 'draw', setId, spec }, { workspaceId: ex.workspaceId, userId: u.id, projectId: ex.projectId, message: `Drawing pictures for ${ex.name}` })
  return c.json(jobDto(j))
})

/** The space's AI looks at a set's pictures (step 27; priced on the screen first). */
exportRoutes.post('/:id/pictures/look', async (c) => {
  const { u, ex } = await exportFor(c, 'editor')
  pictureExport(ex)
  const b = await body(c, z.object({ setId: z.string().regex(/^[A-Za-z0-9_-]{4,60}$/) }))
  if (!ex.pictures?.sets.some((s) => s.id === b.setId)) throw notFound('Those pictures aren’t there any more')
  await assertQueueRoom(ex.workspaceId)
  await limitAi(u.id, ex.workspaceId)
  const j = await enqueue('ai.export.pictures', { workspaceId: ex.workspaceId, exportId: ex.id, action: 'look', setId: b.setId }, { workspaceId: ex.workspaceId, userId: u.id, projectId: ex.projectId, message: `The AI is looking at the pictures for ${ex.name}` })
  return c.json(jobDto(j))
})

/** A set's words to post (sent with its pictures). */
exportRoutes.put('/:id/pictures/:setId', async (c) => {
  const { ex } = await exportFor(c, 'editor')
  const { caption } = await body(c, z.object({ caption: z.string().max(5000) }))
  const setId = c.req.param('setId')
  let found = false
  await ctx().db.transaction(async (tx) => {
    const row = (await tx.select({ pictures: exportsTable.pictures }).from(exportsTable).where(eq(exportsTable.id, ex.id)).for('update').limit(1))[0]
    const p = row?.pictures
    if (!p || !p.sets.some((s) => s.id === setId)) return
    found = true
    await tx.update(exportsTable).set({ pictures: { ...p, sets: p.sets.map((s) => (s.id === setId ? { ...s, caption } : s)) } }).where(eq(exportsTable.id, ex.id))
  })
  if (!found) throw notFound('Those pictures aren’t there any more')
  const now = (await ctx().db.select({ pictures: exportsTable.pictures }).from(exportsTable).where(eq(exportsTable.id, ex.id)).limit(1))[0]
  return c.json({ pictures: now?.pictures ?? null })
})

/** Remove a set and its pictures (a post already sent to Publisher stays there). */
exportRoutes.delete('/:id/pictures/:setId', async (c) => {
  const { ex } = await exportFor(c, 'editor')
  const setId = c.req.param('setId')
  let next = ex.pictures ?? null
  await ctx().db.transaction(async (tx) => {
    const row = (await tx.select({ pictures: exportsTable.pictures }).from(exportsTable).where(eq(exportsTable.id, ex.id)).for('update').limit(1))[0]
    const p = row?.pictures
    if (!p) return
    next = { ...p, sets: p.sets.filter((s) => s.id !== setId) }
    await tx.update(exportsTable).set({ pictures: next }).where(eq(exportsTable.id, ex.id))
  })
  await ctx().storage.deletePrefix(pictureKeys(ex.workspaceId, ex.assetId).set(setId)).catch(() => undefined)
  return c.json({ pictures: next })
})

/** A frame offered, or one picture of a set (?download=1 to save it). */
exportRoutes.on(['GET', 'HEAD'], '/:id/pictures/frame/:n', async (c) => {
  const { ex } = await exportFor(c, 'viewer')
  const p = ex.pictures
  const n = Number(c.req.param('n'))
  if (!p || !Number.isInteger(n) || n < 0 || n >= p.frames.length) throw notFound('No such frame')
  return serveObject(c, { key: pictureKeys(ex.workspaceId, ex.assetId).frame(p.madeAt, n), contentType: 'image/jpeg' }, { cache: 'private, max-age=3600' })
})

exportRoutes.on(['GET', 'HEAD'], '/:id/pictures/:setId/:size/:slide', async (c) => {
  const { ex } = await exportFor(c, 'viewer')
  const { setId, size, slide } = c.req.param()
  const sets = ex.pictures?.sets ?? []
  const set = sets.find((s) => s.id === setId)
  const drawn = set?.sizes.find((s) => s.size === size)
  const n = Number(slide)
  if (!set || !drawn || !Number.isInteger(n) || n < 0 || n >= drawn.slides.length) throw notFound('No such picture')
  const number = sets.filter((s) => s.spec.kind === set.spec.kind).reverse().indexOf(set) + 1
  return serveObject(c, { key: pictureKeys(ex.workspaceId, ex.assetId).picture(set.id, set.madeAt, drawn.size, n), contentType: 'image/jpeg', filename: `${ex.name} - ${pictureFileName(set, number, drawn.size, n)}` }, { cache: 'private, max-age=3600' })
})

/**
 * The post kit (part 8c): the video, its thumbnails (the chosen one as thumbnail.jpg), its caption file and the words to
 * post, in one zip streamed as it is read: nothing is held in memory and no file is read twice. The files are already
 * compressed, so each is stored as it is.
 */
exportRoutes.get('/:id/kit', async (c) => {
  const { ex } = await exportFor(c, 'viewer')
  const a = await loadAsset(ex.assetId)
  const storage = ctx().storage
  type KitFile = { name: string; size: number; key?: string; data?: Uint8Array }
  const files: KitFile[] = []
  const base = ex.name || 'video'
  const fromKey = async (name: string, key: string | null | undefined) => {
    if (!key) return
    const st = await storage.stat(key).catch(() => null)
    if (st) files.push({ name, key, size: st.size })
  }
  const ext = (a.name.match(/\.([a-z0-9]{2,4})$/i)?.[1] ?? ex.format ?? 'mp4').toLowerCase()
  await fromKey(`${base}.${ext}`, a.sourceKey)
  if (!files.length) throw notFound('This export’s file isn’t there any more')
  const t = ex.thumbs
  if (t?.designs.length) {
    const keys = thumbKeys(ex.workspaceId, ex.assetId, t.madeAt)
    const order = [...t.designs].sort((x, y) => Number(y.design === t.chosen) - Number(x.design === t.chosen))
    for (const d of order) await fromKey(d.design === t.chosen ? 'thumbnail.jpg' : `thumbnail - ${THUMB_DESIGN_NAMES[d.design]}.jpg`, keys.design(d.design))
  } else if (!isAudioFormat(ex.format ?? 'mp4')) await fromKey('thumbnail.jpg', a.thumbKey)
  // the pictures to post (step 24)
  const sets = ex.pictures?.sets ?? []
  for (const set of [...sets].reverse()) {
    const number = sets.filter((s) => s.spec.kind === set.spec.kind).reverse().indexOf(set) + 1
    for (const z of set.sizes) for (let n = 0; n < z.slides.length; n++) await fromKey(pictureFileName(set, number, z.size, n), pictureKeys(ex.workspaceId, ex.assetId).picture(set.id, set.madeAt, z.size, n))
  }
  const cap = a.meta?.captions
  if (cap) await fromKey(`${base}.${cap.format}`, cap.key)
  // every language's captions (step 11a): "My video.es.srt"
  for (const l of a.meta?.captionLanguages ?? []) await fromKey(`${base}.${l.language}.${l.format}`, l.key)
  if (ex.post) {
    const data = new TextEncoder().encode(postSheet(ex.post, base))
    files.push({ name: 'words to post.txt', size: data.length, data })
  }
  // the zip's exact length, worked out from the sizes before a byte is sent
  const dry = new ZipWriter()
  for (const f of files) {
    dry.start(f.name)
    try {
      dry.end(0, f.size)
    } catch {
      throw new HttpError(413, 'invalid', 'This export is too big for a post kit (over 4 GB). Download the video on its own.')
    }
  }
  dry.finish()
  const length = dry.length
  if (length > ZIP_MAX_BYTES) throw new HttpError(413, 'invalid', 'This export is too big for a post kit (over 4 GB). Download the video on its own.')
  const when = new Date(ex.createdAt)
  async function* parts(): AsyncGenerator<Uint8Array> {
    const z = new ZipWriter()
    for (const f of files) {
      if (f.data) {
        yield* z.file(f.name, f.data, when)
        continue
      }
      yield z.start(f.name, when)
      let crc = 0
      let size = 0
      for await (const chunk of await storage.getStream(f.key!)) {
        const b = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk as ArrayBuffer)
        crc = crc32(b, crc)
        size += b.length
        yield b
      }
      if (size !== f.size) throw new Error(`The kit's ${f.name} changed while it was being read`)
      yield z.end(crc, size)
    }
    yield z.finish()
  }
  const it = parts()
  const stream = new ReadableStream<Uint8Array>({
    async pull(ctrl) {
      try {
        const { value, done } = await it.next()
        if (done) ctrl.close()
        else ctrl.enqueue(value)
      } catch (err) {
        ctrl.error(err)
      }
    },
    async cancel() {
      await it.return(undefined)
    },
  })
  return new Response(stream, {
    headers: {
      'Content-Type': 'application/zip',
      'Content-Length': String(length),
      'Content-Disposition': contentDisposition('attachment', `${base} - post kit.zip`),
      'Cache-Control': 'private, no-store',
    },
  })
})

/** An export's sidecar captions (SRT or WebVTT), saved as a file. */
exportRoutes.on(['GET', 'HEAD'], '/:id/captions', async (c) => {
  const u = requireUser(c)
  const ex = (await ctx().db.select().from(exportsTable).where(eq(exportsTable.id, c.req.param('id'))).limit(1))[0]
  if (!ex) throw notFound('Export not found')
  await requireRole(u.id, ex.workspaceId, 'viewer')
  const a = await loadAsset(ex.assetId)
  const cap = a.meta?.captions
  if (!cap) throw notFound('This export has no caption file')
  return serveObject(c, { key: cap.key, contentType: cap.format === 'srt' ? 'application/x-subrip' : 'text/vtt', filename: `${ex.name}.${cap.format}` }, { cache: 'private, max-age=300' })
})

/** Public share routes (no auth). */
export const shareRoutes = new Hono<AppEnv>()

/** How long an unlocked password-protected link stays unlocked in that browser. */
const KEY_TTL_MS = 12 * 3600_000

/** The key a right password earns: signed with the link's password hash, so a new password locks every old key out. */
function accessKey(link: ShareRow, exp = Date.now() + KEY_TTL_MS): string {
  const sig = crypto.createHmac('sha256', link.passwordHash ?? '').update(`${link.token}|${exp}`).digest('base64url').slice(0, 32)
  return `${exp.toString(36)}.${sig}`
}

function keyValid(link: ShareRow, key: string | undefined): boolean {
  if (!key) return false
  const exp = parseInt(key.split('.')[0] ?? '', 36)
  if (!Number.isFinite(exp) || exp <= Date.now()) return false
  const want = Buffer.from(accessKey(link, exp))
  const got = Buffer.from(key)
  return want.length === got.length && crypto.timingSafeEqual(want, got)
}

async function loadLink(token: string): Promise<ShareRow> {
  const link = (await ctx().db.select().from(shareLinks).where(eq(shareLinks.token, token)).limit(1))[0]
  if (!link) throw notFound('This link is invalid or has been removed')
  return link
}

/**
 * The link's project and export, if this visitor may see them: the link exists, hasn't expired, and (with a password)
 * carries a key from /unlock as `?k=` or `X-Share-Key`.
 */
async function resolveShare(c: Context) {
  const link = await loadLink(c.req.param('token') ?? '')
  if (link.expiresAt != null && link.expiresAt <= Date.now()) throw new HttpError(410, 'not_found', 'This link has expired. Ask whoever sent it for a new one.')
  if (link.passwordHash && !keyValid(link, c.req.query('k') ?? c.req.header('x-share-key'))) throw new HttpError(401, 'unauthorized', 'This video is protected by a password.', { password: true })
  const project = await loadProjectRow(link.projectId).catch(() => null)
  if (!project || project.trashedAt) throw notFound('This video is no longer available')
  let ex = link.exportId ? (await ctx().db.select().from(exportsTable).where(eq(exportsTable.id, link.exportId)).limit(1))[0] : undefined
  if (!ex && !link.exportId) {
    // a link made before links were pinned: pin it to what it shows now, so later drafts never go public through it
    ex = (await ctx().db.select().from(exportsTable).where(eq(exportsTable.projectId, project.id)).orderBy(desc(exportsTable.createdAt)).limit(1))[0]
    if (ex) await ctx().db.update(shareLinks).set({ exportId: ex.id }).where(and(eq(shareLinks.token, link.token), isNull(shareLinks.exportId)))
  }
  return { link, project, ex }
}

/** Where the shared export starts in the project (an export of a range): visitors' comment times are video times. */
async function exportOffset(ex: { jobId: string | null } | undefined): Promise<number> {
  if (!ex?.jobId) return 0
  const job = (await ctx().db.select({ input: jobs.input }).from(jobs).where(eq(jobs.id, ex.jobId)).limit(1))[0]
  const from = (job?.input as { range?: { from?: number } } | undefined)?.range?.from
  return typeof from === 'number' && from > 0 ? from : 0
}

/** Names the video a link shows now: the page puts it in the addresses it loads and sends it with what is said, so a new version isn't mistaken for the old one. */
const videoMark = (ex: { createdAt: number }) => ex.createdAt.toString(36)

/** What a visitor says is about the video they were watching. If the link shows another by now, they see that one first. */
function sameVideo(ex: { createdAt: number } | undefined, video: string | undefined) {
  if (video && ex && video !== videoMark(ex)) throw new HttpError(409, 'conflict', 'There is a new version of this video now. Load it, then send this again.', { newVersion: true })
}

shareRoutes.get('/:token', async (c) => {
  const { link, project, ex } = await resolveShare(c)
  const s = projectSummary(project)
  const base = `/api/share/${encodeURIComponent(c.req.param('token'))}`
  const key = c.req.query('k') ?? c.req.header('x-share-key')
  const k = link.passwordHash && key ? `?k=${encodeURIComponent(key)}` : ''
  const poster = ex ? (await loadAsset(ex.assetId).catch(() => null))?.thumbKey : undefined
  await ctx().db.update(shareLinks).set({ views: sql`${shareLinks.views} + 1`, lastViewedAt: Date.now() }).where(eq(shareLinks.token, link.token))
  // public: only what the page shows (no workspace, creator or internal ids); how long and how new is the video's own,
  // not the project's, which may have moved on since
  const shared: SharedPage = {
    project: { name: s.name, width: s.width, height: s.height, duration: ex?.duration || s.duration, updatedAt: ex?.createdAt ?? s.updatedAt },
    videoUrl: ex ? `${base}/video${k}` : undefined,
    posterUrl: poster ? `${base}/poster${k}` : undefined,
    allowDownload: link.allowDownload,
    allowComments: takesNotes(link),
    ...(ex ? { video: videoMark(ex) } : {}),
    ...(ex && link.askApproval ? { review: await linkReview({ token: link.token, exportId: ex.id }) } : {}),
    ...(ex && link.allowDownload ? { downloadUrl: `${base}/video${k ? `${k}&` : '?'}download=1` } : {}),
  }
  return c.json(shared)
})

/** A password-protected link: the right password gets a key for the page, the video and the comments. */
shareRoutes.post('/:token/unlock', async (c) => {
  const link = await loadLink(c.req.param('token'))
  const b = await body(c, z.object({ password: z.string().max(SHARE_PASSWORD_MAX) }))
  if (!link.passwordHash) return c.json({ key: '' })
  await hit([{ key: `share-pw:${link.token}:${clientIp(c)}`, limit: 10, windowMs: 15 * 60_000, message: 'Too many wrong passwords.' }])
  if (!(await verifyPassword(b.password, link.passwordHash))) throw new HttpError(403, 'forbidden', 'That password isn’t right.')
  return c.json({ key: accessKey(link) })
})

/** A video export of this project, to show at a link. */
export async function videoExport(projectId: string, id: string): Promise<string> {
  const ex = (await ctx().db.select({ projectId: exportsTable.projectId, format: exportsTable.format }).from(exportsTable).where(eq(exportsTable.id, id)).limit(1))[0]
  if (!ex || ex.projectId !== projectId) throw notFound('Export not found')
  if (isAudioFormat(ex.format as never)) throw invalid('A share link shows a video. That export is sound only.')
  return id
}

/**
 * "Look again" (step 18): every working link that asks about this project's review now shows this export (the latest
 * video if none is named), and asks afresh. The people who left notes open the link they already have.
 */
export async function lookAgain(project: typeof projects.$inferSelect, userId: string, exportId?: string): Promise<ShareLinkDetails[]> {
  const review = await projectReview(project)
  if (!review?.links.length) throw new HttpError(409, 'conflict', 'No working link asks for approval on this project. Make one first.')
  const to = exportId ? await videoExport(project.id, exportId) : (review.newer?.exportId ?? review.exportId)
  if (to === review.exportId) throw new HttpError(409, 'conflict', 'They are already looking at this export. Export the video again first.')
  const rows = await ctx().db.update(shareLinks).set({ exportId: to }).where(inArray(shareLinks.token, review.links.map((l) => l.token))).returning()
  await recordActivity({ workspaceId: project.workspaceId, projectId: project.id, actorId: userId, kind: 'share.changed', data: { project: project.name, changes: ['shows the new version'] } })
  await announceReview(project)
  return linkDetails(rows)
}

projectExportRoutes.post('/:id/review/again', async (c) => {
  const u = requireUser(c)
  const row = await loadProjectRow(c.req.param('id'))
  await requireRole(u.id, row.workspaceId, 'editor')
  const b = await body(c, z.object({ exportId: z.string().max(100).optional() }))
  await lookAgain(row, u.id, b.exportId)
  return c.json({ review: await projectReview(row) })
})

/** Change a link's settings: expiry, password, downloads, comments, approval, and which export it shows (editors). */
shareRoutes.patch('/:token', async (c) => {
  const u = requireUser(c)
  const link = await loadLink(c.req.param('token'))
  const project = await loadProjectRow(link.projectId)
  await requireRole(u.id, project.workspaceId, 'editor', { whenReadOnly: 'allow' })
  const b: UpdateShareRequest = await body(c, SettingsSchema.extend({ exportId: z.string().max(100).optional() }))
  const { set, changes } = await settingsPatch(b)
  if (b.exportId !== undefined && b.exportId !== link.exportId) {
    set.exportId = await videoExport(project.id, b.exportId)
    changes.push('shows another export')
  }
  if (!changes.length) return c.json((await linkDetails([link]))[0])
  const [updated] = await ctx().db.update(shareLinks).set(set).where(eq(shareLinks.token, link.token)).returning()
  await recordActivity({ workspaceId: project.workspaceId, projectId: project.id, actorId: u.id, kind: 'share.changed', data: { project: project.name, changes } })
  if (link.askApproval || updated.askApproval) await announceReview(project)
  return c.json((await linkDetails([updated]))[0])
})

/** Stop sharing: the link's page and video stop working at once. */
shareRoutes.delete('/:token', async (c) => {
  const u = requireUser(c)
  const link = await loadLink(c.req.param('token'))
  const project = await loadProjectRow(link.projectId)
  await requireRole(u.id, project.workspaceId, 'editor', { whenReadOnly: 'allow' })
  await ctx().db.delete(shareLinks).where(eq(shareLinks.token, link.token))
  await recordActivity({ workspaceId: project.workspaceId, projectId: project.id, actorId: u.id, kind: 'share.revoked', data: { project: project.name } })
  if (link.askApproval) await announceReview(project)
  return c.json({ ok: true })
})

shareRoutes.on(['GET', 'HEAD'], '/:token/video', async (c) => {
  const { link, ex } = await resolveShare(c)
  if (!ex) throw notFound('No export has been rendered for this project yet')
  if (c.req.query('download') === '1' && !link.allowDownload) throw new HttpError(403, 'forbidden', 'Downloads are turned off for this link.')
  const a = await loadAsset(ex.assetId)
  const t = variantTarget(a, 'source')!
  return serveObject(c, { ...t, filename: a.name }, { cache: link.passwordHash ? 'private, max-age=300' : 'public, max-age=300' })
})

/** The shared export's thumbnail, for the page's poster: public like the video, and only while the link works. */
shareRoutes.on(['GET', 'HEAD'], '/:token/poster', async (c) => {
  const { link, ex } = await resolveShare(c)
  const a = ex ? await loadAsset(ex.assetId).catch(() => null) : null
  const t = a && variantTarget(a, 'thumb')
  if (!t) throw notFound('This video has no poster')
  return serveObject(c, t, { cache: link.passwordHash ? 'private, max-age=300' : 'public, max-age=300' })
})

/** Review comments on the share page (E-22): only on a link that takes them; times are in the shared video. */
shareRoutes.get('/:token/comments', async (c) => {
  const { link, project, ex } = await resolveShare(c)
  if (!takesNotes(link)) throw new HttpError(403, 'forbidden', 'Comments are turned off for this link.')
  return c.json(await commentDtos(await projectComments(project.id), { moderator: false, visitor: true }, await exportOffset(ex), exportPieces(ex, project)))
})

type Shared = Awaited<ReturnType<typeof resolveShare>>

/** A visitor's note: kept at its moment of the edit, and shown to the team at once. */
async function visitorNote({ link, project, ex }: Shared, b: z.infer<typeof NewCommentSchema> & { name: string }) {
  sameVideo(ex, b.video)
  const offset = await exportOffset(ex)
  const pieces = exportPieces(ex, project)
  const row = await addComment(project, b, { name: b.name, shareToken: link.token }, offset, pieces)
  const [mine] = await commentDtos([row], { moderator: false, visitor: true }, offset, pieces)
  const [forTeam] = await commentDtos([row], { moderator: false })
  announceComment(project.workspaceId, { projectId: project.id, comment: { ...forTeam, canEdit: false, canDelete: false } })
  return mine
}

shareRoutes.post('/:token/comments', async (c) => {
  const shared = await resolveShare(c)
  if (!takesNotes(shared.link)) throw new HttpError(403, 'forbidden', 'Comments are turned off for this link.')
  const b = await body(c, NewCommentSchema)
  if (!b.name) throw new HttpError(400, 'invalid', 'Add your name so the team knows who commented.')
  await hit([{ key: `share-comment:${clientIp(c)}`, limit: 60, windowMs: 3600_000, message: 'Too many comments from this network.' }])
  return c.json(await visitorNote(shared, { ...b, name: b.name }))
})

const DecisionSchema = z.object({
  verdict: z.enum(['approved', 'changes']),
  name: z.string().trim().min(1, 'Add your name so the team knows who answered.').max(COMMENT_NAME_MAX),
  note: z.string().trim().max(DECISION_NOTE_MAX).optional(),
  video: z.string().max(40).optional(),
})

/**
 * Approve, or ask for changes (step 18): only on a link that asks, with everything the page itself needs (not expired,
 * its password given). Asking for changes has to say what: the note here joins the notes, or there are some already.
 */
shareRoutes.post('/:token/decision', async (c) => {
  const shared = await resolveShare(c)
  const { link, project, ex } = shared
  if (!link.askApproval) throw new HttpError(403, 'forbidden', 'This link doesn’t ask for an answer.')
  if (!ex) throw new HttpError(409, 'conflict', 'There is no finished video to answer about yet.')
  const b = await body(c, DecisionSchema)
  sameVideo(ex, b.video)
  const note = b.note || undefined
  if (b.verdict === 'changes' && !note) {
    const open = (await projectComments(project.id)).some((r) => r.shareToken === link.token && !r.parentId && r.resolvedAt == null)
    if (!open) throw invalid('Say what should change, or leave a note on the moment.')
  }
  await hit([{ key: `share-decision:${clientIp(c)}`, limit: 30, windowMs: 3600_000, message: 'Too many answers from this network.' }])
  if (b.verdict === 'changes' && note) await visitorNote(shared, { body: note, name: b.name })
  // what should change is in the notes; only a word with an approval is kept with the answer
  return c.json(await decide(link, project, ex.id, { verdict: b.verdict, name: b.name, ...(b.verdict === 'approved' && note ? { note } : {}) }))
})
