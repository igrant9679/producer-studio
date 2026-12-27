// "Edit my recording" (owner, 6 Dec 2026; plans/edit-my-recording.md on the reports branch): what to cut from a
// recording of someone talking, found from its word-timed transcript. A line said again (the last complete take
// stays), a false start ("so by this point, so by this point in time"), a pause, a filler word. Code finds the
// candidates; the space's AI only decides, from the text, which take of a repeated line to keep, or that a repeat was
// meant (server: ai/recording.ts). The plan is reviewed cut by cut, then applied with cutSourceRanges.
import { cutSourceRanges, findItem } from './ops'
import { fillerWordRanges } from './transcript'
import { quietParts } from './util'
import type { Project, Transcript, TranscriptWord } from './types'

export type CutKind = 'retake' | 'restart' | 'pause' | 'filler'

/** One stretch the plan proposes to cut, in source seconds of the clip's media. */
export interface CutCandidate {
  /** Stable within a plan (kind and start), so the review can switch cuts on and off by id. */
  id: string
  kind: CutKind
  start: number
  end: number
  /** In words: "said again at 0:14", "pause, 1.8 s", "“um”". */
  reason: string
  /** The words it cuts (none for a pause). */
  text?: string
  /** The repeated line it belongs to (retakes and restarts). */
  group?: string
  on: boolean
}

/** A line said more than once: its takes in order. The AI says which one stays. */
export interface RepeatGroup {
  id: string
  kind: 'retake' | 'restart'
  takes: Array<{ start: number; end: number; text: string }>
  /** The take that stays: -1 = all of them (the repeat was meant); default the last one that was finished. */
  keep: number
  /** Why, from the AI (absent when the default was used). */
  why?: string
}

export interface CutPlan {
  itemId: string
  assetId: string
  /** The part of the media the clip shows (source seconds). */
  range: { start: number; end: number }
  /** The words of that part, grouped into the lines the review shows (source seconds). */
  lines: Array<{ start: number; end: number; text: string }>
  groups: RepeatGroup[]
  cuts: CutCandidate[]
  /** 'ai': the space's AI chose the takes; 'default': every repeated line keeps its last finished take. */
  decidedBy: 'ai' | 'default'
  note?: string
  /** How many of the space's rules the AI was given to follow ("Followed this space's 4 rules"). */
  rules?: number
}

export interface CutPlanOptions {
  /** Pauses at least this long are cut (seconds). */
  minPause?: number
  /** Breath left at each side of a cut pause (seconds). */
  pad?: number
}

const PHRASE_GAP = 0.35
const MIN_PAUSE = 0.5
const PAD = 0.12
/** How far ahead (lines, seconds) a retake of a line is looked for. */
const LOOK_AHEAD = 4
const LOOK_AHEAD_S = 20

