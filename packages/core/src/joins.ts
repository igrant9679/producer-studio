// "Cuts you can trust" (roadmap step 14, part 14c): the joins of a finished video, and which of them sound clipped.
//
// - joinsOf: every place on the timeline where a recording with a transcript was cut, with the word on that side.
// - joinStretches: the parts of the export worth listening to (a few seconds around each join).
// - clippedJoins: what the speech model heard in the finished video against what is said on the timeline, and the sound
//   at the cut. A cut in the quiet is never listed, however the model spelled the word. One made while there is sound is
//   listed when the word beside it came back wrong or missing; and, where the transcript has a pause there, whatever
//   came back, because the model fills a clipped word in from the sentence around it. (Measured on real recordings: of 51
//   words clipped on purpose the model misheard 9, and the sound gave 39 away; of 40 proper cuts in a pause, one.)
//
// The fix gives the join more room (FixOp 'room'): the clip gets a little of what was cut away back. A word that runs
// straight into the one cut out has no room to give: it is only said.
import type { Finding } from './finishCheck'
import { findItem, itemEnd, itemWords } from './ops'
import { sourceRange } from './speed'
import type { Item, Project, TranscriptWord } from './types'
import { round } from './util'

export interface Join {
  itemId: string
  side: 'start' | 'end'
  /** Timeline seconds. */
  t: number
  /** Seconds in the recording where the clip is cut: when it has moved, the join has been changed since. */
  src: number
  /** The word beside the cut on this clip's side. */
  word: string
  wordStart: number
  wordEnd: number
  /** A word that was cut away runs straight on from this one: there is no pause to cut in, and no room to give. */
  glued: boolean
}

/** How much room a fix gives, in seconds of the timeline. */
export const JOIN_ROOM = 0.15
/** Seconds each side of a join that are listened to: enough words for the speech model to hear it in context. */
const AROUND = 5
/** A word further than this from the cut isn't what the cut could clip. */
const BESIDE = 0.35
/** The level (0..1 of the speech around it) above which there is sound at the cut, and above which that says enough. */
export const JOIN_SOUND = 0.35
export const JOIN_LOUD = 0.55
/** Seconds beside the cut that are looked at. */
const JOIN_LOOK = 0.03
/** Words closer than this run into each other. */
const GLUED = 0.08

const bare = (w: string) =>
  w
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}]+/gu, '')

const shown = (w: string) => w.replace(/^[^\p{L}\p{N}']+|[^\p{L}\p{N}']+$/gu, '') || w

/** Whether a clip is heard, and by its transcript: the ones whose cuts can be judged. */
function heard(p: Project, i: Item): i is Extract<Item, { type: 'video' | 'audio' }> {
  if ((i.type !== 'video' && i.type !== 'audio') || i.muted || i.volume <= 0.02) return false
  if (i.type === 'video' && (i.freezeAt !== undefined || i.reverse)) return false
  const a = p.assets[i.assetId]
  return !!a?.transcript?.segments.some((s) => s.words.length) && a.hasAudio !== false
}

const edgeSrc = (i: Extract<Item, { type: 'video' | 'audio' }>, side: 'start' | 'end') => round(side === 'start' ? sourceRange(i).start : sourceRange(i).end, 3)

