// Drizzle table definitions. Timestamps are epoch milliseconds stored as double precision so both
// drivers (PGlite, postgres-js) hand back plain JS numbers. DDL lives in migrate.ts (idempotent SQL).
import { bigint, boolean, doublePrecision, integer, jsonb, pgTable, primaryKey, text } from 'drizzle-orm/pg-core'
import type { BeatGraphic, ExportPublished, ExportThumbs, PostPictures, NoteAnchor, PostResults, PostWords, Project, RecipeSteps, ReviewVerdict, TimePiece, VideoFacts } from '@producer/core'

const ms = (name: string) => doublePrecision(name)
/** Set by DB triggers from the global `change_seq` sequence on every insert/update (sync change feed). */
const seq = () => bigint('change_seq', { mode: 'number' })

export const users = pgTable('users', {
  id: text('id').primaryKey(),
  email: text('email').notNull().unique(),
  name: text('name').notNull(),
  passwordHash: text('password_hash').notNull(),
  avatarColor: text('avatar_color').notNull(),
  createdAt: ms('created_at').notNull(),
  /** v12: when the address was confirmed through mail (null: not yet, or mail is off). */
  emailVerifiedAt: ms('email_verified_at'),
  /** v12: notification choices (NotificationPrefs); {} = the defaults. */
  notify: jsonb('notify').$type<Record<string, unknown>>().notNull().default({}),
  /** v16: an operator disabled the account (it can't sign in; its sessions and app links ended). */
  disabledAt: ms('disabled_at'),
  /** v26: when they last closed What's new (null: never; the changes since the account was made are shown). */
  whatsNewSeenAt: ms('whats_new_seen_at'),
})

export const sessions = pgTable('sessions', {
  id: text('id').primaryKey(), // sha256(token) hex
  userId: text('user_id').notNull(),
  expiresAt: ms('expires_at').notNull(),
  createdAt: ms('created_at').notNull(),
  userAgent: text('user_agent'),
  /** v12; written at most every few minutes. */
  lastSeenAt: ms('last_seen_at'),
})

export const workspaces = pgTable('workspaces', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  personal: boolean('personal').notNull().default(false),
  createdBy: text('created_by').notNull(),
  createdAt: ms('created_at').notNull(),
  changeSeq: seq(),
})

export const memberships = pgTable(
  'memberships',
  {
    workspaceId: text('workspace_id').notNull(),
    userId: text('user_id').notNull(),
    role: text('role').notNull(),
    createdAt: ms('created_at').notNull(),
    changeSeq: seq(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.userId] })],
)

export const invites = pgTable('invites', {
  token: text('token').primaryKey(),
  workspaceId: text('workspace_id').notNull(),
  email: text('email').notNull(),
  role: text('role').notNull(),
  createdBy: text('created_by').notNull(),
  createdAt: ms('created_at').notNull(),
  acceptedAt: ms('accepted_at'),
  acceptedBy: text('accepted_by'),
  /** v7; null on rows made before it (they expire 7 days after createdAt). */
  expiresAt: ms('expires_at'),
  revokedAt: ms('revoked_at'),
  /** v12: when it was last emailed, and how many times. */
  sentAt: ms('sent_at'),
  sends: integer('sends').notNull().default(0),
})

/** v12: password-reset and email-verification tokens. `id` is sha256(token); the token itself only goes in the mail. */
export const authTokens = pgTable('auth_tokens', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull(),
  /** 'reset' | 'verify' (confirm the account's address) | 'email' (confirm a new address, `email`). */
  purpose: text('purpose').notNull(),
  email: text('email').notNull(),
  ip: text('ip'),
  createdAt: ms('created_at').notNull(),
  expiresAt: ms('expires_at').notNull(),
  usedAt: ms('used_at'),
})

export const projects = pgTable('projects', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').notNull(),
  name: text('name').notNull(),
  kind: text('kind').notNull().default('edit'),
  doc: jsonb('doc').$type<Project>().notNull(),
  version: integer('version').notNull().default(1),
  thumbnail: text('thumbnail'),
  duration: doublePrecision('duration').notNull().default(0),
  width: integer('width').notNull(),
  height: integer('height').notNull(),
  isTemplate: boolean('is_template').notNull().default(false),
  trashedAt: ms('trashed_at'),
  createdBy: text('created_by').notNull(),
  createdAt: ms('created_at').notNull(),
  updatedAt: ms('updated_at').notNull(),
  changeSeq: seq(),
})

