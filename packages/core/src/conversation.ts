// Conversations (roadmap step 16; plans/conversations.md on the reports branch). The server works out who speaks when
// (whose voice, never who they are: the person names each one), where the faces are and whose mouth moves with which
// voice. Here that becomes shots: the one talking, a split view while the talk goes quickly back and forth, everyone
// when nobody in the picture is talking. One recording with everyone in it and a camera each are the same thing to this
// file: a person has a view (a recording, and where they are in it), and a shot picks a view.
//
// A shot is a piece of the recording on the main track with a crop, so it can be clicked, changed and cut like any
// other clip, and zooms (punchIn.ts) still work inside it. The other half of a split view is a silent piece on a track
// above, linked to it, so the two are cut and moved together.
import { createAudioItem, createTrack, createVideoItem } from './factory'
import { clone, findItem, itemEnd, separateAudio, splitItem } from './ops'
import { clipLocalAt, clipSourceAt, sourceRange } from './speed'
import type { Asset, Crop, Item, Project, Track, Transcript, TranscriptSegment, VideoItem } from './types'
import { round, uid } from './util'

// ---------- what the server found ----------

/** Somebody talking, in seconds into the recording. `who`: their place in `people`. */
export interface SpeakerTurn {
  start: number
  end: number
  who: number
}

/** A face in the picture: its middle and size as fractions of the frame. */
export interface FaceBox {
  x: number
  y: number
  w: number
  h: number
}

/** The faces in one picture of the recording. */
export interface FaceSight {
  t: number
  faces: FaceBox[]
}

/** A place in the picture where somebody's face is, and where it goes when they move. */
export interface Seat {
  id: string
  box: FaceBox
  /** The share of the pictures looked at with a face here. */
  share: number
  /** A moment it is clearly seen (seconds), for its picture. */
  at: number
  /** Where it is from each time on, when it moves noticeably. */
  path?: Array<{ t: number } & FaceBox>
  /** Several cameras: the recording this seat is in (its times are that file's). Absent: the conversation's one recording. */
  camera?: string
}

/** One camera of a conversation recorded with several, lined up with its sound. */
export interface ConversationCamera {
  assetId: string
  name: string
  /** When its file starts, in seconds into the conversation's sound (negative: it was rolling earlier). */
  offset: number
  /** Its clock against the sound's: seconds gained for every second. Absent: too little to matter. */
  drift?: number
  /** false: its sound has nothing in common with the others, so it was lined up by starting together. */
  heard?: boolean
}

export interface ConversationPerson {
  id: string
  name: string
  /** How long they talk (seconds), and a stretch of only them to listen to. */
  seconds: number
  sample: { start: number; end: number }
  /** Their place in the picture (a seat's id); absent: not in it, or nobody could say. */
  seat?: string
  /** How clear it was whose mouth moved with this voice: 'sure', or 'guess' to be checked. */
  match?: 'sure' | 'guess'
}

/** Who speaks when in one recording, kept with it. */
export interface Conversation {
  version: 1
  people: ConversationPerson[]
  turns: SpeakerTurn[]
  seats: Seat[]
  /** Recorded with several cameras: each, lined up. The conversation is kept with the recording whose sound is used. */
  cameras?: ConversationCamera[]
  /** The picture cuts between people already: there is nobody to frame apart. */
  edited?: boolean
  /** The person has named the people (or said the names are right). */
  named?: boolean
}

/** The most people told apart. */
export const MAX_PEOPLE = 6

const r3 = (v: number) => Math.round(v * 1000) / 1000
const r4 = (v: number) => Math.round(v * 10000) / 10000
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  return s.length ? s[Math.floor((s.length - 1) / 2)] : NaN
}

// ---------- seats ----------

/** Whether a face could be the one in this box a moment later: close by, and about the same size. */
function sameSeat(a: FaceBox, b: FaceBox): number {
  const size = Math.max(a.h, b.h)
  const ratio = a.h / b.h
  if (ratio < 0.55 || ratio > 1.8) return Infinity
  const wide = Math.max(a.w, b.w)
  const d = Math.hypot((a.x - b.x) / wide, (a.y - b.y) / size)
  return d < 1.1 ? d : Infinity
}

/** Where a seat is at `t` (it can move over a recording). */
export function seatBox(s: Seat, t: number): FaceBox {
  let box: FaceBox = s.box
  for (const p of s.path ?? []) if (p.t <= t + 1e-6) box = { x: p.x, y: p.y, w: p.w, h: p.h }
  return box
}

/** Which seat a face seen at `t` belongs to (-1: none). */
export function seatAt(seats: Seat[], face: FaceBox, t: number): number {
  let best = -1
  let d = Infinity
  seats.forEach((s, i) => {
    const x = Math.min(sameSeat(face, seatBox(s, t)), sameSeat(face, s.box) + 0.2)
    if (x < d) [best, d] = [i, x]
  })
  return best
}

const mid = (bs: FaceBox[]): FaceBox => ({ x: r4(median(bs.map((b) => b.x))), y: r4(median(bs.map((b) => b.y))), w: r4(median(bs.map((b) => b.w))), h: r4(median(bs.map((b) => b.h))) })

/** A seat must be seen in this share of the pictures that show anybody. */
const SEEN = 0.12
/** Fewer pictures than this with two people at once, and the recording cuts from one to another by itself. */
const TOGETHER = 0.5

/**
 * The places people sit, from the faces in pictures across the recording: faces near where one was before are the same
 * seat, so somebody who shifts in their chair keeps theirs. Left to right. `edited`: the pictures show one person at a
 * time in different places, so this video already cuts between people.
 */
export function findSeats(sights: FaceSight[]): { seats: Seat[]; edited: boolean } {
  const groups: Array<{ last: FaceBox; seen: Array<{ t: number; box: FaceBox }> }> = []
  let shown = 0
  for (const s of sights) {
    if (!s.faces.length) continue
    shown++
    const free = new Set(s.faces.map((_, i) => i))
    const pairs = groups.flatMap((g, gi) => s.faces.map((f, fi) => ({ gi, fi, d: sameSeat(g.last, f) }))).filter((x) => x.d < Infinity).sort((a, b) => a.d - b.d)
    const used = new Set<number>()
    for (const { gi, fi } of pairs) {
      if (used.has(gi) || !free.has(fi)) continue
      used.add(gi)
      free.delete(fi)
      groups[gi].seen.push({ t: s.t, box: s.faces[fi] })
      groups[gi].last = s.faces[fi]
    }
    for (const fi of free) groups.push({ last: s.faces[fi], seen: [{ t: s.t, box: s.faces[fi] }] })
  }
  if (!shown) return { seats: [], edited: false }
  // somebody who left their place and came back (or turned right away for a while) is one seat, not two: the same
  // place, and never two faces there at once
  for (let i = 0; i < groups.length; i++)
    for (let j = groups.length - 1; j > i; j--) {
      const [a, b] = [groups[i], groups[j]]
      const times = new Set(a.seen.map((x) => x.t))
      if (sameSeat(mid(a.seen.map((x) => x.box)), mid(b.seen.map((x) => x.box))) === Infinity || b.seen.some((x) => times.has(x.t))) continue
      a.seen = [...a.seen, ...b.seen].sort((x, y) => x.t - y.t)
      groups.splice(j, 1)
    }
  const kept = groups.filter((g) => g.seen.length / shown >= SEEN && (g.seen.length > 1 || shown < 4))
  // faces far smaller than the biggest are people in the background (or on a poster)
  const biggest = Math.max(0, ...kept.map((g) => mid(g.seen.map((x) => x.box)).h))
  const seats = kept
    .map((g) => {
      const box = mid(g.seen.map((x) => x.box))
      const at = g.seen.reduce((a, b) => (sameSeat(b.box, box) < sameSeat(a.box, box) ? b : a)).t
      return { box, at, share: r3(g.seen.length / shown), path: pathOf(g.seen, box) }
    })
    .filter((s) => s.box.h >= biggest * 0.4)
    .sort((a, b) => b.share * b.box.h - a.share * a.box.h)
    .slice(0, MAX_PEOPLE)
    .sort((a, b) => a.box.x - b.box.x)
    .map((s, i): Seat => ({ id: `s${i + 1}`, box: s.box, share: s.share, at: s.at, ...(s.path.length ? { path: s.path } : {}) }))
  const both = sights.filter((s) => s.faces.length > 1).length / shown
  return { seats, edited: seats.length > 1 && both < TOGETHER }
}

