// Runtime configuration from environment variables (documented in the root .env.example).
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/** apps/server in the repo; the packaged desktop app sets PS_SERVER_ROOT to its bundled server folder. */
export const SERVER_ROOT = process.env.PS_SERVER_ROOT ? path.resolve(process.env.PS_SERVER_ROOT) : path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const REPO_ROOT = path.resolve(SERVER_ROOT, '..', '..')

const PRODUCER_APP = path.join(os.homedir(), 'AppData', 'Local', 'Programs', 'Producer', 'resources', 'app', 'resources')

function firstExisting(paths: string[]): string | undefined {
  for (const p of paths) if (p && fs.existsSync(p)) return p
  return undefined
}

export type Role = 'all' | 'api' | 'worker'

export type Mode = 'cloud' | 'desktop'

export interface Config {
  /** cloud = hosted multi-user; desktop = bundled in the Electron app for one local user. */
  mode: Mode
  aiProvider: 'anthropic-api' | 'claude-cli' | 'none'
  /**
   * The server's shared OpenRouter key (OPENROUTER_API_KEY, cloud): used by a space that picks OpenRouter without a
   * key of its own, and by every space when the operator makes OpenRouter the server's AI. Members only, like the
   * server's Claude. Never logged or sent anywhere but OpenRouter.
   */
  openrouterKey?: string
  version: string
  port: number
  role: Role
  production: boolean
  dataDir: string
  databaseUrl?: string
  /** PGlite data dir (dev). 'memory://' for tests. */
  pgliteDir: string
  publicUrl?: string
  /** The token OpenAI gives to prove this site is ours before its app directory lists it (public: it is served to anyone). */
  openaiAppsChallenge?: string
  maxUploadBytes: number
  /** Days trashed media is kept before it is removed for good (0 = until the trash is emptied). */
  mediaTrashDays: number
  /** Days exports are kept (0 = forever); one that a working share link shows is kept while the link works. */
  exportRetentionDays: number
  workerConcurrency: number
  /** Slots only quick jobs (processing, voiceovers, transcription) may use, on top of workerConcurrency. */
  quickJobConcurrency: number
  /** How long one job may run before it's stopped with a reason, by kind of work; and how long it may go without progress. */
  jobLimits: { renderMs: number; processingMs: number; voiceMs: number; stallMs: number }
  s3?: { bucket: string; endpoint?: string; region: string; accessKeyId?: string; secretAccessKey?: string; forcePathStyle: boolean }
  ffmpegPath: string
  ffprobePath: string
  whisperCli?: string
  whisperModel?: string
  /** A multilingual model beside an English-only WHISPER_MODEL (step 11b): other languages, and telling which is spoken. */
  whisperModelMulti?: string
  whisperThreads: number
  /** Parts of a long recording heard at once (ai/hearParts.ts); 0: as many as the cores allow. */
  whisperParts: number
  kokoroCache?: string
  /** The picture model's folder (step 17: searching what footage shows); without it only words and names are searched. */
  lookModelDir?: string
  lookThreads: number
  producerSkillDir: string
  webDist: string
  chromePath?: string
  /** The Chrome members' websites are opened in: a current one (media/lockedChrome.ts); without it, the exports'. */
  webChromePath?: string
  /** Linux: the user with no rights that Chrome runs as for websites and AI drawings (0: this process's own). */
  browserUid: number
  hyperframesProtocolTimeout?: string
  /** Proxies in front of the server that append to X-Forwarded-For (Railway: 1). The client is that many hops from the end. */
  trustProxyHops: number
  /** Pexels API key (stock footage search for videos made without recordings); unset = no stock footage. */
  pexelsApiKey?: string
  /** Pixabay API key (more stock clips and photos, free at pixabay.com/api/docs); unset = Pixabay isn't searched. */
  pixabayApiKey?: string
  /** Search the keyless free libraries (Wikimedia Commons, Openverse) and Iconify's illustrations; FREE_MEDIA=off turns them off. */
  freeMedia: boolean
  /**
   * Background removal (E-21): a command run on the server with {in} and {out} in its arguments (a clip's file, and a
   * folder it fills with an alpha WebM `out.webm` or PNG frames). Unset = the tool is off.
   */
  bgRemovalCmd?: string
  /** An RNNoise model file (.rnnn) for ffmpeg's arnndn voice denoiser; unset = afftdn only. */
  denoiseModel?: string
  /** Operators (P-10): accounts with these emails get the Operator page (cloud only; empty = nobody). */
  operatorEmails: string[]
  /** Where mail for the operators goes (OPERATOR_MAIL_TO), e.g. a shared mailbox; it gives no access. Empty = operatorEmails. */
  operatorMailTo: string[]
  /** The bearer token GET /api/metrics asks for (P-7); unset = the endpoint is off. */
  metricsToken?: string
  /**
   * The secret a membership website signs its provisioning calls with (/api/provision, HMAC-SHA256; docs/integrations/
   * meyousocial.md). At least 32 characters; unset or shorter = provisioning is off.
   */
  provisionSecret?: string
  /** Where a space's owner gets or manages a membership (the website); shown on the Members page. */
  membershipUrl: string
  /**
   * How much of the server's AI one membership's free trial may use, in US dollars (TRIAL_AI_USD, default 10; roadmap step
   * 29). After the trial, members use their own AI keys. 0 = no limit.
   */
  trialAiUsd: number
  /** How many free trials have the server's AI at once (TRIAL_PLACES, default 5; step 40): the next ones wait. 0 = no limit. */
  trialPlaces: number
  /**
   * Who may make an account in the app (APP_SIGNUP). 'website' (the owner, 28 Nov 2026: "Send them to
   * meyousocial.com"): the sign-up page sends people to MEMBERSHIP_URL and only an invited address can make an account
   * here, so a space's owner can still bring in their team; the website makes members' accounts (/api/provision).
   * 'open': anyone signs up in the app. Default: 'website' on the hosted production server, 'open' elsewhere.
   */
  appSignup: 'open' | 'website'
  /**
   * The nightly rehearsal (roadmap step 26, rehearsal/): cloud only. REHEARSAL=off switches it off;
   * REHEARSAL_HOUR_UTC is when it may start (it waits until no member's job is running); REHEARSAL_MONTHLY_USD is
   * the most its AI may cost in a month on the server's key (default $20, the owner's choice on 16 Dec 2026).
   */
  rehearsal: { on: boolean; hourUtc: number; monthlyUsd: number }
  /** The demo videos (roadmap step 38, demos/): the most their AI may cost in a month on the server's key
   * (DEMOS_MONTHLY_USD, default $10; all five cost about $4). */
  demosMonthlyUsd: number
  /**
   * Backups (roadmap step 37, services/backups.ts): cloud on Postgres only. BACKUPS=off switches them off;
   * BACKUP_HOUR_UTC is when the night's copy is made. BACKUP_S3_* is the second place they are kept (any S3-compatible
   * store, another provider than S3_* is best); until it is set they go to the server's own storage under backups/.
   */
  backups: { on: boolean; hourUtc: number; s3?: { bucket: string; endpoint?: string; region: string; accessKeyId?: string; secretAccessKey?: string; forcePathStyle: boolean } }
  /** The janitor (P-11): days finished jobs, tombstones and audit entries are kept (0 = forever). */
  retention: { jobDays: number; tombstoneDays: number; auditDays: number }
  /**
   * Worker health (P-9): a queued job waiting longer than `maxLagMs` while this worker has a free slot, or a claim loop
   * quiet for 2 minutes, reports unhealthy; with `stuckExitMs` (0 = off) a worker unhealthy that long exits so the
   * platform restarts it.
   */
  workerHealth: { maxLagMs: number; stuckExitMs: number }
  /** Hardware video encoding for proxies and export sources (P-18): off (the default), auto (probed at first use), or an encoder name. */
  hwEncode: string
  /** Where the renderer keeps the frames it extracted, between exports (on the data volume, not the container's disk). */
  renderCacheDir: string
  /** Outgoing mail through Resend's HTTP API (Railway blocks SMTP). Unset = no mail: the app shows links instead. */
  /** replyTo (MAIL_REPLY_TO): where a member's reply goes when the sender's address has no mailbox; unset = the sender. */
  mail?: { resendApiKey: string; from: string; replyTo?: string }
  /** Abuse brakes and quotas (cloud). Counted in Postgres, so they hold across replicas; 0 turns one off. */
  limits: {
    /** AI requests in one workspace per day; AI tokens (in + out) per workspace and per user per calendar month (UTC). */
    aiPerDayPerWorkspace: number
    aiTokensPerMonthPerWorkspace: number
    aiTokensPerMonthPerUser: number
    /** Minutes of job run time one workspace may use per calendar month (UTC). */
    jobMinutesPerMonthPerWorkspace: number
    /** Bytes of files one workspace may store. */
    storageBytesPerWorkspace: number
    /** AI writing calls (write, assistant, produce script) per user per day, and per minute. */
    aiPerDay: number
    aiPerMinute: number
    /** Sign-ups per client IP per hour, and across the server per hour. */
    signupsPerHourPerIp: number
    signupsPerHour: number
    /** Device tokens a user can create per hour. */
    devicesPerHour: number
    /** Calls one agent key may make per minute (step 13). */
    agentPerMinute: number
    /** Exports, voiceovers, transcriptions and Producer AI runs waiting or running in one workspace. */
    queuedJobsPerWorkspace: number
  }
}

