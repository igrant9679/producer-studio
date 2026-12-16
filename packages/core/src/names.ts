// Names spelled right (roadmap step 22). A space keeps a list of names, products and words of its own: the right
// spelling and what it tends to be heard as. After a recording is transcribed, its words are compared with the list;
// what may be one of them is shown to the person, who picks which to change. Nothing changes until they do: telling the
// speech model the names changed a real word in step 14.
//
// Three ways a stretch of words is found (findNames):
// - listed: its letters are one of the name's "heard as" (the person wrote it down, or corrected it once);
// - spelling: its letters are the name's own, written another way ("chat GPT", "chatgpt", "Me You Social");
// - sound: it sounds like the name (soundKey, below) and isn't an everyday word. An everyday word that sounds like a
//   name ("cloud" for Claude) is only found once it is listed: otherwise every cloud would be offered. Everyday words
//   are the words the speech model writes as one piece (commonWords.ts).
// Every find is shown with the words around it; changing one changes the transcript and the captions made from it.
import { itemWords } from './ops'
import type { CaptionItem, Project, Transcript, TranscriptWord } from './types'

export interface SpaceName {
  id: string
  /** The right spelling, as it should be written. */
  right: string
  /** What it has been written as instead (lowercase letters are compared, so case and spaces don't matter). */
  heardAs: string[]
  createdBy: string
  createdAt: number
  updatedAt: number
  /** Filled in for a list read by people: who added it. */
  createdByName?: string
}

export interface SpaceNamesList {
  names: SpaceName[]
  canEdit: boolean
}

export const SPACE_NAME_MAX = 60
export const HEARD_MAX = 12
export const NAMES_MAX = 400

/** Letters and digits only, lowercase: how two spellings are compared. */
const ONES = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ')
const TENS = 'twenty thirty forty fifty sixty seventy eighty ninety'.split(' ')
/** 0–99 in words: Whisper writes "11 labs" for ElevenLabs. */
const numberWords = (n: number) => (n < 20 ? ONES[n] : TENS[Math.floor(n / 10) - 2] + (n % 10 ? ONES[n % 10] : ''))

/** Letters and digits only, lowercase, a number of one or two digits on its own in words: how spellings are compared. */
export const nameLetters = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\b\d{1,2}\b/g, (d) => numberWords(Number(d)))
    .replace(/[^a-z0-9]/g, '')

/** A name's problem, in words for a person; null when it can be saved. */
export function nameProblem(right: string, heardAs: readonly string[]): string | null {
  const r = right.trim()
  if (nameLetters(r).length < 2) return 'A name needs at least two letters'
  if (r.length > SPACE_NAME_MAX) return `A name can be at most ${SPACE_NAME_MAX} characters`
  if (heardAs.length > HEARD_MAX) return `A name can have at most ${HEARD_MAX} ways it is heard`
  for (const h of heardAs) {
    if (nameLetters(h).length < 2) return `“${h}” needs at least two letters`
    if (h.length > SPACE_NAME_MAX) return `“${h.slice(0, 20)}…” is too long`
    if (nameLetters(h) === nameLetters(r)) return `“${h}” is the name itself, spelled another way: that is found without being listed`
  }
  return null
}

/**
 * The line every AI that writes words is given after the space's rules (services/spaceRules.ts): the names as they
 * are spelled. Only the right spellings: told what a name is heard as, a writer could change a real word.
 */
export function namesLine(names: ReadonlyArray<Pick<SpaceName, 'right'>>, max = 1500): string {
  const out: string[] = []
  let used = 0
  for (const n of names) {
    const r = n.right.trim()
    if (!r || used + r.length + 2 > max) continue
    used += r.length + 2
    out.push(r)
  }
  return out.length ? `This space's names, products and words, spelled exactly like this wherever you write them: ${out.join('; ')}.` : ''
}

// ---------------------------------------------------------------- sound

