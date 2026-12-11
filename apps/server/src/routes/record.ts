// Recording in Producer (roadmap step 10): POST /api/record/script queues 'ai.record.script' (ai/recordScript.ts), the
// teleprompter's "Write it for me". Editors only; an AI call like any other (the space's monthly limits).
import { Hono } from 'hono'
import * as z from 'zod/v4'
import { PROMPTER_SCRIPT } from '@producer/core'
import { type AppEnv, requireUser } from '../auth'
import { jobDto } from '../dto'
import { body, requireRole } from '../http'
import { enqueue } from '../jobs/queue'
import { assertQueueRoom, limitAi } from '../limits'
import { RECORD_SCRIPT_JOB } from '../ai/recordScript'

/** Mounted at /api/record. */
export const recordRoutes = new Hono<AppEnv>()

recordRoutes.post('/script', async (c) => {
  const u = requireUser(c)
  const b = await body(
    c,
    z.object({
      workspaceId: z.string().min(1),
      topic: z.string().trim().min(3, { error: 'Say what it is about, in a few words.' }).max(400),
      minutes: z.number().min(PROMPTER_SCRIPT.minutes.min).max(PROMPTER_SCRIPT.minutes.max),
      note: z.string().trim().max(300).optional(),
    }),
  )
  await requireRole(u.id, b.workspaceId, 'editor')
  await assertQueueRoom(b.workspaceId)
  await limitAi(u.id, b.workspaceId)
  const j = await enqueue(RECORD_SCRIPT_JOB, b, { workspaceId: b.workspaceId, userId: u.id, message: 'Writing your script' })
  return c.json(jobDto(j))
})
