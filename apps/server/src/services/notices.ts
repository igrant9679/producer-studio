// The notices a membership needs (roadmap step 31c), by email to a space's owners, each once:
//   trial-ai      a free trial has used four-fifths of its AI
//   trial-days    a free trial has three days left
//   trial-wait    a free trial waits for a place (step 40), and trial-started once it has one; the operators hear when
//                 one waits (trial-wait-operator) and when the last place goes (trials-full)
//   ended         a membership ended: what read-only means, and until when
//   delete-soon   seven days before an ended space is listed for deletion (Operator → Memberships)
//   deleted       an ended space was deleted (sent by the operator's delete, routes/operator.ts)
// In the app the same things show where they apply: the trial's line on Home and Usage (core/trial.ts) and the
// read-only note at the top of every page (Layout). The sweep runs hourly with the worker (jobs/worker.ts); a notice is
// claimed in membership_notices before it is sent, so two servers never send one twice, and given back if no mail
// went out, to be tried again the next hour. Nothing is sent while mail is off.
import { and, eq, inArray } from 'drizzle-orm'
import { TRIAL_NEAR_DAYS, TRIAL_NEAR_SHARE, trialDaysLeft, trialEndsAt, usedLine } from '@producer/core'
import { ctx } from '../context'
import { membershipNotices, memberships, users, workspacePlans, workspaces } from '../db/schema'
import { log } from '../log'
import { mailEnabled, sendMail, type Mail } from '../mail'
import { deleteSoonNoticeMail, deletedNoticeMail, endedNoticeMail, operatorTrialMail, trialNoticeMail, trialStartedMail, trialWaitingMail } from '../mail/messages'
import { ENDED_STATUSES, readOnlyFrom, trialInfoOf } from './membership'
import { operatorMailTo } from './operator'
import { ownKeyPlan } from './ownKey'
import { fillPlaces, isWaiting, trialsView } from './trials'
import { forgetOldCalls } from './website-calls'

const DAY_MS = 86_400_000
/** How long before an ended space is listed for deletion its owners are told. */
export const DELETE_WARNING_DAYS = 7

/** Addresses mail can reach: ".invalid" (the nightly rehearsal's accounts) never can. */
const reachable = (email: string) => !/\.invalid$/i.test(email.trim())

export async function ownerEmails(workspaceIds: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>()
  if (!workspaceIds.length) return out
  const rows = await ctx()
    .db.select({ ws: memberships.workspaceId, email: users.email, disabled: users.disabledAt })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(inArray(memberships.workspaceId, workspaceIds), eq(memberships.role, 'owner')))
  for (const r of rows) if (!r.disabled && reachable(r.email)) out.set(r.ws, [...(out.get(r.ws) ?? []), r.email])
  return out
}

/**
 * Claim one notice for a space and send it to each address. True when it went out (or there was nobody to reach); a
 * notice that reached nobody because the provider refused is given back, for the next sweep.
 */
export async function once(workspaceId: string, key: string, to: string[], mail: (to: string) => Mail, now: number): Promise<boolean> {
  const db = ctx().db
  const [claimed] = await db.insert(membershipNotices).values({ workspaceId, key, sentAt: now }).onConflictDoNothing().returning()
  if (!claimed) return false
  let sent = 0
  for (const address of to) if (await sendMail(mail(address))) sent++
  if (to.length && !sent) {
    await db.delete(membershipNotices).where(and(eq(membershipNotices.workspaceId, workspaceId), eq(membershipNotices.key, key)))
    return false
  }
  return true
}

const base = () => (ctx().config.publicUrl ?? '').replace(/\/+$/, '')
/** A link into the app, or none when this server doesn't know its public address (PUBLIC_URL). */
const link = (path: string) => (base() ? `${base()}${path}` : '')

