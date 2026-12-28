// Typed client for the Producer Studio API (contract: packages/core/src/api.ts).
import type {
  Asset,
  AuthOptions,
  ApiError,
  AssetRecord,
  AssistantRequest,
  AssistantResult,
  AssetUsage,
  BrandKitDoc,
  CopyAssetRequest,
  CopyProjectRequest,
  BeatLine,
  BeatPlan,
  CutPlan,
  GraphicSound,
  Framing,
  DeleteExportResult,
  EmptyTrashResult,
  SearchResults,
  SpaceExport,
  TrashResult,
  UploadTicket,
  CreateProjectRequest,
  DesktopSettings,
  Device,
  ExportRecord,
  ExportRequest,
  ExportResult,
  InviteInfo,
  Job,
  MeResponse,
  Page,
  PendingInvite,
  PreferencesResponse,
  Member,
  SpaceMembershipResponse,
  ProduceAssembleRequest,
  ProduceReviseRequest,
  ProduceRevised,
  ProduceRoughRequest,
  RoughCutView,
  ProduceCapabilities,
  ProduceDraftRequest,
  ProduceScriptRequest,
  Project,
  ProjectDocResponse,
  ProjectSummary,
  ProjectVersionResponse,
  ProjectVersionSummary,
  SceneCuts,
  SmartJobRequest,
  SmartJobResult,
  SmartToolsInfo,
  SmoothCopyResult,
  ScriptScene,
  ShareLink,
  SyncStatus,
  SystemInfo,
  TemplateSummary,
  Transcript,
  TtsRequest,
  UserPreferences,
  Voice,
  Workspace,
  WriteRequest,
} from '@producer/core'
import type { ProblemReport, ProblemSent, PictureSize, PictureSpec, PostPictures, PublisherQueue, FootageAsk, FootageSearch, FootageSource, FootageStatus, ExportRoom, ExportThumbs, PostEdit, PostWords, ThumbDesign, FinishCheckResult, Conversation, ConversationInfo, ConversationResult, LineUpRequest, PersonSample, ShortsPlan, LibraryClip, LookResult, LibraryEntry, LibraryTrack, MultipartPlan, TranscriptionInfo } from '@producer/core'
import { MULTIPART_FROM_BYTES, PART_MB, rememberUpload, resumeKey, savedUpload, sendParts, UploadPausedError, xhrTransport } from './multipartUpload'

/** The cut-out on one still: the person over transparency, and the frame as recorded (data: URLs, the still's size). */
export interface CutOutStillResult {
  /** Seconds into the file (kept inside the clip). */
  at: number
  width: number
  height: number
  cutout: string
  frame: string
  ms: number
  /** Said when the owner's own removal tool will make the whole clip's cut-out. */
  note?: string
}

export class HttpError extends Error {
  status: number
  body: ApiError
  constructor(status: number, body: ApiError) {
    // a server failure names the request, so the person can quote it (P-7); the server's own 500 sentence already does
    const msg = body.error || `HTTP ${status}`
    super(status >= 500 && body.requestId && !msg.includes(body.requestId) ? `${msg} (reference ${body.requestId})` : msg)
    this.status = status
    this.body = body
  }
}

let onUnauthorized: (() => void) | undefined

/** lib/session listens here: a 401 may mean the session ended. */
export function setUnauthorizedHandler(fn: (() => void) | undefined) {
  onUnauthorized = fn
}

/** Call after any /api response: a 401 outside sign-in itself has the session checked (it may have expired). */
export function noteStatus(path: string, status: number) {
  if (status === 401 && !path.startsWith('/auth/')) onUnauthorized?.()
}

/**
 * Base versions (P-14): the ETag a record's GET or update answered with, by path. A later PUT/PATCH to the same path
 * sends it as If-Match, so a change made elsewhere since is answered 412 instead of being overwritten.
 */
const etags = new Map<string, string>()
const pathOnly = (path: string) => path.split('?')[0]

/** Extra request headers: `ifMatch` (null: none, even a remembered one) and `idempotencyKey`. */
interface ReqOpts {
  ifMatch?: string | null
  idempotencyKey?: string
  signal?: AbortSignal
}

export async function req<T>(method: string, path: string, body?: unknown, opts: ReqOpts = {}): Promise<T> {
  const headers: Record<string, string> = {}
  if (body !== undefined) headers['content-type'] = 'application/json'
  const ifMatch = opts.ifMatch === null ? undefined : opts.ifMatch ?? (method === 'PUT' || method === 'PATCH' ? etags.get(pathOnly(path)) : undefined)
  if (ifMatch) headers['if-match'] = ifMatch
  if (opts.idempotencyKey) headers['idempotency-key'] = opts.idempotencyKey
  const res = await fetch(`/api${path}`, {
    method,
    credentials: 'include',
    headers: Object.keys(headers).length ? headers : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    ...(opts.signal ? { signal: opts.signal } : {}),
  })
  noteStatus(path, res.status)
  const tag = res.headers?.get?.('etag')
  if (tag && res.ok) etags.set(pathOnly(path), tag)
  if (!res.ok) {
    let err: ApiError = { error: res.statusText }
    try {
      err = await res.json()
    } catch {
      /* non-JSON error */
    }
    throw new HttpError(res.status, err)
  }
  if (res.status === 204) return undefined as T
  return (await res.json()) as T
}

const newKey = () => (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `k${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`)
/** Waits between tries of a request that starts a job. */
export const IDEMPOTENT_RETRY_MS = [1000, 3000]

/**
 * A POST that starts work (an export, a voiceover, a transcription): sent with an Idempotency-Key, and when the
 * answer is lost (network down, the proxy gave up) sent again with the same key, so the server answers with the job
 * it already made instead of making a second one.
 */
export async function reqOnce<T>(method: string, path: string, body?: unknown): Promise<T> {
  const key = newKey()
  for (let attempt = 0; ; attempt++) {
    try {
      return await req<T>(method, path, body, { idempotencyKey: key })
    } catch (e) {
      const lost = !(e instanceof HttpError) || e.status === 502 || e.status === 503 || e.status === 504
      if (!lost || attempt >= IDEMPOTENT_RETRY_MS.length) throw e
      await new Promise((r) => setTimeout(r, IDEMPOTENT_RETRY_MS[attempt]))
    }
  }
}

const qs = (o: Record<string, string | number | boolean | undefined>) => {
  const p = new URLSearchParams()
  for (const [k, v] of Object.entries(o)) if (v !== undefined) p.set(k, String(v))
  const s = p.toString()
  return s ? `?${s}` : ''
}

