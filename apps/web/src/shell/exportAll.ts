// Export all (roadmap step 7, part 7d): every short Make shorts made exports in one go, through the same export queue
// as any export. As many start as the space's plan has room for; the rest wait in this tab and start as those finish
// (the server refuses an export past the limit, so this tab is what holds them). A refusal for any other reason is
// said against its short. With `check`, the finish check runs on each export as it finishes. With `posts` (part 8c),
// once the exports are done each short gets its words to post and a thumbnail, one short at a time (the space's AI
// is asked twice a short; one at a time keeps it under its rate limit), the first design that passes its checks chosen.
import { type ExportResult, type ExportThumbs, type FinishCheckResult, type PostWords, type Project, type ThumbDesign, fileFindingsNow, passingDesigns, shortExportRequest, videoExportRequest } from '@producer/core'
import { create } from 'zustand'
import { HttpError, api, waitForJob } from '../lib/api'
import { browserNotify, claimJobNotice } from '../lib/notify'
import { toast } from '../lib/toast'

export type ExportAllState = 'waiting' | 'exporting' | 'checking' | 'posting' | 'done' | 'failed' | 'stopped'

export interface ExportAllItem {
  projectId: string
  name: string
  /** A whole edit (a recipe's) rather than a short: exported at its own shape. */
  kind?: 'video' | 'short'
  /** The short as it was made: the finish check's timeline findings are worked out on it. */
  project?: Project
  state: ExportAllState
  progress?: number
  result?: ExportResult
  /** The finish check's findings (the file's and the timeline's), when it ran. */
  problems?: number
  /** The check couldn't run, in words. */
  checkNote?: string
  /** Its words to post were written (part 8c). */
  posted?: boolean
  /** The design made its thumbnail. */
  cover?: ThumbDesign
  /** What couldn't be done for its post, in words. */
  postNote?: string
  error?: string
}

export const useExportAll = create<{ run: number; running: boolean; check: boolean; posts: boolean; items: ExportAllItem[] }>(() => ({ run: 0, running: false, check: false, posts: false, items: [] }))

/** How long to wait before asking again when the space's queue is full of work this tab didn't start. */
export const ROOM_RETRY_MS = 15_000

const S = () => useExportAll.getState()
const patch = (run: number, i: number, p: Partial<ExportAllItem>) => {
  if (S().run !== run) return
  useExportAll.setState({ items: S().items.map((x, k) => (k === i ? { ...x, ...p } : x)) })
}

/** The space's queue is full (limits.ts assertQueueRoom): wait and try again, rather than give up on the short. */
export const queueFull = (e: unknown) => e instanceof HttpError && e.status === 429 && /waiting/i.test(e.message)
/** The month's processing minutes are used: nothing more can start this month. */
const outOfMinutes = (e: unknown) => e instanceof HttpError && e.status === 429 && /minutes of processing/i.test(e.message)

/** Export every short, `check`ing each one when asked. Resolves when the last one has finished (or failed). */
export async function exportAll(shorts: Array<{ projectId: string; name: string; kind?: 'video' | 'short'; project?: Project }>, opts: { check: boolean; posts?: boolean }): Promise<void> {
  if (S().running || !shorts.length) return
  const run = S().run + 1
  useExportAll.setState({ run, running: true, check: opts.check, posts: !!opts.posts, items: shorts.map((s) => ({ ...s, state: 'waiting' })) })
  const mine = () => S().run === run
  const pending = shorts.map((_, i) => i)
  const active = new Set<Promise<void>>()
  while (pending.length && mine()) {
    const i = pending[0]
    if (S().items[i]?.state === 'stopped') {
      pending.shift()
      continue
    }
    try {
      const job = await api.exportProject(shorts[i].projectId, (shorts[i].kind === 'video' ? videoExportRequest : shortExportRequest)(shorts[i].name))
      pending.shift()
      // this tab follows it and says how it went: the shell's job notices leave it alone
      claimJobNotice(job.id)
      patch(run, i, { state: 'exporting', progress: job.progress })
      const p = follow(run, i, job.id, opts.check).finally(() => active.delete(p))
      active.add(p)
    } catch (e) {
      if (!mine()) break
      if (queueFull(e)) {
        // one of ours finishing makes room; work this tab didn't start, only time does
        if (active.size) await Promise.race(active)
        else await new Promise((r) => setTimeout(r, ROOM_RETRY_MS))
        continue
      }
      const why = e instanceof Error ? e.message : 'It couldn’t start'
      if (outOfMinutes(e)) {
        for (const k of pending.splice(0)) patch(run, k, { state: 'failed', error: why })
        break
      }
      pending.shift()
      patch(run, i, { state: 'failed', error: why })
    }
  }
  await Promise.all(active)
  if (opts.posts) {
    for (let i = 0; i < S().items.length && mine(); i++) {
      const it = S().items[i]
      if (it.state === 'done' && it.result) await writeItsPost(run, i, it.result.exportId)
    }
  }
  if (!mine()) return
  useExportAll.setState({ running: false })
  announce(S().items, opts.check, !!opts.posts)
}

/** Ask once more while the space's queue is full (it empties as work finishes); anything else is said. */
async function roomy<T>(start: () => Promise<T>, mine: () => boolean): Promise<T> {
  for (let tries = 0; ; tries++) {
    try {
      return await start()
    } catch (e) {
      if (!queueFull(e) || tries >= 40 || !mine()) throw e
      await new Promise((r) => setTimeout(r, ROOM_RETRY_MS))
    }
  }
}

