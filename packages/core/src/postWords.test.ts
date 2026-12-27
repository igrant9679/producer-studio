import { describe, expect, it } from 'vitest'
import {
  CHAPTERS_MIN_SECONDS,
  POST_LIMITS,
  type PostWords,
  applyPostCheck,
  applyPostEdit,
  chapterClock,
  chapterProblems,
  chapterText,
  checkChapters,
  checkPostWords,
  cleanHashtags,
  numbersIn,
  numbersNotSaid,
  postCheckParts,
  postProblems,
  postSheet,
  postText,
  saidNumbers,
  splitTrailingHashtags,
} from './postWords'
import type { ShortLine } from './shorts'

/** Lines every `step` seconds, `n` of them. */
const lines = (n: number, step = 20, text = (i: number) => `Line number ${i} is said here.`): ShortLine[] => Array.from({ length: n }, (_, i) => ({ start: i * step + 0.4, end: i * step + step - 0.5, text: text(i) }))

describe('numbers', () => {
  it('reads digits as written, with their scale', () => {
    const v = (s: string) => numbersIn(s).map((n) => n.value)
    expect(v('40% of 1,200 people paid $2.5M in 2026')).toEqual([40, 1200, 2500000, 2026])
    expect(v('a 10x return, 3 tips, 5k views, 7 million')).toEqual([10, 3, 5000, 7000000])
    expect(v('the 3rd try')).toEqual([3])
  })
  it('leaves names with digits in them alone', () => {
    expect(numbersIn('export an mp4 for B2B #2026 with v2.5 and H264').map((n) => n.value)).toEqual([])
  })
  it('reads numbers said in words, as a transcript has them', () => {
    const s = saidNumbers('About forty percent of the twenty five people, two point five million in total, three hundred and five days, the third try, a dozen of them')
    for (const v of [40, 25, 2500000, 305, 3, 12]) expect(s.has(v)).toBe(true)
  })
  it('reads a year said in two halves, and keeps two numbers in a row apart', () => {
    const s = saidNumbers('back in twenty twenty six and in nineteen ninety')
    expect(s.has(2026)).toBe(true)
    expect(s.has(1990)).toBe(true)
    expect(s.has(46)).toBe(false)
  })
  it('half is fifty percent', () => {
    expect(numbersNotSaid('Cut your costs by 50%', 'you can cut it by half')).toEqual([])
  })
  it('flags a number the video never says, once, as written', () => {
    expect(numbersNotSaid('7 habits that save 40% (40% more)', 'I have seven habits that save some time')).toEqual(['40%'])
    expect(numbersNotSaid('3 mistakes', 'the three mistakes I made')).toEqual([])
  })
  it('is not fooled by words on an object prototype', () => {
    expect(() => saidNumbers('the constructor called toString and valueOf')).not.toThrow()
    expect(saidNumbers('the constructor called toString').size).toBe(0)
  })
})

describe('chapters', () => {
  it('reads times as YouTube does', () => {
    expect(chapterClock(0)).toBe('0:00')
    expect(chapterClock(245.9)).toBe('4:05')
    expect(chapterClock(3729)).toBe('1:02:09')
    expect(chapterText([{ at: 0, title: 'Intro' }, { at: 75, title: 'The plan' }])).toBe('0:00 Intro\n1:15 The plan')
  })
  it('puts each at the start of its line, in order, the first at 0:00', () => {
    const ls = lines(30)
    const r = checkChapters(ls, [{ line: 12, title: 'Middle' }, { line: 2, title: 'Start' }, { line: 25, title: 'End' }], 600)
    expect(r.note).toBeUndefined()
    expect(r.chapters).toEqual([{ at: 0, title: 'Start' }, { at: 240, title: 'Middle' }, { at: 500, title: 'End' }])
  })
  it('drops one closer than ten seconds to the one before or to the end, and lines that don\'t exist', () => {
    const ls = lines(40, 5)
    const r = checkChapters(ls, [{ line: 0, title: 'A' }, { line: 1, title: 'too close' }, { line: 10, title: 'B' }, { line: 20, title: 'C' }, { line: 99, title: 'missing' }, { line: 39, title: 'near the end' }], 200)
    expect(r.chapters.map((c) => c.title)).toEqual(['A', 'B', 'C'])
  })
  it('none when fewer than three are left, or the video is short, with the reason', () => {
    const ls = lines(30)
    const two = checkChapters(ls, [{ line: 0, title: 'A' }, { line: 10, title: 'B' }], 600)
    expect(two.chapters).toEqual([])
    expect(two.note).toMatch(/three/)
    const short = checkChapters(ls, [{ line: 0, title: 'A' }, { line: 3, title: 'B' }, { line: 6, title: 'C' }], CHAPTERS_MIN_SECONDS - 1)
    expect(short.chapters).toEqual([])
    expect(short.note).toMatch(/under three minutes/)
  })
  it('takes a time the AI wrote off the name', () => {
    expect(checkChapters(lines(30), [{ line: 0, title: '0:00 - Intro' }, { line: 5, title: '(1:40) Why' }, { line: 9, title: 'How' }], 600).chapters.map((c) => c.title)).toEqual(['Intro', 'Why', 'How'])
  })
  it('says what is wrong with chapters a person edited', () => {
    expect(chapterProblems([], 600)).toEqual([])
    expect(chapterProblems([{ at: 0, title: 'A' }, { at: 60, title: 'B' }, { at: 120, title: 'C' }], 600)).toEqual([])
    expect(chapterProblems([{ at: 5, title: 'A' }, { at: 60, title: 'B' }, { at: 120, title: 'C' }], 600)[0]).toMatch(/0:00/)
    expect(chapterProblems([{ at: 0, title: 'A' }, { at: 5, title: 'B' }, { at: 120, title: 'C' }], 600)[0]).toMatch(/“A” is shorter than ten seconds/)
    expect(chapterProblems([{ at: 0, title: 'A' }, { at: 60, title: 'B' }], 600)[0]).toMatch(/at least three/)
    expect(chapterProblems([{ at: 0, title: 'A' }, { at: 60, title: 'B' }, { at: 595, title: 'C' }], 600)[0]).toMatch(/“C” is shorter/)
  })
})

