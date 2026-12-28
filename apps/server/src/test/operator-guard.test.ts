import { beforeAll, describe, expect, it } from 'vitest'
import type { Hono } from 'hono'
import type { AppEnv } from '../auth'
import { setup, signup } from './helpers'

/**
 * Every Operator address stands behind one check for the whole group. A hole in Hono let some addresses skip such a
 * check (GHSA-h7mg-cq63-vhpq, found in step 45a not to reach Producer): this asks for each of them, plainly and
 * written the odd ways that got past it, signed out and as somebody who isn't an operator.
 */
let app: Hono<AppEnv>
beforeAll(async () => {
  app = (await setup()).app
})

const PARTS = ['x', 'x%0A', '%0A', 'x%0D', 'x%E2%80%A8', '%250A', 'x%5C..']

describe('the Operator pages’ one check', () => {
  it.each(['signed out', 'a member'])('lets nobody through: %s', async (who) => {
    const cookie = who === 'a member' ? (await signup(app)).client.cookie : ''
    const routes = new Map(app.routes.filter((r) => r.path.startsWith('/api/operator/') && r.method !== 'ALL').map((r) => [`${r.method} ${r.path}`, r]))
    expect(routes.size).toBeGreaterThan(30)
    const through: string[] = []
    for (const r of routes.values()) {
      for (const x of PARTS) {
        const at = r.path.replace(/:[a-zA-Z]+/g, x)
        for (const url of [at, `${at}%0A`, at.replace('/api/operator', '/api//operator'), at.replace('operator', 'oper%61tor')]) {
          const plain = r.method === 'GET' || r.method === 'HEAD'
          const res = await app.request(url, { method: r.method, headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) }, ...(plain ? {} : { body: '{}' }) })
          if (![401, 403, 404].includes(res.status)) through.push(`${r.method} ${url}: ${res.status}`)
        }
      }
    }
    expect(through).toEqual([])
  }, 60_000)
})