/** Where a seat is over time: the middle of the last five sights, noted when it has moved by a third of a face. */
function pathOf(seen: Array<{ t: number; box: FaceBox }>, home: FaceBox): NonNullable<Seat['path']> {
  const out: NonNullable<Seat['path']> = []
  let cur = home
  for (let i = 0; i < seen.length; i++) {
    const near = mid(seen.slice(Math.max(0, i - 2), i + 3).map((x) => x.box))
    if (Math.hypot((near.x - cur.x) / cur.w, (near.y - cur.y) / cur.h) < 0.35 && Math.abs(near.h / cur.h - 1) < 0.25) continue
    out.push({ t: r3(seen[i].t), ...near })
    cur = near
  }
  return out
}

// ---------- whose voice is whose face ----------

/** Bursts looked at for each person, and the seconds of each. */
export const MOUTHS = { each: 6, seconds: 2.4 }

/** When to look at the mouths: moments each person talks alone, spread over all they say (longest stretches first). */
export function mouthTimes(turns: SpeakerTurn[]): Array<{ who: number; start: number; seconds: number }> {
  const out: Array<{ who: number; start: number; seconds: number }> = []
  const people = Math.max(-1, ...turns.map((t) => t.who)) + 1
  for (let who = 0; who < people; who++) {
    const spots: Array<{ start: number; seconds: number; size: number }> = []
    for (const t of turns) {
      if (t.who !== who) continue
      const over = turns.filter((o) => o.who !== who && o.end > t.start && o.start < t.end)
      const len = t.end - t.start - 0.3
      if (len < 1.2) continue
      // a long turn gives several, evenly through it
      const n = Math.max(1, Math.min(MOUTHS.each, Math.floor(len / (MOUTHS.seconds * 2))))
      for (let k = 0; k < n; k++) {
        const seconds = Math.min(MOUTHS.seconds, len)
        const start = t.start + 0.15 + (n === 1 ? (len - seconds) / 2 : (k * (len - seconds)) / (n - 1))
        if (over.some((o) => o.end > start && o.start < start + seconds)) continue
        spots.push({ start: r3(start), seconds: r3(seconds), size: seconds - k })
      }
    }
    const take = spots.sort((a, b) => b.size - a.size).slice(0, MOUTHS.each * 2).sort((a, b) => a.start - b.start)
    const step = Math.max(1, take.length / MOUTHS.each)
    for (let k = 0; k < Math.min(take.length, MOUTHS.each); k++) {
      const s = take[Math.floor(k * step)]
      out.push({ who, start: s.start, seconds: s.seconds })
    }
  }
  return out
}

/** One burst of pictures while `who` talked alone: how much each seat's mouth moved (null: the face wasn't seen). */
export interface MouthBurst {
  who: number
  moved: Array<number | null>
}

/**
 * Each person's seat, from whose mouth moved while they talked: for every seat the movement while this person talks
 * against while the others do. The best pairing of people and seats wins; somebody whose voice moves no mouth (the
 * interviewer behind the camera) gets none.
 */
export function matchSeats(bursts: MouthBurst[], people: number, seats: number): Array<{ seat: number; match: 'sure' | 'guess' } | null> {
  const none = Array.from({ length: people }, () => null)
  if (!seats || !people) return none
  const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length
  // how unlike still each mouth is, in its own seat's terms: faces differ in size and light
  const score: number[][] = Array.from({ length: people }, () => new Array<number>(seats).fill(-Infinity))
  for (let s = 0; s < seats; s++) {
    const all = bursts.filter((b) => b.moved[s] !== null)
    if (!all.length) continue
    const vals = all.map((b) => b.moved[s]!)
    const lo = Math.min(...vals)
    const span = Math.max(...vals) - lo
    for (let p = 0; p < people; p++) {
      const own = all.filter((b) => b.who === p).map((b) => b.moved[s]!)
      const rest = all.filter((b) => b.who !== p).map((b) => b.moved[s]!)
      if (!own.length) continue
      // one voice only, or nothing to compare with: the movement itself
      if (!rest.length) score[p][s] = avg(own) > STILL ? avg(own) : -Infinity
      else score[p][s] = span > 0 ? (avg(own) - avg(rest)) / Math.max(span, STILL) : 0
    }
  }
  return pairUp(score, 0.08).map((seat, p) => {
    if (seat < 0) return null
    const others = Math.max(...score[p].filter((_, i) => i !== seat), ...score.filter((_, q) => q !== p).map((r) => r[seat]), -1)
    return { seat, match: score[p][seat] >= 0.25 && score[p][seat] - others >= 0.2 ? 'sure' : 'guess' }
  })
}

/** The one-to-one pairing of people (rows) and places (columns) with the most said for it; -1: nobody scored `least` there. */
export function pairUp(score: number[][], least: number): number[] {
  const places = score[0]?.length ?? 0
  let best = { sum: 0, pick: score.map(() => -1) }
  const walk = (p: number, used: Set<number>, pick: number[], sum: number) => {
    if (p === score.length) {
      if (sum > best.sum) best = { sum, pick }
      return
    }
    walk(p + 1, used, [...pick, -1], sum)
    for (let s = 0; s < places; s++) {
      if (used.has(s) || !(score[p][s] >= least)) continue
      walk(p + 1, new Set([...used, s]), [...pick, s], sum + score[p][s])
    }
  }
  walk(0, new Set(), [], 0)
  return best.pick
}

/**
 * Whose camera is whose, from how loud each person is in each one's sound (decibels, people by cameras): a person is
 * loudest in their own. Somebody loud everywhere, and a microphone that hears everyone well, say nothing by themselves,
 * so both are taken out first.
 */
export function matchLoudness(db: number[][]): Array<{ seat: number; match: 'sure' | 'guess' } | null> {
  const places = db[0]?.length ?? 0
  if (places < 2 || db.length < 2) return db.map(() => null)
  const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length
  const rows = db.map(avg)
  const cols = Array.from({ length: places }, (_, c) => avg(db.map((r) => r[c])))
  const all = avg(rows)
  const own = db.map((r, p) => r.map((v, c) => v - rows[p] - cols[c] + all))
  return pairUp(own, 1.5).map((seat, p) => (seat < 0 ? null : { seat, match: own[p][seat] >= 4 ? 'sure' : 'guess' }))
}
/** Less movement than this is a resting mouth. */
const STILL = 0.04

// ---------- names on the transcript ----------

