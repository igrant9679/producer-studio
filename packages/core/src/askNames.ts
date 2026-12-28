// Names checked before they go on screen or in a post (roadmap step 47b). The speech model writes a name the way it
// sounds ("Christina Cook" for Christina Koch), and an AI that writes from the transcript copies it. So whatever writes
// a graphic, a short's hook or a post also names the people, companies and products in what it wrote; code compares
// them with the space's list (names.ts): one listed as heard that way is put right, one that is listed is left, and
// any other is asked about once ("Is it Christina Cook?"). The answer goes on the list, so it isn't asked again.
import type { Beat, BeatGraphic } from './beats'
import { HEARD_MAX, SPACE_NAME_MAX, type SpaceName, nameLetters } from './names'
import type { PostWords } from './postWords'
import type { ShortMoment } from './shorts'

/** The most names asked about at once: more would be a form to fill in. */
export const NAMES_ASKED = 5

/** What every AI that writes from what was said is told of the names in its answer. */
export const NAMES_ASKED_FOR = 'Every person, company and product you named in it whose spelling somebody listening could get wrong, written exactly as you wrote it. Not places, and not names everybody can spell (NASA, Google). Empty when there are none'

type Listed = Pick<SpaceName, 'right' | 'heardAs'>
export interface Respelling {
  from: string
  to: string
}

const wordsOf = (s: string) => s.trim().split(/\s+/).filter(Boolean)
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const whole = (s: string, flags: string) => new RegExp(`(?<![\\p{L}\\p{N}])${wordsOf(s).map(esc).join('\\s+')}(?![\\p{L}\\p{N}])`, flags)
/** A name as it stands: no quotes or full stop around it, no "'s". */
const bare = (s: string) => s.replace(/\s+/g, ' ').replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '').replace(/[’']s$/iu, '')
const hasRun = (all: string[], part: string[]) => all.some((_, i) => part.every((w, k) => all[i + k] === w))

/** What the list says of a name: it is right (perhaps with other capitals), it is heard for another, or nothing. */
function listed(name: string, names: readonly Listed[]): Respelling | 'known' | null {
  const letters = nameLetters(name)
  const parts = wordsOf(name).map(nameLetters)
  for (const n of names) if (nameLetters(n.right) === letters) return n.right === name ? 'known' : { from: name, to: n.right }
  for (const n of names) if (n.heardAs.some((h) => nameLetters(h) === letters)) return { from: name, to: n.right }
  for (const n of names) {
    const right = wordsOf(n.right)
    if (hasRun(right.map(nameLetters), parts)) return 'known'
    // "Cook" on its own, when "Christina Cook" is listed as heard for Christina Koch
    for (const h of n.heardAs) {
      const heard = wordsOf(h).map(nameLetters)
      const at = heard.length === right.length ? heard.findIndex((_, i) => parts.every((w, k) => heard[i + k] === w)) : -1
      if (at >= 0) return { from: name, to: right.slice(at, at + parts.length).join(' ') }
    }
  }
  return null
}

/** The names to ask about, and those the list puts right, of what the AI says it named (`raw`) in these texts. */
export function askNames(raw: readonly string[] | undefined, texts: readonly string[], names: readonly Listed[]): { ask: string[]; fix: Respelling[] } {
  const ask: string[] = []
  const fix: Respelling[] = []
  const all = texts.join('\n')
  const found = [...new Set((raw ?? []).map((s) => bare(String(s ?? ''))))]
    .filter((n) => nameLetters(n).length >= 2 && n.length <= SPACE_NAME_MAX && whole(n, 'iu').test(all))
    // the longest first: "Cook" isn't asked about beside "Christina Cook"
    .sort((a, b) => wordsOf(b).length - wordsOf(a).length)
  for (const n of found) {
    const is = listed(n, names)
    if (is === 'known') continue
    if (is) fix.push(is)
    else if (!ask.some((a) => hasRun(wordsOf(a).map(nameLetters), wordsOf(n).map(nameLetters)))) ask.push(n)
  }
  // in the order they are read
  const at = (n: string) => all.search(whole(n, 'iu'))
  return { ask: ask.sort((a, b) => at(a) - at(b)).slice(0, NAMES_ASKED), fix }
}

/** Those of the names still to ask about, now that the list may have grown. */
export const unanswered = (asked: readonly string[] | undefined, names: readonly Listed[]): string[] => (asked ?? []).filter((n) => listed(n, names) === null)

/**
 * A text with a name put right: the whole name, run together as in a hashtag, and a changed part of it on its own
 * ("Cook" for "Koch"), when that is written as a name: where it opens a sentence, only when somebody plainly does or
 * has something there ("Cook is", "Cook’s"), so "Cook it well" stays.
 */
export function respell(text: string, r: Respelling): string {
  if (!text || !r.from.trim() || r.from === r.to) return text
  const from = wordsOf(r.from)
  const to = wordsOf(r.to)
  let out = text.replace(whole(r.from, 'giu'), () => r.to)
  if (from.length < 2) return out
  out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}])${esc(from.join(''))}(?![\\p{L}\\p{N}])`, 'giu'), (m) => (m === m.toLowerCase() ? to.join('').toLowerCase() : to.join('')))
  if (from.length !== to.length) return out
  from.forEach((w, i) => {
    if (w === to[i] || !/^\p{Lu}/u.test(w)) return
    const word = `${esc(w)}(?![\\p{L}\\p{N}])`
    out = out.replace(new RegExp(`(?<=[\\p{L}\\p{N},;:][ ]+)${word}`, 'gu'), () => to[i])
    out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}])${word}(?=[’']s\\b| and \\p{Lu}| (?:had|will|would|can|could|did|\\p{Ll}+(?:s|ed))(?![\\p{L}\\p{N}]))`, 'gu'), () => to[i])
  })
  return out
}

