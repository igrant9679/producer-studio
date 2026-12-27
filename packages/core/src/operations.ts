// Operations (R4-A): the security audit log (P-8) and the operator tools (P-10). Routes:
//
// GET  /api/workspaces/:id/audit?limit&cursor&kind   -> Page<AuditEntry>   (owner: what happened to the space's access)
//
// Operator only (OPERATOR_EMAILS; everyone else gets 404, as if the routes weren't there):
// GET  /api/operator/users?q                         -> OperatorUser[]     (email or name contains q; newest first)
// GET  /api/operator/users/:id                       -> OperatorUserDetail
// POST /api/operator/users/:id/disable {reason?}     -> OperatorUserDetail (signs them out everywhere, unlinks their apps)
// POST /api/operator/users/:id/enable                -> OperatorUserDetail
// POST /api/operator/users/:id/reset {mode}          -> {ok, mode, emailed?, url?}  (mail: a reset mail; link: a
//                                                       one-time reset link shown once, for when mail is off)
// GET  /api/operator/jobs?status&kind&workspaceId&q&limit&cursor -> Page<OperatorJob>
// GET  /api/operator/jobs/:id                        -> OperatorJob (with input and the raw error)
// POST /api/operator/jobs/:id/requeue                -> OperatorJob (a failed, cancelled or stuck running job runs again)
// POST /api/operator/jobs/:id/cancel                 -> OperatorJob
// GET  /api/operator/storage?q                       -> StorageUsageRow[]  (largest first)
// POST /api/operator/storage/orphans {scanId?}       -> OrphanScan  (no scanId: a dry run listing what would go;
//                                                       with the scanId of a dry run: removes those that are still
//                                                       orphaned, and says how many went)
// GET  /api/operator/audit?q&kind&workspaceId&userId&limit&cursor -> Page<AuditEntry>
// GET  /api/operator/library                        -> LibraryItemStatus[] (the media library: made, being made, failed)
// POST /api/operator/library/make {workspaceId, kinds?} -> {queued: ids, going?}  (makes what isn't made yet with that
//                                                       space's keys, one item at a time; the operator must own the space)
// GET  /api/operator/ai-default                     -> PlatformAiSettings (which shared key serves spaces with no AI choice)
// PUT  /api/operator/ai-default {defaultProvider?, openrouterModel?} -> PlatformAiSettings  (OpenRouter only once
//                                                       OPENROUTER_API_KEY is set on the server)
// GET  /api/operator/crashes, POST /api/operator/crashes/:id/fixed -> crash.ts
// GET  /api/operator/live                           -> LiveSite (liveSite.ts: what happens on the live site, a week at a time)
// GET  /api/operator/memberships                    -> MembershipsView (free trials and their places, the website's calls, and
//                                                       spaces whose membership ended; steps 29 and 40)
// POST /api/operator/memberships/:workspaceId/start-trial -> MembershipsView (a trial waiting for a place starts now)
// POST /api/operator/memberships/:workspaceId/delete {name} -> {ok}  (deletes a space whose 30 read-only days are over,
//                                                       the same way its owner would; `name` must be the space's name)
// Every POST and PUT above is written to the audit log.

import type { SpaceWeek } from './liveSite'
import type { ExportMade } from './morning'
export type AuditKind =
  | 'signin.ok'
  | 'signin.failed'
  | 'signup'
  | 'password.changed'
  | 'password.reset'
  | 'reset.requested'
  | 'email.change.requested'
  | 'email.changed'
  | 'sessions.ended'
  | 'session.revoked'
  | 'device.created'
  | 'device.revoked'
  | 'invite.created'
  | 'invite.resent'
  | 'invite.accepted'
  | 'invite.withdrawn'
  | 'member.role'
  | 'member.transfer'
  | 'member.removed'
  | 'member.left'
  | 'ai.key.set'
  | 'ai.key.removed'
  | 'ai.key.shared'
  | 'ai.key.unshared'
  | 'ai.builtin'
  | 'workspace.deleted'
  | 'account.deleted'
  | 'operator.user.disabled'
  | 'operator.user.enabled'
  | 'operator.reset.mailed'
  | 'operator.reset.link'
  | 'operator.job.requeued'
  | 'operator.job.cancelled'
  | 'operator.storage.orphans'
  | 'operator.library.make'
  | 'operator.ai.default'
  | 'operator.crash.fixed'
  | 'operator.problem.answered'
  | 'operator.problem.project'
  | 'operator.rehearsal.run'
  | 'operator.rehearsal.stop'
  | 'operator.backup.run'
  | 'operator.backup.drill'
  | 'operator.score.run'
  | 'operator.score.stop'
  | 'operator.demos.make'
  | 'operator.demos.stop'
  | 'operator.demos.recording'
  | 'operator.demos.show'
  | 'operator.space.deleted'
  | 'operator.trial.started'
  // a member let the Producer team open one project, with a problem report (step 42)
  | 'problem.project.shared'
  // a membership website's provisioning (routes/provision.ts) and what it leads to
  | 'signin.link'
  | 'membership.provisioned'
  | 'membership.updated'
  | 'membership.link'
  | 'membership.claim'
  // Publish through Publisher (step 12b): the space's connection to MeYouSocial Publisher
  | 'publisher.connected'
  | 'publisher.disconnected'
  // Agents (step 13): keys an AI app uses to read and edit the space as the person who made them
  | 'agent.key.created'
  | 'agent.key.removed'
  // …and apps that signed in instead (step 13c)
  | 'agent.connected'
  | 'agent.signedout'

