// A membership's free trial as its member sees it (roadmap step 31b): 14 days with up to $10 of the server's AI
// (apps/server services/membership.ts). GET /api/workspaces carries `trial` on a trialing space; Home and Usage show
// one line from it, which says what happens next once either is nearly used. On day 14, if the website hasn't said
// otherwise, the space stays as it is but the server's AI stops, as for a paid member, until it sends "active" or
// "cancelled".

export const TRIAL_DAYS = 14
const DAY_MS = 86_400_000

/** A trialing space's trial: when it began and ends, and its server AI in US dollars (limitUsd 0 = no limit). */
export interface TrialInfo {
  startedAt: number
  endsAt: number
  usedUsd: number
  limitUsd: number
  /** Every trial place is taken (step 40): its days and its AI begin when one opens. */
  waiting?: boolean
}

export const trialEndsAt = (startedAt: number) => startedAt + TRIAL_DAYS * DAY_MS

/** Whole days left, counting today's part as a day (0 once it has ended). */
export function trialDaysLeft(t: Pick<TrialInfo, 'endsAt'>, now = Date.now()): number {
  return Math.max(0, Math.ceil((t.endsAt - now) / DAY_MS))
}

/** The trial's AI that is left, in dollars (null with no limit). */
export function trialAiLeft(t: Pick<TrialInfo, 'usedUsd' | 'limitUsd'>): number | null {
  return t.limitUsd > 0 ? Math.max(0, t.limitUsd - t.usedUsd) : null
}

/** Nearly over: three days or fewer left, or four-fifths of its AI used (the moment to say what comes next). */
export const TRIAL_NEAR_DAYS = 3
export const TRIAL_NEAR_SHARE = 0.8

export type TrialStage = 'waiting' | 'on' | 'near' | 'aiUsed' | 'ended'

/** What a member whose trial waits for a place is told (Home, Usage, and wherever the AI is asked for). */
export const TRIAL_WAITING = {
  text: 'Your free trial’s AI is waiting for a place.',
  next: 'We run a few trials at a time and every place is taken. Yours starts by itself when one opens, with its full 14 days, and we’ll email you. Until then everything that doesn’t need the AI works, and so does the AI with your own key (Settings → AI).',
}

export function trialStage(t: TrialInfo, now = Date.now()): TrialStage {
  if (t.waiting) return 'waiting'
  if (now >= t.endsAt) return 'ended'
  if (t.limitUsd > 0 && t.usedUsd >= t.limitUsd) return 'aiUsed'
  if (trialDaysLeft(t, now) <= TRIAL_NEAR_DAYS || (t.limitUsd > 0 && t.usedUsd >= t.limitUsd * TRIAL_NEAR_SHARE)) return 'near'
  return 'on'
}

const money = (n: number) => `$${n.toFixed(2)}`
const days = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`
/** "2 January", in UTC as the server counts. */
export const trialDay = (t: number) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' })

/**
 * The line Home and Usage show: "Free trial: 9 days and $6.40 of AI left", then, near the end or once over, what
 * happens next (`next`; the page links the membership and Settings → AI beside it).
 */
export function trialLine(t: TrialInfo, now = Date.now()): { stage: TrialStage; text: string; next?: string } {
  const stage = trialStage(t, now)
  const d = trialDaysLeft(t, now)
  const left = trialAiLeft(t)
  if (stage === 'waiting') return { stage, ...TRIAL_WAITING }
  if (stage === 'ended')
    return {
      stage,
      text: `Your free trial ended on ${trialDay(t.endsAt)}.`,
      next: 'Everything you made is here and keeps working. The server’s AI has stopped, as it does for every membership after the trial: set up your own AI key to keep using the AI.',
    }
  if (stage === 'aiUsed')
    return {
      stage,
      text: `Your free trial has used its ${money(t.limitUsd)} of AI, with ${days(d)} left.`,
      next: 'Set up your own AI key to keep going: everything that doesn’t need the AI keeps working.',
    }
  const text = left == null ? `Free trial: ${days(d)} left` : `Free trial: ${days(d)} and ${money(left)} of AI left`
  if (stage === 'near')
    return {
      stage,
      text,
      next: `When it ends on ${trialDay(t.endsAt)}, your membership carries on with your own AI key. You can set it up now: your trial’s AI is used up first.`,
    }
  return { stage, text }
}
