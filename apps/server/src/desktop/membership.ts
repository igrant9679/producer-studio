// Memberships on a linked desktop (roadmap step 30b). A membership belongs to a space on the website: when it ends the
// space is read-only there for 30 days (step 29), and the same space on a linked computer is read-only too, with the same
// note and the same things still allowed (open, watch, export, download, renew). Each sync cycle asks the website which
// of this account's spaces are read-only and keeps the answer here, so it holds offline as well. A space only on this
// computer has no membership and changes nothing; unlinking forgets the website's word. A space on a free trial shows
// its days and AI left here too, as the website counts them (step 35a): the trial's AI is the website's.
import type { TrialInfo, Workspace } from '@producer/core'
import { ctx } from '../context'
import { log } from '../log'
import { type ReadOnly, setMirroredReadOnly, setMirroredTrials } from '../services/membership'
import type { CloudClient } from './cloud'
import { kvGet, kvSet } from './db'

const KEY = 'readOnlySpaces'
const TRIALS = 'trialSpaces'
type Mirror = Record<string, ReadOnly>
type Trials = Record<string, TrialInfo>

const same = (a?: ReadOnly, b?: ReadOnly) => a?.endedAt === b?.endedAt && a?.until === b?.until

/** At start: what the website said last time. */
export async function loadReadOnly(): Promise<void> {
  setMirroredReadOnly((await kvGet<Mirror>(KEY)) ?? {})
  setMirroredTrials((await kvGet<Trials>(TRIALS)) ?? {})
}

const sameTrial = (a?: TrialInfo, b?: TrialInfo) =>
  a?.startedAt === b?.startedAt && a?.endsAt === b?.endsAt && a?.usedUsd === b?.usedUsd && a?.limitUsd === b?.limitUsd && !!a?.waiting === !!b?.waiting

/** Keep the trials the website told of; a space whose trial changed is told to the open windows. */
async function keepTrials(next: Trials): Promise<void> {
  const before = (await kvGet<Trials>(TRIALS)) ?? {}
  const changed = [...new Set([...Object.keys(before), ...Object.keys(next)])].filter((id) => !sameTrial(before[id], next[id]))
  if (!changed.length) return
  await kvSet(TRIALS, next)
  setMirroredTrials(next)
  for (const id of changed) ctx().bus.publish(id, 'workspace', { id, deleted: false })
}

/** Keep `next` as the website's word; the spaces whose state changed are told to the open windows. */
async function keep(next: Mirror): Promise<void> {
  const before = (await kvGet<Mirror>(KEY)) ?? {}
  const changed = [...new Set([...Object.keys(before), ...Object.keys(next)])].filter((id) => !same(before[id], next[id]))
  if (!changed.length) return
  await kvSet(KEY, next)
  setMirroredReadOnly(next)
  for (const id of changed) ctx().bus.publish(id, 'workspace', { id, deleted: false })
  log.info('desktop: read-only spaces changed', { readOnly: Object.keys(next).length, changed: changed.length })
}

/**
 * Ask the website which of this computer's cloud spaces are read-only (one GET /api/workspaces, which carries
 * `readOnly` for a space whose membership ended). Throws what the client throws (offline, signed out): the cycle decides.
 */
export async function refreshReadOnly(client: CloudClient, cloudSpaces: Iterable<string>): Promise<void> {
  const mine = new Set(cloudSpaces)
  const list = await client.json<Workspace[]>('GET', '/api/workspaces')
  const next: Mirror = {}
  const trials: Trials = {}
  for (const w of list) {
    if (!mine.has(w.id)) continue
    if (w.readOnly) next[w.id] = { endedAt: w.readOnly.endedAt, until: w.readOnly.until }
    const t = w.trial
    if (t && [t.startedAt, t.endsAt, t.usedUsd, t.limitUsd].every((n) => typeof n === 'number' && Number.isFinite(n)))
      trials[w.id] = { startedAt: t.startedAt, endsAt: t.endsAt, usedUsd: t.usedUsd, limitUsd: t.limitUsd, ...(t.waiting === true ? { waiting: true } : {}) }
  }
  await keep(next)
  await keepTrials(trials)
}

/** Unlinked: the spaces left here are this computer's own, with no membership. */
export async function forgetReadOnly(): Promise<void> {
  await keep({})
  await keepTrials({})
}
