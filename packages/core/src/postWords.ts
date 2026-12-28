// Ready to post (roadmap step 8, part 8a): the words that go with an export. One question to the space's AI about the
// export's transcript gives three titles (each built on a line of the video), a description, chapters, hashtags and a
// caption for each platform; code checks every part before the person sees it. Chapters keep YouTube's rules or there
// are none; a number in a title or caption that the video never says is flagged beside it; each platform's limits come
// from one table (POST_LIMITS), so a platform changing its rules is one line. Nothing is posted (step 12): the person
// copies the words. Pure: the server keeps them on the export (migration v27, exports.post).
import type { ShortLine } from './shorts'

export type PostPlatform = 'youtube' | 'tiktok' | 'instagram' | 'linkedin'
export const POST_PLATFORMS: PostPlatform[] = ['youtube', 'tiktok', 'instagram', 'linkedin']
export const POST_PLATFORM_NAMES: Record<PostPlatform, string> = { youtube: 'YouTube', tiktok: 'TikTok', instagram: 'Instagram Reels', linkedin: 'LinkedIn' }

export interface PostLimits {
  /** Characters in what is pasted (the caption, or YouTube's description with its chapters and hashtags). */
  text: number
  /** Hashtags put after it. */
  hashtags: number
  /** Characters in a title (YouTube only). */
  title?: number
}

/**
 * Each platform's limits (checked 11 December 2026). YouTube: a 100-character title and a 5,000-character description;
 * it shows the first three hashtags above the title (and ignores them all past 60), so three. Instagram: 2,200
 * characters and at most five hashtags since December 2025. TikTok: 2,200 characters through scheduling tools (4,000 in
 * its own app), so 2,200, which Publisher can post; it sets no hashtag limit, so five. LinkedIn: 3,000 characters;
 * three to five hashtags is its own advice, so five.
 */
export const POST_LIMITS: Record<PostPlatform, PostLimits> = {
  youtube: { title: 100, text: 5000, hashtags: 3 },
  tiktok: { text: 2200, hashtags: 5 },
  instagram: { text: 2200, hashtags: 5 },
  linkedin: { text: 3000, hashtags: 5 },
}

/** Titles offered: YouTube's A/B test takes up to three. */
export const POST_TITLES = 3
/** Hashtags kept at most (each platform uses its first few). */
export const POST_HASHTAGS = 10
/** Chapters are written for a video at least this long (YouTube's own rules need 30 seconds; a short one needs none). */
export const CHAPTERS_MIN_SECONDS = 180
/** YouTube's chapter rules: at least three, each at least ten seconds, the first at 0:00. */
export const CHAPTER_RULES = { min: 3, seconds: 10 } as const
export const CHAPTERS_MAX = 20

export interface PostTitle {
  text: string
  /** The line of the video it is built on (0-based), and its words, so the person can see it isn't invented. */
  line: number
  quote: string
}

export interface PostChapter {
  /** Seconds into the export, whole. */
  at: number
  title: string
}

export interface PostWords {
  titles: PostTitle[]
  description: string
  chapters: PostChapter[]
  /** Why there are no chapters, when there are none. */
  chaptersNote?: string
  /** Without the '#'. */
  hashtags: string[]
  captions: Record<PostPlatform, string>
  /** What is said in the export, for checking the numbers in what was written (an edit is checked too). */
  said: string
  duration: number
  decidedBy: 'ai' | 'none'
  note?: string
  /** How many of the space's rules the AI was given. */
  rules?: number
  /** The AI read them again against the transcript: what it put right, and what it said was wrong with each. */
  checked?: { fixed: Array<{ part: string; wrong: string }> }
  /** Names in them that aren't on the space's list, to ask the person about (askNames.ts). */
  names?: string[]
  writtenAt: number
  editedAt?: number
}

/** The parts a person can edit (PUT /api/exports/:id/post). */
export type PostEdit = Partial<Pick<PostWords, 'titles' | 'description' | 'chapters' | 'hashtags'>> & { captions?: Partial<Record<PostPlatform, string>> }

