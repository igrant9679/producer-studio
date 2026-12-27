// The nightly rehearsal's checks and its line (roadmap step 26): code that says whether what came out is right.
import { describe, expect, it } from 'vitest'
import { REHEARSAL_EVERY_NIGHT, REHEARSAL_TURNS, STRETCH_MAX_DAYS, codeMoment, moneyRunsOut, turnSchedule, firstFailure, heardShare, nightBudget, nightLine, nightStatus, planNight, scoreTakes, shortsAgreement, spelledNumbers, turnHistory, turnsLine, usageCost, wholeSentences, type RehearsalNight, type RehearsalStep } from './rehearsal'
import { estimateCost } from './usage'
import type { TranscriptWord } from './types'

/** Words a second apart, starting at `from`. */
const words = (text: string, from = 0): TranscriptWord[] => text.split(' ').map((w, i) => ({ w, start: from + i, end: from + i + 0.8 }))

const step = (id: RehearsalStep['id'], status: RehearsalStep['status'], o: Partial<RehearsalStep> = {}): RehearsalStep => ({ id, status, startedAt: 0, ms: 1000, usd: 0, checks: [], jobs: [], ...o })
const night = (o: Partial<RehearsalNight>): RehearsalNight => ({ id: 'n', day: '2026-12-17', status: 'passed', steps: [], score: null, usd: 0, startedAt: 0, ...o })

describe('a night in a line', () => {
  it('passes when every step that ran passed; a skipped step is not a failure', () => {
    expect(nightStatus([step('upload', 'passed'), step('idea', 'skipped')])).toBe('passed')
    expect(nightStatus([step('upload', 'passed'), step('shorts', 'failed')])).toBe('failed')
  })

  it('says the first failure, why, how many more, and the AI it cost', () => {
    const n = night({
      status: 'failed',
      usd: 0.618,
      finishedAt: 40 * 60_000,
      steps: [
        step('upload', 'passed'),
        step('shorts', 'failed', { checks: [{ what: 'Each short starts and ends on a whole sentence', ok: false }] }),
        step('graphics', 'failed', { error: 'The space’s AI is busy' }),
      ],
    })
    expect(firstFailure(n)?.id).toBe('shorts')
    expect(nightLine(n)).toBe('Making shorts failed: Each short starts and ends on a whole sentence (and 1 more step). $0.62 of AI.')
    expect(nightLine(night({ status: 'passed', usd: 0.5, finishedAt: 40 * 60_000, steps: [step('upload', 'passed'), step('export', 'passed')] }))).toMatch(/^All 2 steps passed in 40 min\. \$0\.50 of AI\.$/)
    expect(nightLine(night({ status: 'stopped', reason: 'the server was stopped for a release', steps: [step('upload', 'passed')] }))).toBe('Stopped after 1 of 11 steps: the server was stopped for a release.')
    expect(nightLine(night({ status: 'running', steps: [step('upload', 'passed')] }))).toBe('Running: 1 of 11 steps done so far.')
  })
})

describe('whole sentences', () => {
  const ws = words('We went up. The view was huge. And then we came home.')
  // We0 went1 up.2 The3 view4 was5 huge.6 And7 then8 we9 came10 home.11

  it('starts after a full stop and ends on one', () => {
    expect(wholeSentences(ws, 3, 6.9)).toMatchObject({ starts: true, ends: true })
    expect(wholeSentences(ws, 0, 2.9)).toMatchObject({ starts: true, ends: true })
  })

  it('names the word a short starts or ends on mid-sentence', () => {
    expect(wholeSentences(ws, 4, 6.9)).toMatchObject({ starts: false, ends: true, first: 'view' })
    expect(wholeSentences(ws, 3, 8.9)).toMatchObject({ starts: true, ends: false, last: 'then' })
  })

  it('isn’t whole where the speaker broke off, even at the recording’s end', () => {
    const off = words('It just made sense for me in terms of --')
    expect(wholeSentences(off, 0, 9.9)).toMatchObject({ starts: true, ends: false, last: 'of' })
    expect(wholeSentences(words('It made sense in terms of...'), 0, 9).ends).toBe(false)
  })

  it('isn’t whole when there are no words inside', () => {
    expect(wholeSentences(ws, 40, 50)).toEqual({ starts: false, ends: false })
  })
})

