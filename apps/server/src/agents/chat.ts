// Producer from an AI chat (roadmap step 33): a video brought in by its link, and videos finished in one go (exported,
// checked, given a review link and a picture to show). Both can be called again without doing anything twice: that is
// how a chat waits for work longer than one call may take.
import { MAX_SHORTS, shortExportRequest, type ExportRequest, type FinishCheckResult, findingClock } from '@producer/core'
import { and, desc, eq, gte, inArray, isNull, sql } from 'drizzle-orm'
import * as z from 'zod/v4'
import { ToolError } from '../ai/tools'
import { ctx } from '../context'
import { assets, exportsTable, jobs } from '../db/schema'
import { jobDto } from '../dto'
import { HttpError } from '../http'
import { newId } from '../ids'
import { enqueue, getJob, type JobRow } from '../jobs/queue'
import { assertQueueRoom } from '../limits'
import { log } from '../log'
import { IMPORT_JOB, fileLink, websiteOfLink, type ImportInput } from '../media/linkImport'
import { shareExport } from '../routes/share'
import { hydrateAssets, type ProjectRow } from '../services/projects'
import { ProjectId, jobForAgent, json, link, parse, projectOf, r2, settle, untilLate } from './common'
import { checkOf, findingsOf, startCheck } from './finish'
import type { Agent } from './keys'
import type { ToolAnswer, ToolPicture } from './protocol'

export const CHAT_EDIT = {
  import_video: z
    .object({
      url: z.string().trim().min(1).max(2048).describe('The address of the video file itself, or a Google Drive or Dropbox share link that anyone with the link can open. Not a YouTube, TikTok or other watching page'),
      name: z.string().trim().min(1).max(200).optional().describe('What to call the recording; left out, the file’s own name'),
    })
    .describe('Bring a video or sound file into the space from a link the person gave, as a recording like one they uploaded. Producer downloads the file. It takes a while: when it answers with a job, call get_job until it is done; its assetId is the recording. Asked again with the same link while it is on its way or just done, it gives the same recording.'),
  finish_videos: z
    .object({
      projectIds: z.array(ProjectId).min(1).max(MAX_SHORTS).describe('The projects to finish, such as the ones make_shorts made'),
      reviewLinks: z.boolean().default(true).describe('Make a link to watch, approve and leave notes on each finished video. Anyone who has the link can open it, without an account. false: no links'),
      asTheyAre: z.boolean().default(false).describe('Finish them even where the check found something that can be fixed'),
    })
    .describe('Finish videos: export each project as MP4, watch and listen to the result for faults, make its review link, and give a picture of each. It takes minutes: while the answer says finished: false, call it again with the same projects and it carries on where it was. A project changed since its last export is exported again. Where the check finds a fault that can be fixed, there is no link yet: use fix_findings and call this again.'),
} as const

export const CHAT_TITLES: Record<string, string> = {
  import_video: 'Bring in a video by link',
  finish_videos: 'Finish videos',
}

// ---- a video by link -------------------------------------------------------------------------------------------------

/** How long after a link was brought in asking again gives the same recording instead of a second one. */
const SAME_LINK_MS = 3600_000

async function importVideo(a: Agent, raw: unknown): Promise<string> {
  const i = parse('import_video', CHAT_EDIT.import_video, raw)
  const from = fileLink(i.url)
  // asked again (a chat that lost the answer): the one on its way, or the one just made if it is still in the space
  const [had] = await ctx()
    .db.select()
    .from(jobs)
    .where(and(eq(jobs.workspaceId, a.workspaceId), eq(jobs.kind, IMPORT_JOB), inArray(jobs.status, ['queued', 'running', 'done']), sql`${jobs.input} ->> 'url' = ${i.url}`, gte(jobs.createdAt, Date.now() - SAME_LINK_MS)))
    .orderBy(desc(jobs.createdAt))
    .limit(1)
  let job: JobRow | undefined = had
  if (had?.status === 'done') {
    const id = (had.input as unknown as ImportInput).assetId
    const [there] = await ctx().db.select({ id: assets.id }).from(assets).where(and(eq(assets.id, id), eq(assets.workspaceId, a.workspaceId), isNull(assets.trashedAt))).limit(1)
    if (!there) job = undefined
  }
  if (!job) {
    await assertQueueRoom(a.workspaceId)
    const input: ImportInput = { workspaceId: a.workspaceId, url: i.url, assetId: newId('as'), ...(i.name ? { name: i.name } : {}) }
    job = await enqueue(IMPORT_JOB, { ...input }, { workspaceId: a.workspaceId, userId: a.user.id, message: `Waiting to fetch a video from ${websiteOfLink(from)}` })
  }
  const j = await settle(job.id)
  if (j.status === 'error' || j.status === 'cancelled') throw new ToolError(`The video couldn’t be brought in: ${jobDto(j).error ?? 'it was cancelled'}`)
  return json({ ...jobForAgent(j), next: j.status === 'done' ? 'It is a recording in the space. get_recording_lines reads what is said in it.' : 'Call get_job until this is done; its assetId is the recording.' })
}