export interface AssetMeta {
  duration?: number
  width?: number
  height?: number
  fps?: number
  hasAudio?: boolean
  filmstrip?: { frames: number; frameWidth: number; frameHeight: number }
  waveform?: number[]
  /** Peaks per second of `waveform` (absent: 50, the full rate). */
  waveformRate?: number
  /** The full 50/s waveform is stored as `waveform.bin` next to the clip (`waveform` is then a shortened copy). */
  waveformFull?: boolean
  transcript?: import('@producer/core').Transcript
  silences?: Array<{ start: number; end: number }>
  /** Music composed on the cuts: the beat it was written on (part 5c, Asset.beats). */
  beats?: { bpm?: number; times: number[] }
  /** Graphics over footage (part 2b): where the person is in this recording, from the space's AI or the picture. */
  framing?: import('@producer/core').Framing
  /** Who speaks when in it, the names given, and where each sits (roadmap step 16, media/conversation.ts). */
  conversation?: import('@producer/core').Conversation
  tts?: { text: string; voice: string; speed: number; /** How it was said (VoiceStudio voices, see TtsInput.emotion). */ emotion?: string }
  codec?: string
  /** Made for a scene of a video made from an idea: what was asked for (re-assembling reuses it while that's unchanged). */
  generated?: {
    /** 'library': a music library track added to the space (routes/music.ts; `prompt` names the track and version). */
    /** 'character': a reference picture of one of a film's characters, sent with each clip that shows it. */
    kind: 'image' | 'stock' | 'photo' | 'aiVideo' | 'illustration' | 'drawn' | 'music' | 'sfx' | 'character' | 'library' | 'dub'
    prompt: string
    provider?: string
    model?: string
    credit?: import('@producer/core').MediaCredit
    /** A stock photo or clip: what the AI said the results it passed over showed (ai/stock-check.ts), first first. */
    passedOver?: string[]
    /** An AI clip of flowing scenes: the clip (asset id) whose last frame it starts from. */
    from?: string
    /** …and the time in that clip of the frame it was sent: where that clip's scene cuts (absent on clips made before
     * 26 Nov 2026: its last frame). */
    fromAt?: number
    /** false: the clip model wouldn't start the clip from that frame, so it starts on its own. */
    fromFrame?: boolean
    /** An AI clip made as a long shot (extended to its scene's length, or tried to be). */
    long?: boolean
    /** A drawn scene's clip: what it was asked for (the note and the style, hashed) and the code that draws it, so a
     * later assembly of the same video uses a drawing an earlier run finished (a stopped or failed run keeps them). */
    ask?: string
    code?: string
    /** A drawing made with the music's beats (part 5c). */
    beat?: boolean
  }
  /** The job that made this clip and processes it inside itself (voiceovers, Producer AI visuals): once that job has
   * ended, a clip still "processing" never will finish, and asset recovery fails it. */
  jobId?: string
  /** A recorded website (part 6c, media/website.ts): where it was recorded from and the person's word it was theirs to show. */
  website?: { url: string; page: string; title: string; confirmed: true; /** The words it was timed to (media/website.ts wordsKey). */ for?: string; /** The space's AI was asked to choose the stops. */ ai?: boolean }
  /** Brought in by its link (roadmap step 33, media/linkImport.ts): where from. The link itself isn't kept here. */
  linkedFrom?: string
  /** An export's sidecar caption file, stored next to it. */
  captions?: { key: string; format: 'srt' | 'vtt' }
  /** Every language's captions (step 11a), for the post kit: a file per caption track that says its language. */
  captionLanguages?: Array<{ language: string; key: string; format: 'srt' | 'vtt' }>
  /** The picture has transparency (its proxy is a VP9 WebM with alpha). */
  alpha?: boolean
  /** A smart tool's copy of another clip (E-21): which, by which tool, and where in that file it starts (seconds). */
  derivedFrom?: { assetId: string; tool: string; offset: number; settings?: Record<string, unknown> }
  /** A new file being uploaded to replace this one (A-14): where it goes, until replace/complete swaps it in. */
  replacing?: { key: string; mime: string; name: string; size: number; sha256?: string; startedAt: number }
  /** Which version of processing made the clip's files (media/process.ts PROCESSING_VERSION; P-21 reuses only these). */
  processing?: number
  /** The colour matrix the video's pixels are in (its tag, or worked out: media/colour.ts); the proxy carries it. */
  colorMatrix?: string
  /** The encoder that made the proxy (libx264, or the machine's video hardware: P-18). */
  proxyEncoder?: string
  /** An identical upload whose processed files this clip copied (P-21). */
  reusedFrom?: string
  /** A huge picture's display copy is this size (P-19); width/height stay the original's. */
  displaySize?: { width: number; height: number }
}

export const assets = pgTable('assets', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').notNull(),
  projectId: text('project_id'),
  kind: text('kind').notNull(),
  name: text('name').notNull(),
  mime: text('mime').notNull(),
  size: doublePrecision('size').notNull().default(0),
  status: text('status').notNull(),
  origin: text('origin').notNull().default('upload'),
  error: text('error'),
  sourceKey: text('source_key').notNull(),
  proxyKey: text('proxy_key'),
  thumbKey: text('thumb_key'),
  filmstripKey: text('filmstrip_key'),
  audioKey: text('audio_key'),
  meta: jsonb('meta').$type<AssetMeta>().notNull().default({}),
  sha256: text('sha256'),
  createdBy: text('created_by').notNull(),
  createdAt: ms('created_at').notNull(),
  updatedAt: ms('updated_at').notNull(),
  /** v13: in the media trash since (its files stay until the trash is emptied). */
  trashedAt: ms('trashed_at'),
  changeSeq: seq(),
})

