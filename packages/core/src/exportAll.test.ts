import { describe, expect, it } from 'vitest'
import { EXPORT_PRESETS } from './exporting'
import { exportAllPlan, shortExportRequest } from './exportAll'

const room = (waiting: number, limit: number, minutesUsed = 0, minutesLimit = 0) => ({ waiting, limit, minutesUsed, minutesLimit })

describe('Export all: how many fit (part 7d)', () => {
  it('with no limit, all start now', () => {
    expect(exportAllPlan(6, room(3, 0))).toEqual({ startNow: 6, later: 0, words: 'All 6 start now.' })
    expect(exportAllPlan(1, room(0, 0)).words).toBe('It starts now.')
    expect(exportAllPlan(2, room(0, 0)).words).toBe('Both start now.')
  })

  it('all fit when the queue has room for them', () => {
    expect(exportAllPlan(4, room(6, 10))).toEqual({ startNow: 4, later: 0, words: 'All 4 start now.' })
  })

  it('more than fit: as many as there is room for start now, the rest as those finish, and the tab must stay open', () => {
    const p = exportAllPlan(12, room(2, 10))
    expect(p).toMatchObject({ startNow: 8, later: 4 })
    expect(p.blocked).toBeUndefined()
    expect(p.words).toBe(
      'Your plan lets this space have 10 exports, voiceovers or AI runs waiting at once, and 2 are waiting now: 8 start now and the other 4 as those finish. Keep Producer open until the last one has started.',
    )
  })

  it('a full queue: none start now, all start as the others finish', () => {
    const p = exportAllPlan(3, room(10, 10))
    expect(p).toMatchObject({ startNow: 0, later: 3 })
    expect(p.words).toMatch(/and 10 are waiting now: these start as those finish\. Keep Producer open/)
    expect(exportAllPlan(3, room(1, 1)).words).toMatch(/and 1 is waiting now:/)
    // more waiting than the limit (the limit was lowered): still none, never a negative count
    expect(exportAllPlan(3, room(12, 10))).toMatchObject({ startNow: 0, later: 3 })
  })

  it('the month’s processing minutes: said when there is a limit, and nothing starts once they are used', () => {
    expect(exportAllPlan(2, room(0, 10, 12.5, 60)).words).toBe('Both start now. Each export uses processing minutes: this space has 47 of 60 left this month.')
    const used = exportAllPlan(2, room(0, 10, 60, 60))
    expect(used).toMatchObject({ startNow: 0, later: 0 })
    expect(used.blocked).toBe('This space has used this month’s 60 minutes of processing, so no export can start until next month.')
    expect(used.words).toBe(used.blocked)
    expect(exportAllPlan(2, room(0, 10, 75, 60)).blocked).toBeTruthy()
  })

  it('each short exports with the Shorts, Reels and TikTok preset, named after the short', () => {
    const p = EXPORT_PRESETS.find((x) => x.id === 'shorts')!
    expect(shortExportRequest('The 40 percent change')).toEqual({ resolution: p.resolution, fps: p.fps, quality: p.quality, format: 'mp4', name: 'The 40 percent change', preset: 'shorts' })
  })
})