describe('hashtags and the text pasted', () => {
  it('cleans hashtags: no #, letters and numbers, once each in any case, at most ten', () => {
    expect(cleanHashtags(['#Video Editing', '#video', 'AI-tools', '##Shorts', '2026', ''])).toEqual(['Video', 'Editing', 'AItools', 'Shorts'])
    expect(cleanHashtags(Array.from({ length: 15 }, (_, i) => `tag${i}`))).toHaveLength(10)
  })
  it('moves hashtags off the end of a caption', () => {
    expect(splitTrailingHashtags('Three ways to start. #video #tips')).toEqual({ text: 'Three ways to start.', hashtags: ['#video', '#tips'] })
    expect(splitTrailingHashtags('No #tags at the end here.')).toEqual({ text: 'No #tags at the end here.', hashtags: [] })
  })
  const w = { description: 'All about it.', chapters: [{ at: 0, title: 'Intro' }, { at: 60, title: 'Two' }, { at: 120, title: 'Three' }], hashtags: ['a', 'b', 'c', 'd', 'e', 'f'], captions: { youtube: '', tiktok: 'Short one.', instagram: 'For Reels.', linkedin: 'For work.' } }
  it("puts YouTube's chapters and three hashtags under the description", () => {
    expect(postText(w, 'youtube')).toBe('All about it.\n\n0:00 Intro\n1:00 Two\n2:00 Three\n\n#a #b #c')
  })
  it('puts at most five hashtags under a caption', () => {
    expect(postText(w, 'instagram')).toBe('For Reels.\n\n#a #b #c #d #e')
    expect(POST_LIMITS.instagram.hashtags).toBe(5)
  })
})

const AI = {
  titles: [{ text: '"Why 40% of edits fail"', line: 2 }, { text: 'Why 40% of edits fail', line: 3 }, { text: 'Three fixes for slow edits', line: 4 }, { text: 'Edit faster', line: 999 }, { text: 'A fourth one', line: 1 }],
  description: 'How I edit faster.\nWith three fixes. #editing',
  chapters: [{ line: 0, title: 'Intro' }, { line: 10, title: 'Fix one' }, { line: 20, title: 'Fix two' }],
  hashtags: ['#VideoEditing', 'editing'],
  captions: { tiktok: 'Three fixes. #fyp', instagram: 'Three fixes for 40% faster edits.', linkedin: 'What I learned.' },
}

describe('the second reading', () => {
  const said = 'I thought I was going to be a math major. Then I took a class with forty people. There are hardly any landslides in Minnesota.'
  const w = (o: Partial<PostWords> = {}): PostWords => ({
    titles: [{ text: 'From Math Major to Landslides', line: 0, quote: 'q0' }, { text: 'The Class of Forty', line: 1, quote: 'q1' }],
    description: 'She took a class.', chapters: [], hashtags: ['maths'], captions: { youtube: '', tiktok: 'No landslides in Minnesota.', instagram: '', linkedin: 'A class changed her mind.' },
    said, duration: 60, decidedBy: 'ai', writtenAt: 1, ...o,
  })
  const fix = (part: string, text: string, supported = false) => ({ part, text, claims: [{ words: 'math major', supported }] })

  it('gives it every part that has words, by name', () => {
    expect(postCheckParts(w()).map((p) => p.part)).toEqual(['title0', 'title1', 'description', 'tiktok', 'linkedin'])
  })
  it('puts right only what it found unsaid, and says which and why', () => {
    const out = applyPostCheck(w(), { parts: [fix('title0', '“She Thought She’d Be a Math Major”'), fix('title1', 'Something else', true), fix('tiktok', 'Hardly any landslides in Minnesota. #geology')] })
    expect(out.titles[0]).toEqual({ text: 'She Thought She’d Be a Math Major', line: 0, quote: 'q0' })
    expect(out.titles[1].text).toBe('The Class of Forty')
    expect(out.captions).toMatchObject({ tiktok: 'Hardly any landslides in Minnesota.', linkedin: 'A class changed her mind.' })
    expect(out.checked).toEqual({ fixed: [{ part: 'title0', wrong: 'math major' }, { part: 'tiktok', wrong: 'math major' }] })
  })
  it('leaves a part as it was when what came back can’t go in', () => {
    const parts = [
      fix('title0', 'A Class of 90 People'), // a number nobody says
      fix('title1', 'from math major to landslides'), // the other title again
      fix('description', '   '),
      fix('linkedin', 'x'.repeat(POST_LIMITS.linkedin.text + 1)),
      fix('youtube', 'No such part'),
      fix('title9', 'No such title'),
      { part: 'tiktok', text: 'No claims given' },
    ]
    const out = applyPostCheck(w(), { parts })
    expect(out).toEqual({ ...w(), checked: { fixed: [] } })
    expect(applyPostCheck(w(), { parts: [fix('title0', 'T'.repeat(101))] }).titles[0].text).toBe('From Math Major to Landslides')
    expect(applyPostCheck(w(), {}).checked).toEqual({ fixed: [] })
  })
})

