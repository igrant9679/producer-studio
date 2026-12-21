// The nightly rehearsal (roadmap step 26), its timetable and its record: once a UTC day, from REHEARSAL_HOUR_UTC and
// only while no member's job is running or waiting, the server runs a Night (night.ts) in its own space. A month's AI
// is capped (REHEARSAL_MONTHLY_USD). Since step 32 a night runs the steps that need no AI every night and the ones
// that do in turns (core planNight), within the night's share of what is left of the month; once it is spent, the
// nights carry on without AI. Five weeks of nights are kept (each turn's last run and cost), what they made a week. A night that fails is mailed to
// the operators when mail is on, and leads the Operator page. Started by the worker; cloud only.
import fs from 'node:fs'
import path from 'node:path'
import { and, desc, eq, inArray, lt } from 'drizzle-orm'
import { REHEARSAL_HISTORY_DAYS, REHEARSAL_KEEP_DAYS, firstFailure, moneyRunsOut, nightLine, nightStatus, planNight, turnSchedule, REHEARSAL_STEP_TITLES, type RehearsalNight, type RehearsalPlan, type RehearsalScore, type RehearsalStep, type RehearsalTurnId, type RehearsalView } from '@producer/core'
import { ctx } from '../context'
import { assets, jobs, memberships, projects, rehearsalNights, workspaces } from '../db/schema'
import { newId } from '../ids'
import { log } from '../log'
import { sendMail } from '../mail'
import { compose } from '../mail/messages'
import { cancelJob } from '../jobs/queue'
import { utcDay } from '../services/metering'
import { Night, Pause, RECORDINGS_DIR, Stop, membersBusy, readRecordings, rehearsalSpentThisMonth, type NightControl } from './night'
import { Caller, REHEARSAL_SPACE, ensureRehearsalSpace } from './space'
import { turnCodes } from './code'

/** How long after its hour a night may still start; and the most a night may take. */
const WINDOW_MS = 4 * 3600_000
const NIGHT_MS = 5 * 3600_000
const DAY_MS = 24 * 3600_000

let current: { id: string; abort: AbortController } | null = null
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** Why the server doesn't rehearse, or null. */
export function rehearsalOff(): string | null {
  const c = ctx().config
  if (c.mode !== 'cloud') return 'Only the website’s server rehearses.'
  if (!c.rehearsal.on) return 'It is switched off on this server (REHEARSAL=off).'
  if (!c.whisperCli || !c.whisperModel) return 'The speech model isn’t on this server.'
  if (!fs.existsSync(path.join(RECORDINGS_DIR, 'recordings.json'))) return 'Its recordings aren’t on this server.'
  return null
}

type Row = typeof rehearsalNights.$inferSelect
const toNight = (r: Row): RehearsalNight => ({
  id: r.id,
  day: r.day,
  status: r.status as RehearsalNight['status'],
  ...(r.reason ? { reason: r.reason } : {}),
  steps: (r.steps ?? []) as RehearsalStep[],
  ...(r.plan ? { plan: r.plan as unknown as RehearsalPlan } : {}),
  score: (r.score ?? null) as RehearsalScore | null,
  usd: r.usd,
  ...(r.startedBy ? { startedBy: r.startedBy } : {}),
  startedAt: r.startedAt,
  ...(r.finishedAt ? { finishedAt: r.finishedAt } : {}),
})

const money = (usd: number) => `$${usd.toFixed(2)}`
const nextMonth = (now = Date.now()) => {
  const d = new Date(now)
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' })
}