/** A whole number from the environment; refuses to start on anything else (a typo must not silently mean "no limit"). */
function envInt(env: NodeJS.ProcessEnv, name: string, fallback: number, min = 0): number {
  const raw = env[name]
  if (raw === undefined || raw.trim() === '') return fallback
  const n = Number(raw.trim())
  if (!Number.isInteger(n) || n < min) throw new Error(`${name} must be a whole number of at least ${min} (got "${raw}")`)
  return n
}

/** Addresses separated by commas or spaces, in lower case. */
const emailList = (raw: string | undefined): string[] =>
  (raw ?? '')
    .split(/[,\s]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)

// Loaded without waiting: a file that waits while it loads makes everything importing it wait too, and in the packaged
// app's one-file engine two such files that import each other wait for each other for ever (desktop 0.12.1's first build).
const req = createRequire(import.meta.url)
let ffmpegStatic: string | undefined
let ffprobeStatic: string | undefined
try {
  ffmpegStatic = req('ffmpeg-static') as string
} catch {
  /* optional */
}
try {
  ffprobeStatic = (req('ffprobe-static') as { path: string }).path
} catch {
  /* optional */
}

function findChrome(): string | undefined {
  const base = path.join(os.homedir(), '.cache', 'hyperframes', 'chrome')
  if (!fs.existsSync(base)) return undefined
  const stack = [base]
  let depth = 0
  while (stack.length && depth < 2000) {
    const dir = stack.pop()!
    depth++
    let entries: fs.Dirent[] = []
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const e of entries) {
      const p = path.join(dir, e.name)
      if (e.isDirectory()) stack.push(p)
      else if (/^chrome-headless-shell(\.exe)?$/.test(e.name)) return p
    }
  }
  return undefined
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const production = env.NODE_ENV === 'production'
  const dataDir = path.resolve(env.DATA_DIR ?? path.join(SERVER_ROOT, '.data'))
  const whisperDir = path.join(PRODUCER_APP, 'offline', 'tools', 'whisper')
  const whisperCli =
    env.WHISPER_CLI ||
    firstExisting([path.join(whisperDir, 'Release', 'whisper-cli.exe'), path.join(whisperDir, 'Release', 'main.exe'), '/usr/local/bin/whisper-cli'])
  const whisperModel = env.WHISPER_MODEL || firstExisting([path.join(whisperDir, 'ggml-small.en.bin'), '/opt/whisper/ggml-small.en.bin'])
  const whisperModelMulti = env.WHISPER_MODEL_MULTI || firstExisting([path.join(whisperDir, 'ggml-small-q5_1.bin'), '/opt/whisper/ggml-small-q5_1.bin'])
  const producerModels = path.join(PRODUCER_APP, 'offline', 'models')
  const kokoroCache =
    env.KOKORO_CACHE || (fs.existsSync(path.join(producerModels, 'onnx-community', 'Kokoro-82M-v1.0-ONNX')) ? producerModels : path.join(dataDir, 'models'))
  const s3 = env.S3_BUCKET
    ? {
        bucket: env.S3_BUCKET,
        endpoint: env.S3_ENDPOINT || undefined,
        region: env.S3_REGION || 'auto',
        accessKeyId: env.S3_ACCESS_KEY_ID || undefined,
        secretAccessKey: env.S3_SECRET_ACCESS_KEY || undefined,
        forcePathStyle: /^(1|true|yes)$/i.test(env.S3_FORCE_PATH_STYLE ?? ''),
      }
    : undefined
  const mode: Mode = env.MODE === 'desktop' ? 'desktop' : 'cloud'
  const aiProvider = (['anthropic-api', 'claude-cli', 'none'].includes(env.AI_PROVIDER ?? '') ? env.AI_PROVIDER : mode === 'desktop' ? 'claude-cli' : 'anthropic-api') as Config['aiProvider']
  let version = '0.0.0'
  try {
    version = (JSON.parse(fs.readFileSync(path.join(SERVER_ROOT, 'package.json'), 'utf8')) as { version: string }).version
  } catch {
    /* keep default */
  }
  return {
    mode,
    aiProvider,
    openrouterKey: (mode === 'cloud' && env.OPENROUTER_API_KEY?.trim()) || undefined,
    version,
    port: Number(env.PORT ?? 8787),
    role: (['all', 'api', 'worker'].includes(env.ROLE ?? '') ? env.ROLE : 'all') as Role,
    production,
    dataDir,
    databaseUrl: env.DATABASE_URL || undefined,
    pgliteDir: env.PGLITE_DIR ?? path.join(dataDir, 'pg'),
    publicUrl: env.PUBLIC_URL || undefined,
    openaiAppsChallenge: env.OPENAI_APPS_CHALLENGE?.trim() || undefined,
    maxUploadBytes: envInt(env, 'MAX_UPLOAD_MB', 4096, 1) * 1024 * 1024,
    mediaTrashDays: envInt(env, 'MEDIA_TRASH_DAYS', 30),
    exportRetentionDays: envInt(env, 'EXPORT_RETENTION_DAYS', 0),
    workerConcurrency: envInt(env, 'WORKER_CONCURRENCY', 2, 1),
    quickJobConcurrency: envInt(env, 'QUICK_JOB_CONCURRENCY', 1),
    jobLimits: {
      renderMs: envInt(env, 'JOB_MAX_MINUTES_RENDER', 180, 1) * 60_000,
      processingMs: envInt(env, 'JOB_MAX_MINUTES_PROCESSING', 120, 1) * 60_000,
      voiceMs: envInt(env, 'JOB_MAX_MINUTES_VOICE', 30, 1) * 60_000,
      stallMs: envInt(env, 'JOB_STALL_MINUTES', 20, 1) * 60_000,
    },
    s3,
    ffmpegPath: env.FFMPEG_PATH || ffmpegStatic || 'ffmpeg',
    ffprobePath: env.FFPROBE_PATH || ffprobeStatic || 'ffprobe',
    whisperCli,
    whisperModel,
    whisperModelMulti,
    // two on a server: more wait for one another when the machine it shares is busy (ai/hearParts.ts)
    whisperThreads: Number(env.WHISPER_THREADS ?? (mode === 'desktop' ? Math.max(2, Math.min(4, os.cpus().length - 1)) : 2)),
    whisperParts: envInt(env, 'WHISPER_PARTS', 0),
    kokoroCache,
    lookModelDir: env.LOOK_MODEL_DIR || firstExisting(['/opt/look/vision.onnx', path.join(dataDir, 'models', 'look', 'vision.onnx')])?.replace(/[\\/]vision\.onnx$/, ''),
    // a clip is looked through behind everything else: half the cores at most, two at the most
    lookThreads: envInt(env, 'LOOK_THREADS', Math.max(1, Math.min(2, Math.floor(os.cpus().length / 2))), 1),
    // the user's installed skill wins; apps/server/skill is a vendored snapshot (looks + house rules) for deploys
    producerSkillDir:
      env.PRODUCER_SKILL_DIR ||
      (fs.existsSync(path.join(os.homedir(), '.claude', 'skills', 'producer-pipeline', 'SKILL.md')) ? path.join(os.homedir(), '.claude', 'skills', 'producer-pipeline') : path.join(SERVER_ROOT, 'skill')),
    webDist: env.WEB_DIST || path.join(REPO_ROOT, 'apps', 'web', 'dist'),
    chromePath: env.CHROME_PATH || findChrome(),
    webChromePath: env.WEB_CHROME_PATH || env.CHROME_PATH || findChrome(),
    browserUid: envInt(env, 'BROWSER_UID', 0),
    hyperframesProtocolTimeout: env.HYPERFRAMES_PROTOCOL_TIMEOUT || undefined,
    trustProxyHops: envInt(env, 'TRUST_PROXY_HOPS', production ? 1 : 0),
    pexelsApiKey: env.PEXELS_API_KEY?.trim() || undefined,
    pixabayApiKey: env.PIXABAY_API_KEY?.trim() || undefined,
    freeMedia: !/^(0|off|false|no)$/i.test(env.FREE_MEDIA?.trim() ?? ''),
    bgRemovalCmd: env.BG_REMOVAL_CMD?.trim() || undefined,
    denoiseModel: env.DENOISE_MODEL?.trim() || undefined,
    operatorEmails: mode === 'cloud' ? emailList(env.OPERATOR_EMAILS) : [],
    operatorMailTo: mode === 'cloud' ? emailList(env.OPERATOR_MAIL_TO) : [],
    metricsToken: env.METRICS_TOKEN?.trim() || undefined,
    provisionSecret: (env.PROVISION_SECRET?.trim().length ?? 0) >= 32 ? env.PROVISION_SECRET!.trim() : undefined,
    membershipUrl: env.MEMBERSHIP_URL?.trim() || 'https://www.meyousocial.com/',
    trialAiUsd: env.TRIAL_AI_USD?.trim() ? Math.max(0, Number(env.TRIAL_AI_USD) || 0) : 10,
    trialPlaces: envInt(env, 'TRIAL_PLACES', 5),
    appSignup: env.APP_SIGNUP === 'open' || env.APP_SIGNUP === 'website' ? env.APP_SIGNUP : mode === 'cloud' && production ? 'website' : 'open',
    rehearsal: {
      on: mode === 'cloud' && !/^(0|off|false|no)$/i.test(env.REHEARSAL?.trim() ?? ''),
      hourUtc: Math.min(23, envInt(env, 'REHEARSAL_HOUR_UTC', 8)),
      monthlyUsd: env.REHEARSAL_MONTHLY_USD?.trim() ? Math.max(0, Number(env.REHEARSAL_MONTHLY_USD.trim()) || 0) : 20,
    },
    demosMonthlyUsd: env.DEMOS_MONTHLY_USD?.trim() ? Math.max(0, Number(env.DEMOS_MONTHLY_USD.trim()) || 0) : 10,
    backups: {
      on: mode === 'cloud' && !/^(0|off|false|no)$/i.test(env.BACKUPS?.trim() ?? ''),
      hourUtc: Math.min(23, envInt(env, 'BACKUP_HOUR_UTC', 7)),
      ...(env.BACKUP_S3_BUCKET?.trim()
        ? {
            s3: {
              bucket: env.BACKUP_S3_BUCKET.trim(),
              endpoint: env.BACKUP_S3_ENDPOINT?.trim() || undefined,
              region: env.BACKUP_S3_REGION?.trim() || 'auto',
              accessKeyId: env.BACKUP_S3_ACCESS_KEY_ID?.trim() || undefined,
              secretAccessKey: env.BACKUP_S3_SECRET_ACCESS_KEY?.trim() || undefined,
              forcePathStyle: /^(1|true|yes)$/i.test(env.BACKUP_S3_FORCE_PATH_STYLE ?? ''),
            },
          }
        : {}),
    },
    retention: {
      jobDays: envInt(env, 'JOB_RETENTION_DAYS', 30),
      tombstoneDays: envInt(env, 'TOMBSTONE_RETENTION_DAYS', 90),
      auditDays: envInt(env, 'AUDIT_RETENTION_DAYS', 365),
    },
    workerHealth: {
      maxLagMs: envInt(env, 'WORKER_MAX_LAG_MINUTES', 15, 1) * 60_000,
      stuckExitMs: envInt(env, 'WORKER_STUCK_EXIT_MINUTES', 0) * 60_000,
    },
    hwEncode: env.HW_ENCODE?.trim() || 'off',
    renderCacheDir: env.RENDER_CACHE_DIR?.trim() || path.join(dataDir, 'cache', 'render-frames'),
    // both are needed (Resend only sends from a verified domain); the desktop app never sends mail
    mail:
      mode === 'cloud' && env.RESEND_API_KEY?.trim() && env.MAIL_FROM?.trim()
        ? { resendApiKey: env.RESEND_API_KEY.trim(), from: env.MAIL_FROM.trim(), ...(env.MAIL_REPLY_TO?.trim() ? { replyTo: env.MAIL_REPLY_TO.trim() } : {}) }
        : undefined,
    limits: {
      aiPerDay: envInt(env, 'AI_CALLS_PER_DAY', 200),
      aiPerMinute: envInt(env, 'AI_CALLS_PER_MINUTE', 20),
      signupsPerHourPerIp: envInt(env, 'SIGNUPS_PER_HOUR_PER_IP', 20),
      signupsPerHour: envInt(env, 'SIGNUPS_PER_HOUR', 200),
      devicesPerHour: envInt(env, 'DEVICES_PER_HOUR', 20),
      agentPerMinute: envInt(env, 'AGENT_CALLS_PER_MINUTE', 120),
      queuedJobsPerWorkspace: envInt(env, 'QUEUED_JOBS_PER_WORKSPACE', 10),
      aiPerDayPerWorkspace: envInt(env, 'AI_CALLS_PER_DAY_PER_WORKSPACE', 0),
      aiTokensPerMonthPerWorkspace: envInt(env, 'AI_TOKENS_PER_MONTH_PER_WORKSPACE', 0),
      aiTokensPerMonthPerUser: envInt(env, 'AI_TOKENS_PER_MONTH_PER_USER', 0),
      jobMinutesPerMonthPerWorkspace: envInt(env, 'JOB_MINUTES_PER_MONTH_PER_WORKSPACE', 0),
      storageBytesPerWorkspace: envInt(env, 'STORAGE_GB_PER_WORKSPACE', 0) * 1024 ** 3,
    },
  }
}