const all = (text: string, rs: readonly Respelling[]) => rs.reduce(respell, text)

/** A graphic with the names on it put right. A website's address and a cutaway's search words are nobody's to read. */
export function respellGraphic(g: BeatGraphic, rs: readonly Respelling[]): BeatGraphic {
  if (!rs.length || g.kind === 'website' || g.kind === 'cutaway') return g
  const deep = (v: unknown, key?: string): unknown =>
    typeof v === 'string' ? (key === 'kind' ? v : all(v, rs)) : Array.isArray(v) ? v.map((x) => deep(x)) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deep(x, k)])) : v
  return deep(g) as BeatGraphic
}

/** The words of a graphic, for finding a name in them. */
export function graphicTexts(g: BeatGraphic): string[] {
  const out: string[] = []
  const walk = (v: unknown, key?: string) => {
    if (typeof v === 'string') key === 'kind' || out.push(v)
    else if (Array.isArray(v)) v.forEach((x) => walk(x))
    else if (v && typeof v === 'object') Object.entries(v).forEach(([k, x]) => walk(x, k))
  }
  if (g.kind !== 'website' && g.kind !== 'cutaway') walk(g)
  return out
}

export const respellBeats = (beats: Beat[], rs: readonly Respelling[]): Beat[] => (rs.length ? beats.map((b) => ({ ...b, graphic: respellGraphic(b.graphic, rs) })) : beats)

export const respellMoment = <M extends Pick<ShortMoment, 'title' | 'hook'>>(m: M, rs: readonly Respelling[]): M => (rs.length ? { ...m, title: all(m.title, rs), hook: all(m.hook, rs) } : m)

/** Everything written to go with a video, its names put right. What is said stays as it was heard. */
export function respellPost<W extends Pick<PostWords, 'titles' | 'description' | 'chapters' | 'hashtags' | 'captions'>>(w: W, rs: readonly Respelling[]): W {
  if (!rs.length) return w
  return {
    ...w,
    titles: w.titles.map((t) => ({ ...t, text: all(t.text, rs) })),
    description: all(w.description, rs),
    chapters: w.chapters.map((c) => ({ ...c, title: all(c.title, rs) })),
    hashtags: w.hashtags.map((h) => all(h, rs)),
    captions: Object.fromEntries(Object.entries(w.captions).map(([k, v]) => [k, all(v, rs)])) as PostWords['captions'],
  }
}

/** What to put on the list for an answer: the right spelling, and what it was heard as when that was another. */
export function nameAnswer(asked: string, right: string): { right: string; heardAs: string[] } {
  const to = right.trim().replace(/\s+/g, ' ')
  return { right: to, heardAs: nameLetters(asked) === nameLetters(to) ? [] : [asked].slice(0, HEARD_MAX) }
}
