// HTTP API contract shared by apps/web and apps/server. All routes are under /api, JSON bodies,
// cookie auth (httpOnly `ps_session`). Errors: non-2xx with `ApiError` body.
import type { HearingPace } from './hearing'
import type { ExportMade } from './morning'
import type { Conversation } from './conversation'
import type { Asset, Project, ProducerMeta, ScriptScene, Transcript } from './types'
import type { SyncBlock, SyncFont, SyncKit, SyncUpload } from './sync'
import type { RuleWhere } from './spaceRules'

export interface ApiError {
  error: string
  code?: 'unauthorized' | 'forbidden' | 'not_found' | 'conflict' | 'invalid' | 'quota' | 'server'
  details?: unknown
  /** P-7: the request's id (also the X-Request-Id header): "quote reference …" finds its log lines. */
  requestId?: string
}

/** `details` of a 409 from PUT /api/projects/:id. */
export interface ProjectConflictDetails {
  version: number
  project?: Project
  summary?: ProjectSummary
}

export interface User {
  id: string
  email: string
  name: string
  avatarColor: string
  createdAt: number
  /** The address was confirmed through mail (absent: older servers, or not confirmed). */
  emailVerified?: boolean
}

export type Role = 'owner' | 'editor' | 'viewer'

export interface Workspace {
  id: string
  name: string
  role: Role
  personal: boolean
  memberCount: number
  /** Base version of its name: send as If-Match with PATCH /api/workspaces/:id (412 if renamed since). */
  etag?: string
  /**
   * Its membership ended (cancelled or expired; roadmap step 29): nothing in it can be changed, only opened, watched,
   * exported and downloaded, for 30 days from `endedAt` (to `until`); after that it waits to be deleted.
   */
  readOnly?: { endedAt: number; until: number }
  /** On a free trial (roadmap step 31b; core/trial.ts): its days and its server AI, for the line Home and Usage show. */
  trial?: import('./trial').TrialInfo
}

// ---- auth ----
// POST /api/auth/signup  {email, password, name}      -> MeResponse (sets cookie)
// POST /api/auth/login   {email, password}            -> MeResponse (sets cookie)
// POST /api/auth/logout                               -> {ok: true}
// GET  /api/auth/me                                   -> MeResponse | 401
/** GET /api/auth/options (public): how people get an account here. */
export interface AuthOptions {
  /** 'website': accounts come with a membership bought on the website (and invitations); 'open': sign up here. */
  signup: 'open' | 'website'
  /** The website's membership page (where 'website' sends people). */
  membershipUrl: string
}

export interface MeResponse {
  /** An account a membership website made: it has no password until its person chooses one (Settings → Account). */
  needsPassword?: boolean
  user: User
  workspaces: Workspace[]
  /** P-10: this account is an operator (OPERATOR_EMAILS): the Operator page is theirs. */
  operator?: boolean
}

// ---- per-user appearance preferences ----
// GET /api/me/preferences                             -> PreferencesResponse (defaults until first saved)
// PUT /api/me/preferences  Partial<UserPreferences>   -> PreferencesResponse (partial merge; unknown keys rejected)
// Same routes on desktop (the one local user). Not part of the desktop/cloud sync change feed: each replica keeps
// its own copy, and the browser also caches the last value in localStorage (`ps.appearance`).
export type ThemePreference = 'system' | 'dark' | 'light'
export type TextSize = 'sm' | 'md' | 'lg' | 'xl'
export type AccentPreset = 'coral' | 'violet' | 'blue' | 'teal' | 'amber' | 'pink'
export type Density = 'comfortable' | 'compact'

export interface UserPreferences {
  theme: ThemePreference
  /** UI text scale: sm 0.9, md 1, lg 1.125, xl 1.25 (TEXT_SCALE). */
  textSize: TextSize
  accent: AccentPreset
  density: Density
  reduceMotion: boolean
}

export interface PreferencesResponse {
  preferences: UserPreferences
  /** Epoch ms of the last save; null = never saved (the defaults). */
  updatedAt: number | null
}

export const THEME_PREFERENCES: readonly ThemePreference[] = ['system', 'dark', 'light']
export const TEXT_SIZES: readonly TextSize[] = ['sm', 'md', 'lg', 'xl']
export const ACCENT_PRESETS: readonly AccentPreset[] = ['coral', 'violet', 'blue', 'teal', 'amber', 'pink']
export const DENSITIES: readonly Density[] = ['comfortable', 'compact']
export const TEXT_SCALE: Readonly<Record<TextSize, number>> = { sm: 0.9, md: 1, lg: 1.125, xl: 1.25 }

export const DEFAULT_PREFERENCES: Readonly<UserPreferences> = Object.freeze({
  theme: 'system',
  textSize: 'md',
  accent: 'coral',
  density: 'comfortable',
  reduceMotion: false,
})

/** Coerce anything (stored JSON, localStorage) into valid preferences, falling back to the defaults per field. */
export function normalizePreferences(raw: unknown): UserPreferences {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const pick = <T extends string>(v: unknown, list: readonly T[], d: T): T => (typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : d)
  return {
    theme: pick(o.theme, THEME_PREFERENCES, DEFAULT_PREFERENCES.theme),
    textSize: pick(o.textSize, TEXT_SIZES, DEFAULT_PREFERENCES.textSize),
    accent: pick(o.accent, ACCENT_PRESETS, DEFAULT_PREFERENCES.accent),
    density: pick(o.density, DENSITIES, DEFAULT_PREFERENCES.density),
    reduceMotion: typeof o.reduceMotion === 'boolean' ? o.reduceMotion : DEFAULT_PREFERENCES.reduceMotion,
  }
}

// ---- workspaces ----
// GET  /api/workspaces                                -> Workspace[]
// POST /api/workspaces {name}                         -> Workspace
// PATCH  /api/workspaces/:id {name}                   -> Workspace   (owner)
// DELETE /api/workspaces/:id                          -> {ok: true}  (owner; personal spaces can't be deleted.
//        Permanently removes the space's projects, media, exports, brand kit and AI keys for every member.)
// GET  /api/workspaces/:id/members                    -> Member[]
// POST /api/workspaces/:id/invites {email, role}      -> {ok, inviteUrl, expiresAt, emailed}  (owner; emailed when mail is on)
// GET  /api/workspaces/:id/invites                    -> PendingInvite[]  (owner; not accepted or withdrawn; expired ones for 30 days)
// DELETE /api/workspaces/:id/invites/:token           -> {ok: true}       (owner; the link stops working)
// GET  /api/invites/:token                            -> InviteInfo       (signed in)
// POST /api/invites/:token/accept                     -> Workspace        (signed in as the invited email; single use)
// GET  /api/workspaces/:id/brand                      -> BrandKitDoc
// PUT  /api/workspaces/:id/brand  BrandKitDoc         -> BrandKitDoc
// GET  /api/workspaces/:id/membership        -> SpaceMembershipResponse (any member)
// POST /api/workspaces/:id/membership/claim  -> { url, claim, expiresAt } (owners: the membership website with ?ps_claim=)
// A membership is bought on the membership website (meyousocial.com) and provisioned through /api/provision
// (docs/integrations/meyousocial.md).
export interface SpaceMembershipResponse {
  membership?: { source: string; plan: string; status: 'trialing' | 'active' | 'past_due' | 'paused' | 'cancelled' | 'expired'; seats: number | null; updatedAt: number; trialWaiting?: boolean }
  /** Where to get or manage a membership. */
  membershipUrl: string
  /** This person (an owner) can buy a membership for this space on the website. */
  canClaim: boolean
}