/** One short's words to post, then its thumbnails with the first that passes its checks chosen. */
async function writeItsPost(run: number, i: number, exportId: string) {
  const mine = () => S().run === run
  const notes: string[] = []
  const why = (e: unknown) => (e instanceof Error ? e.message.replace(/\.$/, '') : 'it failed')
  patch(run, i, { state: 'posting', progress: 0 })
  try {
    const job = await roomy(() => api.writePost(exportId), mine)
    claimJobNotice(job.id)
    const done = await waitForJob<{ post: PostWords }>(job.id, (j) => mine() && patch(run, i, { progress: j.progress / 2 }), 1000, { patienceMs: 60_000 })
    const post = done.result?.post
    if (post?.decidedBy === 'ai') patch(run, i, { posted: true })
    else notes.push(`The words couldn’t be written${post?.note ? ` (${post.note.replace(/\.$/, '')})` : ''}`)
  } catch (e) {
    notes.push(`The words couldn’t be written (${why(e)})`)
  }
  if (!mine()) return
  try {
    const job = await roomy(() => api.makeThumbs(exportId, {}), mine)
    claimJobNotice(job.id)
    const done = await waitForJob<{ thumbs: ExportThumbs }>(job.id, (j) => mine() && patch(run, i, { progress: 0.5 + j.progress / 2 }), 1000, { patienceMs: 60_000 })
    const thumbs = done.result?.thumbs
    const pick = thumbs ? (passingDesigns(thumbs)[0] ?? thumbs.designs[0]?.design) : undefined
    if (!pick) throw new Error('No design came back')
    await api.chooseThumb(exportId, pick)
    patch(run, i, { cover: pick })
  } catch (e) {
    notes.push(`The thumbnail couldn’t be made (${why(e)})`)
  }
  patch(run, i, { state: 'done', progress: undefined, ...(notes.length ? { postNote: `${notes.join('. ')}.` } : {}) })
}

async function follow(run: number, i: number, jobId: string, check: boolean) {
  const mine = () => S().run === run
  try {
    const done = await waitForJob<ExportResult>(jobId, (j) => mine() && patch(run, i, { progress: j.progress }), 1000, { patienceMs: 60_000 })
    const result = done.result
    if (!result) throw new Error('The export didn’t come back')
    if (!check) return patch(run, i, { state: 'done', result })
    patch(run, i, { state: 'checking', result, progress: 0 })
    try {
      const job = await api.checkExport(result.exportId)
      claimJobNotice(job.id)
      const checked = await waitForJob<FinishCheckResult>(job.id, (j) => mine() && patch(run, i, { progress: j.progress }), 1000, { patienceMs: 60_000 })
      if (!checked.result) throw new Error('The check didn’t come back')
      patch(run, i, { state: 'done', problems: await problemsIn(S().items[i]?.project, checked.result) })
    } catch (e) {
      patch(run, i, { state: 'done', checkNote: `It couldn’t be checked: ${e instanceof Error ? e.message.replace(/\.$/, '') : 'it failed'}.` })
    }
  } catch (e) {
    patch(run, i, { state: 'failed', error: e instanceof Error ? e.message : 'It failed' })
  }
}

/** The finish check's findings for one export: the file's, and the short's own (as the check's window counts them). */
async function problemsIn(project: Project | undefined, r: FinishCheckResult): Promise<number> {
  if (!project) return r.findings.length
  const { projectFindings } = await import('../editor/FinishCheck')
  const own = projectFindings(project, r)
  return fileFindingsNow(project, r.findings, own).length + own.length
}

/** Don't start the shorts still waiting; the ones exporting carry on (the jobs list can cancel them). */
export function stopExportAll() {
  useExportAll.setState({ items: S().items.map((x) => (x.state === 'waiting' ? { ...x, state: 'stopped' } : x)) })
}

/** One line for the whole run, in words. */
export function exportAllSummary(items: ExportAllItem[], check: boolean, posts = false): string {
  const done = items.filter((x) => x.state === 'done')
  const failed = items.filter((x) => x.state === 'failed').length
  const stopped = items.filter((x) => x.state === 'stopped').length
  const n = items.length
  const one = items.some((x) => x.kind === 'video') ? 'video' : 'short'
  const word = (k: number) => (k === 1 ? one : `${one}s`)
  const all = n === 1 ? `The ${one} was exported.` : n === 2 ? `Both ${one}s exported.` : `All ${n} ${one}s exported.`
  const parts = [done.length === n ? all : `${done.length} of ${n} ${word(n)} exported.`]
  if (failed) parts.push(`${failed} couldn’t be.`)
  if (stopped) parts.push(`${stopped} not started.`)
  if (check) {
    const look = done.filter((x) => (x.problems ?? 0) > 0).length
    const unchecked = done.filter((x) => x.checkNote).length
    if (done.length && !look && !unchecked) parts.push('The finish check found nothing to fix.')
    if (look) parts.push(`${look} ${look === 1 ? 'has' : 'have'} something the finish check wants you to look at.`)
    if (unchecked) parts.push(`${unchecked} couldn’t be checked.`)
  }
  if (posts && done.length) {
    const written = done.filter((x) => x.posted && x.cover).length
    const short = done.length - written
    parts.push(written === done.length ? (done.length === 1 ? 'Its words and thumbnail are ready.' : 'Every one has its words and thumbnail.') : `${written} of ${done.length} have their words and thumbnail; ${short} ${short === 1 ? 'says' : 'say'} what was missing.`)
  }
  return parts.join(' ')
}

function announce(items: ExportAllItem[], check: boolean, posts: boolean) {
  const line = exportAllSummary(items, check, posts)
  toast(line)
  void browserNotify('Export all finished', line, () => window.focus(), 'producer-export')
}
