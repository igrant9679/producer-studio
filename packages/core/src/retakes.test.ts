// "Edit my recording": what the cut plan finds in a recording of someone talking, and what applying it does.
import { describe, expect, it } from 'vitest'
import { addAsset, addItem, createProject, createVideoItem, findItem, itemEnd } from './index'
import { applyCutPlan, buildCutPlan, findRepeats, planCutSeconds, planRanges } from './retakes'
import type { Asset, Transcript, TranscriptWord } from './types'

/**
 * Words at a steady pace (0.3 s a word, 0.05 s between), with `| n` meaning a pause of n seconds before the next
 * word. Times are source seconds from `t0`.
 */
function said(script: string, t0 = 0.4): TranscriptWord[] {
  const out: TranscriptWord[] = []
  let t = t0
  for (const tok of script.split(/\s+/).filter(Boolean)) {
    const pause = /^\|(\d+(?:\.\d+)?)$/.exec(tok)
    if (pause) {
      t += Number(pause[1])
      continue
    }
    out.push({ w: tok, start: Math.round(t * 1000) / 1000, end: Math.round((t + 0.3) * 1000) / 1000 })
    t += 0.35
  }
  return out
}
const transcriptOf = (words: TranscriptWord[]): Transcript => ({ language: 'en', engine: 'whisper', segments: [{ start: words[0].start, end: words[words.length - 1].end, text: words.map((w) => w.w).join(' '), words }] })
const clip = (words: TranscriptWord[], end = words[words.length - 1].end + 0.4) => ({ itemId: 'it1', assetId: 'as1', range: { start: 0, end } })

