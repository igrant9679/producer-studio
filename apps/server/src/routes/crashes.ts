// POST /api/crashes (roadmap step 20b): a page broke in somebody's browser. Anyone may say so, signed in or not (the
// share page and the sign-in page can break too). What a report may hold is core/crash.ts, applied again here.
import { Hono } from 'hono'
import * as z from 'zod/v4'
import { CRASH_LIMITS } from '@producer/core'
import { type AppEnv, clientIp } from '../auth'
import { ctx } from '../context'
import { body } from '../http'
import { limitCrashes } from '../limits'
import { recordCrash } from '../services/crashes'

const Report = z
  .object({
    where: z.enum(['page', 'editor', 'app', 'background']),
    page: z.string().max(200),
    name: z.string().max(80),
    message: z.string().max(400),
    frames: z.array(z.object({ file: z.string().max(120), line: z.number().int().min(0).max(1e7), col: z.number().int().min(0).max(1e7) }).strict()).max(CRASH_LIMITS.frames),
    build: z.string().max(80),
    browser: z.string().max(80),
  })
  .strict()

export const crashRoutes = new Hono<AppEnv>()

crashRoutes.post('/', async (c) => {
  // the desktop's server is the person's own computer: there is nobody there to read it
  if (ctx().config.mode !== 'cloud') return c.body(null, 204)
  const user = c.get('user')
  await limitCrashes(user ? `u:${user.id}` : `ip:${clientIp(c)}`)
  await recordCrash(await body(c, Report), user?.id)
  return c.body(null, 204)
})