/** A word only this long between two of another person's is theirs: the voice model wavers on a short word. */
const FLICKER = 0.35

/**
 * The transcript with each line's speaker: every word goes to whoever talks over most of it (the nearest turn when it
 * falls in none), and a line is split where the speaker changes.
 */
export function labelTranscript(tr: Transcript, turns: SpeakerTurn[], names: string[]): Transcript {
  if (!turns.length) return tr
  const words = tr.segments.flatMap((s, si) => s.words.map((w) => ({ w, si })))
  const sorted = [...turns].sort((a, b) => a.start - b.start)
  let from = 0
  const who = words.map(({ w }) => {
    while (from < sorted.length - 1 && sorted[from].end < w.start - 30) from++
    const over = new Map<number, number>()
    let near = sorted[from]
    let gap = Infinity
    for (let i = from; i < sorted.length; i++) {
      const t = sorted[i]
      if (t.start > w.end + 30) break
      const o = Math.min(w.end, t.end) - Math.max(w.start, t.start)
      if (o > 0) over.set(t.who, (over.get(t.who) ?? 0) + o)
      const g = Math.max(t.start - w.end, w.start - t.end, 0)
      if (g < gap) [near, gap] = [t, g]
    }
    let best = -1
    for (const [p, o] of over) if (best < 0 || o > over.get(best)!) best = p
    return best < 0 ? near.who : best
  })
  for (let i = 1; i < who.length - 1; i++) if (who[i] !== who[i - 1] && who[i - 1] === who[i + 1] && words[i].w.end - words[i].w.start < FLICKER) who[i] = who[i - 1]
  const segments: TranscriptSegment[] = []
  let k = 0
  for (const seg of tr.segments) {
    if (!seg.words.length) {
      segments.push(seg)
      continue
    }
    const n = seg.words.length
    const mine = who.slice(k, k + n)
    k += n
    let a = 0
    for (let i = 1; i <= n; i++) {
      if (i < n && mine[i] === mine[a]) continue
      const ws = seg.words.slice(a, i)
      const whole = a === 0 && i === n
      const { speaker: _s, ...rest } = seg
      segments.push({ ...rest, ...(whole ? {} : { start: a === 0 ? seg.start : ws[0].start, end: i === n ? seg.end : ws[ws.length - 1].end, text: ws.map((w) => w.w).join(' '), words: ws }), speaker: names[mine[a]] })
      a = i
    }
  }
  return { ...tr, segments }
}

/** The turns as the transcript has them, so a line given to somebody else by hand is framed as theirs. */
export function turnsOfTranscript(tr: Transcript | undefined, people: Array<Pick<ConversationPerson, 'name'>>): SpeakerTurn[] {
  const out: SpeakerTurn[] = []
  for (const s of tr?.segments ?? []) {
    const who = people.findIndex((p) => p.name === s.speaker)
    if (who < 0 || !s.words.length) continue
    for (const w of s.words) {
      const last = out[out.length - 1]
      if (last && last.who === who && w.start - last.end < 0.6) last.end = Math.max(last.end, w.end)
      else out.push({ start: w.start, end: w.end, who })
    }
  }
  return out
}

/** "Speaker 1", "Speaker 2": what people are called until the person names them. */
export const speakerName = (i: number) => `Speaker ${i + 1}`

/** People from the turns, the first heard first, each with a stretch of only them to listen to. */
export function peopleOf(turns: SpeakerTurn[]): ConversationPerson[] {
  const n = Math.max(-1, ...turns.map((t) => t.who)) + 1
  return Array.from({ length: n }, (_, who) => {
    const own = turns.filter((t) => t.who === who)
    const alone = own
      .map((t) => {
        // the longest part of the turn nobody else talks over
        let a = t.start
        let best = { start: t.start, end: t.start }
        for (const o of [...turns.filter((x) => x.who !== who && x.end > t.start && x.start < t.end), { start: t.end, end: t.end, who: -1 }].sort((x, y) => x.start - y.start)) {
          if (o.start - a > best.end - best.start) best = { start: a, end: o.start }
          a = Math.max(a, o.end)
        }
        return best
      })
      .sort((a, b) => b.end - b.start - (a.end - a.start))[0] ?? { start: 0, end: 0 }
    return {
      id: `p${who + 1}`,
      name: speakerName(who),
      seconds: r3(own.reduce((s, t) => s + t.end - t.start, 0)),
      sample: { start: r3(alone.start), end: r3(Math.min(alone.end, alone.start + 6)) },
    }
  })
}

/** The longest name somebody can be given. */
export const NAME_MAX = 60

/**
 * The people given names and places in the picture. Two given the same name are the same person (the voice model split
 * one voice in two): their turns become one person's. The transcript's labels follow.
 */
export function namePeople(c: Conversation, tr: Transcript | undefined, given: Array<{ id: string; name?: string; seat?: string | null }>): { conversation: Conversation; transcript: Transcript | undefined } {
  const seats = new Set(c.seats.map((s) => s.id))
  const renamed = c.people.map((p, i) => {
    const g = given.find((x) => x.id === p.id)
    if (!g) return p
    const { seat: _s, match: _m, ...rest } = p
    const seat = g.seat === undefined ? p.seat : g.seat !== null && seats.has(g.seat) ? g.seat : undefined
    const name = g.name === undefined ? p.name : g.name.replace(/\s+/g, ' ').trim().slice(0, NAME_MAX) || speakerName(i)
    return { ...rest, name, ...(seat ? { seat, match: g.seat === undefined && p.match ? p.match : ('sure' as const) } : {}) }
  })
  const key = (n: string) => n.toLocaleLowerCase()
  const people: ConversationPerson[] = []
  const to = renamed.map((p) => {
    const had = people.findIndex((x) => key(x.name) === key(p.name))
    if (had < 0) return people.push({ ...p }) - 1
    const a = people[had]
    people[had] = {
      ...a,
      seconds: r3(a.seconds + p.seconds),
      sample: p.sample.end - p.sample.start > a.sample.end - a.sample.start ? p.sample : a.sample,
      ...(!a.seat && p.seat ? { seat: p.seat, match: p.match } : {}),
    }
    return had
  })
  // a place in the picture holds one person: the last one put there
  people.forEach((p, i) => {
    if (p.seat && people.some((q, k) => k > i && q.seat === p.seat)) {
      delete p.seat
      delete p.match
    }
  })
  const turns: SpeakerTurn[] = []
  for (const t of c.turns) {
    const who = to[t.who]
    const last = [...turns].reverse().find((x) => x.who === who)
    if (last && t.start - last.end <= 0.35) last.end = Math.max(last.end, t.end)
    else turns.push({ ...t, who })
  }
  const names = new Map(c.people.map((p, i) => [p.name, people[to[i]].name]))
  const transcript = tr && { ...tr, segments: tr.segments.map((s) => (s.speaker !== undefined && names.has(s.speaker) ? { ...s, speaker: names.get(s.speaker)! } : s)) }
  return { conversation: { ...c, people, turns, named: true }, transcript }
}

/** Seconds each person of one set of turns talks at the same time as each of another's. */
function shared(a: SpeakerTurn[], b: SpeakerTurn[]): Map<string, number> {
  const out = new Map<string, number>()
  for (const x of a)
    for (const y of b) {
      const o = Math.min(x.end, y.end) - Math.max(x.start, y.start)
      if (o > 0) out.set(`${x.who}:${y.who}`, (out.get(`${x.who}:${y.who}`) ?? 0) + o)
    }
  return out
}