describe('finding what to cut', () => {
  it('a false start inside a line: “so by this point, so by this point in time” keeps the second', () => {
    const words = said('This entire video was edited by Claude. |0.6 So by this point, so by this point in time, unless you have been living under a rock.')
    const plan = buildCutPlan(transcriptOf(words), clip(words))
    const restarts = plan.cuts.filter((c) => c.kind === 'restart')
    expect(restarts).toHaveLength(1)
    expect(restarts[0].text).toBe('So by this point,')
    // cut up to where the second take starts, never inside a word
    const second = words.find((w, i) => i > 8 && w.w === 'so')!
    expect(restarts[0].end).toBe(second.start)
    expect(words.some((w) => w.start === restarts[0].start)).toBe(true)
    expect(restarts[0].reason).toMatch(/^said again at 0:\d\d$/)
  })

  it('a line said back by somebody else is an answer: only one person’s own repeat is a retake', () => {
    const one = said('We launched in twenty twenty with three people.')
    const two = said('We launched in twenty twenty with three people.', one[one.length - 1].end + 1)
    const of = (a?: string, b?: string): Transcript => ({ language: 'en', engine: 'whisper', segments: [[one, a], [two, b]].map(([w, speaker]) => ({ ...transcriptOf(w as TranscriptWord[]).segments[0], ...(speaker ? { speaker: speaker as string } : {}) })) })
    const retakes = (t: Transcript) => buildCutPlan(t, clip([...one, ...two])).groups.length
    expect([retakes(of('Sam', 'Ada')), retakes(of('Sam', 'Sam')), retakes(of())]).toEqual([0, 1, 1])
  })

  it('a line said whole, then begun again and given up: the whole one stays, and the go that stopped is cut', () => {
    const words = said('We talk about the name of the show. |0.9 We talk about the name |1 And that was really drawn from a feeling.')
    const plan = buildCutPlan(transcriptOf(words), clip(words))
    expect(plan.groups.map((g) => [g.takes.map((t) => t.text), g.keep])).toEqual([[['We talk about the name of the show.', 'We talk about the name'], 0]])
    const cut = plan.cuts.filter((c) => c.kind === 'retake')
    expect(cut.map((c) => [c.text, c.reason])).toEqual([['We talk about the name', 'the take at 0:00 is kept']])
    // and said whole once more after that: the last whole one stays
    const again = said('We talk about the name of the show. |0.9 We talk about the name |1 We talk about the name of the show. |1 It grew.')
    expect(findRepeats(again).map((g) => [g.takes.length, g.keep])).toEqual([[3, 2]])
  })

  // found by the scoring (step 44): real recordings with lines said again at known places
  const left = (words: TranscriptWord[], plan = buildCutPlan(transcriptOf(words), clip(words))) => words.filter((w) => !plan.cuts.some((c) => c.on && c.kind !== 'pause' && c.start <= w.start + 0.01 && c.end >= w.end - 0.01)).map((w) => w.w).join(' ')

  it('a long line said again in one breath is a restart too', () => {
    const words = said('And then freshman year of college actually I took a very good class on and then freshman year of college actually I took a very good class on different issues.')
    expect(left(words)).toBe('and then freshman year of college actually I took a very good class on different issues.')
  })

  it('a second go that runs straight on into something new: only the go is cut, never the words said once', () => {
    const words = said('They all have a military background and I come from a more raw technical background and they go well together. |0.2 They all have a military background and I come from a more raw, I think we will work together great and I hope to be the one who really is that expert.')
    const plan = buildCutPlan(transcriptOf(words), clip(words))
    expect(plan.groups.map((g) => [g.takes.length, g.keep, g.takes[1].text])).toEqual([[2, 0, 'They all have a military background and I come from a more raw,']])
    expect(left(words)).toBe('They all have a military background and I come from a more raw technical background and they go well together. I think we will work together great and I hope to be the one who really is that expert.')
    // the AI may still keep the second: then the first goes, all of it named
    const other = buildCutPlan(transcriptOf(words), clip(words), { decisions: { [plan.groups[0].id]: { keep: 1 } } })
    expect(other.cuts.find((c) => c.kind === 'retake')!.text).toMatch(/go well together\.$/)
  })

  it('a pause inside the first take: the cut names every word it takes, and a third take is seen', () => {
    const first = 'I am also the |0.5 science lead, so I help to share the data that we get with the public.'
    const two = said(`${first} |0.6 I am also the science lead, so I help to share the data.`)
    const plan = buildCutPlan(transcriptOf(two), clip(two))
    expect(plan.groups.map((g) => g.takes.map((t) => t.text))).toEqual([['I am also the science lead, so I help to share the data that we get with the public.', 'I am also the science lead, so I help to share the data.']])
    const three = said(`${first} |0.6 I am also the science lead, so I help to share the data. |0.6 I am also the science lead, so I help to share the data that we get with everyone. |0.6 We grew.`)
    expect(findRepeats(three).map((g) => [g.takes.length, g.keep])).toEqual([[3, 2]])
    expect(left(three)).toBe('I am also the science lead, so I help to share the data that we get with everyone. We grew.')
  })

  // found by the first paid scoring (26 Dec 2026)
  const lesson = 'You learn a lot about not just -- |0.2 it’s not just about me. It’s about my teammates, as well, and lifting them up. And |0.5 you learn a lot about not just -- it’s not just about me. '
  it('a second go given up where the first went on: the first stays, and the words the second gave up on go with it', () => {
    const words = said(`${lesson}It’s about -- |0.5 that’s something that is really important to know.`)
    const plan = buildCutPlan(transcriptOf(words), clip(words))
    expect(plan.groups.filter((g) => g.kind === 'retake').map((g) => [g.keep, g.takes[1].text])).toEqual([[0, 'you learn a lot about not just -- it’s not just about me. It’s about --']])
    // the false start inside the first goes too, and "it's" stays with the words it belongs to
    expect(left(words)).toBe('You learn a lot about it’s not just about me. It’s about my teammates, as well, and lifting them up. And that’s something that is really important to know.')
  })

  it('keeping the last take never takes what was said only once before it', () => {
    const words = said(`${lesson}It is something that is really important to know.`)
    const plan = buildCutPlan(transcriptOf(words), clip(words))
    expect(plan.groups.find((g) => g.kind === 'retake')!.keep).toBe(1)
    expect(left(words)).toContain('It’s about my teammates, as well, and lifting them up.')
    // words said again after the next go do go with the take
    const twice = said('We launched it in the spring. |0.6 It took us three years to build. |0.6 We launched it in the spring. |0.6 It took us three years to build. |0.6 Then it grew.')
    expect(left(twice)).toBe('We launched it in the spring. It took us three years to build. Then it grew.')
  })

  it('a long run of words said again after a pause, in the middle of a sentence, is a restart', () => {
    const words = said('you know, they didn’t just stretch the academics, but also the arts, music, |0.5 and |0.5 they didn’t just stretch |0.4 the academics, but also the arts, music, and performing arts.')
    expect(left(words)).toBe('you know, they didn’t just stretch the academics, but also the arts, music, and performing arts.')
    // whole sentences said three times are takes, for the AI to choose between
    const three = said('We launched it in the spring of last year. |0.6 We launched it in the spring of last year. |0.6 We launched it in the spring of last year.')
    expect(findRepeats(three).map((g) => [g.kind, g.takes.length])).toEqual([['retake', 3]])
  })

  it('a second go that says the start again and stops, full stop and all, is the one to cut', () => {
    const words = said('There has never really been a time when I didn’t want to be an astronaut, going back as far as I can remember. |0.5 There has never really been a time when I didn’t want to be an astronaut. I think the spark was a visit.')
    expect(findRepeats(words).map((g) => [g.takes.length, g.keep])).toEqual([[2, 0]])
    expect(left(words)).toBe('There has never really been a time when I didn’t want to be an astronaut, going back as far as I can remember. I think the spark was a visit.')
  })

  it('a list whose parts begin alike is not a false start; a small word or a break between two goes is', () => {
    const list = said('I grew up in Minnesota, we have flooding, we have drought, there are no landslides.')
    expect(findRepeats(list)).toEqual([])
    expect(left(said('Here we have the, we have drought most years.'))).toBe('Here we have drought most years.')
    expect(left(said('Here we have flood-- we have drought most years.'))).toBe('Here we have drought most years.')
  })

  it('a refrain that ends another way is two takes, for the AI to choose between', () => {
    const words = said('We launched in the spring with a very small team of three people. |0.8 We launched in the spring with a very small team of good friends.')
    expect(findRepeats(words).map((g) => [g.takes.length, g.keep])).toEqual([[2, 1]])
  })

  it('lines that only begin alike are not a go that was given up', () => {
    const groups = (s: string) => findRepeats(said(s)).length
    // the sentence goes on after a breath
    expect(groups('We have our own little fire department here on site. |0.6 We have our own little |0.6 clinic too.')).toBe(0)
    // three words are too few to tell
    expect(groups('We went to Rome in the spring that year. |0.6 We went to |0.6 Paris after that.')).toBe(0)
    // a short sentence, finished
    expect(groups('We talk about the name of the show a lot. |0.6 We talk about names. |0.6 And then.')).toBe(0)
    expect(groups('We talk about the name every single week here. |0.6 We talk about the name. |0.6 And then.')).toBe(0)
  })

  it('a line said in two breaths, then again: the second go keeps its first words', () => {
    const words = said('So we |0.5 were kind of inspired by shows like |0.9 So we |0.5 were kind of inspired by shows like that. |0.8 I loved them.')
    const plan = buildCutPlan(transcriptOf(words), clip(words))
    const ranges = planRanges(plan)
    const left = words.filter((w) => !ranges.some((r) => r.start <= (w.start + w.end) / 2 && (w.start + w.end) / 2 < r.end)).map((w) => w.w)
    expect(left.join(' ')).toBe('So we were kind of inspired by shows like that. I loved them.')
  })

  it('a line said again after a pause keeps the last complete take; three takes chain into one group', () => {
    const words = said('We launched in twenty twenty. |1.2 We launched in twenty twenty one with three people. |0.8 We launched in twenty twenty one with three people and no money. |0.7 It grew fast.')
    const groups = findRepeats(words)
    expect(groups).toHaveLength(1)
    expect(groups[0].kind).toBe('retake')
    expect(groups[0].takes.map((t) => t.text)).toEqual(['We launched in twenty twenty.', 'We launched in twenty twenty one with three people.', 'We launched in twenty twenty one with three people and no money.'])
    expect(groups[0].keep).toBe(2)
    const plan = buildCutPlan(transcriptOf(words), clip(words))
    const retakes = plan.cuts.filter((c) => c.kind === 'retake')
    expect(retakes.map((c) => c.text)).toEqual(['We launched in twenty twenty.', 'We launched in twenty twenty one with three people.'])
    // each earlier take goes up to the start of the next one: the pause after it goes too
    expect(retakes[0].end).toBe(groups[0].takes[1].start)
    expect(retakes[1].end).toBe(groups[0].takes[2].start)
    // the kept take and the line after it stay
    const kept = groups[0].takes[2]
    expect(planRanges(plan).some((r) => r.start < kept.end && r.end > kept.start)).toBe(false)
  })

  it('the AI can keep an earlier take, or say a repeat was meant', () => {
    const words = said('Our price is ninety dollars. |1 Our price is ninety nine dollars a month. |0.8 That covers everything.')
    const g = findRepeats(words)[0]
    const keepFirst = buildCutPlan(transcriptOf(words), clip(words), { decisions: { [g.id]: { keep: 0, why: 'the second take misstates the price' } } })
    expect(keepFirst.decidedBy).toBe('ai')
    const cut = keepFirst.cuts.filter((c) => c.kind === 'retake')
    expect(cut.map((c) => c.text)).toEqual(['Our price is ninety nine dollars a month.'])
    expect(cut[0].reason).toMatch(/the take at 0:\d\d is kept/)
    expect(keepFirst.groups[0].why).toBe('the second take misstates the price')
    const meant = buildCutPlan(transcriptOf(words), clip(words), { decisions: { [g.id]: { keep: -1 } } })
    expect(meant.cuts.filter((c) => c.kind === 'retake')).toEqual([])
  })

  it('pauses of half a second or more are cut, keeping a breath at each side; short ones stay', () => {
    const words = said('|1.4 Hello there. |0.3 This is quick. |1.8 And this comes later.')
    const plan = buildCutPlan(transcriptOf(words), { itemId: 'it1', assetId: 'as1', range: { start: 0, end: words[words.length - 1].end + 2 } })
    const pauses = plan.cuts.filter((c) => c.kind === 'pause')
    expect(pauses.map((p) => p.reason)).toEqual(['silence before you start, 1.8 s', 'pause, 1.9 s', 'silence at the end, 2.0 s'])
    const mid = pauses[1]
    const before = words.find((w) => w.w === 'quick.')!
    const after = words.find((w) => w.w === 'And')!
    expect(mid.start).toBeCloseTo(before.end + 0.12, 3)
    expect(mid.end).toBeCloseTo(after.start - 0.12, 3)
    // the 0.35 s gap after "there." is not a cut
    expect(pauses.some((p) => p.start > words[1].end - 0.01 && p.end < words[2].start + 0.01)).toBe(false)
  })

  it('filler words are cut and named', () => {
    const words = said('So um this is uh the plan.')
    const plan = buildCutPlan(transcriptOf(words), clip(words))
    expect(plan.cuts.filter((c) => c.kind === 'filler').map((c) => c.reason)).toEqual(['“um”', '“uh”'])
  })

  it('a filler said in one breath with the words on both sides is left in, and says why, where the sound is known', () => {
    const words = said('So the um plan is |0.3 uh simple.').map((w) => ({ ...w, end: w.start + (w.w === 'is' ? 0.3 : 0.35) }))
    const timed = { ...transcriptOf(words), sounds: [] }
    const of = (t: Transcript) => buildCutPlan(t, clip(words)).cuts.filter((c) => c.kind === 'filler').map((c) => [c.on, c.reason])
    expect(of(timed)).toEqual([[false, '“um”, left in: it runs into the words on both sides'], [true, '“uh”']])
    // times that hide the pauses can't say that
    expect(of(transcriptOf(words))).toEqual([[true, '“um”'], [true, '“uh”']])
  })

  it('a cut line leaves a breath of the quiet before the take that stays, where the sound is known', () => {
    const words = said('We launched in twenty twenty. |1.2 We launched in twenty twenty one with three people.')
    const second = words.filter((w) => w.w === 'We')[1]
    const end = (sounds?: Transcript['sounds']) => buildCutPlan({ ...transcriptOf(words), sounds }, clip(words)).cuts.find((c) => c.kind !== 'pause')!.end
    expect(end()).toBe(second.start)
    expect(end([])).toBeCloseTo(second.start - 0.08, 3)
  })

  it('a pause with a sound in it is cut around the sound', () => {
    const words = said('One two. |3 Three four.')
    const from = words[1].end
    const t = { ...transcriptOf(words), sounds: [{ start: from + 1, end: from + 1.5 }] }
    const pauses = buildCutPlan(t, clip(words)).cuts.filter((c) => c.reason.startsWith('pause,') && c.start > from)
    expect(pauses.map((c) => [c.start, c.end].map((x) => Math.round((x - from) * 100) / 100))).toEqual([[0.12, 0.88], [1.62, 2.93]])
    expect(pauses[0].reason).toBe('pause, 1.0 s')
  })

  it('a list that starts every line the same way is left alone; one word said twice is not a restart', () => {
    const words = said('We cut the pauses. |0.6 We add the captions and music. |0.6 It is very very good.')
    const plan = buildCutPlan(transcriptOf(words), clip(words))
    expect(plan.cuts.filter((c) => c.kind === 'retake' || c.kind === 'restart')).toEqual([])
  })

  it('only the part of the recording the clip shows is planned', () => {
    const words = said('First part here. |1 So the middle, so the middle part. |1 Last part here.')
    const middleStart = words.find((w) => w.w === 'So')!.start - 0.1
    const middleEnd = words.find((w) => w.w === 'part.' && w.start > middleStart)!.end + 0.1
    const plan = buildCutPlan(transcriptOf(words), { itemId: 'it1', assetId: 'as1', range: { start: middleStart, end: middleEnd } })
    expect(plan.lines.map((l) => l.text)).toEqual(['So the middle, so the middle part.'])
    expect(plan.cuts.every((c) => c.end > middleStart && c.start < middleEnd)).toBe(true)
    expect(planRanges(plan).every((r) => r.start >= middleStart && r.end <= middleEnd)).toBe(true)
  })
})

