// What an agent does once a recording or a project is ready (roadmap step 13b): shorts from moments it picked, exports,
// a link to share one, the words to post with it, and Send to Publisher. The agent is the AI here: Producer's own code
// checks what it picked and wrote (core checkMoments, checkPostWords, postProblems), and the space's AI is never asked.
import {
  resultState,
  type Finding,
  type FinishCheckResult,
  MAX_SHORTS,
  PUNCH_STYLES,
  checkMoments,
  checkPostWords,
  checkProject,
  fileFindingsNow,
  findingClock,
  type Project,
  postProblems,
  sendProblem,
  shortExportRequest,
  shortLines,
  canFrame,
  shortProject,
  type ExportRequest,
  type PersonSample,
  type PostWords,
  type ShortLine,
} from '@producer/core'
import { and, desc, eq, sql } from 'drizzle-orm'
import * as z from 'zod/v4'
import { ToolError } from '../ai/tools'
import { ctx } from '../context'
import { exportsTable, jobs, type projects } from '../db/schema'
import { assetDoc } from '../dto'
import { enqueue, getJob } from '../jobs/queue'
import { assertQueueRoom } from '../limits'
import { hydrateAssets } from '../services/projects'
import { startTrack } from '../media/track'
import { loadLink, startSend } from '../publisher'
import { spaceResults } from '../results'
import { lookAgain, shareExport } from '../routes/share'
import { AssetId, ProjectId, assetOf, jobForAgent, json, link, newProject, parse, projectOf, r2, settle, transcriptOf, usable } from './common'
import type { Agent } from './keys'

type ProjectRow = typeof projects.$inferSelect
type ExportRow = typeof exportsTable.$inferSelect

const ExportId = z.string().min(1).max(100).describe('Export id, from list_exports or a finished export_video')

export const FINISH_READ = {
  list_exports: z
    .object({ projectId: ProjectId })
    .describe('A project’s finished exports, newest first: exportId, its file’s assetId (get_recording_lines reads what is said in it), length, size, whether its words to post are written and whether it went to Publisher.'),
  get_post: z.object({ exportId: ExportId }).describe('The words written to post with an export (titles, description, chapters, hashtags, a caption per platform), anything wrong with them, and whether it can go to Publisher.'),
  get_results: z
    .object({ limit: z.number().int().min(1).max(100).default(30) })
    .describe('How the videos sent to Publisher did: where each stands, its numbers per account, and its first week against the usual of the same account (2 is twice as many; left out until that can be said). Also what the better ones have in common, when there are enough videos to say it isn’t luck. Use it when picking moments for new shorts, as a hint and not a rule.'),
} as const