/**
 * A whole list from a paged route: each page asks for the next (`cursor` = the last page's `nextCursor`) until there is
 * none, so a long list never quietly stops at the first page. (A plain array, from an older server, is the whole list.)
 */
async function listAll<T>(path: string, onPage?: (soFar: T[]) => void): Promise<T[]> {
  const out: T[] = []
  let cursor: string | undefined
  for (let pages = 0; pages < 1000; pages++) {
    const sep = path.includes('?') ? '&' : '?'
    const page = await req<Page<T> | T[]>('GET', `${path}${sep}limit=${LIST_PAGE}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)
    if (Array.isArray(page)) return page
    out.push(...page.items)
    // a big library shows its first page while the rest arrives (A-15)
    if (page.nextCursor) onPage?.(out.slice())
    if (!page.nextCursor || page.nextCursor === cursor) break
    cursor = page.nextCursor
  }
  return out
}

/** Items per page when reading a whole list (the server's largest page). */
export const LIST_PAGE = 500

/** Stream an SSE response from a POST endpoint; calls onEvent for each `event:`/`data:` pair. */
export async function postStream(path: string, body: unknown, onEvent: (event: string, data: unknown) => void, signal?: AbortSignal): Promise<void> {
  const res = await fetch(`/api${path}`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
    body: JSON.stringify(body),
    signal,
  })
  noteStatus(path, res.status)
  if (!res.ok || !res.body) {
    let err: ApiError = { error: res.statusText }
    try {
      err = await res.json()
    } catch {
      /* ignore */
    }
    throw new HttpError(res.status, err)
  }
  const reader = res.body.getReader()
  const dec = new TextDecoder()
  let buf = ''
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    buf += dec.decode(value, { stream: true })
    let idx: number
    while ((idx = buf.indexOf('\n\n')) >= 0) {
      const chunk = buf.slice(0, idx)
      buf = buf.slice(idx + 2)
      let event = 'message'
      const data: string[] = []
      for (const line of chunk.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim()
        else if (line.startsWith('data:')) data.push(line.slice(5).trimStart())
      }
      if (!data.length) continue
      let parsed: unknown = data.join('\n')
      try {
        parsed = JSON.parse(parsed as string)
      } catch {
        /* plain text */
      }
      onEvent(event, parsed)
    }
  }
}

export const mediaUrl = (assetId: string, variant: 'source' | 'proxy' | 'thumb' | 'filmstrip' | 'audio' | 'waveform' = 'source') => `/api/media/${encodeURIComponent(assetId)}/${variant}`

/** Why a PUT to storage was refused, in words — S3 answers with an XML <Code> (e.g. InvalidAccessKeyId). */
function storageRefusal(xhr: XMLHttpRequest): string {
  let code = ''
  try {
    code = xhr.responseText.match(/<Code>([^<]+)<\/Code>/)?.[1] ?? ''
  } catch {
    /* response not readable */
  }
  const what = `${xhr.status}${code ? ` ${code}` : ''}`
  if (xhr.status === 403) return `storage refused the upload (${what}) — the server's storage credentials may have been rotated`
  if (xhr.status === 413) return `the file is too large for storage (${what})`
  return `storage answered ${what}`
}

/** What an AI picture behind a thumbnail would cost on the space's picture key, or why none can be made. */
/** Templates → Image (step 27): the picture layouts drawn in the space's brand. */
export interface PictureTemplates {
  size: PictureSize
  brand: { name: string; colors: string[]; fonts: { headline: string; body: string }; logo: boolean }
  templates: Array<{ id: 'quote' | 'carousel'; name: string; about: string; sizes: PictureSize[]; size: PictureSize; width: number; height: number; pictures: string[] }>
}

export type ThumbPicture = { provider: string; cents: number | null } | { why: string }

export const api = {
  // auth
  me: () => req<MeResponse>('GET', '/auth/me'),
  /** How people get an account here: in the app, or through the membership website (public). */
  authOptions: () => req<AuthOptions>('GET', '/auth/options'),
  login: (email: string, password: string) => req<MeResponse>('POST', '/auth/login', { email, password }),
  signup: (email: string, password: string, name: string) => req<MeResponse>('POST', '/auth/signup', { email, password, name }),
  logout: () => req<{ ok: true }>('POST', '/auth/logout'),
  preferences: () => req<PreferencesResponse>('GET', '/me/preferences'),
  savePreferences: (p: Partial<UserPreferences>) => req<PreferencesResponse>('PUT', '/me/preferences', p),

  // workspaces
  workspaces: () => req<Workspace[]>('GET', '/workspaces'),
  createWorkspace: (name: string) => req<Workspace>('POST', '/workspaces', { name }),
  /** `etag`: the space's base (Workspace.etag); a rename made elsewhere since is refused (412). */
  renameWorkspace: (id: string, name: string, etag?: string) => req<Workspace>('PATCH', `/workspaces/${id}`, { name }, { ifMatch: etag }),
  deleteWorkspace: (id: string) => req<{ ok: true }>('DELETE', `/workspaces/${id}`),
  members: (id: string) => req<Member[]>('GET', `/workspaces/${id}/members`),
  membership: (id: string) => req<SpaceMembershipResponse>('GET', `/workspaces/${id}/membership`),
  claimMembership: (id: string) => req<{ url: string; claim: string; expiresAt: number }>('POST', `/workspaces/${id}/membership/claim`),
  invite: (id: string, email: string, role: string) => req<{ ok: true; inviteUrl: string; expiresAt: number; emailed?: boolean }>('POST', `/workspaces/${id}/invites`, { email, role }),
  setMemberRole: (id: string, userId: string, role: Member['role']) => req<{ ok: true; role: Member['role'] }>('PATCH', `/workspaces/${id}/members/${encodeURIComponent(userId)}`, { role }),
  /** Remove a member (owner), or leave when `userId` is your own. */
  removeMember: (id: string, userId: string) => req<{ ok: true }>('DELETE', `/workspaces/${id}/members/${encodeURIComponent(userId)}`),
  invites: (id: string) => req<PendingInvite[]>('GET', `/workspaces/${id}/invites`),
  revokeInvite: (id: string, token: string) => req<{ ok: true }>('DELETE', `/workspaces/${id}/invites/${encodeURIComponent(token)}`),
  inviteInfo: (token: string) => req<InviteInfo>('GET', `/invites/${encodeURIComponent(token)}`),
  acceptInvite: (token: string) => req<Workspace>('POST', `/invites/${encodeURIComponent(token)}/accept`),
  brand: (id: string) => req<BrandKitDoc>('GET', `/workspaces/${id}/brand`),
  /** Sent with the base its last read or save answered with: a save made elsewhere since is refused (412). */
  saveBrand: (id: string, doc: BrandKitDoc) => req<BrandKitDoc>('PUT', `/workspaces/${id}/brand`, doc),

  // projects
  projects: (workspaceId: string, opts: { trashed?: boolean; templates?: boolean; onPage?: (soFar: ProjectSummary[]) => void } = {}) =>
    listAll<ProjectSummary>(`/projects${qs({ workspaceId, trashed: opts.trashed ? 1 : 0, templates: opts.templates ? 1 : undefined })}`, opts.onPage),
  createProject: (body: CreateProjectRequest) => req<ProjectDocResponse>('POST', '/projects', body),
  project: (id: string) => req<ProjectDocResponse>('GET', `/projects/${id}`),
  saveProject: (id: string, project: Project, baseVersion: number) => req<{ version: number; updatedAt: number }>('PUT', `/projects/${id}`, { project, baseVersion }),
  /** `baseVersion`: the version the screen showed; a save or rename made since is refused (409). */
  patchProject: (id: string, patch: { name?: string; trashed?: boolean; isTemplate?: boolean; tags?: string[]; baseVersion?: number }) => req<ProjectSummary>('PATCH', `/projects/${id}`, patch),
  duplicateProject: (id: string) => req<ProjectSummary>('POST', `/projects/${id}/duplicate`),
  /** Into another space, with copies of its clips (A-13); `move` also trashes the original. */
  copyProject: (id: string, body: CopyProjectRequest) => req<ProjectSummary & { missingMedia: number }>('POST', `/projects/${id}/copy`, body),
  deleteProject: (id: string) => req<{ ok: true }>('DELETE', `/projects/${id}`),
  // version history (P-15)
  versions: (id: string) => req<ProjectVersionSummary[]>('GET', `/projects/${id}/versions`),
  version: (id: string, versionId: string) => req<ProjectVersionResponse>('GET', `/projects/${id}/versions/${encodeURIComponent(versionId)}`),
  /** The saved copy of project version `version` (404 once history has thinned it away). */
  versionAt: (id: string, version: number) => req<ProjectVersionResponse>('GET', `/projects/${id}/versions/at/${version}`),
  nameCurrentVersion: (id: string, name: string) => req<ProjectVersionSummary>('POST', `/projects/${id}/versions`, { name }),
  nameVersion: (id: string, versionId: string, name: string | null) => req<ProjectVersionSummary>('PATCH', `/projects/${id}/versions/${encodeURIComponent(versionId)}`, { name }),
  restoreVersion: (id: string, versionId: string, baseVersion: number) => req<{ version: number; updatedAt: number }>('POST', `/projects/${id}/versions/${encodeURIComponent(versionId)}/restore`, { baseVersion }),

  // assets
  /** Light records (no transcripts): `asset(id)` has the full one. */
  assets: (workspaceId: string, kind?: string, opts: { trashed?: boolean; onPage?: (soFar: AssetRecord[]) => void } = {}) =>
    listAll<AssetRecord>(`/assets${qs({ workspaceId, kind, trashed: opts.trashed ? 1 : undefined })}`, opts.onPage),
  asset: (id: string) => req<AssetRecord>('GET', `/assets/${id}`),
  /** `etag`: the record's base (AssetRecord.etag); a change made elsewhere since is refused (412). */
  renameAsset: (id: string, name: string, etag?: string) => req<AssetRecord>('PATCH', `/assets/${id}`, { name }, { ifMatch: etag }),
  /** Which project's Media panel lists a clip (null: the library only). */
  setAssetProject: (id: string, projectId: string | null) => req<AssetRecord>('PATCH', `/assets/${id}`, { projectId }),
  /** A clip's transcript with its speaker labels changed (editors). */
  setTranscript: (id: string, transcript: Transcript, etag?: string) => req<AssetRecord>('PATCH', `/assets/${id}`, { transcript }, { ifMatch: etag }),
  /** Into the media trash (A-14): nothing is removed until the trash is emptied. */
  deleteAsset: (id: string) => req<TrashResult>('DELETE', `/assets/${id}`),
  restoreAsset: (id: string) => req<AssetRecord>('POST', `/assets/${id}/restore`),
  assetUsage: (id: string) => req<AssetUsage>('GET', `/assets/${id}/usage`),
  /** Remove trashed clips for good: all of the space's, or only `ids`. */
  emptyTrash: (workspaceId: string, ids?: string[]) => req<EmptyTrashResult>('POST', '/assets/trash/empty', { workspaceId, ids }),
  /** A job on the server (a big file takes a while); resolves with the copy once it's made. */
  async copyAsset(id: string, body: CopyAssetRequest): Promise<AssetRecord> {
    const job = await reqOnce<Job<{ asset: AssetRecord }>>('POST', `/assets/${id}/copy`, body)
    const done = job.status === 'done' ? job : await waitForJob<{ asset: AssetRecord }>(job.id)
    if (done.status !== 'done' || !done.result) throw new Error(done.error || 'The clip couldn’t be copied')
    return done.result.asset
  },
  /** A new file for a clip, kept under its id (every project using it follows). onProgress 0..1. */
  async replaceAsset(id: string, file: File, onProgress?: (f: number) => void): Promise<AssetRecord> {
    const ticket = await req<UploadTicket>('POST', `/assets/${id}/replace`, { filename: file.name, mime: file.type || 'application/octet-stream', size: file.size })
    await new Promise<void>((resolve, reject) => {
      const xhr = new XMLHttpRequest()
      xhr.open('PUT', ticket.url)
      xhr.withCredentials = ticket.url.startsWith('/')
      for (const [k, v] of Object.entries(ticket.headers)) xhr.setRequestHeader(k, v)
      xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total)
      xhr.onload = () => (xhr.status < 300 ? resolve() : reject(new Error(`${file.name}: ${storageRefusal(xhr)}`)))
      xhr.onerror = () => reject(new Error(`${file.name}: the file couldn't be sent to storage`))
      xhr.send(file)
    })
    return req<AssetRecord>('POST', `/assets/${id}/replace/complete`)
  },
  /** Upload a File: ticket -> PUT bytes -> complete. onProgress 0..1. */
  async upload(workspaceId: string, file: File, onProgress?: (f: number) => void, projectId?: string, opts: { onWaiting?: (waiting: boolean) => void } = {}): Promise<AssetRecord> {
    // big files go up in parts that survive a drop or a reload (P-5), and wait out a lost connection (step 28)
    if (file.size >= MULTIPART_FROM_BYTES) return uploadResumable(workspaceId, file, onProgress, projectId, opts.onWaiting)
    const ticket = await req<{ assetId: string; url: string; method: 'PUT'; headers: Record<string, string> }>('POST', '/uploads', {
      workspaceId,
      ...(projectId ? { projectId } : {}),
      filename: file.name,
      mime: file.type || 'application/octet-stream',
      size: file.size,
    })
    try {
      await new Promise<void>((resolve, reject) => {
        const xhr = new XMLHttpRequest()
        xhr.open('PUT', ticket.url)
        xhr.withCredentials = ticket.url.startsWith('/')
        for (const [k, v] of Object.entries(ticket.headers)) xhr.setRequestHeader(k, v)
        xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total)
        xhr.onload = () => (xhr.status < 300 ? resolve() : reject(new Error(storageRefusal(xhr))))
        xhr.onerror = () => reject(new Error("the file couldn't be sent to storage (it refused the connection or the network dropped)"))
        xhr.send(file)
      })
    } catch (e) {
      // Tell the server, or the clip sits on "Processing" in everyone's library for good.
      const reason = e instanceof Error ? e.message : String(e)
      await req('POST', `/assets/${ticket.assetId}/abort`, { reason }).catch(() => undefined)
      throw new Error(`${file.name}: upload failed — ${reason}`)
    }
    return req<AssetRecord>('POST', `/assets/${ticket.assetId}/complete`)
  },
  /** Re-run processing for a clip that failed (its file must already be in storage). */
  retryAsset: (id: string) => reqOnce<AssetRecord>('POST', `/assets/${id}/complete`),

  // jobs
  job: <R = unknown>(id: string) => req<Job<R>>('GET', `/jobs/${id}`),
  jobs: (opts: { projectId?: string; workspaceId?: string }) => listAll<Job>(`/jobs${qs(opts)}`),
  cancelJob: (id: string) => req<Job>('POST', `/jobs/${id}/cancel`),

  // ai
  /** Edit my recording: plan the cuts for one clip of someone talking (the job's result is the plan; nothing changes yet). */
  recordingShorts: (assetId: string) => reqOnce<Job<{ plan: ShortsPlan }>>('POST', '/ai/recording/shorts', { assetId }),
  recordingCutPlan: (body: { projectId: string; itemId: string; assetId: string; start: number; end: number }) => reqOnce<Job<{ plan: CutPlan }>>('POST', '/ai/recording/cut-plan', body),
  recordingGraphicsPlan: (body: { projectId: string; from: number; lines: BeatLine[]; sound?: boolean; look?: { assetId: string } }) => reqOnce<Job<{ plan: BeatPlan; sounds: GraphicSound[]; framing?: Framing | null }>>('POST', '/ai/recording/graphics-plan', body),
  /** Graphics over footage, part 2c: a picture's still (the space's AI writes the drawing once; the code stays on the server). */
  recordingGraphicsPicture: (body: { projectId: string; description: string; words: Array<{ w: string; start: number; end?: number }>; duration: number; size: { width: number; height: number } }) => reqOnce<Job<{ still: string; plan: string; description: string }>>('POST', '/ai/recording/graphics-picture', body),
  /** …and its animation, rendered from that still's drawing as a transparent video of the project. */
  recordingGraphicsPictureRender: (body: { projectId: string; stillJobId?: string; savedId?: string; duration: number; name?: string }) => reqOnce<Job<{ asset: Asset }>>('POST', '/ai/recording/graphics-picture/render', body),
  /** Part 6c: a public page recorded as a scroll (a website graphic over footage), once the person says it is theirs to show. */
  /** Step 9: one cutaway's footage from the free stock libraries (job 'media.cutaway'). */
  findCutaway: (body: { projectId: string; search: string; said?: string; seconds: number; avoid?: string[]; source?: FootageAsk }) =>
    reqOnce<Job<CutawayFound>>('POST', '/cutaways', body),
  /** Step 17: moments of the space's footage whose picture, words or name match; and how much of it can be searched. */
  searchFootage: (workspaceId: string, q: string, opts: { limit?: number; signal?: AbortSignal } = {}) => req<FootageSearch>('GET', `/footage/search${qs({ workspaceId, q, limit: opts.limit })}`, undefined, opts.signal ? { signal: opts.signal } : undefined),
  footageStatus: (workspaceId: string) => req<FootageStatus>('GET', `/footage${qs({ workspaceId })}`),
  /** Whether this server can find stock footage; with a space, where its cutaways can come from (step 9b). */
  cutawaysAvailable: (workspaceId?: string) => req<{ available: boolean; why?: string; sources?: CutawaySources }>('GET', `/cutaways${qs({ workspaceId })}`),
  recordWebsite: (body: { projectId: string; url: string; confirmed: true; width: number; height: number; duration: number; words?: Array<{ w: string; start: number }>; ai?: boolean }) => reqOnce<Job<{ asset: Asset; title: string; url: string; note?: string }>>('POST', '/website', body),
  /** Whether this server can record a website. */
  websiteInfo: () => req<{ available: boolean; why?: string }>('GET', '/website'),
  /** The look this space last chose for its recordings (a filter id), offered first next time. */
  recordingLook: (workspaceId: string) => req<{ look: string | null }>('GET', `/ai/recording/look?workspaceId=${encodeURIComponent(workspaceId)}`),
  setRecordingLook: (workspaceId: string, look: string | null) => req<{ look: string | null }>('PUT', '/ai/recording/look', { workspaceId, look }),
  transcribe: (assetId: string, language?: string) => reqOnce<Job<{ assetId: string; transcript: Transcript }>>('POST', '/ai/transcribe', { assetId, language }),
  /** What transcription on this server can do: its model, and the languages it can be asked for (P-20). */
  transcription: () => req<TranscriptionInfo>('GET', '/ai/transcription'),
  tts: (body: TtsRequest) => reqOnce<Job<{ asset: AssetRecord; duration: number }>>('POST', '/ai/tts', body),
  voices: (workspaceId?: string) => req<Voice[]>('GET', `/ai/voices${workspaceId ? `?workspaceId=${encodeURIComponent(workspaceId)}` : ''}`),
  voiceSampleUrl: (id: string) => `/api/ai/voices/${encodeURIComponent(id)}/sample`,
  /** The music library (server routes/music.ts): its tracks, one to listen to, and the space's clip of one. */
  musicLibrary: () => req<Array<LibraryEntry<LibraryTrack>>>('GET', '/music'),
  musicPreviewUrl: (id: string) => `/api/music/${encodeURIComponent(id)}/preview`,
  addLibraryMusic: (id: string, body: { workspaceId: string; projectId?: string }) => req<AssetRecord>('POST', `/music/${encodeURIComponent(id)}/add`, body),
  /** The song as the video's music, in place of the music it has (a job; its result is the project's new version). */
  setVideoMusic: (id: string, body: { projectId: string }) => req<Job<{ version: number; song: string; seconds: number }>>('POST', `/music/${encodeURIComponent(id)}/use`, body),
  /** A sample of a music style, as a video's own music sounds (the brief's Listen). */
  styleSampleUrl: (style: string) => `/api/music/style/${encodeURIComponent(style)}/preview`,
  /** The clip library (server routes/clips.ts): animations and full-motion clips to watch and add. */
  clipLibrary: () => req<Array<LibraryEntry<LibraryClip>>>('GET', '/clips'),
  clipPreviewUrl: (id: string) => `/api/clips/${encodeURIComponent(id)}/preview`,
  clipPosterUrl: (id: string) => `/api/clips/${encodeURIComponent(id)}/poster`,
  addLibraryClip: (id: string, body: { workspaceId: string; projectId?: string }) => req<AssetRecord>('POST', `/clips/${encodeURIComponent(id)}/add`, body),
  /** A library item made the space's own: an animation in its brand, or any item remade for its topic (a job). */
  customizeLibrary: (kind: 'music' | 'clip', id: string, body: { workspaceId: string; projectId?: string; mode: 'brand' | 'topic'; topic?: string; aspect?: '16:9' | '9:16' | '1:1' }) =>
    req<Job>('POST', `/${kind === 'music' ? 'music' : 'clips'}/${encodeURIComponent(id)}/customize`, body),
  /** One take of a sound effect from a kit (the brief's preview of its sound effects). */
  sfxPreviewUrl: (kit: string, role: string) => `/api/music/sfx/${encodeURIComponent(kit)}/${encodeURIComponent(role)}`,
  /** Streams the writer's words; resolves with how many of the space's rules it followed. */
  write: async (body: WriteRequest, onDelta: (text: string) => void, signal?: AbortSignal): Promise<{ rules?: number }> => {
    let rules: number | undefined
    await postStream('/ai/write', body, (ev, data) => {
      if (ev === 'delta') onDelta((data as { text: string }).text)
      else if (ev === 'done') rules = (data as { rules?: number }).rules
    }, signal)
    return { rules }
  },
  produceScript: (body: ProduceScriptRequest) => reqOnce<Job<{ script: { scenes: ScriptScene[] }; rules?: number }>>('POST', '/ai/produce/script', body),
  /** 409 { details: { reason: 'edited' } }: the timeline was edited since the last assembly (send replace or intoCopy). */
  produceAssemble: (body: ProduceAssembleRequest) => reqOnce<Job<{ version: number; notes?: string[] }>>('POST', '/ai/produce/assemble', body),
  /** The rough cut (step 39): 409 { details: { reason: 'rough' | 'assembling', jobId } } while one is being made. */
  produceRough: (body: ProduceRoughRequest) => reqOnce<Job<{ scenes: ScriptScene[]; notes?: string[] }>>('POST', '/ai/produce/rough', body),
  /** The rough cut to watch; null when there is none (or what it was made of is gone). */
  roughCut: (projectId: string) => req<RoughCutView | null>('GET', `/ai/produce/rough${qs({ projectId })}`),
  /** One scene changed as a comment asks (nothing is saved: the script here is). */
  produceRevise: (body: ProduceReviseRequest) => reqOnce<ProduceRevised>('POST', '/ai/produce/revise', body),
  saveProducerDraft: (body: ProduceDraftRequest) => req<{ version: number }>('PUT', '/ai/produce/draft', body),
  produceCapabilities: (workspaceId: string) => req<ProduceCapabilities>('GET', `/ai/produce/capabilities${qs({ workspaceId })}`),
  assistant: (body: AssistantRequest, on: { text?: (d: string) => void; tool?: (name: string, summary: string) => void }, signal?: AbortSignal) =>
    new Promise<AssistantResult>((resolve, reject) => {
      let result: AssistantResult | undefined
      postStream('/ai/assistant', body, (ev, data) => {
        if (ev === 'text') on.text?.((data as { delta: string }).delta)
        else if (ev === 'tool') on.tool?.((data as { name: string }).name, (data as { summary: string }).summary)
        else if (ev === 'done') result = data as AssistantResult
        else if (ev === 'error') reject(new Error((data as { error: string }).error))
      }, signal)
        .then(() => (result ? resolve(result) : reject(new Error('Assistant ended without a result'))))
        .catch(reject)
    }),

  // export / share / templates
  exportProject: (id: string, body: ExportRequest) => reqOnce<Job<ExportResult>>('POST', `/projects/${id}/export`, body),
  /** Scene changes in a video clip's file (E-10): a short job; `from`/`to` are seconds into the file. */
  detectScenes: (assetId: string, body: { from?: number; to?: number; threshold?: number } = {}) => reqOnce<Job<SceneCuts>>('POST', `/assets/${assetId}/scenes`, body),
  /** Smart tools (E-21): what this server can do, and a job making a processed copy of a clip's media. */
  smartTools: () => req<SmartToolsInfo>('GET', '/smart-tools'),
  smartTool: (assetId: string, tool: 'stabilise' | 'denoise' | 'remove-background' | 'sketch' | 'voice', body: SmartJobRequest = {}) => reqOnce<Job<SmartJobResult>>('POST', `/assets/${assetId}/${tool}`, body),
  /** The cut-out on one still (part 6d's preview): `at` seconds into the clip's file, back in a second or two. */
  /** Conversations (roadmap step 16): who speaks when, and where each sits; null until the job has listened. */
  conversation: (assetId: string) => req<ConversationInfo>('GET', `/assets/${assetId}/conversation`),
  findSpeakers: (assetId: string, count?: number) => reqOnce<Job<ConversationResult>>('POST', `/assets/${assetId}/conversation`, count ? { count } : {}),
  nameSpeakers: (assetId: string, people: Array<{ id: string; name?: string; seat?: string | null }>) => req<{ conversation: Conversation; asset: AssetRecord }>('PATCH', `/assets/${assetId}/conversation`, { people }),
  /** Several recordings of one conversation, lined up by their sound. */
  lineUp: (body: LineUpRequest) => reqOnce<Job<ConversationResult>>('POST', '/assets/line-up', body),
  trackPerson: (assetId: string, ranges: Array<{ start: number; end: number }>) => reqOnce<Job<{ samples: PersonSample[]; step: number }>>('POST', `/assets/${assetId}/track`, { ranges }),
  cutOutStill: (assetId: string, body: { at: number }) => reqOnce<CutOutStillResult>('POST', `/assets/${assetId}/cut-out-still`, body),
  /** Smooth slow motion (E-17): a copy of source `from`..`to` with frames made in between, at `fps`. */
  smoothSlowMotion: (assetId: string, body: { from: number; to: number; fps: number; projectId?: string }) => reqOnce<Job<SmoothCopyResult>>('POST', `/assets/${assetId}/smooth`, body),
  exports: (projectId: string) => req<ExportRecord[]>('GET', `/exports${qs({ projectId })}`),
  /** The finish check (roadmap step 3): watch an export for faults the timeline doesn't explain. */
  exportRoom: (workspaceId: string) => req<ExportRoom>('GET', `/usage/export-room${qs({ workspaceId })}`),
  checkExport: (exportId: string) => reqOnce<Job<FinishCheckResult>>('POST', `/exports/${encodeURIComponent(exportId)}/check`),
  lookExport: (exportId: string) => reqOnce<Job<LookResult>>('POST', `/exports/${encodeURIComponent(exportId)}/look`),
  /** Ready to post (step 8a): the words to post kept on an export (null before any were written). */
  postWords: (exportId: string) => req<{ post: PostWords | null; send?: import('@producer/core').PublisherSendView | null }>('GET', `/exports/${encodeURIComponent(exportId)}/post`),
  /** Have the space's AI write them (again, with what should change). */
  /** Step 10b: the teleprompter's "Write it for me" (job 'ai.record.script'). */
  recordScript: (workspaceId: string, topic: string, minutes: number, note?: string) => reqOnce<Job<RecordScript>>('POST', '/record/script', { workspaceId, topic, minutes, ...(note ? { note } : {}) }),
  /** Step 11a: a caption track's lines translated by the space's AI (job 'ai.captions.translate'). */
  translateCaptions: (workspaceId: string, language: string, lines: Array<{ id: string; text: string }>, from?: string) => reqOnce<Job<TranslatedCaptions>>('POST', '/captions/translate', { workspaceId, language, lines, ...(from ? { from } : {}) }),
  /** Step 11c: a caption track's lines spoken by a Gemini voice (job 'ai.dub'). */
  dubCaptions: (b: { workspaceId: string; projectId?: string; language: string; voice: string; lines: Array<{ id: string; text: string; start: number; end: number }> }) => reqOnce<Job<import('../editor/DubCaptions').DubbedResult>>('POST', '/captions/dub', b),
  /** Step 12b: the space's connection to MeYouSocial Publisher (never the token), and sending an export there. */
  publisherLink: (ws: string) => req<{ link: import('@producer/core').PublisherLinkView | null }>('GET', `/publisher/spaces/${encodeURIComponent(ws)}`),
  savePublisherLink: (ws: string, b: { url: string; token: string }) => reqOnce<{ link: import('@producer/core').PublisherLinkView }>('PUT', `/publisher/spaces/${encodeURIComponent(ws)}`, b),
  checkPublisherLink: (ws: string) => reqOnce<{ link: import('@producer/core').PublisherLinkView }>('POST', `/publisher/spaces/${encodeURIComponent(ws)}/check`, {}),
  removePublisherLink: (ws: string) => reqOnce<{ link: null }>('DELETE', `/publisher/spaces/${encodeURIComponent(ws)}`),
  spaceResults: (ws: string) => req<import('@producer/core').SpaceResults>('GET', `/publisher/spaces/${encodeURIComponent(ws)}/results`),
  refreshSpaceResults: (ws: string) => reqOnce<import('@producer/core').SpaceResults>('POST', `/publisher/spaces/${encodeURIComponent(ws)}/results/refresh`, {}),
  tellResults: (ws: string, tell: boolean) => req<import('@producer/core').SpaceResults>('PUT', `/publisher/spaces/${encodeURIComponent(ws)}/results/tell`, { tell }),
  sendToPublisher: (exportId: string) => reqOnce<Job<{ exportId: string; published: import('@producer/core').ExportPublished }>>('POST', `/publisher/exports/${encodeURIComponent(exportId)}/send`, {}),
  /** Step 13a: the keys AI apps use to read and edit a space; the key itself is in makeAgentKey's answer only. */
  agentKeys: (ws: string) => req<import('@producer/core').AgentKeys>('GET', `/agents/spaces/${encodeURIComponent(ws)}`),
  /** Step 13c: what an AI app that sent the person to /connect wants, and the person's yes (where to go back to). */
  agentAsk: (query: string) => req<import('@producer/core').AgentConnectAsk>('POST', '/agents/connect/ask', { query }),
  agentAllow: (b: { query: string; workspaceId: string; access: import('@producer/core').AgentAccess }) => req<{ to: string }>('POST', '/agents/connect/yes', b),
  makeAgentKey: (ws: string, b: { name: string; access: import('@producer/core').AgentAccess }) => reqOnce<{ key: import('@producer/core').AgentKeyView; secret: string }>('POST', `/agents/spaces/${encodeURIComponent(ws)}/keys`, b),
  removeAgentKey: (ws: string, id: string) => reqOnce<{ ok: boolean }>('DELETE', `/agents/spaces/${encodeURIComponent(ws)}/keys/${encodeURIComponent(id)}`),
  writePost: (exportId: string, note?: string) => reqOnce<Job<{ post: PostWords }>>('POST', `/exports/${encodeURIComponent(exportId)}/post`, note ? { note } : {}),
  savePost: (exportId: string, edit: PostEdit) => req<{ post: PostWords }>('PUT', `/exports/${encodeURIComponent(exportId)}/post`, edit),
  /** Ready to post (step 8b): an export's thumbnails (null before any), and what an AI picture behind would cost. */
  thumbs: (exportId: string) => req<{ thumbs: ExportThumbs | null; picture: ThumbPicture }>('GET', `/exports/${encodeURIComponent(exportId)}/thumbs`),
  makeThumbs: (exportId: string, o: { frameAt?: number; words?: string; newWords?: boolean; background?: 'make' | 'keep' | 'none' }) => reqOnce<Job<{ thumbs: ExportThumbs }>>('POST', `/exports/${encodeURIComponent(exportId)}/thumbs`, o),
  pictures: (exportId: string) => req<{ pictures: PostPictures | null; publisher: { connected: boolean } | null; ai?: { provider: string; model?: string } | null }>('GET', `/exports/${encodeURIComponent(exportId)}/pictures`),
  suggestPictures: (exportId: string) => reqOnce<Job<{ pictures: PostPictures }>>('POST', `/exports/${encodeURIComponent(exportId)}/pictures/suggest`),
  lookAtPictures: (exportId: string, setId: string) => reqOnce<Job<{ pictures: PostPictures }>>('POST', `/exports/${encodeURIComponent(exportId)}/pictures/look`, { setId }),
  drawPictures: (exportId: string, spec: PictureSpec, setId?: string) => reqOnce<Job<{ pictures: PostPictures }>>('POST', `/exports/${encodeURIComponent(exportId)}/pictures/draw`, { spec, ...(setId ? { setId } : {}) }),
  pictureCaption: (exportId: string, setId: string, caption: string) => req<{ pictures: PostPictures | null }>('PUT', `/exports/${encodeURIComponent(exportId)}/pictures/${encodeURIComponent(setId)}`, { caption }),
  removePictures: (exportId: string, setId: string) => req<{ pictures: PostPictures | null }>('DELETE', `/exports/${encodeURIComponent(exportId)}/pictures/${encodeURIComponent(setId)}`),
  sendPictures: (exportId: string, setId: string) => reqOnce<Job<{ sent: NonNullable<PostPictures['sets'][number]['sent']> }>>('POST', `/publisher/exports/${encodeURIComponent(exportId)}/pictures/${encodeURIComponent(setId)}/send`, {}),
  pictureTemplates: (workspaceId: string, size: PictureSize) => req<PictureTemplates>('GET', `/workspaces/${encodeURIComponent(workspaceId)}/picture-templates?size=${size}`),
  publisherQueue: (workspaceId: string, fresh = false) => req<PublisherQueue>('GET', `/publisher/spaces/${encodeURIComponent(workspaceId)}/queue${fresh ? '?fresh=1' : ''}`),
  chooseThumb: (exportId: string, design: ThumbDesign) => req<{ thumbs: ExportThumbs }>('POST', `/exports/${encodeURIComponent(exportId)}/thumbs/choose`, { design }),
  /** Every export of a space, newest first, a page at a time (A-19). */
  spaceExports: (workspaceId: string, opts: { q?: string; format?: string; cursor?: string; limit?: number } = {}) =>
    req<Page<SpaceExport>>('GET', `/exports${qs({ workspaceId, q: opts.q || undefined, format: opts.format || undefined, cursor: opts.cursor, limit: opts.limit })}`),
  deleteExport: (id: string) => req<DeleteExportResult>('DELETE', `/exports/${encodeURIComponent(id)}`),
  /** Search a space (A-11). */
  search: (workspaceId: string, q: string, signal?: AbortSignal) => req<SearchResults>('GET', `/search${qs({ workspaceId, q })}`, undefined, { signal }),
  share: (id: string, exportId?: string) => req<ShareLink>('POST', `/projects/${id}/share`, { exportId }),
  shares: (id: string) => req<ShareLink[]>('GET', `/projects/${id}/shares`),
  unshare: (token: string) => req<{ ok: true }>('DELETE', `/share/${encodeURIComponent(token)}`),
  templates: (workspaceId: string) => listAll<TemplateSummary>(`/templates${qs({ workspaceId })}`),

  // system / desktop / sync
  system: () => req<SystemInfo>('GET', '/system'),
  settings: () => req<DesktopSettings>('GET', '/settings'),
  saveSettings: (p: Partial<DesktopSettings>) => req<DesktopSettings>('PUT', '/settings', p),
  syncStatus: () => req<SyncStatus>('GET', '/sync/status'),
  syncNow: () => req<SyncStatus>('POST', '/sync/now'),
  syncLink: (cloudUrl: string, email: string, password: string) => req<SyncStatus>('POST', '/sync/link', { cloudUrl, email, password }),
  syncUnlink: () => req<SyncStatus>('POST', '/sync/unlink'),
  resolveSync: (id: string, mode: 'keep-local' | 'keep-cloud' | 'keep-both') => req<SyncStatus>('POST', `/projects/${id}/sync`, { mode }),
  /** What isn't working, to the people who run Producer (step 42). */
  reportProblem: (r: ProblemReport) => req<ProblemSent>('POST', '/problems', r),
  devices: () => req<Device[]>('GET', '/devices'),
  revokeDevice: (id: string) => req<{ ok: true }>('DELETE', `/devices/${id}`),
}