export interface Member {
  userId: string
  name: string
  email: string
  role: Role
}

/** How long an invite link works. */
export const INVITE_TTL_MS = 7 * 24 * 3600 * 1000

export interface PendingInvite {
  token: string
  email: string
  role: Role
  createdAt: number
  expiresAt: number
  inviteUrl: string
  /** 'expired' ones stay listed for 30 days so an owner can Resend them (absent: pending). */
  status?: 'pending' | 'expired'
  /** When it was last emailed (absent: never, e.g. mail is off). */
  sentAt?: number
  /** POST …/invites only: whether the invite went out by email (false: copy the link and send it yourself). */
  emailed?: boolean
}

export type InviteStatus = 'pending' | 'accepted' | 'expired' | 'revoked'

export interface InviteInfo {
  workspaceId: string
  workspaceName: string
  role: Role
  /** The address it was sent to; only that account can accept it. */
  email: string
  status: InviteStatus
  expiresAt: number
  acceptedAt?: number
  /** The signed-in account's email is the invited one. */
  forYou: boolean
  /** The signed-in account is already a member of the space. */
  member: boolean
}

export interface BrandKitDoc {
  name: string
  colors: string[]
  fonts: { headline: string; body: string }
  logoAssetId?: string
  /** Default caption preset id, default voice id. */
  captionPreset?: string
  voice?: string
  /** Families among `fonts` that are fonts uploaded to the space (brand.ts BrandFont), set by the server on save. */
  customFonts?: string[]
}

// ---- lists ----
// The list routes page: `?limit=` (default 200, at most 500) and `?cursor=` (the previous page's `nextCursor`), newest
// first. No `nextCursor`: that was the last page.
export interface Page<T> {
  items: T[]
  nextCursor?: string
}

// ---- projects ----
// GET    /api/projects?workspaceId=&trashed=0|1&templates=0|1&cursor=&limit=  -> Page<ProjectSummary>
// POST   /api/projects  CreateProjectRequest                    -> ProjectDocResponse
// GET    /api/projects/:id                                     -> ProjectDocResponse
// PUT    /api/projects/:id  SaveProjectRequest                 -> {version, updatedAt} | 409 {error, code:'conflict', details:{version}}
// PATCH  /api/projects/:id  {name?, trashed?, isTemplate?}     -> ProjectSummary & {version}  (a rename is one SQL
//        update of the stored row and bumps the version; trash/template keep it)
// POST   /api/projects/:id/duplicate                           -> ProjectSummary
// DELETE /api/projects/:id   (only when trashed)               -> {ok}
export interface ProjectSummary {
  id: string
  workspaceId: string
  name: string
  width: number
  height: number
  duration: number
  thumbnailUrl?: string
  isTemplate: boolean
  trashed: boolean
  kind: 'edit' | 'producer'
  updatedAt: number
  createdAt: number
  createdBy: string
  /** The saved version this summary describes: the base for a rename from a list (PATCH baseVersion). */
  version?: number
  /** Library tags (A-12; PATCH /api/projects/:id {tags}). */
  tags?: string[]
  /** Somebody was asked to approve it: where that stands (lists only). */
  review?: import('./review').ReviewBadge
}

export interface CreateProjectRequest {
  workspaceId: string
  name?: string
  width?: number
  height?: number
  fps?: number
  /** Start from a template project (built-in id `tpl:<look>` or a workspace template project id). */
  templateId?: string
  /** A built-in look in another aspect than its own ('16:9' | '9:16' | '1:1'), with this brand kit (A-21/A-22). */
  aspect?: string
  brandKitId?: string
  kind?: 'edit' | 'producer'
  /** Client-generated project id (desktop-created projects keep their id in the cloud). */
  id?: string
  /** Full document to create from (desktop push of a locally created project). */
  project?: Project
}

export interface ProjectDocResponse {
  summary: ProjectSummary
  project: Project
  version: number
}

// ---- version history (P-15) ----
// GET  /api/projects/:id/versions                  -> ProjectVersionSummary[] (newest first; viewers)
// GET  /api/projects/:id/versions/:vid             -> ProjectVersionResponse (viewers)
// GET  /api/projects/:id/versions/at/:version      -> ProjectVersionResponse (the version holding that project version)
// POST /api/projects/:id/versions {name}           -> ProjectVersionSummary (name what's saved now; editors)
// PATCH /api/projects/:id/versions/:vid {name}     -> ProjectVersionSummary (name or unname one; editors)
// POST /api/projects/:id/versions/:vid/restore {baseVersion?} -> { version, updatedAt } (a new save; editors)
export type ProjectVersionLabel = 'autosave' | 'named' | 'before-restore' | 'before-ai'

export interface ProjectVersionSummary {
  id: string
  /** The project version this is a copy of. */
  version: number
  label: ProjectVersionLabel
  name?: string
  /** What made it ("Restored from …", "Producer AI assembly"). */
  note?: string
  sizeBytes: number
  createdAt: number
  createdBy?: string
  authorName?: string
  /** It is what's saved now. */
  current?: true
}

export interface ProjectVersionResponse {
  summary: ProjectVersionSummary
  project: Project
}

export interface SaveProjectRequest {
  project: Project
  baseVersion: number
}

// ---- assets ----
// POST /api/uploads  UploadRequest            -> UploadTicket   (then PUT bytes to ticket.url with ticket.headers)
// POST /api/assets/:id/complete               -> AssetRecord    (queues asset.process)
// GET  /api/assets?workspaceId=&kind=&cursor=&limit= -> Page<AssetRecord>  (light records: no transcripts)
// GET  /api/assets/:id                        -> AssetRecord   (the full record)
// PATCH /api/assets/:id {name?, transcript?}  -> AssetRecord
// DELETE /api/assets/:id                      -> {ok}
// GET  /api/media/:assetId/:variant           -> 302 signed URL | 200/206 stream   variant: source|proxy|thumb|filmstrip|audio
export interface UploadRequest {
  workspaceId: string
  filename: string
  mime: string
  size: number
  /** Client-generated id (desktop sync keeps ids identical across replicas). */
  assetId?: string
  sha256?: string
  /** Send the file in parts that can be resumed (P-5); the answer then carries `multipart` and no single-PUT url. */
  multipart?: boolean
}

export interface UploadTicket {
  assetId: string
  url: string
  method: 'PUT'
  headers: Record<string, string>
  /** A resumable upload (P-5): ask POST /api/uploads/:assetId/parts for part URLs, PUT each, then complete. */
  multipart?: MultipartPlan
}

