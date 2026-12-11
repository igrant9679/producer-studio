// Export all (roadmap step 7, part 7d): every short Make shorts made exports in one go, through the same export queue
// as any export. As many start as the space's plan has room for; the rest wait in this tab and start as those finish
// (the server refuses an export past the limit, so this tab is what holds them). A refusal for any other reason is
// said against its short. With `check`, the finish check runs on each export as it finishes.
import { type ExportResult, type FinishCheckResult, type Project, shortExportRequest } from '@producer/core'
import { create } from 'zustand'
import { HttpError, api, waitForJob } from '../lib/api'
import { browserNotify, claimJobNotice } from '../lib/notify'
import { toast } from '../lib/toast'

export type ExportAllState = 'waiting' | 'exporting' | 'checking' | 'done' | 'failed' | 'stopped'

export interface ExportAllItem {
  projectId: string
  name: string
  /** The short as it was made: the finish check's timeline findings are worked out on it. */
  project?: Project
  state: ExportAllState
  progress?: number
  result?: ExportResult
  /** The finish check's findings (the file's and the timeline's), when it ran. */
  problems?: number
  /** The check couldn't run, in words. */
  checkNote?: string
  error?: string
}

export const useExportAll = create<{ run: number; running: boolean; check: boolean; items: ExportAllItem[] }>(() => ({ run: 0, running: false, check: false, items: [] }))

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
export async function exportAll(shorts: Array<{ projectId: string; name: string; project?: Project }>, opts: { check: boolean }): Promise<void> {
  if (S().running || !shorts.length) return
  const run = S().run + 1
  useExportAll.setState({ run, running: true, check: opts.check, items: shorts.map((s) => ({ ...s, state: 'waiting' })) })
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
      const job = await api.exportProject(shorts[i].projectId, shortExportRequest(shorts[i].name))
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
  if (!mine()) return
  useExportAll.setState({ running: false })
  announce(S().items, opts.check)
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
  return r.findings.length + projectFindings(project, r).length
}

/** Don't start the shorts still waiting; the ones exporting carry on (the jobs list can cancel them). */
export function stopExportAll() {
  useExportAll.setState({ items: S().items.map((x) => (x.state === 'waiting' ? { ...x, state: 'stopped' } : x)) })
}

/** One line for the whole run, in words. */
export function exportAllSummary(items: ExportAllItem[], check: boolean): string {
  const done = items.filter((x) => x.state === 'done')
  const failed = items.filter((x) => x.state === 'failed').length
  const stopped = items.filter((x) => x.state === 'stopped').length
  const n = items.length
  const word = (k: number) => (k === 1 ? 'short' : 'shorts')
  const all = n === 1 ? 'The short was exported.' : n === 2 ? 'Both shorts exported.' : `All ${n} shorts exported.`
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
  return parts.join(' ')
}

function announce(items: ExportAllItem[], check: boolean) {
  const line = exportAllSummary(items, check)
  toast(line)
  void browserNotify('Export all finished', line, () => window.focus(), 'producer-export')
}
