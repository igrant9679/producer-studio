// Pictures to post (roadmap step 24): the words are the video's own, and a drawn picture is checked at feed width.
import { describe, expect, it } from 'vitest'
import {
  FEED_WIDTH,
  type PictureLine,
  type PictureSpec,
  checkPicture,
  cleanHeading,
  cleanQuote,
  pictureCaption,
  pictureFileName,
  planFromAnswer,
  quotableLines,
  quoteProblems,
  slideCount,
  specProblems,
  wordsNotSaid,
} from './postPictures'

const said = 'Forty percent of launches stall because nobody owns the follow up. So here is the fix: one owner, one date, one list.'

describe('the words are the video’s own', () => {
  it('a quote may be shortened, not added to; numbers it adds are pointed out', () => {
    expect(wordsNotSaid('nobody owns the follow up', said)).toEqual([])
    expect(wordsNotSaid('Nobody EVER owns the follow-up', said)).toEqual(['ever'])
    expect(quoteProblems('Nobody owns the follow up.', said)).toEqual([])
    expect(quoteProblems('Nobody owns it', said)[0]).toContain('at least 4 words')
    expect(quoteProblems('Sixty percent of launches stall, always', said)).toEqual(['These words aren’t said in the video: sixty, always. A quote should be your own words.'])
    expect(quoteProblems('70% of launches stall for nobody', said).some((x) => x.startsWith('70%'))).toBe(true)
    expect(quoteProblems('a '.repeat(150), said).some((x) => x.includes('Shorten the quote'))).toBe(true)
  })

  it('quotes and headings are tidied, never cut', () => {
    expect(cleanQuote('  “Nobody  owns the follow up.”  ')).toBe('Nobody owns the follow up.')
    expect(cleanHeading('#Own   the follow-up.')).toBe('Own the follow-up')
  })

  it('a carousel quotes the lines the AI points at, in the video’s order, never its own words', () => {
    const lines: PictureLine[] = [
      { at: 0, text: 'Hello there.' },
      { at: 2, text: 'Forty percent of launches stall.' },
      { at: 5, text: 'Nobody owns the follow up.' },
      { at: 8, text: 'One owner, one date, one list.' },
    ]
    const plan = planFromAnswer({ cover: 'Why launches stall.', points: [{ heading: 'One owner', line: 3 }, { heading: 'The stall', line: 1 }, { heading: 'again', line: 3 }, { heading: 'made up', line: 9 }, { heading: '', line: 2 }] }, lines)
    expect(plan).toEqual({
      cover: 'Why launches stall',
      points: [
        { heading: 'The stall', quote: 'Forty percent of launches stall.', at: 2 },
        { heading: 'One owner', quote: 'One owner, one date, one list.', at: 8 },
      ],
      end: 'Watch the whole video',
    })
    // too few points: no carousel
    expect(planFromAnswer({ cover: 'x', points: [{ heading: 'One owner', line: 3 }] }, lines)).toBeNull()
  })

  it('without an AI, lines that could stand alone, spread through the video', () => {
    const lines: PictureLine[] = Array.from({ length: 30 }, (_, i) => ({ at: i * 4, text: i % 3 ? `Line ${i} says something worth hearing about launches and owners.` : 'Short.' }))
    const q = quotableLines(lines)
    expect(q).toHaveLength(6)
    expect(q.every((l) => l.text.startsWith('Line'))).toBe(true)
    expect(q[0].at).toBeLessThan(q[5].at)
    expect(quotableLines(lines.slice(0, 3))).toHaveLength(2)
  })

  it('a set’s problems, its caption, its number of slides and its files’ names', () => {
    const quote: PictureSpec = { kind: 'quote', quote: 'Nobody owns the follow up.', at: 2, by: 'Sam', frameAt: null, sizes: ['portrait'] }
    expect(specProblems(quote, said)).toEqual([])
    expect(pictureCaption(quote, ['launch', '#product'])).toBe('“Nobody owns the follow up.” — Sam\n\n#launch #product')
    expect(slideCount(quote)).toBe(1)
    const carousel: PictureSpec = {
      kind: 'carousel',
      plan: { cover: 'Why 9 in 10 launches stall', points: [{ heading: 'The stall', quote: 'Forty percent of launches stall.', at: 2 }, { heading: 'The fix', quote: 'One owner, one date, one list.', at: 8 }], end: 'Watch the whole video' },
      by: '',
      frameAt: 3,
      sizes: ['portrait', 'square'],
    }
    expect(specProblems(carousel, said)).toEqual(['9 isn’t said in the video. Check it before posting.', '10 isn’t said in the video. Check it before posting.'])
    expect(slideCount(carousel)).toBe(4)
    expect(pictureCaption(carousel)).toBe('Why 9 in 10 launches stall')
    expect(pictureFileName({ spec: quote }, 1, 'portrait', 0)).toBe('Quote 1 - Portrait 4-5.jpg')
    expect(pictureFileName({ spec: carousel }, 2, 'square', 2)).toBe('Carousel 2 - Square - 3.jpg')
  })
})

describe('the check of a drawn picture, at feed width', () => {
  const W = FEED_WIDTH
  /** A picture: `bg` everywhere, words of colour `ink` in the rows and columns given. */
  function picture(h: number, bg: number, ink: number, rows: Array<[number, number]>, x0 = 40, x1 = W - 40) {
    const full = new Uint8Array(W * h * 3).fill(bg)
    const words = new Uint8Array(W * h)
    for (const [top, bottom] of rows)
      for (let y = top; y <= bottom; y++)
        for (let x = x0; x <= x1; x++) {
          words[y * W + x] = 255
          full.fill(ink, (y * W + x) * 3, (y * W + x) * 3 + 3)
        }
    return { w: W, h, full, words }
  }

  it('passes big words that stand out and stay off the edges', () => {
    const c = checkPicture(picture(450, 20, 240, [[100, 130], [140, 170]]), 'portrait')
    expect(c.problems).toEqual([])
    expect(c.lines).toEqual([31, 31])
    expect(c.contrast).toBeGreaterThan(10)
  })

  it('says when words are too small, too faint, at the edge, or where a story puts its name', () => {
    expect(checkPicture(picture(450, 20, 240, [[100, 105]]), 'portrait').problems.map((p) => p.kind)).toEqual(['small'])
    // large words need 3:1, ordinary ones 4.5:1 (as WCAG has it)
    expect(checkPicture(picture(450, 90, 120, [[100, 130]]), 'portrait').problems.map((p) => p.kind)).toEqual(['contrast'])
    expect(checkPicture(picture(450, 20, 110, [[100, 130]]), 'portrait').problems).toEqual([])
    expect(checkPicture(picture(450, 20, 110, [[100, 112]]), 'portrait').problems.map((p) => p.text)).toEqual(['Some words don’t stand out enough from what is behind them (3.6:1; at least 4.5:1).'])
    expect(checkPicture(picture(450, 20, 240, [[100, 130]], 2), 'portrait').problems.map((p) => p.kind)).toEqual(['edge'])
    expect(checkPicture(picture(640, 20, 240, [[30, 60]]), 'story').problems.map((p) => p.kind)).toEqual(['edge'])
    expect(checkPicture(picture(640, 20, 240, [[200, 230]]), 'story').problems).toEqual([])
    expect(checkPicture(picture(450, 20, 240, []), 'square').problems.map((p) => p.kind)).toEqual(['empty'])
  })
})
