// A video by link (roadmap step 33): the address of a file, or a Google Drive or Dropbox share link, becomes a recording
// of the space as if it had been uploaded. The server fetching an address someone gives it is the risk here, so every
// hop goes through media/webGuard.ts: only public addresses, each redirect checked again, and the connection made to the
// very address that was checked. What arrives has to be a video or a sound, whatever it is called: a page, a text file
// or a playlist (which could name other files) is refused before any media tool opens it.
import fs from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { eq } from 'drizzle-orm'
import { ctx } from '../context'
import { assets } from '../db/schema'
import { assetRecord } from '../dto'
import { HttpError } from '../http'
import { limitMessage, stopReason, type JobContext } from '../jobs/worker'
import { assertStorageRoom } from '../limits'
import { failAsset, reopenAsset } from '../services/asset-recovery'
import { createAssetFromFile, extFor, MIME_BY_EXT, tmpDir, uploadMime } from '../services/assets'
import { ffmpeg } from './proc'
import { probe, processAsset, type ProbeResult } from './process'
import { AddressRefused, checkAddress, type GuardOptions } from './webGuard'

export const IMPORT_JOB = 'media.import'

export interface ImportInput {
  workspaceId: string
  /** The link as it was given. */
  url: string
  /** What to call it; left out, the file's own name. */
  name?: string
  /** Kept from the start, so a job run again after a restart makes the same recording and not a second one. */
  assetId: string
}

// ---- what a link is ----

export type LinkFrom = 'drive' | 'dropbox' | 'web'

export interface FileLink {
  from: LinkFrom
  /** Where the file itself is asked for. */
  url: string
}

/** Places a video is watched, not downloaded: their terms don't allow it, and their addresses answer with a page. */
const WATCH_ONLY = /(^|\.)(youtube\.com|youtu\.be|youtube-nocookie\.com|vimeo\.com|tiktok\.com|instagram\.com|facebook\.com|fb\.watch|x\.com|twitter\.com|linkedin\.com|twitch\.tv|loom\.com)$/i

const DRIVE = 'https://drive.usercontent.google.com/download'
const refuse = (why: string) => new HttpError(400, 'invalid', why)

