// Signing in an AI app (roadmap step 13c): who is asking. An app names itself either with the address of a public
// document about itself (a Client ID Metadata Document, what Claude and ChatGPT do) or with an id it was given when it
// registered itself here (RFC 7591, for the apps that still do). Either way the only thing it decides is which addresses
// a person may be sent back to; what it calls itself is shown, never trusted.
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import { and, eq, isNull, lt } from 'drizzle-orm'
import { ctx } from '../context'
import { oauthClients } from '../db/schema'
import { newId } from '../ids'
import { AddressRefused, type GuardOptions, checkAddress } from '../media/webGuard'
import { appName } from './keys'

export interface SignInClient {
  id: string
  name: string
  redirectUris: string[]
}

/** What is wrong with a client, in words for the person looking at the page. */
export class ClientRefused extends Error {}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]'])
const URI_MAX = 2000
const URIS_MAX = 20

/** The address a person would be sent back to, when it is one this server sends people to: https, or this computer. */
export function redirectUrl(raw: unknown): URL | null {
  if (typeof raw !== 'string' || raw.length > URI_MAX || raw.includes('#')) return null
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    return null
  }
  if (u.username || u.password) return null
  if (u.protocol === 'https:') return u
  return u.protocol === 'http:' && LOOPBACK.has(u.hostname) ? u : null
}

export const isLoopback = (u: URL) => LOOPBACK.has(u.hostname)

/** Exactly one the app gave; on this computer any port will do, since an app there takes whichever is free (RFC 8252). */
export function redirectAllowed(given: string, registered: string[]): boolean {
  const g = redirectUrl(given)
  if (!g) return false
  if (registered.includes(given)) return true
  if (g.protocol !== 'http:') return false
  return registered.some((r) => {
    const x = redirectUrl(r)
    return !!x && x.protocol === 'http:' && x.hostname === g.hostname && x.pathname === g.pathname && x.search === g.search
  })
}

function clientFrom(id: string, doc: { client_name?: unknown; redirect_uris?: unknown }): SignInClient {
  const uris = Array.isArray(doc.redirect_uris) ? doc.redirect_uris : []
  if (!uris.length || uris.length > URIS_MAX || !uris.every((u) => redirectUrl(u))) throw new ClientRefused('This app doesn’t say where to send you back to in a way Producer accepts.')
  return { id, name: appName(doc.client_name) ?? redirectUrl(uris[0])!.hostname, redirectUris: uris as string[] }
}

// ---- an app that is a public document ----

const DOC_MAX = 32 * 1024
const DOC_MS = 5_000
const KEEP_MIN_MS = 60_000
const KEEP_MAX_MS = 24 * 3600_000
const KEPT_MAX = 200
const kept = new Map<string, { client: SignInClient; until: number }>()

export const isClientAddress = (id: string) => id.startsWith('https://')

/** An https address with a path, spelled the one way it can be (no port, dots, fragment or sign-in details). */
export function clientAddress(id: string): URL | null {
  if (id.length > URI_MAX || id.includes('#')) return null
  let u: URL
  try {
    u = new URL(id)
  } catch {
    return null
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.port || u.pathname === '/' || net.isIP(u.hostname.replace(/^\[|\]$/g, ''))) return null
  return u.href === id ? u : null
}

export interface DocumentOptions extends GuardOptions {
  /** Tests serve the document over plain http. */
  plain?: boolean
  timeoutMs?: number
}

