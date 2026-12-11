import { describe, expect, it } from 'vitest'
import { THUMB_FRAMES, checkThumbnail, cleanThumbWords, headBox, inkOn, inkRows, thumbFrameTimes, thumbShape, thumbWordsProblems, type ThumbLayers } from './thumbnails'

/** Layers at list size: a background colour, with rectangles drawn as words, person or marks. */
function layers(w: number, h: number, bg: [number, number, number]) {
  const l = { w, h, full: new Uint8Array(w * h * 3), words: new Uint8Array(w * h), person: new Uint8Array(w * h), marks: new Uint8Array(w * h) }
  for (let i = 0; i < w * h; i++) l.full.set(bg, i * 3)
  const rect = (m: Uint8Array | null, x0: number, y0: number, x1: number, y1: number, rgb?: [number, number, number]) => {
    for (let y = y0; y < y1; y++)
      for (let x = x0; x < x1; x++) {
        if (m) m[y * w + x] = 255
        if (rgb) l.full.set(rgb, (y * w + x) * 3)
      }
  }
  const word = (x0: number, y0: number, x1: number, y1: number, rgb: [number, number, number] = [255, 255, 255]) => {
    rect(l.words, x0, y0, x1, y1, rgb)
    rect(l.marks, x0, y0, x1, y1)
  }
  return { l: l as ThumbLayers & typeof l, rect, word }
}

const WHITE: [number, number, number] = [255, 255, 255]
const DARK: [number, number, number] = [20, 24, 40]

describe('thumbnails: the frames offered', () => {
  const lines = [
    { start: 0, end: 4, text: 'Hello and welcome back to the channel.' },
    { start: 30, end: 34, text: 'About 40 percent of the teams I talked to said the same thing.' },
    { start: 60, end: 64, text: 'We talked about it for a while.' },
  ]
  it('offers the moment a number is said, then fills to six evenly, in order, apart and inside the video', () => {
    const f = thumbFrameTimes(lines, 120)
    expect(f).toHaveLength(THUMB_FRAMES)
    const num = f.find((x) => x.why.startsWith('A number'))
    expect(num?.at).toBeGreaterThan(30)
    expect(num?.at).toBeLessThan(31)
    expect(num?.why).toContain('40 percent')
    expect(f.map((x) => x.at)).toEqual([...f.map((x) => x.at)].sort((a, b) => a - b))
    for (let i = 1; i < f.length; i++) expect(f[i].at - f[i - 1].at).toBeGreaterThanOrEqual(3)
    for (const x of f) {
      expect(x.at).toBeGreaterThanOrEqual(0.5)
      expect(x.at).toBeLessThanOrEqual(119.5)
    }
    expect(f.filter((x) => x.why === 'Part way through').map((x) => x.at)).toContain(60)
  })
  it('never offers the very start or end, even when a number is said there', () => {
    const f = thumbFrameTimes([{ start: 9.7, end: 10, text: 'It was 40 percent.' }], 10)
    expect(f.find((x) => x.why.startsWith('A number'))?.at).toBe(9.5)
    expect(Math.max(...f.map((x) => x.at))).toBeLessThanOrEqual(9.5)
  })
  it('works on a short clip with nothing said, and on nothing', () => {
    const f = thumbFrameTimes([], 4)
    expect(f).toHaveLength(THUMB_FRAMES)
    expect(f.every((x) => x.at > 0 && x.at < 4)).toBe(true)
    expect(thumbFrameTimes(lines, 0)).toEqual([])
  })
  it('a portrait export is a cover; anything else a landscape thumbnail', () => {
    expect(thumbShape(1080, 1920)).toBe('portrait')
    expect(thumbShape(1920, 1080)).toBe('landscape')
    expect(thumbShape(1080, 1080)).toBe('landscape')
  })
})

describe('thumbnails: the words', () => {
  it('cleans quotes, hashtags and the full stop, and keeps at most five words', () => {
    expect(cleanThumbWords('  “The #1 fix.”  ')).toBe('The 1 fix')
    expect(cleanThumbWords('one two three four five six seven')).toBe('one two three four five')
  })
  it('says what is wrong: how many, only the title again, a number not said', () => {
    expect(thumbWordsProblems('Nobody', 'Why launches stall')).toEqual(['Use two to five words (these are 1).'])
    expect(thumbWordsProblems('Launches stall', 'Why launches stall in week two')[0]).toContain('only repeat the title')
    expect(thumbWordsProblems('Nobody owns it', 'Why launches stall in week two')).toEqual([])
    expect(thumbWordsProblems('70% stall here', 'Why launches stall', 'forty percent of teams')[0]).toBe('70% isn’t said in the video. Check it before posting.')
    expect(thumbWordsProblems('40% stall here', 'Why launches stall', 'forty percent of teams')).toEqual([])
  })
  it('picks the ink that stands out on a colour', () => {
    expect(inkOn('#ffd400')).toBe('#111111')
    expect(inkOn('#1d2433')).toBe('#ffffffff'.slice(0, 7))
  })
})

