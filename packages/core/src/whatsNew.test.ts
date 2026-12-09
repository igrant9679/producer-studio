// What's new: the list is well formed, and the two views pick the right changes.
import { describe, expect, it } from 'vitest'
import { WEEK_MS, WHATS_NEW, type WhatsNewEntry, whatsNewSince, whatsNewThisWeek, whatsNewTime } from './whatsNew'

const e = (id: string, at: string): WhatsNewEntry => ({ id, at, title: id, text: id })
const list = [e('mon', '2026-12-07T10:00:00-05:00'), e('wed', '2026-12-09T13:00:00-05:00'), e('old', '2026-11-20T09:00:00-05:00'), e('future', '2026-12-20T09:00:00-05:00')]
const now = Date.parse('2026-12-09T15:00:00-05:00')

describe('What’s new', () => {
  it('every entry has a unique id, a readable time with its offset, a title and a sentence, newest first', () => {
    const ids = WHATS_NEW.map((x) => x.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const x of WHATS_NEW) {
      expect(x.at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?([+-]\d{2}:\d{2}|Z)$/)
      expect(whatsNewTime(x)).toBeGreaterThan(0)
      expect(x.title.trim()).not.toBe('')
      expect(x.text.trim()).not.toBe('')
    }
    const times = WHATS_NEW.map(whatsNewTime)
    expect(times).toEqual([...times].sort((a, b) => b - a))
  })

  it('since they were last here: only what went live after, and not what is dated later than now, newest first', () => {
    expect(whatsNewSince(Date.parse('2026-12-07T09:00:00-05:00'), now, list).map((x) => x.id)).toEqual(['wed', 'mon'])
    // a change that went live the same day, after they looked, still counts
    expect(whatsNewSince(Date.parse('2026-12-09T12:59:00-05:00'), now, list).map((x) => x.id)).toEqual(['wed'])
    expect(whatsNewSince(Date.parse('2026-12-09T13:00:00-05:00'), now, list)).toEqual([])
  })

  it('this week: the seven days up to now', () => {
    expect(whatsNewThisWeek(now, list).map((x) => x.id)).toEqual(['wed', 'mon'])
    expect(whatsNewThisWeek(now + WEEK_MS, list).map((x) => x.id)).toEqual([])
  })

  it('an unreadable time counts as long ago, so it never shows as new', () => {
    expect(whatsNewSince(0, now, [e('bad', 'not a date')])).toEqual([])
  })
})
