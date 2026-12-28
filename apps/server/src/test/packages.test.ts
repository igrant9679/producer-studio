import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { REPO_ROOT } from '../config'
import { checkPackages, chromeBehind, seriousHoles, shippedPackages } from '../services/packages'

/** Published holes in what the server runs (roadmap step 45): npm's answers here are made up; nothing is asked. */
const answers = (body: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch & ReturnType<typeof vi.fn>
const hole = (severity: string, id = 'GHSA-aaaa', title = 'Reads files it shouldn’t') => ({ url: `https://github.com/advisories/${id}`, title, severity, vulnerable_versions: '<2' })

describe('which packages ship', () => {
  it('every version once, whatever folder it is in; not what only builds or tests, nor our own', () => {
    expect(
      shippedPackages({
        packages: {
          '': { version: '0.12.0' },
          'apps/server': { version: '0.12.0' },
          'node_modules/@producer/core': { link: true },
          'node_modules/hono': { version: '4.13.28' },
          'node_modules/@img/sharp-linux-x64': { version: '0.35.6' },
          'node_modules/a/node_modules/hono': { version: '3.0.0' },
          'node_modules/b/node_modules/hono': { version: '4.13.28' },
          'node_modules/vitest': { version: '3.2.7', dev: true },
        },
      }),
    ).toEqual({ hono: ['4.13.28', '3.0.0'], '@img/sharp-linux-x64': ['0.35.6'] })
  })

  it('asks about this repository’s own lockfile: package names and versions, and nothing else', async () => {
    const get = answers({})
    expect(await checkPackages(get)).toEqual([])
    const sent = JSON.parse((get.mock.calls[0]![1] as RequestInit).body as string) as Record<string, string[]>
    const server = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'apps/server/package.json'), 'utf8')) as { dependencies: Record<string, string> }
    for (const name of Object.keys(server.dependencies).filter((n) => !n.startsWith('@producer/'))) expect(sent[name], name).toBeTruthy()
    expect(sent.vitest).toBeUndefined()
    for (const versions of Object.values(sent)) for (const v of versions) expect(v).toMatch(/^\d+\.\d+\.\d+/)
  })
})

describe('what is worth saying', () => {
  it('high and critical ones, the worst of each package, without those found not to reach Producer', () => {
    const answer = { a: [hole('high'), hole('critical', 'GHSA-b', 'Runs a stranger’s code')], b: [hole('moderate')], c: [hole('high', 'GHSA-known')] }
    expect(seriousHoles(answer, { 'GHSA-known': 'only used in tests' })).toEqual([{ name: 'a', severity: 'critical', title: 'Runs a stranger’s code', more: 1 }])
  })

  it('no answer is no answer, not “all well” and not an error', async () => {
    expect(await checkPackages(answers({}, 503))).toBeUndefined()
    expect(await checkPackages((async () => { throw new Error('offline') }) as unknown as typeof fetch)).toBeUndefined()
    expect(await checkPackages(answers({}), '/nowhere/package-lock.json')).toBeUndefined()
  })

  it('counts how far the Chrome for websites is behind; nothing to say where there is none', async () => {
    const now = { channels: { Stable: { version: '163.0.1.2' } } }
    expect(await chromeBehind(answers(now), '159.0.8154.112')).toBe(4)
    expect(await chromeBehind(answers(now), '164.0.0.0')).toBe(0)
    expect(await chromeBehind(answers(now), undefined)).toBeUndefined()
    expect(await chromeBehind(answers({}), '159.0.0.0')).toBeUndefined()
  })
})
