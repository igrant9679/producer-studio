// What every agent tool uses (roadmap step 13): its space's projects and clips (another space's are "not here"), slow
// work waited for a little, transcripts made when the key may, and a project saved as the agent's.
import { and, eq, inArray, sql } from 'drizzle-orm'
import * as z from 'zod/v4'
import { type ExportPublished, type Project, type RecipeResult, type Transcript, wordsNeedTiming } from '@producer/core'
import { ToolError } from '../ai/tools'
import { whisperAvailable, whisperLanguage } from '../ai/whisper'
import { ctx } from '../context'
import { jobs } from '../db/schema'
import { jobDto } from '../dto'
import { HttpError } from '../http'
import { type JobRow, enqueue, getJob } from '../jobs/queue'
import { assertQueueRoom } from '../limits'
import { recordActivity } from '../services/activity'
import { type AssetRow, loadAsset } from '../services/assets'
import { insertProject, loadProjectRow, type ProjectRow } from '../services/projects'
import type { Agent } from './keys'

/** How long one call waits for slow work (a transcript, a voiceover) before it answers "still going, ask get_job". */
let waitMs = 25_000
/** Tests don't wait. */
export function setAgentWait(ms: number) {
  waitMs = ms
}

export const ProjectId = z.string().min(1).max(100).describe('Project id, from list_projects')
export const AssetId = z.string().min(1).max(100).describe('Recording or picture id, from list_recordings')

export const json = (v: unknown) => JSON.stringify(v)
export const r2 = (n: number) => Math.round(n * 100) / 100

export function parse<T extends z.ZodType>(name: string, schema: T, raw: unknown): z.infer<T> {
  const r = schema.safeParse(raw)
  if (!r.success) throw new ToolError(`Invalid input for ${name}: ${r.error.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; ')}`)
  return r.data
}

/** The row, or null when it isn't there. */
const orNull = <T>(p: Promise<T>) =>
  p.catch((e) => {
    if (e instanceof HttpError && e.status === 404) return null
    throw e
  })

/** A project of this space that isn't in the trash. Another space's is "not here", as if it didn't exist. */
export async function projectOf(a: Agent, id: string): Promise<ProjectRow> {
  const row = await orNull(loadProjectRow(id))
  if (!row || row.workspaceId !== a.workspaceId) throw new ToolError(`No project ${id} in this space. list_projects has the ones there are.`)
  if (row.trashedAt) throw new ToolError(`“${row.name}” is in the trash. Someone has to restore it in Producer first.`)
  return row
}

export async function assetOf(a: Agent, id: string): Promise<AssetRow> {
  const row = await orNull(loadAsset(id))
  if (!row || row.workspaceId !== a.workspaceId || row.trashedAt) throw new ToolError(`No recording ${id} in this space. list_recordings has the ones there are.`)
  return row
}

export function usable(row: AssetRow): AssetRow {
  if (row.status === 'ready') return row
  throw new ToolError(row.status === 'error' ? `“${row.name}” couldn’t be processed, so it can’t be used.` : `“${row.name}” is still being processed. Try again in a moment.`)
}

export const link = (base: string | undefined, id: string) => (base ? { url: `${base}/edit/${id}` } : {})

/** Whether one call has waited as long as it may. */
export function untilLate(): () => boolean {
  const until = Date.now() + waitMs
  return () => Date.now() >= until
}

/** Waits for a job for a while; the job as it is when the time is up. */
export async function settle(id: string): Promise<JobRow> {
  const until = Date.now() + waitMs
  for (;;) {
    const j = await getJob(id)
    if (!j) throw new ToolError('That work was cancelled.')
    if ((j.status !== 'queued' && j.status !== 'running') || Date.now() >= until) return j
    await new Promise((r) => setTimeout(r, Math.min(500, Math.max(10, until - Date.now()))))
  }
}

/** The transcription of a clip that is waiting or running, or a new one. */
export async function transcribeJob(a: Agent, row: AssetRow, language?: string, keep = false): Promise<JobRow> {
  const going = await ctx()
    .db.select()
    .from(jobs)
    .where(and(eq(jobs.workspaceId, a.workspaceId), eq(jobs.kind, 'ai.transcribe'), inArray(jobs.status, ['queued', 'running']), sql`${jobs.input} ->> 'assetId' = ${row.id}`))
    .limit(1)
  if (going[0]) return going[0]
  if (row.meta?.hasAudio !== false) {
    if (!whisperAvailable()) throw new ToolError('This server can’t transcribe.')
    whisperLanguage(language)
  }
  await assertQueueRoom(a.workspaceId)
  return enqueue('ai.transcribe', { assetId: row.id, ...(language ? { language } : {}), ...(keep ? { keep } : {}) }, { workspaceId: a.workspaceId, userId: a.user.id, projectId: row.projectId, message: `${keep ? 'Listening to' : 'Transcribing'} ${row.name}` })
}

