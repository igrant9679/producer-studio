// The nightly rehearsal's checks and its line (roadmap step 26): code that says whether what came out is right.
import { describe, expect, it } from 'vitest'
import { firstFailure, heardShare, nightLine, nightStatus, scoreTakes, shortsAgreement, usageCost, wholeSentences, type RehearsalNight, type RehearsalStep } from './rehearsal'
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

  it('isn’t whole when there are no words inside', () => {
    expect(wholeSentences(ws, 40, 50)).toEqual({ starts: false, ends: false })
  })
})

describe('retakes put in on purpose', () => {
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