export const FINISH_EDIT = {
  make_shorts: z
    .object({
      assetId: AssetId,
      moments: z
        .array(
          z.object({
            fromLine: z.number().int().min(0).describe('First line of the moment, from get_recording_lines'),
            toLine: z.number().int().min(0).describe('Last line of the moment'),
            title: z.string().trim().min(1).max(80).describe('A few words naming it: the new project’s name'),
            hook: z.string().trim().max(90).optional().describe('The line on screen for the first seconds, to stop the scroll; left out, the title'),
          }),
        )
        .min(1)
        .max(MAX_SHORTS)
        .describe('The strongest moments, best first: each one complete thought, 20 to 60 seconds long (15 to 75 allowed), none overlapping'),
      cut: z.boolean().default(true).describe('Cut pauses, filler words and repeated lines'),
      captions: z.boolean().default(true),
      showHook: z.boolean().default(true),
      zooms: z.enum(PUNCH_STYLES.map((p) => p.style) as [string, ...string[]]).default('smooth').describe('Punch-in zooms at the cuts'),
      followSpeaker: z.boolean().default(true).describe('Keep the speaker in the middle of the tall frame, or show whoever is talking in a conversation whose speakers have been found. This has to look at the video first, so it may answer with a job to wait for'),
      followJobId: z.string().max(100).optional().describe('The finished job an earlier make_shorts gave: call again with the same moments and this'),
    })
    .describe('Make shorts from a recording: each moment becomes its own 9:16 project, cut, captioned, with its hook. Read get_recording_lines first and pick by line number. Moments that are too long, too short or overlapping are put right or left out, and the answer says so.'),
  export_video: z
    .object({
      projectId: ProjectId,
      resolution: z.enum(['720p', '1080p', '1440p', '4k']).default('1080p'),
      format: z.enum(['mp4', 'webm', 'gif', 'mp3', 'wav']).default('mp4').describe('mp3 and wav are the sound only'),
      captions: z.enum(['burn', 'sidecar', 'none']).optional().describe('burn: drawn on the video (the default); sidecar: a separate file too; none: left off'),
      name: z.string().trim().min(1).max(200).optional(),
    })
    .describe('Start making the finished video file of a project. It takes a while: the answer is a job id; get_job gives the exportId when it is done.'),
  check_video: z
    .object({ exportId: ExportId })
    .describe('The finish check of an export: it watches and listens to the finished video. Lists joins that sound clipped (the word and the time), black or frozen picture, missing sound, captions too fast to read, text off the frame, and more, each with its id and the fix there is. It takes a while: when it answers with a job, call get_job until it is done, then call this again. fix_findings makes the fixes.'),
  share_export: z
    .object({
      exportId: ExportId,
      askApproval: z.boolean().optional().describe('The page also asks for Approve or Ask for changes, and takes notes at moments of the video'),
      sameLink: z.boolean().optional().describe('Show this export at the link reviewers already have and ask them again, instead of making a link. For after their notes are done'),
    })
    .describe('A link to watch an export. Anyone who has the link can watch and download it, without an account, so only make one when the person asks for it. An export that has a link already gives that one.'),
  write_post: z
    .object({
      exportId: ExportId,
      titles: z
        .array(z.object({ text: z.string().trim().min(1).max(100), line: z.number().int().min(0).describe('The line of the export it is built on') }))
        .min(1)
        .max(3)
        .describe('Up to three different titles (YouTube can test three), the best first: the first is the one Publisher gets'),
      description: z.string().trim().min(1).max(4800).describe('Two or three short paragraphs, without chapters or hashtags'),
      chapters: z
        .array(z.object({ line: z.number().int().min(0).describe('The line the chapter starts at'), title: z.string().trim().min(1).max(60) }))
        .max(20)
        .optional()
        .describe('Only for an export of three minutes or more: at least three, each ten seconds or longer. Their times come from the lines'),
      hashtags: z.array(z.string().max(40)).max(10).optional().describe('Without the # sign, most relevant first'),
      captions: z
        .object({ tiktok: z.string().max(2200), instagram: z.string().max(2200), linkedin: z.string().max(3000) })
        .partial()
        .optional()
        .describe('A caption per platform, without hashtags (they are added after)'),
      replaceEdited: z.boolean().optional().describe('Write over words a person has edited. Only when they asked for that'),
    })
    .describe('Keep the words to post with an export, where the person sees them in Ready to post. Read the export’s own lines first (list_exports gives its assetId, get_recording_lines reads it): every claim and number has to be one the video says. The answer lists anything to put right.'),
  send_to_publisher: z
    .object({ exportId: ExportId })
    .describe('Send an export with its words to MeYouSocial Publisher, where it waits for a person’s approval before anything is posted. Needs the words (write_post) and a space an owner has connected to Publisher.'),
} as const

export const FINISH_TITLES: Record<string, string> = {
  list_exports: 'List exports',
  get_post: 'Read the words to post',
  get_results: 'Read how videos did',
  make_shorts: 'Make shorts',
  export_video: 'Export a video',
  check_video: 'Check a finished video',
  share_export: 'Get a link to share',
  write_post: 'Write the words to post',
  send_to_publisher: 'Send to Publisher',
}

/** Tools whose work can be seen outside Producer. */
export const REACHES_OUT = new Set(['share_export', 'send_to_publisher', 'finish_note', 'import_video', 'finish_videos'])