/**
 * How a spelling sounds, roughly, as consonant sounds: letters that are said alike are one symbol, sounds that only
 * differ by the voice (b/p, d/t, g/k, v/f, z/s) are one, vowels are dropped except a first one. "Kirschbaum" and
 * "Kirshbaum" are the same; "Moghbeli" and "Mogbelli" too.
 */
export function soundKey(spelling: string): string {
  let s = nameLetters(spelling).replace(/[0-9]/g, '')
  if (!s) return ''
  s = s
    .replace(/^(kn|gn|pn)/, 'n')
    .replace(/^wr/, 'r')
    .replace(/^ps/, 's')
    .replace(/^wh/, 'w')
    .replace(/^x/, 's')
    .replace(/tch/g, 'ch')
    .replace(/sch/g, 'sh')
    .replace(/(t|s)ion/g, 'shun')
    .replace(/ph/g, 'f')
    .replace(/ck/g, 'k')
    .replace(/qu/g, 'kw')
    // "gh" is silent before a t and at the end (night, high), a g elsewhere (Moghbeli, ghost)
    .replace(/gh(?=t|$)/g, '')
    .replace(/gh/g, 'g')
    .replace(/dg(?=[eiy])/g, 'j')
    .replace(/c(?=[eiy])/g, 's')
  let out = ''
  // a sound said twice with a vowel between is said twice (Supabase: s-p-b-s), once when the letters are doubled
  let vowel = false
  for (let i = 0; i < s.length; i++) {
    const c = s[i]
    const next = s[i + 1]
    let k = ''
    if ('aeiouy'.includes(c) && i > 0) vowel = true
    if ('aeiou'.includes(c)) k = i === 0 ? 'A' : ''
    else if (c === 'y') k = i === 0 ? 'Y' : ''
    else if (c === 'w') k = i === 0 || 'aeiou'.includes(next ?? '') ? 'W' : ''
    else if (c === 'h') k = i === 0 && next && 'aeiou'.includes(next) ? 'H' : ''
    else if (c === 's' && next === 'h') (k = 'X'), i++
    else if (c === 'c' && next === 'h') (k = 'X'), i++
    else if (c === 't' && next === 'h') (k = '0'), i++
    else k = ({ b: 'P', p: 'P', d: 'T', t: 'T', g: 'K', k: 'K', c: 'K', q: 'K', x: 'KS', v: 'F', f: 'F', z: 'S', s: 'S', j: 'J', l: 'L', r: 'R', m: 'M', n: 'N' } as Record<string, string>)[c] ?? ''
    for (const ch of k) {
      if (out[out.length - 1] !== ch || vowel) out += ch
      vowel = false
    }
  }
  return out
}

/** Edits (insert, delete, change) from one string to the other. */
export function editDistance(a: string, b: string): number {
  if (a === b) return 0
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
    prev = cur
  }
  return prev[b.length]
}

/** How far two sound keys may be apart and still be offered: none for short ones, one for most, two for long ones. */
const slack = (len: number) => (len <= 3 ? 0 : len <= 6 ? 1 : 2)

// ---------------------------------------------------------------- finding

export type NameHow = 'listed' | 'spelling' | 'sound'

export interface NameFind {
  /** Where: the transcript's segment and its words from..to (inclusive). */
  seg: number
  from: number
  to: number
  /** The words as written now, and the name they may be. */
  heard: string
  right: string
  nameId: string
  how: NameHow
  /** Source seconds of the words: where to play it, and the key a "not this" is kept by. */
  start: number
  end: number
  /** Everyday words ("notion" for Notion, "leaps in" for Leepson): offered, but not ticked until the person listens. */
  everyday: boolean
}

/** The key a find is remembered by when the person says it isn't the name (kept on the transcript). */
export const notNameKey = (f: { start: number; right: string }) => `${f.start.toFixed(2)}|${nameLetters(f.right)}`

/** A word as letters, without the punctuation around it. */
const bare = (w: string) => w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')

/**
 * Where a transcript's words may be one of the names. `common(word)`: whether a lowercase word is an everyday one
 * (commonWords.ts). Words already spelled right aren't found; neither is a stretch that runs over a pause of 0.7 s or
 * more (a name is said in one go), nor one the person has said isn't the name (`transcript.notNames`).
 */