/** The names people were given, kept when the recording is listened to again: each goes to the voice that talks at the same times. */
export function carryNames(before: Conversation | undefined, now: Conversation): Conversation {
  if (!before?.named) return now
  const both = [...shared(before.turns, now.turns)].map(([k, s]) => ({ a: +k.split(':')[0], b: +k.split(':')[1], s })).sort((x, y) => y.s - x.s)
  const used = new Set<number>()
  const people = now.people.map((p) => ({ ...p }))
  const done = new Set<number>()
  for (const { a, b, s } of both) {
    if (used.has(a) || done.has(b) || s < now.people[b].seconds * 0.5) continue
    used.add(a)
    done.add(b)
    people[b].name = before.people[a].name
  }
  return { ...now, people, named: people.every((_, i) => done.has(i)) }
}

/** Somebody renamed on the transcript itself: the people's names follow, by whose words now carry which name. */
export function followNames(c: Conversation, before: Transcript | undefined, after: Transcript): Conversation {
  if (!before) return c
  const now = new Set(after.segments.map((s) => s.speaker))
  const people = c.people.map((p) => {
    if (now.has(p.name)) return p
    const count = new Map<string, number>()
    for (const s of before.segments) {
      if (s.speaker !== p.name) continue
      const mid = (s.start + s.end) / 2
      const t = after.segments.find((x) => mid >= x.start && mid <= x.end)?.speaker
      if (t) count.set(t, (count.get(t) ?? 0) + s.end - s.start)
    }
    const name = [...count].sort((a, b) => b[1] - a[1])[0]?.[0]
    return name && !c.people.some((q) => q !== p && q.name === name) ? { ...p, name } : p
  })
  return people.every((p, i) => p === c.people[i]) ? c : { ...c, people, named: true }
}

// ---------- which shot when ----------

/** What a fast exchange shows: the two side by side, everyone, or still whoever talks. */
export type ExchangeView = 'split' | 'wide' | 'one'
/** How often the picture changes. */
export type ShotPace = 'calm' | 'lively'

export interface TalkShot {
  start: number
  end: number
  kind: 'one' | 'split' | 'wide'
  /** The people in it (one: 1, split: 2, left or top first; wide: none). */
  who: number[]
}

/** The shortest shot (seconds), and the shortest line that changes the picture: an "mm" or a "right" doesn't. */
export const PACE: Record<ShotPace, { least: number; line: number }> = { calm: { least: 3.5, line: 1.8 }, lively: { least: 2, line: 1 } }
/** The picture changes this long before the next person speaks. */
const LEAD = 0.12
/** Three or more lines shorter than this (seconds) in a row are a quick exchange. */
const QUICK = 4

/**
 * The shots over `range` of a conversation. `seen`: who has a view (the others are heard, not shown); `order`: where
 * people are, left to right, for a split view. While somebody unseen talks, everyone shows (or the last person, when
 * only one is in the picture).
 */
export function planShots(turns: SpeakerTurn[], o: { start: number; end: number; seen: (who: number) => boolean; order?: number[]; exchange?: ExchangeView; pace?: ShotPace; wide?: boolean }): TalkShot[] {
  const pace = PACE[o.pace ?? 'lively']
  const exchange = o.exchange ?? 'split'
  const rank = (w: number) => {
    const i = (o.order ?? []).indexOf(w)
    return i < 0 ? 99 + w : i
  }
  const people = [...new Set(turns.map((t) => t.who))]
  const seen = people.filter(o.seen)
  if (!seen.length || o.end - o.start <= 0) return o.end > o.start ? [{ start: r3(o.start), end: r3(o.end), kind: 'wide', who: [] }] : []
  // whose floor it is: turns in order, the short remarks made while somebody else holds it left out
  const sorted = [...turns].filter((t) => t.end > o.start && t.start < o.end).sort((a, b) => a.start - b.start)
  const floor: SpeakerTurn[] = []
  sorted.forEach((t, i) => {
    const last = floor[floor.length - 1]
    const next = sorted.slice(i + 1).find((x) => x.who !== t.who)
    const inside = last && last.who !== t.who && last.end >= t.end - 0.2
    const aside = t.end - t.start < pace.line && last && last.who !== t.who && next && next.who === last.who && next.start - t.end < 2 && t.start - last.end < 2
    if (inside || aside) return
    if (last && last.who === t.who) last.end = Math.max(last.end, t.end)
    else floor.push({ ...t })
  })
  if (!floor.length) return [{ start: r3(o.start), end: r3(o.end), kind: seen.length === 1 ? 'one' : 'wide', who: seen.length === 1 ? seen : [] }]
  // each holds it until just before the next starts
  const parts = floor.map((f, i) => ({ who: [f.who], start: i ? Math.max(floor[i - 1].start + 0.1, f.start - LEAD) : o.start, end: 0 }))
  parts.forEach((p, i) => (p.end = i + 1 < parts.length ? parts[i + 1].start : o.end))
  // a run of quick lines becomes one part with everybody in it
  const runs: typeof parts = []
  for (let i = 0; i < parts.length; ) {
    let j = i
    while (j < parts.length && parts[j].end - parts[j].start < QUICK) j++
    if (exchange !== 'one' && j - i >= 3) {
      runs.push({ who: [...new Set(parts.slice(i, j).flatMap((p) => p.who))], start: parts[i].start, end: parts[j - 1].end })
      i = j
    } else runs.push(parts[i++])
  }
  // too short a shot joins the one before it (the first one: the one after)
  const long: typeof runs = []
  for (const r of runs) {
    const last = long[long.length - 1]
    if (last && (r.end - r.start < pace.least || last.end - last.start < pace.least)) {
      if (last.end - last.start < r.end - r.start) last.who = r.who
      last.end = r.end
    } else long.push({ ...r })
  }
  const show = (who: number[], before: TalkShot | undefined): Pick<TalkShot, 'kind' | 'who'> => {
    const vis = who.filter(o.seen).sort((a, b) => rank(a) - rank(b))
    if (who.length === 1 && vis.length === 1) return { kind: 'one', who: vis }
    if (seen.length === 1) return { kind: 'one', who: seen }
    // two quick voices, one of them unseen: whoever is there
    if (vis.length === 1 && who.length === 2) return { kind: 'one', who: vis }
    if (vis.length === 2 && exchange === 'split') return { kind: 'split', who: vis }
    if (o.wide !== false) return { kind: 'wide', who: [] }
    if (vis.length >= 2) return { kind: 'split', who: vis.slice(0, 2) }
    // no picture of everyone, and whoever talks isn't in any: stay where we are
    return before ? { kind: before.kind, who: before.who } : seen.length === 2 ? { kind: 'split', who: [...seen].sort((a, b) => rank(a) - rank(b)) } : { kind: 'one', who: [seen[0]] }
  }
  const out: TalkShot[] = []
  for (const l of long) {
    const s = { start: r3(l.start), end: r3(l.end), ...show(l.who, out[out.length - 1]) }
    const last = out[out.length - 1]
    if (last && last.kind === s.kind && last.who.join() === s.who.join()) last.end = s.end
    else out.push(s)
  }
  return out
}

// ---------- the crop that frames somebody ----------

/** How much of the frame's height a face takes when one person is shown, and where it sits down the frame. */
const FACE_SHARE = { one: 0.24, half: 0.27 }
const FACE_AT = 0.4
/** The closest a shot goes: this share of the recording's height at least (closer looks soft). */
export const CLOSEST = 0.36