// ---- exports ---------------------------------------------------------------------------------------------------------

/** An export of this space whose project isn't in the trash. */
async function exportOf(a: Agent, id: string): Promise<{ ex: ExportRow; project: ProjectRow }> {
  const [ex] = await ctx().db.select().from(exportsTable).where(eq(exportsTable.id, id)).limit(1)
  if (!ex || ex.workspaceId !== a.workspaceId) throw new ToolError(`No export ${id} in this space. list_exports has a project’s.`)
  return { ex, project: await projectOf(a, ex.projectId) }
}

const shownPost = (w: PostWords) => ({
  titles: w.titles,
  description: w.description,
  chapters: w.chapters,
  ...(w.chaptersNote ? { chaptersNote: w.chaptersNote } : {}),
  hashtags: w.hashtags,
  captions: w.captions,
  toPutRight: postProblems(w).map((p) => `${p.part}: ${p.text}`),
})

export async function finishRead(a: Agent, name: keyof typeof FINISH_READ, raw: unknown): Promise<string> {
  switch (name) {
    case 'list_exports': {
      const i = parse(name, FINISH_READ.list_exports, raw)
      const row = await projectOf(a, i.projectId)
      const rows = await ctx().db.select().from(exportsTable).where(and(eq(exportsTable.projectId, row.id), eq(exportsTable.workspaceId, a.workspaceId))).orderBy(desc(exportsTable.createdAt)).limit(50)
      return json({
        project: row.name,
        exports: rows.map((e) => ({
          exportId: e.id,
          name: e.name,
          assetId: e.assetId,
          format: e.format,
          resolution: e.resolution,
          seconds: r2(e.duration),
          megabytes: r2(e.sizeBytes / 1024 / 1024),
          made: new Date(e.createdAt).toISOString(),
          wordsToPost: !!e.post,
          ...(e.published ? { inPublisher: e.published.url } : {}),
        })),
      })
    }
    case 'get_results': {
      const i = parse(name, FINISH_READ.get_results, raw)
      const r = await spaceResults(a.workspaceId)
      const day = (t: number | undefined) => (t ? new Date(t).toISOString() : undefined)
      return json({
        connected: r.connected,
        ...(r.at ? { asked: day(r.at) } : {}),
        ...(r.error ? { problem: r.error } : {}),
        inCommon: r.patterns.have < r.patterns.need ? `Too early to say: ${r.patterns.have} of the ${r.patterns.need} videos it needs can be compared.` : r.patterns.patterns.length ? r.patterns.patterns.map((p) => `${p.who}: ${p.times}× the others (${p.count} against ${p.others}). Goes together; not proof of why.`) : `Nothing stands out among ${r.patterns.have} videos that luck wouldn’t give.`,
        didWell: r.told,
        videos: r.videos.slice(0, i.limit).map((v) => ({
          exportId: v.exportId,
          name: v.name,
          seconds: r2(v.seconds),
          stands: resultState(v.results, Date.now()),
          ...(v.compared && 'ratio' in v.compared ? { againstUsual: r2(v.compared.ratio) } : {}),
          accounts: (v.results?.accounts ?? []).map((x) => ({ network: x.network, status: x.status, ...(x.postedAt ? { out: day(x.postedAt) } : {}), ...(x.link ? { link: x.link } : {}), ...(x.latest ? { numbers: { ...x.latest, at: day(x.latest.at) } } : {}) })),
        })),
      })
    }
    case 'get_post': {
      const i = parse(name, FINISH_READ.get_post, raw)
      const { ex } = await exportOf(a, i.exportId)
      const connected = !!(await loadLink(a.workspaceId))
      const why = connected ? sendProblem(ex) : 'This space isn’t connected to Publisher. An owner connects it in Settings → Publisher.'
      return json({
        exportId: ex.id,
        name: ex.name,
        words: ex.post ? { ...shownPost(ex.post), ...(ex.post.editedAt ? { editedByAPerson: true } : {}) } : null,
        publisher: ex.published ? { sent: true, url: ex.published.url } : { sent: false, ready: !why, ...(why ? { why } : {}) },
      })
    }
  }
}