// Resumable uploads (P-5):
// POST /api/uploads {..., multipart: true}           -> UploadTicket with `multipart` (resuming: send the same assetId)
// GET  /api/uploads/:assetId/parts                   -> MultipartPlan (which parts have arrived)
// POST /api/uploads/:assetId/parts {parts: number[]} -> {parts: UploadPartUrl[]} (each URL takes exactly `size` bytes)
// POST /api/assets/:id/complete                      -> AssetRecord (joins the parts, then processing as usual)
export interface MultipartPlan {
  size: number
  partSize: number
  partCount: number
  /** Part numbers (1-based) already in storage: a resumed upload sends only the others. */
  done: number[]
}

export interface UploadPartUrl {
  partNumber: number
  url: string
  /** Bytes of the file this part holds: [(partNumber - 1) * partSize, + size). */
  size: number
  headers: Record<string, string>
}

export type AssetStatus = 'uploading' | 'processing' | 'ready' | 'error'

export interface AssetRecord {
  asset: Asset
  workspaceId: string
  status: AssetStatus
  error?: string
  /** 'upload' | 'tts' | 'render' | 'freeze' | 'ai' */
  origin: string
  sha256?: string
  createdAt: number
  /**
   * A copy from a list or a live update: the clip's transcript is left out (its waveform is the inline one, as
   * always). GET /api/assets/:id has the full record.
   */
  light?: true
  /** On a light copy of a transcribed clip: which transcript it has (a different value means a different one). */
  transcriptRev?: string
  /** Base version of its name and transcript: send as If-Match with PATCH /api/assets/:id (412 if changed since). */
  etag?: string
  /** In the media trash since (A-14; library.ts): its files stay until the trash is emptied. */
  trashedAt?: number
  /** The project it was uploaded (or made) in: the editor's Media panel shows it under This project. */
  projectId?: string
  /**
   * A picture the app keeps to make a video's AI clips from (a character's look, sent with each clip): listed with the
   * project's media, never counted as a clip that isn't on the timeline. Removing it would repaint the character.
   */
  reference?: true
}

/** Tells one transcript from another without sending it (cheap: no hashing of what can be an hour of words). */
export function transcriptRev(t: Transcript): string {
  const words = t.segments.reduce((n, s) => n + s.words.length, 0)
  const rev = `${t.language}:${t.engine}:${t.segments.length}:${words}:${t.segments[t.segments.length - 1]?.end ?? 0}`
  // speaker labels change without changing the words (a rename): they count too
  let spk = 0
  for (const s of t.segments) if (s.speaker) for (let i = 0; i < s.speaker.length; i++) spk = (Math.imul(spk, 31) + s.speaker.charCodeAt(i) + Math.round(s.start * 100)) >>> 0
  return spk ? `${rev}:${spk.toString(36)}` : rev
}

// ---- conversations (roadmap step 16; conversation.ts) ----
// GET   /api/assets/:id/conversation            -> ConversationInfo (null until somebody has asked for it)
// POST  /api/assets/:id/conversation  {count?}  -> Job<ConversationResult>: who speaks when, and where each sits
// PATCH /api/assets/:id/conversation  {people: [{id, name?, seat?}]} -> {conversation, asset: AssetRecord}
// POST  /api/assets/line-up  LineUpRequest      -> Job<ConversationResult>: several cameras, lined up by their sound.
//       The result's assetId is a new recording of what is heard; the conversation and its cameras are kept with it.
export interface ConversationInfo {
  conversation: Conversation | null
  /** Why this server can't tell voices apart (absent: it can). */
  missing?: string
}

export interface ConversationResult {
  assetId: string
  conversation: Conversation
  /** Its lines under their speakers (absent when this server can't transcribe). */
  transcript?: Transcript
}

export interface LineUpRequest {
  assetIds: string[]
  /** How many people speak, when the person said. */
  count?: number
  /** Whose sound to use: one recording's id, or 'all' together. Absent: the clearest, or all when they share none. */
  sound?: string
  projectId?: string
}

// ---- jobs ----
// GET /api/jobs/:id                    -> Job
// GET /api/jobs?projectId=&workspaceId=&cursor=&limit= -> Page<Job>
// POST /api/jobs/:id/cancel            -> Job
// GET /api/events?workspaceId=         -> text/event-stream, events: `job` (Job), `asset` (AssetRecord), `project`
//   ({id, version, deleted?}: created, saved, renamed, trashed/restored, template flag, deleted), `workspace`
//   ({id, name?, deleted, members?, brand?}: renamed, deleted, members changed, brand kit saved), `sync`
export type JobKind = 'asset.process' | 'ai.transcribe' | 'ai.tts' | 'ai.produce.script' | 'ai.produce.rough' | 'ai.produce.assemble' | 'export.render' | 'voice.relay' | 'voicestudio.install' | 'voicestudio.task' | 'media.scenes' | 'media.stabilise' | 'media.denoise' | 'media.bgremove' | 'media.track' | 'media.conversation' | 'media.smooth' | 'media.sketch' | 'asset.copy' | 'library.make' | 'library.custom' | 'project.music' | 'ai.recording.cut' | 'ai.recording.shorts' | 'recipe.run' | 'media.voice' | 'ai.recording.graphics' | 'ai.recording.picture' | 'ai.recording.picture.render' | 'export.check' | 'export.look' | 'media.website' | 'brand.site' | 'media.import' | 'media.cutaway' | 'ai.record.script' | 'ai.captions.translate' | 'ai.dub' | 'publisher.send' | 'ai.export.post' | 'ai.export.thumbs' | 'ai.export.pictures' | 'publisher.pictures'
export type JobStatus = 'queued' | 'running' | 'done' | 'error' | 'cancelled'

export interface Job<R = unknown> {
  id: string
  kind: JobKind
  status: JobStatus
  /** 0..1, or -1 when indeterminate */
  progress: number
  message: string
  projectId?: string
  workspaceId: string
  /** asset.process: the clip being processed (so the media panel can show its progress). */
  assetId?: string
  result?: R
  error?: string
  /** When its latest run started (absent while queued, and on jobs from before v15). */
  startedAt?: number
  createdAt: number
  updatedAt: number
  /** Who started it (their own jobs end with a notification). */
  startedBy?: string
}

