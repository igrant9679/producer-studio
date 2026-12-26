// POST /api/problems (roadmap step 42): Help → Report a problem, and "Tell us" beside a failed job. On a desktop the
// server is the person's own computer, so it passes the report to the linked cloud, where somebody reads it.
import { Hono } from 'hono'
import * as z from 'zod/v4'
import { PROBLEM_LIMITS, type ProblemReport, type ProblemSent } from '@producer/core'
import { type AppEnv, requireUser } from '../auth'
import { ctx } from '../context'
import { HttpError, body } from '../http'
import { limitProblems } from '../limits'
import { log } from '../log'
import { audit } from '../services/audit'
import { recordProblem } from '../services/problems'

const id = z.string().min(1).max(100)
const shown = z.string().trim().max(PROBLEM_LIMITS.shown)
const Report = z
  .object({
    text: z.string().trim().min(1, 'Say what happened').max(PROBLEM_LIMITS.text),
    page: shown,
    version: shown,
    app: z.enum(['web', 'desktop']),
    browser: shown,
    space: shown.optional(),
    workspaceId: id.optional(),
    job: z.object({ id: id.optional(), what: z.string().trim().min(1).max(PROBLEM_LIMITS.what), error: z.string().trim().max(PROBLEM_LIMITS.error).optional() }).strict().optional(),
    openProjectId: id.optional(),
  })
  .strict()

export const problemRoutes = new Hono<AppEnv>()

problemRoutes.post('/', async (c) => {
  const user = requireUser(c)
  const r: ProblemReport = await body(c, Report)
  if (ctx().config.mode === 'desktop') return c.json(await toCloud(r))
  await limitProblems(user.id)
  const { workspaceId, projectId, ...sent } = await recordProblem(r, user)
  if (projectId) await audit(c, { kind: 'problem.project.shared', workspaceId, targetId: projectId, target: 'the Producer Studio team', data: { report: sent.id } })
  return c.json(sent satisfies ProblemSent)
})

async function toCloud(r: ProblemReport): Promise<ProblemSent> {
  const { cloud } = await import('../desktop/link')
  const client = cloud()
  if (!client) throw new HttpError(409, 'conflict', 'This computer isn’t linked to producerstudio.app, so it can’t send a report. Link it in Settings → This computer, or copy the report and send it from the website.')
  let res: Response
  try {
    // a job here is only known here: what it was and why it failed go, its id doesn't
    const job = r.job ? { what: r.job.what, ...(r.job.error ? { error: r.job.error } : {}) } : undefined
    res = await client.request('POST', '/api/problems', { body: JSON.stringify({ ...r, job }), headers: { 'content-type': 'application/json' }, idleTimeoutMs: 20_000 })
  } catch (err) {
    log.warn('a problem report could not reach the cloud', { err })
    throw new HttpError(503, 'server', 'Producer couldn’t reach producerstudio.app. Try again when you’re connected.')
  }
  const answer = (await res.json().catch(() => ({}))) as ProblemSent & { error?: string }
  if (!res.ok) throw new HttpError(res.status === 401 ? 409 : res.status, res.status === 429 ? 'quota' : 'conflict', res.status === 401 ? 'This computer is signed out of producerstudio.app. Link it again in Settings → This computer.' : (answer.error ?? 'producerstudio.app didn’t take the report.'))
  return answer
}
