// "A finish check" (roadmap step 3, part 3a): the export.check job. One pass of ffmpeg over the exported file finds
// black and frozen picture (blackdetect, freezedetect), missing sound (silencedetect) and its loudest sample (astats);
// the whole file's loudness is measured when the export didn't set it. core/finishCheck.ts keeps only what the
// timeline doesn't explain, and a picture that is black or still on a clip is looked at again in that clip's source:
// a source that is black or still there is meant. The timeline's own checks run in the editor, on the project as it
// is now (core checkProject), with the framing this job sends.
import { and, eq, inArray } from 'drizzle-orm'
import {
  type ExportRequest,
  type FileScan,
  type FileSpan,
  type FinishCheckResult,
  type Framing,
  type SourceCheck,
  fileFindings,
  isAudioFormat,
} from '@producer/core'
import fs from 'node:fs'
import path from 'node:path'
import { ctx } from '../context'
import { assets, exportsTable, jobs } from '../db/schema'
import { notFound } from '../http'
import type { JobContext } from '../jobs/worker'
import { log } from '../log'
import { ffmpeg, ffmpegProgress } from '../media/proc'
import { probe, renderMediaKey } from '../media/process'
import { loadAsset, localSource, tmpDir } from '../services/assets'
import { hydrateAssets, loadProjectRow } from '../services/projects'
import { listenToJoins } from './listenJoins'
import { measureLoudness } from './loudness'

export const CHECK_JOB = 'export.check' as const

/** At most this many stretches of source footage are looked at again (each reads a stretch of a source file). */
const SOURCE_CHECKS = 8

/** ffmpeg's arguments for the one pass: the picture made small first (enough to see black and stillness). */
export function scanArgs(file: string, o: { video: boolean; audio: boolean }): string[] {
  return [
    '-i',
    file,
    ...(o.video ? ['-map', '0:v:0', '-vf', 'scale=320:-2,blackdetect=d=0.02:pix_th=0.10,freezedetect=n=-60dB:d=1'] : ['-vn']),
    ...(o.audio ? ['-map', '0:a:0', '-af', 'silencedetect=n=-50dB:d=0.6,astats=measure_perchannel=none'] : ['-an']),
    '-f',
    'null',
    '-',
  ]
}

/** What blackdetect, freezedetect, silencedetect and astats printed (a stretch still open at the end runs to it). */
export function parseScan(stderr: string, duration: number): Pick<FileScan, 'black' | 'freeze' | 'silence' | 'peakDb'> {
  const black: FileSpan[] = [...stderr.matchAll(/black_start:\s*([\d.]+)\s+black_end:\s*([\d.]+)/g)].map((m) => ({ start: +m[1], end: +m[2] }))
  const pairs = (startRe: RegExp, endRe: RegExp): FileSpan[] => {
    const out: FileSpan[] = []
    let open: number | null = null
    for (const line of stderr.split(/\r?\n/)) {
      const s = startRe.exec(line)
      if (s) open = +s[1]
      const e = endRe.exec(line)
      if (e && open !== null) {
        out.push({ start: open, end: +e[1] })
        open = null
      }
    }
    if (open !== null && duration > open) out.push({ start: open, end: duration })
    return out
  }
  const freeze = pairs(/freeze_start:\s*([\d.]+)/, /freeze_end:\s*([\d.]+)/)
  const silence = pairs(/silence_start:\s*(-?[\d.]+)/, /silence_end:\s*([\d.]+)/).map((s) => ({ start: Math.max(0, s.start), end: s.end }))
  // astats: the overall section's peak, the last one printed
  const peaks = [...stderr.matchAll(/Peak level dB:\s*(-?[\d.]+|-inf)/g)].map((m) => (m[1] === '-inf' ? -Infinity : +m[1]))
  const peakDb = peaks.length ? peaks[peaks.length - 1] : undefined
  return { black, freeze, silence, ...(peakDb !== undefined && Number.isFinite(peakDb) ? { peakDb } : {}) }
}

/** Scan a file: one pass, then its loudness when asked for. */
export async function scanFile(file: string, o: { measure: boolean; signal?: AbortSignal; progress?: (f: number) => void }): Promise<FileScan> {
  const info = await probe(file, o.signal)
  const duration = info.duration ?? 0
  const video = !!info.width
  const audio = !!info.hasAudio
  if (!video && !audio) return { duration, hasAudio: false, black: [], freeze: [], silence: [] }
  const r = await ffmpegProgress(scanArgs(file, { video, audio }), duration, (f) => o.progress?.(f), { signal: o.signal })
  const found = parseScan(r.stderr, duration)
  const lufs = audio && o.measure ? (await measureLoudness(file, o.signal))?.i : undefined
  return { duration, hasAudio: audio, ...found, ...(lufs !== undefined ? { lufs } : {}) }
}

/** Whether a stretch of a source file is itself black, or itself still: then the export shows it as it is. */
async function sourceIsSo(file: string, c: SourceCheck, signal: AbortSignal): Promise<boolean> {
  const len = Math.max(0.2, c.to - c.from)
  const filter = c.kind === 'black' ? `scale=320:-2,blackdetect=d=${Math.min(0.1, len / 2).toFixed(2)}:pix_th=0.10` : `scale=320:-2,freezedetect=n=-60dB:d=${Math.max(0.5, len * 0.8).toFixed(2)}`
  const r = await ffmpeg(['-ss', String(Math.max(0, c.from)), '-t', String(len), '-i', file, '-map', '0:v:0', '-vf', filter, '-an', '-f', 'null', '-'], { signal })
  return c.kind === 'black' ? /black_start/.test(r.stderr) : /freeze_start/.test(r.stderr)
}

