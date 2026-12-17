// Publish through Publisher (roadmap step 12): a finished export goes to MeYouSocial Publisher as a social post that
// waits for a person's approval there. Publisher fetches the video itself, from a signed link to this server that
// lasts an hour, and a second send of the same export answers with the post already made (`externalId`). Pure: the
// server's job (apps/server/src/publisher.ts) and the web's Ready to post use these.
import type { PostPlatform, PostWords } from './postWords'
import { POST_PLATFORMS } from './postWords'
import type { PostResults } from './results'

/** What an export became in Publisher (exports.published, v29). */
export interface ExportPublished {
  postId: string
  /** The post on Publisher's Approvals. */
  url: string
  at: number
  by: string
  /** Publisher already had it: this export was sent before. */
  existing?: boolean
}

/** A space's connection to Publisher, as people see it: never the token itself. */
export interface PublisherLinkView {
  url: string
  /** The token's first characters, to tell tokens apart. */
  tokenHint: string
  checkedAt?: number
  /** Why the last check failed; absent when it worked or never ran. */
  checkError?: string
  /** What the last good check said. */
  workspace?: string
  accounts?: number
}

/** Ready to post's Send to Publisher: whether the space is connected, why this export can't go, what it became. */
export interface PublisherSendView {
  connected: boolean
  problem: string | null
  published: ExportPublished | null
  /** How the post did, once Publisher has said (step 19). */
  results?: PostResults
}

/**
 * What is coming up in Publisher (roadmap step 24c): the Exports page shows this instead of a made-up calendar.
 * `GET /api/v1/social-posts/queue` there (a read token reads it; a write token too).
 */
export interface PublisherQueueItem {
  id: string
  /** When it goes, ms; null for a post that waits for approval with no time yet. */
  at: number | null
  words: string
  networks: string[]
  state: 'scheduled' | 'waiting' | 'changes'
  /** The export it came from, when it came from Producer (`producer:<exportId>[:pictures:<setId>]`). */
  exportId: string | null
  url: string
}

export type PublisherQueue =
  | { connected: false }
  | { connected: true; error: string }
  | { connected: true; days: number; timeZone: string; calendar: string; scheduled: PublisherQueueItem[]; waiting: PublisherQueueItem[]; at: number }

/** Publisher's queue made safe: known states, https links on Publisher's own address, short words. Null when it isn't one. */
export function readPublisherQueue(raw: unknown, origin: string): Omit<Extract<PublisherQueue, { days: number }>, 'connected' | 'at'> | null {
  const q = raw as Record<string, unknown> | null
  if (!q || typeof q !== 'object' || !Array.isArray(q.scheduled) || !Array.isArray(q.waiting)) return null
  const link = (v: unknown) => {
    if (typeof v !== 'string') return null
    try {
      const u = new URL(v)
      return u.origin === origin ? u.href : null
    } catch {
      return null
    }
  }
  const item = (v: unknown): PublisherQueueItem | null => {
    const p = v as Record<string, unknown> | null
    if (!p || typeof p !== 'object' || typeof p.id !== 'string' || !p.id) return null
    const state = (['scheduled', 'waiting', 'changes'] as const).find((s) => s === p.state)
    const url = link(p.url)
    if (!state || !url) return null
    const at = typeof p.at === 'string' && Number.isFinite(Date.parse(p.at)) ? Date.parse(p.at) : null
    if (state === 'scheduled' && at === null) return null
    const from = typeof p.fromProducer === 'string' ? /^producer:([A-Za-z0-9_-]{1,80})(?::|$)/.exec(p.fromProducer) : null
    return {
      id: p.id.slice(0, 100),
      at,
      words: typeof p.words === 'string' ? p.words.replace(/\s+/g, ' ').trim().slice(0, 200) : '',
      networks: Array.isArray(p.networks) ? p.networks.filter((n): n is string => typeof n === 'string' && /^[a-z0-9]{1,30}$/.test(n)).slice(0, 20) : [],
      state,
      exportId: from ? from[1] : null,
      url,
    }
  }
  const list = (a: unknown[], max: number) => a.map(item).filter((x): x is PublisherQueueItem => !!x).slice(0, max)
  const days = typeof q.days === 'number' && Number.isInteger(q.days) && q.days > 0 ? Math.min(q.days, 60) : 14
  return {
    days,
    timeZone: typeof q.timeZone === 'string' && /^[A-Za-z_]+(\/[A-Za-z0-9_+-]+)*$/.test(q.timeZone) ? q.timeZone : 'UTC',
    calendar: link(q.calendar) ?? `${origin}/social/calendar`,
    scheduled: list(q.scheduled, 60).sort((a, b) => (a.at ?? 0) - (b.at ?? 0)),
    waiting: list(q.waiting, 20),
  }
}