// ---- AI ----
// POST /api/ai/transcribe  {assetId, language?}                     -> Job<{assetId, transcript: Transcript}>
//      language: a code from TranscriptionInfo.languages, or "auto" / nothing (detected on a multilingual model)
// GET  /api/ai/transcription                                       -> TranscriptionInfo (the model, what it can hear)
// POST /api/ai/tts         TtsRequest                              -> Job<{asset: AssetRecord, duration: number}>
// GET  /api/ai/voices                                              -> Voice[]
// GET  /api/ai/voices/:id/sample                                   -> audio/wav (cached sample line)
// POST /api/ai/write       WriteRequest                            -> text/event-stream of `delta` {text} then `done` {text}
// POST /api/ai/produce/script   ProduceScriptRequest               -> Job<{script: {scenes: ScriptScene[]}}>
// POST /api/ai/produce/assemble {projectId, scenes: ScriptScene[]} -> Job<{version: number}>  (server writes the project)
// POST /api/ai/assistant   AssistantRequest                        -> text/event-stream: `text` {delta}, `tool` {name, summary}, `done` AssistantResult
/** What transcription on this server can do (P-20). */
export interface TranscriptionInfo {
  available: boolean
  /** The speech model installed (its file name). */
  model?: string
  /** It hears languages other than English. */
  multilingual: boolean
  /** It can tell which language is spoken ("auto"). */
  detect: boolean
  /** Languages it can be asked for, English first. */
  languages: Array<{ code: string; name: string }>
  /** One sentence for people: what it can do, and what's needed for more. */
  summary: string
  /** How long the last recordings took to hear against `hearSeconds` (left out: too few to tell). */
  pace?: HearingPace
}

export interface TtsRequest {
  workspaceId: string
  projectId?: string
  text: string
  voice: string
  speed?: number
  name?: string
  /** How it is said, in a few words ("warm and excited"): a VoiceStudio voice on an engine that takes a direction
   * (IndexTTS2, CosyVoice 3, VoxCPM2); built-in voices and other engines ignore it. */
  emotion?: string
}

export interface Voice {
  id: string
  name: string
  lang: string
  gender: string
  style: string
  /** 'kokoro' (built-in) or a VoiceStudio voice profile ('clone' | 'design'); absent = kokoro. */
  source?: 'kokoro' | 'clone' | 'design'
  /** VoiceStudio engine id for profile voices. */
  engine?: string
  /** False when this replica can't generate it right now (cloud with no linked desktop online, runtime stopped…). */
  available?: boolean
  /** Why it isn't available, or where it runs ("Generated on Idris's desktop"). */
  detail?: string
}

// ---- VoiceStudio voices (engine runs on the desktop edition only) ----
// GET    /api/voice/profiles?workspaceId=          -> VoiceProfile[]              (both editions; synced metadata)
// PATCH  /api/voice/profiles/:id {name?, description?, gender?, language?} -> VoiceProfile   (editor+)
// DELETE /api/voice/profiles/:id                   -> {ok}                         (editor+; desktop also deletes it in VoiceStudio)
// Desktop only (404 on cloud): GET /api/voicestudio/status, POST install|start|stop, and the /api/voicestudio/* feature
// routes documented in docs/voicestudio.md. Cloud: TTS with a `vs:` voice becomes a `voice.relay` job that the desktop
// owning the voice claims (GET /api/voice/relay/claim, POST /api/voice/relay/:id/progress|done|fail; device token).
export interface VoiceProfile {
  id: string
  workspaceId: string
  name: string
  kind: 'clone' | 'design'
  engine: string
  language?: string
  gender?: string
  description?: string
  consent: { statement: string; attestedBy: string; attestedAt: number; speaker?: string }
  /** Desktop device that holds the reference audio and can generate it. */
  deviceId?: string
  /** True on the replica that can generate it locally (the owning desktop with VoiceStudio installed). */
  local: boolean
  /** Desktop only, when `local`: the VoiceStudio profile id (for dubbing / audiobook voice maps). Never synced. */
  vsProfileId?: string
  sampleAssetId?: string
  createdBy: string
  createdAt: number
  updatedAt: number
  /** Stamped by the server that holds it: +1 on every change it accepts (replicas compare these, not clocks). */
  version?: number
}

export interface VoiceStudioStatus {
  /** False on the cloud edition. */
  supported: boolean
  state: 'not-installed' | 'installing' | 'stopped' | 'starting' | 'running' | 'error'
  /** Pinned VoiceStudio source revision this app installs. */
  version: string
  installedVersion?: string
  device?: string
  /** Install / start progress (0..1, -1 indeterminate). */
  progress?: number
  message?: string
  error?: string
  /** Where runtime, models and VoiceStudio data live. */
  dir?: string
}

/** Voice ids of VoiceStudio profiles are `vs:<profileId>`; everything else is a Kokoro voice. */
export const VOICE_PROFILE_PREFIX = 'vs:'
export const isProfileVoice = (id: string | undefined): id is string => !!id && id.startsWith(VOICE_PROFILE_PREFIX)
export const profileVoiceId = (profileId: string) => `${VOICE_PROFILE_PREFIX}${profileId}`
export const profileIdOf = (voiceId: string) => voiceId.slice(VOICE_PROFILE_PREFIX.length)

export interface WriteRequest {
  kind: 'voiceover' | 'script' | 'headline' | 'caption' | 'rewrite'
  /** Workspace whose AI settings apply (cloud). Defaults to the user's personal workspace; ignored on desktop. */
  workspaceId?: string
  prompt: string
  context?: string
  maxWords?: number
  /** The space's rules for writing, added by the server (core/spaceRules.ts rulesBlock); a client's is dropped. */
  rules?: string
}

/**
 * What Producer AI accepts: the server refuses more, and the wizard stops at the same numbers instead of sending a
 * script that comes back as a raw validation error after a long wait.
 */
export const PRODUCE_LIMITS = {
  /** Recordings one script is written from (and, for a video made from an idea, your own clips and images). */
  recordings: 20,
  /** Scenes one assembly takes. */
  scenes: 40,
  /** Footage windows in one scene. */
  footagePerScene: 20,
  /** Characters of narration in one scene. */
  narrationChars: 5000,
  /** Characters of the idea a video is made from. */
  ideaChars: 20000,
} as const

export interface ProduceScriptRequest {
  projectId: string
  /** Recordings to build from; empty when brief.source is 'idea'. */
  assetIds: string[]
  brief: NonNullable<ProducerMeta['brief']>
}

// POST /api/ai/produce/assemble -> Job<{ version, notes? }>; 409 { details: { reason: 'edited' } } when the timeline was
// edited since the last assembly and neither `replace` nor `intoCopy` is set; 409 { details: { reason: 'assembling',
// jobId } } when this project is already being assembled (follow that job; `intoCopy` is not refused)
export interface ProduceAssembleRequest {
  projectId: string
  scenes: ScriptScene[]
  /** The brief as it is now (voice, look, title): assembly uses it, not the one the script was written from. */
  brief?: NonNullable<ProducerMeta['brief']>
  /** Replace a timeline that was edited since the last assembly. */
  replace?: boolean
  /** Assemble into a copy of the project and leave this one as it is (the job's projectId is the copy). */
  intoCopy?: boolean
  /** Scene ids to narrate again with a fresh take, even where a voice for the same words exists (A-7). */
  renarrate?: string[]
}