export const jobs = pgTable('jobs', {
  id: text('id').primaryKey(),
  kind: text('kind').notNull(),
  status: text('status').notNull(),
  progress: doublePrecision('progress').notNull().default(0),
  message: text('message').notNull().default(''),
  input: jsonb('input').$type<Record<string, unknown>>().notNull(),
  result: jsonb('result'),
  error: text('error'),
  projectId: text('project_id'),
  workspaceId: text('workspace_id').notNull(),
  userId: text('user_id').notNull(),
  attempts: integer('attempts').notNull().default(0),
  cancelRequested: boolean('cancel_requested').notNull().default(false),
  lockedBy: text('locked_by'),
  lockedAt: ms('locked_at'),
  /** v15: when the latest run was claimed. */
  startedAt: ms('started_at'),
  createdAt: ms('created_at').notNull(),
  updatedAt: ms('updated_at').notNull(),
  /** v16: how long the latest run waited in the queue and ran, and the worker's peak memory (bytes) while it ran. */
  waitMs: doublePrecision('wait_ms'),
  runMs: doublePrecision('run_ms'),
  peakRss: doublePrecision('peak_rss'),
  /** v16: the raw error (tool output, paths) for operators; `error` is the sentence people see. */
  errorDetail: text('error_detail'),
})

export const exportsTable = pgTable('exports', {
  id: text('id').primaryKey(),
  projectId: text('project_id').notNull(),
  workspaceId: text('workspace_id').notNull(),
  assetId: text('asset_id').notNull(),
  jobId: text('job_id'),
  name: text('name').notNull(),
  resolution: text('resolution').notNull(),
  fps: integer('fps').notNull(),
  format: text('format').notNull(),
  sizeBytes: doublePrecision('size_bytes').notNull(),
  duration: doublePrecision('duration').notNull(),
  createdBy: text('created_by').notNull(),
  createdAt: ms('created_at').notNull(),
  /** v27, Ready to post (step 8a): the words to post written for this export (core/postWords.ts). */
  post: jsonb('post').$type<PostWords>(),
  /** v28, Ready to post (step 8b): the export's three thumbnails (core/thumbnails.ts). */
  thumbs: jsonb('thumbs').$type<ExportThumbs>(),
  /** v29, Publish through Publisher (step 12b): the post this export became in Publisher. */
  published: jsonb('published').$type<ExportPublished>(),
  /** v34, Review and approve (step 18): where each item was, so notes on this video find their moment in a later edit. */
  pieces: jsonb('pieces').$type<TimePiece[]>(),
  /** v35, Learn from results (step 19): what the video was, and how its post in Publisher did. */
  facts: jsonb('facts').$type<VideoFacts>(),
  results: jsonb('results').$type<PostResults>(),
  /** v38, Pictures to post (step 24): quote cards and carousels made from this export (core/postPictures.ts). */
  pictures: jsonb('pictures').$type<PostPictures>(),
})

/** v29: a space's connection to MeYouSocial Publisher; the token sealed with SECRETS_KEY (ai/secrets.ts sealKey). */
export const publisherLinks = pgTable('publisher_links', {
  workspaceId: text('workspace_id').primaryKey(),
  url: text('url').notNull(),
  tokenCiphertext: text('token_ciphertext').notNull(),
  tokenIv: text('token_iv').notNull(),
  tokenTag: text('token_tag').notNull(),
  /** The token's first characters (mys_ and six more), to tell tokens apart. */
  tokenHint: text('token_hint').notNull(),
  checkedAt: ms('checked_at'),
  /** Why the last check failed; null when it worked (or was never run). */
  checkError: text('check_error'),
  /** What the last good check said: Publisher's workspace name and its connected accounts. */
  checkWorkspace: text('check_workspace'),
  checkAccounts: integer('check_accounts'),
  /** v35: when Publisher was last asked how the videos did, and why it didn't say. */
  resultsAt: ms('results_at'),
  resultsError: text('results_error'),
  setBy: text('set_by').notNull(),
  setAt: ms('set_at').notNull(),
})

/** v30: keys an AI app uses to read and edit one space as the person who made them (agents/keys.ts); only the hash. */
export const agentKeys = pgTable('agent_keys', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').notNull(),
  userId: text('user_id').notNull(),
  name: text('name').notNull(),
  access: text('access').$type<'read' | 'edit'>().notNull(),
  /** Null for an app that signed in (v31): its tokens are in agent_tokens. */
  tokenHash: text('token_hash'),
  /** The key's first characters, to tell keys apart. */
  tokenHint: text('token_hint').notNull(),
  createdAt: ms('created_at').notNull(),
  lastUsedAt: ms('last_used_at'),
  /** What the app that last used it calls itself. */
  lastApp: text('last_app'),
  /** v31: the app that signed in (its document's address, or the id it registered), and where it runs. */
  clientId: text('client_id'),
  clientHost: text('client_host'),
})