/** Subscribe to server events for a workspace. Returns an unsubscribe function. */
export function subscribeEvents(
  workspaceId: string,
  handlers: {
    job?: (j: Job) => void
    /** A light record (no transcript; see AssetRecord.light). */
    asset?: (a: AssetRecord) => void
    project?: (p: { id: string; version: number }) => void
    sync?: (s: SyncStatus) => void
    workspace?: (w: { id: string; name?: string; deleted: boolean }) => void
    /**
     * Events may have been missed and can't be replayed (the stream was away too long, or another server answered):
     * reload what the screen shows.
     */
    resync?: () => void
    /** Other events by name, data parsed from JSON (`presence`, `comment`: see packages/core/src/collab.ts). */
    on?: Record<string, (data: any) => void>
  },
): () => void {
  const named: Record<string, ((data: never) => void) | undefined> = { sync: handlers.sync, job: handlers.job, asset: handlers.asset, project: handlers.project, workspace: handlers.workspace, ...handlers.on }
  let es: EventSource | undefined
  let lastId: string | undefined
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let backoff = LIVE_RETRY_MS
  const open = () => {
    if (stopped) return
    // the browser resumes on its own with Last-Event-ID; a reconnect made here sends it in the URL
    const url = `/api/events?workspaceId=${encodeURIComponent(workspaceId)}${lastId ? `&lastEventId=${encodeURIComponent(lastId)}` : ''}`
    const src = (es = new EventSource(url, { withCredentials: true }))
    const seen = (e: Event) => {
      const id = (e as MessageEvent).lastEventId
      if (id) lastId = id
    }
    for (const [name, fn] of Object.entries(named)) {
      if (!fn) continue
      src.addEventListener(name, (e) => {
        seen(e)
        let data: unknown
        try {
          data = JSON.parse((e as MessageEvent).data)
        } catch {
          return
        }
        ;(fn as (d: unknown) => void)(data)
      })
    }
    src.addEventListener('ready', (e) => {
      seen(e)
      backoff = LIVE_RETRY_MS
    })
    src.addEventListener('resync', (e) => {
      seen(e)
      handlers.resync?.()
    })
    src.onerror = () => {
      // still CONNECTING: the browser is retrying by itself. CLOSED: the server refused (signed out, no longer in the
      // space) or isn't there; asking who we are tells a sign-out apart (its 401 signs the tab out), then try again
      if (src.readyState !== 2 || stopped) return
      src.close()
      void api.me().catch((e) => {
        if (e instanceof HttpError && e.status === 401) onUnauthorized?.()
      })
      timer = setTimeout(open, backoff)
      backoff = Math.min(backoff * 2, LIVE_RETRY_MAX_MS)
    }
  }
  open()
  return () => {
    stopped = true
    clearTimeout(timer)
    es?.close()
  }
}