const norm = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}']+/gu, '').replace(/^'+|'+$/g, '')
const r3 = (n: number) => Math.round(n * 1000) / 1000
const clock = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`

/** Longest common subsequence length of two token lists. */
function lcs(a: string[], b: string[]): number {
  const row = new Array<number>(b.length + 1).fill(0)
  for (let i = 1; i <= a.length; i++) {
    let prev = 0
    for (let j = 1; j <= b.length; j++) {
      const keep = row[j]
      row[j] = a[i - 1] === b[j - 1] ? prev + 1 : Math.max(row[j], row[j - 1])
      prev = keep
    }
  }
  return row[b.length]
}

interface Line {
  first: number
  last: number
  start: number
  end: number
  text: string
  tokens: string[]
}

/** Words split into lines at a pause or the end of a sentence. */
function linesOf(words: TranscriptWord[]): Line[] {
  const out: Line[] = []
  let first = 0
  for (let i = 0; i < words.length; i++) {
    const endsSentence = /[.?!]["”’)]*$/.test(words[i].w)
    const gap = i + 1 < words.length ? words[i + 1].start - words[i].end : Infinity
    if (endsSentence || gap >= PHRASE_GAP || i === words.length - 1) {
      const ws = words.slice(first, i + 1)
      out.push({ first, last: i, start: ws[0].start, end: ws[ws.length - 1].end, text: ws.map((w) => w.w).join(' ').trim(), tokens: ws.map((w) => norm(w.w)).filter(Boolean) })
      first = i + 1
    }
  }
  return out
}

/** Does line `b` say line `a` again (a retake): most of a's words, in order, at the start of b. */
function saysAgain(a: Line, b: Line): boolean {
  if (a.tokens.length < 2) return false
  const head = b.tokens.slice(0, a.tokens.length + 3)
  const common = lcs(a.tokens, head)
  const ratio = common / a.tokens.length
  if (a.tokens.length === 2) return ratio === 1 && b.tokens[0] === a.tokens[0]
  return (ratio >= 0.6 && a.tokens[0] === b.tokens[0]) || ratio >= 0.8
}

/**
 * Is line `b` a go at line `a` that was given up: the same words from the start, stopped partway, and then something
 * else? ("We talk about the name of the show. We talk about the name of … And that was …") At least four words: two
 * lines that only begin alike are somebody making a list. When the next line carries on the sentence (it starts with a
 * small letter), `b` was not given up.
 */
function givenUp(a: Line, b: Line, next: Line | undefined): boolean {
  if (b.tokens.length < 4 || b.tokens.length >= a.tokens.length) return false
  if (/[^.][.?!]["”’)]*$/.test(b.text) || !b.tokens.every((w, k) => w === a.tokens[k])) return false
  return !next || /^["“‘(]*\p{Lu}/u.test(next.text)
}

/** A run of this many words said again word for word is the same line, wherever the pauses fall. */
const LONG_RUN = 7
/** The longest false start looked for inside one breath (words). */
const LONGEST_RESTART = 30
/** A second go that ends within this many words of leaving the first is a line said a little differently, not one given up. */
const SHORT_END = 8

const sentenceEnd = (w: TranscriptWord | undefined) => !!w && /[.?!]["”’)]*$/.test(w.w)
/** Words that say nothing on their own, so one between two goes at a line can go with the first. */
const SMALL = new Set('a an the and or but so um uh er erm ah hm mm like well you know i mean it is its it\'s that this to of in on at for with as was be sort kind just then'.split(' '))
/** A word (or a mark on its own) the speech model wrote where the speaker broke off: "not just --". */
const brokenOff = (w: TranscriptWord | undefined) => !!w && /(-|–|—|…|\.\.\.)$/.test(w.w.trim())

/**
 * A sentence begun again word for word, where the lines (words split at pauses) don't show it: a second go is given
 * up and runs straight on into something new ("… and I come from a more raw, I think we'll work together great …"), or
 * a pause in the first go breaks it up. By lines, the cut took what came after the second go, or the rest of the first
 * without saying so: words said only once (found by the scoring on 26 Dec 2026). Each go's first and last word, and
 * whether it was given up; null where the lines do show it.
 */
function longRepeat(words: TranscriptWord[], tokens: string[], a: number, lineAt: number[]): Array<{ from: number; to: number; givenUp: boolean }> | null {
  // the first go is one sentence, and the next starts right after it
  let b = a
  while (b < words.length && !sentenceEnd(words[b])) b++
  b++
  const goes = [{ from: a, to: b - 1, givenUp: false }]
  let hidden = lineAt[a] !== lineAt[b - 1]
  for (let at = b; at < words.length && words[at].start - words[goes[goes.length - 1].from].start <= LOOK_AHEAD_S + 10; ) {
    let k = 0
    while (a + k < b && at + k < tokens.length && tokens[a + k] && tokens[a + k] === tokens[at + k]) k++
    if (k < LONG_RUN) break
    const left = tokens.slice(a + k, b).filter(Boolean)
    const last = at + k - 1
    let end = last
    while (end < words.length - 1 && !sentenceEnd(words[end])) end++
    const rest = tokens.slice(last + 1, end + 1).filter(Boolean)
    // stopped at the end of a sentence, or said to its end in other words: a take like the first
    const finished = rest.length <= SHORT_END || left.length < 3 || lcs(left, rest.slice(0, left.length + 3)) / left.length >= 0.4
    // the same words, stopped early, with nothing of its own: the longer one stays, though this one ends like a sentence
    const short = finished && !rest.length && left.length >= 3
    if (!finished || short) hidden = true
    goes.push({ from: at, to: finished ? end : last, givenUp: !finished || short })
    if (!finished) break
    at = end + 1
  }
  return hidden && goes.length > 1 ? goes : null
}

/**
 * The repeated lines of a stretch of words. Restarts: the same two to thirty words said twice in a row inside one
 * line ("so by this point, so by this point in time"). Retakes: a line said again within the next few lines.
 */
export function findRepeats(words: TranscriptWord[]): RepeatGroup[] {
  const tokens = words.map((w) => norm(w.w))
  const groups: RepeatGroup[] = []
  const used = new Set<number>()
  // restarts: an n-gram followed at once (or after up to two stray words) by the same n-gram
  for (let n = Math.min(LONGEST_RESTART, Math.floor(tokens.length / 2)); n >= 2; n--) {
    for (let a = 0; a + 2 * n <= tokens.length; a++) {
      if ([...Array(n).keys()].some((k) => used.has(a + k) || !tokens[a + k])) continue
      for (let skip = 0; skip <= 2; skip++) {
        const b = a + n + skip
        if (b + n > tokens.length) break
        // inside one line: no end of a sentence and no real pause between the two (a line said again after either
        // is a retake, found below, where the AI can also keep the first take)
        const between = words.slice(a + n - 1, b)
        // (a long run word for word is the same words again even after a pause, unless a sentence ends in it)
        const long = n >= LONG_RUN
        const oneLine = between.every((w, k) => !sentenceEnd(w) && (long || (k + 1 >= between.length ? words[b].start - w.end : between[k + 1].start - w.end) < PHRASE_GAP)) && (!long || !words.slice(a, a + n).some(sentenceEnd))
        // a word between the two that isn't said again is lost with the first: only a small one, or one the speaker broke
        // off at ("we have flooding, we have drought" is a list)
        const lost = tokens.slice(a + n, b).filter(Boolean)
        if (lost.some((t) => !SMALL.has(t)) && !between.some(brokenOff)) continue
        if (oneLine && [...Array(n).keys()].every((k) => tokens[a + k] === tokens[b + k])) {
          const take = (from: number, to: number) => ({ start: r3(words[from].start), end: r3(words[to].end), text: words.slice(from, to + 1).map((w) => w.w).join(' ') })
          // "not just -- it's not just about me": the second go starts after the break, "it's" with it
          const second = b - Math.max(0, [...between.slice(1)].reverse().findIndex(brokenOff))
          groups.push({ id: `restart-${Math.round(words[a].start * 1000)}`, kind: 'restart', takes: [take(a, second - 1), take(second, b + n - 1)], keep: 1 })
          for (let k = a; k < b + n; k++) used.add(k)
          break
        }
      }
    }
  }
  // retakes: whole lines said again, chained (take 1, take 2, take 3 of one line)
  const lines = linesOf(words)
  const inGroup = new Set<number>()
  const lineAt = lines.flatMap((l, k) => Array<number>(l.last - l.first + 1).fill(k))
  for (let a = 0; a < words.length; a++) {
    if (used.has(a) || inGroup.has(lineAt[a]) || (a > 0 && !sentenceEnd(words[a - 1]) && lineAt[a - 1] === lineAt[a])) continue
    const goes = longRepeat(words, tokens, a, lineAt)
    if (!goes || goes.some((g) => [...Array(g.to - g.from + 1).keys()].some((k) => used.has(g.from + k)))) continue
    groups.push({
      id: `retake-${Math.round(words[a].start * 1000)}`,
      kind: 'retake',
      takes: goes.map((g) => ({ start: r3(words[g.from].start), end: r3(words[g.to].end), text: words.slice(g.from, g.to + 1).map((w) => w.w).join(' ').trim() })),
      // the last one that was finished
      keep: goes.length - 1 - [...goes].reverse().findIndex((g) => !g.givenUp),
    })
    for (let k = lineAt[a]; k <= lineAt[goes[goes.length - 1].to]; k++) inGroup.add(k)
  }
  for (let i = 0; i < lines.length; i++) {
    if (inGroup.has(i)) continue
    const chain = [i]
    const stopped = new Set<number>()
    let cur = i
    for (let j = i + 1; j < lines.length && j <= cur + LOOK_AHEAD; j++) {
      if (lines[j].start - lines[cur].end > LOOK_AHEAD_S) break
      if (inGroup.has(j)) continue
      if (givenUp(lines[cur], lines[j], lines[j + 1])) {
        // the whole take before it is still the one a later line is held against
        chain.push(j)
        stopped.add(j)
      } else if (saysAgain(lines[cur], lines[j])) {
        chain.push(j)
        cur = j
      }
    }
    if (chain.length < 2) continue
    // a restart already covers it
    const covered = chain.every((k) => [...Array(lines[k].last - lines[k].first + 1).keys()].every((d) => used.has(lines[k].first + d)))
    if (covered) continue
    chain.forEach((k) => inGroup.add(k))
    const takes = chain.map((k) => ({ start: r3(lines[k].start), end: r3(lines[k].end), text: lines[k].text }))
    // the last go carried on as the one before it did, and broke off there: it was given up, those words with it
    const [prev, last] = [chain[chain.length - 2], chain[chain.length - 1]]
    if (!stopped.has(prev) && !stopped.has(last)) {
      const [p, l] = [lines[prev].last + 1, lines[last].last + 1]
      let m = 0
      while (p + m < lines[last].first && l + m < words.length && tokens[l + m] && tokens[l + m] === tokens[p + m] && !sentenceEnd(words[l + m])) m++
      const dash = brokenOff(words[l + m]) && !tokens[l + m]
      if (m && p + m < lines[last].first && tokens[p + m] && (dash || brokenOff(words[l + m - 1]))) {
        const to = l + m - (dash ? 0 : 1)
        takes[takes.length - 1] = { start: takes[takes.length - 1].start, end: r3(words[to].end), text: words.slice(lines[last].first, to + 1).map((w) => w.w).join(' ').trim() }
        stopped.add(last)
      }
    }
    groups.push({
      id: `retake-${Math.round(lines[i].start * 1000)}`,
      kind: 'retake',
      takes,
      // the last one that was finished
      keep: chain.length - 1 - [...chain].reverse().findIndex((k) => !stopped.has(k)),
    })
  }
  return groups.sort((x, y) => x.takes[0].start - y.takes[0].start)
}

/**
 * Where the words between a take and the next go at it start, when they are said only once: the speaker had gone on, and
 * a cut up to the next go would take them too ("… not just about me. It's about my teammates … And you learn a lot
 * about not just …"). Null when there are none, or they are said again after the next go.
 */
function saidOnceBetween(words: TranscriptWord[], take: { end: number }, next: { start: number; end: number }): number | null {
  const said = (from: number, to: number) => words.filter((w) => w.start >= from - 0.005 && w.end <= to + 0.005 && norm(w.w))
  const between = said(take.end, next.start)
  if (between.length < 3) return null
  const a = between.map((w) => norm(w.w))
  const after = said(next.start, Infinity).map((w) => norm(w.w))
  const takeWords = said(next.start, next.end).length
  return lcs(a, after.slice(0, takeWords + a.length * 2 + 4)) / a.length >= 0.6 ? null : between[0].start
}

/** The cuts a repeated line makes, given which take stays. */
function groupCuts(g: RepeatGroup, words: TranscriptWord[]): CutCandidate[] {
  const n = g.takes.length
  // a restart keeps its second take or both: cutting the second would cut the rest of the sentence
  const keep = g.keep < 0 ? -1 : g.kind === 'restart' ? n - 1 : Math.min(n - 1, g.keep)
  if (keep < 0) return []
  const out: CutCandidate[] = []
  g.takes.forEach((t, k) => {
    if (k === keep) return
    // an earlier take goes up to where the next take starts (the failed attempt and the pause after it); a later
    // take than the one kept goes on its own
    const end = k < n - 1 ? ((g.kind === 'retake' ? saidOnceBetween(words, t, g.takes[k + 1]) : null) ?? g.takes[k + 1].start) : t.end
    const kept = g.takes[keep]
    const reason = k < keep ? `said again at ${clock(kept.start)}` : `the take at ${clock(kept.start)} is kept`
    out.push({ id: `${g.kind}-${Math.round(t.start * 1000)}`, kind: g.kind, start: t.start, end: r3(end), reason, text: t.text, group: g.id, on: true })
  })
  return out
}

/**
 * The cut plan for the part of a recording a clip shows. `decisions` (from the AI) say which take of each repeated
 * line stays, by group id; without them every repeated line keeps its last finished take.
 */
export function buildCutPlan(
  transcript: Transcript,
  clip: { itemId: string; assetId: string; range: { start: number; end: number } },
  opts: CutPlanOptions & { decisions?: Record<string, { keep: number; why?: string }> } = {},
): CutPlan {
  const minPause = opts.minPause ?? MIN_PAUSE
  const pad = opts.pad ?? PAD
  const { start: rs, end: re } = clip.range
  const words = transcript.segments.flatMap((s) => s.words).filter((w) => w.end > rs + 0.01 && w.start < re - 0.01 && w.w.trim())
  // a line said back by somebody else is an answer, not another take
  const speaker = (t: { start: number; end: number }) => transcript.segments.find((s) => (t.start + t.end) / 2 >= s.start - 0.01 && (t.start + t.end) / 2 <= s.end + 0.01)?.speaker
  const repeats = findRepeats(words).filter((g) => new Set(g.takes.map(speaker)).size === 1)
  const groups = repeats.map((g) => {
    const d = opts.decisions?.[g.id]
    return d ? { ...g, keep: d.keep, ...(d.why ? { why: d.why } : {}) } : g
  })
  // where the pauses are known, the take that stays keeps a breath of the quiet before it: a cut at the very edge of a
  // word takes the start of its sound
  const breath = (end: number) => {
    if (!transcript.sounds) return end
    const k = words.findIndex((w) => Math.abs(w.start - end) < 0.005)
    return k > 0 ? r3(end - Math.min(BREATH, Math.max(0, end - words[k - 1].end) / 2)) : end
  }
  // a line said in two breaths is two repeated lines, one inside the other: what goes with one never takes the start of
  // the take that stays of the other
  // (one inside a take that goes, a false start within a dropped go, goes with it)
  const stays = (g: RepeatGroup) => (g.keep < 0 ? g.takes : [g.takes[g.kind === 'restart' ? g.takes.length - 1 : Math.min(g.takes.length - 1, g.keep)]])
  const dropped = groups.flatMap((g) => (g.kind === 'retake' ? g.takes.filter((t) => !stays(g).includes(t)) : []))
  const staying = groups.flatMap(stays).filter((t) => !dropped.some((d) => d.start <= t.start + 0.005 && d.end >= t.end - 0.005))
  const upTo = (c: CutCandidate) => Math.min(c.end, ...staying.filter((t) => t.start > c.start && t.start < c.end).map((t) => t.start))
  const cuts: CutCandidate[] = groups.flatMap((g) => groupCuts(g, words)).map((c) => ({ ...c, end: breath(upTo(c)) }))
  const covered = (a: number, b: number) => cuts.some((c) => c.on && c.start <= a + 0.01 && c.end >= b - 0.01)
  // pauses: between words, before the first and after the last
  const pause = (from: number, to: number, what: string) => {
    // only what is quiet: not the music before the first word, or a laugh between two
    for (const { start: a, end: b } of quietParts(transcript, from, to)) {
      if (b - a < minPause) continue
      const s = r3(a + pad)
      const e = r3(b - pad)
      if (e - s < 0.05 || covered(s, e)) continue
      cuts.push({ id: `pause-${Math.round(s * 1000)}`, kind: 'pause', start: s, end: e, reason: `${what}, ${(Math.min(b, re) - Math.max(a, rs)).toFixed(1)} s`, on: true })
    }
  }
  if (words.length) {
    pause(rs - pad, words[0].start, 'silence before you start')
    for (let i = 0; i + 1 < words.length; i++) pause(words[i].end, words[i + 1].start, 'pause')
    pause(words[words.length - 1].end, re + pad, 'silence at the end')
  }
  // filler words (um, uh …)
  for (const f of fillerWordRanges(transcript)) {
    if (f.end <= rs || f.start >= re || covered(f.start, f.end)) continue
    const k = words.findIndex((x) => Math.abs(x.start - f.start) < 0.005)
    const w = words[k] as (typeof words)[number] | undefined
    // said in one breath with the words on both sides: there is no quiet to cut in, so it stays unless the person says
    const tight = !!transcript.sounds && k > 0 && k + 1 < words.length && f.start - words[k - 1].end < NO_GAP && words[k + 1].start - f.end < NO_GAP
    const name = `“${norm(w?.w ?? 'um')}”`
    cuts.push({ id: `filler-${Math.round(f.start * 1000)}`, kind: 'filler', start: r3(f.start), end: r3(f.end), reason: tight ? `${name}, left in: it runs into the words on both sides` : name, text: w?.w, on: !tight })
  }
  cuts.sort((a, b) => a.start - b.start)
  return {
    itemId: clip.itemId,
    assetId: clip.assetId,
    range: { start: r3(rs), end: r3(re) },
    lines: linesOf(words).map((l) => ({ start: r3(l.start), end: r3(l.end), text: l.text })),
    groups,
    cuts,
    decidedBy: opts.decisions && Object.keys(opts.decisions).length ? 'ai' : 'default',
  }
}

/** Quiet kept before a word a cut ends at, in seconds. */
const BREATH = 0.08
/** Words closer than this have no quiet between them. */
const NO_GAP = 0.03

/** The plan's switched-on cuts as merged source ranges inside the clip's part of the media. */
export function planRanges(plan: CutPlan, on?: ReadonlySet<string>): Array<{ start: number; end: number }> {
  const picked = plan.cuts
    .filter((c) => (on ? on.has(c.id) : c.on))
    .map((c) => ({ start: Math.max(plan.range.start, c.start), end: Math.min(plan.range.end, c.end) }))
    .filter((r) => r.end - r.start > 0.01)
    .sort((a, b) => a.start - b.start)
  const out: Array<{ start: number; end: number }> = []
  for (const r of picked) {
    const last = out[out.length - 1]
    if (last && r.start <= last.end + 0.04) last.end = Math.max(last.end, r.end)
    else out.push({ ...r })
  }
  return out.map((r) => ({ start: r3(r.start), end: r3(r.end) }))
}

/** Seconds the switched-on cuts take out. */
export function planCutSeconds(plan: CutPlan, on?: ReadonlySet<string>): number {
  return r3(planRanges(plan, on).reduce((n, r) => n + (r.end - r.start), 0))
}

/**
 * Apply a plan's switched-on cuts to its clip (ripple: the timeline closes up, linked sound and captions follow).
 * The project is returned unchanged when the clip is gone or no longer shows the media the plan was made for.
 */
export function applyCutPlan(p: Project, plan: CutPlan, on?: ReadonlySet<string>): Project {
  const it = findItem(p, plan.itemId)?.item
  if (!it || !('assetId' in it) || it.assetId !== plan.assetId) return p
  const ranges = planRanges(plan, on)
  return ranges.length ? cutSourceRanges(p, plan.itemId, ranges) : p
}