// ---- the finish check ------------------------------------------------------------------------------------------------

/** The check of this export there is already (done, or on its way): an export never changes. */
export async function checkOf(a: Agent, ex: ExportRow): Promise<string | undefined> {
  const [j] = await ctx()
    .db.select({ id: jobs.id, status: jobs.status, joins: sql<string | null>`${jobs.result} ->> 'joins'` })
    .from(jobs)
    .where(and(eq(jobs.workspaceId, a.workspaceId), eq(jobs.kind, 'export.check'), sql`${jobs.input} ->> 'exportId' = ${ex.id}`))
    .orderBy(desc(jobs.createdAt))
    .limit(1)
  // one from before joins were listened to is made again
  return j && (j.status === 'queued' || j.status === 'running' || (j.status === 'done' && j.joins !== null)) ? j.id : undefined
}

export async function startCheck(a: Agent, ex: ExportRow): Promise<string> {
  await assertQueueRoom(a.workspaceId)
  return (await enqueue('export.check', { exportId: ex.id }, { workspaceId: a.workspaceId, userId: a.user.id, projectId: ex.projectId, message: 'Waiting to check the export' })).id
}

/** The timeline's findings and the file's, as the project is now, in time order. */
export function findingsOf(p: Project, r: FinishCheckResult): Finding[] {
  const own = checkProject(p, { range: r.request.range, framing: r.framing, vertical: r.request.preset === 'shorts' ? true : p.height > p.width ? 'guess' : undefined })
  return [...own, ...fileFindingsNow(p, r.findings, own)].sort((x, y) => (x.t ?? Infinity) - (y.t ?? Infinity))
}

/** A finished check of one of a project's exports. */
export async function checkedExport(a: Agent, projectId: string, exportId: string): Promise<FinishCheckResult> {
  const { ex } = await exportOf(a, exportId)
  if (ex.projectId !== projectId) throw new ToolError(`Export ${exportId} isn’t one of project ${projectId}’s.`)
  const id = await checkOf(a, ex)
  const j = id ? await getJob(id) : null
  if (j?.status !== 'done') throw new ToolError('That export hasn’t been checked yet: check_video does it and gives the ids.')
  return j.result as unknown as FinishCheckResult
}

// ---- shorts ----------------------------------------------------------------------------------------------------------

type Picked = z.infer<typeof FINISH_EDIT.make_shorts>['moments'][number]

/** The moments as code lets them through, one at a time so each one left out or changed is said. */
export function pickMoments(lines: ShortLine[], picked: Picked[]) {
  const kept: Picked[] = []
  const notes: string[] = []
  let moments = checkMoments(lines, [])
  for (const m of picked) {
    const next = checkMoments(lines, [...kept, m])
    if (next.length === moments.length) {
      notes.push(`“${m.title}” (lines ${m.fromLine}–${m.toLine}) was left out: it overlaps another moment, isn’t in the recording, or can’t be made 15 to 75 seconds long.`)
      continue
    }
    kept.push(m)
    moments = next
    const got = moments[moments.length - 1]
    if (got.fromLine !== Math.min(m.fromLine, m.toLine) || got.toLine !== Math.max(m.fromLine, m.toLine)) notes.push(`“${m.title}” is lines ${got.fromLine}–${got.toLine}, so that it is 15 to 75 seconds long.`)
  }
  return { moments, notes }
}

