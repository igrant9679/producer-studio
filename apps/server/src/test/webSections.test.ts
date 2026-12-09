// A website as B-roll (part 6c), the AI option: the space's AI names the stops as pairs of a part of the page and a
// narration word; code turns them into the scroll with its own rules. When the AI isn't there or fails, code chooses
// and says why.
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { type AiProvider, setProvider } from '../ai/provider'
import { WEB_SECTIONS_SYSTEM, aiScrollChooser, webSectionsPrompt } from '../ai/webSections'
import { type PageSection, planScroll } from '../media/webCapture'
import { setup, signup } from './helpers'

let ws = ''
beforeAll(async () => {
  const t = await setup()
  ws = (await signup(t.app, 'Web sections')).workspaceId
}, 120_000)
afterEach(() => setProvider(undefined))

const H = 720
const sections: PageSection[] = [
  { top: 40, height: 60, kind: 'heading', text: 'Acme makes invoices simple' },
  { top: 900, height: 60, kind: 'heading', text: 'Features' },
  { top: 1800, height: 400, kind: 'picture', text: 'The team dashboard' },
  { top: 2700, height: 60, kind: 'heading', text: 'Plans and prices' },
]
const words = [
  { w: 'Here', start: 0.2 },
  { w: 'is', start: 0.5 },
  { w: 'what', start: 1 },
  { w: 'it', start: 1.3 },
  { w: 'costs', start: 2.5 },
  { w: 'and', start: 4 },
  { w: 'the', start: 4.2 },
  { w: 'overview', start: 5 },
]

function fakeAi(answer: unknown, available = true) {
  const asked: Array<{ system: string; prompt: string }> = []
  setProvider({
    id: 'anthropic-key',
    status: async () => (available ? { available: true, detail: 'fake', model: 'fake' } : { available: false, detail: 'No AI key is set.' }),
    write: async () => '',
    runAgent: async () => ({ text: '' }),
    structured: (async (req: { system: string; prompt: string }) => {
      asked.push(req)
      if (answer instanceof Error) throw answer
      return answer
    }) as AiProvider['structured'],
  } as AiProvider)
  return asked
}

describe('the AI choosing where a website’s scroll stops (part 6c)', () => {
  it('gives the AI the page’s parts and the words with their times, and turns its pairs into stops', async () => {
    const asked = fakeAi({ holds: [{ section: 'S4', word: 'W5' }, { section: 's3', word: 'w8' }, { section: 'S9', word: 'W1' }, { section: 'S2', word: 'W99' }] })
    const why: { note?: string } = {}
    const picks = await aiScrollChooser(ws, why)({ sections, words, duration: 8 })
    expect(asked[0].system).toBe(WEB_SECTIONS_SYSTEM)
    expect(asked[0].prompt).toContain('S4 · heading · 2700 px down: Plans and prices')
    expect(asked[0].prompt).toContain('W5 2.5s costs')
    // ids it made up are dropped
    expect(picks).toEqual([{ section: 3, t: 2.5, word: 'costs' }, { section: 2, t: 5, word: 'overview' }])
    expect(why.note).toBeUndefined()
    // code keeps its rules: only down the page (the dashboard is above the prices, so it is not stopped on)
    const keys = planScroll({ sections, pageHeight: 5000, viewportH: H, duration: 8, words, picks: picks!.map((p) => ({ section: sections[p.section], t: p.t, word: p.word })) })
    expect(keys.slice(1)).toEqual([{ t: 2.5, y: Math.round(2700 - H * 0.18), text: 'Plans and prices', word: 'costs' }])
  })

  it('a word the AI ties to a part is used even when the words don’t match (that’s what the AI is for)', () => {
    const keys = planScroll({ sections, pageHeight: 5000, viewportH: H, duration: 8, words, picks: [{ section: sections[2], t: 2.5, word: 'costs' }, { section: sections[3], t: 5, word: 'overview' }] })
    expect(keys.slice(1).map((k) => k.text)).toEqual(['The team dashboard', 'Plans and prices'])
    // and with no picks that fit, it reads down the page as code would
    expect(planScroll({ sections, pageHeight: 5000, viewportH: H, duration: 8, words, picks: [] }).length).toBeGreaterThan(1)
  })

  it('code chooses, and says why, when the AI isn’t available or fails', async () => {
    fakeAi({ holds: [] }, false)
    const why: { note?: string } = {}
    expect(await aiScrollChooser(ws, why)({ sections, words, duration: 8 })).toBeNull()
    expect(why.note).toMatch(/your AI isn’t available \(No AI key is set\), so code chose where it stops/)
    fakeAi(new Error('overloaded.'))
    const why2: { note?: string } = {}
    expect(await aiScrollChooser(ws, why2)({ sections, words, duration: 8 })).toBeNull()
    expect(why2.note).toMatch(/your AI couldn’t choose where it stops \(overloaded\), so code chose/)
    // nothing to choose from: the AI isn't asked
    const asked = fakeAi({ holds: [] })
    expect(await aiScrollChooser(ws, {})({ sections: [], words, duration: 8 })).toBeNull()
    expect(asked).toEqual([])
  })

  it('the prompt lists the parts top to bottom', () => {
    const p = webSectionsPrompt(sections, words.slice(0, 2), 8)
    expect(p.indexOf('S1 ·')).toBeLessThan(p.indexOf('S4 ·'))
    expect(p).toContain('over the 8.0 s clip')
  })
})
