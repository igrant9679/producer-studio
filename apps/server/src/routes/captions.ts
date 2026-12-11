// Other languages (roadmap step 11): POST /api/captions/translate queues 'ai.captions.translate' (ai/translateCaptions.ts) and POST /dub queues 'ai.dub' (ai/dub.ts),
// the Captions tab's "Translate…", one job per language. Editors only; an AI call like any other (the space's monthly limits).
import { Hono } from 'hono'
import * as z from 'zod/v4'
import { type AppEnv, requireUser } from '../auth'
import { jobDto } from '../dto'
import { body, requireRole } from '../http'
import { enqueue } from '../jobs/queue'
import { assertQueueRoom, limitAi } from '../limits'
import { TRANSLATE_CAPTIONS_JOB } from '../ai/translateCaptions'
import { DUB_JOB } from '../ai/dub'
import { DUB, DUB_VOICES } from '@producer/core'

/** Mounted at /api/captions. */
export const captionRoutes = new Hono<AppEnv>()

const lang = z.string().trim().regex(/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/, { error: 'That isn’t a language code.' })

captionRoutes.post('/translate', async (c) => {
  const u = requireUser(c)
  const b = await body(
    c,
    z.object({
      workspaceId: z.string().min(1),
      language: lang,
      from: lang.optional(),
      lines: z.array(z.object({ id: z.string().min(1).max(64), text: z.string().trim().min(1).max(500) })).min(1, { error: 'There are no caption lines to translate.' }).max(3000),
    }),
  )
  await requireRole(u.id, b.workspaceId, 'editor')
  await assertQueueRoom(b.workspaceId)
  await limitAi(u.id, b.workspaceId)
  const j = await enqueue(TRANSLATE_CAPTIONS_JOB, b, { workspaceId: b.workspaceId, userId: u.id, message: 'Translating captions' })
  return c.json(jobDto(j))
})

// Step 11c: POST /api/captions/dub queues 'ai.dub' (ai/dub.ts): a caption track's lines spoken by a Gemini voice on
// the space's own key, one sound file at the captions' times.
captionRoutes.post('/dub', async (c) => {
  const u = requireUser(c)
  const b = await body(
    c,
    z.object({
      workspaceId: z.string().min(1),
      projectId: z.string().min(1).optional(),
      language: lang,
      voice: z.string().refine((v) => DUB_VOICES.some((x) => x.id === v), { error: 'That isn’t one of the dubbing voices.' }),
      lines: z
        .array(z.object({ id: z.string().min(1).max(64), text: z.string().trim().min(1).max(500), start: z.number().min(0), end: z.number().min(0) }))
        .min(1, { error: 'There are no caption lines to speak.' })
        .max(DUB.maxLines),
    }),
  )
  await requireRole(u.id, b.workspaceId, 'editor')
  await assertQueueRoom(b.workspaceId)
  await limitAi(u.id, b.workspaceId)
  const j = await enqueue(DUB_JOB, b, { workspaceId: b.workspaceId, userId: u.id, message: 'Dubbing' })
  return c.json(jobDto(j))
})
