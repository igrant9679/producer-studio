// Cutaways (step 9, part 9a): POST /api/cutaways starts the 'media.cutaway' job (media/cutaway.ts), which finds one
// cutaway's footage in the free stock libraries (part 9b: or the media library, or an AI clip on the space's own video
// model; step 17: or the space's own footage, which `auto` tries before stock). Editors only. GET says which of those the space has, with an AI clip's price a second where it is known.
import { Hono } from 'hono'
import * as z from 'zod/v4'
import { CUTAWAY_SECONDS, footageInUse } from '@producer/core'
import { type AppEnv, requireUser } from '../auth'
import { jobDto } from '../dto'
import { HttpError, body, requireRole } from '../http'
import { enqueue } from '../jobs/queue'
import { assertQueueRoom, limitAi } from '../limits'
import { stockSources } from '../ai/generate/stock'
import { generationCapabilities } from '../ai/generate/capabilities'
import { CUTAWAY_JOB, cutawayAspect, libraryCutaways } from '../media/cutaway'
import { footageToUse, usableForCutaways } from '../services/footage-index'
import { listClips } from '../services/media-library'
import { loadProjectRow } from '../services/projects'

/** Mounted at /api/cutaways. */
export const cutawayRoutes = new Hono<AppEnv>()

/** Whether this server can find stock footage (and with which libraries). */
export function cutawaysAvailable(): { available: boolean; why?: string } {
  return stockSources('video').length || stockSources('photo').length ? { available: true } : { available: false, why: 'This server has no stock footage library switched on.' }
}

/** Where a space's cutaways can come from: stock (this server), the media library (once it has made clips), an AI clip
 * (the space has a video model; its price a second when the provider says, its longest clip). */
export async function cutawaySources(workspaceId: string): Promise<{ stock: boolean; own: number; library: number; ai?: { provider: string; model: string; pricePerSecond?: number; maxSeconds: number } }> {
  const [caps, clips, own] = await Promise.all([generationCapabilities(workspaceId).catch(() => undefined), listClips().catch(() => []), usableForCutaways(workspaceId).catch(() => 0)])
  const v = caps?.video
  return {
    stock: cutawaysAvailable().available,
    own,
    library: clips.filter((x) => x.ready).length,
    ...(v ? { ai: { provider: v.provider, model: v.model, maxSeconds: v.maxSeconds, ...(v.pricePerSecond ? { pricePerSecond: v.pricePerSecond } : {}) } } : {}),
  }
}

cutawayRoutes.get('/', async (c) => {
  const u = requireUser(c)
  const ws = c.req.query('workspaceId')
  if (!ws) return c.json(cutawaysAvailable())
  await requireRole(u.id, ws, 'viewer')
  return c.json({ ...cutawaysAvailable(), sources: await cutawaySources(ws) })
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
      // absent is stock: what pages opened before step 17 mean by it (they would not know where in a clip to start)
      source: z.enum(['auto', 'own', 'stock', 'library', 'ai']).optional(),
    }),
  )
  const row = await loadProjectRow(b.projectId)
  await requireRole(u.id, row.workspaceId, 'editor')
  const source = b.source ?? 'stock'
  if (source === 'stock' || source === 'auto') {
    const can = cutawaysAvailable()
    if (!can.available && !(source === 'auto' && (await usableForCutaways(row.workspaceId)))) throw new HttpError(501, 'server', can.why!)
  } else if (source === 'library') {
    if (!(await libraryCutaways(b.search, b.avoid)).length)
      throw new HttpError(404, 'not_found', b.avoid?.length ? `No other clip in the media library is about “${b.search}”. Try stock or an AI clip.` : `No clip in the media library is about “${b.search}”. Try stock or an AI clip.`)
  } else if (source === 'own') {
    if (!(await usableForCutaways(row.workspaceId))) throw new HttpError(404, 'not_found', 'None of your own footage has been looked at yet. Try stock.')
  } else if (!(await generationCapabilities(row.workspaceId)).video) {
    throw new HttpError(400, 'invalid', 'Your space has no AI video model. Add a Gemini or fal.ai key in Settings → AI, or use stock.')
  }
  await assertQueueRoom(row.workspaceId)
  // stock: the AI looks at what it finds; an AI clip is an AI call too (the space's monthly limits). The library isn't.
  if (source !== 'library') await limitAi(u.id, row.workspaceId)
  const aspect = cutawayAspect(row.width, row.height)
  const own = source === 'own' || source === 'auto' ? await footageToUse(row.workspaceId, footageInUse(row.doc)) : {}
  const j = await enqueue(CUTAWAY_JOB, { ...b, ...own, source, aspect, workspaceId: row.workspaceId }, { workspaceId: row.workspaceId, userId: u.id, projectId: row.id, message: 'Finding footage' })
  return c.json(jobDto(j))
})
