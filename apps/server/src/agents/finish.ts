// What an agent does once a recording or a project is ready (roadmap step 13b): shorts from moments it picked, exports,
// a link to share one, the words to post with it, and Send to Publisher. The agent is the AI here: Producer's own code
// checks what it picked and wrote (core checkMoments, checkPostWords, postProblems), and the space's AI is never asked.
import {
  MAX_SHORTS,
  PUNCH_STYLES,
  checkMoments,
  checkPostWords,
  postProblems,
  sendProblem,
  shortExportRequest,
  shortLines,
  shortProject,
  type ExportRequest,
  type PersonSample,
  type PostWords,
  type ShortLine,
} from '@producer/core'
import { and, desc, eq } from 'drizzle-orm'
import * as z from 'zod/v4'
import { ToolError } from '../ai/tools'
import { ctx } from '../context'
import { exportsTable, type projects } from '../db/schema'
import { assetDoc } from '../dto'
import { enqueue, getJob } from '../jobs/queue'
import { assertQueueRoom } from '../limits'
import { startTrack } from '../media/track'
import { loadLink, startSend } from '../publisher'
import { shareExport } from '../routes/share'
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
      followSpeaker: z.boolean().default(true).describe('Keep the speaker in the middle of the tall frame. This has to look at the video first, so it may answer with a job to wait for'),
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
  share_export: z
    .object({ exportId: ExportId })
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
  make_shorts: 'Make shorts',
  export_video: 'Export a video',
  share_export: 'Get a link to share',
  write_post: 'Write the words to post',
  send_to_publisher: 'Send to Publisher',
}

/** Tools whose work can be seen outside Producer. */
export const REACHES_OUT = new Set(['share_export', 'send_to_publisher'])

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
  const transcript = await transcriptOf(a, row)
  const lines = shortLines(transcript)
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
  } else if (i.followSpeaker) {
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
    const doc = shortProject({ asset, moment: m, name: m.title, cut: i.cut, captions: i.captions, hook: i.showHook, punch: i.zooms as never, samples })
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
    case 'share_export': {
      const i = parse(name, FINISH_EDIT.share_export, raw)
      const { ex, project } = await exportOf(a, i.exportId)
      const l = await shareExport(project, ex.id, a.user.id, {}, { live: true })
      const url = l.url.startsWith('http') ? l.url : `${base ?? ''}${l.url}`
      return json({ ok: true, url, opens: l.hasPassword ? 'It has a password; the person who made the link knows it.' : 'Anyone with the link can watch it.', download: l.allowDownload, expires: l.expiresAt ? new Date(l.expiresAt).toISOString() : 'never' })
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