/** v31: apps that registered themselves to sign in (agents/clients.ts). */
export const oauthClients = pgTable('oauth_clients', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  redirectUris: jsonb('redirect_uris').$type<string[]>().notNull(),
  createdAt: ms('created_at').notNull(),
  /** When someone last said yes to it. */
  usedAt: ms('used_at'),
})

/** v31: a person's yes, on its way to the app: a code that works once (agents/oauth.ts); only its hash. */
export const oauthCodes = pgTable('oauth_codes', {
  hash: text('hash').primaryKey(),
  clientId: text('client_id').notNull(),
  clientName: text('client_name').notNull(),
  clientHost: text('client_host').notNull(),
  redirectUri: text('redirect_uri').notNull(),
  challenge: text('challenge').notNull(),
  userId: text('user_id').notNull(),
  workspaceId: text('workspace_id').notNull(),
  access: text('access').$type<'read' | 'edit'>().notNull(),
  expiresAt: ms('expires_at').notNull(),
  usedAt: ms('used_at'),
  /** The connection it opened. */
  keyId: text('key_id'),
})

/** v31: what a signed-in app carries (an hour) and renews with (90 days unused); only hashes. */
export const agentTokens = pgTable('agent_tokens', {
  hash: text('hash').primaryKey(),
  keyId: text('key_id').notNull(),
  kind: text('kind').$type<'access' | 'refresh'>().notNull(),
  expiresAt: ms('expires_at').notNull(),
  usedAt: ms('used_at'),
})

export const shareLinks = pgTable('share_links', {
  token: text('token').primaryKey(),
  projectId: text('project_id').notNull(),
  exportId: text('export_id'),
  createdBy: text('created_by').notNull(),
  createdAt: ms('created_at').notNull(),
  /** v11: the link's settings and views. */
  expiresAt: ms('expires_at'),
  passwordHash: text('password_hash'),
  allowDownload: boolean('allow_download').notNull().default(true),
  allowComments: boolean('allow_comments').notNull().default(false),
  /** v34: the page asks for Approve or Ask for changes (core/review.ts). */
  askApproval: boolean('ask_approval').notNull().default(false),
  views: integer('views').notNull().default(0),
  lastViewedAt: ms('last_viewed_at'),
})

/** v34: what people answered on a link that asks. Every answer is a row; each person's last one on an export counts. */
export const shareDecisions = pgTable('share_decisions', {
  id: text('id').primaryKey(),
  token: text('token').notNull(),
  projectId: text('project_id').notNull(),
  workspaceId: text('workspace_id').notNull(),
  exportId: text('export_id').notNull(),
  verdict: text('verdict').$type<ReviewVerdict>().notNull(),
  name: text('name').notNull(),
  note: text('note'),
  createdAt: ms('created_at').notNull(),
})

/** v11: timecoded review comments. A reply's parentId is its thread's first comment; visitors have no authorId. */
export const comments = pgTable('comments', {
  id: text('id').primaryKey(),
  projectId: text('project_id').notNull(),
  workspaceId: text('workspace_id').notNull(),
  parentId: text('parent_id'),
  authorId: text('author_id'),
  authorName: text('author_name').notNull(),
  shareToken: text('share_token'),
  body: text('body').notNull(),
  /** Seconds into the project (thread roots). */
  at: doublePrecision('at'),
  /** A point on the frame, 0–1 from the top left. */
  x: doublePrecision('x'),
  y: doublePrecision('y'),
  resolvedAt: ms('resolved_at'),
  resolvedBy: text('resolved_by'),
  /** v34: what was on screen at `at` (core/review.ts). */
  anchor: jsonb('anchor').$type<NoteAnchor>(),
  createdAt: ms('created_at').notNull(),
  updatedAt: ms('updated_at').notNull(),
})

/** v11: what happened in a space, newest first on the Activity page. */
export const activity = pgTable('activity', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').notNull(),
  projectId: text('project_id'),
  actorId: text('actor_id'),
  actorName: text('actor_name').notNull(),
  kind: text('kind').notNull(),
  data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: ms('created_at').notNull(),
})

export const brandKits = pgTable('brand_kits', {
  workspaceId: text('workspace_id').primaryKey(),
  doc: jsonb('doc').$type<import('@producer/core').BrandKitDoc>().notNull(),
  updatedAt: ms('updated_at').notNull(),
  changeSeq: seq(),
})

export interface VoiceConsent {
  /** The statement the user agreed to when creating the voice. */
  statement: string
  attestedBy: string
  attestedAt: number
  /** Whose voice it is ("me" or a name), for the record. */
  speaker?: string
}