/** What a link points at, read from the address alone. Refuses the ones that can't be a file, saying what to do instead. */
export function fileLink(raw: string): FileLink {
  const text = String(raw ?? '').trim()
  let u: URL
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`)
  } catch {
    throw refuse('That isn’t a web address.')
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw refuse('Only web addresses (http or https) can be brought in.')
  const host = u.hostname.toLowerCase().replace(/\.$/, '')
  if (WATCH_ONLY.test(host)) throw refuse(`${host.replace(/^www\./, '')} is for watching: videos can’t be brought in from there. Use the original file: upload it in Producer, or give a Google Drive or Dropbox link to it.`)

  if (host === 'docs.google.com') throw refuse('That is a Google document, not a video file.')
  if (host === 'drive.google.com' || host === 'drive.usercontent.google.com') {
    if (/\/folders?\//.test(u.pathname)) throw refuse('That is a Google Drive folder. Open the video in it and give the link to that one file.')
    const id = /\/file\/(?:u\/\d+\/)?d\/([\w-]{10,})/.exec(u.pathname)?.[1] ?? u.searchParams.get('id') ?? ''
    if (!/^[\w-]{10,}$/.test(id)) throw refuse('That Google Drive link doesn’t say which file. In Drive, use Share → Copy link on the video.')
    const at = new URL(DRIVE)
    at.searchParams.set('id', id)
    at.searchParams.set('export', 'download')
    // “too big to scan for viruses” is a page with a button; this is what the button sends
    at.searchParams.set('confirm', 't')
    const key = u.searchParams.get('resourcekey')
    if (key) at.searchParams.set('resourcekey', key)
    return { from: 'drive', url: at.href }
  }
  if (host === 'dropbox.com' || host === 'www.dropbox.com') {
    if (/^\/(scl\/fo|sh|home)\b/.test(u.pathname)) throw refuse('That is a Dropbox folder. Open the video in it and give the link to that one file.')
    if (!/^\/(s|scl\/fi)\//.test(u.pathname)) throw refuse('That isn’t a Dropbox link to a file. In Dropbox, use Share → Copy link on the video.')
    u.protocol = 'https:'
    u.searchParams.delete('raw')
    u.searchParams.set('dl', '1')
    return { from: 'dropbox', url: u.href }
  }
  return { from: 'web', url: u.href }
}

/** Where it comes from, in a word or two. */
export const websiteOfLink = (l: FileLink) => (l.from === 'drive' ? 'Google Drive' : l.from === 'dropbox' ? 'Dropbox' : new URL(l.url).hostname)

// ---- fetching it ----

export interface FetchOptions extends GuardOptions {
  maxBytes: number
  signal?: AbortSignal
  /** Bytes so far, and how many there are when the server said. */
  onBytes?: (got: number, of?: number) => void
  /** Before the first byte is kept, with the size when the server said. */
  onSize?: (size: number) => Promise<void>
  /** Nothing arriving for this long ends it. */
  idleMs?: number
}

const REDIRECTS = 8
const IDLE_MS = 60_000
/** A page's worth of an answer that is a page: enough to find Drive's button in. */
const PAGE_MAX = 512 * 1024

const mb = (n: number) => `${Math.round(n / 1024 / 1024)} MB`
const tooBig = (max: number) => new HttpError(413, 'quota', `That file is larger than the ${mb(max)} upload limit.`)

/** Test only: the guard as the tests' own server needs it. */
let testGuard: GuardOptions | undefined
export function setImportGuardForTests(g: GuardOptions | undefined) {
  testGuard = g
}

/** One request, to the address that was checked. */
async function open(url: string, o: FetchOptions): Promise<{ res: http.IncomingMessage; url: URL }> {
  const at = await checkAddress(url, o)
  o.signal?.throwIfAborted()
  const plain = at.url.protocol === 'http:'
  const host = at.url.hostname.replace(/^\[|\]$/g, '')
  return new Promise((resolve, reject) => {
    const req = (plain ? http : https).request(
      {
        host: at.ip,
        port: at.port,
        path: at.url.pathname + at.url.search,
        headers: { host: at.url.host, accept: '*/*', 'accept-encoding': 'identity', 'user-agent': 'ProducerStudio' },
        // the certificate is checked against the name asked for, not the address connected to
        ...(plain || net.isIP(host) ? {} : { servername: host }),
        agent: false,
        signal: o.signal,
      },
      (res) => resolve({ res, url: at.url }),
    )
    req.setTimeout(o.idleMs ?? IDLE_MS, () => req.destroy(new HttpError(400, 'invalid', `${at.url.hostname} stopped answering. Try again in a while.`)))
    req.on('error', (err) => reject(o.signal?.aborted ? (o.signal.reason ?? err) : err instanceof HttpError ? err : refuse(`${at.url.hostname} couldn’t be reached. Check the link, or try again in a while.`)))
    req.end()
  })
}

/** Follows redirects, each one checked like the first. */
async function follow(url: string, o: FetchOptions): Promise<{ res: http.IncomingMessage; url: URL }> {
  let next = url
  for (let n = 0; n <= REDIRECTS; n++) {
    const got = await open(next, o)
    const to = got.res.headers.location
    if (![301, 302, 303, 307, 308].includes(got.res.statusCode ?? 0) || !to) return got
    got.res.destroy()
    try {
      next = new URL(to, got.url).href
    } catch {
      throw refuse(`${got.url.hostname} sent the link somewhere that isn’t an address.`)
    }
  }
  throw refuse('That link keeps sending from one address to another. Give the address of the file itself.')
}

async function page(res: http.IncomingMessage): Promise<string> {
  const parts: Buffer[] = []
  let size = 0
  for await (const d of res) {
    parts.push(d as Buffer)
    size += (d as Buffer).length
    if (size > PAGE_MAX) break
  }
  return Buffer.concat(parts).toString('utf8')
}

const text = (s: string) => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')

/** The address behind the "Download anyway" button of a Drive page, when that is what the page is. */
export function driveButton(html: string): string | undefined {
  const form = /<form\b[^>]*\bid="download-form"[^>]*>([\s\S]*?)<\/form>/i.exec(html)
  const action = form && /\baction="([^"]+)"/i.exec(form[0])?.[1]
  if (!form || !action) return undefined
  let u: URL
  try {
    u = new URL(text(action))
  } catch {
    return undefined
  }
  if (u.protocol !== 'https:' || u.hostname !== 'drive.usercontent.google.com') return undefined
  for (const [tag] of form[1].matchAll(/<input\b[^>]*>/gi)) {
    const name = /\bname="([^"]*)"/i.exec(tag)?.[1]
    if (name) u.searchParams.set(text(name), text(/\bvalue="([^"]*)"/i.exec(tag)?.[1] ?? ''))
  }
  return u.href
}

const SHARE = { drive: 'In Google Drive, press Share and set General access to “Anyone with the link”', dropbox: 'In Dropbox, share the file so that anyone with the link can open it, without a password' }

/** Why a page came back instead of a file. */
function whyPage(from: LinkFrom, at: URL, html: string): HttpError {
  if (from === 'drive') {
    if (/quota exceeded|too many users have viewed or downloaded/i.test(html)) return refuse('Google Drive won’t send this file right now: too many people have downloaded it today. Try again tomorrow, or upload the file in Producer.')
    return refuse(`Google Drive didn’t let this file be downloaded. ${SHARE.drive}, check that downloading isn’t turned off, then try the link again.`)
  }
  if (from === 'dropbox') return refuse(`Dropbox didn’t let this file be downloaded. ${SHARE.dropbox}, then try the link again.`)
  return refuse(`${at.hostname} answered with a web page, not a video file. Give the address of the file itself, or a Google Drive or Dropbox link to it.`)
}

function whyStatus(from: LinkFrom, at: URL, status: number): HttpError {
  if (from !== 'web' && (status === 401 || status === 403 || status === 404)) return refuse(`${from === 'drive' ? 'Google Drive' : 'Dropbox'} says there is no file there that anyone with the link can open. ${SHARE[from]}, then try the link again.`)
  if (status === 404 || status === 410) return refuse(`${at.hostname} has no file at that address any more.`)
  if (status === 401 || status === 403) return refuse(`${at.hostname} asks for a sign-in before it gives that file. Give a link anyone can open, or upload the file in Producer.`)
  if (status === 429 || status === 509) return refuse(`${at.hostname} is turning downloads away right now. Try again in a while, or upload the file in Producer.`)
  return refuse(`${at.hostname} answered with an error (${status}). Try again in a while.`)
}

/** The file's own name: what the server calls it, else the end of the address. Never a path. */
export function fileName(disposition: string | undefined, at: URL): string {
  let name = ''
  const star = /filename\*\s*=\s*(?:utf-8)?'[^']*'([^;]+)/i.exec(disposition ?? '')?.[1]
  if (star)
    try {
      name = decodeURIComponent(star.trim().replace(/^"|"$/g, ''))
    } catch {
      name = ''
    }
  if (!name) {
    const plain = /filename\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;]+))/i.exec(disposition ?? '')
    // headers are read as Latin-1; most servers write UTF-8 into them
    const said = (plain?.[1]?.replace(/\\(.)/g, '$1') ?? plain?.[2] ?? '').trim()
    const utf8 = Buffer.from(said, 'latin1').toString('utf8')
    name = utf8.includes('\uFFFD') ? said : utf8
  }
  if (!name) {
    const last = at.pathname.split('/').pop() ?? ''
    try {
      name = decodeURIComponent(last)
    } catch {
      name = last
    }
  }
  return (name.split(/[\\/]/).pop() ?? '').replace(/\p{Cc}/gu, '').replace(/\s+/g, ' ').trim().slice(0, 200)
}

/** Text and not media: a page, a script, a playlist naming other files. Every video and sound file has other bytes early. */
export function looksLikeText(head: Buffer): boolean {
  if (!head.length) return true
  const bytes = head.subarray(0, 512)
  return !bytes.some((b) => b === 0 || (b < 32 && b !== 9 && b !== 10 && b !== 12 && b !== 13)) && !new TextDecoder().decode(bytes.subarray(0, Math.max(1, bytes.length - 4))).includes('\uFFFD')
}

export interface Fetched {
  file: string
  name: string
  mime: string
  size: number
}

/** Downloads what a link points at into `dir`. Throws a plain HttpError saying what to do when there is no file to have. */
export async function fetchLink(link: FileLink, dir: string, o: FetchOptions): Promise<Fetched> {
  try {
    let got = await follow(link.url, o)
    const type = () => String(got.res.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase()
    const isPage = () => type() === 'text/html' || type() === 'application/xhtml+xml'
    const ok = () => (got.res.statusCode ?? 0) >= 200 && (got.res.statusCode ?? 0) < 300
    if (link.from === 'drive' && ok() && isPage()) {
      const html = await page(got.res)
      const button = driveButton(html)
      if (!button) throw whyPage(link.from, got.url, html)
      got = await follow(button, o)
    }
    if (!ok()) {
      got.res.destroy()
      throw whyStatus(link.from, got.url, got.res.statusCode ?? 0)
    }
    if (isPage()) throw whyPage(link.from, got.url, await page(got.res))
    const { res, url } = got

    const said = Number(res.headers['content-length'])
    const of = Number.isFinite(said) && said > 0 ? said : undefined
    if (of !== undefined && of > o.maxBytes) {
      res.destroy()
      throw tooBig(o.maxBytes)
    }
    const name = fileName(res.headers['content-disposition'], url)
    const mime = uploadMime(type(), name)
    if (!mime || mime.startsWith('image/')) {
      res.destroy()
      throw refuse(`That link gives ${mime ? 'a picture' : `a file that isn’t a video (${type() || 'unknown'})`}. Give the link of a video or a sound recording.`)
    }
    if (of !== undefined) await o.onSize?.(of).catch((err) => (res.destroy(), Promise.reject(err)))

    const file = path.join(dir, `import${extFor(name, mime)}`)
    let size = 0
    await pipeline(
      res,
      async function* (from: AsyncIterable<Buffer>) {
        for await (const d of from) {
          if (!size && looksLikeText(d)) throw refuse('That link gives a text file, not a video. Give the address of the video file itself.')
          size += d.length
          if (size > o.maxBytes) throw tooBig(o.maxBytes)
          o.onBytes?.(size, of)
          yield d
        }
      },
      fs.createWriteStream(file),
      { signal: o.signal },
    )
    if (!size) throw refuse('That link gives an empty file.')
    if (of !== undefined && size < of) throw refuse('The download stopped halfway. Try again.')
    return { file, name, mime, size }
  } catch (err) {
    if (o.signal?.aborted || err instanceof HttpError) throw err
    if (err instanceof AddressRefused) throw refuse(err.message)
    const code = (err as NodeJS.ErrnoException)?.code
    // the server hung up while sending
    if (code === 'ECONNRESET' || code === 'ERR_STREAM_PREMATURE_CLOSE' || code === 'ETIMEDOUT') throw refuse('The download stopped halfway. Try again.')
    throw err
  }
}

// ---- the job ----

/** The type to keep it by when the server only said "a file": what the file turned out to be. */
function mimeOf(mime: string, info: ProbeResult): string {
  if (mime.startsWith(`${info.kind}/`)) return mime
  if (/mp4|mov/.test(info.formatName)) return `${info.kind}/mp4`
  if (/webm|matroska/.test(info.formatName)) return `${info.kind}/webm`
  if (info.kind === 'audio' && /^(mp3|wav|flac|ogg|aac)$/.test(info.formatName)) return MIME_BY_EXT[`.${info.formatName}`]
  return 'application/octet-stream'
}

/** 'media.import': downloads the link's file and makes it a recording of the space, ready to edit. */
export async function importJob(jc: JobContext) {
  const i = jc.job.input as unknown as ImportInput
  const done = (row: Parameters<typeof assetRecord>[0]) => ({ asset: assetRecord(row), ...(row.meta?.duration ? { duration: row.meta.duration } : {}) })
  const [had] = await ctx().db.select().from(assets).where(eq(assets.id, i.assetId)).limit(1)
  if (had?.status === 'ready') return done(had)
  const work = tmpDir('import')
  try {
    if (!had) {
      jc.progress(0.01, 'Fetching the video')
      const link = fileLink(i.url)
      const got = await fetchLink(link, work, {
        ...testGuard,
        maxBytes: ctx().config.maxUploadBytes,
        signal: jc.signal,
        onSize: (size) => assertStorageRoom(i.workspaceId, size),
        onBytes: (n, of) => jc.progress(of ? 0.01 + 0.59 * (n / of) : -1, `Fetching the video (${mb(n)}${of ? ` of ${mb(of)}` : ''})`),
      })
      jc.check()
      // a server that didn't say how big it was
      await assertStorageRoom(i.workspaceId, got.size)
      // a guess from the first bytes isn't enough (junk can pass for some old sound format): it has to open and play
      const info = await probe(got.file, jc.signal)
        .then(async (p) => (p.kind === 'image' || (await ffmpeg(['-t', '0.5', '-i', got.file, '-f', 'null', '-'], { signal: jc.signal })) ? p : undefined))
        .catch(() => undefined)
      jc.check()
      if (!info || info.kind === 'image') throw refuse(info ? 'That link gives a picture. Give the link of a video or a sound recording.' : 'What that link gives isn’t a video or a sound the server can read. Give the link of the file itself, as MP4 if you can.')
      jc.progress(0.62, 'Keeping it in the space')
      await createAssetFromFile({
        id: i.assetId,
        workspaceId: i.workspaceId,
        userId: jc.job.userId,
        filePath: got.file,
        name: (i.name || got.name || 'Video from a link').slice(0, 200),
        mime: mimeOf(got.mime, info),
        kind: info.kind,
        // a recording like any other: found, searched and kept the same way
        origin: 'upload',
        meta: { jobId: jc.job.id, linkedFrom: websiteOfLink(link) },
      })
    } else await reopenAsset(i.assetId)
    const row = await processAsset(i.assetId, { signal: jc.signal, check: () => jc.check(), progress: (p, m) => jc.progress(p < 0 ? -1 : 0.65 + 0.35 * p, m) })
    return done(row)
  } catch (err) {
    // the same as an upload's processing: too long says so on the recording, a restart leaves it on its way
    const why = limitMessage(jc.signal)
    if (why) await failAsset(i.assetId, ['processing', 'error'], why).catch(() => undefined)
    if (stopReason(jc.signal)?.kind === 'shutdown') await reopenAsset(i.assetId).catch(() => undefined)
    throw err
  } finally {
    fs.rm(work, { recursive: true, force: true }, () => undefined)
  }
}
