// Publish through Publisher (roadmap step 12b). Settings → Publisher: the space's connection (owner), Check, and the
// signed link Publisher fetches a video from (no sign-in: the signature is the permission). Send to Publisher on an
// export (editor) queues publisher.send. apps/server/src/publisher.ts holds the rules.
import { Hono } from 'hono'
import { eq } from 'drizzle-orm'
import * as z from 'zod/v4'
import { publisherOrigin, publisherTokenProblem, tokenHint } from '@producer/core'
import { type AppEnv, requireUser } from '../auth'
import { ctx } from '../context'
import { exportsTable } from '../db/schema'
import { jobDto } from '../dto'
import { HttpError, body, invalid, notFound, requireRole } from '../http'
import { hit } from '../limits'
import { serveObject } from '../media/serve'
import { audit } from '../services/audit'
import { loadAsset } from '../services/assets'
import { loadProjectRow } from '../services/projects'
import { refreshResults, setTelling, spaceResults } from '../results'
import { checkLink, cloudOnly, publicBase, linkView, loadLink, publisherQueue, removeLink, saveLink, startSend, startSendPictures, verifyExport, verifyPicture } from '../publisher'
import { pictureKeys } from '../ai/postPictures'

export const publisherRoutes = new Hono<AppEnv>()

publisherRoutes.get('/spaces/:ws', async (c) => {
  const u = requireUser(c)
  const ws = c.req.param('ws')
  await requireRole(u.id, ws, 'viewer')
  return c.json({ link: linkView(await loadLink(ws)) })
})

publisherRoutes.put('/spaces/:ws', async (c) => {
  cloudOnly()
  const u = requireUser(c)
  const ws = c.req.param('ws')
  const b = await body(c, z.object({ url: z.string().max(500), token: z.string().max(500) }))
  await requireRole(u.id, ws, 'owner')
  const o = publisherOrigin(b.url)
  if ('error' in o) throw invalid(`url: ${o.error}`)
  const bad = publisherTokenProblem(b.token)
  if (bad) throw invalid(`token: ${bad}`)
  const token = b.token.trim()
  await saveLink(ws, o.origin, token, tokenHint(token), u.id)
  await audit(c, { kind: 'publisher.connected', workspaceId: ws, target: o.origin, data: { hint: tokenHint(token) } })
  return c.json({ link: await checkLink(ws) })
})

publisherRoutes.post('/spaces/:ws/check', async (c) => {
  cloudOnly()
  const u = requireUser(c)
  const ws = c.req.param('ws')
  await requireRole(u.id, ws, 'owner')
  return c.json({ link: await checkLink(ws) })
})

publisherRoutes.delete('/spaces/:ws', async (c) => {
  const u = requireUser(c)
  const ws = c.req.param('ws')
  await requireRole(u.id, ws, 'owner')
  if (await loadLink(ws)) {
    await removeLink(ws)
    await audit(c, { kind: 'publisher.disconnected', workspaceId: ws, data: {} })
  }
  return c.json({ link: null })
})

/** How the videos sent there did (step 19): as last asked; `stale` says the page should ask again. */
publisherRoutes.get('/spaces/:ws/results', async (c) => {
  const u = requireUser(c)
  const ws = c.req.param('ws')
  await requireRole(u.id, ws, 'viewer')
  return c.json(await spaceResults(ws))
})

publisherRoutes.post('/spaces/:ws/results/refresh', async (c) => {
  cloudOnly()
  const u = requireUser(c)
  const ws = c.req.param('ws')
  await requireRole(u.id, ws, 'viewer')
  await refreshResults(ws)
  return c.json(await spaceResults(ws))
})

/** What is coming up in Publisher (step 24c): its scheduled posts and those waiting for approval. `?fresh=1` asks again. */
publisherRoutes.get('/spaces/:ws/queue', async (c) => {
  const u = requireUser(c)
  const ws = c.req.param('ws')
  await requireRole(u.id, ws, 'viewer')
  return c.json(await publisherQueue(ws, c.req.query('fresh') === '1'))
})