/** Every cut of a recording on the timeline that has a word right beside it, in time order. */
export function joinsOf(p: Project, range?: { from: number; to: number }): Join[] {
  const out: Join[] = []
  for (const t of p.tracks) {
    if (t.muted || t.kind === 'caption') continue
    for (const i of t.items) {
      if (!heard(p, i)) continue
      const words = itemWords(p, i.id).filter((w) => bare(w.w))
      const a = p.assets[i.assetId]
      const src = sourceRange(i)
      const said = a.transcript!.segments.flatMap((s) => s.words).filter((w) => bare(w.w))
      // a clip that runs on into the next one, uncut, has no join there
      const meets = (side: 'start' | 'end') =>
        t.items.some((x) => x !== i && heard(p, x) && x.assetId === i.assetId && (side === 'start' ? Math.abs(itemEnd(x) - i.start) < 0.002 && Math.abs(sourceRange(x).end - src.start) < 0.002 : Math.abs(x.start - itemEnd(i)) < 0.002 && Math.abs(sourceRange(x).start - src.end) < 0.002))
      const add = (side: 'start' | 'end', at: number, w: (typeof words)[number] | undefined) => {
        if (!w || meets(side) || (range && (at < range.from - 1e-3 || at > range.to + 1e-3))) return
        if ((side === 'start' ? w.start - at : at - w.end) > BESIDE) return
        // times from before they were matched to the sound stretch every word to the next: they can't say
        const glued = !!a.transcript!.sounds && said.some((x) => Math.abs(side === 'end' ? x.start - w.srcEnd : w.srcStart - x.end) < GLUED)
        out.push({ itemId: i.id, side, t: round(at, 3), src: edgeSrc(i, side), word: shown(w.w), wordStart: w.start, wordEnd: w.end, glued })
      }
      const inside = words.filter((w) => (w.start + w.end) / 2 > i.start && (w.start + w.end) / 2 < itemEnd(i))
      if (src.start > 0.05) add('start', i.start, inside[0])
      if (a.duration === undefined || src.end < a.duration - 0.05) add('end', itemEnd(i), inside[inside.length - 1])
    }
  }
  return out.sort((a, b) => a.t - b.t || (a.side === 'end' ? -1 : 1))
}

/** The parts of an export to listen to, in the export's own seconds: a few seconds around every join, merged. */
export function joinStretches(joins: Join[], from: number, duration: number): Array<{ start: number; end: number }> {
  const out: Array<{ start: number; end: number }> = []
  for (const j of joins) {
    const start = Math.max(0, j.t - from - AROUND)
    const end = Math.min(duration, j.t - from + AROUND)
    if (end <= start) continue
    const last = out[out.length - 1]
    if (last && start <= last.end + 2) last.end = Math.max(last.end, end)
    else out.push({ start: round(start, 3), end: round(end, 3) })
  }
  return out
}

/** For each wanted word, whether it was heard in its place: the two lines of words matched as closely as they can be. */
export function wordsHeard(want: string[], got: string[]): boolean[] {
  const A = want.length
  const B = got.length
  const w = want.map(bare)
  const g = got.map(bare)
  // words said differently but the same ("it is" / "it's") cost less than words that differ
  const cost: Uint16Array[] = Array.from({ length: A + 1 }, () => new Uint16Array(B + 1))
  for (let i = 0; i <= A; i++)
    for (let j = 0; j <= B; j++) {
      if (!i || !j) {
        cost[i][j] = i + j
        continue
      }
      cost[i][j] = Math.min(cost[i - 1][j - 1] + (w[i - 1] === g[j - 1] ? 0 : 1), cost[i - 1][j] + 1, cost[i][j - 1] + 1)
    }
  const ok: boolean[] = new Array(A).fill(false)
  let i = A
  let j = B
  while (i > 0 && j > 0) {
    const same = w[i - 1] === g[j - 1]
    if (cost[i][j] === cost[i - 1][j - 1] + (same ? 0 : 1)) {
      ok[i - 1] = same
      i--
      j--
    } else if (cost[i][j] === cost[i - 1][j] + 1) i--
    else j--
  }
  // a word joined to or split from its neighbour ("any one" / "anyone") was heard
  const pairs = new Set(g.map((x, n) => x + (g[n + 1] ?? '')))
  for (let k = 0; k < A; k++) {
    if (ok[k]) continue
    ok[k] = (k > 0 && g.includes(w[k - 1] + w[k])) || (k + 1 < A && g.includes(w[k] + w[k + 1])) || (w[k].length > 3 && pairs.has(w[k]))
  }
  return ok
}

export interface ListenedStretch {
  /** Export seconds. */
  start: number
  end: number
  /** What the speech model heard in it, in order. */
  words: string[]
}

/** The quietest the sound gets right beside a join, on its own side (levels: one per 0.01 s of the export). */
export function soundAtJoin(levels: ArrayLike<number>, at: number, side: 'start' | 'end'): number {
  const n = Math.round(JOIN_LOOK * 100)
  const k = Math.round(at * 100)
  let m = 1
  for (let x = 1; x <= n; x++) m = Math.min(m, levels[side === 'end' ? k - x : k + x - 1] ?? 0)
  return m
}

