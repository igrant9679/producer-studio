// Recipes (roadmap step 15): the choices kept, read back from an edit, put on another recording, and their price.
import { describe, expect, it } from 'vitest'
import {
  type Asset, type Beat, CUT_KINDS, DEFAULT_STEPS, MAX_SHORTS, type Project, type RecipeSteps, type Transcript, type TranscriptWord,
  applyCutPlan, buildCutPlan, captionStyleFromPreset, captionsFor, cleanSteps, editedLength, mainTrack, projectRecording, recipeBeats,
  recipeFromProject, recipeIsEmpty, recipePrice, recipeProject, recipeSays, recipeTokens, runCaptions, runCuts, runPicture, shortProject,
} from './index'

/** Words 0.3 s long, 0.05 s between; `|n` is a pause. */
function said(script: string): TranscriptWord[] {
  const out: TranscriptWord[] = []
  let t = 0.4
  for (const tok of script.split(/\s+/).filter(Boolean)) {
    if (tok.startsWith('|')) t += Number(tok.slice(1))
    else {
      out.push({ w: tok, start: Math.round(t * 1000) / 1000, end: Math.round((t + 0.3) * 1000) / 1000 })
      t += 0.35
    }
  }
  return out
}
const words = said('Our price is ninety dollars. |1 Our price is ninety nine dollars a month. |1.5 That covers um everything you could want |1.5 and nothing more.')
const transcript = { language: 'en', engine: 'whisper', sounds: [], segments: [{ start: words[0].start, end: words.at(-1)!.end, text: words.map((w) => w.w).join(' '), words }] } as unknown as Transcript
const duration = words.at(-1)!.end + 0.5
const asset = (o: Partial<Asset> = {}): Asset => ({ id: 'a1', kind: 'video', name: 'talk.mp4', src: '/a', duration, width: 1921, height: 1080, fps: 30, hasAudio: true, transcript, ...o }) as Asset
const start = (o: Partial<Asset> = {}) => recipeProject(asset(o), 'Talk (Weekly)')
const planOf = (p: Project, itemId: string) => buildCutPlan(p.assets.a1.transcript!, { itemId, assetId: 'a1', range: { start: 0, end: duration } })
const steps = (o: Partial<RecipeSteps> = {}): RecipeSteps => ({ cuts: [], zooms: 'none', voice: false, look: null, captions: null, graphics: false, cutaways: false, shorts: 0, posts: false, ...o })

describe('the steps kept', () => {
  it('drop what is not known and keep the number of shorts in range', () => {
    expect(cleanSteps({ cuts: ['filler', 'retake', 'everything'], zooms: 'wild', voice: 'yes', look: 'nope', captions: { from: 'style' }, graphics: 1, cutaways: true, shorts: 99, posts: true })).toEqual(
      steps({ cuts: ['retake', 'filler'], captions: { from: 'brand' }, cutaways: true, shorts: MAX_SHORTS, posts: true }),
    )
    expect(cleanSteps(null)).toEqual(steps())
    expect(cleanSteps({ shorts: -3 }).shorts).toBe(0)
  })
  it('words to post alone are nothing to run; any other step is', () => {
    expect(recipeIsEmpty(steps({ posts: true }))).toBe(true)
    for (const o of [{ cuts: CUT_KINDS }, { zooms: 'quick' }, { voice: true }, { look: 'x' }, { captions: { from: 'brand' } }, { graphics: true }, { cutaways: true }, { shorts: 1 }] as Array<Partial<RecipeSteps>>) expect(recipeIsEmpty(steps(o))).toBe(false)
  })
  it('are said in the order they are done', () => {
    expect(recipeSays(steps({ cuts: ['pause', 'filler'], zooms: 'quick', voice: true, captions: { from: 'brand' }, graphics: true, shorts: 3, posts: true }))).toEqual(['Cut pauses and filler words', 'Quick zooms', 'Polish the voice', 'Captions in your brand’s look', 'Graphics', 'Up to 3 shorts', 'Words to post with the export'])
  })
})

describe('reading the choices back', () => {
  it('an untouched recording: nothing was cut, though a kind it has none of stays on', () => {
    const { project } = start()
    expect(projectRecording(project)).toBe('a1')
    const s = recipeFromProject(project)
    expect(s.cuts).toEqual(['restart'])
    expect(s).toMatchObject({ zooms: 'none', voice: false, look: null, captions: null, graphics: false, cutaways: false })
  })
  it('only the kinds that were cut, the zooms, the look and the captions', () => {
    const { project, itemId } = start()
    const plan = planOf(project, itemId)
    expect(new Set(plan.cuts.filter((c) => c.on).map((c) => c.kind))).toEqual(new Set(['retake', 'pause', 'filler']))
    let p = runCuts(project, plan, ['pause', 'filler']).project
    p = runPicture(p, ['a1'], { zooms: 'quick', look: 'warm-gold' })
    const style = captionStyleFromPreset('clean', p)
    p = runCaptions(p, ['a1'], style).project
    expect(recipeFromProject(p).voice).toBe(false)
    p.assets.a1.name = 'talk (voice polished).mp4'
    const s = recipeFromProject(p)
    expect(s.cuts).toEqual(['restart', 'pause', 'filler'])
    expect(s).toMatchObject({ zooms: 'quick', look: 'warm-gold', voice: true })
    expect(s.captions).toEqual({ from: 'style', style, canvas: { width: p.width, height: p.height } })
    // a translation's captions, listed first, aren't the ones
    const own = p.tracks.find((t) => t.kind === 'caption')!
    p.tracks.unshift({ ...structuredClone(own), id: 'es', language: 'es', captionStyle: { ...structuredClone(style), preset: 'boxed' } } as never)
    expect(recipeFromProject(p).captions).toMatchObject({ style: { preset: style.preset } })
  })
  it('a project with no recording starts from the usual choices', () => {
    const { project } = start({ transcript: undefined })
    expect(recipeFromProject(project)).toEqual(DEFAULT_STEPS)
  })
})