// POST /api/ai/produce/rough ProduceRoughRequest -> Job<{ scenes, notes? }>: the video with its voice, music and free pictures,
// and a sketch where a picture, clip or drawing would cost money (step 39, roughCut.ts). 409 { details: { reason:
// 'rough' | 'assembling', jobId } } while one is being made. GET /api/ai/produce/rough?projectId= -> RoughCutView | null
export interface ProduceRoughRequest {
  projectId: string
  scenes: ScriptScene[]
  brief: NonNullable<ProducerMeta['brief']>
  /** 'plain': no AI at all (stand-in sketches; stock as the library ranks it). */
  sketch?: 'ai' | 'plain'
  /** Scene ids to narrate again with a fresh take. */
  renarrate?: string[]
}

// POST /api/ai/produce/revise ProduceReviseRequest -> ProduceRevised: one scene changed as a comment asks (not saved)
export interface ProduceReviseRequest {
  projectId: string
  brief: NonNullable<ProducerMeta['brief']>
  scenes: ScriptScene[]
  sceneId: string
  comment: string
  /** Seconds into the scene. */
  at?: number
}
export interface ProduceRevised {
  scene: ScriptScene
  /** What was changed, in a sentence. */
  changed: string
}

// GET /api/ai/produce/:projectId/script-versions -> ScriptVersion[]: the brief and script as the project's saved
// versions hold them (version history, R2), newest first, one per change of the script (A-7).
export interface ScriptVersion {
  versionId: string
  version: number
  createdAt: number
  authorName?: string | null
  /** A named version's name. */
  name?: string | null
  label: string
  brief?: NonNullable<ProducerMeta['brief']>
  scenes: ScriptScene[]
  words: number
}

// PUT /api/ai/produce/draft -> { version }: the wizard's brief and script edits, saved to the project's `ai` as you type
export interface ProduceDraftRequest {
  projectId: string
  brief: NonNullable<ProducerMeta['brief']>
  scenes: ScriptScene[]
  /** The brief the script was written from. */
  scriptBrief?: NonNullable<ProducerMeta['brief']>
}

// GET /api/ai/produce/capabilities?workspaceId=   -> ProduceCapabilities  (what a video made from an idea can use here)
export interface ProduceCapabilities {
  /** AI stills: the workspace has an OpenAI or Gemini key that can make them (billed to that key). */
  image?: { provider: 'openai' | 'gemini'; model: string }
  /** AI video clips (billed per second to the workspace's key). */
  video?: {
    provider: 'openai' | 'gemini' | 'fal'
    model: string
    maxSeconds: number
    /** Each clip starts from an AI picture painted first (fal.ai's Wan, with an OpenAI or Gemini key for the picture). */
    fromPicture?: boolean
    /** Reference pictures a clip can be given, so a film's characters look the same in every clip (Gemini Omni). */
    references?: number
    /** Seconds a clip can be extended to, so a scene longer than maxSeconds is one long shot (Gemini Omni, up to 30 s;
     * the brief's longShots). Absent: a long scene repeats its clip. */
    extendTo?: number
    /** What a second of clip costs, from the provider's price list at the key's last test, e.g. 0.08 (USD). */
    pricePerSecond?: number
  }
  /** Stock footage search (always: Wikimedia Commons needs no key; Pexels and Pixabay when the server has their keys). */
  stock: boolean
  /** Where stock clips and photos are searched, in order (e.g. Pexels, Wikimedia Commons). */
  stockSources?: { video: string[]; photo: string[] }
  /** Scene visuals available here (motion and diagram always). */
  kinds: import('./types').VisualKind[]
  /** AI clips made per video at most. */
  maxAiClips: number
  /** AI clips made per video at most when the brief asks for full motion (every scene a clip). */
  maxAiClipsFullMotion?: number
  /** Drawn scenes can be built in Blender: on this computer's Blender (desktop) or on a graphics card rented from
   * RunPod with the space's own key (billed to that account). Absent: the Blender drawing style isn't offered. */
  blender?: { where: 'computer' | 'runpod'; version?: string }
  /** Dubbing (step 11c): the space's Gemini key can speak, with this model first. Absent: no Gemini key. */
  speech?: { provider: 'gemini'; model: string }
}

export interface AssistantMessage {
  role: 'user' | 'assistant'
  text: string
}

export interface AssistantRequest {
  projectId: string
  project: Project
  /** Playhead and selection give the assistant context ("split here", "make this bigger"). */
  playhead: number
  selection: string[]
  messages: AssistantMessage[]
}

export interface AssistantResult {
  text: string
  /** Present when the assistant changed the edit. */
  project?: Project
  changes: string[]
  /** Rules the assistant offered to save ("Save as a rule: …?"): nothing is saved until the person presses one. */
  offers?: Array<{ text: string; where: RuleWhere }>
  /** How many of the space's rules it was given to follow. */
  rules?: number
}

// ---- export & share ----
// POST /api/projects/:id/export  ExportRequest     -> Job<ExportResult>
// GET  /api/exports?projectId=                    -> ExportRecord[]
// GET  /api/exports/:id/captions                  -> the export's sidecar captions (viewer)
// GET  /api/projects/:id/previews/:jobId          -> the draft preview video (viewer)
// POST /api/assets/:id/scenes {from?, to?, threshold?} -> Job<SceneCuts> (editor; ffmpeg scene detection)
// POST /api/projects/:id/share   {exportId?}      -> ShareLink  (editor; the given or latest export; reuses that
//        export's existing link; 409 when nothing has been exported yet)
// GET  /api/projects/:id/shares                   -> ShareLink[]  (viewer)
// DELETE /api/share/:token                        -> {ok: true}   (editor; the link stops working)
// GET  /api/share/:token                          -> SharedVideo  (public, no auth: only what the page shows)
export interface ShareLink {
  token: string
  url: string
  exportId: string
  createdAt: number
}

export interface SharedVideo {
  project: { name: string; width: number; height: number; duration: number; updatedAt: number }
  videoUrl?: string
  /** GET /api/share/:token/poster (public): the export's thumbnail, when it has one. */
  posterUrl?: string
}
export interface ExportRequest {
  resolution: '720p' | '1080p' | '1440p' | '4k'
  fps: 24 | 25 | 30 | 50 | 60
  quality: 'draft' | 'standard' | 'high'
  /** mp3 / wav: the sound only. */
  format: 'mp4' | 'webm' | 'gif' | 'mp3' | 'wav'
  name?: string
  /** Loudness normalisation of the exported sound (see LOUDNESS_TARGETS); absent or 'off' leaves the mix as it is. */
  loudness?: 'off' | 'youtube' | 'podcast' | 'broadcast'
  /** Only this part of the timeline (seconds), starting at 0 in the file. */
  range?: { from: number; to: number }
  /** Reframe a copy to this ASPECT_RATIOS shape for the export (a platform preset); the project keeps its own. */
  aspect?: string
  /** The EXPORT_PRESETS preset it was made with (the finish check measures a 'shorts' export against the platforms'
   * safe zones). */
  preset?: string
  /** Captions drawn on the picture (default), written to a sidecar file beside it, or left out. */
  captions?: 'burn' | 'sidecar' | 'none'
  captionFormat?: 'srt' | 'vtt'
  /** The caption track burned in or written out (default: every track burned, the first written). */
  captionTrackId?: string
  /** The frame (seconds into the export) used for its thumbnail and share-page poster. */
  coverAt?: number
  /** A branded cover (22 Nov 2026): the title in the brand's headline font and its logo over the cover frame, at 720p. */
  coverBrand?: { title: string }
  /** A quick draft for the export dialog's player: small and fast, kept only until the next one, not an export. */
  preview?: boolean
}

