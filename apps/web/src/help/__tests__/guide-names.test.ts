// Help that answers (roadmap step 23): a guide may only name what a screen really shows. Every **name** in a guide
// must be listed with the file that shows it, and that file must still show it: as text in its JSX, or in a string
// (a label, a title, a template's fixed part), read with TypeScript's own parser so a comment never counts.
import fs from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import { COMMON_UI, GUIDES, guideTexts, uiNames } from '../guides'

const SRC = path.resolve(__dirname, '../..')

const ENTITIES: Record<string, string> = { '&amp;': '&', '&nbsp;': ' ', '&rsquo;': '’', '&lsquo;': '‘', '&ldquo;': '“', '&rdquo;': '”', '&hellip;': '…', '&rarr;': '→', '&middot;': '·' }
const decode = (s: string) => s.replace(/&[a-z]+;/g, (e) => ENTITIES[e] ?? e)
const squash = (s: string) => decode(s).replace(/\s+/g, ' ')

const shownCache = new Map<string, string[]>()
/** The pieces of text a source file can put on screen: JSX text, strings and the fixed parts of templates. */
export function shownTexts(file: string): string[] {
  const hit = shownCache.get(file)
  if (hit) return hit
  const full = path.join(SRC, file)
  const source = ts.createSourceFile(full, fs.readFileSync(full, 'utf8'), ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const out: string[] = []
  const walk = (n: ts.Node) => {
    if (ts.isJsxText(n)) out.push(squash(n.text))
    else if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) out.push(squash(n.text))
    else if (ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n)) out.push(squash(n.text))
    else if (ts.isJsxAttribute(n) && n.initializer && ts.isStringLiteral(n.initializer)) out.push(squash(n.initializer.text))
    ts.forEachChild(n, walk)
  }
  walk(source)
  shownCache.set(file, out)
  return out
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/**
 * Does the file show `name`? A name of several words: as whole words in a piece of text ("Ask for approval" in
 * "Ask for approval with this link"). A one-word name could be any word of any sentence, so it must be a whole label
 * on its own ("Save"), or one followed by a count filled in when shown (`Cut ${n}`, `Names (${n})`).
 */
export function shows(file: string, name: string): boolean {
  if (/\s/.test(name.trim())) {
    const re = new RegExp(`(^|[^\\p{L}\\p{N}])${esc(name)}($|[^\\p{L}\\p{N}])`, 'u')
    return shownTexts(file).some((t) => re.test(t))
  }
  const re = new RegExp(`^${esc(name)}(\\s*\\(?)$`, 'u')
  return shownTexts(file).some((t) => re.test(t.trim()))
}

describe('the guides name only what the screens show', () => {
  it('has around fifteen guides, each with a job, a line, steps and somewhere it is offered first', () => {
    expect(GUIDES.length).toBeGreaterThanOrEqual(15)
    expect(new Set(GUIDES.map((g) => g.id)).size).toBe(GUIDES.length)
    for (const g of GUIDES) {
      expect(g.title.length, g.id).toBeGreaterThan(5)
      expect(g.steps.length, g.id).toBeGreaterThanOrEqual(3)
      expect(g.steps.length, `${g.id}: short pages`).toBeLessThanOrEqual(7)
      expect(g.pages.length, g.id).toBeGreaterThan(0)
    }
  })

  for (const g of GUIDES) {
    it(`${g.id}: every name is on its screen`, () => {
      const missing: string[] = []
      const used = new Set<string>()
      for (const text of guideTexts(g)) {
        for (const name of uiNames(text)) {
          used.add(name)
          const file = g.ui?.[name] ?? COMMON_UI[name]
          if (!file) missing.push(`“${name}” is not listed with the file that shows it`)
          else if (!fs.existsSync(path.join(SRC, file))) missing.push(`“${name}”: ${file} no longer exists`)
          else if (!shows(file, name)) missing.push(`“${name}” is no longer shown by ${file}`)
        }
      }
      // a listed name the guide stopped using is a stale entry
      for (const name of Object.keys(g.ui ?? {})) if (!used.has(name)) missing.push(`“${name}” is listed but not used`)
      expect(missing).toEqual([])
    })
  }

  it('reads text, not comments: a name only in a comment does not count', () => {
    const tmp = path.join(SRC, 'help/__tests__/__probe.tsx')
    fs.writeFileSync(tmp, "// Fix everything now\n/* Press Do it all */\nexport const A = () => <button title=\"Keep going\">Make {n} shorts</button>\nexport const b = `Run on ${1} recordings`\n")
    try {
      shownCache.delete('help/__tests__/__probe.tsx')
      const f = 'help/__tests__/__probe.tsx'
      expect(shows(f, 'Fix everything now')).toBe(false)
      expect(shows(f, 'Do it all')).toBe(false)
      expect(shows(f, 'Keep going')).toBe(true)
      expect(shows(f, 'Make')).toBe(true) // a label with a count put in when shown: Make 3 shorts
      expect(shows(f, 'Keep')).toBe(false) // one word inside a label is not a label
      expect(shows(f, 'Run on')).toBe(true)
      expect(shows(f, 'Mak')).toBe(false)
    } finally {
      fs.rmSync(tmp)
    }
  })
})