/** The joins that sound clipped: there is sound at the cut, and the word came back wrong or there should be a pause.
 * `unclear`: how many joins nothing could be said about. */
export function clippedJoins(p: Project, joins: Join[], listened: ListenedStretch[], levels: ArrayLike<number>, from = 0): { findings: Finding[]; unclear: number } {
  const out: Finding[] = []
  let unclear = 0
  const said: Array<TranscriptWord & { itemId: string }> = []
  for (const t of p.tracks) {
    if (t.muted || t.kind === 'caption') continue
    for (const i of t.items) {
      if (!heard(p, i)) continue
      for (const w of itemWords(p, i.id)) {
        const mid = (w.start + w.end) / 2
        if (bare(w.w) && mid > i.start && mid < itemEnd(i)) said.push({ w: w.w, start: w.start, end: w.end, itemId: i.id })
      }
    }
  }
  said.sort((a, b) => a.start - b.start)
  for (const s of listened) {
    const here = said.filter((w) => w.end > s.start + from && w.start < s.end + from)
    const ok = wordsHeard(here.map((w) => w.w), s.words)
    // most of it came back as something else (music over it, two people at once): nothing can be said about its joins
    if (here.length && ok.filter(Boolean).length < here.length * 0.6) {
      unclear += joins.filter((j) => j.t - from >= s.start && j.t - from <= s.end).length
      continue
    }
    for (const j of joins) {
      const at = j.t - from
      if (at < s.start || at > s.end) continue
      const k = here.findIndex((w) => w.itemId === j.itemId && Math.abs(w.start - j.wordStart) < 1e-3 && shown(w.w) === j.word)
      if (k < 0) continue
      const sound = soundAtJoin(levels, at, j.side)
      // between words that run together there is always some sound: both have to say so, and loudly
      if (j.glued ? ok[k] || sound < JOIN_LOUD : sound < (ok[k] ? JOIN_LOUD : JOIN_SOUND)) continue
      out.push({
        id: `join-clipped:${j.itemId}-${j.side}:${round(j.src, 2)}`,
        kind: 'join-clipped',
        from: 'file',
        t: j.t,
        what: j.glued
          ? `“${j.word}” may sound clipped: it runs straight ${j.side === 'end' ? 'into' : 'on from'} what was cut out, with no pause to cut in.`
          : `“${j.word}” sounds clipped: the cut comes ${j.side === 'end' ? 'before it has ended' : 'after it has begun'}.`,
        sure: 'check',
        itemIds: [j.itemId],
        join: { itemId: j.itemId, side: j.side, src: j.src, word: j.word },
        // room would bring back the start of the word that was cut out
        ...(j.glued ? {} : { fix: { label: `Give “${j.word}” ${JOIN_ROOM} s more room`, ops: [{ type: 'room' as const, itemId: j.itemId, edge: j.side, by: JOIN_ROOM }] } }),
      })
    }
  }
  return { findings: out, unclear }
}

/** The join was changed since it was listened to (given room, cut elsewhere, or its clip is gone): it isn't listed. */
export function joinChanged(p: Project, f: Pick<Finding, 'join'>): boolean {
  if (!f.join) return false
  const i = findItem(p, f.join.itemId)?.item
  return !i || (i.type !== 'video' && i.type !== 'audio') || Math.abs(edgeSrc(i, f.join.side) - f.join.src) > 0.005
}

/** What the check of a file found, beside what the timeline shows now: joins changed since are gone, the others are where
 * their clip is, and a cut the timeline already says is inside a word isn't said twice. */
export function fileFindingsNow(p: Project, file: Finding[], own: Finding[]): Finding[] {
  const cuts = new Set(own.filter((f) => f.kind === 'cut-mid-word').map((f) => f.id.split(':')[1]))
  return file.filter((f) => !f.join || (!cuts.has(`${f.join.itemId}-${f.join.side}`) && !joinChanged(p, f))).map((f) => joinNow(p, f))
}

/** A finding about a join, where its clip is now (an edit before it moves it along). */
export function joinNow(p: Project, f: Finding): Finding {
  const i = f.join && findItem(p, f.join.itemId)?.item
  if (!i) return f
  const t = round(f.join!.side === 'start' ? i.start : itemEnd(i), 3)
  return t === f.t ? f : { ...f, t }
}
