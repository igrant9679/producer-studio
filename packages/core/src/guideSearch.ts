// Finding a guide (roadmap step 23): the page you are on first, then words typed. Pure, so it is tested without a screen;
// the web app's Help and Ctrl K use it, and since step 27 so do agents and the space's AI.
import { GUIDES, type Guide } from './guides'

/** The guides for this edition. */
export const guidesFor = (desktop: boolean, list: Guide[] = GUIDES) => list.filter((g) => !g.edition || g.edition === (desktop ? 'desktop' : 'web'))

/** Is `g` about the page at `path`? '/' is Home only; anything else is a prefix ('/edit/' is every project). */
export const aboutPage = (g: Guide, path: string) => g.pages.some((p) => (p === '/' ? path === '/' : path === p || path.startsWith(p.endsWith('/') ? p : `${p}/`) || path.startsWith(`${p}?`) || path.startsWith(`${p}#`)))

/** This page's guides first, the rest after, each in the guides' own order. */
export function pageFirst(path: string, list: Guide[]): { here: Guide[]; rest: Guide[] } {
  const here = list.filter((g) => aboutPage(g, path))
  return { here, rest: list.filter((g) => !here.includes(g)) }
}

// words that say nothing about the job ("how do I …")
const STOP = new Set('a add an and are as at be by can do does for from get how i if in into is it its make me my of on or put see set so that the this to use want what when where which why will with you your'.split(' '))
const plain = (s: string) => s.toLowerCase().replace(/\*\*/g, '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[’']/g, '')
const words = (s: string) => plain(s).split(/[^a-z0-9+]+/).filter(Boolean)

/** The words a search looks at. */
export const queryWords = (q: string) => words(q).filter((w) => !STOP.has(w))

/** A typed word matches a word of the guide when it starts it ("caption" → "captions"), or is it, or a plural of it. */
const hit = (w: string, hay: string[]) => hay.some((h) => h.startsWith(w) || (w.length > 3 && w.startsWith(h) && w.length - h.length <= 2))

/**
 * The guides that match `q`, best first. A guide must match every word, or, when none match every word, most of
 * them. The title counts most, then the extra words it is found by, the line under it, and its steps and notes.
 */
export function searchGuides(q: string, list: Guide[]): Guide[] {
  const qw = queryWords(q)
  if (!qw.length) return []
  const scored = list.map((g, i) => {
    const parts: Array<[string[], number]> = [
      [words(g.title), 6],
      [words(g.keywords), 4],
      [words(g.summary), 3],
      [words([...g.steps, ...(g.notes ?? [])].join(' ')), 1],
    ]
    let score = 0
    let matched = 0
    for (const w of qw) {
      const best = Math.max(0, ...parts.map(([hay, weight]) => (hit(w, hay) ? weight : 0)))
      if (best) matched++
      score += best
    }
    return { g, i, score, matched }
  })
  const most = Math.max(0, ...scored.map((s) => s.matched))
  // every word if any guide has them all; otherwise the guides with the most (at least half of them)
  const need = most === qw.length ? qw.length : Math.max(Math.ceil(qw.length / 2), 1)
  return scored
    .filter((s) => s.matched >= need && s.matched === most)
    .sort((a, b) => b.score - a.score || a.i - b.i)
    .map((s) => s.g)
}

/** A guide as an AI reads it (agents and the space's AI, step 27): its steps and notes, the names on screen kept bold. */
export interface GuideForAi {
  id: string
  title: string
  summary: string
  steps: string[]
  notes?: string[]
  /** Where the job starts in Producer, as a path. */
  startsAt?: string
}

export const guideForAi = (g: Guide): GuideForAi => ({
  id: g.id,
  title: g.title,
  summary: g.summary,
  steps: g.steps,
  ...(g.notes?.length ? { notes: g.notes } : {}),
  ...(g.start ? { startsAt: g.start.to } : {}),
})

/**
 * The guides that answer `q` for an AI, best first, at most `max`; with none, every guide's title, so it can say what
 * Producer's guides cover instead of guessing.
 */
export function guidesAnswer(q: string, desktop: boolean, max = 3): { guides: GuideForAi[] } | { none: true; titles: string[] } {
  const list = guidesFor(desktop)
  const found = searchGuides(q, list).slice(0, max)
  return found.length ? { guides: found.map(guideForAi) } : { none: true, titles: list.map((g) => g.title) }
}
