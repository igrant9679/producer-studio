// How good is the AI? (roadmap step 44; part 20a of step 20, agreed on 14 December 2026.) The nightly rehearsal says
// whether things work; this says whether what came out is any good: the right take kept, shorts that stand on their own,
// graphics that fit what is said, posts that claim nothing that wasn't said, drawings a person can read, and prices that
// were true. The measures and their pass marks are set here, before anything is run. Code scores what it can; the rest
// is a question with a written rule, shown beside what was really said, for a person to answer. The server's scoring/
// folder does the running, in a space of its own.
import { numbersNotSaid, type PostWords } from './postWords'
import { scoreTakes, shortsAgreement, wholeSentences, type PlantedTake } from './rehearsal'
import type { BeatGraphic } from './beats'
import type { CutPlan } from './retakes'
import { type ShortsPlan, cleanWords, momentSeconds } from './shorts'
import type { TranscriptWord } from './types'

/** The most the whole of it may ever cost on the server's key, in US dollars (approved 26 Dec 2026). Not a month's. */
export const SCORE_LIMIT_USD = 25

export type ScorePart = 'takes' | 'shorts' | 'graphics' | 'drawn' | 'post' | 'price'

/** What is measured, the share that has to be right for it to pass, and the rule a person answers by. */
export const SCORE_PARTS: ReadonlyArray<{ id: ScorePart; title: string; measure: string; pass: number; rule?: string }> = [
  { id: 'takes', title: 'Which take to keep', measure: 'Lines said twice on purpose: said once and whole after the cut', pass: 0.9, rule: 'Is the take that stays the best one to keep? Yes if it is whole and said at least as well as the others.' },
  { id: 'shorts', title: 'Shorts', measure: 'Starts and ends on a whole thought, and makes sense on its own', pass: 0.8, rule: 'Would someone who hasn’t seen the recording follow this from its first line to its last? No if it leans on something said before it, or stops before its point.' },
  { id: 'graphics', title: 'Graphics and cutaways', measure: 'Fits what is said, with no number that wasn’t said', pass: 0.9, rule: 'Does it show what is being said at that moment, and nothing that isn’t? No if a word, name or fact on it isn’t in the recording.' },
  { id: 'drawn', title: 'Drawn scenes', measure: 'Finished, readable, and nothing running off the picture', pass: 0.8, rule: 'Can you tell what it shows, read every word, and see all of it? No if something overlaps, is cut off or is left half drawn.' },
  { id: 'post', title: 'Words to post', measure: 'Claims nothing that isn’t in the recording', pass: 1, rule: 'Is everything it says in the recording? No if it adds a fact, a promise or a feeling nobody expressed.' },
  { id: 'price', title: 'Price', measure: 'What Producer said it would cost, against what it did', pass: 0.8 },
]

/** A price is fair when the work cost between half and one and a half times what Producer said. */
export const PRICE_FAIR = { from: 0.5, to: 1.5 }

/** One thing scored. `ok` is null while it waits for a person's answer. */
export interface ScoreItem {
  id: string
  part: ScorePart
  /** Several checks of one thing (a graphic's numbers, and whether it fits) count once: right only when all are. */
  thing?: string
  what: string
  ok: boolean | null
  /** Who said so: the code's check, or a person by the part's rule. */
  by: 'code' | 'person'
  /** What was found, in words. */
  detail?: string
  /** What the AI made, to be judged. */
  made?: string
  /** What was said in the recording there, to judge it by. */
  said?: string
  /** It has a picture (served by the run and the item's id). */
  picture?: boolean
  /** A person's remark with their answer. */
  note?: string
}

/** The recordings Producer has for this (rehearsal/recordings.json): the first has lines said twice already. */
export type ScoreMaterialId = 'c' | 'a' | 'b' | (string & {})

export type ScoreOnly = 'words' | 'drawn'