describe('retakes put in on purpose', () => {
  it('a false start cut from inside the take to keep is not damage; other words cut from it are', () => {
    const w = words('You learn about not just You learn about not just -- it’s not just about me.')
    const p = [{ kind: 'broke' as const, drop: { start: 0, end: 4.8 }, keep: { start: 5, end: 14.8 } }]
    const cut = (start: number, end: number, kind: string) => ({ start, end, on: true, kind })
    expect(scoreTakes(p, w, [cut(0, 5, 'retake'), cut(8, 11, 'restart')])).toMatchObject({ once: 1, damaged: 0 })
    expect(scoreTakes(p, w, [cut(0, 5, 'retake'), cut(5, 7, 'restart')])).toMatchObject({ once: 0, damaged: 1 })
  })
  // a given-up go (0–3), then the whole sentence (4–9)
  const ws = words('They didn’t just stretch They didn’t just stretch the academics.', 0)
  const planted = [{ kind: 'broke' as const, drop: { start: 0, end: 3.8 }, keep: { start: 4, end: 9.8 } }]

  it('scores once when the given-up go is cut and the whole one is left', () => {
    expect(scoreTakes(planted, ws, [{ start: 0, end: 3.9, on: true }])).toEqual({ planted: 1, once: 1, twice: 0, damaged: 0 })
  })

  it('scores twice when the given-up go is left, or its cut is switched off', () => {
    expect(scoreTakes(planted, ws, [])).toMatchObject({ twice: 1 })
    expect(scoreTakes(planted, ws, [{ start: 0, end: 3.9, on: false }])).toMatchObject({ twice: 1 })
  })

  it('scores damaged when a word of the take to keep was cut, even if the other is gone too', () => {
    expect(scoreTakes(planted, ws, [{ start: 0, end: 5, on: true }])).toMatchObject({ damaged: 1, once: 0 })
  })

  it('doesn’t call a filler or a pause taken out of the kept take damage', () => {
    const cuts = [
      { start: 0, end: 3.9, on: true, kind: 'retake' },
      { start: 6, end: 7, on: true, kind: 'filler' },
    ]
    expect(scoreTakes(planted, ws, cuts)).toMatchObject({ once: 1, damaged: 0 })
    expect(scoreTakes(planted, ws, [cuts[0]!, { start: 6, end: 7, on: true, kind: 'restart' }])).toMatchObject({ damaged: 1 })
  })
})

describe('how alike two pickings of shorts are', () => {
  it('is the seconds both picked over the seconds either picked', () => {
    expect(shortsAgreement([{ start: 0, end: 30 }], [{ start: 0, end: 30 }])).toBe(1)
    expect(shortsAgreement([{ start: 0, end: 30 }], [{ start: 15, end: 45 }])).toBe(0.333)
    expect(shortsAgreement([{ start: 0, end: 30 }], [{ start: 60, end: 90 }])).toBe(0)
    // overlapping moments in one picking count once
    expect(shortsAgreement([{ start: 0, end: 30 }, { start: 10, end: 20 }], [{ start: 0, end: 30 }])).toBe(1)
    expect(shortsAgreement([], [{ start: 0, end: 30 }])).toBeNull()
  })
})

describe('how much of what is said is heard', () => {
  it('counts the words heard in order, ignoring case and punctuation', () => {
    expect(heardShare('The view was huge.', 'the view, was huge')).toBe(1)
    expect(heardShare('The view was huge', 'the was huge')).toBe(0.75)
    expect(heardShare('one two three four', 'four three two one')).toBe(0.25)
    expect(heardShare('', 'anything')).toBeNull()
  })
})