/** First wait before reopening a live-update stream the server closed; doubles up to the max. */
export const LIVE_RETRY_MS = 2000
export const LIVE_RETRY_MAX_MS = 60_000

/**
 * A big file in parts (P-5). The same file chosen again after a drop or a reload (this browser remembers it) carries on
 * from the parts already in storage; an upload that stops part way keeps them and says so.
 */
async function uploadResumable(workspaceId: string, file: File, onProgress?: (f: number) => void, projectId?: string, onWaiting?: (waiting: boolean) => void): Promise<AssetRecord> {
  const key = resumeKey(workspaceId, file)
  const ask = (assetId?: string) =>
    req<UploadTicket>('POST', '/uploads', { workspaceId, filename: file.name, mime: file.type || 'application/octet-stream', size: file.size, multipart: true, partMb: PART_MB, ...(assetId ? { assetId } : {}), ...(projectId ? { projectId } : {}) })
  const saved = savedUpload(key)
  let ticket: UploadTicket
  try {
    ticket = await ask(saved)
  } catch (e) {
    // that upload finished, or is no longer this space's: start a new one
    if (!saved || !(e instanceof HttpError) || (e.status !== 409 && e.status !== 404)) throw e
    rememberUpload(key, undefined)
    ticket = await ask()
  }
  if (!ticket.multipart) throw new Error(`${file.name}: this server can't take uploads in parts`)
  rememberUpload(key, ticket.assetId)
  try {
    await sendParts(file, ticket as UploadTicket & { multipart: MultipartPlan }, xhrTransport((m, p, b) => req(m, p, b)), { onProgress, onWaiting })
  } catch (e) {
    if (!(e instanceof UploadPausedError)) {
      // refused for good: the parts go, and the clip says why
      rememberUpload(key, undefined)
      await req('POST', `/assets/${ticket.assetId}/abort`, { reason: e instanceof Error ? e.message : String(e) }).catch(() => undefined)
    }
    throw new Error(`${file.name}: upload failed — ${e instanceof Error ? e.message : String(e)}`)
  }
  const rec = await req<AssetRecord>('POST', `/assets/${ticket.assetId}/complete`)
  rememberUpload(key, undefined)
  return rec
}