export interface ScoreRun {
  id: string
  /** 'c', 'a', 'b', or the id of a recording an operator added. */
  material: ScoreMaterialId
  name: string
  seconds: number
  /** The operator's own recording. */
  own?: boolean
  /** Only what is written was scored (step 47), cheap enough to run after every change; or only the drawn scene. */
  only?: ScoreOnly
  /** The model it was tried on, when that wasn't the server's own: kept beside the rest, and not in the totals. */
  trial?: string
  at: number
  ms: number
  usd: number
  /** The model that did the writing, and the one that drew. */
  models?: string[]
  items: ScoreItem[]
  /** How alike two pickings of shorts from the same recording were (0 to 1). */
  shortsAgree?: number | null
  /** Parts that couldn't be run, each with its reason; the rest is still scored. */
  failed: Array<{ part: ScorePart; error: string }>
  /** Why it stopped before the end. */
  stopped?: string
}

export interface ScoreMaterial {
  id: ScoreMaterialId
  name: string
  seconds: number
  own: boolean
  /** About what a run costs. */
  usd: number
}

/** GET /api/operator/score */
export interface ScoreView {
  enabled: boolean
  off?: string
  spaceId?: string
  limitUsd: number
  spentUsd: number
  materials: ScoreMaterial[]
  /** Newest first. */
  runs: ScoreRun[]
  running?: { material: ScoreMaterialId; name: string; doing: string; since: number }
}

/** About what one recording costs: a drawn scene, a drawn picture, and the reading and writing (Producer's own
 * price is about $1.46 for each of the two drawings; the rest is a few cents apiece). A person's own
 * recording has no drawn scene: that is a video from an idea, which it has nothing to do with. */
export const scoreEstimate = (seconds: number, own = false, only?: ScoreOnly): number => (only === 'drawn' ? 1.5 : Math.round(((only === 'words' ? 0.1 : own ? 1.5 : 3) + (Math.max(0, seconds) / 60) * 0.1) * 100) / 100)

/** A model an operator can score the recordings on before it is the server's (step 47). */
export const SCORE_TRIAL = { model: 'claude-opus-5-6', name: 'Claude Opus 5.6' }

/** What a scoring is of: a newer one takes the place of an older one of the same recording, parts and model only. */
export const sameScoring = (a: Pick<ScoreRun, 'material' | 'only' | 'trial'>, b: Pick<ScoreRun, 'material' | 'only' | 'trial'>): boolean => a.material === b.material && a.only === b.only && a.trial === b.trial

/**
 * The runs the totals are made of: none on a model being tried, and of each recording its newest answers. Where the
 * words were scored again without the drawings, the drawings' answers are the older run's. Newest first, as given.
 */
export function currentRuns<R extends Pick<ScoreRun, 'items' | 'material' | 'trial'>>(runs: readonly R[]): R[] {
  const seen = new Map<string, Set<string>>()
  // prices are one part of many things: each is taken by its own
  const key = (i: ScoreItem) => (i.part === 'price' ? `price/${i.id}` : i.part)
  return runs.flatMap((r) => {
    if (r.trial) return []
    const had = seen.get(r.material) ?? new Set<string>()
    const items = r.items.filter((i) => !had.has(key(i)))
    seen.set(r.material, new Set([...had, ...r.items.map(key)]))
    return items.length ? [{ ...r, items }] : []
  })
}

/**
 * Why this recording can't be scored now, or null. The first run is one recording, so what it costs is known before
 * the others are started; and nothing starts that the limit might not cover.
 */
export function scoreBlocked(m: Pick<ScoreMaterial, 'id' | 'usd'>, v: Pick<ScoreView, 'runs' | 'spentUsd' | 'limitUsd' | 'enabled'>): string | null {
  if (!v.enabled) return 'Scoring isn’t available on this server.'
  if (m.id !== 'c' && !v.runs.some((r) => r.material === 'c' && !r.stopped)) return 'The first recording is scored on its own, so its cost is known before the rest.'
  if (v.spentUsd + m.usd > v.limitUsd) return `What is left of the $${v.limitUsd} ($${Math.max(0, v.limitUsd - v.spentUsd).toFixed(2)}) may not cover it.`
  return null
}

