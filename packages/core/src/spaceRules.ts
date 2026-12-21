// "Memory", part 4a: rules for the space. A person saves a correction once ("Write short sentences without jargon")
// and every AI in the space follows it from then on: the writer, the assistant, the script, the graphics plan, the cut
// of a recording, the drawings and the finish check. Each rule says where it applies (everywhere, or one area); the
// server puts the rules for an area into that AI's instructions as one short block (rulesBlock). A person's own words
// in a request win over a rule, and the AI is told so. Pure: the server keeps the rules (migration v23, space_rules).

/** The parts of Producer a rule can be kept to. */
export type RuleArea = 'writing' | 'graphics' | 'cutting' | 'drawings' | 'check' | 'posts'
export const RULE_AREAS: RuleArea[] = ['writing', 'graphics', 'cutting', 'drawings', 'check', 'posts']
export type RuleWhere = 'everywhere' | RuleArea

/** What each area covers, in the person's words (the Save box and the rules page). */
export const RULE_AREA_NAMES: Record<RuleWhere, string> = {
  everywhere: 'Everywhere',
  writing: 'Writing',
  graphics: 'Graphics',
  cutting: 'Cutting recordings',
  drawings: 'Drawings',
  check: 'The finish check',
  posts: 'Posts (titles, descriptions, captions)',
}

/** Where a rule was saved from (shown on the rules page: "from the rewrite box, in Launch video"). */
export type RuleSource = 'rewrite' | 'assistant' | 'brief' | 'voice-studio' | 'settings' | 'suggestion' | 'ready-to-post' | 'website'
export const RULE_SOURCE_NAMES: Record<RuleSource, string> = {
  rewrite: 'the rewrite box',
  assistant: 'the assistant',
  brief: 'the brief’s notes',
  'voice-studio': 'Voice Studio’s writer',
  settings: 'the rules page',
  suggestion: 'a suggestion from your corrections',
  'ready-to-post': 'Ready to post',
  website: 'your website, on the Brand kit page',
}

export interface RuleFrom {
  source: RuleSource
  projectId?: string
  projectName?: string
}

export interface SpaceRule {
  id: string
  text: string
  where: RuleWhere
  /** Off: kept on the page, sent to no AI. */
  on: boolean
  from?: RuleFrom
  createdBy: string
  /** Filled in by the server when it lists the rules. */
  createdByName?: string
  createdAt: number
  updatedAt: number
}

/** GET /api/workspaces/:id/rules */
export interface SpaceRulesList {
  rules: SpaceRule[]
  /** Whether the person asking may add rules (an editor or owner). */
  canAdd: boolean
}

/** Up to 30 rules a space. */
export const RULE_MAX = 30
/** One rule: a sentence or two. */
export const RULE_TEXT_MAX = 240
/**
 * The rules that are on, together: about 2,000 characters (some 600 tokens a call, a quarter of a cent on Claude
 * Opus 5.5), so a rule never crowds out the work. A rule that would pass it is refused when it is saved or turned on,
 * so the block is never cut short in silence.
 */
export const RULES_CHARS_MAX = 2000

export const RULES_HEADER = 'Rules this space has set. Follow them, unless the person’s request here says otherwise:'

/** The rules that are on and apply to an area ('all': every rule that is on, for the assistant, which does everything). */
export function rulesFor(rules: SpaceRule[], area: RuleArea | 'all'): SpaceRule[] {
  return rules.filter((r) => r.on && (area === 'all' || r.where === 'everywhere' || r.where === area)).sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
}

/** The characters the rules that are on use together (what RULES_CHARS_MAX counts). */
export function rulesChars(rules: SpaceRule[]): number {
  return rules.filter((r) => r.on).reduce((n, r) => n + r.text.trim().length, 0)
}

export interface RulesBlock {
  /** The block for the AI's instructions ('' when there are none). */
  text: string
  /** How many rules it carries ("Followed this space's 4 rules"). */
  count: number
}

/** The block an AI's instructions get for an area: the header and the rules, numbered, oldest first. */
export function rulesBlock(rules: SpaceRule[], area: RuleArea | 'all'): RulesBlock {
  const lines: string[] = []
  let used = 0
  for (const r of rulesFor(rules, area)) {
    const text = r.text.trim().replace(/\s+/g, ' ')
    if (!text) continue
    // a guard only: saving refuses rules past RULES_CHARS_MAX, so this never drops one a person can see as on
    if (used + text.length > RULES_CHARS_MAX) break
    used += text.length
    lines.push(`${lines.length + 1}. ${text}`)
  }
  return lines.length ? { text: `${RULES_HEADER}\n${lines.join('\n')}`, count: lines.length } : { text: '', count: 0 }
}

/** An AI's instructions with the space's rules after them (unchanged when there are none). */
export function withRules(system: string, block: RulesBlock | string | undefined): string {
  const text = typeof block === 'string' ? block : block?.text
  return text?.trim() ? `${system}\n\n${text.trim()}` : system
}

const words = (s: string) =>
  s
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .filter((w) => w.length > 2)

/**
 * A rule already there that says much the same (the page warns; it never refuses): most of the words shared, or every
 * word of one inside the other. `except` leaves out the rule being edited.
 */
export function similarRule(rules: SpaceRule[], text: string, except?: string): SpaceRule | undefined {
  const a = new Set(words(text))
  if (!a.size) return undefined
  let best: { rule: SpaceRule; score: number } | undefined
  for (const r of rules) {
    if (r.id === except) continue
    const b = new Set(words(r.text))
    if (!b.size) continue
    const shared = [...a].filter((w) => b.has(w)).length
    const score = shared / new Set([...a, ...b]).size
    const inside = shared >= 2 && (shared === a.size || shared === b.size)
    if ((score >= 0.6 || inside) && (!best || score > best.score)) best = { rule: r, score }
  }
  return best?.rule
}

/** Why a set of rules can't be kept, in the person's words, or null when it can (the server's check, also the page's). */
export function rulesProblem(rules: SpaceRule[]): string | null {
  if (rules.length > RULE_MAX) return `A space keeps up to ${RULE_MAX} rules. Delete one first.`
  const long = rules.find((r) => r.text.trim().length > RULE_TEXT_MAX)
  if (long) return `A rule is up to ${RULE_TEXT_MAX} characters. Shorten it.`
  const chars = rulesChars(rules)
  if (chars > RULES_CHARS_MAX) return `The rules that are on can use ${RULES_CHARS_MAX.toLocaleString('en')} characters together, and these would use ${chars.toLocaleString('en')}. Shorten a rule or turn one off first.`
  return null
}