// ---- finished videos -------------------------------------------------------------------------------------------------

type Stands = 'finished' | 'exporting' | 'checking' | 'waiting' | 'to fix' | 'failed'

interface Finished {
  projectId: string
  name: string
  stands: Stands
  [more: string]: unknown
}

const GOING: readonly Stands[] = ['exporting', 'checking', 'waiting']
const percent = (j: JobRow) => (j.status === 'running' && j.progress > 0 ? { progress: `${Math.round(j.progress * 100)}%` } : {})

/** The newest full MP4 export of the project as it is now, started by anyone; one from before its last change isn't it. */
async function exportJobOf(row: ProjectRow): Promise<JobRow | undefined> {
  const [j] = await ctx()
    .db.select()
    .from(jobs)
    .where(and(eq(jobs.workspaceId, row.workspaceId), eq(jobs.projectId, row.id), eq(jobs.kind, 'export.render'), gte(jobs.createdAt, row.updatedAt), sql`${jobs.input} ->> 'format' = 'mp4'`, sql`${jobs.input} -> 'range' is null`))
    .orderBy(desc(jobs.createdAt))
    .limit(1)
  return j
}

/** Takes one project as far as it can go right now. */
async function advance(a: Agent, id: string, o: { reviewLinks: boolean; asTheyAre: boolean }, base?: string): Promise<{ at: Finished; assetId?: string }> {
  const row = await projectOf(a, id)
  const is = (stands: Stands, more: Record<string, unknown> = {}): { at: Finished; assetId?: string } => ({ at: { projectId: row.id, name: row.name, stands, ...more, ...link(base, row.id) } })
  if (row.duration <= 0) return is('failed', { why: 'The project is empty.' })

  let render = await exportJobOf(row)
  if (!render) {
    try {
      await assertQueueRoom(a.workspaceId)
    } catch (err) {
      // its own exports may be what fills the queue: this one goes in when one is done
      if (err instanceof HttpError && err.status === 429) return is('waiting', { why: err.message })
      throw err
    }
    const ask: ExportRequest = { ...(row.width < row.height ? shortExportRequest(row.name) : { fps: 30, quality: 'standard', name: row.name }), resolution: '1080p', format: 'mp4' }
    render = await enqueue('export.render', { ...ask, projectId: row.id }, { workspaceId: a.workspaceId, userId: a.user.id, projectId: row.id, message: 'Waiting to render' })
  }
  if (render.status === 'queued' || render.status === 'running') return is('exporting', percent(render))
  const exportId = (render.result as { exportId?: string } | null)?.exportId
  if (render.status !== 'done' || !exportId) return is('failed', { why: jobDto(render).error ?? 'The export was cancelled.', next: 'export_video starts it again.' })
  const [ex] = await ctx().db.select().from(exportsTable).where(and(eq(exportsTable.id, exportId), eq(exportsTable.workspaceId, a.workspaceId))).limit(1)
  if (!ex) return is('failed', { why: 'Its export was deleted.', next: 'export_video makes a new one.' })

  let checkId = await checkOf(a, ex)
  let check: JobRow | null = checkId ? await getJob(checkId) : await failedCheck(a, ex.id)
  if (!check) {
    checkId = await startCheck(a, ex).catch((err) => {
      if (err instanceof HttpError && err.status === 429) return undefined
      throw err
    })
    check = checkId ? await getJob(checkId) : null
    if (!check) return is('waiting', { exportId, why: 'Waiting for room to check it.' })
  }
  if (check.status === 'queued' || check.status === 'running') return is('checking', { exportId, ...percent(check) })

  const facts: Record<string, unknown> = { exportId, seconds: r2(ex.duration), megabytes: r2(ex.sizeBytes / 1024 / 1024) }
  if (check.status === 'done') {
    const found = findingsOf(await hydrateAssets(row.doc, row.workspaceId), check.result as unknown as FinishCheckResult)
    if (found.length) facts.found = found.map((f) => ({ id: f.id, ...(f.t !== undefined ? { clock: findingClock(f.t) } : {}), what: f.what, sure: f.sure === 'fault', ...(f.fix ? { fix: f.fix.label } : {}) }))
    if (!o.asTheyAre && found.some((f) => f.sure === 'fault' && f.fix)) return is('to fix', { ...facts, next: 'fix_findings with this exportId and the ids worth fixing, then finish_videos again. Or finish_videos with asTheyAre: true to leave it.' })
  } else facts.note = 'The finish check couldn’t be made, so nobody has listened to it yet.'

  if (o.reviewLinks) {
    const l = await shareExport(row, ex.id, a.user.id, { askApproval: true }, { live: true })
    facts.reviewLink = l.url.startsWith('http') ? l.url : `${base ?? ''}${l.url}`
    if (l.hasPassword) facts.linkNote = 'It has a password; the person who made the link knows it.'
  }
  return { ...is('finished', facts), assetId: ex.assetId }
}

