// Find it in your footage (roadmap step 17): a space's uploads searched by what their shots show, beside what is said in
// them. The server looks at each clip once (services/footage-index.ts) and keeps what it saw as numbers only it can
// compare; what reaches a screen is a moment: a clip, when in it, and why it matched. Pure rules shared by both sides.
import type { AssetRecord } from './api'
import type { Id, Project } from './types'

/** Why a moment matched: what the picture shows, what is said, or the clip's name. */
export type FootageWhy = 'seen' | 'said' | 'named'

/** One moment of a space's footage that matches a search. */
export interface FootageMoment {
  asset: AssetRecord
  /** Seconds into the clip where it starts (0 for a picture). */
  at: number
  /** Where that shot, or that line, ends. */
  end: number
  why: FootageWhy
  /** The words around it, when it is what is said. */
  snippet?: string
}

/** How much of a space's footage the search can see. */
export interface FootageStatus {
  /** This server can look at pictures (its model is installed). Without it, words and names are still searched. */
  sees: boolean
  /** Clips and pictures looked at, and the ones still waiting. */
  looked: number
  waiting: number
  /** Clips with sound nobody has transcribed: what is said in them can't be found. Their ids, newest first (some). */
  unheard: number
  unheardIds: string[]
}

/** GET /api/footage/search?workspaceId=&q=&limit= */
export interface FootageSearch extends FootageStatus {
  q: string
  moments: FootageMoment[]
}

/** The longest search looked for in pictures. */
export const FOOTAGE_QUERY_MAX = 200

/**
 * A search as the picture model is asked it. It knows what things look like, not who anyone is, so "me" is a person
 * ("me outdoors" finds people outdoors, whoever they are), and the words around what is wanted are dropped.
 */
export function footageQuery(q: string): string {
  return q
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, FOOTAGE_QUERY_MAX)
    .replace(/[’]/g, "'")
    .replace(/^(?:please\s+)?(?:find|show me|show|search for|look for|get me)\s+(?=\S)/i, '')
    .replace(/^(?:(?:a|the|some|any|all)\s+)?(?:shots?|clips?|footage|videos?|pictures?|photos?|moments?)\s+(?:of|with|showing|where)\s+(?=\S)/i, '')
    .replace(/\b(?:me and my|my)\b/gi, (m) => (/^me/i.test(m) ? 'a person and a' : 'a'))
    .replace(/\b(?:i'm|i am)\b/gi, 'a person is')
    .replace(/\b(?:me|myself|i)\b/gi, 'a person')
    .replace(/\b(?:us|we)\b/gi, 'people')
    .replace(/[?!.]+$/, '')
    .trim()
}

/** A stretch of a clip that looks the same throughout, and how well it matches a search. */
export interface ScoredSpan {
  from: number
  to: number
  score: number
}

/** A run of matching stretches: one moment, with the best of it. */
export interface ScoredRun extends ScoredSpan {
  /** Where its best stretch is. */
  best: { from: number; to: number }
  /** Its stretches that match on their own, the best first: the different shots in it. */
  shots: ScoredSpan[]
}

/** A stretch beside a match still belongs to it at this share of the cut-off (a camera moving off and back). */
export const KEEP_SHARE = 0.85

/**
 * The moments in one clip's stretches that match: neighbours joined (with no more than `gap` seconds unseen between
 * them), a moment needing at least one stretch at the cut-off. Best first.
 */
export function matchingRuns(spans: ScoredSpan[], cut: number, gap = 4): ScoredRun[] {
  const out: ScoredRun[] = []
  let run: ScoredSpan[] = []
  const close = () => {
    const best = run.reduce<ScoredSpan | undefined>((m, s) => (!m || s.score > m.score ? s : m), undefined)
    if (best && best.score >= cut) out.push({ from: run[0].from, to: run[run.length - 1].to, score: best.score, best: { from: best.from, to: best.to }, shots: run.filter((s) => s.score >= cut).sort((a, b) => b.score - a.score || a.from - b.from) })
    run = []
  }
  for (const s of [...spans].sort((a, b) => a.from - b.from)) {
    const last = run[run.length - 1]
    if (s.score < cut * KEEP_SHARE) {
      close()
      continue
    }
    if (last && s.from - last.to > gap) close()
    run.push(s)
  }
  close()
  return out.sort((a, b) => b.score - a.score || a.from - b.from)
}

/**
 * Where in a run a cutaway of `seconds` starts: around its best stretch, all of it inside the run. Null when the run is
 * too short to fill the cutaway (the rest would show something else). `slack` is how far past the last look the shot
 * may be trusted to go on.
 */
export function windowIn(run: Omit<ScoredRun, 'score' | 'shots'>, seconds: number, length: number, slack = 0): { at: number; end: number } | null {
  const from = Math.max(0, run.from)
  const to = Math.min(length, run.to + slack)
  if (to - from < seconds - 0.05) return null
  const mid = (run.best.from + run.best.to) / 2
  const at = Math.round(Math.max(from, Math.min(to - seconds, mid - seconds / 2)) * 100) / 100
  return { at: Math.max(0, at), end: Math.round((at + seconds) * 100) / 100 }
}

/** A clip's moment as it is remembered when a cutaway used it, so "Another" finds a different one. */
export const ownFootageUrl = (assetId: string, at: number) => `own:${assetId}@${Math.round(at * 100) / 100}`

/** The clip and time of `ownFootageUrl`, or null for anything else (a stock page, a library clip). */
export function parseOwnFootage(url: string): { assetId: string; at: number } | null {
  const m = /^own:([\w-]+)@([\d.]+)$/.exec(url)
  return m && Number.isFinite(Number(m[2])) ? { assetId: m[1], at: Number(m[2]) } : null
}

/**
 * What of a space's footage a project already shows: the clips on its main track, or heard anywhere, are what the video
 * is of (no moment of them is a cutaway); of the rest, the stretches on screen, so the same moment isn't shown twice.
 */
export function footageInUse(p: Project): { skip: Id[]; used: Array<{ assetId: Id; from: number; to: number }> } {
  const skip = new Set<Id>()
  const used: Array<{ assetId: Id; from: number; to: number }> = []
  for (const t of p.tracks)
    for (const i of t.items) {
      if (i.type === 'image') used.push({ assetId: i.assetId, from: 0, to: 0 })
      if (i.type !== 'video' && i.type !== 'audio') continue
      if (t.main || i.type === 'audio' || (i.volume ?? 1) > 0) skip.add(i.assetId)
      else used.push({ assetId: i.assetId, from: i.in, to: i.in + i.duration * (i.speed || 1) })
    }
  return { skip: [...skip], used }
}

/** A moment's time as people read it: 0:07, 1:02:03. */
export function momentClock(t: number): string {
  const s = Math.max(0, Math.floor(t))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = String(s % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

/** What the search can't see yet, in a sentence (empty when it sees everything). */
export function footageGaps(s: FootageStatus): string {
  const out: string[] = []
  if (!s.sees) out.push('Pictures can’t be searched right now, so only names and what is said are')
  else if (s.waiting) out.push(`${s.waiting} ${s.waiting === 1 ? 'clip is' : 'clips are'} still being looked at`)
  if (s.unheard) out.push(`${s.unheard} ${s.unheard === 1 ? 'clip hasn’t' : 'clips haven’t'} been listened to, so what is said in ${s.unheard === 1 ? 'it' : 'them'} can’t be found`)
  return out.length ? `${out.join('. ')}.` : ''
}