export const voiceProfiles = pgTable('voice_profiles', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').notNull(),
  name: text('name').notNull(),
  kind: text('kind').notNull(),
  engine: text('engine').notNull(),
  language: text('language'),
  gender: text('gender'),
  description: text('description'),
  consent: jsonb('consent').$type<VoiceConsent>().notNull(),
  deviceId: text('device_id'),
  /** Local-only: the VoiceStudio backend's profile id on the desktop that owns the reference audio. Never synced. */
  vsProfileId: text('vs_profile_id'),
  sampleAssetId: text('sample_asset_id'),
  createdBy: text('created_by').notNull(),
  createdAt: ms('created_at').notNull(),
  updatedAt: ms('updated_at').notNull(),
  /** Server-stamped: +1 on every change this database accepts (v9). */
  version: integer('version').notNull().default(1),
  changeSeq: seq(),
})

export const tombstones = pgTable('tombstones', {
  kind: text('kind').notNull(),
  id: text('id').notNull(),
  workspaceId: text('workspace_id').notNull(),
  changeSeq: bigint('change_seq', { mode: 'number' }).notNull(),
  deletedAt: ms('deleted_at').notNull(),
})

export const devices = pgTable('devices', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull(),
  name: text('name').notNull(),
  tokenHash: text('token_hash').notNull(),
  createdAt: ms('created_at').notNull(),
  lastSeenAt: ms('last_seen_at'),
  /** v20: what this desktop can make for the cloud, as it last said (sfx: VoiceStudio sound effects installed and running). */
  abilities: jsonb('abilities').$type<{ sfx?: boolean; at?: number }>(),
})

/** Non-secret AI settings per workspace (AiSettingsDoc in ai/store.ts). Not synced. */
export const workspaceAiSettings = pgTable('workspace_ai_settings', {
  workspaceId: text('workspace_id').primaryKey(),
  doc: jsonb('doc').$type<Record<string, unknown>>().notNull(),
  updatedAt: ms('updated_at').notNull(),
})

/** Provider API keys, AES-256-GCM (base64 fields). Never returned by any API; not synced. */
export const aiKeys = pgTable(
  'ai_keys',
  {
    workspaceId: text('workspace_id').notNull(),
    provider: text('provider').notNull(),
    ciphertext: text('ciphertext').notNull(),
    iv: text('iv').notNull(),
    tag: text('tag').notNull(),
    last4: text('last4').notNull(),
    updatedAt: ms('updated_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.provider] })],
)

/** Appearance preferences per user (UserPreferences). Not synced. */
export const userPreferences = pgTable('user_preferences', {
  userId: text('user_id').primaryKey(),
  doc: jsonb('doc').$type<Record<string, unknown>>().notNull(),
  updatedAt: ms('updated_at').notNull(),
})

/** v10: saved versions of a project (services/versions.ts). Not synced. */
export const projectVersions = pgTable('project_versions', {
  id: text('id').primaryKey(),
  projectId: text('project_id').notNull(),
  workspaceId: text('workspace_id').notNull(),
  version: integer('version').notNull(),
  doc: jsonb('doc').$type<Project>().notNull(),
  /** autosave | named | before-restore | before-ai */
  label: text('label').notNull(),
  /** What the person called it. */
  name: text('name'),
  /** What made it, in words ("Restored from 3 May, 14:02", "Producer AI assembly"). */
  note: text('note'),
  sizeBytes: integer('size_bytes').notNull(),
  createdBy: text('created_by'),
  createdAt: ms('created_at').notNull(),
})

/** v10: answers to POSTs sent with an Idempotency-Key (security/idempotency.ts), kept for a day. Not synced. */
export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    userId: text('user_id').notNull(),
    key: text('key').notNull(),
    method: text('method').notNull(),
    path: text('path').notNull(),
    bodyHash: text('body_hash').notNull(),
    /** null while the first request is still running. */
    status: integer('status'),
    response: text('response'),
    contentType: text('content_type'),
    createdAt: ms('created_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.key] })],
)

/** v14: a space's brand kits besides its default (brand_kits). Synced to desktops since v18. */
export const extraBrandKits = pgTable('extra_brand_kits', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').notNull(),
  doc: jsonb('doc').$type<import('@producer/core').BrandKitDoc>().notNull(),
  createdBy: text('created_by'),
  createdAt: ms('created_at').notNull(),
  updatedAt: ms('updated_at').notNull(),
  changeSeq: seq(),
})

/** v14: font files uploaded to a space for its brand kits (stored under ws/<id>/brand-fonts/). Synced since v18. */
export const brandFonts = pgTable('brand_fonts', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').notNull(),
  family: text('family').notNull(),
  format: text('format').notNull(),
  weight: integer('weight').notNull().default(400),
  italic: boolean('italic').notNull().default(false),
  storageKey: text('storage_key').notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  createdBy: text('created_by'),
  createdAt: ms('created_at').notNull(),
  changeSeq: seq(),
})

/** v18: the sync feed's compaction horizon (row 1): tombstones up to this change number may have been deleted. */
export const syncHorizon = pgTable('sync_horizon', {
  id: integer('id').primaryKey(),
  seq: bigint('seq', { mode: 'number' }).notNull(),
  updatedAt: ms('updated_at').notNull(),
})