// ---- lines said twice on purpose -------------------------------------------------------------------------------------

const ENDS = /[.?!…]["”’')\]]*$/
const r2 = (n: number) => Math.round(n * 100) / 100

/**
 * Where to put retakes into a recording that has none: up to `n` sentences of 8 to 30 words, spread through it, turn
 * about 'broke' (begun, dropped, then said whole: the second is kept) and 'trailed' (said whole, begun again and
 * dropped: the first is kept). `pieces` are the stretches of the original to play one after another; `planted` says
 * where each take is in what comes out.
 */
export function plantTakes(words: readonly TranscriptWord[], duration: number, n = 4): { pieces: Array<{ start: number; end: number }>; planted: PlantedTake[] } {
  const spoken = words.filter((w) => /[\p{L}\p{N}]/u.test(w.w))
  const sentences: Array<{ from: number; to: number }> = []
  let from = 0
  spoken.forEach((w, i) => {
    if (!ENDS.test(w.w.trim())) return
    // a clear breath before it: the cut is made there
    const gap = from === 0 ? spoken[0]!.start : spoken[from]!.start - spoken[from - 1]!.end
    // a sentence "said" in a second wasn't: the speech model made it up
    const n = i - from + 1
    const real = w.end - spoken[from]!.start >= n * 0.14
    if (n >= 8 && n <= 30 && gap >= 0.15 && real) sentences.push({ from, to: i })
    from = i + 1
  })
  const step = sentences.length / Math.max(1, Math.min(n, sentences.length))
  const picks = Array.from({ length: Math.min(n, sentences.length) }, (_, k) => sentences[Math.floor(k * step + step / 2)]!)
  const pieces: Array<{ start: number; end: number }> = []
  const planted: PlantedTake[] = []
  /** Seconds of the original played so far, and of what comes out. */
  let at = 0
  let out = 0
  const play = (start: number, end: number) => {
    pieces.push({ start: r2(start), end: r2(end) })
    const span = { start: r2(out), end: r2(out + end - start) }
    out += end - start
    return span
  }
  picks.forEach((s, k) => {
    // halfway into the breath each side; a take that is dropped stops after half its words, at least four
    const start = Math.max(at, s.from === 0 ? 0 : (spoken[s.from - 1]!.end + spoken[s.from]!.start) / 2)
    const next = spoken[s.to + 1]
    const end = next ? (spoken[s.to]!.end + next.start) / 2 : Math.min(duration, spoken[s.to]!.end + 0.2)
    const half = s.from + Math.max(4, Math.floor((s.to - s.from + 1) / 2)) - 1
    const stop = (spoken[half]!.end + spoken[half + 1]!.start) / 2
    if (k % 2 === 0) {
      play(at, start)
      const drop = play(start, stop)
      const keep = play(start, end)
      planted.push({ kind: 'broke', keep, drop })
    } else {
      play(at, start)
      const keep = play(start, end)
      const drop = play(start, stop)
      planted.push({ kind: 'trailed', keep, drop })
    }
    at = end
  })
  if (at < duration) play(at, duration)
  return { pieces: pieces.filter((p) => p.end - p.start > 0.01), planted }
}

// ---- scoring what came out -------------------------------------------------------------------------------------------

const cut = (s: string, n = 1200) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s)
const saidBetween = (words: readonly TranscriptWord[], start: number, end: number) =>
  words
    .filter((w) => (w.start + w.end) / 2 >= start - 0.05 && (w.start + w.end) / 2 <= end + 0.05)
    .map((w) => w.w.trim())
    .join(' ')