/** Tokens Publisher makes (Settings → API tokens) start with this. */
export const PUBLISHER_TOKEN_PREFIX = 'mys_'

/** How long the link Publisher fetches the video from lasts. */
export const PUBLISHER_LINK_SECONDS = 3600

/** The biggest video Publisher takes (its VIDEO_BYTES: 60 MB, the most any upload there may be). */
export const PUBLISHER_MAX_BYTES = 60 * 1024 * 1024

/** Publisher's address as typed, made an origin (https, no path), or why it can't be one. */
export function publisherOrigin(raw: string): { origin: string } | { error: string } {
  const text = String(raw ?? '').trim()
  if (!text) return { error: 'Type Publisher’s address, e.g. https://myspublisher.app.' }
  let u: URL
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`)
  } catch {
    return { error: 'That isn’t a web address.' }
  }
  if (u.protocol !== 'https:') return { error: 'Publisher’s address has to start with https://.' }
  if (u.username || u.password) return { error: 'The address can’t carry a user name or password.' }
  if (!u.hostname.includes('.')) return { error: 'That isn’t a public web address.' }
  return { origin: u.origin }
}

/** Null when the token looks like one Publisher makes; else what's wrong, said so it can be fixed. */
export function publisherTokenProblem(raw: string): string | null {
  const t = String(raw ?? '').trim()
  if (!t) return 'Paste a token from Publisher’s Settings → API tokens.'
  if (!t.startsWith(PUBLISHER_TOKEN_PREFIX)) return `Publisher’s tokens start with ${PUBLISHER_TOKEN_PREFIX} — that one doesn’t.`
  if (/\s/.test(t) || t.length < 20) return 'That doesn’t look like a whole token. Copy it again from Publisher.'
  return null
}

/** The token's hint: its prefix and six characters, never more. */
export const tokenHint = (raw: string) => `${raw.trim().slice(0, PUBLISHER_TOKEN_PREFIX.length + 6)}…`

/** The post's words: the description, then the hashtags not already in it. */
export function publisherText(post: Pick<PostWords, 'description' | 'hashtags'>): string {
  const description = post.description.trim()
  const have = new Set((description.match(/#[\p{L}\p{N}_]+/gu) ?? []).map((h) => h.slice(1).toLowerCase()))
  const tags = post.hashtags.map((h) => h.replace(/^#/, '').trim()).filter((h) => h && !have.has(h.toLowerCase()))
  return [description, tags.map((h) => `#${h}`).join(' ')].filter(Boolean).join('\n\n')
}

/** What is sent to Publisher's POST /api/v1/social-posts for one export. */
export function publisherBody(ex: { id: string; name: string }, post: PostWords | null | undefined, videoUrl: string) {
  const captions: Partial<Record<PostPlatform, string>> = {}
  for (const p of POST_PLATFORMS) if (post?.captions?.[p]?.trim()) captions[p] = post.captions[p].trim()
  const title = post?.titles?.[0]?.text?.trim() || ex.name
  const text = post ? publisherText(post) : ''
  return { externalId: `producer:${ex.id}`, title, text: text || title, captions, videoUrl }
}

/** Why an export can't go yet, or null: Ready to post's button says this instead of sending. */
export function sendProblem(ex: { format: string; sizeBytes: number; post?: PostWords | null }): string | null {
  if (!/^(mp4|webm)$/i.test(ex.format)) return 'Publisher takes MP4 or WebM videos. Export as MP4 to send it.'
  if (ex.sizeBytes > PUBLISHER_MAX_BYTES) return `This export is ${Math.ceil(ex.sizeBytes / 1024 / 1024)} MB; Publisher takes up to 60 MB. Export it smaller (a lower resolution) to send it.`
  if (!ex.post) return 'Write the words to post first (Ready to post’s Write them), so the post has its text.'
  return null
}