/**
 * The part of a `w` × `h` picture that frames a face for a space `aspect` wide for its height: the face a quarter of the
 * height, a little above the middle, never past the picture's edge. Somebody beside them is left out where that can be
 * done by moving aside or going a little closer, and otherwise not cut through the face. `roam`: how far the face wanders during the shot. `own`: a
 * camera of their own, so as much of the picture as the space takes.
 */
export function cropFor(box: FaceBox, w: number, h: number, aspect: number, o: { half?: boolean } & Omit<ShotView, 'face'> = {}): Crop {
  const share = o.half ? FACE_SHARE.half : FACE_SHARE.one
  const at = (closer: number, aside = false) => {
    let ch = o.own ? h : clamp(((box.h * h) / share) * closer, CLOSEST * h, h)
    let cw = ch * aspect
    // somebody who moves about needs room to
    const xs = [box, ...(o.roam ?? [])].map((b) => b.x * w)
    const need = Math.max(...xs) - Math.min(...xs) + box.w * w * 1.6
    if (cw < need) [cw, ch] = [need, need / aspect]
    if (cw > w) [cw, ch] = [w, w / aspect]
    if (ch > h) [cw, ch] = [h * aspect, h]
    const cx = (Math.max(...xs) + Math.min(...xs)) / 2
    let left = clamp(cx - cw / 2, 0, w - cw)
    if (aside)
      for (const f of o.others ?? []) {
        // hair and shoulders are wider than the face
        const room = f.w * w * 0.9
        if (f.x * w > cx) left = Math.min(left, f.x * w - room - cw)
        else left = Math.max(left, f.x * w + room)
      }
    left = clamp(left, 0, w - cw)
    const top = clamp(box.y * h - ch * FACE_AT, 0, h - ch)
    return { left, top, cw, ch, cx }
  }
  // part of somebody else's face at the edge: a bit closer, if that leaves them out
  const halves = (c: ReturnType<typeof at>) =>
    (o.others ?? []).some((f) => {
      const a = (f.x - f.w / 2) * w
      const b = (f.x + f.w / 2) * w
      const inX = Math.max(0, Math.min(b, c.left + c.cw) - Math.max(a, c.left))
      const inY = f.y * h > c.top && f.y * h < c.top + c.ch
      return inY && inX > 0 && inX < (b - a) * 0.98
    })
  let c = at(1)
  // only them: moved aside and then closer, as long as they stay near the middle
  const alone = (x: typeof c) => {
    const from = (x.cx - x.left) / x.cw
    return from > 0.38 && from < 0.62 && (o.others ?? []).every((f) => f.x * w + f.w * w * 0.85 < x.left || f.x * w - f.w * w * 0.85 > x.left + x.cw)
  }
  const only = o.others?.length ? [1, 0.9, 0.8, 0.7].map((k) => at(k, true)).find(alone) : undefined
  if (only) c = only
  else for (const k of [0.9, 0.8, 0.7]) {
    if (!halves(c)) break
    const closer = at(k)
    if (!halves(closer)) c = closer
  }
  return { left: r4(c.left / w), top: r4(c.top / h), right: r4(1 - (c.left + c.cw) / w), bottom: r4(1 - (c.top + c.ch) / h) }
}

/** How many times larger than in the recording a cropped picture is drawn, at most, filling `outH` pixels. */
export const enlarged = (crop: Crop | undefined, srcH: number, outH: number): number => outH / (Math.max(0.01, 1 - (crop?.top ?? 0) - (crop?.bottom ?? 0)) * srcH)

// ---------- on the timeline ----------

/** What a clip shows of a conversation: kept on it, so the framing can be changed, done again or taken off. */
export interface ShotMark {
  kind: TalkShot['kind']
  /** The conversation: the recording whose sound it is kept with. */
  of: string
  /** The people's ids. */
  who: string[]
  /** Their names then, for the clip to be read by: "Sam", "Sam and Ada", "Everyone". */
  label?: string
  /** The framing cut the clip here: it is joined up again when the framing goes. */
  cut?: boolean
  /** The second half of a split view (a silent piece on a track above). */
  half?: boolean
  /** How the clip was before, put back when the framing goes. */
  was?: Before
  /** Who it was framed around, so a frame of another shape can be framed too (ops setAspect, which hasn't the conversation). */
  view?: ShotView
}

/** Somebody in a shot's picture: their face, whoever is beside them, how far they wander, and whether the camera is theirs. */
export interface ShotView {
  face: FaceBox
  others?: FaceBox[]
  roam?: FaceBox[]
  own?: boolean
}

type MoveKeys = Pick<VideoItem['keyframes'], 'x' | 'y' | 'scale'>

/** What a framing changed on a clip. */
interface Before {
  crop?: Crop
  fit: 'contain' | 'cover'
  background?: VideoItem['background']
  x: number
  y: number
  scale: number
  /** Moves it took off, and the clip's length then (a clip trimmed or split since can't have them back). */
  moves?: { keys: MoveKeys; length: number }
  /** It shows another camera now: the one it showed, and how much later in that file the same moment is. */
  source?: { assetId: string; name?: string; shift: number }
}

/** The clip as it was before its framing. */
function putBack(it: VideoItem) {
  const was = it.shot?.was
  if (!was) return
  if (was.crop) it.crop = was.crop
  else delete it.crop
  if (was.background) it.background = was.background
  else delete it.background
  it.fit = was.fit
  it.transform = { ...it.transform, x: was.x, y: was.y, scale: was.scale }
  if (was.moves && near(was.moves.length, it.duration)) it.keyframes = { ...clone(was.moves.keys), ...it.keyframes }
  if (was.source) {
    it.assetId = was.source.assetId
    it.in = Math.max(0, r4(it.in + was.source.shift))
    if (was.source.name) it.name = was.source.name
    else delete it.name
  }
}

/** Takes moves off a clip: sideways ones, and with `still` its zooms too. They are kept to be put back. */
function flat(it: VideoItem, was: Before, still: boolean) {
  const keys: MoveKeys = {}
  for (const k of still ? (['x', 'y', 'scale'] as const) : (['x'] as const)) {
    if (it.keyframes[k]?.length) keys[k] = it.keyframes[k]
    delete it.keyframes[k]
  }
  if (Object.keys(keys).length) was.moves = { keys, length: it.duration }
  it.transform = { ...it.transform, x: 0, ...(still ? { y: 0, scale: 1 } : {}) }
}

export interface ConversationOptions {
  exchange?: ExchangeView
  pace?: ShotPace
}

/** A conversation's cameras: those it was recorded with, or the one recording. */
export const camerasOf = (c: Conversation, recording: string): ConversationCamera[] => (c.cameras?.length ? c.cameras : [{ assetId: recording, name: '', offset: 0 }])

/** A moment of the conversation (seconds into its sound), in a camera's own file; and the other way. */
export const cameraTime = (cam: ConversationCamera, t: number): number => (t - cam.offset) / (1 + (cam.drift ?? 0))
export const soundTime = (cam: ConversationCamera, t: number): number => t * (1 + (cam.drift ?? 0)) + cam.offset

const seatCamera = (s: Seat, recording: string) => s.camera ?? recording