const tidy = (s: unknown) => (typeof s === 'string' ? s.replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim() : '')

// ---- numbers ---------------------------------------------------------------------------------------------------------

const SMALL: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
}
const ORDINAL: Record<string, number> = {
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10,
  eleventh: 11, twelfth: 12, twentieth: 20, hundredth: 100,
}
const SCALE: Record<string, number> = { hundred: 100, thousand: 1e3, million: 1e6, billion: 1e9, k: 1e3, m: 1e6, bn: 1e9, b: 1e9 }
const DOUBLE: Record<string, number> = { dozen: 12, couple: 2, half: 0.5 }

/** Own keys only: "constructor" is a word people say. */
const has = (o: Record<string, number>, k: string | undefined) => k !== undefined && Object.prototype.hasOwnProperty.call(o, k)

/** A number's value, rounded so 2.5 million and 2,500,000 compare equal. */
const key = (v: number) => Math.round(v * 1000) / 1000

/**
 * The numbers in some text, with how each is written: digits ("40%", "1,200", "$2.5M", "3x") and, with `words`, numbers
 * said in words ("forty", "twenty five", "two point five million", "third"), which is how a transcript often has them.
 * Digits glued to letters ("mp4", "B2B", "#2026") are names, not numbers.
 */
export function numbersIn(text: string, words = false): Array<{ value: number; written: string }> {
  const out: Array<{ value: number; written: string }> = []
  const digits = /(?<![\p{L}\p{N}#._])[$£€]?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?(?:\s?(thousand|million|billion)\b|(k|m|bn)\b)?(?:x\b|%)?(?![\p{L}\p{N}]|\.\d)/giu
  for (const m of text.matchAll(digits)) {
    let v = Number(`${m[1].replace(/,/g, '')}${m[2] ? `.${m[2]}` : ''}`)
    const scale = (m[3] ?? m[4])?.toLowerCase()
    if (scale) v *= SCALE[scale]
    if (Number.isFinite(v)) out.push({ value: key(v), written: m[0] })
  }
  // ordinals written short ("1st", "3rd")
  for (const m of text.matchAll(/(?<![\p{L}\p{N}])(\d+)(?:st|nd|rd|th)\b/giu)) out.push({ value: Number(m[1]), written: m[0] })
  if (!words) return out
  const tokens = text.toLowerCase().replace(/[-–]/g, ' ').match(/[a-z]+|\d+(?:\.\d+)?/g) ?? []
  let total = 0
  let current = 0
  let any = false
  let point: string | undefined
  let run: string[] = []
  let start = 0
  // the run said just before, for years said in two halves ("twenty twenty six", "nineteen ninety")
  let before: { value: number; end: number } | undefined
  const flush = (end: number) => {
    if (any) {
      const value = key(total + current)
      out.push({ value, written: run.join(' ') })
      if (before && before.end === start && before.value >= 10 && before.value <= 99 && value < 100 && Number.isInteger(value)) out.push({ value: before.value * 100 + value, written: `${before.value} ${value}` })
      before = { value, end }
    }
    total = 0
    current = 0
    any = false
    point = undefined
    run = []
  }
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]
    if (!any) start = i
    if (has(SMALL, t)) {
      const v = SMALL[t]
      if (point !== undefined) {
        point += String(v)
        current = Number(`${Math.trunc(current)}.${point}`)
      } else {
        // a units word only follows a tens word ("twenty five"); anything else starts a new number ("twenty twenty")
        const rest = current % 100
        if (any && !(rest === 0 || (rest >= 20 && rest % 10 === 0 && v < 10))) {
          flush(i)
          start = i
        }
        current += v
      }
      any = true
      run.push(t)
    } else if (/^\d/.test(t) && !any) {
      current = Number(t)
      any = true
      run.push(t)
    } else if (has(ORDINAL, t)) {
      current += ORDINAL[t]
      any = true
      run.push(t)
      flush(i + 1)
    } else if (has(SCALE, t) && t.length > 2 && any) {
      if (t === 'hundred') current = (current || 1) * 100
      else {
        total += (current || 1) * SCALE[t]
        current = 0
      }
      run.push(t)
    } else if (t === 'point' && any && point === undefined) {
      point = ''
      run.push(t)
    } else if (t === 'and' && any && has(SCALE, run[run.length - 1]) && tokens[i + 1] && has(SMALL, tokens[i + 1])) {
      // "one hundred and five"
      run.push(t)
    } else if (has(DOUBLE, t) && (t !== 'half' || !any)) {
      // "a dozen", "a couple of", "half" on its own
      flush(i)
      out.push({ value: DOUBLE[t], written: t })
    } else if (t === 'a' && tokens[i + 1] && has(SCALE, tokens[i + 1]) && tokens[i + 1].length > 2) {
      // "a hundred", "a million"
      flush(i)
      start = i
      current = 1
      any = true
      run.push(t)
    } else flush(i)
  }
  flush(tokens.length)
  return out
}