describe('a run', () => {
  it('starts a project the recording’s own size, even numbers only', () => {
    const { project } = start()
    expect([project.width, project.height, project.name]).toEqual([1922, 1080, 'Talk (Weekly)'])
    expect(mainTrack(project)!.items).toHaveLength(1)
    expect(start({ width: undefined, height: undefined }).project).toMatchObject({ width: 1920, height: 1080 })
  })
  it('makes only the chosen kinds of cut, and only those switched on', () => {
    const { project, itemId } = start()
    const plan = planOf(project, itemId)
    const all = runCuts(project, plan, CUT_KINDS)
    expect(all.project.tracks).toEqual(expect.any(Array))
    expect(editedLength(all.project, ['a1'])).toBeCloseTo(editedLength(applyCutPlan(project, plan), ['a1']), 3)
    const fillers = runCuts(project, plan, ['filler'])
    expect(fillers.made).toBe(plan.cuts.filter((c) => c.kind === 'filler' && c.on).length)
    expect(editedLength(fillers.project, ['a1'])).toBeGreaterThan(editedLength(all.project, ['a1']))
    const unsure = { ...plan, cuts: plan.cuts.map((c) => ({ ...c, on: false })) }
    expect(runCuts(project, unsure, ['pause'])).toMatchObject({ made: 0, left: plan.cuts.filter((c) => c.kind === 'pause').length, project })
  })
  it('a saved caption style follows the canvas’s size, and the recipe’s own copy stays as it was', () => {
    const from = { width: 1920, height: 1080 }
    const style = captionStyleFromPreset('clean', from)
    const kept = structuredClone(style)
    const half = captionsFor({ from: 'style', style, canvas: from }, { width: 960, height: 540 }, style)
    expect(half.style.fontSize).toBeCloseTo(style.style.fontSize / 2, 0)
    expect(style).toEqual(kept)
    const tall = captionsFor({ from: 'style', style, canvas: from }, { width: 1080, height: 1920 }, style)
    expect(tall.style.boxWidth!).toBeLessThanOrEqual(1080)
    const brand = captionStyleFromPreset('clean', { width: 100, height: 100 })
    expect(captionsFor({ from: 'brand' }, from, brand)).toBe(brand)
  })
  it('graphics: what the AI switched on, of the wanted kinds; a drawing only when it is already made', () => {
    const beat = (id: string, kind: string, o: Partial<Beat> = {}) => ({ id, on: true, graphic: { kind }, ...o }) as unknown as Beat
    const beats = [beat('stat', 'stat'), beat('off', 'stat', { on: false }), beat('site', 'website'), beat('cut', 'cutaway'), beat('new', 'picture', { on: false }), beat('ticked', 'picture'), beat('old', 'picture', { drawing: { asset: { id: 'd' } } } as never)]
    expect(recipeBeats(beats, { graphics: true, cutaways: false })).toMatchObject({ use: [{ id: 'stat' }, { id: 'old' }], undrawn: 2 })
    expect(recipeBeats(beats, { graphics: false, cutaways: true })).toMatchObject({ use: [{ id: 'cut' }], undrawn: 0 })
  })
  it('a short cuts only the recipe’s kinds', () => {
    const m = { id: 'm', start: 0, end: duration, title: 'T', hook: 'H' } as never
    const len = (cut: Parameters<typeof shortProject>[0]['cut']) => editedLength(shortProject({ asset: asset(), moment: m, name: 'T', cut }), ['a1'])
    expect(len([])).toBeCloseTo(len(false), 3)
    expect(len(['filler'])).toBeLessThan(len([]))
    expect(len(CUT_KINDS)).toBeCloseTo(len(true), 3)
    expect(len(CUT_KINDS)).toBeLessThan(len(['filler']))
  })
})

describe('the price', () => {
  it('counts only what asks the AI, and each recording by its length', () => {
    expect(recipeTokens(steps({ cuts: ['pause', 'filler'], voice: true, captions: { from: 'brand' } }), 600).questions).toBe(0)
    expect(recipeTokens(steps({ cuts: ['retake'] }), 600).questions).toBe(1)
    expect(recipeTokens(steps({ graphics: true }), 600).questions).toBe(2)
    expect(recipeTokens(steps({ cutaways: true }), 90).questions).toBe(6)
    expect(recipeTokens(steps({ shorts: 2 }), 600).questions).toBe(1)
    const s = steps({ cuts: ['retake'], graphics: true, shorts: 3 })
    const one = recipePrice(s, [600], 'anthropic-key', 'claude-opus-5-5')
    expect(one).toBeGreaterThan(0)
    expect(recipePrice(s, [600, 600], 'anthropic-key', 'claude-opus-5-5')).toBeCloseTo(one * 2, 8)
    expect(recipePrice(s, [1200], 'anthropic-key', 'claude-opus-5-5')).toBeGreaterThan(one)
    expect(recipePrice(s, [600], 'anthropic-key', undefined)).toBe(0)
  })
})