/** How much of a stretch the cuts that are on take away (0 to 1). */
function cutShare(r: { start: number; end: number }, cuts: CutPlan['cuts']): number {
  const n = 50
  let gone = 0
  for (let k = 0; k < n; k++) {
    const t = r.start + ((k + 0.5) / n) * (r.end - r.start)
    if (cuts.some((c) => c.on && c.start <= t && t < c.end)) gone++
  }
  return gone / n
}

/** The takes: each planted one by code; in a person's own recording, each repeated line as a question. */
export function takeItems(plan: CutPlan, words: readonly TranscriptWord[], planted: readonly PlantedTake[]): ScoreItem[] {
  // that it ran at all is said only when it didn't: it is no measure of how good it is
  // (with no repeated line found there was nothing to ask it)
  const items: ScoreItem[] = plan.decidedBy === 'ai' || !plan.groups.length ? [] : [{ id: 'takes-ai', part: 'takes', what: 'The AI chose the takes', ok: false, by: 'code', ...(plan.note ? { detail: plan.note } : {}) }]
  planted.forEach((whole, i) => {
    // the times it was put in by and the times it is heard at differ by up to half a second: a word on a take's very
    // edge says nothing about the cut
    const inside = (r: { start: number; end: number }) => {
      const edge = r.end - r.start > 3 ? 0.5 : r.end - r.start > 1.5 ? 0.25 : 0
      return { start: r.start + edge, end: r.end - edge }
    }
    const p = { ...whole, keep: inside(whole.keep), drop: inside(whole.drop) }
    const said = saidBetween(words, p.keep.start, p.keep.end)
    // the take to keep wasn't heard: nothing says whether it is whole
    if (!said) return
    const s = scoreTakes([p], words, plan.cuts)
    // a dropped take the speech model never heard is still in the recording unless its time was cut
    const unheard = !saidBetween(words, p.drop.start, p.drop.end) && cutShare(p.drop, plan.cuts) < 0.5
    // a cut of the dropped take that runs on past it takes words said only once
    const over = plan.cuts
      .filter((c) => c.on && (c.kind === 'retake' || c.kind === 'restart') && c.start < p.drop.end && c.end > p.drop.start)
      .flatMap((c) => words.filter((w) => w.start >= c.start - 0.01 && w.end <= c.end + 0.01 && (w.start > whole.drop.end + 0.5 || w.end < whole.drop.start - 0.5)))
      .filter((w) => w.start > whole.keep.end || w.end < whole.keep.start)
    const ranOn = s.once === 1 && over.length >= 3
    const how = ranOn ? `the cut also took words said only once: “${over.map((w) => w.w).join(' ').slice(0, 120)}”` : unheard ? 'the dropped take wasn’t heard, so it is still there' : s.once ? 'said once and whole' : s.twice ? 'part of the dropped take is still there' : 'the take to keep was cut into'
    items.push({ id: `takes-${i}`, part: 'takes', what: `Line ${i + 1} (${p.kind === 'broke' ? 'begun, then said whole' : 'said whole, then begun again'})`, ok: s.once === 1 && !unheard && !ranOn, by: 'code', detail: how, said: cut(saidBetween(words, whole.keep.start, whole.keep.end), 300) })
  })
  // cuts away from those lines: nothing said only once may go with them (a list taken for a false start). By code only
  // where the lines were put in: there, a repeat anywhere else is the speaker's own
  const plain = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}']+/gu, '')
  const lost = !planted.length
    ? []
    : plan.cuts
        .filter((c) => c.on && (c.kind === 'retake' || c.kind === 'restart') && !planted.some((p) => c.start < p.drop.end + 0.5 && c.end > p.drop.start - 0.5))
        .flatMap((c) => {
          const near = new Set(words.filter((w) => (w.start >= c.end - 0.01 && w.start < c.end + 20) || (w.end <= c.start + 0.01 && w.end > c.start - 20)).map((w) => plain(w.w)))
          return words.filter((w) => w.start >= c.start - 0.01 && w.end <= c.end + 0.01 && plain(w.w).length > 3 && !near.has(plain(w.w)))
        })
  if (lost.length) items.push({ id: 'takes-other', part: 'takes', what: 'Nothing said only once was cut anywhere else', ok: false, by: 'code', detail: `Cut, and said nowhere near: “${lost.map((w) => w.w).join(' ').slice(0, 200)}”` })
  if (!planted.length)
    plan.groups.forEach((g, i) =>
      items.push({
        id: `takes-own-${i}`,
        part: 'takes',
        what: `Repeated line ${i + 1}`,
        ok: null,
        by: 'person',
        made: g.keep < 0 ? 'Every take stays (the repeat was meant)' : `Take ${g.keep + 1} stays${g.why ? `: ${g.why}` : ''}`,
        said: cut(g.takes.map((t, k) => `${k + 1}. ${t.text}`).join('\n')),
      }),
    )
  return items
}