/** Reads a small public document: the address checked and the connection made to the very address checked, no redirects. */
export async function readDocument(url: URL, o: DocumentOptions = {}): Promise<{ text: string; maxAgeMs: number }> {
  const at = await checkAddress(url.href, o)
  return new Promise((resolve, reject) => {
    const fail = (why: string) => reject(new AddressRefused(why))
    const headers = { host: url.host, accept: 'application/json', 'user-agent': 'ProducerStudio' }
    const common = { host: at.ip, port: at.port, path: url.pathname + url.search, headers }
    const take = (res: http.IncomingMessage) => {
      if (res.statusCode !== 200) {
        res.destroy()
        return fail(`It answered ${res.statusCode}.`)
      }
      const parts: Buffer[] = []
      let size = 0
      res.on('data', (d: Buffer) => {
        size += d.length
        if (size > DOC_MAX) {
          res.destroy()
          return fail('It is too big.')
        }
        parts.push(d)
      })
      res.on('end', () => {
        const age = Number(/\bmax-age=(\d+)/i.exec(String(res.headers['cache-control'] ?? ''))?.[1] ?? 0) * 1000
        resolve({ text: Buffer.concat(parts).toString('utf8'), maxAgeMs: age })
      })
      res.on('error', () => fail('It stopped halfway.'))
    }
    const req = o.plain ? http.request(common, take) : https.request({ ...common, servername: url.hostname }, take)
    const late = setTimeout(() => {
      fail('It took too long to answer.')
      req.destroy()
    }, o.timeoutMs ?? DOC_MS)
    req.on('close', () => clearTimeout(late))
    req.on('error', () => fail('It couldn’t be reached.'))
    req.end()
  })
}

let reader: typeof readDocument = readDocument
/** Tests give the documents themselves. */
export function setDocumentReader(r?: typeof readDocument): void {
  reader = r ?? readDocument
  kept.clear()
}

async function clientAt(id: string, now: number): Promise<SignInClient> {
  const had = kept.get(id)
  if (had && had.until > now) return had.client
  const url = clientAddress(id)
  if (!url) throw new ClientRefused('This app’s address isn’t one Producer can check.')
  let got: Awaited<ReturnType<typeof readDocument>>
  try {
    got = await reader(url)
  } catch (err) {
    throw new ClientRefused(`Producer couldn’t check who this app is at ${url.hostname}. ${err instanceof AddressRefused ? err.message : ''}`.trim())
  }
  let doc: Record<string, unknown>
  try {
    doc = JSON.parse(got.text) as Record<string, unknown>
  } catch {
    throw new ClientRefused(`What ${url.hostname} says about this app can’t be read.`)
  }
  if (!doc || typeof doc !== 'object' || doc.client_id !== id) throw new ClientRefused(`What ${url.hostname} says about this app doesn’t match it.`)
  const client = clientFrom(id, doc)
  if (kept.size >= KEPT_MAX) kept.delete(kept.keys().next().value!)
  kept.set(id, { client, until: now + Math.min(KEEP_MAX_MS, Math.max(KEEP_MIN_MS, got.maxAgeMs)) })
  return client
}

// ---- an app that registered itself ----

const UNUSED_MS = 24 * 3600_000

/** Gives an app an id. Throws ClientRefused when where it sends people back to isn't acceptable. */
export async function registerClient(doc: { client_name?: unknown; redirect_uris?: unknown }, now = Date.now()): Promise<SignInClient & { createdAt: number }> {
  const c = clientFrom(newId('oc'), doc)
  await ctx().db.insert(oauthClients).values({ id: c.id, name: c.name, redirectUris: c.redirectUris, createdAt: now })
  return { ...c, createdAt: now }
}

/** Apps that registered and never had anyone say yes go after a day. */
export async function dropUnusedClients(now = Date.now()): Promise<void> {
  await ctx().db.delete(oauthClients).where(and(isNull(oauthClients.usedAt), lt(oauthClients.createdAt, now - UNUSED_MS)))
}

export async function clientOf(id: string | undefined, now = Date.now()): Promise<SignInClient> {
  if (!id) throw new ClientRefused('The app didn’t say who it is.')
  if (isClientAddress(id)) return clientAt(id, now)
  const [row] = await ctx().db.select().from(oauthClients).where(eq(oauthClients.id, id)).limit(1)
  if (!row) throw new ClientRefused('Producer doesn’t know this app. Remove it in the app you came from and add it again.')
  return { id: row.id, name: row.name, redirectUris: row.redirectUris }
}