/** The values said in a transcript (digits and words), to look written numbers up in. */
export function saidNumbers(said: string): Set<number> {
  const set = new Set<number>()
  for (const n of numbersIn(said, true)) {
    set.add(n.value)
    // "fifty percent" is 50; "half" is 50% too
    if (n.value === 0.5) set.add(50)
  }
  return set
}

/** The numbers written in `text` that the video never says (as written, once each). */
export function numbersNotSaid(text: string, said: string | Set<number>): string[] {
  const known = typeof said === 'string' ? saidNumbers(said) : said
  const out: string[] = []
  for (const n of numbersIn(text)) if (!known.has(n.value) && !out.includes(n.written.trim())) out.push(n.written.trim())
  return out
}

// ---- chapters --------------------------------------------------------------------------------------------------------

/** "0:00", "4:05", "1:02:09": how YouTube reads a chapter's time. */
export function chapterClock(t: number): string {
  const s = Math.max(0, Math.floor(t))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = String(s % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

/** The chapters as YouTube reads them from a description: one per line, time first. */
export function chapterText(chapters: PostChapter[]): string {
  return chapters.map((c) => `${chapterClock(c.at)} ${c.title}`).join('\n')
}

const cleanChapterTitle = (s: unknown) => tidy(s).replace(/^\(?\d{1,2}:\d{2}(?::\d{2})?\)?\s*[-–:]?\s*/, '').replace(/\n/g, ' ').slice(0, 60).trim()

/**
 * Chapters that keep YouTube's rules, from the AI's picks by line: each at the start of its line (whole seconds), in
 * order, the first moved to 0:00, any closer than ten seconds to the one before or to the end dropped; fewer than three
 * left means none, with the reason. Under CHAPTERS_MIN_SECONDS there are none.
 */
export function checkChapters(lines: ShortLine[], picks: Array<{ line: number; title: string }>, duration: number): { chapters: PostChapter[]; note?: string } {
  if (duration < CHAPTERS_MIN_SECONDS) return { chapters: [], note: 'The video is under three minutes, so it has no chapters.' }
  const seen = new Set<number>()
  const sorted = picks
    .filter((p) => Number.isInteger(p.line) && p.line >= 0 && p.line < lines.length && cleanChapterTitle(p.title))
    .map((p) => ({ at: Math.floor(lines[p.line].start), title: cleanChapterTitle(p.title) }))
    .sort((a, b) => a.at - b.at)
    .filter((c) => !seen.has(c.at) && seen.add(c.at))
  const out: PostChapter[] = []
  for (const c of sorted) {
    const at = out.length ? c.at : 0
    if (out.length && at - out[out.length - 1].at < CHAPTER_RULES.seconds) continue
    if (duration - at < CHAPTER_RULES.seconds) continue
    out.push({ at, title: c.title })
    if (out.length >= CHAPTERS_MAX) break
  }
  if (out.length < CHAPTER_RULES.min) return { chapters: [], note: 'There aren’t three parts of ten seconds or more to make chapters from, which YouTube needs, so there are none.' }
  return { chapters: out }
}

/** What is wrong with chapters a person edited, for YouTube (empty: fine, or none). */
export function chapterProblems(chapters: PostChapter[], duration: number): string[] {
  if (!chapters.length) return []
  const out: string[] = []
  if (chapters[0].at !== 0) out.push('The first chapter has to start at 0:00.')
  if (chapters.length < CHAPTER_RULES.min) out.push('YouTube needs at least three chapters.')
  for (let i = 1; i < chapters.length; i++) {
    if (chapters[i].at <= chapters[i - 1].at) out.push(`“${chapters[i].title}” has to start after the chapter before it.`)
    else if (chapters[i].at - chapters[i - 1].at < CHAPTER_RULES.seconds) out.push(`“${chapters[i - 1].title}” is shorter than ten seconds.`)
  }
  const last = chapters[chapters.length - 1]
  if (duration - last.at < CHAPTER_RULES.seconds) out.push(`“${last.title}” is shorter than ten seconds.`)
  if (chapters.some((c) => !c.title.trim())) out.push('Every chapter needs a name.')
  return out
}

// ---- hashtags and captions -------------------------------------------------------------------------------------------

/** Hashtags as kept: no '#', letters and numbers only, once each (any case), at most POST_HASHTAGS. */
export function cleanHashtags(raw: string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const r of raw) {
    for (const part of String(r).split(/[\s,]+/)) {
      const tag = part.replace(/^#+/, '').replace(/[^\p{L}\p{N}_]/gu, '').slice(0, 40)
      if (!tag || /^\d+$/.test(tag) || seen.has(tag.toLowerCase())) continue
      seen.add(tag.toLowerCase())
      out.push(tag)
      if (out.length >= POST_HASHTAGS) return out
    }
  }
  return out
}

/** A caption without the hashtags at its end (the AI is told not to add them; any it adds go to the list). */
export function splitTrailingHashtags(text: string): { text: string; hashtags: string[] } {
  const m = text.match(/(?:\s*#[\p{L}\p{N}_]+)+\s*$/u)
  if (!m || m.index === undefined) return { text, hashtags: [] }
  return { text: text.slice(0, m.index).trim(), hashtags: m[0].trim().split(/\s+/) }
}

const tagLine = (tags: string[], n: number) => tags.slice(0, n).map((t) => `#${t}`).join(' ')

/** What is pasted on a platform: YouTube's description with its chapters and hashtags, or the caption and hashtags. */
export function postText(w: Pick<PostWords, 'description' | 'chapters' | 'hashtags' | 'captions'>, platform: PostPlatform): string {
  const tags = tagLine(w.hashtags, POST_LIMITS[platform].hashtags)
  const body = platform === 'youtube' ? [w.description.trim(), w.chapters.length ? chapterText(w.chapters) : ''] : [(w.captions[platform] ?? '').trim()]
  return [...body, tags].filter(Boolean).join('\n\n')
}

/** Everything as one text file (the post kit): each part under its own heading. */
export function postSheet(w: PostWords, name: string): string {
  const parts = [
    name,
    '',
    'TITLES (YouTube tests up to three)',
    ...w.titles.map((t, i) => `${i + 1}. ${t.text}`),
    '',
    ...POST_PLATFORMS.flatMap((p) => [`${POST_PLATFORM_NAMES[p].toUpperCase()}${p === 'youtube' ? ' DESCRIPTION' : ' CAPTION'}`, postText(w, p), '']),
  ]
  return `${parts.join('\n').trim()}\n`
}

// ---- checking -------------------------------------------------------------------------------------------------------

export interface PostProblem {
  /** 'title0'…'title2', 'description', 'chapters', 'hashtags' or a platform. */
  part: string
  text: string
}

/** Everything code finds wrong with the words, as they are now (also after edits): limits, chapters, numbers not said. */
export function postProblems(w: PostWords): PostProblem[] {
  const out: PostProblem[] = []
  const known = saidNumbers(w.said)
  const unsaid = (part: string, text: string) => {
    const n = numbersNotSaid(text, known)
    if (n.length) out.push({ part, text: `${n.length === 1 ? `${n[0]} isn’t` : `${n.join(', ')} aren’t`} said in the video. Check ${n.length === 1 ? 'it' : 'them'} before posting.` })
  }
  w.titles.forEach((t, i) => {
    const max = POST_LIMITS.youtube.title ?? 100
    if (!t.text.trim()) out.push({ part: `title${i}`, text: 'This title is empty.' })
    if (t.text.length > max) out.push({ part: `title${i}`, text: `${t.text.length} characters: YouTube takes ${max}.` })
    unsaid(`title${i}`, t.text)
  })
  unsaid('description', w.description)
  for (const p of chapterProblems(w.chapters, w.duration)) out.push({ part: 'chapters', text: p })
  for (const p of POST_PLATFORMS) {
    const n = postText(w, p).length
    if (n > POST_LIMITS[p].text) out.push({ part: p, text: `${n.toLocaleString('en-US')} characters with the hashtags: ${POST_PLATFORM_NAMES[p]} takes ${POST_LIMITS[p].text.toLocaleString('en-US')}.` })
    if (p !== 'youtube') unsaid(p, w.captions[p] ?? '')
  }
  return out
}

/** The AI's answer, as the person sees it after code has checked it. */
export interface PostAnswer {
  titles?: Array<{ text?: string; line?: number }>
  description?: string
  chapters?: Array<{ line?: number; title?: string }>
  hashtags?: string[]
  captions?: Partial<Record<PostPlatform, string>>
}

/**
 * The AI's answer made safe: up to three different titles, each tied to a real line (its words quoted); the
 * description and captions tidied, with any hashtags at their ends moved to the list; chapters checked by
 * checkChapters; hashtags cleaned.
 */
export function checkPostWords(lines: ShortLine[], raw: PostAnswer, duration: number, now: number, extra: Pick<PostWords, 'rules' | 'note'> = {}): PostWords {
  const n = lines.length
  const seen = new Set<string>()
  const titles: PostTitle[] = []
  for (const t of raw.titles ?? []) {
    const text = tidy(t.text).replace(/\n/g, ' ').replace(/^["“'‘]+|["”'’]+$/g, '')
    if (!text || seen.has(text.toLowerCase()) || !n) continue
    seen.add(text.toLowerCase())
    const line = Math.max(0, Math.min(n - 1, Math.round(Number.isFinite(t.line) ? Number(t.line) : 0)))
    titles.push({ text, line, quote: lines[line].text })
    if (titles.length >= POST_TITLES) break
  }
  const moved: string[] = []
  const strip = (s: unknown) => {
    const r = splitTrailingHashtags(tidy(s))
    moved.push(...r.hashtags)
    return r.text
  }
  const description = strip(raw.description).slice(0, POST_LIMITS.youtube.text)
  const captions = Object.fromEntries(POST_PLATFORMS.map((p) => [p, strip(raw.captions?.[p])])) as Record<PostPlatform, string>
  const { chapters, note: chaptersNote } = checkChapters(
    lines,
    (raw.chapters ?? []).map((c) => ({ line: Math.round(Number(c.line)), title: String(c.title ?? '') })),
    duration,
  )
  return {
    titles,
    description,
    chapters,
    ...(chaptersNote ? { chaptersNote } : {}),
    hashtags: cleanHashtags([...(raw.hashtags ?? []), ...moved]),
    captions,
    said: lines.map((l) => l.text).join(' '),
    duration,
    decidedBy: 'ai',
    writtenAt: now,
    ...(extra.rules ? { rules: extra.rules } : {}),
    ...(extra.note ? { note: extra.note } : {}),
  }
}

/** What the second reading says of one part: each thing it claims, whether the video says it, and the part put right. */
export interface PostCheckAnswer {
  parts?: Array<{ part?: string; claims?: Array<{ words?: string; supported?: boolean }>; text?: string }>
  /** The names in the parts, as they end up (askNames.ts). */
  names?: string[]
}

/** The parts the second reading goes through, as it is given them: 'title0'…, 'description' and each caption. */
export function postCheckParts(w: Pick<PostWords, 'titles' | 'description' | 'captions'>): Array<{ part: string; text: string }> {
  return [...w.titles.map((t, i) => ({ part: `title${i}`, text: t.text })), { part: 'description', text: w.description }, ...POST_PLATFORMS.filter((p) => p !== 'youtube').map((p) => ({ part: p as string, text: w.captions[p] ?? '' }))].filter((x) => x.text.trim())
}

/**
 * The second reading's corrections, put in where they may be: only a part it found something unsaid in, and only when
 * what it wrote instead is different, fits the platform, has no number the video never says, and (a title) isn't one of
 * the others. A part it couldn't put right is left as it was, for the person to see. Titles keep their line.
 */
export function applyPostCheck(w: PostWords, raw: PostCheckAnswer): PostWords {
  const known = saidNumbers(w.said)
  const parts = new Map(postCheckParts(w).map((p) => [p.part, p.text]))
  const out: PostWords = { ...w, titles: [...w.titles], captions: { ...w.captions } }
  const fixed: Array<{ part: string; wrong: string }> = []
  for (const r of raw.parts ?? []) {
    const was = parts.get(r.part ?? '')
    const wrong = (r.claims ?? []).filter((c) => c.supported === false).map((c) => tidy(c.words).replace(/\n/g, ' ')).filter(Boolean)
    if (!r.part || was === undefined || !wrong.length || fixed.some((f) => f.part === r.part)) continue
    const title = /^title(\d)$/.exec(r.part)
    let text = splitTrailingHashtags(tidy(r.text)).text
    if (title) text = text.replace(/\n/g, ' ').replace(/^["“'‘]+|["”'’]+$/g, '')
    if (!text || text === was) continue
    const before = numbersNotSaid(was, known)
    if (numbersNotSaid(text, known).some((n) => !before.includes(n))) continue
    if (title) {
      const k = Number(title[1])
      if (text.length > (POST_LIMITS.youtube.title ?? 100) || out.titles.some((t, i) => i !== k && t.text.toLowerCase() === text.toLowerCase())) continue
      out.titles[k] = { ...out.titles[k], text }
    } else {
      const platform = (r.part === 'description' ? 'youtube' : r.part) as PostPlatform
      const next: PostWords = r.part === 'description' ? { ...out, description: text } : { ...out, captions: { ...out.captions, [platform]: text } }
      if (postText(next, platform).length > POST_LIMITS[platform].text) continue
      out.description = next.description
      out.captions = next.captions
    }
    fixed.push({ part: r.part, wrong: wrong.join('; ').slice(0, 300) })
  }
  return { ...out, checked: { fixed } }
}

/** Nothing written, and why (no speech, no AI). */
export function noPostWords(note: string, duration: number, now: number): PostWords {
  return { titles: [], description: '', chapters: [], hashtags: [], captions: { youtube: '', tiktok: '', instagram: '', linkedin: '' }, said: '', duration, decidedBy: 'none', note, writtenAt: now }
}

/** An edit applied: chapters re-sorted, hashtags cleaned, titles keep their line and quote. */
export function applyPostEdit(w: PostWords, e: PostEdit, now: number): PostWords {
  return {
    ...w,
    ...(e.titles ? { titles: e.titles.slice(0, POST_TITLES).map((t) => ({ text: tidy(t.text).replace(/\n/g, ' '), line: t.line, quote: t.quote })) } : {}),
    ...(e.description !== undefined ? { description: tidy(e.description).slice(0, 10_000) } : {}),
    ...(e.chapters ? { chapters: e.chapters.slice(0, CHAPTERS_MAX).map((c) => ({ at: Math.max(0, Math.floor(c.at)), title: cleanChapterTitle(c.title) })).sort((a, b) => a.at - b.at) } : {}),
    ...(e.hashtags ? { hashtags: cleanHashtags(e.hashtags) } : {}),
    ...(e.captions ? { captions: { ...w.captions, ...Object.fromEntries(POST_PLATFORMS.filter((p) => e.captions?.[p] !== undefined).map((p) => [p, tidy(e.captions?.[p])])) } } : {}),
    editedAt: now,
  }
}
