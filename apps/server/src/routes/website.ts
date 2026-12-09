// A website as B-roll (part 6c): POST /api/website starts the 'media.website' job (media/website.ts). Editors only; the
// address is checked here before anything is queued (so a refused address is said at once), and again by the job.
import fs from 'node:fs'
import { Hono } from 'hono'
import * as z from 'zod/v4'
import { type AppEnv, requireUser } from '../auth'
import { ctx } from '../context'
import { jobDto } from '../dto'
import { HttpError, body, requireRole } from '../http'
import { enqueue } from '../jobs/queue'
import { assertQueueRoom, limitAi } from '../limits'
import { WEBSITE_JOB, websiteGuard } from '../media/website'
import { AddressRefused, checkAddress } from '../media/webGuard'
import { WEB_CAPTURE_MAX_SECONDS } from '../media/webCapture'
import { loadProjectRow } from '../services/projects'

/** Mounted at /api/website. */
export const websiteRoutes = new Hono<AppEnv>()

/** Whether this server can record a website (it needs the export's browser). */
export function websiteAvailable(): { available: boolean; why?: string } {
  const p = ctx().config.chromePath
  return p && fs.existsSync(p) ? { available: true } : { available: false, why: 'Showing a website needs the export’s browser, which isn’t on this server yet.' }
}

websiteRoutes.get('/', (c) => {
  requireUser(c)
  return c.json(websiteAvailable())
})

websiteRoutes.post('/', async (c) => {
  const u = requireUser(c)
  const b = await body(
    c,
    z.object({
      projectId: z.string().min(1),
      url: z.string().min(1).max(2048),
      confirmed: z.literal(true, { error: 'Say the page is yours or one you have the right to show first.' }),
      width: z.number().int().min(320).max(3840),
      height: z.number().int().min(240).max(3840),
      duration: z.number().min(1).max(WEB_CAPTURE_MAX_SECONDS),
      words: z.array(z.object({ w: z.string().max(60), start: z.number().min(0) })).max(600).optional(),
      ai: z.boolean().optional(),
    }),
  )
  const row = await loadProjectRow(b.projectId)
  await requireRole(u.id, row.workspaceId, 'editor')
  const can = websiteAvailable()
  if (!can.available) throw new HttpError(501, 'server', can.why!)
  // the address is checked now (a private or unknown one is refused before anything waits its turn)
  try {
    await checkAddress(b.url, websiteGuard())
  } catch (err) {
    if (err instanceof AddressRefused) throw new HttpError(400, 'invalid', err.message)
    throw err
  }
  await assertQueueRoom(row.workspaceId)
  // the AI choosing the stops is an AI call like any other (the space's monthly limits)
  if (b.ai) await limitAi(u.id, row.workspaceId)
  const j = await enqueue(WEBSITE_JOB, { ...b, workspaceId: row.workspaceId }, { workspaceId: row.workspaceId, userId: u.id, projectId: row.id, message: 'Recording the website' })
  return c.json(jobDto(j))
})