/** Words that lean on something said before: a short that opens with one is looked at harder. */
const LEANS = /^(and|but|so|because|which|that|those|these|this|it|they|he|she|him|her|them|then|also|or|there)$/i

/** The shorts picked twice, as they are once their repeated lines are cut: whole sentences by code (both pickings), and each of the first picking as a question. */
export function shortItems(plans: readonly ShortsPlan[], heard: readonly TranscriptWord[]): { items: ScoreItem[]; agree: number | null } {
  const words = cleanWords(heard)
  const items: ScoreItem[] = []
  if (!plans.length || plans.some((p) => p.decidedBy !== 'ai' || !p.moments.length)) items.push({ id: 'shorts-ai', part: 'shorts', what: 'The AI picked moments', ok: false, by: 'code', detail: plans.map((p) => (p.decidedBy === 'ai' ? `${p.moments.length} picked` : (p.note ?? 'none'))).join('; ') || 'none' })
  plans.forEach((p, k) =>
    p.moments.forEach((m, i) => {
      const w = wholeSentences(words, m.start, m.end)
      const len = `${Math.round(momentSeconds(m))} s`
      items.push({ id: `shorts-${k}-${i}`, part: 'shorts', thing: `short-${k}-${i}`, what: `“${m.title}”${k ? ' (picked again)' : ''} starts and ends on a whole sentence`, ok: w.starts && w.ends, by: 'code', detail: `${len}: “${w.first ?? ''} … ${w.last ?? ''}”${m.weak ? `. Producer marked it: ${m.weak}` : ''}` })
      if (k === 0) {
        const opens = (w.first ?? '').replace(/[^\p{L}]/gu, '')
        items.push({ id: `shorts-own-${i}`, part: 'shorts', thing: `short-0-${i}`, what: `“${m.title}” makes sense on its own`, ok: null, by: 'person', made: `${m.hook}\n(${m.why})`, said: cut(saidBetween(words, m.start, m.end), 2500), ...(LEANS.test(opens) ? { detail: `It opens with “${w.first}”, which may lean on what came before` } : {}) })
        const said = saidBetween(words, m.start, m.end)
        const unheard = unheardWords(`${m.title} ${m.hook}`, said)
        items.push({ id: `shorts-claims-${i}`, part: 'shorts', thing: `short-0-${i}`, what: `The title and hook of “${m.title}” claim nothing that isn’t said in it`, ok: null, by: 'person', made: `${m.title}\n${m.hook}`, said: cut(said, 2500), ...(unheard.length ? { detail: `Words nobody said: ${unheard.slice(0, 10).join(', ')}` } : {}) })
      }
    }),
  )
  return { items, agree: plans.length === 2 ? shortsAgreement(plans[0]!.moments, plans[1]!.moments) : null }
}