export interface AuditEntry {
  id: string
  at: number
  kind: AuditKind
  /** Who did it (absent: someone not signed in, such as a failed sign-in). */
  actor?: { id: string; email?: string }
  workspaceId?: string
  /** Who or what it was done to, in words (an email, a member's name, a job). */
  target?: string
  targetId?: string
  ip?: string
  userAgent?: string
  requestId?: string
  data: Record<string, unknown>
}

/** Kinds a space owner sees on the space's Audit tab (the rest is about accounts, for operators). */
export const SPACE_AUDIT_KINDS: readonly AuditKind[] = [
  'invite.created',
  'invite.resent',
  'invite.accepted',
  'invite.withdrawn',
  'member.role',
  'member.transfer',
  'member.removed',
  'member.left',
  'ai.key.set',
  'ai.key.removed',
  'ai.key.shared',
  'ai.key.unshared',
  'ai.builtin',
  'membership.provisioned',
  'membership.updated',
  'membership.claim',
  'publisher.connected',
  'publisher.disconnected',
  'agent.key.created',
  'agent.key.removed',
  'agent.connected',
  'agent.signedout',
  'problem.project.shared',
  'operator.problem.project',
  'workspace.deleted',
]

const str = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : String(v))

/** One line about an entry, for the Audit tab and the Operator page ("ada@x.com changed Ben's role to viewer"). */
export function auditSentence(e: AuditEntry): string {
  const who = e.actor?.email ?? (e.actor ? 'Someone' : 'Someone not signed in')
  const t = e.target ?? ''
  const d = e.data ?? {}
  switch (e.kind) {
    case 'signin.ok':
      return `${who} signed in${d.via === 'device' ? ' from the desktop app' : ''}`
    case 'signin.failed':
      return `A sign-in as ${t || 'an unknown address'} failed${d.reason === 'disabled' ? ' (the account is disabled)' : d.reason === 'limited' ? ' (too many attempts)' : ''}`
    case 'signup':
      return `${who} created an account`
    case 'password.changed':
      return `${who} changed their password`
    case 'password.reset':
      return `${who} set a new password with a reset link`
    case 'reset.requested':
      return `A password reset was mailed to ${t}`
    case 'email.change.requested':
      return `${who} asked to change their email to ${str(d.to)}`
    case 'email.changed':
      return `${who} changed their email${d.to ? ` to ${str(d.to)}` : ''}`
    case 'sessions.ended':
      return `${who} signed out everywhere else`
    case 'session.revoked':
      return `${who} ended one of their sessions`
    case 'device.created':
      return `${who} linked a desktop app${d.name ? ` (${str(d.name)})` : ''}`
    case 'device.revoked':
      return `${who} unlinked a desktop app${d.name ? ` (${str(d.name)})` : ''}`
    case 'invite.created':
      return `${who} invited ${t} as ${str(d.role)}`
    case 'invite.resent':
      return `${who} sent the invite to ${t} again`
    case 'invite.accepted':
      return `${who} accepted an invite as ${str(d.role)}`
    case 'invite.withdrawn':
      return `${who} withdrew the invite to ${t}`
    case 'member.role':
      return `${who} changed ${t}’s role from ${str(d.from)} to ${str(d.to)}`
    case 'member.transfer':
      return `${who} handed the space over to ${t}`
    case 'member.removed':
      return `${who} removed ${t} from the space`
    case 'member.left':
      return `${who} left the space`
    case 'ai.key.set':
      return `${who} saved a ${str(d.provider)} AI key (…${str(d.last4)})`
    case 'ai.key.removed':
      return `${who} removed the ${str(d.provider)} AI key`
    case 'ai.key.shared':
      return d.direction === 'in' ? `${who} set this space to use the ${str(d.provider)} AI key of ${t || 'another space'}` : `${who} shared the ${str(d.provider)} AI key with ${t || 'another space'}`
    case 'ai.key.unshared':
      return d.direction === 'in' ? `${who} stopped this space using the ${str(d.provider)} AI key of ${t || 'another space'}` : `${who} stopped sharing the ${str(d.provider)} AI key with ${t || 'another space'}`
    case 'publisher.connected':
      return `${who} connected the space to Publisher at ${t || 'its address'} (token ${str(d.hint)})`
    case 'publisher.disconnected':
      return `${who} disconnected the space from Publisher`
    case 'agent.key.created':
      return `${who} made an agent key “${t}” (${d.access === 'edit' ? 'read and edit' : 'read only'})`
    case 'agent.key.removed':
      return `${who} ${d.via === 'signin' ? 'disconnected' : 'removed the agent key'} “${t}”${d.of && d.of !== who ? ` of ${str(d.of)}` : ''}`
    case 'agent.connected':
      return `${who} connected ${t} (${d.access === 'edit' ? 'read and edit' : 'read only'})${d.host ? ` from ${str(d.host)}` : ''}`
    case 'agent.signedout':
      return d.why === 'copied'
        ? `Producer disconnected ${t}${d.of ? ` of ${str(d.of)}` : ''}: its sign-in was used from two places`
        : `${t}${d.of ? ` of ${str(d.of)}` : ''} disconnected itself`
    case 'ai.builtin':
      return `${who} turned the server’s built-in AI ${d.enabled ? 'on' : 'off'}`
    case 'workspace.deleted':
      return `${who} deleted the space${d.name ? ` “${str(d.name)}”` : ''}`
    case 'account.deleted':
      return `${who} deleted their account`
    case 'operator.user.disabled':
      return `Operator ${who} disabled ${t}${d.reason ? `: ${str(d.reason)}` : ''}`
    case 'operator.user.enabled':
      return `Operator ${who} enabled ${t} again`
    case 'operator.reset.mailed':
      return `Operator ${who} mailed ${t} a password reset`
    case 'operator.reset.link':
      return `Operator ${who} made a one-time reset link for ${t}`
    case 'operator.job.requeued':
      return `Operator ${who} requeued job ${t}`
    case 'operator.job.cancelled':
      return `Operator ${who} cancelled job ${t}`
    case 'operator.storage.orphans':
      return `Operator ${who} removed ${str(d.removed)} orphaned storage objects`
    case 'operator.ai.default':
      return `Operator ${who} made ${d.defaultProvider === 'openrouter' ? 'OpenRouter' : 'the server’s Claude'} the server’s AI for spaces that chose none${d.openrouterModel ? ` (OpenRouter model ${str(d.openrouterModel)})` : ''}`
    case 'operator.crash.fixed':
      return `Operator ${who} marked a crash ${d.fixed ? 'fixed' : 'not fixed'}${e.target ? `: ${e.target}` : ''}`
    case 'operator.trial.started':
      return `Operator ${who} started the waiting free trial of ${t ? `“${t}”` : 'a space'}`
    case 'signin.link':
      return `${who} signed in with a link from the membership website`
    case 'membership.provisioned':
      return `The membership website ${d.workspaceCreated ? 'made this space' : 'put a membership on this space'} for ${t} (${str(d.plan)}${d.userCreated ? ', a new account' : ''})`
    case 'membership.updated':
      return `The membership website changed this space’s membership to ${str(d.plan)}, ${str(d.status).replace('_', ' ')}${d.seats ? `, ${str(d.seats)} seats` : ''}`
    case 'membership.link':
      return 'The membership website made a sign-in link'
    case 'membership.claim':
      return `${who} went to the membership website to get a membership for this space`
    default:
      return `${who}: ${String(e.kind)}`
  }
}

