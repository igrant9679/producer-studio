// "Memory", part 4c: rules suggested from corrections. Producer keeps the corrections a person makes (what they type in
// the rewrite box, Voice Studio's writer and a brief's notes; a kind of graphic they turn off in Add graphics) and,
// when one comes back, offers it as a rule: the same instruction typed again on something else, or the same kind of
// graphic turned off in three videos. Found by code, for free; nothing is saved as a rule until the person presses
// Save, and "Not now" means that suggestion is never made again. Pure: the server keeps the corrections (migration v25,
// space_corrections) and asks suggestRules.
import type { BeatGraphic } from './beats'
import { type RuleFrom, type RuleWhere, RULE_TEXT_MAX, type SpaceRule, similarRule } from './spaceRules'

export type CorrectionKind = 'note' | 'graphic-off'
export type GraphicKind = BeatGraphic['kind']

export interface Correction {
  id: string
  kind: CorrectionKind
  /** A note: the words as typed. A graphic turned off: its kind ("list"). */
  text: string
  /** Where a rule made from it would apply. */
  where: RuleWhere
  /**
   * What was being corrected (a video, a scene of it): the same correction twice on one thing is trying again, not a
   * habit, so it counts once.
   */
  occasion: string
  from?: RuleFrom
  /** "Not now" pressed on a suggestion it was part of, or a rule saved from one: never suggested again. */
  dismissed: boolean
  createdBy: string
  createdAt: number
}

export interface RuleSuggestion {
  /** The newest correction in it (stable while it grows). */
  id: string
  kind: CorrectionKind
  /** The rule as offered (the person can change it, or have the AI word it, before saving). */
  text: string
  where: RuleWhere
  /** How many different things it was corrected on. */
  times: number
  /** The videos it came from, newest first (names, as kept). */
  projects: string[]
  /** For a graphic kind: which. */
  graphic?: GraphicKind
  /** The corrections it is made of (marked when it is saved or put aside). */
  ids: string[]
  lastAt: number
}

/** A typed instruction counts once it has been given on two different things. */
export const NOTE_TIMES = 2
/** A kind of graphic counts once it has been turned off in three different videos. */
export const GRAPHIC_TIMES = 3
/** Only the last 90 days count. */
export const CORRECTION_DAYS = 90
/** A space keeps its last 300 corrections. */
export const CORRECTIONS_MAX = 300
/** A note is kept up to 500 characters. */
export const CORRECTION_TEXT_MAX = 500

/** What each kind of graphic is called in a rule. */
export const GRAPHIC_KIND_NAMES: Record<GraphicKind, string> = {
  stat: 'number cards',
  list: 'list cards',
  compare: 'comparison cards',
  bars: 'bar charts',
  timeline: 'timelines',
  term: 'word cards',
  picture: 'AI-drawn pictures',
  website: 'websites',
  cutaway: 'cutaways',
}

/** The rule offered for a kind of graphic turned off again and again. */
export function graphicOffRule(kind: GraphicKind): string {
  return `Don’t put ${GRAPHIC_KIND_NAMES[kind] ?? `${kind} graphics`} over the footage.`
}

// words that say how a request is asked, not what is asked for ("can you make it a bit shorter please")
const FILLER = new Set(
  'the and but for with this that these those its it’s make made please can could would you your just bit little more less some very really maybe also again too then than into onto from like want need should try keep get let put use one all any are was were has have had our out there their them they what which when who how why not don dont isnt doesnt'.split(
    ' ',
  ),
)
// "less", "more", "not" and "don't" change what is asked ("less formal" is not "formal"): kept as part of the next word
const TURNS = new Set(['less', 'more', 'not', 'dont', 'don', 'never', 'no', 'fewer'])

/** The words that say what a note asks for, set apart from how it is asked. */
export function noteWords(s: string): string[] {
  const raw = s
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
  const out: string[] = []
  for (let i = 0; i < raw.length; i++) {
    const w = raw[i]
    if (TURNS.has(w)) {
      // the word it turns: the next that says something, past a filler or two ("don't use jargon")
      let j = i + 1
      while (j < raw.length && j <= i + 2 && (FILLER.has(raw[j]) || raw[j].length <= 2) && !TURNS.has(raw[j])) j++
      if (j < raw.length && !FILLER.has(raw[j]) && !TURNS.has(raw[j]) && raw[j].length > 2) {
        out.push(`${w === 'don' || w === 'dont' || w === 'never' || w === 'no' ? 'not' : w === 'fewer' ? 'less' : w}-${raw[j]}`)
        i = j
        continue
      }
    }
    if (w.length > 2 && !FILLER.has(w)) out.push(w)
  }
  return [...new Set(out)]
}

