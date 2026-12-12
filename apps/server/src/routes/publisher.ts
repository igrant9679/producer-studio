// Publish through Publisher (roadmap step 12b). Settings → Publisher: the space's connection (owner), Check, and the
// signed link Publisher fetches a video from (no sign-in: the signature is the permission). Send to Publisher on an
// export (editor) queues publisher.send. apps/server/src/publisher.ts holds the rules.
import { Hono } from 'hono'
import { eq } from 'drizzle-orm'
import * as z from 'zod/v4'
import { publisherOrigin, publisherTokenProblem, sendProblem, tokenHint } from '@producer/core'
import { type AppEnv, requireUser } from '../auth'
import { ctx } from '../context'
import { exportsTable } from '../db/schema'
import { jobDto } from '../dto'
import { HttpError, body, invalid, notFound, requireRole } from '../http'
import { enqueue } from '../jobs/queue'
import { assertQueueRoom, hit } from '../limits'
import { serveObject } from '../media/serve'
import { audit } from '../services/audit'
import { loadAsset } from '../services/assets'
import { loadProjectRow } from '../services/projects'
import { PUBLISHER_JOB, checkLink, cloudOnly, publicBase, linkView, loadLink, removeLink, saveLink, verifyExport } from '../publisher'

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

/** Send to Publisher: the export becomes a post on Publisher that waits for approval there. */
publisherRoutes.post('/exports/:id/send', async (c) => {
  cloudOnly()
  const u = requireUser(c)
  const ex = (await ctx().db.select().from(exportsTable).where(eq(exportsTable.id, c.req.param('id'))).limit(1))[0]
  if (!ex) throw notFound('Export not found')
  await requireRole(u.id, ex.workspaceId, 'editor')
  await loadProjectRow(ex.projectId)
  const problem = sendProblem(ex)
  if (problem) throw invalid(problem)
  const link = await loadLink(ex.workspaceId)
  if (!link) throw invalid('This space isn’t connected to Publisher. An owner connects it in Settings → Publisher.')
  await assertQueueRoom(ex.workspaceId)
  const base = publicBase(c.req.header('x-forwarded-host') ?? c.req.header('host'))
  if (!base) throw new HttpError(503, 'server', 'This server’s PUBLIC_URL isn’t set, so Publisher has no address to fetch the video from.')
  const j = await enqueue(PUBLISHER_JOB, { exportId: ex.id, base }, { workspaceId: ex.workspaceId, userId: u.id, projectId: ex.projectId, message: 'Sending to Publisher' })
  return c.json(jobDto(j))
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