describe('what the AI cost', () => {
  it('prices tokens as the Usage page does, and takes a provider’s own figure without pricing its tokens again', () => {
    const tokens = usageCost([
      { metric: 'ai.input_tokens', subject: 'anthropic|claude-opus-5', amount: 10_000 },
      { metric: 'ai.output_tokens', subject: 'anthropic|claude-opus-5', amount: 2_000 },
    ])
    expect(tokens).toBeCloseTo(estimateCost('anthropic', 'claude-opus-5', 10_000, 2_000), 9)
    expect(tokens).toBeGreaterThan(0)
    expect(
      usageCost([
        { metric: 'ai.input_tokens', subject: 'openrouter|qwen', amount: 10_000 },
        { metric: 'ai.cost_microusd', subject: 'openrouter|qwen', amount: 4_200 },
        { metric: 'job.ms', subject: 'export.render', amount: 99_999 },
      ]),
    ).toBeCloseTo(0.0042, 9)
  })
})

describe('turns (roadmap step 32)', () => {
  const ran = (day: string, ids: RehearsalStep['id'][], usd = 0.5) => ({ day, steps: ids.map((id) => step(id, 'passed', { usd })) })

  it('shares what is left of the month over the nights left, tonight included', () => {
    expect(nightBudget(30, 0, '2026-12-01')).toBeCloseTo(30 / 31, 2)
    expect(nightBudget(30, 20, '2026-12-27')).toBe(2)
    expect(nightBudget(30, 40, '2026-12-27')).toBe(0)
  })

  it('knows when each turn last ran, and what its steps cost then', () => {
    const h = turnHistory([ran('2026-12-20', ['cleanup', 'post', 'picture'], 0.3), ran('2026-12-18', ['cleanup'], 1), ran('2026-12-19', ['neon'], 0.8)])
    expect(h.recording).toEqual({ day: '2026-12-20', usd: 0.9, passed: true })
    expect(h.neon).toEqual({ day: '2026-12-19', usd: 0.8, passed: true })
    expect(h.shorts).toBeUndefined()
  })

  it('runs the steps that need no AI every night, and the most overdue turns within the night’s share', () => {
    // the four main jobs ran five days ago (overdue 1.25 times); every feature has never run, so they go first
    const nights = [ran('2026-12-15', ['cleanup', 'post', 'picture', 'shorts', 'graphics', 'idea'], 0.2)]
    const p = planNight({ day: '2026-12-20', nights, capUsd: 30, spentUsd: 0 })
    expect(p.turns[0]).toBe('neon')
    for (const s of REHEARSAL_EVERY_NIGHT) expect(p.steps).toContain(s)
    expect(p.steps.indexOf('neon')).toBeLessThan(p.steps.indexOf('export'))
    // with every feature run recently, the main jobs come round, cheapest-known first by how overdue they are
    const recent = ['neon', 'papercut', 'pixelart', 'chart3d', 'mathboard', 'physics', 'studio3d', 'website', 'rules', 'look'] as const
    const later = planNight({ day: '2026-12-20', nights: [...nights, ran('2026-12-19', [...recent], 0.1)], capUsd: 30, spentUsd: 0 })
    expect(later.turns).toEqual(['recording', 'shorts', 'graphics'].slice(0, later.turns.length))
    expect(later.turns.length).toBeGreaterThan(0)
  })

  it('doesn’t run a turn that isn’t due', () => {
    const all = ['cleanup', 'post', 'picture', 'shorts', 'graphics', 'idea', 'neon', 'papercut', 'pixelart', 'chart3d', 'mathboard', 'physics', 'studio3d', 'website', 'rules', 'look'] as const
    const p = planNight({ day: '2026-12-20', nights: [ran('2026-12-19', [...all])], capUsd: 30, spentUsd: 0 })
    expect(p.turns).toEqual([])
    expect(p.steps).toEqual([...REHEARSAL_EVERY_NIGHT])
    expect(turnsLine(p)).toBe('No turn tonight.')
  })

  it('runs one turn when what is left of the month covers it, more only within the night’s share, none when it is spent', () => {
    // a share of 10 cents: the small turns, and one dear one
    const one = planNight({ day: '2026-12-01', nights: [], capUsd: 3, spentUsd: 0 })
    expect(one.turns).toEqual(['recording', 'shorts', 'graphics'])
    const small = ['cleanup', 'shorts', 'website', 'rules', 'look'] as const
    expect(planNight({ day: '2026-12-01', nights: [ran('2026-11-30', [...small])], capUsd: 3, spentUsd: 0 }).turns).toEqual(['graphics'])
    const spent = planNight({ day: '2026-12-20', nights: [], capUsd: 30, spentUsd: 30 })
    expect(spent.turns).toEqual([])
    expect(spent.note).toMatch(/spent/)
    expect(spent.steps).toEqual([...REHEARSAL_EVERY_NIGHT])
    const late = planNight({ day: '2026-12-31', nights: [], capUsd: 30, spentUsd: 25 })
    expect(late.turns.length).toBeGreaterThan(1)
    expect(late.turns.length).toBeLessThanOrEqual(3)
  })

  it('tries a turn again the next night when it failed before it had spent much', () => {
    const failed = (usd: number) => turnHistory([ran('2026-12-10', ['website'], 0.1), { day: '2026-12-20', steps: [step('website', 'failed', { usd })] }])
    expect(failed(0).website).toBeUndefined()
    // one that spent its money is not paid for again every night
    expect(failed(1.2).website).toEqual({ day: '2026-12-20', usd: 1.2, passed: false })
  })

  it('adds the small turns to a night that already has a dear one', () => {
    const done = ran('2026-12-21', ['neon', 'papercut', 'rules', 'look'], 0.5)
    const p = planNight({ day: '2026-12-22', nights: [ran('2026-12-19', ['cleanup', 'shorts', 'graphics', 'idea']), done], capUsd: 30, spentUsd: 18.86 })
    expect(p.turns).toEqual(['pixelart', 'website'])
  })

  it('follows the code (step 36b): unchanged code waits twice as long, changed code comes the next night', () => {
    const coded = (day: string, ids: RehearsalStep['id'][], code: string, status: RehearsalStep['status'] = 'passed') => ({ day, steps: ids.map((id) => step(id, status, { usd: 0.5, code })) })
    // Shorts passed four days ago on code "a": due (every 4) without codes, not while its code is still "a"
    const nights = [coded('2026-12-16', ['shorts'], 'a')]
    const shorts = (codes?: Record<string, string>) => turnSchedule({ day: '2026-12-20', nights, codes }).find((t) => t.id === 'shorts')!
    expect(shorts()).toMatchObject({ every: 4, dueIn: 0, changed: false })
    expect(shorts({ shorts: 'a' })).toMatchObject({ every: 8, dueIn: 4, changed: false })
    expect(shorts({ shorts: 'b' })).toMatchObject({ every: 4, dueIn: 0, changed: true })
    // a drawing style (every 20) stretches only to 30 days, so its last run stays among the nights kept
    const neon = turnSchedule({ day: '2026-12-20', nights: [coded('2026-12-19', ['neon'], 'n')], codes: { neon: 'n' } }).find((t) => t.id === 'neon')!
    expect(neon.every).toBe(STRETCH_MAX_DAYS)
    // a turn that failed last time isn't stretched
    expect(turnSchedule({ day: '2026-12-20', nights: [coded('2026-12-16', ['shorts'], 'a', 'failed')], codes: { shorts: 'a' } }).find((t) => t.id === 'shorts')!.every).toBe(4)
    // tonight: the changed one is picked, and the line says why
    const all = ['cleanup', 'post', 'picture', 'shorts', 'graphics', 'idea', 'neon', 'papercut', 'pixelart', 'chart3d', 'mathboard', 'physics', 'studio3d', 'website', 'rules', 'look'] as const
    const codes = Object.fromEntries(REHEARSAL_TURNS.map((t) => [t.id, 'same']))
    const p = planNight({ day: '2026-12-20', nights: [coded('2026-12-19', [...all], 'same')], capUsd: 30, spentUsd: 0, codes: { ...codes, rules: 'new' } })
    expect(p.turns).toEqual(['rules'])
    expect(p.changed).toEqual(['rules'])
    expect(turnsLine(p)).toBe('Tonight’s turn: Rules and suggested rules (Rules and suggested rules’s code changed).')
    // nights from before step 36 have no code: as before
    expect(planNight({ day: '2026-12-20', nights: [ran('2026-12-19', all.filter((id) => id !== 'shorts')), ran('2026-12-15', ['shorts'])], capUsd: 30, spentUsd: 0, codes }).turns).toEqual(['shorts'])
  })

  it('says when the month’s money runs out at the rate it is being spent (step 36d)', () => {
    const n = (day: string, usd: number) => ({ day, usd })
    // $18.86 over five nights is $3.77 a night: $11.14 left lasts three more nights
    const nights = [n('2026-12-17', 3.52), n('2026-12-18', 3.55), n('2026-12-19', 3.73), n('2026-12-20', 4.77), n('2026-12-21', 3.29), n('2026-11-30', 9)]
    expect(moneyRunsOut({ day: '2026-12-21', capUsd: 30, spentUsd: 18.86, nights })).toBe('2026-12-24')
    expect(moneyRunsOut({ day: '2026-12-21', capUsd: 100, spentUsd: 18.86, nights })).toBeNull()
    expect(moneyRunsOut({ day: '2026-12-21', capUsd: 30, spentUsd: 30, nights })).toBe('2026-12-21')
    expect(moneyRunsOut({ day: '2026-12-01', capUsd: 30, spentUsd: 0, nights: [] })).toBeNull()
  })

  it('runs the turns asked for (Run now with a turn), due or not', () => {
    const p = planNight({ day: '2026-12-20', nights: [ran('2026-12-19', ['website'])], capUsd: 30, spentUsd: 0, only: ['website'] })
    expect(p.turns).toEqual(['website'])
    expect(turnsLine(p)).toBe('Tonight’s turn: A website as B-roll.')
  })

  it('counts the night’s steps from its plan', () => {
    const n = night({ status: 'running', steps: [step('upload', 'passed')], plan: { turns: [], steps: [...REHEARSAL_EVERY_NIGHT], budgetUsd: 1 } })
    expect(nightLine(n)).toBe(`Running: 1 of ${REHEARSAL_EVERY_NIGHT.length} steps done so far.`)
  })

  it('finds a stretch of whole sentences for a short made with no AI', () => {
    const w = words('so we began. This is the first sentence of the talk and it goes on for a while. Then another one ends here. more', 0)
    // the recording's first word starts a sentence; the longest stretch of whole sentences up to max is taken
    const m = codeMoment(w, 10, 30)!
    expect(m.start).toBe(0)
    expect(m.text.endsWith('here.')).toBe(true)
    // too long from the start: the next sentence's start, ending on a sentence's end
    const n = codeMoment(w, 10, 16)!
    expect(n.start).toBe(3)
    expect(n.text.startsWith('This')).toBe(true)
    expect(n.text.endsWith('while.')).toBe(true)
    expect(codeMoment(w, 100, 200)).toBeNull()
  })

  it('finds numbers spelt out, leaving “one” alone', () => {
    expect(spelledNumbers('No one saw the three moons, or Twelve. 4 is fine')).toEqual(['three', 'twelve'])
  })
})