/**
 * Poll/await a job until it finishes (uses GET; SSE listeners update UI in parallel). With `patienceMs`, a poll that
 * fails because the server couldn't be reached (offline, a deploy restarting it: 502/503/504) is tried again for that
 * long before the failure is passed on, because it is the question that failed, not the job. `onRetry` hears of each
 * such failure, and may throw to stop waiting.
 */
/** A script the space's AI wrote for the teleprompter, and how many of the space's rules it followed. */
/** Step 11a: the translation of each caption line by its id, and how many it couldn't get. */
export interface TranslatedCaptions {
  language: string
  lines: Record<string, string>
  missing: number
  rules?: number
}

export interface RecordScript {
  script: string
  words: number
  rules?: number
}

/** The time left at the end of a job's message ("Transcribing, about 6 minutes left"), for pages with words of their own. */
export const timeLeftIn = (message?: string): string | undefined => message?.match(/(?:about \d[\w ]*|less than a minute) left$/)?.[0]

export async function waitForJob<R>(id: string, onUpdate?: (j: Job<R>) => void, intervalMs = 1000, opts: { patienceMs?: number; onRetry?: (err: unknown) => void } = {}): Promise<Job<R>> {
  let lostAt = 0
  for (;;) {
    let j: Job<R>
    try {
      j = await api.job<R>(id)
      lostAt = 0
    } catch (e) {
      const unreachable = !(e instanceof HttpError) || e.status === 502 || e.status === 503 || e.status === 504
      if (!unreachable || !opts.patienceMs) throw e
      lostAt ||= Date.now()
      if (Date.now() - lostAt >= opts.patienceMs) throw e
      opts.onRetry?.(e)
      await new Promise((r) => setTimeout(r, Math.max(intervalMs, 2000)))
      continue
    }
    onUpdate?.(j)
    if (j.status === 'done') return j
    if (j.status === 'error' || j.status === 'cancelled') throw new Error(j.error || `Job ${j.status}`)
    await new Promise((r) => setTimeout(r, intervalMs))
  }
}

/** What a cutaway's footage job gives back (step 9). */
export interface CutawayFound {
  asset: Asset
  credit?: { author?: string; url?: string; source?: string; licence?: string }
  passedOver: string[]
  url: string
  photo?: boolean
  source?: FootageSource
  /** Where in it to start (their own footage). */
  at?: number
  clipId?: string
  title?: string
}

/** Where a space's cutaways can come from (step 9b): stock, the media library's made clips, an AI clip (with its price). */
export interface CutawaySources {
  stock: boolean
  /** Their own clips that have been looked through (step 17). */
  own?: number
  library: number
  ai?: { provider: string; model: string; pricePerSecond?: number; maxSeconds: number }
}
