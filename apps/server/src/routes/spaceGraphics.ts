// "Memory", part 4b: the space's graphics library, mounted at /api/workspaces.
//   GET    /:id/graphics             the saved graphics, who kept each, a picture's animation (any member)
//   POST   /:id/graphics/keep        the graphics just put on, kept (an editor or owner; Add graphics and the Graphics tab)
//   PATCH  /:id/graphics/:graphicId  rename it (an owner, or whoever kept it)
//   DELETE /:id/graphics/:graphicId  remove it from the library (an owner, or whoever kept it); videos using it keep it
// Every graphic put on is kept once (core graphicKey); putting it on again counts a use. Up to 500 a space.
import { Hono } from 'hono'
import * as z from 'zod/v4'
import { type KeepGraphic, PICTURE_MAX, type SpaceGraphicsList, normalizeGraphic } from '@producer/core'
import { type AppEnv, requireUser } from '../auth'
import { body, forbidden, notFound, requireRole, roleAtLeast } from '../http'
import { deleteGraphic, getGraphic, keepGraphics, listGraphics, renameGraphic } from '../services/spaceGraphics'

export const spaceGraphicRoutes = new Hono<AppEnv>()

const Graphic = z.object({ kind: z.enum(['stat', 'list', 'compare', 'bars', 'timeline', 'term', 'picture']) }).passthrough()
const Keep = z.object({
  graphic: Graphic,
  layout: z.enum(['panel', 'band', 'screen']).optional(),
  library: z.string().max(80).optional(),
  picture: z
    .object({
      assetId: z.string().min(1).max(80),
      // one transparent frame of the drawing, as the stills show it
      still: z.string().startsWith('data:image/').max(1_500_000),
      rendered: z.number().min(0.5).max(60),
      stillJobId: z.string().max(80).optional(),
    })
    .optional(),
})

spaceGraphicRoutes.get('/:id/graphics', async (c) => {
  const u = requireUser(c)
  const id = c.req.param('id')
  const role = await requireRole(u.id, id, 'viewer')
  return c.json({ graphics: await listGraphics(id, { names: true, assets: true }), canAdd: roleAtLeast(role, 'editor') } satisfies SpaceGraphicsList)
})

spaceGraphicRoutes.post('/:id/graphics/keep', async (c) => {
  const u = requireUser(c)
  const id = c.req.param('id')
  await requireRole(u.id, id, 'editor')
  const b = await body(c, z.object({ projectId: z.string().max(100).optional(), projectName: z.string().max(200).optional(), graphics: z.array(Keep).max(60) }))
  // each graphic cleaned to what fits on screen, as the graphics plan does; one that can't be drawn is left out
  const items: KeepGraphic[] = b.graphics.flatMap((g) => {
    const graphic = normalizeGraphic(g.graphic.kind, g.graphic as Record<string, unknown>)
    if (!graphic || (graphic.kind === 'picture' && graphic.description.length > PICTURE_MAX)) return []
    return [{ graphic, ...(g.layout ? { layout: g.layout } : {}), ...(g.library ? { library: g.library } : {}), ...(g.picture ? { picture: g.picture } : {}) }]
  })
  const from = b.projectId || b.projectName ? { ...(b.projectId ? { projectId: b.projectId } : {}), ...(b.projectName ? { projectName: b.projectName } : {}) } : undefined
  return c.json(await keepGraphics(id, u.id, from, items))
})

/** The saved graphic, when the person may change it: an owner of the space, or whoever kept it (still an editor). */
async function ownGraphic(userId: string, workspaceId: string, graphicId: string) {
  const role = await requireRole(userId, workspaceId, 'editor')
  const row = await getGraphic(workspaceId, graphicId)
  if (!row) throw notFound('That graphic is gone from the library')
  if (role !== 'owner' && row.createdBy !== userId) throw forbidden('Only an owner of the space, or whoever kept the graphic, can change it')
  return row
}

spaceGraphicRoutes.patch('/:id/graphics/:graphicId', async (c) => {
  const u = requireUser(c)
  const id = c.req.param('id')
  const row = await ownGraphic(u.id, id, c.req.param('graphicId'))
  const b = await body(c, z.object({ name: z.string().trim().min(1).max(80) }))
  const name = b.name.replace(/\s+/g, ' ')
  await renameGraphic(row.id, name)
  return c.json({ ok: true, name })
})

spaceGraphicRoutes.delete('/:id/graphics/:graphicId', async (c) => {
  const u = requireUser(c)
  const id = c.req.param('id')
  const row = await ownGraphic(u.id, id, c.req.param('graphicId'))
  await deleteGraphic(row.id)
  return c.json({ ok: true })
})