/** One pass over the memberships that may need a notice. Returns how many were sent. */
export async function sweepMembershipNotices(now = Date.now()): Promise<number> {
  if (ctx().config.mode !== 'cloud') return 0
  // a trial's place opens when its 14 days are over: whoever has waited longest gets it (step 40)
  await fillPlaces(now)
  await forgetOldCalls(now)
  if (!mailEnabled()) return 0
  const db = ctx().db
  const rows = await db
    .select({ p: workspacePlans, name: workspaces.name })
    .from(workspacePlans)
    .innerJoin(workspaces, eq(workspaces.id, workspacePlans.workspaceId))
    .where(inArray(workspacePlans.status, ['trialing', ...ENDED_STATUSES]))
  if (!rows.length) return 0
  const owners = await ownerEmails(rows.map((r) => r.p.workspaceId))
  const membershipUrl = ctx().config.membershipUrl
  let n = 0
  for (const { p, name } of rows) {
    const to = owners.get(p.workspaceId) ?? []
    const ws = p.workspaceId
    const open = link('/')
    try {
      if (p.status === 'trialing') {
        if (isWaiting(p)) {
          const since = p.trialWaitingSince!
          n += Number(await once(ws, `trial-wait:${since}`, to, (a) => trialWaitingMail({ to: a, space: name, url: open || membershipUrl, membershipUrl }), now))
          n += Number(await once(ws, `trial-wait-operator:${since}`, operatorMailTo(), (a) => operatorTrialMail({ to: a, waiting: name, places: ctx().config.trialPlaces, url: link('/operator?tab=memberships') }), now))
          continue
        }
        if (p.trialStartedAt && p.trialWaitingSince)
          n += Number(await once(ws, `trial-started:${p.trialStartedAt}`, to, (a) => trialStartedMail({ to: a, space: name, endsAt: trialEndsAt(p.trialStartedAt!), limitUsd: ctx().config.trialAiUsd, url: open || membershipUrl }), now))
        const t = await trialInfoOf(ws, p)
        if (!t || now >= t.endsAt) continue
        const keyUrl = link('/ai-key') || membershipUrl
        const aiNear = t.limitUsd > 0 && t.usedUsd >= t.limitUsd * TRIAL_NEAR_SHARE
        const daysNear = trialDaysLeft(t, now) <= TRIAL_NEAR_DAYS
        // what their videos came to (step 43): only worked out when a notice is due
        const line = aiNear || daysNear ? usedLine(await ownKeyPlan(ws, ws, true, now).catch(() => ({ videos: 0, usedUsd: 0 }))) : undefined
        if (aiNear)
          n += Number(await once(ws, `trial-ai:${t.startedAt}`, to, (a) => trialNoticeMail({ to: a, space: name, why: 'ai', usedUsd: t.usedUsd, limitUsd: t.limitUsd, endsAt: t.endsAt, keyUrl, used: line, membershipUrl }), now))
        if (daysNear)
          n += Number(await once(ws, `trial-days:${t.startedAt}`, to, (a) => trialNoticeMail({ to: a, space: name, why: 'days', usedUsd: t.usedUsd, limitUsd: t.limitUsd, endsAt: t.endsAt, keyUrl, used: line, membershipUrl }), now))
        continue
      }
      const ro = readOnlyFrom(p)
      if (!ro) continue
      const url = open || membershipUrl
      // a membership that ended long before this sweep first ran is told only what is still ahead of it
      if (now < ro.until - DELETE_WARNING_DAYS * DAY_MS)
        n += Number(await once(ws, `ended:${ro.endedAt}`, to, (a) => endedNoticeMail({ to: a, space: name, endedAt: ro.endedAt, until: ro.until, url, membershipUrl }), now))
      else if (now < ro.until)
        n += Number(await once(ws, `delete-soon:${ro.endedAt}`, to, (a) => deleteSoonNoticeMail({ to: a, space: name, until: ro.until, url, membershipUrl }), now))
    } catch (err) {
      log.warn('membership notice failed', { workspaceId: ws, err })
    }
  }
  // the operators, when the last place goes: once for each trial that takes it
  const places = ctx().config.trialPlaces
  const on = await trialsView(now)
  const last = on.trials.filter((x) => x.startedAt).at(-1)
  if (places && on.taken >= places && !on.waiting && last)
    n += Number(await once(last.workspaceId, `trials-full:${last.startedAt}`, operatorMailTo(), (a) => operatorTrialMail({ to: a, places, url: link('/operator?tab=memberships') }), now))
  if (n) log.info('membership notices sent', { n })
  return n
}

/** An ended space was deleted: its owners told (addresses read before the delete). Never throws. */
export async function spaceDeletedNotice(o: { workspaceId: string; name: string; personal: boolean; owners: string[]; at?: number }): Promise<number> {
  const at = o.at ?? Date.now()
  let sent = 0
  for (const to of o.owners) if (reachable(to) && (await sendMail(deletedNoticeMail({ to, space: o.name, at, personal: o.personal })))) sent++
  return sent
}