/** The camera with everybody in it: the one with the most people (two at least). Nothing when each has their own. */
export function wideCamera(c: Conversation, recording: string): ConversationCamera | undefined {
  const cams = camerasOf(c, recording)
  if (cams.length === 1) return cams[0]
  const n = (cam: ConversationCamera) => c.seats.filter((s) => seatCamera(s, recording) === cam.assetId).length
  const best = cams.reduce((a, b) => (n(b) > n(a) ? b : a))
  return n(best) >= 2 ? best : undefined
}

/** The space a shot fills on the canvas: all of it, or a half (side by side in a wide frame, stacked in a tall one). */
export function halvesOf(width: number, height: number): Array<{ w: number; h: number; x: number; y: number }> {
  return width >= height
    ? [
        { w: width / 2, h: height, x: -width / 4, y: 0 },
        { w: width / 2, h: height, x: width / 4, y: 0 },
      ]
    : [
        { w: width, h: height / 2, x: 0, y: -height / 4 },
        { w: width, h: height / 2, x: 0, y: height / 4 },
      ]
}

/** Everything a clip needs to show somebody. */
interface Stage {
  p: Project
  recording: string
  c: Conversation
}

interface View {
  asset: Asset
  cam: ConversationCamera
  seat: Seat
  others: Seat[]
}

/** Where `who` (a person's id) is seen over a stretch of the conversation; nothing when no camera has them then. */
function viewOf({ p, recording, c }: Stage, who: string, a: number, b: number): View | undefined {
  const seat = c.seats.find((s) => s.id === c.people.find((x) => x.id === who)?.seat)
  const cam = seat && camerasOf(c, recording).find((x) => x.assetId === seatCamera(seat, recording))
  const asset = cam && p.assets[cam.assetId]
  if (!seat || !cam || !asset || !covers(cam, asset, a, b)) return undefined
  return { asset, cam, seat, others: c.seats.filter((s) => s.id !== seat.id && seatCamera(s, recording) === cam.assetId) }
}

const covers = (cam: ConversationCamera, asset: Asset, a: number, b: number) => cameraTime(cam, a) > -0.05 && cameraTime(cam, b) < (asset.duration ?? Infinity) + 0.05

/** What `view` is framed around over the conversation's seconds a..b. Somebody with a camera of their own is already framed the way they wanted. */
function lookAt(view: View, a: number, b: number): ShotView {
  const [ca, cb] = [cameraTime(view.cam, a), cameraTime(view.cam, b)]
  const t = (ca + cb) / 2
  const roam = (view.seat.path ?? []).length ? [seatBox(view.seat, ca), ...(view.seat.path ?? []).filter((p) => p.t > ca && p.t < cb)].sort((p, q) => p.x - q.x) : []
  return {
    face: plain(seatBox(view.seat, t)),
    ...(view.others.length ? { others: view.others.map((s) => plain(seatBox(s, t))) } : {}),
    // how far to each side is all that counts
    ...(roam.length ? { roam: [...new Set([roam[0], roam[roam.length - 1]])].map(plain) } : {}),
    ...(!view.others.length && view.seat.camera ? { own: true } : {}),
  }
}

const plain = (f: FaceBox): FaceBox => ({ x: r4(f.x), y: r4(f.y), w: r4(f.w), h: r4(f.h) })

/** The crop that shows it in a space. */
const cropOf = (v: ShotView, asset: Asset | undefined, space: { w: number; h: number }, half = false): Crop => cropFor(v.face, asset?.width || 1920, asset?.height || 1080, space.w / space.h, { ...v, half })

/** A recording much wider than the frame shows whole, over a blur of itself. */
const overBlur = (asset: Asset | undefined, width: number, height: number) => (asset?.width || width) / (asset?.height || height) > (width / height) * 1.25

/**
 * The shots of a project whose frame was `from` and is another shape now: each framed again for it, the halves of a
 * split view stacked or side by side. A shot cropped or moved by hand since stays as it was put.
 */
export function reshapeShots(p: Project, from: { width: number; height: number }) {
  const near4 = (a: number | undefined, b: number | undefined) => Math.abs((a ?? 0) - (b ?? 0)) < 0.002
  const same = (a: Crop | undefined, b: Crop | undefined) => near4(a?.left, b?.left) && near4(a?.top, b?.top) && near4(a?.right, b?.right) && near4(a?.bottom, b?.bottom)
  const [sx, sy] = [p.width / from.width, p.height / from.height]
  const [old, now] = [halvesOf(from.width, from.height), halvesOf(p.width, p.height)]
  for (const t of p.tracks)
    for (const it of t.items) {
      if (it.type !== 'video' || !it.shot) continue
      const { was, view, kind, half } = it.shot
      if (was) {
        was.x = round(was.x * sx, 2)
        was.y = round(was.y * sy, 2)
        for (const [k, s] of [['x', sx], ['y', sy]] as const) if (was.moves?.keys[k]) was.moves.keys[k] = was.moves.keys[k].map((f) => ({ ...f, value: round(f.value * s, 2) }))
      }
      const asset = p.assets[it.assetId]
      if (kind === 'wide') {
        if (!was || was.crop || it.crop) continue
        const [before, after] = [overBlur(asset, from.width, from.height), overBlur(asset, p.width, p.height)]
        if (before === after || it.fit !== (before ? 'contain' : was.fit)) continue
        it.fit = after ? 'contain' : was.fit
        if (after) it.background = { type: 'blur', amount: 40 }
        else if (was.background) it.background = was.background
        else delete it.background
      } else if (!view) continue
      else if (kind === 'one') {
        if (same(it.crop, cropOf(view, asset, { w: from.width, h: from.height }))) it.crop = cropOf(view, asset, { w: p.width, h: p.height })
      } else {
        const i = half ? 1 : 0
        const put = Math.abs(it.transform.x - old[i].x * sx) < 1 && Math.abs(it.transform.y - old[i].y * sy) < 1
        if (!put || !same(it.crop, cropOf(view, asset, old[i], true))) continue
        it.crop = cropOf(view, asset, now[i], true)
        it.transform = { ...it.transform, x: now[i].x, y: now[i].y }
      }
    }
}

/** The clips a framing can be put on: pieces of the conversation's cameras on an unlocked track, playing forwards. */
export function conversationPieces(p: Project, recording: string, c?: Conversation): VideoItem[] {
  const cams = new Set(c ? camerasOf(c, recording).map((x) => x.assetId) : [recording])
  return p.tracks
    .filter((t) => !t.locked)
    .flatMap((t) => t.items)
    .filter((i): i is VideoItem => i.type === 'video' && cams.has(i.assetId) && i.freezeAt === undefined && !i.reverse && !i.locked && !i.shot?.half)
    .sort((a, b) => a.start - b.start)
}

/** Whether somebody who talks can be framed: they are in the picture, and it doesn't cut between people already. */
export const canFrame = (c: Conversation | null | undefined): c is Conversation => !!c && !c.edited && c.people.some((x) => c.seats.some((s) => s.id === x.seat))

/** Whether a conversation in this project is framed now. */
export const isFramed = (p: Project, recording: string, c?: Conversation): boolean => conversationPieces(p, recording, c).some((i) => i.shot)

/** The stretch of the conversation a clip plays (seconds into its sound). */
function stretch({ recording, c }: Stage, it: VideoItem): { a: number; b: number } {
  const cam = camerasOf(c, recording).find((x) => x.assetId === it.assetId)!
  return { a: soundTime(cam, clipSourceAt(it, 0)), b: soundTime(cam, clipSourceAt(it, it.duration)) }
}

