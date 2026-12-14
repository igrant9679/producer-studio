// Review and approve (roadmap step 18): a share link can ask for a decision. Whoever has the link leaves notes at
// moments and answers Approve or Ask for changes, with a name and no account; the notes are a list in the editor, and an
// agent can work through them. Types shared by the server and the web app, and the pure rules both use.
//
// Routes (server: routes/share.ts, routes/collab.ts):
// POST   /api/share/:token/decision  NewDecision   -> SharedReview   (public; only a link that asks for approval)
// GET    /api/projects/:id/review                  -> {review: ProjectReview | null}  (viewer)
// POST   /api/projects/:id/review/again {exportId?} -> {review}  (editor: the links that ask now show the new export)
// PATCH  /api/share/:token  {askApproval?, exportId?}  (collab.ts ShareLinkSettings; `exportId` shows another export
//                                                    of the project at the same link: "look again")
// Live update on the workspace stream: `review` (ReviewEvent).
import type { ReviewComment } from './collab'
import { clipSourceAt } from './speed'
import type { Item, Project } from './types'

export type ReviewVerdict = 'approved' | 'changes'
export type ReviewState = 'waiting' | ReviewVerdict

export const DECISION_NOTE_MAX = 2000

export interface NewDecision {
  verdict: ReviewVerdict
  /** The name they typed: nobody checks it, like a comment's. */
  name: string
  /** With Ask for changes: what should change (it joins the notes, without a time). With Approve: a word to the team. */
  note?: string
  /** SharedPage.video: what they were watching. The link may show a newer version by now, and that isn't what this is about. */
  video?: string
}

export interface ReviewDecision {
  id: string
  exportId: string
  verdict: ReviewVerdict
  name: string
  note?: string
  at: number
}

/** What the share page shows of the decisions so far on this link: who answered what, without their words to the team. */
export interface SharedReview {
  state: ReviewState
  people: Array<{ name: string; verdict: ReviewVerdict; at: number }>
}

/** Where a project's review stands: the newest export somebody was asked about (or answered on). */
export interface ProjectReview extends Pick<SharedReview, 'state'> {
  exportId: string
  exportName: string
  people: ReviewDecision[]
  /** The links that ask about this export and still work. */
  links: Array<{ token: string; url: string }>
  /** A later video export of the project, not yet shown to them. */
  newer?: { exportId: string; name: string; at: number }
  /** The project was changed after that export was made. */
  edited: boolean
}

/** A project's review in a list: its chip. */
export interface ReviewBadge {
  state: ReviewState
  by: string[]
  /** The answer is about an older version than there is now. */
  stale: boolean
}

/** The `review` live update. With `decision`, somebody just answered: `to` are the people to tell wherever they are. */
export interface ReviewEvent {
  projectId: string
  projectName: string
  review: ProjectReview | null
  decision?: ReviewDecision
  to?: string[]
}

const personKey = (name: string) => name.trim().replace(/\s+/g, ' ').toLocaleLowerCase()

/** Names are all there is to tell people apart by: the same one, whatever its capitals and spaces, is one person. */
export const samePerson = (a: string, b: string) => personKey(a) === personKey(b)

/** The answer that counts for each person: their last one. Oldest first. */
export function standing<T extends Pick<ReviewDecision, 'name' | 'at'>>(decisions: T[]): T[] {
  const last = new Map<string, T>()
  for (const d of [...decisions].sort((a, b) => a.at - b.at)) {
    const k = personKey(d.name)
    last.delete(k)
    last.set(k, d)
  }
  return [...last.values()]
}

/** One person asking for changes outweighs any number of approvals. */
export function reviewState(decisions: Array<Pick<ReviewDecision, 'name' | 'at' | 'verdict'>>): ReviewState {
  const now = standing(decisions)
  if (!now.length) return 'waiting'
  return now.some((d) => d.verdict === 'changes') ? 'changes' : 'approved'
}