/**
 * Two notes ask for the same thing: most of their words shared, or the shorter one's words all inside the other
 * ("shorter" in "shorter, no jargon"), when it has two or more, or it has one and the other is short.
 */
export function sameNote(a: string, b: string): boolean {
  const x = noteWords(a)
  const y = noteWords(b)
  if (!x.length || !y.length) return false
  const ys = new Set(y)
  const shared = x.filter((w) => ys.has(w)).length
  if (shared / new Set([...x, ...y]).size >= 0.5) return true
  const [small, big] = x.length <= y.length ? [x, y] : [y, x]
  if (shared < small.length) return false
  return small.length >= 2 || big.length <= 3
}

const day = (ms: number) => Math.floor(ms / 86_400_000)

/** A suggestion's text, as the person would save it: the newest note as typed (one rule long), or the graphics rule. */
function suggestionText(group: Correction[]): string {
  const newest = group[0]
  if (newest.kind === 'graphic-off') return graphicOffRule(newest.text as GraphicKind)
  const t = newest.text.trim().replace(/\s+/g, ' ')
  return t.length > RULE_TEXT_MAX ? `${t.slice(0, RULE_TEXT_MAX - 1).trimEnd()}…` : t
}

/**
 * The rules worth offering, newest first: corrections that came back on enough different things in the last 90 days,
 * none of them put aside, and no rule already there that says the same (on or off).
 */
export function suggestRules(corrections: Correction[], rules: SpaceRule[], now = Date.now()): RuleSuggestion[] {
  const since = now - CORRECTION_DAYS * 86_400_000
  const recent = corrections.filter((c) => c.createdAt >= since).sort((a, b) => b.createdAt - a.createdAt || b.id.localeCompare(a.id))
  const groups: Correction[][] = []
  for (const c of recent) {
    const g =
      c.kind === 'graphic-off'
        ? groups.find((g) => g[0].kind === 'graphic-off' && g[0].text === c.text)
        : groups.find((g) => g[0].kind === 'note' && g[0].where === c.where && g.some((o) => sameNote(o.text, c.text)))
    if (g) g.push(c)
    else groups.push([c])
  }
  const out: RuleSuggestion[] = []
  for (const g of groups) {
    if (g.some((c) => c.dismissed)) continue
    const times = new Set(g.map((c) => c.occasion || `${c.id}:${day(c.createdAt)}`)).size
    if (times < (g[0].kind === 'graphic-off' ? GRAPHIC_TIMES : NOTE_TIMES)) continue
    const text = suggestionText(g)
    // a rule already there that says the same, on or off, in its words or the person's
    if (similarRule(rules, text) || rules.some((r) => sameNote(r.text, text))) continue
    const projects = [...new Set(g.map((c) => c.from?.projectName?.trim()).filter((n): n is string => !!n))]
    out.push({
      id: g[0].id,
      kind: g[0].kind,
      text,
      where: g[0].where,
      times,
      projects,
      ...(g[0].kind === 'graphic-off' ? { graphic: g[0].text as GraphicKind } : {}),
      ids: g.map((c) => c.id),
      lastAt: g[0].createdAt,
    })
  }
  return out
}

/** The kinds of graphic every one of which Producer offered was turned off (one the person kept, or added, doesn't count). */
export function kindsTurnedOff(beats: Array<{ graphic: BeatGraphic; on: boolean; from: string }>): GraphicKind[] {
  const offered = new Map<GraphicKind, boolean>()
  for (const b of beats) {
    if (b.from === 'person') continue
    const k = b.graphic.kind
    offered.set(k, (offered.get(k) ?? true) && !b.on)
  }
  return [...offered].filter(([, off]) => off).map(([k]) => k)
}

/** The suggestion's line, in the person's words ("You’ve asked for this in 2 videos: Launch and Demo."). */
export function suggestionWhy(s: RuleSuggestion): string {
  const names = s.projects.slice(0, 3).map((p) => `“${p}”`)
  const list = names.length ? `${names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0]}${s.projects.length > 3 ? ' and others' : ''}` : ''
  if (s.kind === 'graphic-off') return `You’ve turned off ${GRAPHIC_KIND_NAMES[s.graphic!] ?? 'these graphics'} in ${s.times} videos${list ? `: ${list}` : ''}.`
  return `You’ve asked for this ${s.times === 2 ? 'twice' : `${s.times} times`}${list ? `, in ${list}` : ''}.`
}