async function makeShorts(a: Agent, raw: unknown, base?: string): Promise<string> {
  const i = parse('make_shorts', FINISH_EDIT.make_shorts, raw)
  const row = usable(await assetOf(a, i.assetId))
  if (row.kind !== 'video') throw new ToolError(`“${row.name}” isn’t a video, and shorts need a picture.`)
  const transcript = await transcriptOf(a, row, { exact: i.cut })
  const lines = shortLines(transcript)
  // heard again just now, its pauses found: the lines the agent counted in may be others
  const read = row.meta?.transcript && transcript !== row.meta.transcript ? shortLines(row.meta.transcript) : lines
  if (read.length !== lines.length || read.some((l, k) => l.text !== lines[k].text))
    throw new ToolError(`“${row.name}” was listened to again so it is cut in the right places, and its line numbers have changed. Read get_recording_lines again and pick from those. Nothing was made.`)
  if (!lines.length) throw new ToolError(`Nothing is said in “${row.name}”, so there are no moments to pick.`)
  const { moments, notes } = pickMoments(lines, i.moments)
  if (!moments.length) throw new ToolError(notes.join(' '))

  let samples: PersonSample[] | undefined
  if (i.followJobId) {
    const j = await getJob(i.followJobId)
    if (!j || j.workspaceId !== a.workspaceId || j.kind !== 'media.track' || j.input.assetId !== row.id) throw new ToolError(`Job ${i.followJobId} isn’t one make_shorts started for this recording. Leave followJobId out to start it.`)
    if (j.status === 'queued' || j.status === 'running') throw new ToolError(`Still looking for the speaker (job ${j.id}). Call get_job until it is done, then call this again.`)
    samples = (j.result as { samples?: PersonSample[] } | null)?.samples
    if (j.status !== 'done') notes.push('The speaker couldn’t be followed, so the shorts are framed from the middle.')
  } else if (i.followSpeaker && !canFrame(row.meta?.conversation)) {
    let id: string | undefined
    try {
      id = (await startTrack(row, a.user.id, moments.map((m) => ({ start: m.start, end: m.end })))).id
    } catch (err) {
      notes.push(`The speaker isn’t followed (${err instanceof Error ? err.message.replace(/\.$/, '') : 'it failed'}), so the shorts are framed from the middle.`)
    }
    if (id) {
      const j = await settle(id)
      if (j.status === 'queued' || j.status === 'running')
        return json({ ok: false, wait: `Looking for the speaker in the picture. Call get_job until this job is done, then call make_shorts again with the same moments and followJobId. No short is made yet.`, followJobId: j.id })
      samples = (j.result as { samples?: PersonSample[] } | null)?.samples
      if (j.status !== 'done') notes.push('The speaker couldn’t be followed, so the shorts are framed from the middle.')
    }
  }

  const asset = { ...assetDoc(row), transcript }
  const made = []
  for (const m of moments) {
    const doc = shortProject({ asset, moment: m, name: m.title, cut: i.cut, captions: i.captions, hook: i.showHook, punch: i.zooms as never, samples, ...(i.followSpeaker ? { conversation: row.meta?.conversation } : {}) })
    const p = await newProject(a, doc)
    made.push({ projectId: p.id, name: p.name, lines: [m.fromLine, m.toLine], seconds: r2(p.duration), ...link(base, p.id) })
  }
  return json({ ok: true, shorts: made, ...(notes.length ? { notes } : {}) })
}

// ---- the words to post -----------------------------------------------------------------------------------------------

async function writePost(a: Agent, raw: unknown): Promise<string> {
  const i = parse('write_post', FINISH_EDIT.write_post, raw)
  const { ex } = await exportOf(a, i.exportId)
  if (ex.format === 'gif') throw new ToolError('A GIF has no sound, so there is nothing said to write about.')
  if (ex.post?.editedAt && !i.replaceEdited) throw new ToolError('Someone has edited the words of this export. get_post reads them. Write over them only if the person asks for that, with replaceEdited: true.')
  const lines = shortLines(await transcriptOf(a, await assetOf(a, ex.assetId)))
  if (!lines.length) throw new ToolError('Nothing is said in this export, so there is nothing to write about.')
  const outside = [...i.titles, ...(i.chapters ?? [])].find((x) => x.line >= lines.length)
  if (outside) throw new ToolError(`The export has ${lines.length} lines, 0 to ${lines.length - 1}; there is no line ${outside.line}. Count in the export’s own lines (get_recording_lines with its assetId ${ex.assetId}), not the recording’s.`)
  const post = checkPostWords(lines, i, ex.duration, Date.now())
  await ctx().db.update(exportsTable).set({ post }).where(eq(exportsTable.id, ex.id))
  return json({ ok: true, exportId: ex.id, ...shownPost(post) })
}

