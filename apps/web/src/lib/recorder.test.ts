// Recording in Producer (roadmap step 10): the recorder's helpers.
import { describe, expect, it } from 'vitest'
import { bubbleCrop, bubbleRect, clock, extFor, memoryStore, pickMime, prompterWord, recordingName, scriptSeconds } from './recorder'

describe('the recorder’s helpers (step 10)', () => {
  it('records in the best format the browser has: WebM in Chrome, MP4 in Safari, nothing when it can’t', () => {
    expect(pickMime((m) => m.startsWith('video/webm'))).toBe('video/webm;codecs=vp9,opus')
    expect(pickMime((m) => m === 'video/webm;codecs=vp8,opus' || m === 'video/mp4')).toBe('video/webm;codecs=vp8,opus')
    expect(pickMime((m) => m.startsWith('video/mp4'))).toBe('video/mp4;codecs=avc1,mp4a')
    expect(pickMime(() => false)).toBeUndefined()
    expect(extFor('video/mp4;codecs=avc1')).toBe('mp4')
    expect(extFor('video/webm')).toBe('webm')
  })

  it('names a recording by when it was made, and keeps a clock', () => {
    expect(recordingName(new Date(2026, 11, 11, 9, 5), 'video/webm;codecs=vp9')).toBe('Recording 11 Dec 2026 09.05.webm')
    expect(recordingName(new Date(2026, 0, 2, 23, 59), 'video/mp4')).toBe('Recording 2 Jan 2026 23.59.mp4')
    expect([clock(0), clock(7.9), clock(750), clock(3723), clock(-3)]).toEqual(['0:00', '0:07', '12:30', '1:02:03', '0:00'])
  })

  it('puts the camera bubble in the bottom-right corner, a fifth of the short side, the camera’s middle square in it', () => {
    expect(bubbleRect(1920, 1080)).toEqual({ x: 1920 - 216 - 32, y: 1080 - 216 - 32, size: 216 })
    expect(bubbleRect(1080, 1920)).toEqual({ x: 1080 - 216 - 32, y: 1920 - 216 - 32, size: 216 })
    expect(bubbleCrop(1280, 720)).toEqual({ sx: 280, sy: 0, side: 720 })
    expect(bubbleCrop(720, 1280)).toEqual({ sx: 0, sy: 280, side: 720 })
  })

  it('moves the prompter on at the pace, from where it was when the pace changed, never past the end', () => {
    expect(prompterWord({ seconds: 30, wpm: 140, total: 1000 })).toBe(70)
    expect(prompterWord({ seconds: 40, wpm: 160, from: 70, since: 30, total: 1000 })).toBeCloseTo(70 + 160 / 6, 5)
    expect(prompterWord({ seconds: 600, wpm: 220, total: 120 })).toBe(120)
    expect(scriptSeconds('one two three four five six seven', 140)).toBe(3)
    expect(scriptSeconds('  ', 140)).toBe(0)
  })

  it('keeps the pieces in order, newest recording first, and forgets one when asked', async () => {
    const s = memoryStore()
    await s.begin('a', 'video/webm', 1000)
    await s.begin('b', 'video/mp4', 2000)
    await s.put('a', 2, new Blob(['c']))
    await s.put('a', 0, new Blob(['a']))
    await s.put('a', 1, new Blob(['bb']))
    expect(await s.sessions()).toEqual([
      { session: 'b', startedAt: 2000, mime: 'video/mp4', pieces: 0, bytes: 0 },
      { session: 'a', startedAt: 1000, mime: 'video/webm', pieces: 3, bytes: 4 },
    ])
    const whole = await s.whole('a')
    expect(whole?.size).toBe(4)
    expect(whole?.type).toBe('video/webm')
    expect(await s.whole('b')).toBeNull()
    await s.remove('a')
    expect((await s.sessions()).map((x) => x.session)).toEqual(['b'])
  })
})