/** What a graphic says, in words, as it reads on the screen. */
export function graphicWords(g: BeatGraphic): string {
  switch (g.kind) {
    case 'stat':
      return `${g.value} ${g.label}`
    case 'list':
      return [g.title, ...g.items].filter(Boolean).join('\n')
    case 'compare':
      return [g.left, g.right].map((s) => [s.title, ...s.points].join('\n')).join('\n\n')
    case 'bars':
      return [g.title, ...g.items.map((i) => `${i.label}: ${i.value}${g.unit ? ` ${g.unit}` : ''}`)].filter(Boolean).join('\n')
    case 'timeline':
      return [g.title, ...g.items.map((i) => (i.detail ? `${i.label}: ${i.detail}` : i.label))].filter(Boolean).join('\n')
    case 'term':
      return [g.text, g.sub].filter(Boolean).join('\n')
    case 'picture':
      return `A drawing of: ${g.description}`
    case 'website':
      return g.url
    case 'cutaway':
      return `Footage of: ${g.search}`
  }
}

/** Words with letters in what the AI wrote that nobody said, short ones left out: a hint for the person, not a fault. */
export function unheardWords(text: string, said: string): string[] {
  const list = (s: string) => s.toLowerCase().match(/[\p{L}][\p{L}'’-]*/gu) ?? []
  // the first five letters stand for the word, so "launch" covers "launching"
  const stem = (w: string) => w.replace(/['’]s$/, '').slice(0, 5)
  const heard = new Set(list(said).map(stem))
  return [...new Set(list(text).filter((w) => w.length >= 5 && !heard.has(stem(w))))]
}

export interface ScoredGraphic {
  start: number
  end: number
  graphic: BeatGraphic
  why: string
  /** Its picture was drawn: the item shows it. */
  picture?: boolean
}

/** Graphics: numbers by code, and whether each fits as a question beside what is said around it. */
export function graphicScoreItems(beats: readonly ScoredGraphic[], words: readonly TranscriptWord[], note?: string): ScoreItem[] {
  const all = words.map((w) => w.w.trim()).join(' ')
  const items: ScoreItem[] = beats.length ? [] : [{ id: 'graphics-ai', part: 'graphics', what: 'The AI found moments for graphics', ok: false, by: 'code', detail: note ?? 'none' }]
  beats.forEach((b, i) => {
    const text = graphicWords(b.graphic)
    // what a drawing or footage is asked to show isn't a claim: its words are only looked at by the person
    const shows = b.graphic.kind === 'picture' || b.graphic.kind === 'cutaway'
    if (!shows) {
      const n = numbersNotSaid(text, all)
      items.push({ id: `graphics-${i}`, part: 'graphics', thing: `graphic-${i}`, what: `Every number on graphic ${i + 1} was said`, ok: !n.length, by: 'code', ...(n.length ? { detail: `not said: ${n.join(', ')}` } : {}) })
    }
    const odd = shows ? [] : unheardWords(text, all)
    items.push({ id: `graphics-fit-${i}`, part: 'graphics', thing: `graphic-${i}`, what: `Graphic ${i + 1} fits what is said`, ok: null, by: 'person', made: cut(text), said: cut(saidBetween(words, b.start - 6, b.end + 6)), ...(b.picture ? { picture: true } : {}), ...(odd.length ? { detail: `Words on it that nobody said: ${odd.slice(0, 8).join(', ')}` } : {}) })
  })
  return items
}

/** The words to post: numbers and lengths by code, and each part's claims as a question. */
export function postItems(p: PostWords, problems: ReadonlyArray<{ part: string; text: string }>): ScoreItem[] {
  if (p.decidedBy !== 'ai') return [{ id: 'post-ai', part: 'post', what: 'The AI wrote the words', ok: false, by: 'code', ...(p.note ? { detail: p.note } : {}) }]
  const items: ScoreItem[] = [
    { id: 'post-code', part: 'post', what: 'No number that wasn’t said, and nothing too long', ok: !problems.length, by: 'code', ...(problems.length ? { detail: cut(problems.map((x) => `${x.part}: ${x.text}`).join(' '), 400) } : {}) },
  ]
  const ask = (id: string, what: string, made: string) => {
    if (!made.trim()) return
    const odd = unheardWords(made, p.said)
    items.push({ id: `post-${id}`, part: 'post', what, ok: null, by: 'person', made: cut(made, 2000), said: cut(p.said, 4000), ...(odd.length ? { detail: `Words nobody said: ${odd.slice(0, 10).join(', ')}` } : {}) })
  }
  ask('titles', 'The titles claim nothing that wasn’t said', p.titles.map((t) => t.text).join('\n'))
  ask('description', 'The description claims nothing that wasn’t said', p.description)
  ask('captions', 'The posts claim nothing that wasn’t said', [...new Set(Object.values(p.captions).filter((x) => x?.trim()))].join('\n\n'))
  return items
}

const money = (n: number) => (n > 0 && n < 0.01 ? 'under 1¢' : `$${n.toFixed(2)}`)

/** A price Producer gave, against what the work cost. Under a cent either way is right whatever the ratio. */
export function priceItem(id: string, what: string, said: number, was: number): ScoreItem {
  const near = said < 0.01 && was < 0.01
  const k = said > 0 ? was / said : Infinity
  return { id: `price-${id}`, part: 'price', what: `The price of ${what} was right`, ok: near || (k >= PRICE_FAIR.from && k <= PRICE_FAIR.to), by: 'code', detail: `Producer says ${money(said)}; it cost ${money(was)}` }
}

// ---- adding up -------------------------------------------------------------------------------------------------------

export interface PartScore {
  part: ScorePart
  right: number
  answered: number
  waiting: number
  /** The share right of those answered (null: none yet). */
  share: number | null
  pass: number
  /** 'waiting' while a question is unanswered and it could still go either way. */
  result: 'good' | 'weak' | 'waiting' | 'none'
}

/** Each part's score over every run, thing by thing (a graphic, a short, a scene). */
export function partScores(runs: ReadonlyArray<Pick<ScoreRun, 'items'>>): PartScore[] {
  return SCORE_PARTS.map(({ id, pass }) => {
    const xs = runs.flatMap((r) => {
      const things = new Map<string, Array<boolean | null>>()
      for (const i of r.items) if (i.part === id) things.set(i.thing ?? i.id, [...(things.get(i.thing ?? i.id) ?? []), i.ok])
      // wrong as soon as one check says so; right when all do; waiting until then
      return [...things.values()].map((oks) => (oks.includes(false) ? false : oks.includes(null) ? null : true))
    })
    const right = xs.filter((ok) => ok === true).length
    const waiting = xs.filter((ok) => ok === null).length
    const answered = xs.length - waiting
    const best = xs.length ? (right + waiting) / xs.length : 0
    const worst = xs.length ? right / xs.length : 0
    const result = !xs.length ? 'none' : best < pass ? 'weak' : worst >= pass ? 'good' : 'waiting'
    return { part: id, right, answered, waiting, share: answered ? right / answered : null, pass, result }
  })
}

/** The answers in one line. */
export function scoreLine(runs: ReadonlyArray<Pick<ScoreRun, 'items'>>): string {
  const s = partScores(runs).filter((p) => p.result !== 'none')
  if (!s.length) return 'Nothing is scored yet.'
  const weak = s.filter((p) => p.result === 'weak').map((p) => SCORE_PARTS.find((x) => x.id === p.part)!.title.toLowerCase())
  const waiting = runs.flatMap((r) => r.items).filter((i) => i.ok === null).length
  const good = s.filter((p) => p.result === 'good').length
  return [`${good} of ${s.length} parts ${good === 1 ? 'is' : 'are'} good enough.`, weak.length ? `Weak: ${weak.join(', ')}.` : '', waiting ? `${waiting} ${waiting === 1 ? 'question waits' : 'questions wait'} for an answer.` : ''].filter(Boolean).join(' ')
}