/** v14: a space's own settings (the pronunciation dictionary, its sample project). Not synced. */
export const spaceSettings = pgTable('space_settings', {
  workspaceId: text('workspace_id').primaryKey(),
  doc: jsonb('doc').$type<Record<string, unknown>>().notNull(),
  updatedAt: ms('updated_at').notNull(),
})

/** v14: one member's own settings in a space (Voice Studio draft, favourite voices, onboarding). Not synced. */
export const memberSettings = pgTable(
  'member_settings',
  {
    userId: text('user_id').notNull(),
    workspaceId: text('workspace_id').notNull(),
    doc: jsonb('doc').$type<Record<string, unknown>>().notNull(),
    updatedAt: ms('updated_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.workspaceId] })],
)


/** v23: the rules a space has set for its AI ("Memory", core/spaceRules.ts). Not synced. */
export const spaceRules = pgTable('space_rules', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').notNull(),
  text: text('text').notNull(),
  where: text('where').notNull(),
  on: boolean('on').notNull().default(true),
  source: jsonb('source').$type<{ source: string; projectId?: string; projectName?: string }>(),
  createdBy: text('created_by').notNull(),
  createdAt: ms('created_at').notNull(),
  updatedAt: ms('updated_at').notNull(),
})

/** v37: the space's names, products and words, with what each is heard as (roadmap step 22, core/names.ts). Not synced. */
export const spaceNames = pgTable('space_names', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').notNull(),
  right: text('right').notNull(),
  heardAs: jsonb('heard_as').$type<string[]>().notNull(),
  createdBy: text('created_by').notNull(),
  createdAt: ms('created_at').notNull(),
  updatedAt: ms('updated_at').notNull(),
})

/** v32: the space's recipes (roadmap step 15; core/recipes.ts). Their runs are 'recipe.run' jobs. Not synced. */
export const spaceRecipes = pgTable('space_recipes', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').notNull(),
  name: text('name').notNull(),
  steps: jsonb('steps').$type<RecipeSteps>().notNull(),
  uses: integer('uses').notNull().default(0),
  createdBy: text('created_by').notNull(),
  createdAt: ms('created_at').notNull(),
  updatedAt: ms('updated_at').notNull(),
})

/** v33: what a clip's pictures show, for search (roadmap step 17; services/footage-index.ts). Not synced, never sent out. */
export const footageIndex = pgTable('footage_index', {
  assetId: text('asset_id').primaryKey(),
  workspaceId: text('workspace_id').notNull(),
  model: text('model').notNull(),
  /** The file it was made from: another one (Replace) is looked at again. */
  sourceKey: text('source_key').notNull(),
  /** 'away': a linked desktop's clip whose file is only in the cloud, not downloaded to be looked at (step 30a). */
  status: text('status').$type<'working' | 'done' | 'error' | 'away'>().notNull(),
  attempts: integer('attempts').notNull().default(0),
  lockedBy: text('locked_by'),
  lockedAt: ms('locked_at'),
  /** Each stretch's first and last second, in a row: [from, to, from, to, …]. */
  spans: jsonb('spans').$type<number[]>().notNull().default([]),
  vectors: text('vectors').notNull().default(''),
  error: text('error'),
  /** How long looking took. */
  ms: ms('ms'),
  updatedAt: ms('updated_at').notNull(),
})

/** v24: the space's graphics library ("Memory", part 4b; core/spaceGraphics.ts). `drawing`: a picture's code and env, to render it again at another length. Not synced. */
export const spaceGraphics = pgTable('space_graphics', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').notNull(),
  key: text('key').notNull(),
  name: text('name').notNull(),
  graphic: jsonb('graphic').$type<BeatGraphic>().notNull(),
  layout: text('layout'),
  picture: jsonb('picture').$type<{ assetId: string; still: string; rendered: number }>(),
  drawing: jsonb('drawing').$type<{ code: string; env: Record<string, unknown> }>(),
  source: jsonb('source').$type<{ projectId?: string; projectName?: string }>(),
  uses: integer('uses').notNull().default(1),
  lastUsedAt: ms('last_used_at').notNull(),
  createdBy: text('created_by').notNull(),
  createdAt: ms('created_at').notNull(),
})

/** v25: the corrections a space's people make, offered back as rules when they recur ("Memory", part 4c; core/spaceCorrections.ts). Not synced. */
export const spaceCorrections = pgTable('space_corrections', {
  id: text('id').primaryKey(),
  workspaceId: text('workspace_id').notNull(),
  kind: text('kind').notNull(),
  text: text('text').notNull(),
  where: text('where').notNull(),
  occasion: text('occasion').notNull().default(''),
  source: jsonb('source').$type<{ source: string; projectId?: string; projectName?: string }>(),
  dismissed: boolean('dismissed').notNull().default(false),
  createdBy: text('created_by').notNull(),
  createdAt: ms('created_at').notNull(),
})