export interface OperatorUser {
  id: string
  email: string
  name: string
  createdAt: number
  emailVerified: boolean
  disabledAt?: number
  spaces: number
  sessions: number
  devices: number
  /** Last successful sign-in (from the audit log). */
  lastSignInAt?: number
}

export interface OperatorUserDetail extends OperatorUser {
  /** `week`: the space's last 7 days (jobs started, failed, exports made), counts only (roadmap step 25). */
  memberships: Array<{ workspaceId: string; name: string; role: string; personal: boolean; week?: SpaceWeek }>
  deviceList: Array<{ id: string; name: string; createdAt: number; lastSeenAt?: number }>
  recent: AuditEntry[]
}

export interface OperatorJob {
  id: string
  kind: string
  status: string
  progress: number
  message: string
  workspaceId: string
  workspaceName?: string
  userId: string
  projectId?: string
  attempts: number
  /** What people see. */
  error?: string
  /** The raw error (tool output, paths): operators only. */
  errorDetail?: string
  lockedBy?: string
  createdAt: number
  startedAt?: number
  updatedAt: number
  waitMs?: number
  runMs?: number
  peakRssBytes?: number
  /** An export: how it was made (step 41b). */
  made?: ExportMade
  input?: Record<string, unknown>
}

/** A space whose membership ended (cancelled or expired; roadmap step 29). */
export interface EndedMembership {
  workspaceId: string
  name: string
  /** Its owner's personal space (a member from the website): deleting it gives them a new, empty one. */
  personal: boolean
  plan: string
  status: string
  /** Its owners' addresses, for writing to them. */
  owners: string[]
  /** The buyer's address on the membership website. */
  email?: string
  endedAt: number
  /** The end of its 30 read-only days. */
  until: number
  bytes: number
  files: number
}