/** "Carla", "Carla and Bo", "Carla, Bo and 2 others". */
export function peopleLine(names: string[]): string {
  if (names.length <= 2) return names.join(' and ')
  if (names.length === 3) return `${names[0]}, ${names[1]} and ${names[2]}`
  return `${names[0]}, ${names[1]} and ${names.length - 2} others`
}

/** Who the state is about: those who asked for changes, or everybody who approved. */
export const decidedBy = (r: Pick<ProjectReview, 'state' | 'people'>): string[] => r.people.filter((d) => d.verdict === r.state).map((d) => d.name)

/** One line for the editor, a notice and an agent: "Carla asked for changes on “Cut 2”". */
export function reviewLine(r: Pick<ProjectReview, 'state' | 'people' | 'exportName'>): string {
  const who = peopleLine(decidedBy(r))
  if (r.state === 'approved') return `${who} approved “${r.exportName}”`
  if (r.state === 'changes') return `${who} asked for changes on “${r.exportName}”`
  return `Waiting for an answer on “${r.exportName}”`
}

export const reviewBadge = (r: ProjectReview): ReviewBadge => ({ state: r.state, by: decidedBy(r), stale: r.state !== 'waiting' && (r.edited || !!r.newer) })

/** The card's words. An approval of an older version says so: what is there now hasn't been approved. */
export function badgeText(b: ReviewBadge): string {
  if (b.state === 'waiting') return 'In review'
  if (b.state === 'changes') return 'Changes asked for'
  return b.stale ? 'Earlier version approved' : 'Approved'
}

// ---------------- notes that follow the edit ----------------
// A note is left at a time in a video. The next cut moves everything after it, so a list worked through from the top
// would point at the wrong moments from its second line on. Each note therefore also keeps what was on screen then: the
// clip and the moment inside it. Wherever that moment is now, the note is; when it was cut out, the note says so.

/** One item on a timeline, as far as times go. */
export interface TimePiece {
  item: string
  asset?: string
  start: number
  duration: number
  /** Seconds into the clip at the item's start and end (end before start when it plays backwards). */
  from: number
  to: number
  main?: boolean
}

export interface NoteAnchor {
  item: string
  asset?: string
  /** Seconds into the clip. */
  src: number
  /** Seconds into the item. */
  offset: number
  main?: boolean
}

const EDGE = 0.04

function pieceOf(it: Item, main: boolean): TimePiece {
  const base = { item: it.id, start: it.start, duration: it.duration, ...(main ? { main } : {}) }
  if (it.type === 'video' || it.type === 'audio') return { ...base, asset: it.assetId, from: clipSourceAt(it, 0), to: clipSourceAt(it, it.duration) }
  // a picture or a title has no time of its own: where this piece sits in the one it was split from stands in for it
  const off = ('phase' in it && it.phase?.offset) || 0
  return { ...base, ...('assetId' in it && typeof it.assetId === 'string' ? { asset: it.assetId } : {}), from: off, to: off + it.duration }
}

/** Every item that could be what a note is about: the main track first, then the picture over it, then sound. */
export function timePieces(p: Project): TimePiece[] {
  const rank = (t: Project['tracks'][number]) => (t.main ? 0 : t.kind === 'audio' ? 2 : 1)
  return p.tracks
    .filter((t) => t.kind !== 'caption')
    .sort((a, b) => rank(a) - rank(b))
    .flatMap((t) => t.items.filter((it) => it.duration > 0).map((it) => pieceOf(it, !!t.main)))
}

const srcIn = (p: TimePiece, offset: number) => p.from + (p.to - p.from) * (offset / p.duration)
const within = (x: number, lo: number, hi: number) => x >= lo - EDGE && x <= hi + EDGE
const clampTo = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x))

