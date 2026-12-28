// Is anything this server runs known to be unsafe (roadmap step 45)? npm is asked which of the exact package versions
// in the lockfile have a published security hole, and Google how far behind the Chrome for websites is. Asked for the
// morning report, once a day; only the names and versions of public packages are sent. The same is checked on GitHub
// every Monday (.github/workflows/packages.yml). No answer is no answer: it is logged, and the report says nothing.
import fs from 'node:fs'
import path from 'node:path'
import type { PackageHole } from '@producer/core'
import { REPO_ROOT } from '../config'
import { log } from '../log'

const NPM = 'https://registry.npmjs.org/-/npm/v1/security/advisories/bulk'
const CHROME = 'https://googlechromelabs.github.io/chrome-for-testing/last-known-good-versions.json'
const TIMEOUT_MS = 20_000

/** Holes looked into and found not to reach Producer, by advisory id (GHSA-…), each with why. None at the moment. */
export const NOT_REACHED: Record<string, string> = {}

/** Every version of every package that ships, from a package-lock.json (what only builds or tests is marked `dev`). */
export function shippedPackages(lock: { packages?: Record<string, { version?: string; dev?: boolean; link?: boolean }> }): Record<string, string[]> {
  const out: Record<string, string[]> = {}
  for (const [at, p] of Object.entries(lock.packages ?? {})) {
    const i = at.lastIndexOf('node_modules/')
    if (i < 0 || p.dev || p.link || !p.version) continue
    const name = at.slice(i + 'node_modules/'.length)
    const versions = (out[name] ??= [])
    if (!versions.includes(p.version)) versions.push(p.version)
  }
  return out
}

type Advisory = { url?: string; title?: string; severity?: string }

/** The serious ones in npm's answer, one line a package. */
export function seriousHoles(answer: Record<string, Advisory[]>, known: Record<string, string> = NOT_REACHED): PackageHole[] {
  return Object.entries(answer).flatMap(([name, all]) => {
    const bad = all.filter((a) => (a.severity === 'critical' || a.severity === 'high') && !known[a.url?.split('/').pop() ?? ''])
    if (!bad.length) return []
    const worst = bad.find((a) => a.severity === 'critical') ?? bad[0]
    return [{ name, severity: worst.severity as PackageHole['severity'], title: String(worst.title ?? '').slice(0, 160), more: bad.length - 1 }]
  })
}

export async function checkPackages(get: typeof fetch = fetch, lockFile = path.join(REPO_ROOT, 'package-lock.json')): Promise<PackageHole[] | undefined> {
  try {
    const shipped = shippedPackages(JSON.parse(await fs.promises.readFile(lockFile, 'utf8')))
    const res = await get(NPM, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(shipped), signal: AbortSignal.timeout(TIMEOUT_MS) })
    if (!res.ok) throw new Error(`npm answered ${res.status}`)
    return seriousHoles((await res.json()) as Record<string, Advisory[]>)
  } catch (err) {
    log.warn('packages could not be checked for published holes', { err })
    return undefined
  }
}

/** How many versions the Chrome for websites is behind the current one (WEB_CHROME_VERSION, from the Dockerfile). */
export async function chromeBehind(get: typeof fetch = fetch, ours = process.env.WEB_CHROME_VERSION): Promise<number | undefined> {
  if (!ours) return undefined
  try {
    const res = await get(CHROME, { signal: AbortSignal.timeout(TIMEOUT_MS) })
    if (!res.ok) throw new Error(`the list of versions answered ${res.status}`)
    const behind = parseInt(((await res.json()) as { channels: { Stable: { version: string } } }).channels.Stable.version, 10) - parseInt(ours, 10)
    return Number.isFinite(behind) ? Math.max(0, behind) : undefined
  } catch (err) {
    log.warn('the current Chrome could not be looked up', { err })
    return undefined
  }
}