// ---- running them ----------------------------------------------------------------------------------------------------

export async function finishEdit(a: Agent, name: keyof typeof FINISH_EDIT, raw: unknown, base?: string): Promise<string> {
  switch (name) {
    case 'make_shorts':
      return makeShorts(a, raw, base)
    case 'export_video': {
      const i = parse(name, FINISH_EDIT.export_video, raw)
      const row = await projectOf(a, i.projectId)
      if (row.duration <= 0) throw new ToolError('The project is empty: add something to the timeline first.')
      const label = i.name ?? row.name
      const tall = row.width < row.height
      // a short takes the Shorts preset, as Export all gives it; anything else the export window's defaults
      const ask: ExportRequest = { ...(tall ? shortExportRequest(label) : { fps: 30, quality: 'standard', name: label }), resolution: i.resolution, format: i.format, ...(i.captions ? { captions: i.captions } : {}) }
      await assertQueueRoom(a.workspaceId)
      const queued = await enqueue('export.render', { ...ask, projectId: row.id }, { workspaceId: a.workspaceId, userId: a.user.id, projectId: row.id, message: 'Waiting to render' })
      return json(jobForAgent(await settle(queued.id)))
    }
    case 'check_video': {
      const i = parse(name, FINISH_EDIT.check_video, raw)
      const { ex, project } = await exportOf(a, i.exportId)
      const j = await settle((await checkOf(a, ex)) ?? (await startCheck(a, ex)))
      if (j.status !== 'done') return json(jobForAgent(j))
      const r = j.result as unknown as FinishCheckResult
      const list = findingsOf(await hydrateAssets(project.doc, project.workspaceId), r)
      return json({
        ok: true,
        exportId: ex.id,
        projectId: ex.projectId,
        found: list.map((f) => ({ id: f.id, ...(f.t !== undefined ? { at: r2(f.t), clock: findingClock(f.t) } : {}), what: f.what, sure: f.sure === 'fault', ...(f.fix ? { fix: f.fix.label } : f.reexport ? { fix: 'Export again' } : {}) })),
        ...(r.notes.length ? { notes: r.notes } : {}),
        ...(project.updatedAt > ex.createdAt + 2000 ? { changed: 'The project has changed since this export. Export again to check it as it is now.' } : {}),
        ...(list.some((f) => f.fix) ? { next: 'fix_findings with the ids worth fixing, then export_video and check_video again.' } : {}),
      })
    }
    case 'share_export': {
      const i = parse(name, FINISH_EDIT.share_export, raw)
      const { ex, project } = await exportOf(a, i.exportId)
      const l = i.sameLink ? (await lookAgain(project, a.user.id, ex.id))[0] : await shareExport(project, ex.id, a.user.id, i.askApproval ? { askApproval: true } : {}, { live: true })
      const url = l.url.startsWith('http') ? l.url : `${base ?? ''}${l.url}`
      return json({ ok: true, url, opens: l.hasPassword ? 'It has a password; the person who made the link knows it.' : 'Anyone with the link can watch it.', download: l.allowDownload, asksForApproval: l.askApproval, expires: l.expiresAt ? new Date(l.expiresAt).toISOString() : 'never' })
    }
    case 'write_post':
      return writePost(a, raw)
    case 'send_to_publisher': {
      const i = parse(name, FINISH_EDIT.send_to_publisher, raw)
      const { ex } = await exportOf(a, i.exportId)
      if (ex.published) return json({ ok: true, note: 'It is in Publisher already.', url: ex.published.url })
      const j = await settle((await startSend(ex, a.user.id, base)).id)
      return json({ ...jobForAgent(j), ...(j.status === 'done' ? { note: 'It is in Publisher, waiting for a person’s approval.' } : {}) })
    }
  }
}