/** The Operator page's view; the operator looking is made an owner of the space, so its videos open for them. */
export async function rehearsalView(operatorId?: string): Promise<RehearsalView> {
  const c = ctx().config
  if (operatorId) await joinSpace(operatorId)
  const off = rehearsalOff()
  const rows = await ctx().db.select().from(rehearsalNights).orderBy(desc(rehearsalNights.startedAt)).limit(REHEARSAL_KEEP_DAYS + 3)
  // every night kept, for each turn's place in the timetable and the month's rate of spending (step 36d)
  const all = await ctx().db.select({ day: rehearsalNights.day, steps: rehearsalNights.steps, usd: rehearsalNights.usd }).from(rehearsalNights)
  const kept = all.map((r) => ({ day: r.day, steps: (r.steps ?? []) as RehearsalStep[], usd: r.usd }))
  const today = utcDay()
  // the timetable for the next night: tomorrow's once today's has run (today's own night counts as having run)
  const day = kept.some((n) => n.day === today) ? new Date(Date.parse(`${today}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10) : today
  const monthUsd = Math.round((await rehearsalSpentThisMonth()) * 100) / 100
  return {
    enabled: !off,
    ...(off ? { off } : {}),
    hourUtc: c.rehearsal.hourUtc,
    capUsd: c.rehearsal.monthlyUsd,
    monthUsd,
    ...(rows.length || current ? { spaceId: REHEARSAL_SPACE } : {}),
    running: !!current,
    nights: rows.map(toNight),
    // JSON has no Infinity: a turn that never ran is the most overdue there is
    turns: turnSchedule({ day, nights: kept, codes: turnCodes() }).map((t) => ({ ...t, overdue: Number.isFinite(t.overdue) ? t.overdue : 1e9 })),
    runsOut: moneyRunsOut({ day: today, capUsd: c.rehearsal.monthlyUsd, spentUsd: monthUsd, nights: kept }),
  }
}

/** An operator made an owner of the rehearsal's space, once it exists. */
async function joinSpace(userId: string) {
  const db = ctx().db
  const [ws] = await db.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.id, REHEARSAL_SPACE)).limit(1)
  if (ws) await db.insert(memberships).values({ workspaceId: REHEARSAL_SPACE, userId, role: 'owner', createdAt: Date.now() }).onConflictDoNothing()
}

/** The last finished night, in a word, for the health page (null: none yet, or switched off). */
let healthCache: { at: number; v: { day: string; result: string } | null } | undefined
export async function rehearsalHealth(): Promise<{ day: string; result: string } | null> {
  if (rehearsalOff()) return null
  if (healthCache && Date.now() - healthCache.at < 60_000) return healthCache.v
  const [r] = await ctx().db.select({ day: rehearsalNights.day, status: rehearsalNights.status }).from(rehearsalNights).orderBy(desc(rehearsalNights.startedAt)).limit(1)
  healthCache = { at: Date.now(), v: r ? { day: r.day, result: r.status } : null }
  return healthCache.v
}

/**
 * Start a night now. 'schedule' when the timetable starts it (once a day); an operator's id when they press Run now,
 * which runs today's again. Refused while one runs.
 */
export async function startRehearsal(by: string, o: { turns?: RehearsalTurnId[] } = {}): Promise<{ id: string } | { refused: string }> {
  const off = rehearsalOff()
  if (off) return { refused: off }
  if (current) return { refused: 'A rehearsal is running already.' }
  const day = utcDay()
  const db = ctx().db
  if (by !== 'schedule') await db.delete(rehearsalNights).where(and(eq(rehearsalNights.day, day), inArray(rehearsalNights.status, ['passed', 'failed', 'stopped', 'skipped'])))
  const id = newId('rh')
  const now = Date.now()
  const plan = await tonightsPlan(day, o.turns)
  const inserted = await db
    .insert(rehearsalNights)
    .values({ id, day, status: 'running', steps: [], plan: plan as unknown as Record<string, unknown>, score: null, usd: 0, startedBy: by, startedAt: now })
    .onConflictDoNothing()
    .returning({ id: rehearsalNights.id })
  if (!inserted.length) return { refused: 'Today’s rehearsal has started already.' }
  const abort = new AbortController()
  current = { id, abort }
  void runNight(id, day, now, abort.signal, plan)
    .catch((err) => log.error('rehearsal failed to run', { err }))
    .finally(() => {
      if (current?.id === id) current = null
      healthCache = undefined
    })
  return { id }
}

/** Stop the running night (an operator, or the server stopping for a release); its job is cancelled. */
export function stopRehearsal(reason: string): boolean {
  if (!current) return false
  current.abort.abort(reason)
  return true
}

/** Tonight's turns and steps, from the nights kept and what is left of the month's AI (or the turns asked for). */
async function tonightsPlan(day: string, only?: RehearsalTurnId[]): Promise<RehearsalPlan> {
  const rows = await ctx().db.select({ day: rehearsalNights.day, steps: rehearsalNights.steps }).from(rehearsalNights)
  return planNight({
    day,
    nights: rows.map((r) => ({ day: r.day, steps: (r.steps ?? []) as RehearsalStep[] })),
    capUsd: ctx().config.rehearsal.monthlyUsd,
    spentUsd: await rehearsalSpentThisMonth(),
    codes: turnCodes(),
    ...(only?.length ? { only } : {}),
  })
}

async function runNight(id: string, day: string, startedAt: number, signal: AbortSignal, plan: RehearsalPlan) {
  const db = ctx().db
  const cap = ctx().config.rehearsal.monthlyUsd
  let night: Night | undefined
  let status: RehearsalNight['status'] = 'failed'
  let reason: string | undefined
  let call: Caller | undefined
  const save = async (extra: Partial<Row> = {}) => {
    const steps = night?.steps ?? []
    await db
      .update(rehearsalNights)
      .set({ steps, score: night ? { ...night.score } : null, usd: Math.round(steps.reduce((n, s) => n + s.usd, 0) * 10000) / 10000, ...extra })
      .where(eq(rehearsalNights.id, id))
  }
  const stopped = () => {
    if (signal.aborted) throw new Stop(String(signal.reason ?? 'it was stopped'))
  }
  const ctl: NightControl = {
    stopped,
    busy: membersBusy,
    quiet: async (ai) => {
      for (;;) {
        stopped()
        const spent = ai ? await rehearsalSpentThisMonth() : 0
        if (ai && spent >= cap) throw new Stop(`this month’s ${money(cap)} for its AI is spent (${money(spent)}); it starts again on ${nextMonth()}`)
        if (!(await membersBusy())) return
        if (Date.now() - startedAt > NIGHT_MS) throw new Stop('members’ jobs kept the server busy')
        await sleep(30_000)
      }
    },
    saveStep: () => save(),
  }
  try {
    await ensureRehearsalSpace()
    await clearOld()
    call = await Caller.open()
    night = new Night(call, ctl, readRecordings(), day, plan)
    await night.run()
    status = nightStatus(night.steps)
  } catch (e) {
    if (e instanceof Stop) {
      status = 'stopped'
      reason = e.message
    } else {
      status = 'failed'
      reason = e instanceof Error ? e.message : String(e)
      log.warn('rehearsal night failed', { err: e })
    }
  } finally {
    await call?.close().catch(() => undefined)
  }
  await save({ status, ...(reason ? { reason } : {}), finishedAt: Date.now() })
  const [row] = await db.select().from(rehearsalNights).where(eq(rehearsalNights.id, id)).limit(1)
  if (row) log.info('rehearsal night finished', { day, status, usd: row.usd, line: nightLine(toNight(row)) })
  if (row && status === 'failed') await tellOperators(toNight(row))
}

/** A failed night by mail to the operators (when mail is on): which step, why, and where to look. */
async function tellOperators(n: RehearsalNight) {
  const base = (ctx().config.publicUrl ?? '').replace(/\/+$/, '')
  const bad = firstFailure(n)
  for (const to of ctx().config.operatorEmails) {
    await sendMail(
      compose({
        to,
        subject: `Producer’s nightly rehearsal: ${bad ? REHEARSAL_STEP_TITLES[bad.id].toLowerCase() : 'it'} failed`,
        heading: 'Last night’s rehearsal failed',
        lines: [nightLine(n), 'The Operator page has every step, what it checked, and the job that failed.'],
        ...(base ? { button: { label: 'Open the rehearsal', url: `${base}/operator?tab=rehearsal` } } : {}),
        foot: 'You get this because you are an operator of Producer Studio. Nights that pass send nothing.',
      }),
    ).catch(() => false)
  }
}

/**
 * Nights are kept five weeks (what each turn last cost, and when); what the rehearsal's space made, a week, deleted
 * through the app's own delete path (projects to the bin and deleted; clips and exports to the bin, and the bin
 * emptied).
 */
async function clearOld() {
  const db = ctx().db
  await db.delete(rehearsalNights).where(lt(rehearsalNights.startedAt, Date.now() - REHEARSAL_HISTORY_DAYS * DAY_MS))
  const cutoff = Date.now() - REHEARSAL_KEEP_DAYS * DAY_MS
  const oldProjects = await db.select({ id: projects.id }).from(projects).where(and(eq(projects.workspaceId, REHEARSAL_SPACE), lt(projects.createdAt, cutoff)))
  const oldAssets = await db.select({ id: assets.id }).from(assets).where(and(eq(assets.workspaceId, REHEARSAL_SPACE), lt(assets.createdAt, cutoff)))
  if (!oldProjects.length && !oldAssets.length) return
  const call = await Caller.open(undefined, 1)
  try {
    for (const p of oldProjects) {
      await call.req('PATCH', `/api/projects/${p.id}`, { trashed: true })
      await call.req('DELETE', `/api/projects/${p.id}`)
    }
    for (const a of oldAssets) await call.req('DELETE', `/api/assets/${a.id}`)
    if (oldAssets.length) await call.req('POST', '/api/assets/trash/empty', { workspaceId: REHEARSAL_SPACE, ids: oldAssets.map((a) => a.id) })
    log.info('rehearsal: cleared what older nights made', { projects: oldProjects.length, assets: oldAssets.length })
  } catch (err) {
    log.warn('rehearsal: clearing older nights failed', { err })
  } finally {
    await call.close().catch(() => undefined)
  }
}

/**
 * The timetable, every few minutes: start today's night once its hour has come and no member's job is running; say
 * why when members kept the server busy the whole window. A month whose AI is spent still has its nights: they run
 * the steps that need no AI (the plan says so).
 */
export async function rehearsalTick(now = Date.now()): Promise<void> {
  if (rehearsalOff() || current) return
  const c = ctx().config.rehearsal
  const day = utcDay(now)
  const opens = Date.parse(`${day}T00:00:00Z`) + c.hourUtc * 3600_000
  if (now < opens) return
  const db = ctx().db
  const [today] = await db.select({ id: rehearsalNights.id }).from(rehearsalNights).where(eq(rehearsalNights.day, day)).limit(1)
  if (today) return
  const skip = (reason: string) =>
    db.insert(rehearsalNights).values({ id: newId('rh'), day, status: 'skipped', reason, steps: [], score: null, usd: 0, startedBy: 'schedule', startedAt: now, finishedAt: now }).onConflictDoNothing()
  if (await membersBusy()) {
    if (now > opens + WINDOW_MS) await skip(`members’ jobs kept the server busy from ${String(c.hourUtc).padStart(2, '0')}:00 to ${String((c.hourUtc + 4) % 24).padStart(2, '0')}:00 UTC`)
    return
  }
  if (now > opens + WINDOW_MS) return void (await skip('the server wasn’t running at its hour'))
  await startRehearsal('schedule')
}

/**
 * A night still marked running when the server starts was cut short by a restart (a release): it says so, and its
 * jobs left in the queue are cancelled.
 */
export async function recoverRehearsal(): Promise<void> {
  if (ctx().config.mode !== 'cloud') return
  const db = ctx().db
  const open = await db.select({ id: rehearsalNights.id }).from(rehearsalNights).where(eq(rehearsalNights.status, 'running'))
  if (!open.length) return
  await db
    .update(rehearsalNights)
    .set({ status: 'stopped', reason: 'the server restarted while it ran (a release)', finishedAt: Date.now() })
    .where(inArray(rehearsalNights.id, open.map((o) => o.id)))
  const left = await db.select({ id: jobs.id }).from(jobs).where(and(eq(jobs.workspaceId, REHEARSAL_SPACE), inArray(jobs.status, ['queued', 'running'])))
  for (const j of left) await cancelJob(j.id, 'Stopped: the rehearsal was cut short by a restart').catch(() => undefined)
}

export { Pause }