/** What is at `t`: the main track's item, else the first one there. Nothing there: undefined (the note keeps its time). */
export function anchorAt(pieces: TimePiece[], t: number): NoteAnchor | undefined {
  // the video's very last moment belongs to the item that ends there
  const hit = pieces.find((p) => t >= p.start - 1e-6 && t < p.start + p.duration - 1e-6) ?? pieces.find((p) => within(t, p.start, p.start + p.duration))
  if (!hit) return undefined
  const offset = clampTo(t - hit.start, 0, hit.duration)
  return { item: hit.item, ...(hit.asset ? { asset: hit.asset } : {}), src: srcIn(hit, offset), offset, ...(hit.main ? { main: true } : {}) }
}

/** Where an anchored moment is now. `cut`: it isn't in the video any more, and `at` is the join where it was. */
export function placeAnchor(pieces: TimePiece[], a: NoteAnchor, at: number): { at: number; cut?: boolean } {
  const end = pieces.reduce((m, p) => Math.max(m, p.start + p.duration), 0)
  const same = a.asset ? pieces.filter((p) => p.asset === a.asset) : []
  if (!same.length) {
    // the clip was swapped for another in the same place, or it is a title: the item itself
    const own = pieces.find((p) => p.item === a.item)
    return own ? { at: own.start + Math.min(a.offset, own.duration) } : { at: clampTo(at, 0, end), cut: true }
  }
  const timeIn = (p: TimePiece) => (Math.abs(p.to - p.from) < 1e-6 ? p.start + Math.min(a.offset, p.duration) : p.start + clampTo((a.src - p.from) / (p.to - p.from), 0, 1) * p.duration)
  const holds = same.filter((p) => within(a.src, Math.min(p.from, p.to), Math.max(p.from, p.to)))
  if (holds.length) {
    // the clip can be there more than once (a cutaway of the same recording): its own item, its own kind of track, the nearest
    const far = (p: TimePiece) => [p.item === a.item ? 0 : 1, !!p.main === !!a.main ? 0 : 1, Math.abs(timeIn(p) - at)]
    const best = holds.sort((x, y) => far(x).reduce((d, v, i) => d || v - far(y)[i], 0))[0]
    return { at: timeIn(best) }
  }
  const gap = (p: TimePiece) => Math.min(Math.abs(a.src - p.from), Math.abs(a.src - p.to)) + (!!p.main === !!a.main ? 0 : 1e6)
  return { at: timeIn(same.sort((x, y) => gap(x) - gap(y))[0]), cut: true }
}

/** Comments at where their moments are on this timeline. One without an anchor (made before step 18) keeps its time. */
export function placeNotes<T extends Pick<ReviewComment, 'at' | 'anchor' | 'cut'>>(list: T[], pieces: TimePiece[]): T[] {
  return list.map((c) => (c.at === undefined || !c.anchor ? c : { ...c, cut: undefined, ...placeAnchor(pieces, c.anchor, c.at) }))
}

// ---------------- the list ----------------

/** Threads done and left, for "2 of 5 done". */
export function notesProgress(list: Array<Pick<ReviewComment, 'parentId' | 'resolved'>>): { total: number; done: number; left: number } {
  const roots = list.filter((c) => !c.parentId)
  const done = roots.filter((c) => c.resolved).length
  return { total: roots.length, done, left: roots.length - done }
}

const mmss = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`

/**
 * The open notes as a request for the editor's assistant, the last moment first (a cut moves everything after it).
 * Shown in the box for the person to read and send; nothing is sent by itself.
 */
export function notesRequest(open: Array<Pick<ReviewComment, 'at' | 'cut' | 'body'> & { replies?: Array<Pick<ReviewComment, 'body'>> }>, max = 20): string {
  const list = [...open].filter((n) => !n.cut).sort((a, b) => (b.at ?? -1) - (a.at ?? -1)).slice(0, max)
  const line = (n: (typeof list)[number]) => `- ${n.at === undefined ? 'The whole video' : `At ${mmss(n.at)}`}: “${[n.body, ...(n.replies ?? []).map((r) => r.body)].join(' / ').replace(/\s+/g, ' ').slice(0, 400)}”`
  return `These are review notes on this video. Make the changes they ask for, the last one first, and tell me which ones you couldn’t do:\n${list.map(line).join('\n')}`
}