/** The clip showing the same moment on another camera. */
function cutTo(it: VideoItem, view: Pick<View, 'asset' | 'cam'>, a: number, was?: Before) {
  if (it.assetId === view.asset.id) return
  const at = Math.max(0, r4(cameraTime(view.cam, a)))
  if (was) was.source = { assetId: it.assetId, ...(it.name ? { name: it.name } : {}), shift: r4(it.in - at) }
  it.assetId = view.asset.id
  it.in = at
}

const labelOf = (c: Conversation, kind: TalkShot['kind'], who: string[]) =>
  kind === 'wide'
    ? 'Everyone'
    : who
        .map((w) => c.people.find((x) => x.id === w)?.name)
        .filter(Boolean)
        .join(' and ')

/** A shot put on one clip: its camera and crop, and the other half of a split view as a linked silent clip for the track above. */
function dress(s: Stage, it: VideoItem, kind: TalkShot['kind'], who: string[]): VideoItem | null {
  // from how it was, so a shot changed twice doesn't carry the first one over
  putBack(it)
  const { p } = s
  const was: Before = { ...(it.crop ? { crop: it.crop } : {}), fit: it.fit, ...(it.background ? { background: it.background } : {}), x: it.transform.x, y: it.transform.y, scale: it.transform.scale }
  const mark = (k: TalkShot['kind'], ids: string[], view?: ShotView): ShotMark => ({ kind: k, of: s.recording, who: ids, label: labelOf(s.c, k, ids), ...(it.shot?.cut ? { cut: true } : {}), was, ...(view ? { view } : {}) })
  const { a, b } = stretch(s, it)
  const views = who.map((w) => viewOf(s, w, a, b)).filter((v): v is View => !!v)
  // half of a split view that isn't there leaves the other person
  const k = kind === 'split' && views.length === 1 ? 'one' : kind
  const shown = kind === 'split' && views.length === 1 ? who.filter((w) => viewOf(s, w, a, b)) : who
  if (k === 'wide' || !views.length) {
    const cam = wideCamera(s.c, s.recording)
    const asset = cam && p.assets[cam.assetId]
    if (cam && asset && covers(cam, asset, a, b)) cutTo(it, { asset, cam }, a, was)
    // a wide recording in a tall frame: all of it, over a blur of itself
    if (overBlur(p.assets[it.assetId], p.width, p.height) && !was.crop) {
      it.fit = 'contain'
      it.background = { type: 'blur', amount: 40 }
      flat(it, was, true)
    }
    it.shot = mark('wide', [])
    return null
  }
  if (k === 'one') {
    cutTo(it, views[0], a, was)
    const look = lookAt(views[0], a, b)
    it.crop = cropOf(look, views[0].asset, { w: p.width, h: p.height })
    it.fit = 'cover'
    // a zoom stays (it is around the face, which is where the crop puts it); a sideways camera doesn't
    flat(it, was, false)
    it.shot = mark('one', shown, look)
    return null
  }
  const [one, two] = halvesOf(p.width, p.height)
  cutTo(it, views[0], a, was)
  const [left, right] = views.map((v) => lookAt(v, a, b))
  it.crop = cropOf(left, views[0].asset, one, true)
  it.fit = 'contain'
  flat(it, was, true)
  it.transform = { ...it.transform, x: one.x, y: one.y }
  it.shot = mark('split', who, left)
  it.linkId ??= uid('l')
  const other: VideoItem = { ...clone(it), id: uid('v'), name: s.c.people.find((x) => x.id === who[1])?.name ?? 'Split view', muted: true }
  cutTo(other, views[1], a)
  other.crop = cropOf(right, views[1].asset, two, true)
  other.transform = { ...it.transform, x: two.x, y: two.y }
  other.shot = { kind: 'split', of: s.recording, who, half: true, view: right }
  return other
}

/** The tracks a split view's other halves are on are named this. */
export const SPLIT_TRACK = 'Split view'

/** Puts the other halves on one track just above the conversation's. */
function addHalves(p: Project, above: Track, halves: VideoItem[]) {
  if (!halves.length) return
  const had = p.tracks.find((t) => t.name === SPLIT_TRACK && t.kind === 'overlay' && !t.locked)
  const track = had ?? createTrack('overlay', { name: SPLIT_TRACK })
  if (!had) p.tracks.splice(p.tracks.indexOf(above) + 1, 0, track)
  track.items = [...track.items, ...halves].sort((a, b) => a.start - b.start)
}

/** Pieces shorter than this (seconds) aren't cut off a clip: the shot starts with the clip instead. */
const SLIVER = 0.5

export interface FramedResult {
  project: Project
  /** Clips of each kind. */
  shots: { one: number; split: number; wide: number }
  /** The most a picture is enlarged past its own size (1: not at all). */
  closest: number
}

/**
 * A conversation framed: each piece of it on the timeline is cut where the shot changes, and shows the person talking,
 * two side by side, or everyone, from whichever camera has them. A framing already there is done again. What is heard
 * isn't touched (with several cameras the sound is on a track of its own, so the picture can change under it).
 */
export function frameConversation(p0: Project, recording: string, c: Conversation, o: ConversationOptions = {}): FramedResult {
  const none: FramedResult = { project: p0, shots: { one: 0, split: 0, wide: 0 }, closest: 1 }
  const sound = p0.assets[recording]
  const seatOf = (who: number) => c.seats.find((s) => s.id === c.people[who]?.seat)
  const seen = (who: number) => !!seatOf(who)
  if (!sound || !c.people.some((_, i) => seen(i)) || !conversationPieces(p0, recording, c).length) return none
  let p = isFramed(p0, recording, c) ? unframeConversation(p0, recording, c) : clone(p0)
  const cams = camerasOf(c, recording)
  if (cams.length > 1) for (const it of conversationPieces(p, recording, c)) if (it.assetId === recording && !it.muted) p = separateAudio(p, it.id)
  const heard = turnsOfTranscript(sound.transcript, c.people)
  const turns = heard.length ? heard : c.turns
  const place = (who: number) => {
    const s = seatOf(who)!
    return cams.findIndex((x) => x.assetId === seatCamera(s, recording)) + s.box.x
  }
  const order = c.people.map((_, i) => i).filter(seen).sort((a, b) => place(a) - place(b))
  const cam = wideCamera(c, recording)
  const everyone = cam && p.assets[cam.assetId]
  // two people in a wide recording show better one above the other in a tall frame than as a thin strip
  const strip = !!everyone && (everyone.width || 16) / (everyone.height || 9) > (p.width / p.height) * 1.25
  const wide = !!cam && (!strip || order.length > 2)
  const all = planShots(turns, { start: 0, end: sound.duration ?? Math.max(...turns.map((t) => t.end)) + 1, seen, order, wide, ...o })
  // cut the pieces where the shots change
  for (const id of conversationPieces(p, recording, c).map((i) => i.id)) {
    let cur = id
    for (const s of all.slice(1)) {
      const it = findItem(p, cur)!.item as VideoItem
      const at = cameraTime(cams.find((x) => x.assetId === it.assetId)!, s.start)
      const { start, end } = sourceRange(it)
      if (at <= start + SLIVER || at >= end - SLIVER) continue
      const local = clipLocalAt(it, at)
      if (local < SLIVER / 2 || local > it.duration - SLIVER / 2) continue
      const r = splitItem(p, cur, it.start + local)
      if (!r.rightId) continue
      p = r.project
      const right = findItem(p, r.rightId)!.item as VideoItem
      right.shot = { kind: 'wide', of: recording, who: [], cut: true }
      cur = r.rightId
    }
  }
  const stage: Stage = { p, recording, c }
  const count = { one: 0, split: 0, wide: 0 }
  let closest = 1
  const pieces = new Set(conversationPieces(p, recording, c))
  const halves = new Map<Track, VideoItem[]>()
  for (const track of p.tracks)
    for (const it of track.items) {
      if (it.type !== 'video' || !pieces.has(it)) continue
      const { a, b } = stretch(stage, it)
      const shot = all.reduce((x, y) => (Math.min(b, y.end) - Math.max(a, y.start) > Math.min(b, x.end) - Math.max(a, x.start) ? y : x))
      const half = dress(stage, it, shot.kind, shot.who.map((w) => c.people[w].id))
      count[it.shot!.kind]++
      if (it.shot!.kind !== 'wide') closest = Math.max(closest, enlarged(it.crop, p.assets[it.assetId]?.height || 1080, p.height / (half && p.height > p.width ? 2 : 1)))
      if (half) halves.set(track, [...(halves.get(track) ?? []), half])
    }
  for (const [track, hs] of halves) addHalves(p, track, hs)
  p.updatedAt = Date.now()
  return { project: p, shots: count, closest: Math.round(closest * 10) / 10 }
}