describe('thumbnails: the check at list size', () => {
  const W = 170
  const H = 96
  const person = (r: ReturnType<typeof layers>) => r.rect(r.l.person, 110, 10, 160, H) // someone on the right, head at the top
  it('passes big white words on a dark picture, clear of the face and the corner', () => {
    const r = layers(W, H, DARK)
    person(r)
    r.word(8, 20, 90, 32)
    r.word(8, 38, 80, 50)
    const c = checkThumbnail(r.l, 'landscape')
    expect(c.problems).toEqual([])
    expect(c.lines).toEqual([12, 12])
    expect(c.contrast).toBeGreaterThan(10)
    expect(c.face).toBe(0)
    expect(c.listWidth).toBe(W)
  })
  it('words too short to read', () => {
    const r = layers(W, H, DARK)
    r.word(8, 20, 90, 25)
    const c = checkThumbnail(r.l, 'landscape')
    expect(c.problems.map((p) => p.kind)).toEqual(['small'])
    expect(c.problems[0].text).toContain('5 px tall at 170 px wide')
  })
  it('words that don’t stand out, unless an outline or shadow is around them', () => {
    const r = layers(W, H, [235, 235, 235])
    r.word(8, 20, 90, 34, WHITE)
    expect(checkThumbnail(r.l, 'landscape').problems.map((p) => p.kind)).toEqual(['contrast'])
    // a dark outline a pixel wide around the words
    r.rect(null, 7, 19, 91, 20, [0, 0, 0])
    r.rect(null, 7, 34, 91, 35, [0, 0, 0])
    r.rect(null, 7, 19, 8, 35, [0, 0, 0])
    r.rect(null, 90, 19, 91, 35, [0, 0, 0])
    expect(checkThumbnail(r.l, 'landscape').problems).toEqual([])
  })
  it('words over the face', () => {
    const r = layers(W, H, DARK)
    person(r)
    r.word(100, 12, 165, 30)
    const c = checkThumbnail(r.l, 'landscape')
    expect(c.problems.map((p) => p.kind)).toEqual(['face'])
    expect(c.face).toBeGreaterThan(0.5)
  })
  it('anything in the bottom-right corner, where YouTube prints the length (a logo too)', () => {
    const r = layers(W, H, DARK)
    r.word(8, 20, 90, 34)
    r.rect(r.l.marks, 140, 84, 160, 92)
    expect(checkThumbnail(r.l, 'landscape').problems.map((p) => p.kind)).toEqual(['corner'])
  })
  it('a cover: nothing along the bottom, and the words inside the middle 3:4', () => {
    const w = 120
    const h = 213
    const r = layers(w, h, DARK)
    r.word(10, 80, 110, 95)
    expect(checkThumbnail(r.l, 'portrait').problems).toEqual([])
    r.rect(r.l.marks, 10, 200, 40, 210)
    r.word(10, 5, 110, 20)
    expect(checkThumbnail(r.l, 'portrait').problems.map((p) => p.kind)).toEqual(['corner', 'crop'])
    // the bottom-right corner rule is YouTube's, not a cover's
    const s = layers(w, h, DARK)
    s.word(10, 80, 110, 95)
    s.rect(s.l.marks, 100, 180, 118, 186)
    expect(checkThumbnail(s.l, 'portrait').problems).toEqual([])
  })
  it('no words at all', () => {
    expect(checkThumbnail(layers(W, H, DARK).l, 'landscape').problems.map((p) => p.kind)).toEqual(['empty'])
  })
  it('lines: a one-row gap is the same line; specks are not a line', () => {
    const m = new Uint8Array(20 * 40)
    const fill = (y0: number, y1: number) => {
      for (let y = y0; y < y1; y++) for (let x = 2; x < 18; x++) m[y * 20 + x] = 255
    }
    fill(2, 10)
    fill(11, 14)
    fill(20, 30)
    m[36 * 20 + 5] = 255
    expect(inkRows(m, 20, 40)).toEqual([
      { top: 2, bottom: 13 },
      { top: 20, bottom: 29 },
    ])
  })
  it('the head is the band under the top of the person', () => {
    const m = new Uint8Array(100 * 100)
    for (let y = 30; y < 100; y++) for (let x = 40; x < 60; x++) m[y * 100 + x] = 255
    const b = headBox(m, 100, 100)!
    expect(b.y0).toBe(30)
    expect(b.y1).toBe(51)
    expect(b.x0).toBeLessThanOrEqual(42)
    expect(b.x1).toBeGreaterThanOrEqual(58)
    expect(headBox(new Uint8Array(100 * 100), 100, 100)).toBeNull()
  })
})