export interface ExportResult {
  exportId: string
  url: string
  sizeBytes: number
  duration: number
  /** The sidecar caption file (GET, `?download=1` saves it). */
  captionsUrl?: string
  format?: ExportRequest['format']
  /** How it was made (step 41b), for operators. */
  made?: ExportMade
}

/** A draft preview (`preview: true`): GET previewUrl plays it. */
export interface ExportPreviewResult {
  previewUrl: string
  sizeBytes: number
  duration: number
}

export interface ExportRecord extends ExportResult {
  projectId: string
  name: string
  resolution: string
  fps: number
  createdAt: number
  /** Ready to post (step 8a): the words to post were written for it (GET /api/exports/:id/post). */
  hasPost?: boolean
  /** Ready to post (8b): the thumbnail design chosen for it, if one was. */
  chosenThumb?: import('./thumbnails').ThumbDesign
}

/** media.scenes: where the picture changes, in seconds into the file, inside the range asked for. */
export interface SceneCuts {
  assetId: string
  cuts: number[]
}

// POST /api/assets/:id/smooth {from, to, fps, projectId?} -> Job<SmoothCopyResult> (editor; ffmpeg minterpolate)
/** media.smooth (E-17): the smooth slow-motion copy, a library asset, and the source range it really covers. */
export interface SmoothCopyResult {
  asset: Asset
  from: number
  to: number
  fps: number
}

// ---- templates ----
// GET /api/templates?workspaceId=&cursor=&limit= -> Page<TemplateSummary>   (the built-in Producer looks on the first
//     page, then the workspace's templates)
export interface TemplateSummary {
  id: string
  name: string
  category: string
  aspect: string
  duration: number
  previewUrl?: string
  thumbnailUrl?: string
  builtIn: boolean
  clipCount: number
  textCount: number
}

// ---- system, AI provider, desktop/cloud sync ----
// The same server runs in two modes:
//   cloud   — hosted, multi-user; AI via the Anthropic API (server key).
//   desktop — bundled in the Electron app for one local user; AI via the locally installed Claude Code CLI
//             (the user's own subscription); local PGlite + local storage; syncs with a cloud account.
// Ids of projects, assets and items are globally unique (uuid-like), so the same id refers to the same object
// on every replica.
//
// GET  /api/system                         -> SystemInfo   (public)
// Desktop-only (mode === 'desktop'):
// GET  /api/settings                       -> DesktopSettings
// PUT  /api/settings  Partial<DesktopSettings> -> DesktopSettings
// POST /api/sync/link {cloudUrl, email, password} -> SyncStatus   (exchanges credentials for a device token)
// POST /api/sync/unlink                    -> SyncStatus
// POST /api/sync/now                       -> SyncStatus
// GET  /api/sync/status                    -> SyncStatus
// POST /api/projects/:id/sync {mode:'keep-local'|'keep-cloud'|'keep-both'} -> SyncStatus  (resolve a conflict)
// POST /api/sync/failures/:kind/:id {action:'retry'|'skip'} -> SyncStatus  (an item that keeps failing)
// POST /api/sync/notices/:id {action:'dismiss'|'apply'}    -> SyncStatus
// Cloud sync surface (used by desktop replicas; Bearer device token or cookie):
// POST /api/devices {name}                 -> {deviceId, token}   (token shown once; stored hashed)
// GET  /api/devices                        -> Device[]
// DELETE /api/devices/:id                  -> {ok}
// GET  /api/sync/changes?since=<cursor>&limit=&maxBytes= -> SyncChanges  (all workspaces the user belongs to; a page
//      ends at `limit` changes or about `maxBytes` of JSON, default 4 MB, whichever comes first)
// POST /api/sync/projects/:id/delete {baseVersion, trashed?} -> {ok}  (a replica's delete: only while the cloud copy is
//      still the version it last saw, and still trashed if it saw it trashed; else 409 details {reason, version, trashed})
// POST /api/projects accepts optional `id` (client-generated) so desktop-created projects keep their id;
// PUT  /api/projects/:id with baseVersion is the push path (409 on conflict, details.version = cloud version).
// POST /api/uploads accepts optional `assetId` and `sha256`; returns 409 {code:'conflict'} with details
//      {exists: true} when that asset already exists in the cloud (nothing to upload). An earlier upload of the same
//      id that never arrived (still uploading, or failed without its file) gets a fresh ticket instead.
// Every project/asset/workspace write bumps a server-wide monotonic `change_seq`; `cursor` is that number.
export interface SystemInfo {
  mode: 'cloud' | 'desktop'
  version: string
  /** Effective default AI provider (for `?workspaceId=` on cloud, that workspace's settings). */
  ai: { provider: AiProviderId; available: boolean; detail: string; model?: string }
  /** Local capabilities (true on desktop; on cloud reflects the worker image). */
  capabilities: { transcribe: boolean; tts: boolean; render: boolean }
  sync?: SyncStatus
  /** Whether the server can use its object storage right now (checked every few minutes). */
  storage?: StorageHealth
  /** What this server accepts (MAX_UPLOAD_MB), for screens that state a limit. Optional: older servers omit it. */
  limits?: { uploadBytes: number }
  /** How long trashed media and exports are kept, in days (0 = until removed by hand). Optional: older servers omit it. */
  retention?: { mediaTrashDays: number; exportDays: number }
  /** The server sends mail (invites, password reset, job notices). Optional: older servers omit it. */
  mail?: boolean
}

// GET /api/tools/health[?refresh=1] -> ToolHealth   (desktop, the local session; checked at start, cached 5 minutes)
/** One bundled tool the desktop engine needs, checked at start (D-13). */
export interface ToolCheck {
  id: 'ffmpeg' | 'ffprobe' | 'whisper' | 'kokoro' | 'renderer'
  name: string
  /** What it's for, in plain words ("Exports and clean-up tools"). */
  needed: string
  /** ok: works; warn: works with a catch (downloads on first use); error: what it's for won't work. */
  status: 'ok' | 'warn' | 'error'
  /** What was found ("ffmpeg 7.0.2"), or what is wrong and what to do. */
  detail: string
  path?: string
}

export interface ToolHealth {
  checkedAt: number
  /** No tool is in error. */
  ok: boolean
  tools: ToolCheck[]
}

/** Result of the server's storage self-check: write, read back and delete a small object. */
export interface StorageHealth {
  status: 'unknown' | 'ok' | 'error'
  /** What failed and what to do about it (for a person, not a stack trace). */
  error?: string
  checkedAt?: number
}