describe('checking the AI’s answer', () => {
  const ls = lines(30, 20, (i) => (i === 2 ? 'Forty percent of edits fail.' : i === 4 ? 'Here are three fixes.' : `Line ${i}.`))
  const w = checkPostWords(ls, AI, 600, 1000, { rules: 2 })
  it('keeps three different titles, each with the line it is built on', () => {
    expect(w.titles.map((t) => t.text)).toEqual(['Why 40% of edits fail', 'Three fixes for slow edits', 'Edit faster'])
    expect(w.titles[0]).toMatchObject({ line: 2, quote: 'Forty percent of edits fail.' })
    // a line past the end is the last line
    expect(w.titles[2]).toMatchObject({ line: 29 })
  })
  it('moves hashtags from the description and captions to the list, cleaned', () => {
    expect(w.description).toBe('How I edit faster.\nWith three fixes.')
    expect(w.captions.tiktok).toBe('Three fixes.')
    expect(w.captions.youtube).toBe('')
    expect(w.hashtags).toEqual(['VideoEditing', 'editing', 'fyp'])
  })
  it('checks the chapters and keeps what was said, the rules and the time', () => {
    expect(w.chapters.map((c) => c.at)).toEqual([0, 200, 400])
    expect(w.said).toContain('Forty percent of edits fail.')
    expect(w).toMatchObject({ decidedBy: 'ai', writtenAt: 1000, rules: 2, duration: 600 })
  })
  it('finds nothing wrong when every number is said', () => {
    expect(postProblems(w)).toEqual([])
  })
  it('flags a number not said, a title too long, a caption over its limit and broken chapters, after an edit', () => {
    const e = applyPostEdit(w, { titles: [{ ...w.titles[0], text: 'Why 70% of edits fail' }, { ...w.titles[1], text: 'x'.repeat(101) }], captions: { linkedin: 'y'.repeat(3001) }, chapters: [{ at: 0, title: 'A' }, { at: 4, title: 'B' }, { at: 300, title: 'C' }] }, 2000)
    const p = postProblems(e)
    expect(p.find((x) => x.part === 'title0')?.text).toMatch(/70% isn’t said/)
    expect(p.find((x) => x.part === 'title1')?.text).toMatch(/101 characters: YouTube takes 100/)
    expect(p.find((x) => x.part === 'linkedin')?.text).toMatch(/LinkedIn takes 3,000/)
    expect(p.find((x) => x.part === 'chapters')?.text).toMatch(/“A” is shorter/)
    // a caption's numbers are checked too
    const c = postProblems(applyPostEdit(w, { captions: { tiktok: 'Edit 90x faster' } }, 1))
    expect(c.find((x) => x.part === 'tiktok')?.text).toMatch(/90x isn’t said/)
    expect(e.editedAt).toBe(2000)
    expect(e.titles[0].quote).toBe('Forty percent of edits fail.')
  })
  it('an edit sorts the chapters and cleans the hashtags', () => {
    const e = applyPostEdit(w, { chapters: [{ at: 300, title: 'Late' }, { at: 0, title: 'Start' }], hashtags: ['#One two'] }, 3)
    expect(e.chapters.map((c) => c.title)).toEqual(['Start', 'Late'])
    expect(e.hashtags).toEqual(['One', 'two'])
  })
  it('writes everything as one sheet for the post kit', () => {
    const sheet = postSheet(w as PostWords, 'My video')
    expect(sheet).toMatch(/^My video\n/)
    expect(sheet).toContain('1. Why 40% of edits fail')
    expect(sheet).toContain('YOUTUBE DESCRIPTION\nHow I edit faster.')
    expect(sheet).toContain('INSTAGRAM REELS CAPTION\nThree fixes for 40% faster edits.')
  })
})