/** The export's request: from the job that made it, else what its row records. */
export function requestOf(ex: typeof exportsTable.$inferSelect, input: unknown): ExportRequest {
  const i = (input && typeof input === 'object' ? input : {}) as Partial<ExportRequest> & { projectId?: string }
  const { projectId: _p, preview: _pr, ...rest } = i
  return {
    ...rest,
    resolution: (i.resolution ?? (ex.resolution === 'audio' ? '1080p' : ex.resolution)) as ExportRequest['resolution'],
    fps: (i.fps ?? ex.fps) as ExportRequest['fps'],
    quality: i.quality ?? 'standard',
    format: (i.format ?? ex.format) as ExportRequest['format'],
    name: i.name ?? ex.name,
  }
}

/** The 'export.check' job: {exportId}. */
export async function exportCheckJob(jc: JobContext): Promise<FinishCheckResult> {
  const { exportId } = jc.job.input as { exportId: string }
  const ex = (await ctx().db.select().from(exportsTable).where(eq(exportsTable.id, exportId)).limit(1))[0]
  if (!ex || ex.workspaceId !== jc.job.workspaceId) throw notFound('That export is gone')
  const made = ex.jobId ? (await ctx().db.select({ input: jobs.input }).from(jobs).where(eq(jobs.id, ex.jobId)).limit(1))[0] : undefined
  const request = requestOf(ex, made?.input)
  const row = await loadProjectRow(ex.projectId)
  const project = await hydrateAssets(row.doc, row.workspaceId)
  const notes: string[] = []
  const work = tmpDir('finish-check')
  try {
    jc.progress(0.02, 'Reading the export')
    const file = await localSource(await loadAsset(ex.assetId), work)
    jc.check()
    const audioOnly = isAudioFormat(request.format)
    const normalised = !!request.loudness && request.loudness !== 'off'
    const scan = await scanFile(file, { measure: !normalised && request.format !== 'gif', signal: jc.signal, progress: (f) => jc.progress(0.05 + f * 0.4, 'Watching the export') })
    jc.check()
    if (audioOnly) notes.push('A sound file: the picture isn’t checked.')
    else if (!scan.hasAudio) notes.push(request.format === 'gif' ? 'A GIF has no sound to check.' : 'The export has no sound to check.')
    const { findings, sourceChecks } = fileFindings(project, scan, request)
    // the joins are heard by the server's own speech model (roadmap step 14c); without it the rest of the check stands
    let joins = 0
    if (scan.hasAudio) {
      jc.progress(0.46, 'Listening to the joins')
      try {
        const l = await listenToJoins(project, file, { range: request.range, duration: scan.duration, workDir: work, signal: jc.signal, progress: (f) => jc.progress(0.46 + f * 0.34, 'Listening to the joins') })
        findings.push(...l.findings)
        notes.push(...l.notes)
        joins = l.joins
      } catch (err) {
        if (jc.signal.aborted) throw err
        log.warn('finish check: the joins could not be listened to', { err, exportId: ex.id })
        notes.push('The joins couldn’t be listened to this time. Check again to try once more.')
      }
      jc.check()
    }
    // a picture that is black or still in its source is meant: look at those stretches of the clips again, in the
    // small proxy first, then in the file the export was made from (a proxy's keyframes flicker in a still picture)
    const drop = new Set<string>()
    const todo = sourceChecks.slice(0, SOURCE_CHECKS)
    if (sourceChecks.length > todo.length) notes.push(`${sourceChecks.length - todo.length} of the black or still stretches weren’t compared with their clips.`)
    const clips = new Map<string, typeof assets.$inferSelect | null>()
    for (const [k, c] of todo.entries()) {
      jc.progress(0.82 + (0.15 * k) / Math.max(1, todo.length), 'Comparing with the clips')
      try {
        if (!clips.has(c.assetId)) {
          const a = (await ctx().db.select().from(assets).where(and(eq(assets.id, c.assetId), eq(assets.workspaceId, ex.workspaceId))).limit(1))[0]
          clips.set(c.assetId, a && a.status === 'ready' ? a : null)
        }
        const a = clips.get(c.assetId)
        if (!a) continue
        const exported = renderMediaKey(a, request.quality === 'draft')
        // each in its own folder: localSource names a download after the clip, whichever of its files it is
        let so = await sourceIsSo(await localSource(a, path.join(work, 'proxy'), a.proxyKey ?? exported), c, jc.signal)
        if (!so && a.proxyKey && a.proxyKey !== exported) so = await sourceIsSo(await localSource(a, path.join(work, 'exported'), exported), c, jc.signal)
        if (so) drop.add(c.findingId)
      } catch (err) {
        if (jc.signal.aborted) throw err
        log.warn('finish check: a clip could not be compared', { err, assetId: c.assetId })
      }
      jc.check()
    }
    // where the person is in each recording (graphics over footage keeps it with the recording), for the face check
    const ids = Object.values(project.assets).filter((a) => a.kind === 'video').map((a) => a.id)
    const metas = ids.length ? await ctx().db.select({ id: assets.id, meta: assets.meta }).from(assets).where(and(inArray(assets.id, ids), eq(assets.workspaceId, ex.workspaceId))) : []
    const framing: Record<string, Framing> = {}
    for (const m of metas) if (m.meta?.framing) framing[m.id] = m.meta.framing
    jc.progress(1, 'Checked')
    return {
      exportId: ex.id,
      request,
      findings: findings.filter((f) => !drop.has(f.id)),
      framing,
      changedSince: row.updatedAt > ex.createdAt + 2000,
      notes,
      joins,
      checkedAt: Date.now(),
    }
  } finally {
    fs.rmSync(work, { recursive: true, force: true })
  }
}