export interface SyncStatus {
  linked: boolean
  cloudUrl?: string
  account?: string
  state: 'unlinked' | 'idle' | 'syncing' | 'offline' | 'error'
  lastSyncAt?: number
  /** Local changes not yet pushed (projects + assets). */
  pending: number
  /** Projects edited on both sides since the last sync. */
  conflicts: Array<{ projectId: string; name: string; localVersion: number; cloudVersion: number }>
  /** Items that keep failing to sync while everything else carries on (Retry or Skip each). Optional: older desktops omit it. */
  failures?: SyncFailure[]
  /** What sync did to keep someone's work safe (a delete undone, spaces set aside, work recovered). Optional. */
  notices?: SyncNotice[]
  error?: string
  /** Why sync can't carry on right now (signed out, offline, storage, a conflict). Optional: older desktops omit it. */
  blocked?: SyncBlock
  /** Clip files going up now, with bytes sent. Optional. */
  uploads?: SyncUpload[]
}

/** One item the desktop couldn't push. It is retried on its own schedule; Skip keeps it on this computer only. */
export interface SyncFailure {
  kind: 'project' | 'asset' | 'brand' | 'voice' | 'kit' | 'font' | 'project-delete' | 'asset-delete' | 'voice-delete' | 'kit-delete' | 'font-delete'
  id: string
  name: string
  /** The cloud's (or this computer's) reason, for a person. */
  error: string
  attempts: number
  skipped: boolean
  at: number
  /** Next automatic retry (absent when skipped). */
  nextAt?: number
}

/** Something sync did to keep work safe, shown until dismissed. */
export interface SyncNotice {
  id: string
  message: string
  at: number
  /** Label of the one thing the notice offers (POST /api/sync/notices/:id {action:'apply'}). */
  action?: string
}

export interface DesktopSettings {
  /** Path to the Claude Code CLI; empty = auto-detect (Claude desktop bundle, ~/.local/bin, PATH). */
  claudePath: string
  /** Optional model override passed to the CLI (`--model`). */
  claudeModel: string
  /** Where local media and renders live. */
  dataDir: string
  /** Download cloud media eagerly ('all') or when first opened ('on-demand'). */
  mediaSync: 'all' | 'on-demand'
  autoSync: boolean
  /** VoiceStudio runtime folder; empty = %LOCALAPPDATA%\Producer Studio\VoiceStudio. Takes effect after a reinstall. */
  voiceStudioDir: string
  /** Start the VoiceStudio engine when Producer Studio opens (once installed). */
  voiceStudioAutoStart: boolean
  /** System-wide dictation: a global shortcut dictates into any app (desktop, needs VoiceStudio + an ASR model). */
  dictationGlobal: boolean
  /** Electron accelerator for system-wide dictation (press to start, press again to insert). */
  dictationShortcut: string
  /** Paste the result into the focused app (else only copy it to the clipboard). */
  dictationPaste: boolean
  /** VoiceStudio dictation model id ('' = VoiceStudio's default). */
  dictationModel: string
}

export interface Device {
  id: string
  name: string
  createdAt: number
  lastSeenAt?: number
  /** The link stops working if it isn't used before this (90 days after it was last used). */
  expiresAt?: number
}

export interface SyncProject {
  summary: ProjectSummary
  project: Project
  version: number
  changeSeq: number
}

export interface SyncChanges {
  cursor: number
  workspaces: Workspace[]
  projects: SyncProject[]
  assets: Array<AssetRecord & { sha256?: string; changeSeq: number }>
  brandKits: Array<{ workspaceId: string; doc: BrandKitDoc; changeSeq: number }>
  /** VoiceStudio voice profiles (metadata only; `local` is always false here). Optional: older clouds omit it. */
  voiceProfiles?: Array<VoiceProfile & { changeSeq: number }>
  /** `workspaces`: spaces the user no longer belongs to (deleted, or membership removed). Optional: older clouds omit it. */
  deleted: { projects: string[]; assets: string[]; workspaces?: string[]; voiceProfiles?: string[]; brandKits?: string[]; brandFonts?: string[] }
  /** A space's other brand kits and its font files. Optional: older clouds omit them. */
  extraBrandKits?: SyncKit[]
  brandFonts?: SyncFont[]
  /**
   * Deletes older than `since` were compacted away: this reader may have missed some, so it pulls everything again
   * from 0 and drops what the cloud no longer has. Optional: older clouds never compact.
   */
  resync?: boolean
  /** True when more changes remain after `cursor` (page again). */
  more: boolean
  /**
   * Where the next pull must start (≤ cursor): below every change that may still be uncommitted, so a slow transaction
   * that commits after newer changes is still delivered. Page with `cursor`, resume with `safe`. Optional: older clouds
   * omit it.
   */
  safe?: number
}

// ---- AI providers (bring your own key) ----
// Keys are stored server-side only (cloud: per workspace, AES-256-GCM; desktop: encrypted with the OS keystore key)
// and never returned: responses carry `hasKey` and `keyLast4`. Desktop ignores `workspaceId`.
// GET    /api/ai/settings?workspaceId=                        -> AiSettings            (viewer+)
// GET    /api/ai/own-key?workspaceId=                         -> OwnKeyPlan            (viewer+; ownKey.ts)
// POST   /api/ai/keys/:provider/check {workspaceId?, use}     -> KeyUseCheck           (owner; one tiny piece of work)
// PUT    /api/ai/settings        AiSettingsUpdate             -> AiSettings            (owner)
// PUT    /api/ai/keys/:provider  {workspaceId?, key}          -> AiKeyTestResult       (owner; stores, then tests)
//        :provider is a StoredKeyProvider: openai, gemini, anthropic, or fal (media only: AI clips with Wan)
// DELETE /api/ai/keys/:provider?workspaceId=                  -> AiSettings            (owner)
// POST   /api/ai/keys/:provider/test {workspaceId?, key?}     -> AiKeyTestResult       (owner; given key or the stored one)
// Sharing a key with another space (cloud; an owner of BOTH spaces; the other space uses the key, never sees it):
// PUT    /api/ai/keys/:provider/shares/:toWorkspaceId {workspaceId} -> AiSettings      (of the sharing space)
// DELETE /api/ai/keys/:provider/shares/:toWorkspaceId?workspaceId=  -> AiSettings      (owner of the sharing space)
//        In the receiving space, DELETE /api/ai/keys/:provider stops using the shared key, and saving a key of its
//        own replaces it. Removing the key in the sharing space ends every share of it.
/**
 * Provider implementations: server Anthropic key, workspace/user Anthropic key, OpenAI, Gemini, local Claude CLI,
 * OpenRouter with a space's own key (openrouter) or the server's shared key (openrouter-api, the server's AI like
 * anthropic-api: members only).
 */
