// Find it in your footage (roadmap step 17; services/footage-index.ts).
//   GET /api/footage?workspaceId=            how much of the space's footage can be searched
//   GET /api/footage/search?workspaceId=&q=&limit=   moments whose picture, words or name match
import { Hono } from 'hono'
import { FOOTAGE_QUERY_MAX } from '@producer/core'
import { type AppEnv, requireUser } from '../auth'
import { invalid, requireRole } from '../http'
import { footageStatus, searchFootage } from '../services/footage-index'

/** Mounted at /api/footage. */
export const footageRoutes = new Hono<AppEnv>()

footageRoutes.get('/', async (c) => {
  const u = requireUser(c)
  const workspaceId = c.req.query('workspaceId')
  if (!workspaceId) throw invalid('workspaceId is required')
  await requireRole(u.id, workspaceId, 'viewer')
  return c.json(await footageStatus(workspaceId))
})

footageRoutes.get('/search', async (c) => {
  const u = requireUser(c)
  const workspaceId = c.req.query('workspaceId')
  if (!workspaceId) throw invalid('workspaceId is required')
  await requireRole(u.id, workspaceId, 'viewer')
  const q = (c.req.query('q') ?? '').trim()
  if (q.length > FOOTAGE_QUERY_MAX) throw invalid('That search is too long')
  const n = Number(c.req.query('limit') ?? 24)
  // someone typing on gives up the search before: its wait for the model goes with it
  return c.json(await searchFootage({ workspaceId, q, limit: Number.isInteger(n) ? Math.max(1, Math.min(60, n)) : 24, signal: c.req.raw.signal }))
})
