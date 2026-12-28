// Client for the operations routes (contract: packages/core/src/operations.ts): a space's audit log (P-8) and the
// operator tools (P-10). Kept beside lib/api.ts so the two change independently.
import type { AuditEntry, BackupsView, CrashGroup, DemosView, LiveSite, MembershipsView, Problem, ProblemProject, LibraryItemStatus, LibraryKind, OperatorJob, OperatorUser, OperatorUserDetail, OrphanScan, Page, PlatformAiProvider, PlatformAiSettings, RehearsalView, ScoreOnly, ScoreView, StorageUsageRow } from '@producer/core'
import { req } from './api'

const enc = encodeURIComponent
const qs = (o: Record<string, string | number | undefined>) => {
  const p = Object.entries(o).filter(([, v]) => v !== undefined && v !== '')
  return p.length ? `?${p.map(([k, v]) => `${k}=${enc(String(v))}`).join('&')}` : ''
}

export const opsApi = {
  spaceAudit: (workspaceId: string, o: { kind?: string; cursor?: string } = {}) => req<Page<AuditEntry>>('GET', `/workspaces/${enc(workspaceId)}/audit${qs({ limit: 50, ...o })}`),

  users: (q: string) => req<OperatorUser[]>('GET', `/operator/users${qs({ q })}`),
  user: (id: string) => req<OperatorUserDetail>('GET', `/operator/users/${enc(id)}`),
  disable: (id: string, reason?: string) => req<OperatorUserDetail>('POST', `/operator/users/${enc(id)}/disable`, reason ? { reason } : {}),
  enable: (id: string) => req<OperatorUserDetail>('POST', `/operator/users/${enc(id)}/enable`),
  reset: (id: string, mode: 'mail' | 'link') => req<{ ok: true; mode: 'mail' | 'link'; emailed?: boolean; url?: string }>('POST', `/operator/users/${enc(id)}/reset`, { mode }),

  jobs: (o: { status?: string; kind?: string; workspaceId?: string; q?: string; cursor?: string } = {}) => req<Page<OperatorJob>>('GET', `/operator/jobs${qs({ limit: 50, ...o })}`),
  job: (id: string) => req<OperatorJob>('GET', `/operator/jobs/${enc(id)}`),
  requeue: (id: string) => req<OperatorJob>('POST', `/operator/jobs/${enc(id)}/requeue`),
  cancelJob: (id: string) => req<OperatorJob>('POST', `/operator/jobs/${enc(id)}/cancel`),

  storage: (q = '') => req<StorageUsageRow[]>('GET', `/operator/storage${qs({ q })}`),
  orphans: (scanId?: string) => req<OrphanScan>('POST', '/operator/storage/orphans', scanId ? { scanId } : {}),
  /** The media library (21 Nov 2026): what is made, being made or failed; and having the rest made with a space's keys. */
  library: () => req<LibraryItemStatus[]>('GET', '/operator/library'),
  makeLibrary: (workspaceId: string, kinds?: LibraryKind[]) => req<{ queued: string[]; going?: boolean }>('POST', '/operator/library/make', { workspaceId, ...(kinds ? { kinds } : {}) }),
  /** Which shared key serves spaces that chose no AI provider: the server's Claude or OpenRouter (27 Nov 2026). */
  aiDefault: () => req<PlatformAiSettings>('GET', '/operator/ai-default'),
  setAiDefault: (u: { defaultProvider?: PlatformAiProvider; openrouterModel?: string | null }) => req<PlatformAiSettings>('PUT', '/operator/ai-default', u),

  /** How the app has broken in people's browsers (step 20b). */
  crashes: () => req<CrashGroup[]>('GET', '/operator/crashes'),
  crashFixed: (id: string, fixed: boolean) => req<CrashGroup>('POST', `/operator/crashes/${enc(id)}/fixed`, { fixed }),

  /** What members said isn't working (step 42), and a project one of them let the Producer team open. */
  problems: () => req<Problem[]>('GET', '/operator/problems'),
  problemAnswered: (id: string, answered: boolean) => req<Problem>('POST', `/operator/problems/${enc(id)}/answered`, { answered }),
  problemProject: (id: string) => req<ProblemProject>('GET', `/operator/problems/${enc(id)}/project`),

  /** What happens on the live site, a week at a time (step 25). */
  live: () => req<LiveSite>('GET', '/operator/live'),

  /** Free trials and their places, the website's calls (step 40), and spaces whose membership ended (step 29). */
  memberships: () => req<MembershipsView>('GET', '/operator/memberships'),
  startTrial: (workspaceId: string) => req<MembershipsView>('POST', `/operator/memberships/${enc(workspaceId)}/start-trial`),
  deleteEnded: (workspaceId: string, name: string) => req<{ ok: true }>('POST', `/operator/memberships/${enc(workspaceId)}/delete`, { name }),
  /** The nightly rehearsal (step 26): the week's nights, the month's AI, Run now and Stop. */
  rehearsal: () => req<RehearsalView>('GET', '/operator/rehearsal'),
  /** Run now; with turns (step 32), those turns tonight, due or not. */
  rehearse: (turns: string[] = []) => req<RehearsalView>('POST', '/operator/rehearsal/run', turns.length ? { turns } : {}),
  stopRehearsal: () => req<{ ok: true }>('POST', '/operator/rehearsal/stop', {}),
  /** Backups (step 37): the copies and restore checks, Back up now and Check a restore now. */
  backups: () => req<BackupsView>('GET', '/operator/backups'),
  backup: (kind: 'backup' | 'drill') => req<BackupsView>('POST', '/operator/backups/run', { kind }),

  /** Demo videos (step 38): made by the server, watched and downloaded here, shown on the first screen by choice. */
  demos: () => req<DemosView>('GET', '/operator/demos'),
  makeDemos: (ids: string[]) => req<DemosView>('POST', '/operator/demos/make', { ids }),
  stopDemos: () => req<DemosView>('POST', '/operator/demos/stop', {}),
  demoRecording: (assetId: string) => req<DemosView>('PUT', '/operator/demos/recording', { assetId, agreed: true }),
  showDemo: (id: string, shown: boolean) => req<DemosView>('PUT', `/operator/demos/${enc(id)}/shown`, { shown }),

  /** How good the AI is (step 44): recordings scored one at a time, and a person's answers where code can't tell. */
  score: () => req<ScoreView>('GET', '/operator/score'),
  runScore: (material: string, o: { only?: ScoreOnly; trial?: boolean } = {}) => req<ScoreView>('POST', '/operator/score/run', { material, ...o }),
  stopScore: () => req<ScoreView>('POST', '/operator/score/stop', {}),
  answerScore: (run: string, item: string, ok: boolean | null, note?: string) => req<ScoreView>('PUT', `/operator/score/${enc(run)}/${enc(item)}`, { ok, ...(note?.trim() ? { note } : {}) }),

  audit: (o: { q?: string; kind?: string; userId?: string; workspaceId?: string; cursor?: string } = {}) => req<Page<AuditEntry>>('GET', `/operator/audit${qs({ limit: 50, ...o })}`),
}
