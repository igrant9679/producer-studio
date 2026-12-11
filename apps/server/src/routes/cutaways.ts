// Cutaways (step 9, part 9a): POST /api/cutaways starts the 'media.cutaway' job (media/cutaway.ts), which finds one
// cutaway's footage in the free stock libraries. Editors only.
import { Hono } from 'hono'
import * as z from 'zod/v4'
import { CUTAWAY_SECONDS } from '@producer/core'
import { type AppEnv, requireUser } from '../auth'
import { jobDto } from '../dto'
import { HttpError, body, requireRole } from '../http'
import { enqueue } from '../jobs/queue'
import { assertQueueRoom, limitAi } from '../limits'
import { stockSources } from '../ai/generate/stock'
import { CUTAWAY_JOB, cutawayAspect } from '../media/cutaway'
import { loadProjectRow } from '../services/projects'

/** Mounted at /api/cutaways. */
export const cutawayRoutes = new Hono<AppEnv>()

/** Whether this server can find stock footage (and with which libraries). */
export function cutawaysAvailable(): { available: boolean; why?: string } {
  return stockSources('video').length || stockSources('photo').length ? { available: true } : { available: false, why: 'This server has no stock footage library switched on.' }
}

cutawayRoutes.get('/', (c) => {
  requireUser(c)
  return c.json(cutawaysAvailable())
})

cutawayRoutes.post('/', async (c) => {
  const u = requireUser(c)
  const b = await body(
    c,
    z.object({
      projectId: z.string().min(1),
      search: z.string().trim().min(3, { error: 'Say what the footage should show, in a few words.' }).max(80),
      said: z.string().max(600).optional(),
      seconds: z.number().min(1).max(CUTAWAY_SECONDS.max * 2),
      avoid: z.array(z.string().max(2048)).max(40).optional(),
    }),
  )
  const row = await loadProjectRow(b.projectId)
  await requireRole(u.id, row.workspaceId, 'editor')
  const can = cutawaysAvailable()
  if (!can.available) throw new HttpError(501, 'server', can.why!)
  await assertQueueRoom(row.workspaceId)
  // the AI looks at what it finds: an AI call like any other (the space's monthly limits)
  await limitAi(u.id, row.workspaceId)
  const aspect = cutawayAspect(row.width, row.height)
  const j = await enqueue(CUTAWAY_JOB, { ...b, aspect, workspaceId: row.workspaceId }, { workspaceId: row.workspaceId, userId: u.id, projectId: row.id, message: 'Finding footage' })
  return c.json(jobDto(j))
})