/** One clip's shot changed by hand: somebody, two people, or everyone. */
export function setShot(p0: Project, itemId: string, recording: string, c: Conversation, kind: TalkShot['kind'], who: string[]): Project {
  const p = clone(p0)
  const it = conversationPieces(p, recording, c).find((x) => x.id === itemId)
  if (!it) return p0
  dropHalf(p, it)
  const half = dress({ p, recording, c }, it, kind, who)
  if (half) addHalves(p, findItem(p, itemId)!.track, [half])
  p.updatedAt = Date.now()
  return p
}

/** Takes the other half of a split view off (and the link it was held by, when nothing else shares it). */
function dropHalf(p: Project, it: VideoItem) {
  if (!it.linkId) return
  for (const t of p.tracks) t.items = t.items.filter((x) => !(x.type === 'video' && x.shot?.half && x.linkId === it.linkId))
  p.tracks = p.tracks.filter((t) => t.items.length || t.name !== SPLIT_TRACK)
  if (!p.tracks.some((t) => t.items.some((x) => x !== it && x.linkId === it.linkId))) delete it.linkId
}

/** The framing taken off: every clip as it was, the cuts it made joined up again (where nothing was changed since). */
export function unframeConversation(p0: Project, recording: string, c?: Conversation): Project {
  const p = clone(p0)
  const framedNow = new Set(conversationPieces(p, recording, c).filter((i) => i.shot))
  for (const it of framedNow) {
    dropHalf(p, it)
    putBack(it)
  }
  for (const track of p.tracks)
    for (let i = track.items.length - 1; i > 0; i--) {
      const b = track.items[i]
      const a = track.items[i - 1]
      if (b.type === 'video' && framedNow.has(b) && b.shot?.cut && a.type === 'video') joinPieces(p, track, a, b)
    }
  for (const it of framedNow) delete it.shot
  p.updatedAt = Date.now()
  return p
}

/**
 * A new conversation on an empty timeline: the sound on a track of its own, and a picture over it (the camera with
 * everybody, or the one that ran longest) linked to it, ready to be framed.
 */
export function layConversation(p0: Project, recording: string, c: Conversation): Project {
  const p = clone(p0)
  const sound = p.assets[recording]
  const main = p.tracks.find((t) => t.main)
  if (!sound || !main) return p0
  const len = (x: ConversationCamera) => Math.min(sound.duration ?? 0, soundTime(x, p.assets[x.assetId]?.duration ?? 0)) - Math.max(0, x.offset)
  const cams = camerasOf(c, recording).filter((x) => p.assets[x.assetId]?.kind === 'video' && len(x) > 1)
  if (!cams.length) return p0
  const all = wideCamera(c, recording)
  const longest = cams.reduce((a, b) => (len(b) > len(a) + 0.5 ? b : a))
  const base = all && cams.includes(all) && len(all) > len(longest) * 0.95 ? all : longest
  const from = Math.max(0, base.offset)
  const duration = r4(len(base))
  const linkId = uid('l')
  main.items = [createVideoItem(p.assets[base.assetId], 0, { in: Math.max(0, r4(cameraTime(base, from))), duration, muted: true, linkId, fit: 'contain' })]
  const track = createTrack('audio', { name: 'Conversation' })
  track.items = [createAudioItem(sound, 0, { in: r4(from), duration, linkId })]
  p.tracks.push(track)
  p.updatedAt = Date.now()
  return p
}

const near = (a: number, b: number) => Math.abs(a - b) < 0.002

/** `b` put back on the end of `a`, when it still carries straight on from it. Linked sound is joined the same way. */
function joinPieces(p: Project, track: Track, a: VideoItem, b: VideoItem): boolean {
  if (!near(itemEnd(a), b.start) || !continues(a, b) || a.transitionOut) return false
  const partners = (it: Item) => (it.linkId ? p.tracks.flatMap((t) => t.items.filter((x) => x !== it && x.linkId === it.linkId).map((x) => ({ t, x }))) : [])
  const pa = partners(a)
  const pb = partners(b)
  // sound cut with the picture: each piece must carry on too, or the picture stays cut where the sound is
  const pairs = pb.map(({ t, x }) => ({ t, x, left: pa.find((l) => l.t === t && l.x.type === x.type && near(itemEnd(l.x), x.start) && continues(l.x, x)) }))
  if (pairs.length !== pa.length || pairs.some((q) => !q.left)) return false
  extend(a, b)
  track.items.splice(track.items.indexOf(b), 1)
  for (const { t, x, left } of pairs) {
    extend(left!.x, x)
    t.items.splice(t.items.indexOf(x), 1)
  }
  return true
}

/** Whether `b` is the rest of `a`: the same file, speed and level, the next moment of it. */
function continues(a: Item, b: Item): boolean {
  if ((a.type !== 'video' && a.type !== 'audio') || a.type !== b.type) return false
  return a.assetId === b.assetId && a.speed === b.speed && a.volume === b.volume && !!a.muted === !!b.muted && !a.speedRamp && !b.speedRamp && near(clipSourceAt(a, a.duration), clipSourceAt(b, 0))
}

function extend(a: Item, b: Item) {
  const len = a.duration
  a.duration = r4(a.duration + b.duration)
  if ((a.type !== 'video' && a.type !== 'audio') || a.type !== b.type) return
  a.fadeOut = b.fadeOut
  for (const k of Object.keys(b.keyframes) as Array<keyof typeof b.keyframes>) {
    const later = (b.keyframes[k] ?? []).map((x) => ({ ...x, t: r4(x.t + len) })).filter((x) => x.t > len + 1e-3 || !(a.keyframes[k] ?? []).some((y) => near(y.t, x.t)))
    a.keyframes[k] = [...(a.keyframes[k] ?? []), ...later].sort((x, y) => x.t - y.t)
  }
  if (a.type === 'video' && b.type === 'video') {
    if (b.animations.out) a.animations = { ...a.animations, out: b.animations.out }
    if (b.transitionOut) a.transitionOut = b.transitionOut
    if (a.phase && a.phase.offset === 0 && near(a.phase.length, a.duration)) delete a.phase
  }
}