export function findNames(tr: Transcript, names: readonly Pick<SpaceName, 'id' | 'right' | 'heardAs'>[], common: (word: string) => boolean): NameFind[] {
  const wanted = names
    .map((n) => {
      const letters = nameLetters(n.right)
      const key = soundKey(n.right)
      return { n, letters, key, words: n.right.trim().split(/\s+/).length, heard: new Set(n.heardAs.map(nameLetters).filter((h) => h.length >= 2)) }
    })
    .filter((n) => n.letters.length >= 2)
  if (!wanted.length) return []
  const not = new Set(tr.notNames ?? [])
  const finds: Array<NameFind & { rank: number }> = []
  tr.segments.forEach((seg, si) => {
    const ws = seg.words
    for (let i = 0; i < ws.length; i++) {
      if (!nameLetters(ws[i].w)) continue
      let letters = ''
      let written = ''
      const parts: string[] = []
      const everydays: boolean[] = []
      for (let j = i; j < Math.min(ws.length, i + 4); j++) {
        if (j > i && ws[j].start - ws[j - 1].end >= 0.7) break
        const piece = nameLetters(ws[j].w)
        if (!piece) break
        letters += piece
        parts.push(piece)
        // a contraction ("don't") is an everyday word too
        everydays.push(/['’]/.test(ws[j].w) || common(piece))
        written += (j > i ? ' ' : '') + bare(ws[j].w)
        for (const x of wanted) {
          if (parts.length > x.words + 2) continue
          // already written right, on its own or with words around it
          if (written === x.n.right.trim() || (parts.length > 1 && written.includes(x.n.right.trim()))) continue
          let how: NameHow | null = null
          let rank = 0
          if (x.heard.has(letters)) (how = 'listed'), (rank = 3)
          else if (letters === x.letters) (how = 'spelling'), (rank = 3)
          else {
            // by sound: never an everyday word on its own, and a run of them only when it sounds just the same
            const everyday = everydays.every(Boolean)
            if (parts.length === 1 && everyday) continue
            // about the name's length: not the name and the word after it
            if (letters.length < x.letters.length * 0.7 || letters.length > x.letters.length * 1.4) continue
            const key = soundKey(letters)
            if (key.length < 3 || x.key.length < 3) {
              // a short-sounding name (Niamh, Okta): one letter off, and never an everyday word
              if (everyday || x.letters.length < 4 || editDistance(letters, x.letters) !== 1) continue
              how = 'sound'
              rank = 1.5
            } else {
              const d = editDistance(key, x.key)
              const allowed = everyday ? (x.key.length >= 4 ? 0 : -1) : slack(x.key.length)
              if (d > allowed) continue
              // and spelled not too far from it either: sounds alike, written alike
              const near = 1 - editDistance(letters, x.letters) / Math.max(letters.length, x.letters.length)
              // two sounds off ("hypervelocity" for Perplexity) needs the spelling closer still
              if (near < (d >= 2 ? 0.7 : 0.5)) continue
              how = 'sound'
              rank = 1 + near - d / 10
            }
          }
          const f = { seg: si, from: i, to: j, heard: written, right: x.n.right.trim(), nameId: x.n.id, how, start: ws[i].start, end: ws[j].end, rank, everyday: everydays.every(Boolean) }
          if (!not.has(notNameKey(f))) finds.push(f)
        }
      }
    }
  })
  // where finds overlap, the surest, then the longest, then the closest
  finds.sort((a, b) => b.rank - a.rank || b.to - b.from - (a.to - a.from) || a.seg - b.seg || a.from - b.from)
  const taken = new Set<string>()
  const kept: NameFind[] = []
  for (const f of finds) {
    const cells = Array.from({ length: f.to - f.from + 1 }, (_, k) => `${f.seg}:${f.from + k}`)
    if (cells.some((c) => taken.has(c))) continue
    cells.forEach((c) => taken.add(c))
    const { rank: _rank, ...out } = f
    kept.push(out)
  }
  return kept.sort((a, b) => a.seg - b.seg || a.from - b.from)
}

// ---------------------------------------------------------------- changing

export interface NameChange {
  seg: number
  from: number
  to: number
  /** What the words become. */
  right: string
}

/** The words that replace words[from..to]: the right spelling, over the same time, keeping the punctuation around it. */
function replacement(old: TranscriptWord[], right: string): TranscriptWord[] {
  const lead = /^[^\p{L}\p{N}]*/u.exec(old[0].w)![0]
  const trail = /[^\p{L}\p{N}]*$/u.exec(old[old.length - 1].w)![0]
  const parts = right.trim().split(/\s+/)
  const start = old[0].start
  const end = old[old.length - 1].end
  if (parts.length === old.length) return old.map((w, k) => ({ ...w, w: (k === 0 ? lead : '') + parts[k] + (k === parts.length - 1 ? trail : '') }))
  const step = (end - start) / parts.length
  return parts.map((p, k) => ({ w: (k === 0 ? lead : '') + p + (k === parts.length - 1 ? trail : ''), start: round4(start + k * step), end: round4(k === parts.length - 1 ? end : start + (k + 1) * step) }))
}
const round4 = (v: number) => Math.round(v * 1e4) / 1e4

/** The transcript with the changes made (later ones in a segment first, so the indexes hold). */
export function renameInTranscript(tr: Transcript, changes: readonly NameChange[]): Transcript {
  const segments = tr.segments.map((s) => ({ ...s, words: [...s.words] }))
  const touched = new Set<number>()
  for (const c of [...changes].sort((a, b) => b.seg - a.seg || b.from - a.from)) {
    const s = segments[c.seg]
    if (!s || c.from < 0 || c.to >= s.words.length || c.to < c.from || !c.right.trim()) continue
    s.words.splice(c.from, c.to - c.from + 1, ...replacement(s.words.slice(c.from, c.to + 1), c.right))
    touched.add(c.seg)
  }
  for (const i of touched) segments[i].text = segments[i].words.map((w) => w.w).join(' ')
  return { ...tr, segments }
}

/**
 * Change words of an asset's transcript to names, and the same words in captions already made from it (a caption's
 * words are found at the same time on the timeline, written the same way). Changes nothing else.
 */
export function renameWords(p: Project, assetId: string, changes: readonly NameChange[]): Project {
  const asset = p.assets[assetId]
  const tr = asset?.transcript
  if (!tr || !changes.length) return p
  return { ...p, tracks: renameCaptions(p, assetId, changes), assets: { ...p.assets, [assetId]: { ...asset, transcript: renameInTranscript(tr, changes) } } }
}

/**
 * The project's tracks with the changes made in the captions made from this asset's transcript (`p.tracks` itself
 * when no caption has those words). Read before the transcript changes. A caption whose text was rewritten by hand
 * keeps its text where the old words aren't in it.
 */
export function renameCaptions(p: Project, assetId: string, changes: readonly NameChange[]): Project['tracks'] {
  const tr = p.assets[assetId]?.transcript
  if (!tr || !changes.length) return p.tracks
  // where each change is heard on the timeline, from every clip of this asset (before the transcript changes)
  const spots: Array<{ start: number; end: number; old: string[]; right: string }> = []
  for (const track of p.tracks)
    for (const it of track.items) {
      if ((it.type !== 'video' && it.type !== 'audio') || it.assetId !== assetId) continue
      const words = itemWords(p, it.id)
      for (const c of changes) {
        const seg = tr.segments[c.seg]
        if (!seg) continue
        const old = seg.words.slice(c.from, c.to + 1)
        if (!old.length) continue
        const a = old[0].start
        const b = old[old.length - 1].end
        const heard = words.filter((w) => w.srcStart >= a - 1e-3 && w.srcEnd <= b + 1e-3)
        if (heard.length !== old.length) continue
        spots.push({ start: Math.min(...heard.map((w) => w.start)), end: Math.max(...heard.map((w) => w.end)), old: old.map((w) => nameLetters(w.w)), right: c.right })
      }
    }
  if (!spots.length) return p.tracks
  let changed = false
  const tracks = p.tracks.map((t) => {
    if (t.kind !== 'caption') return t
    // the track's captions in time order, as copies to change; a name may run from one caption into the next
    const caps = t.items
      .map((it, idx) => ({ it, idx }))
      .filter((x): x is { it: CaptionItem; idx: number } => x.it.type === 'caption' && !!x.it.words?.length)
      .sort((a, b) => a.it.start - b.it.start)
      .map((x) => ({ idx: x.idx, start: x.it.start, duration: x.it.duration, words: [...x.it.words!], text: x.it.text, touched: false }))
    if (!caps.length) return t
    for (const s of spots) {
      const flat = caps.flatMap((c, ci) => c.words.map((w, wi) => ({ ci, wi, w, abs: c.start + w.start, absEnd: c.start + w.end })))
      const k = flat.findIndex((x, k) => Math.abs(x.abs - s.start) < 0.08 && s.old.every((o, m) => flat[k + m] && nameLetters(flat[k + m].w.w) === o))
      if (k < 0) continue
      const run = flat.slice(k, k + s.old.length)
      const first = caps[run[0].ci]
      const lastEnd = run[run.length - 1].absEnd
      // later captions give up their part of the name; one left with no words goes, and the first caption runs on
      for (const ci of [...new Set(run.map((x) => x.ci))].slice(1)) {
        const c = caps[ci]
        const mine = run.filter((x) => x.ci === ci)
        const was = mine.map((x) => x.w.w).join(' ')
        c.words = c.words.filter((_, wi) => !mine.some((x) => x.wi === wi))
        c.text = c.text.includes(was) ? c.text.replace(was, '').replace(/\s+/g, ' ').trim() : c.text
        c.touched = true
        if (!c.words.length) first.duration = Math.max(first.duration, round4(lastEnd - first.start))
      }
      const mine = run.filter((x) => x.ci === run[0].ci)
      const was = mine.map((x) => x.w.w).join(' ')
      const now = replacement(
        run.map((x) => ({ w: x.w.w, start: x.abs - first.start, end: x.absEnd - first.start })),
        s.right,
      ).map((w) => ({ ...w, start: round4(Math.min(w.start, first.duration)), end: round4(Math.min(w.end, first.duration)) }))
      const at = mine[0].wi
      first.words = [...first.words.slice(0, at), ...now, ...first.words.slice(at + mine.length)]
      const nowText = now.map((w) => w.w).join(' ')
      if (first.text.includes(was)) first.text = first.text.replace(was, nowText)
      first.touched = true
    }
    if (!caps.some((c) => c.touched)) return t
    changed = true
    const byIdx = new Map(caps.map((c) => [c.idx, c]))
    const items = t.items.flatMap((it, idx) => {
      const c = byIdx.get(idx)
      if (!c?.touched) return [it]
      if (!c.words.length) return []
      return [{ ...it, duration: c.duration, words: c.words, text: c.text } as CaptionItem]
    })
    return { ...t, items }
  })
  return changed ? tracks : p.tracks
}

/** Where a word of the transcript starting at `srcStart` is (the editor's words carry their source start). */
export function wordSpot(tr: Transcript, srcStart: number): { seg: number; i: number } | null {
  for (let s = 0; s < tr.segments.length; s++) {
    const i = tr.segments[s].words.findIndex((w) => Math.abs(w.start - srcStart) < 1e-6)
    if (i >= 0) return { seg: s, i }
  }
  return null
}

/** Remember that these finds aren't the name, so they aren't offered again. */
export function notNames(tr: Transcript, finds: ReadonlyArray<{ start: number; right: string }>): Transcript {
  const keys = new Set([...(tr.notNames ?? []), ...finds.map(notNameKey)])
  return { ...tr, notNames: [...keys].slice(-2000) }
}