export interface EndedMemberships {
  /** Still in their 30 read-only days, soonest to end first. */
  readOnly: EndedMembership[]
  /** Past them: each waits for a person to delete it (nothing is deleted on its own). Longest waiting first. */
  toDelete: EndedMembership[]
}

/** A free trial running or waiting for a place (step 40). */
export interface TrialRow {
  workspaceId: string
  name: string
  plan: string
  owners: string[]
  /** The buyer's address on the membership website. */
  email?: string
  /** Running: its 14 days. */
  startedAt?: number
  endsAt?: number
  /** Waiting for a place, since then. */
  waitingSince?: number
  usedUsd: number
  limitUsd: number
}

export interface TrialsView {
  /** How many run at once (TRIAL_PLACES); 0 = no limit. */
  places: number
  taken: number
  waiting: number
  /** Running, first begun first; then waiting, longest first. */
  trials: TrialRow[]
}

export type WebsiteCallKind = 'test' | 'signup' | 'change' | 'read' | 'link' | 'other'

/** A call the membership website made, and what it was answered (step 40c). */
export interface WebsiteCall {
  id: string
  /** The latest time, when the same call came more than once within an hour. */
  at: number
  kind: WebsiteCallKind
  ok: boolean
  /** The HTTP status. */
  status: number
  times: number
  /** Why it was refused, as the website was told. */
  reason?: string
  /** The website's id for the membership. */
  externalId?: string
  /** The plan and status it sent ("member, trialing"). */
  said?: string
}

const CALL_WORDS: Record<WebsiteCallKind, string> = {
  test: 'Tested the connection',
  signup: 'Signed a member up',
  change: 'Changed a membership',
  read: 'Looked a membership up',
  link: 'Asked for a sign-in link',
  other: 'Called an address Producer doesn’t have',
}

/** What to do about a refused call, for the reasons that have one answer. */
const CALL_FIXES: Array<[RegExp, string]> = [
  [/^Bad signature/, 'The secret saved on the website isn’t this server’s. Paste PROVISION_SECRET from Railway into the website’s connection again.'],
  [/Missing X-PS-Timestamp|malformed X-PS-Signature/, 'It wasn’t signed, so it probably isn’t the website at all. Nothing was changed.'],
  [/more than 5 minutes from/, 'The website’s clock is more than 5 minutes out.'],
  [/already used/, 'The same call arrived twice. The first one counted.'],
  [/isn’t set up on this server/, 'PROVISION_SECRET isn’t set on this server, or it is shorter than 32 characters.'],
  [/^No such membership|^No membership /, 'Producer never made this membership. The website signs the member up when it hears this.'],
  [/account with this email is disabled|That account is disabled/, 'An operator disabled this account (Operator → People).'],
]

/** One line for a call, and what to do when it was refused. */
export function websiteCallLine(c: WebsiteCall): { text: string; fix?: string } {
  const what = `${CALL_WORDS[c.kind]}${c.said ? ` (${c.said.replace('_', ' ')})` : ''}`
  if (c.ok) return { text: what }
  const fix = CALL_FIXES.find(([re]) => re.test(c.reason ?? ''))?.[1]
  return { text: `${what}: refused`, fix: fix ?? c.reason ?? `Answered ${c.status}` }
}

/** Operator → Memberships: who is on a trial, what the website has said, and the spaces whose membership ended. */
export interface MembershipsView extends EndedMemberships {
  /** Whether the website's calls are accepted at all (PROVISION_SECRET). */
  connected: boolean
  trials: TrialsView
  calls: WebsiteCall[]
}

export interface StorageUsageRow {
  workspaceId: string
  name: string
  personal: boolean
  owner?: string
  bytes: number
  files: number
}

export interface OrphanObject {
  key: string
  size: number
  mtimeMs: number
  /** Why it's orphaned: its space, clip, font or project no longer exists. */
  reason: 'workspace' | 'asset' | 'font' | 'preview'
}

export interface OrphanScan {
  scanId: string
  dryRun: boolean
  /** The first few hundred, largest first. */
  objects: OrphanObject[]
  count: number
  bytes: number
  /** Objects looked at. */
  scanned: number
  /** After a confirmed run: how many were removed (some may have stopped being orphans meanwhile). */
  removed?: number
}