/** v15: request counts per key in a time window (limits.ts), shared by every replica. */
export const rateWindows = pgTable('rate_windows', {
  key: text('key').primaryKey(),
  n: integer('n').notNull(),
  resetAt: ms('reset_at').notNull(),
})

/**
 * v15: what a space (and a person in it) used per UTC day (services/metering.ts). `metric`: ai.requests,
 * ai.input_tokens, ai.output_tokens (subject = "provider|model"), job.ms and job.runs (subject = job kind).
 */
export const usageDaily = pgTable(
  'usage_daily',
  {
    workspaceId: text('workspace_id').notNull(),
    userId: text('user_id').notNull().default(''),
    day: text('day').notNull(),
    metric: text('metric').notNull(),
    subject: text('subject').notNull().default(''),
    amount: doublePrecision('amount').notNull().default(0),
    updatedAt: ms('updated_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.day, t.metric, t.subject, t.userId] })],
)

/** v15: per-space usage settings: may it use the server's own AI key. No row = no. */
export const workspaceUsageSettings = pgTable('workspace_usage_settings', {
  workspaceId: text('workspace_id').primaryKey(),
  builtinAi: boolean('builtin_ai').notNull().default(false),
  updatedBy: text('updated_by'),
  updatedAt: ms('updated_at').notNull(),
})

/** v21: a membership bought on a membership website for a space (services/membership.ts). Not synced. */
/** Settings of the whole server an operator changes in the app, one JSON value per key (v22; services/platform-ai.ts). */
export const platformSettings = pgTable('platform_settings', {
  key: text('key').primaryKey(),
  value: jsonb('value').notNull(),
  /** The operator who last changed it. */
  updatedBy: text('updated_by'),
  updatedAt: ms('updated_at').notNull(),
})

export const workspacePlans = pgTable('workspace_plans', {
  workspaceId: text('workspace_id').primaryKey(),
  /** The website it came from ('meyousocial'). */
  source: text('source').notNull(),
  /** The website's own id for this membership (its subscription), unique per source. */
  externalId: text('external_id').notNull(),
  /** The website's plan slug (member, contributor, steward, founder…). */
  plan: text('plan').notNull(),
  /** trialing | active | past_due | paused | cancelled | expired (step 29: a trial gets the server's AI up to its limit). */
  status: text('status').notNull(),
  /** People the space may have (members and pending invites); null = no limit. */
  seats: integer('seats'),
  /** The buyer's email on the website. */
  email: text('email'),
  /** v40: when its free trial began (the trial's server AI is counted from that day); kept once set. */
  trialStartedAt: ms('trial_started_at'),
  /**
   * v43: when its trial was to begin with every trial place taken (services/trials.ts, step 40): it waits while
   * trial_started_at is null, and it is kept once the trial has begun.
   */
  trialWaitingSince: ms('trial_waiting_since'),
  /** v40: when it ended (cancelled or expired): read-only for 30 days from then; null while it runs. */
  endedAt: ms('ended_at'),
  createdAt: ms('created_at').notNull(),
  updatedAt: ms('updated_at').notNull(),
})

/** v43: the membership website's calls and what was answered (services/website-calls.ts, step 40c). Kept 30 days. Not synced. */
export const websiteCalls = pgTable('website_calls', {
  id: text('id').primaryKey(),
  /** The latest time, when the same call came more than once. */
  at: ms('at').notNull(),
  /** test | signup | change | read | link | other */
  kind: text('kind').notNull(),
  /** The HTTP status it was answered with. */
  status: integer('status').notNull(),
  /** Why it was refused. */
  reason: text('reason'),
  /** The website's own id for the membership (only from a call signed right). */
  externalId: text('external_id'),
  /** The plan and status it sent. */
  said: text('said'),
  times: integer('times').notNull(),
})

/** v41: each membership notice sent, once per space (services/notices.ts, step 31c). Not synced. */
export const membershipNotices = pgTable(
  'membership_notices',
  {
    workspaceId: text('workspace_id').notNull(),
    /** What and which time: 'trial-ai:<trial start>', 'ended:<ended at>' … */
    key: text('key').notNull(),
    sentAt: ms('sent_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.workspaceId, t.key] })],
)

/** v16: the security audit log (services/audit.ts). Not synced. */
export const auditLog = pgTable('audit_log', {
  id: text('id').primaryKey(),
  at: ms('at').notNull(),
  kind: text('kind').notNull(),
  actorId: text('actor_id'),
  actorEmail: text('actor_email'),
  workspaceId: text('workspace_id'),
  /** Who or what it was done to: a user id, a job id; `target` says it in words (an email, a name). */
  targetId: text('target_id'),
  target: text('target'),
  ip: text('ip'),
  userAgent: text('user_agent'),
  requestId: text('request_id'),
  data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
})

/** v16: open editor tabs per project (services/presence.ts); a row not seen for PRESENCE_TTL_MS is gone. Not synced. */
export const presenceRows = pgTable(
  'presence',
  {
    projectId: text('project_id').notNull(),
    userId: text('user_id').notNull(),
    client: text('client').notNull(),
    workspaceId: text('workspace_id').notNull(),
    name: text('name').notNull(),
    color: text('color').notNull(),
    role: text('role').notNull(),
    since: ms('since').notNull(),
    seen: ms('seen').notNull(),
  },
  (t) => [primaryKey({ columns: [t.projectId, t.userId, t.client] })],
)

/**
 * v17: a resumable multipart upload in progress (P-5): which storage upload holds the clip's parts, and how the file
 * is cut into them. Kept until the upload completes or is given up on. Cloud-side only (never synced).
 */
export const uploadSessions = pgTable('upload_sessions', {
  assetId: text('asset_id').primaryKey(),
  key: text('key').notNull(),
  uploadId: text('upload_id').notNull(),
  partSize: doublePrecision('part_size').notNull(),
  size: doublePrecision('size').notNull(),
  createdAt: ms('created_at').notNull(),
  updatedAt: ms('updated_at').notNull(),
})

/** v19: a space's stored AI key lent to another space: a pointer, never a copy. One source per space and provider. */
export const aiKeyShares = pgTable(
  'ai_key_shares',
  {
    toWorkspaceId: text('to_workspace_id').notNull(),
    provider: text('provider').notNull(),
    fromWorkspaceId: text('from_workspace_id').notNull(),
    createdBy: text('created_by'),
    createdAt: ms('created_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.toWorkspaceId, t.provider] })],
)

/** v36: one way the app broke in people's browsers (core/crash.ts, services/crashes.ts). */
export const crashGroups = pgTable('crash_groups', {
  id: text('id').primaryKey(),
  kind: text('kind').notNull(),
  name: text('name').notNull(),
  message: text('message').notNull(),
  place: text('place'),
  trail: jsonb('trail').$type<string[]>().notNull(),
  pages: jsonb('pages').$type<string[]>().notNull(),
  browsers: jsonb('browsers').$type<string[]>().notNull(),
  /** The newest version it was seen in: the live one, once it has been seen there. */
  build: text('build').notNull(),
  times: integer('times').notNull(),
  firstAt: ms('first_at').notNull(),
  lastAt: ms('last_at').notNull(),
  fixedAt: ms('fixed_at'),
})

/** v36: who met a crash, as a keyed hash: enough to count people, not to name them. */
export const crashPeople = pgTable(
  'crash_people',
  { crashId: text('crash_id').notNull(), person: text('person').notNull() },
  (t) => [primaryKey({ columns: [t.crashId, t.person] })],
)

/** v44: a problem a member reported (roadmap step 42; core/problem.ts, services/problems.ts). Goes with their account. Not synced. */
export const problemReports = pgTable('problem_reports', {
  id: text('id').primaryKey(),
  at: ms('at').notNull(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  workspaceId: text('workspace_id'),
  space: text('space'),
  text: text('text').notNull(),
  page: text('page').notNull(),
  version: text('version').notNull(),
  app: text('app').notNull(),
  browser: text('browser').notNull(),
  jobId: text('job_id'),
  jobWhat: text('job_what'),
  jobError: text('job_error'),
  /** The project they let an operator open, and until when (null: none, or ended by the answer). */
  projectId: text('project_id'),
  openUntil: ms('open_until'),
  emailed: boolean('emailed').notNull(),
  answeredAt: ms('answered_at'),
})

/** v39: the nightly rehearsal (roadmap step 26, core/rehearsal.ts): a night's steps, checks, cost and scores. */
export const rehearsalNights = pgTable('rehearsal_nights', {
  id: text('id').primaryKey(),
  day: text('day').notNull().unique(),
  status: text('status').notNull(),
  reason: text('reason'),
  steps: jsonb('steps').$type<unknown[]>().notNull(),
  /** v42 (step 32): the night's turns and steps (core RehearsalPlan). */
  plan: jsonb('plan').$type<Record<string, unknown> | null>(),
  score: jsonb('score').$type<Record<string, unknown> | null>(),
  usd: doublePrecision('usd').notNull(),
  startedBy: text('started_by'),
  startedAt: ms('started_at').notNull(),
  finishedAt: ms('finished_at'),
})

export const schema = { problemReports, rehearsalNights, crashGroups, crashPeople, users, sessions, workspaces, memberships, invites, projects, assets, jobs, exportsTable, shareLinks, shareDecisions, comments, activity, brandKits, voiceProfiles, tombstones, devices, workspaceAiSettings, aiKeys, aiKeyShares, userPreferences, projectVersions, idempotencyKeys, rateWindows, usageDaily, workspaceUsageSettings, extraBrandKits, brandFonts, spaceSettings, spaceRules, spaceNames, spaceGraphics, spaceCorrections, memberSettings, authTokens, syncHorizon, auditLog, presenceRows, uploadSessions }