export type AiProviderId = 'anthropic-api' | 'anthropic-key' | 'openai' | 'gemini' | 'claude-cli' | 'openrouter' | 'openrouter-api' | 'none'
/** Providers configured with a user-supplied API key. */
export type AiKeyProvider = 'openai' | 'gemini' | 'anthropic' | 'openrouter'
/** Keys used only to make media (never a writing provider): fal.ai, which hosts Wan for AI video clips. */
export type MediaKeyProvider = 'fal' | 'runpod'
/** Every provider whose key can be stored (PUT /api/ai/keys/:provider). */
export type StoredKeyProvider = AiKeyProvider | MediaKeyProvider
/** Who makes AI video clips when more than one stored key can (null in AiSettings = automatic: Gemini first). */
export type VideoClipProvider = 'gemini' | 'fal'
/** What a feature can be pointed at: the built-in provider (desktop: Claude CLI; cloud: the server's key) or a key. */
export type AiChoice = 'builtin' | AiKeyProvider
/** 'animation': AI-drawn scenes (the model writes drawing code and checks its own frames). */
export type AiFeature = 'writer' | 'script' | 'assistant' | 'animation'

/** One Claude Code CLI option the desktop looks for in `claude --help` (Settings → AI lists them). */
export interface ClaudeCliFlag {
  flag: string
  /** This CLI's --help lists it. */
  detected: boolean
  /** Producer Studio passes it on the runs `when` names (false when it can't run this CLI at all, or the CLI lacks it). */
  used: boolean
  /** Without it Producer Studio doesn't run the CLI (it's reported as too old instead). */
  required: boolean
  /** Which runs carry it. */
  when: 'every run' | 'streaming' | 'Producer script' | 'editor assistant' | 'model override'
  /** What it does, in plain words. */
  purpose: string
}

/** The Claude Code CLI the desktop found and what it passes to it. Optional: older servers omit it. */
export interface ClaudeCliInfo {
  path: string
  /** Where it was found: settings, desktop-bundle, msix, local-bin, path. */
  source: string
  version?: string
  /** --help didn't answer in time: which options it has is unknown (asked again on the next check). */
  optionsUnknown?: boolean
  flags: ClaudeCliFlag[]
}

/** A space on the other side of a shared key. */
export interface AiKeyShare {
  workspaceId: string
  name: string
}

export interface AiKeyProviderSettings {
  /** Model id sent to the provider (free text; defaults picked from the live model list). */
  model: string
  hasKey: boolean
  keyLast4?: string
  /** The key in use is this other space's, shared with this one (then there is no keyLast4: it isn't this space's key). */
  shared?: AiKeyShare
  /** Spaces this space's own key is shared with (owners only). */
  sharedWith?: AiKeyShare[]
  /** Model ids the key could use at the last successful test. */
  models?: string[]
  /** Result of the last key test (undefined = never tested). */
  valid?: boolean
  /** User-facing reason when the last test failed. */
  error?: string
  checkedAt?: number
  updatedAt?: number
}

/** A media-only key (fal.ai): stored, tested, never a writing provider. */
export interface MediaKeySettings {
  hasKey: boolean
  keyLast4?: string
  /** The key in use is this other space's, shared with this one. */
  shared?: AiKeyShare
  /** Spaces this space's own key is shared with (owners only). */
  sharedWith?: AiKeyShare[]
  /** Result of the last key test (undefined = never tested). */
  valid?: boolean
  /** User-facing reason when the last test failed. */
  error?: string
  /** What a clip costs, from the provider's own price list at the last test, e.g. "$0.08 per second". */
  price?: string
  checkedAt?: number
  updatedAt?: number
}

/** One of OpenRouter's text models (GET /api/ai/openrouter/models), prices in US dollars per million tokens. */
export interface OpenRouterModel {
  id: string
  name: string
  /** When OpenRouter listed it (Unix seconds): the list is newest first. */
  created: number
  contextLength: number
  promptPerM: number
  completionPerM: number
  /** Its endpoints take tools (the editor assistant needs them). */
  tools: boolean
  /** Its endpoints take a JSON schema (response_format / structured_outputs). */
  structured: boolean
  /** It can look at pictures. */
  vision: boolean
  reasoning: boolean
  maxOutput?: number
}

export interface OpenRouterModelsResponse {
  /** Every text model, newest first; Settings → AI offers the ones that answer in shape (tools or structured). */
  models: OpenRouterModel[]
  /** The newest Claude Sonnet that takes tools. */
  defaultModel: string
}

/** The platform's choice of the server's AI for spaces that chose none (GET/PUT /api/operator/ai-default). */
export type PlatformAiProvider = 'anthropic' | 'openrouter'
export interface PlatformAiSettings {
  defaultProvider: PlatformAiProvider
  /** OPENROUTER_API_KEY / ANTHROPIC_API_KEY are set on the server (never the keys themselves). */
  openrouterKey: boolean
  anthropicKey: boolean
  /** The model the shared OpenRouter key runs when a space hasn't picked one. */
  openrouterModel: string
  updatedAt?: number
}

export interface AiSettings {
  /** null = automatic (the built-in provider). */
  defaultProvider: AiChoice | null
  perFeature: Partial<Record<AiFeature, AiChoice>>
  providers: Partial<Record<AiKeyProvider, AiKeyProviderSettings>>
  /** Media-only keys (fal.ai for Wan clips). Optional: older servers omit it. */
  media?: Partial<Record<MediaKeyProvider, MediaKeySettings>>
  /** Who makes AI video clips when Gemini and fal.ai keys are both stored; null/absent = automatic. */
  videoProvider?: VideoClipProvider | null
  /** The model AI-drawn scenes use on a key-backed provider; null/absent = automatic (the most capable on the key's
   * list, strongestModel). Optional: older servers omit it. */
  animationModel?: string | null
  /** The built-in provider for this edition and whether it's usable. */
  builtin: { id: AiProviderId; available: boolean; detail: string; model?: string; cli?: ClaudeCliInfo }
  /**
   * The server's shared OpenRouter key (cloud, when the operator has set one): a space that picks OpenRouter without a
   * key of its own uses it, as the server's AI (members only). Optional: older servers and the desktop omit it.
   */
  openrouterShared?: { available: boolean; detail: string; model: string }
  /** Effective provider per feature after resolution. */
  effective: Record<AiFeature, { provider: AiProviderId; model?: string }>
  /** True when the caller may change keys and settings (workspace owner; always on desktop). */
  canEdit: boolean
}

export interface AiSettingsUpdate {
  workspaceId?: string
  defaultProvider?: AiChoice | null
  perFeature?: Partial<Record<AiFeature, AiChoice | null>>
  models?: Partial<Record<AiKeyProvider, string>>
  videoProvider?: VideoClipProvider | null
  animationModel?: string | null
}

export interface AiKeyTestResult {
  ok: boolean
  /** Chat/text-capable model ids the key can use (newest first). */
  models: string[]
  /** "✓ valid · N models" style detail or a user-facing error. */
  detail: string
  /** Suggested default model from the live list. */
  defaultModel?: string
  /** A media key (fal.ai): what a clip costs, from the provider's price list. */
  price?: string
  settings?: AiSettings
}

export type { Transcript, ScriptScene }