/** A clip's transcript: the one it has, or one made now when the key may edit and it takes no longer than a call may.
 * `exact`: it is about to be cut by, so one made before word times were matched to the sound is heard again first. */
export async function transcriptOf(a: Agent, row: AssetRow, o: { exact?: boolean } = {}): Promise<Transcript> {
  const had = row.meta?.transcript
  if (had && (!o.exact || a.access !== 'edit' || row.status !== 'ready' || !wordsNeedTiming(had) || !whisperAvailable())) return had
  if (had) {
    const j = await settle((await transcribeJob(a, row, undefined, true)).id)
    if (j.status === 'queued' || j.status === 'running') throw new ToolError(`“${row.name}” is being listened to again so it is cut in the right places (job ${j.id}). Its words stay as they are. Call get_job until it is done, then call this again (line numbers from get_recording_lines may have changed: read them again).`)
    return (j.status === 'done' ? (await loadAsset(row.id)).meta?.transcript : undefined) ?? had
  }
  usable(row)
  if (row.kind === 'image') throw new ToolError(`“${row.name}” is a picture: nothing is said in it.`)
  if (a.access !== 'edit') throw new ToolError(`“${row.name}” has no transcript yet, and this connection only reads. Transcribe it in Producer first.`)
  const j = await settle((await transcribeJob(a, row)).id)
  if (j.status === 'done') {
    const t = (await loadAsset(row.id)).meta?.transcript
    if (t) return t
  }
  if (j.status === 'error' || j.status === 'cancelled') throw new ToolError(`“${row.name}” couldn’t be transcribed: ${jobDto(j).error ?? 'it was cancelled'}`)
  throw new ToolError(`“${row.name}” is being transcribed (job ${j.id}, ${Math.max(0, Math.round(j.progress * 100))}%). Call get_job until it is done, then call this again.`)
}

/** A job in a few words: never its whole result (a transcript, a script), only what it made. */
export function jobForAgent(j: JobRow) {
  const d = jobDto(j)
  const r = (d.result ?? {}) as Partial<Pick<RecipeResult, 'made' | 'did' | 'look'>> & { asset?: { id?: string; asset?: { id?: string } }; assetId?: string; exportId?: string; duration?: number; published?: ExportPublished }
  const assetId = r.asset?.asset?.id ?? r.asset?.id ?? r.assetId
  const done = d.status === 'done'
  return {
    jobId: d.id,
    kind: d.kind,
    status: d.status,
    ...(d.status === 'running' && d.progress >= 0 ? { progress: `${Math.round(d.progress * 100)}%` } : {}),
    ...(d.message && !done ? { message: d.message } : {}),
    ...(d.error ? { error: d.error } : {}),
    ...(done && assetId ? { assetId } : {}),
    ...(done && r.exportId ? { exportId: r.exportId } : {}),
    // a recipe's run: the projects it made, what was done and what a person should look at
    ...(done && d.kind === 'recipe.run' ? { projects: r.made, did: r.did, ...(r.look?.length ? { worthALook: r.look } : {}) } : {}),
    ...(done && r.published ? { url: r.published.url } : {}),
    ...(done && typeof r.duration === 'number' ? { seconds: r2(r.duration) } : {}),
  }
}

/** A project the agent made, in the space's list and its activity. */
export async function newProject(a: Agent, doc: Project, kind?: 'producer'): Promise<ProjectRow> {
  const row = await insertProject({ workspaceId: a.workspaceId, userId: a.user.id, doc, ...(kind ? { kind } : {}) })
  const said = { id: row.id, version: row.version }
  ctx().bus.publish(row.workspaceId, 'project', said, { id: row.id, inline: said })
  await recordActivity({ workspaceId: row.workspaceId, projectId: row.id, actorId: a.user.id, kind: 'project.created', data: { project: row.name, agent: a.key.name } })
  return row
}