describe('applying the plan', () => {
  const recording = (words: TranscriptWord[], duration: number): { project: ReturnType<typeof createProject>; itemId: string } => {
    const asset: Asset = { id: 'as1', kind: 'video', name: 'me talking', src: '', duration, width: 1920, height: 1080, hasAudio: true, transcript: transcriptOf(words) }
    let p = addAsset(createProject({ id: 'p1', name: 'Recording' }), asset)
    const item = createVideoItem(asset, 0, { duration })
    p = addItem(p, item)
    return { project: p, itemId: item.id }
  }

  it('cuts every switched-on stretch, the timeline closes up, and a switched-off cut stays', () => {
    const words = said('This entire video was edited by Claude. |0.6 So by this point, so by this point in time, unless you have been living under a rock. |1.5 Thanks.')
    const duration = words[words.length - 1].end + 0.5
    const { project, itemId } = recording(words, duration)
    const plan = { ...buildCutPlan(transcriptOf(words), { itemId, assetId: 'as1', range: { start: 0, end: duration } }) }
    const total = planCutSeconds(plan)
    expect(total).toBeGreaterThan(1.5)
    const after = applyCutPlan(project, plan)
    const main = after.tracks.find((t) => t.main)!
    const end = Math.max(...main.items.map((i) => itemEnd(i)))
    expect(end).toBeCloseTo(duration - total, 2)
    // switch the false start off: less is cut
    const restart = plan.cuts.find((c) => c.kind === 'restart')!
    const on = new Set(plan.cuts.filter((c) => c.id !== restart.id).map((c) => c.id))
    expect(planCutSeconds(plan, on)).toBeCloseTo(total - (restart.end - restart.start), 2)
    const partial = applyCutPlan(project, plan, on)
    const partialEnd = Math.max(...partial.tracks.find((t) => t.main)!.items.map((i) => itemEnd(i)))
    expect(partialEnd).toBeGreaterThan(end)
  })

  it('does nothing when the clip is gone or shows other media', () => {
    const words = said('Hello. |1 Hello again.')
    const { project, itemId } = recording(words, 4)
    const plan = buildCutPlan(transcriptOf(words), { itemId, assetId: 'as1', range: { start: 0, end: 4 } })
    expect(applyCutPlan(project, { ...plan, itemId: 'gone' })).toBe(project)
    expect(applyCutPlan(project, { ...plan, assetId: 'other' })).toBe(project)
    expect(findItem(project, itemId)).not.toBeNull()
  })
})