/** A check of this export that ended without an answer: not tried for ever. */
async function failedCheck(a: Agent, exportId: string): Promise<JobRow | null> {
  const [j] = await ctx()
    .db.select()
    .from(jobs)
    .where(and(eq(jobs.workspaceId, a.workspaceId), eq(jobs.kind, 'export.check'), inArray(jobs.status, ['error', 'cancelled']), sql`${jobs.input} ->> 'exportId' = ${exportId}`))
    .limit(1)
  return j ?? null
}

const PICTURE_MAX = 300 * 1024

/** The small picture of a finished video, to show in the chat. */
async function pictureOf(name: string, assetId: string): Promise<ToolPicture | undefined> {
  try {
    const [row] = await ctx().db.select({ key: assets.thumbKey }).from(assets).where(eq(assets.id, assetId)).limit(1)
    if (!row?.key) return undefined
    const parts: Buffer[] = []
    let size = 0
    for await (const d of await ctx().storage.getStream(row.key)) {
      size += (d as Buffer).length
      if (size > PICTURE_MAX) return undefined
      parts.push(d as Buffer)
    }
    return { name, data: Buffer.concat(parts).toString('base64'), mimeType: 'image/jpeg' }
  } catch (err) {
    log.warn('no picture of a finished video', { assetId, err })
    return undefined
  }
}

async function finishVideos(a: Agent, raw: unknown, base?: string): Promise<ToolAnswer> {
  const i = parse('finish_videos', CHAT_EDIT.finish_videos, raw)
  const ids = [...new Set(i.projectIds)]
  // one that isn't here is said before anything is started
  for (const id of ids) await projectOf(a, id)
  const late = untilLate()
  let all: Array<{ at: Finished; assetId?: string }>
  for (;;) {
    all = []
    for (const id of ids) all.push(await advance(a, id, i, base))
    if (!all.some((v) => GOING.includes(v.at.stands)) || late()) break
    await new Promise((r) => setTimeout(r, 1000))
  }
  const going = all.some((v) => GOING.includes(v.at.stands))
  const toFix = all.some((v) => v.at.stands === 'to fix')
  const text = json({
    finished: all.every((v) => v.at.stands === 'finished'),
    videos: all.map((v) => v.at),
    ...(going ? { next: 'Still going. Call finish_videos again with the same projects in a little while: it carries on where it was.' } : toFix ? { next: 'Put right what the check found, then call finish_videos again.' } : i.reviewLinks ? { links: 'Whoever has a review link can watch the video, approve it or leave notes. get_review_notes reads what they say.' } : {}),
  })
  // the pictures come once, with the last answer
  const pictures = going ? [] : (await Promise.all(all.map((v) => (v.assetId ? pictureOf(v.at.name, v.assetId) : undefined)))).filter((p) => p !== undefined)
  return { text, ...(pictures.length ? { pictures } : {}) }
}

export async function chatEdit(a: Agent, name: keyof typeof CHAT_EDIT, raw: unknown, base?: string): Promise<ToolAnswer> {
  return name === 'import_video' ? { text: await importVideo(a, raw) } : finishVideos(a, raw, base)
}
