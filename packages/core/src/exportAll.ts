// Export all (roadmap step 7, part 7d; plans/next-roadmap.md on the reports branch): every short exports in one go
// through the export queue. The space's plan limits how much slow work can wait at once and how many processing
// minutes a month it has; before anything starts, Producer says how many fit now and what happens to the rest.
import type { ExportRequest } from './api'
import { EXPORT_PRESETS } from './exporting'

/** How much room the space has for exports (GET /api/usage/export-room). 0 = no limit. */
export interface ExportRoom {
  /** Exports, voiceovers and AI runs waiting or running now. */
  waiting: number
  /** How many may wait at once (the plan's limit). */
  limit: number
  /** Processing minutes used this month, and the month's allowance. */
  minutesUsed: number
  minutesLimit: number
}

export interface ExportAllPlan {
  /** How many start at once. */
  startNow: number
  /** How many wait in this tab and start as the others finish. */
  later: number
  /** Nothing can start (the month's minutes are used): why, in words. */
  blocked?: string
  /** What happens, in words, before it starts. */
  words: string
}

const nf = (n: number) => n.toLocaleString('en-US')

/** How `count` exports fit the space's room, and the sentence that says so. */
export function exportAllPlan(count: number, room: ExportRoom): ExportAllPlan {
  const n = Math.max(0, Math.floor(count))
  const minutesLeft = room.minutesLimit > 0 ? Math.max(0, room.minutesLimit - room.minutesUsed) : Infinity
  if (minutesLeft <= 0) {
    const blocked = `This space has used this month’s ${nf(room.minutesLimit)} minutes of processing, so no export can start until next month.`
    return { startNow: 0, later: 0, blocked, words: blocked }
  }
  const free = room.limit > 0 ? Math.max(0, room.limit - room.waiting) : n
  const startNow = Math.min(n, free)
  const later = n - startNow
  const parts: string[] = []
  if (!later) parts.push(n === 1 ? 'It starts now.' : n === 2 ? 'Both start now.' : `All ${nf(n)} start now.`)
  else {
    const busy = room.waiting === 1 ? '1 is waiting now' : `${nf(room.waiting)} are waiting now`
    const plan = `Your plan lets this space have ${nf(room.limit)} exports, voiceovers or AI runs waiting at once, and ${busy}`
    parts.push(
      startNow
        ? `${plan}: ${nf(startNow)} start now and the other ${nf(later)} as those finish.`
        : `${plan}: these start as those finish.`,
    )
    parts.push('Keep Producer open until the last one has started.')
  }
  if (Number.isFinite(minutesLeft)) parts.push(`Each export uses processing minutes: this space has ${nf(Math.floor(minutesLeft))} of ${nf(room.minutesLimit)} left this month.`)
  return { startNow, later, words: parts.join(' ') }
}

/** How a recording's whole edit is exported from a recipe's results: at its own shape, 1080p, 30 fps. */
export const videoExportRequest = (name: string): ExportRequest => ({ resolution: '1080p', fps: 30, quality: 'high', format: 'mp4', name })

/** How a short is exported: the Shorts, Reels and TikTok preset (9:16, 1080p, 30 fps), captions drawn on. */
export function shortExportRequest(name: string): ExportRequest {
  const p = EXPORT_PRESETS.find((x) => x.id === 'shorts')!
  return { resolution: p.resolution, fps: p.fps, quality: p.quality, format: 'mp4', name, preset: p.id }
}
