// Demo videos for the people using Producer (roadmap step 38): only the ones an operator chose to show. Mounted at
// /api/demos, signed in. Making and choosing them is routes/operator.ts.
import { Hono } from 'hono'
import { type AppEnv, requireUser } from '../auth'
import { demoFile, shownDemos } from '../demos'
import { HttpError } from '../http'
import { serveObject } from '../media/serve'

export const demoRoutes = new Hono<AppEnv>()

demoRoutes.get('/', async (c) => {
  requireUser(c)
  return c.json({ demos: await shownDemos() })
})

demoRoutes.on(['GET', 'HEAD'], '/:id/:file', async (c) => {
  requireUser(c)
  const file = c.req.param('file')
  if (file !== 'video' && file !== 'poster') throw new HttpError(404, 'not_found', 'That demo isn’t here.')
  const f = await demoFile(c.req.param('id'), file, { shownOnly: true })
  return serveObject(c, { key: f.key, contentType: f.contentType }, { cache: 'private, max-age=3600' })
})