/** Whether the AI that picks shorts is told what did well here. */
publisherRoutes.put('/spaces/:ws/results/tell', async (c) => {
  const u = requireUser(c)
  const ws = c.req.param('ws')
  const b = await body(c, z.object({ tell: z.boolean() }))
  await requireRole(u.id, ws, 'editor')
  await setTelling(ws, b.tell)
  return c.json(await spaceResults(ws))
})

/** Send to Publisher: the export becomes a post on Publisher that waits for approval there. */
publisherRoutes.post('/exports/:id/send', async (c) => {
  cloudOnly()
  const u = requireUser(c)
  const ex = (await ctx().db.select().from(exportsTable).where(eq(exportsTable.id, c.req.param('id'))).limit(1))[0]
  if (!ex) throw notFound('Export not found')
  await requireRole(u.id, ex.workspaceId, 'editor')
  await loadProjectRow(ex.projectId)
  const j = await startSend(ex, u.id, publicBase(c.req.header('x-forwarded-host') ?? c.req.header('host')))
  return c.json(jobDto(j))
})

/** Send a set of pictures (step 24): a post in Publisher that waits for approval there. */
publisherRoutes.post('/exports/:id/pictures/:setId/send', async (c) => {
  cloudOnly()
  const u = requireUser(c)
  const ex = (await ctx().db.select().from(exportsTable).where(eq(exportsTable.id, c.req.param('id'))).limit(1))[0]
  if (!ex) throw notFound('Export not found')
  await requireRole(u.id, ex.workspaceId, 'editor')
  await loadProjectRow(ex.projectId)
  const j = await startSendPictures(ex, c.req.param('setId'), u.id, publicBase(c.req.header('x-forwarded-host') ?? c.req.header('host')))
  return c.json(jobDto(j))
})

/** One picture, for Publisher: a link this server signed, for an hour. Served here, never redirected. */
publisherRoutes.get('/exports/:id/pictures/:setId/:size/:slide', async (c) => {
  const { id, setId, size } = c.req.param()
  const slide = Number(c.req.param('slide'))
  await hit([{ key: `publisher-picture:${id}`, limit: 300, windowMs: 3600_000, message: 'These pictures have been fetched too many times this hour.' }])
  if (!Number.isInteger(slide) || !verifyPicture({ exportId: id, setId, size, slide }, c.req.query('exp'), c.req.query('sig'))) throw new HttpError(403, 'forbidden', 'This link isn’t valid or has run out. Send the pictures from Producer again.')
  const ex = (await ctx().db.select().from(exportsTable).where(eq(exportsTable.id, id)).limit(1))[0]
  const set = ex?.pictures?.sets.find((s) => s.id === setId)
  const drawn = set?.sizes.find((s) => s.size === size)
  if (!ex || !set || !drawn || slide < 0 || slide >= drawn.slides.length) throw notFound('Those pictures aren’t there any more')
  return serveObject(c, { key: pictureKeys(ex.workspaceId, ex.assetId).picture(set.id, set.madeAt, drawn.size, slide), contentType: 'image/jpeg' }, { redirect: false, cache: 'private, no-store' })
})

/** The video, for Publisher: a link this server signed, for an hour. Served here, never redirected (Publisher refuses redirects). */
publisherRoutes.get('/exports/:id/file', async (c) => {
  const id = c.req.param('id')
  // a signed link is fetched once or twice; this stops a leaked one being used to stream the video over and over
  await hit([{ key: `publisher-file:${id}`, limit: 30, windowMs: 3600_000, message: 'This video has been fetched too many times this hour.' }])
  if (!verifyExport(id, c.req.query('exp'), c.req.query('sig'))) throw new HttpError(403, 'forbidden', 'This link isn’t valid or has run out. Send the video from Producer again.')
  const ex = (await ctx().db.select().from(exportsTable).where(eq(exportsTable.id, id)).limit(1))[0]
  if (!ex) throw notFound('Export not found')
  const a = await loadAsset(ex.assetId)
  return serveObject(c, { key: a.sourceKey, contentType: a.mime }, { redirect: false, cache: 'private, no-store' })
})
