// Signing in an AI app (roadmap step 13c): what Claude, Claude Code and ChatGPT do to connect, from the 401 to renewing;
// what a person is asked and says yes to; and everything that must not work (another app's code, an address it never
// gave, a code or a renewal used twice, someone who left).
import crypto from 'node:crypto'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { auditSentence } from '@producer/core'
import { and, eq } from 'drizzle-orm'
import { ClientRefused, clientAddress, clientOf, readDocument, redirectAllowed, redirectUrl, setDocumentReader } from '../agents/clients'
import { agentOf } from '../agents/keys'
import { ACCESS_MS, CODE_MS, RENEW_MS, RETRY_MS, redeemCode, renew, sweepSignIns } from '../agents/oauth'
import { endSessions } from '../auth'
import { ctx } from '../context'
import { agentKeys, agentTokens, auditLog, memberships, oauthClients, oauthCodes, users } from '../db/schema'
import { sha256 } from '../ids'
import { resetLimits } from '../limits'
import { Client, setup, signup } from './helpers'

// the first two as claude.ai served them on 12 Dec 2026; ChatGPT's as its documentation shows it
const CLAUDE = { client_id: 'https://claude.ai/oauth/mcp-oauth-client-metadata', client_name: 'Claude', client_uri: 'https://claude.ai', redirect_uris: ['https://claude.ai/api/mcp/auth_callback'], grant_types: ['authorization_code', 'refresh_token', 'urn:ietf:params:oauth:grant-type:jwt-bearer'], response_types: ['code'], token_endpoint_auth_method: 'none' }
const CODE = { client_id: 'https://claude.ai/oauth/claude-code-client-metadata', client_name: 'Claude Code', client_uri: 'https://claude.ai', redirect_uris: ['http://localhost/callback', 'http://127.0.0.1/callback'], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' }
const CHATGPT = { client_id: 'https://chatgpt.com/oauth/client.json', client_name: 'ChatGPT', redirect_uris: ['https://chatgpt.com/connector_platform_oauth_redirect'], token_endpoint_auth_methods_supported: ['none', 'private_key_jwt'], token_endpoint_auth_method: 'private_key_jwt' }
const DOCS: Record<string, unknown> = Object.fromEntries([CLAUDE, CODE, CHATGPT].map((d) => [d.client_id, d]))
const BACK = CLAUDE.redirect_uris[0]

type Any = any // eslint-disable-line @typescript-eslint/no-explicit-any

let app: Awaited<ReturnType<typeof setup>>['app']
let owner: Client
let ws = ''
let ownerId = ''
let email = ''
let site = ''
let RES = ''
let reads = 0

const pkce = () => {
  const verifier = crypto.randomBytes(32).toString('base64url')
  return { verifier, challenge: crypto.createHash('sha256').update(verifier).digest('base64url') }
}
const query = (o: Record<string, string | undefined> = {}) => {
  const all: Record<string, string | undefined> = { response_type: 'code', client_id: CLAUDE.client_id, redirect_uri: BACK, code_challenge: pkce().challenge, code_challenge_method: 'S256', state: 'st 1&', scope: 'read edit', resource: RES, ...o }
  return new URLSearchParams(Object.entries(all).filter(([, v]) => v !== undefined) as Array<[string, string]>).toString()
}
const ask = (q: string, c = owner) => c.json('POST', '/api/agents/connect/ask', { query: q })
const yes = (q: string, o: { access?: string; ws?: string; c?: Client } = {}) => (o.c ?? owner).json('POST', '/api/agents/connect/yes', { query: q, workspaceId: o.ws ?? ws, access: o.access ?? 'edit' })

async function send(path: string, f: Record<string, string>) {
  const res = await app.request(path, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(f).toString() })
  return { status: res.status, headers: res.headers, body: (await res.json()) as Any }
}
const token = (f: Record<string, string>) => send('/api/oauth/token', f)

/** The whole way: yes on the page, the code for tokens. */
async function connect(o: { client?: string; back?: string; access?: string; c?: Client; scope?: string } = {}) {
  const p = pkce()
  const client = o.client ?? CLAUDE.client_id
  const back = o.back ?? BACK
  const r = await yes(query({ client_id: client, redirect_uri: back, code_challenge: p.challenge, ...(o.scope ? { scope: o.scope } : {}) }), { access: o.access, c: o.c })
  expect(r.status).toBe(200)
  const code = new URL(r.body.to).searchParams.get('code')!
  const t = await token({ grant_type: 'authorization_code', code, code_verifier: p.verifier, client_id: client, redirect_uri: back, resource: RES })
  expect(t.status).toBe(200)
  return t.body as { access_token: string; refresh_token: string; scope: string }
}
const mcp = async (key: string | undefined, method = 'tools/list', params?: unknown) => {
  const res = await app.request('/api/mcp', { method: 'POST', headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, ...(params ? { params } : {}) }) })
  return { status: res.status, headers: res.headers, body: (await res.json()) as Any }
}
const get = async (path: string) => {
  const res = await app.request(path)
  return { status: res.status, headers: res.headers, body: (await res.json().catch(() => undefined)) as Any }
}
async function member(role: 'viewer' | 'editor') {
  const s = await signup(app, role)
  const id = (await ctx().db.select().from(users).where(eq(users.email, s.email)))[0].id
  await ctx().db.insert(memberships).values({ workspaceId: ws, userId: id, role, createdAt: Date.now() } as never)
  return { client: s.client, id }
}

beforeAll(async () => {
  ;({ app } = await setup())
  const s = await signup(app, 'Ada')
  owner = s.client
  ws = s.workspaceId
  email = s.email
  ownerId = (await ctx().db.select().from(users).where(eq(users.email, s.email)))[0].id
  site = (await get('/.well-known/oauth-authorization-server')).body.issuer
  RES = `${site}/api/mcp`
})
beforeEach(async () => {
  await resetLimits()
  reads = 0
  setDocumentReader(async (u) => {
    reads++
    if (!DOCS[u.href]) throw new Error('nothing there')
    return { text: JSON.stringify(DOCS[u.href]), maxAgeMs: 300_000 }
  })
  await ctx().db.delete(agentKeys)
})

describe('finding out how to sign in', () => {
  it('a 401 points at what the app reads next, and each document names the next one exactly', async () => {
    const no = await mcp(undefined)
    expect(no.status).toBe(401)
    const where = /resource_metadata="([^"]+)"/.exec(no.headers.get('www-authenticate')!)![1]
    expect(no.headers.get('www-authenticate')).toMatch(/^Bearer .*scope="read edit"/)
    expect(no.headers.get('www-authenticate')).not.toContain('error=')
    expect(where).toBe(`${site}/.well-known/oauth-protected-resource/api/mcp`)
    for (const p of [new URL(where).pathname, '/.well-known/oauth-protected-resource']) {
      const r = await get(p)
      expect(r.status).toBe(200)
      expect(r.body).toMatchObject({ resource: RES, authorization_servers: [site], scopes_supported: ['read', 'edit'] })
    }
    const as = await get('/.well-known/oauth-authorization-server')
    expect(as.headers.get('access-control-allow-origin')).toBe('*')
    expect(as.body).toMatchObject({
      issuer: site,
      authorization_endpoint: `${site}/connect`,
      token_endpoint: `${site}/api/oauth/token`,
      registration_endpoint: `${site}/api/oauth/register`,
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
    })
    expect(as.body.scopes_supported).toContain('offline_access')
    const bad = await mcp('psa_nope')
    expect(bad.headers.get('www-authenticate')).toContain('error="invalid_token"')
  })

  it('what isn’t there is a 404, not the website', async () => {
    for (const p of ['/.well-known/openid-configuration', '/.well-known/oauth-authorization-server/api/mcp', '/.well-known/anything']) expect((await get(p)).status).toBe(404)
  })

  it('the page that asks keeps the window that opened it; no other page does', async () => {
    expect((await app.request('/connect?x=1')).headers.get('cross-origin-opener-policy')).toBe('unsafe-none')
    expect((await app.request('/login')).headers.get('cross-origin-opener-policy')).toBe('same-origin')
  })
})

describe('signing in, as each app does it', () => {
  it('Claude: asks, gets a code and its state back, trades it, and edits as the person', async () => {
    const p = pkce()
    const q = query({ code_challenge: p.challenge })
    const a = await ask(q)
    expect(a.status).toBe(200)
    expect(a.body).toMatchObject({ app: { name: 'Claude', host: 'claude.ai', local: false }, readOnly: false })
    expect(a.body.spaces).toEqual([{ id: ws, name: expect.any(String), mayGive: ['edit', 'read'] }])
    expect(a.body.problem).toBeUndefined()
    const no = new URL(a.body.no)
    expect(no.origin + no.pathname).toBe(BACK)
    expect(Object.fromEntries(no.searchParams)).toEqual({ error: 'access_denied', error_description: expect.any(String), state: 'st 1&', iss: site })

    const r = await yes(q)
    const to = new URL(r.body.to)
    expect(to.origin + to.pathname).toBe(BACK)
    expect(to.searchParams.get('state')).toBe('st 1&')
    expect(to.searchParams.get('iss')).toBe(site)
    const code = to.searchParams.get('code')!
    const t = await token({ grant_type: 'authorization_code', code, code_verifier: p.verifier, client_id: CLAUDE.client_id, redirect_uri: BACK, resource: RES })
    expect(t.status).toBe(200)
    expect(t.headers.get('cache-control')).toBe('no-store')
    expect(t.body).toEqual({ access_token: expect.stringMatching(/^psa_/), token_type: 'Bearer', expires_in: 3600, refresh_token: expect.stringMatching(/^psr_/), scope: 'read edit' })

    const made = await mcp(t.body.access_token, 'tools/call', { name: 'create_project', arguments: { name: 'From Claude' } })
    expect(made.body.result.isError).toBeFalsy()
    expect((await agentOf(t.body.access_token))!.user.id).toBe(ownerId)
    // nothing that opens anything is written down
    const all = JSON.stringify([await ctx().db.select().from(agentTokens), await ctx().db.select().from(oauthCodes), await ctx().db.select().from(agentKeys)])
    for (const s of [t.body.access_token, t.body.refresh_token, code]) expect(all).not.toContain(s)
    expect(all).toContain(sha256(code))
  })

  it('Claude Code: back to this computer on whichever port is free', async () => {
    for (const back of ['http://localhost:3118/callback', 'http://127.0.0.1:50211/callback']) {
      const a = await ask(query({ client_id: CODE.client_id, redirect_uri: back }))
      expect(a.body.app).toEqual({ name: 'Claude Code', host: new URL(back).hostname, local: true })
      const t = await connect({ client: CODE.client_id, back })
      expect((await mcp(t.access_token)).status).toBe(200)
    }
  })

  it('ChatGPT: its document prefers a signature, and works without', async () => {
    const t = await connect({ client: CHATGPT.client_id, back: CHATGPT.redirect_uris[0] })
    expect((await mcp(t.access_token)).status).toBe(200)
  })

  it('an app that registers itself gets an id, and where it sends people is held to it', async () => {
    const reg = async (b: unknown) => {
      const res = await app.request('/api/oauth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: typeof b === 'string' ? b : JSON.stringify(b) })
      return { status: res.status, body: (await res.json()) as Any }
    }
    const r = await reg({ client_name: 'Old <b>App</b>', redirect_uris: ['https://old.example/cb'], token_endpoint_auth_method: 'client_secret_post' })
    expect(r.status).toBe(201)
    expect(r.body).toMatchObject({ client_id: expect.stringMatching(/^oc_/), client_name: 'Old bApp/b', redirect_uris: ['https://old.example/cb'], token_endpoint_auth_method: 'none' })
    expect(r.body.client_secret).toBeUndefined()
    const t = await connect({ client: r.body.client_id, back: 'https://old.example/cb' })
    expect((await mcp(t.access_token)).status).toBe(200)
    expect((await ctx().db.select().from(oauthClients).where(eq(oauthClients.id, r.body.client_id)))[0].usedAt).toBeTruthy()
    expect((await ask(query({ client_id: r.body.client_id, redirect_uri: 'https://old.example/other' }))).status).toBe(400)
    for (const bad of [{ redirect_uris: [] }, {}, { redirect_uris: ['javascript:alert(1)'] }, { redirect_uris: ['http://old.example/cb'] }, { redirect_uris: ['https://ok.example/cb', 'cursor://x/cb'] }])
      expect((await reg(bad)).body.error).toBe('invalid_redirect_uri')
    expect((await reg('{')).body.error).toBe('invalid_client_metadata')
    expect((await reg('null')).status).toBe(400)
  })

  it('asking only to read gives only that, whatever the page sends', async () => {
    const q = query({ scope: 'read' })
    const a = await ask(q)
    expect(a.body.readOnly).toBe(true)
    expect(a.body.spaces[0].mayGive).toEqual(['read'])
    expect((await yes(q)).status).toBe(403)
    expect((await connect({ scope: 'read', access: 'read' })).scope).toBe('read')
    // nothing asked for, or words it doesn't know: the person chooses
    expect((await ask(query({ scope: undefined }))).body.readOnly).toBe(false)
    expect((await ask(query({ scope: 'openid offline_access' }))).body.readOnly).toBe(false)
  })

  it('a person may give less than was asked: then it only reads', async () => {
    const t = await connect({ access: 'read' })
    expect(t.scope).toBe('read')
    const names = (await mcp(t.access_token)).body.result.tools.map((x: { name: string }) => x.name)
    expect(names).toContain('list_projects')
    expect(names).not.toContain('create_project')
  })
})

describe('what the page refuses', () => {
  it('an app it can’t check, or one that asks to send people elsewhere, is never sent anywhere', async () => {
    for (const o of [
      { client_id: undefined },
      { client_id: 'oc_nobody' },
      { client_id: 'https://nowhere.example/client.json' },
      { redirect_uri: 'https://evil.example/cb' },
      { redirect_uri: `${BACK}/more` },
      { redirect_uri: `${BACK}?x=1` },
      { client_id: CODE.client_id, redirect_uri: 'http://localhost:1/other' },
      { client_id: CODE.client_id, redirect_uri: 'https://localhost/callback' },
      { client_id: CODE.client_id, redirect_uri: undefined },
    ]) {
      const r = await ask(query(o))
      expect([o, r.status]).toEqual([o, 400])
      expect(r.body.no).toBeUndefined()
      const y = await yes(query(o))
      expect([o, y.status, y.body.to]).toEqual([o, 400, undefined])
    }
  })

  it('a request that is wrong in other ways can only go back, saying why', async () => {
    for (const [o, code] of [
      [{ response_type: 'token' }, 'unsupported_response_type'],
      [{ code_challenge: undefined }, 'invalid_request'],
      [{ code_challenge_method: 'plain' }, 'invalid_request'],
      [{ resource: 'https://other.example/mcp' }, 'invalid_target'],
    ] as const) {
      const r = await ask(query(o))
      expect(r.body.problem).toBeTruthy()
      expect(new URL(r.body.no).searchParams.get('error')).toBe(code)
      expect(new URL(r.body.no).searchParams.get('iss')).toBe(site)
      expect((await yes(query(o))).status).toBe(400)
    }
    // a slash at the end is the same server, and an older app doesn't say which
    expect((await ask(query({ resource: `${RES}/` }))).body.problem).toBeUndefined()
    expect((await ask(query({ resource: undefined }))).body.problem).toBeUndefined()
  })

  it('needs someone signed in, in that space, with those rights', async () => {
    const nobody = new Client(app)
    expect((await ask(query(), nobody)).status).toBe(401)
    expect((await yes(query(), { c: nobody })).status).toBe(401)
    const other = await signup(app, 'Eve')
    expect((await ask(query(), other.client)).body.spaces.map((s: { id: string }) => s.id)).toEqual([other.workspaceId])
    const no = await yes(query(), { c: other.client })
    expect([403, 404]).toContain(no.status)
    const v = await member('viewer')
    expect((await ask(query(), v.client)).body.spaces.find((s: { id: string }) => s.id === ws).mayGive).toEqual(['read'])
    expect((await yes(query(), { c: v.client })).status).toBe(403)
    expect((await yes(query(), { c: v.client, access: 'read' })).status).toBe(200)
  })

  it('an agent’s own token can’t say yes to another', async () => {
    const t = await connect()
    const res = await app.request('/api/agents/connect/yes', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${t.access_token}` }, body: JSON.stringify({ query: query(), workspaceId: ws, access: 'edit' }) })
    expect(res.status).toBe(401)
  })

  it('stops at twenty connections in a space', async () => {
    await ctx().db.insert(agentKeys).values(Array.from({ length: 20 }, (_, i) => ({ id: `ak_f${i}`, workspaceId: ws, userId: ownerId, name: 'k', access: 'read' as const, tokenHash: `h${i}`, tokenHint: 'x', createdAt: 1 })))
    expect((await yes(query())).status).toBe(409)
  })
})

describe('codes', () => {
  const pending = async () => {
    const p = pkce()
    const code = new URL((await yes(query({ code_challenge: p.challenge }))).body.to).searchParams.get('code')!
    return { grant_type: 'authorization_code', code, code_verifier: p.verifier, client_id: CLAUDE.client_id, redirect_uri: BACK }
  }
  it('need the app that asked, its secret, its address and this server', async () => {
    const f = await pending()
    for (const [o, error] of [
      [{ code: 'psc_made-up' }, 'invalid_grant'],
      [{ client_id: CODE.client_id }, 'invalid_grant'],
      [{ code_verifier: pkce().verifier }, 'invalid_grant'],
      [{ code_verifier: 'short' }, 'invalid_grant'],
      [{ redirect_uri: 'https://evil.example/cb' }, 'invalid_grant'],
      [{ resource: 'https://other.example/mcp' }, 'invalid_target'],
      [{ code_verifier: '' }, 'invalid_request'],
      [{ grant_type: 'password' }, 'unsupported_grant_type'],
    ] as const) {
      const r = await token({ ...f, ...o })
      expect([o, r.status, r.body.error]).toEqual([o, 400, error])
    }
    // none of those used it up
    expect((await token(f)).status).toBe(200)
  })

  it('work once: the second time, what the first opened closes', async () => {
    const f = await pending()
    const first = await token(f)
    expect((await mcp(first.body.access_token)).status).toBe(200)
    const again = await token(f)
    expect(again.body.error).toBe('invalid_grant')
    expect(again.body.access_token).toBeUndefined()
    expect((await mcp(first.body.access_token)).status).toBe(401)
  })

  it('two at the same moment open one connection at most', async () => {
    const f = await pending()
    const r = await Promise.all([token(f), token(f)])
    expect(r.filter((x) => x.status === 200).length).toBeLessThanOrEqual(1)
    expect((await ctx().db.select().from(agentKeys)).length).toBeLessThanOrEqual(1)
  })

  it('run out after five minutes, and with the person’s place in the space', async () => {
    const f = await pending()
    await expect(redeemCode(new URLSearchParams(f), RES, Date.now() + CODE_MS + 1)).rejects.toMatchObject({ code: 'invalid_grant' })
    const e = await member('editor')
    const p = pkce()
    const code = new URL((await yes(query({ code_challenge: p.challenge }), { c: e.client })).body.to).searchParams.get('code')!
    await ctx().db.delete(memberships).where(and(eq(memberships.userId, e.id), eq(memberships.workspaceId, ws)))
    expect((await token({ ...f, code, code_verifier: p.verifier })).body.error).toBe('invalid_grant')
  })
})

describe('tokens', () => {
  const renewal = (t: { refresh_token: string }, o: Record<string, string> = {}) => ({ grant_type: 'refresh_token', refresh_token: t.refresh_token, client_id: CLAUDE.client_id, ...o })

  it('an access token lasts an hour, and only a new one works after', async () => {
    const t = await connect()
    expect(await agentOf(t.access_token, Date.now() + ACCESS_MS - 5_000)).toBeTruthy()
    expect(await agentOf(t.access_token, Date.now() + ACCESS_MS + 1)).toBeNull()
    expect((await mcp(t.refresh_token)).status).toBe(401)
    const r = await token(renewal(t))
    expect(r.status).toBe(200)
    expect(r.body.refresh_token).not.toBe(t.refresh_token)
    expect((await mcp(r.body.access_token)).status).toBe(200)
    // still the one connection
    expect(await ctx().db.select().from(agentKeys)).toHaveLength(1)
  })

  it('a renewal asked for again at once works (its answer got lost); later it was copied, and everything ends', async () => {
    const t = await connect()
    const at = Date.now()
    const one = await renew(new URLSearchParams(renewal(t)), RES, at)
    expect('tokens' in one).toBe(true)
    const two = await renew(new URLSearchParams(renewal(t)), RES, at + RETRY_MS - 1)
    expect('tokens' in two).toBe(true)
    // the retry doesn't start the minute again
    const three = await renew(new URLSearchParams(renewal(t)), RES, at + RETRY_MS + 1)
    expect('ended' in three).toBe(true)
    if ('tokens' in two) expect((await mcp(two.tokens.access_token)).status).toBe(401)
    expect(await ctx().db.select().from(agentKeys)).toHaveLength(0)
    expect(await ctx().db.select().from(agentTokens)).toHaveLength(0)
  })

  it('a copied renewal is refused as the standard says, and the space’s audit log has it', async () => {
    const t = await connect()
    await token(renewal(t))
    await ctx().db.update(agentTokens).set({ usedAt: Date.now() - RETRY_MS - 1 }).where(eq(agentTokens.hash, sha256(t.refresh_token)))
    const r = await token(renewal(t))
    expect([r.status, r.body.error]).toEqual([400, 'invalid_grant'])
    const [a] = await ctx().db.select().from(auditLog).where(eq(auditLog.kind, 'agent.signedout'))
    expect(a.workspaceId).toBe(ws)
    expect(auditSentence({ ...a, data: a.data } as never)).toBe(`Producer disconnected Claude of ${email}: its sign-in was used from two places`)
  })

  it('renewing needs the same app, a live token and someone still in the space, with the rights they have now', async () => {
    const t = await connect()
    expect((await token(renewal(t, { client_id: CODE.client_id }))).body.error).toBe('invalid_grant')
    expect((await token(renewal({ refresh_token: t.access_token }))).body.error).toBe('invalid_grant')
    expect((await token(renewal(t, { resource: 'https://other.example' }))).body.error).toBe('invalid_target')
    expect((await token({ grant_type: 'refresh_token', client_id: CLAUDE.client_id })).body.error).toBe('invalid_request')
    await expect(renew(new URLSearchParams(renewal(t)), RES, Date.now() + RENEW_MS + 1)).rejects.toMatchObject({ code: 'invalid_grant' })
    const e = await member('editor')
    const et = await connect({ c: e.client })
    await ctx().db.update(memberships).set({ role: 'viewer' }).where(and(eq(memberships.userId, e.id), eq(memberships.workspaceId, ws)))
    expect((await token(renewal(et))).body.scope).toBe('read')
    await ctx().db.update(users).set({ disabledAt: Date.now() }).where(eq(users.id, e.id))
    expect((await mcp(et.access_token)).status).toBe(401)
    expect((await token(renewal(et))).body.error).toBe('invalid_grant')
  })

  it('renewing clears away what has run out', async () => {
    const t = await connect()
    await ctx().db.update(agentTokens).set({ expiresAt: 1 }).where(eq(agentTokens.hash, sha256(t.access_token)))
    await token(renewal(t))
    expect((await ctx().db.select().from(agentTokens)).map((x) => x.hash)).not.toContain(sha256(t.access_token))
    // the used renewal is still known, to notice a copy
    expect((await ctx().db.select().from(agentTokens)).map((x) => x.hash)).toContain(sha256(t.refresh_token))
  })

  it('the app can sign itself out with either token; someone else’s app can’t', async () => {
    for (const which of ['access_token', 'refresh_token'] as const) {
      const t = await connect()
      expect((await send('/api/oauth/revoke', { token: t[which], client_id: CODE.client_id })).status).toBe(200)
      expect((await mcp(t.access_token)).status).toBe(200)
      expect((await send('/api/oauth/revoke', { token: t[which], client_id: CLAUDE.client_id })).status).toBe(200)
      expect((await mcp(t.access_token)).status).toBe(401)
    }
    expect((await send('/api/oauth/revoke', { token: 'psr_nothing' })).status).toBe(200)
    expect((await send('/api/oauth/revoke', {})).body.error).toBe('invalid_request')
  })

  it('too many tries from one address wait, in words the app knows', async () => {
    let last = { status: 0, body: {} as Any, headers: new Headers() }
    for (let i = 0; i < 61; i++) {
      const res = await app.request('/api/oauth/register', { method: 'POST', body: '{' })
      last = { status: res.status, headers: res.headers, body: await res.json() }
    }
    expect([last.status, last.body.error]).toEqual([429, 'temporarily_unavailable'])
    expect(last.headers.get('retry-after')).toBeTruthy()
  })
})

describe('in Settings → Agents', () => {
  it('a signed-in app is listed with where it runs, and Remove ends it at once; both are on the audit log', async () => {
    const t = await connect()
    const list = await owner.json('GET', `/api/agents/spaces/${ws}`)
    expect(list.body.keys).toEqual([expect.objectContaining({ name: 'Claude', access: 'edit', signedInFrom: 'claude.ai', hint: '', mine: true })])
    const k = await owner.json('POST', `/api/agents/spaces/${ws}/keys`, { name: 'Script', access: 'read' })
    expect(k.body.key.signedInFrom).toBeUndefined()
    expect((await owner.json('DELETE', `/api/agents/spaces/${ws}/keys/${list.body.keys[0].id}`)).status).toBe(200)
    expect((await mcp(t.access_token)).status).toBe(401)
    expect((await token({ grant_type: 'refresh_token', refresh_token: t.refresh_token, client_id: CLAUDE.client_id })).body.error).toBe('invalid_grant')
    const said = (await ctx().db.select().from(auditLog).where(eq(auditLog.workspaceId, ws))).map((e) => auditSentence({ ...e, actor: { id: e.actorId, email: e.actorEmail } } as never))
    expect(said).toContain(`${email} connected Claude (read and edit) from claude.ai`)
    expect(said).toContain(`${email} disconnected “Claude”`)
  })

  it('signing out everywhere ends connections and yeses on their way', async () => {
    const s = await signup(app, 'Zoe')
    const p = pkce()
    const r = await yes(query({ code_challenge: p.challenge }), { c: s.client, ws: s.workspaceId })
    const code = new URL(r.body.to).searchParams.get('code')!
    const id = (await ctx().db.select().from(users).where(eq(users.email, s.email)))[0].id
    await endSessions(id, { devices: true })
    expect((await token({ grant_type: 'authorization_code', code, code_verifier: p.verifier, client_id: CLAUDE.client_id })).body.error).toBe('invalid_grant')
  })

  it('what has run out is cleared: old codes, apps nobody said yes to, connections unused for 90 days; keys stay', async () => {
    const t = await connect()
    await owner.json('POST', `/api/agents/spaces/${ws}/keys`, { name: 'Script', access: 'read' })
    await ctx().db.insert(oauthClients).values([
      { id: 'oc_new', name: 'a', redirectUris: [BACK], createdAt: Date.now() },
      { id: 'oc_unused', name: 'a', redirectUris: [BACK], createdAt: Date.now() - 25 * 3600_000 },
      { id: 'oc_used', name: 'a', redirectUris: [BACK], createdAt: 1, usedAt: 2 },
    ])
    await sweepSignIns(Date.now(), true)
    const ids = (await ctx().db.select().from(oauthClients)).map((x) => x.id)
    expect(ids).toEqual(expect.arrayContaining(['oc_new', 'oc_used']))
    expect(ids).not.toContain('oc_unused')
    expect((await mcp(t.access_token)).status).toBe(200)
    await sweepSignIns(Date.now() + RENEW_MS + 1, true)
    expect((await ctx().db.select().from(agentKeys)).map((k) => k.name)).toEqual(['Script'])
    expect(await ctx().db.select().from(oauthCodes)).toHaveLength(0)
  })
})

describe('who an app is', () => {
  it('is read from its own document, kept a while, and must be about itself', async () => {
    await clientOf(CLAUDE.client_id)
    await clientOf(CLAUDE.client_id)
    expect(reads).toBe(1)
    await clientOf(CLAUDE.client_id, Date.now() + 299_000)
    expect(reads).toBe(1)
    await clientOf(CLAUDE.client_id, Date.now() + 301_000)
    expect(reads).toBe(2)
    for (const doc of ['{', 'null', JSON.stringify({ ...CLAUDE, client_id: 'https://claude.ai/other' }), JSON.stringify({ ...CLAUDE, redirect_uris: ['http://evil.example'] }), JSON.stringify({ ...CLAUDE, redirect_uris: 'https://claude.ai/x' })]) {
      setDocumentReader(async () => ({ text: doc, maxAgeMs: 0 }))
      await expect(clientOf(CLAUDE.client_id)).rejects.toBeInstanceOf(ClientRefused)
    }
    // one with no name is called by where it sends people
    setDocumentReader(async () => ({ text: JSON.stringify({ ...CLAUDE, client_name: undefined }), maxAgeMs: 0 }))
    expect((await clientOf(CLAUDE.client_id)).name).toBe('claude.ai')
  })

  it('addresses: one spelling, https, a path; back only to https or this computer', () => {
    expect(clientAddress(CLAUDE.client_id)).toBeTruthy()
    for (const bad of ['http://a.example/c', 'https://a.example', 'https://a.example/', 'https://a.example/c#x', 'https://u:p@a.example/c', 'https://a.example:8443/c', 'https://a.example/x/../c', 'https://A.example/c', 'https://10.0.0.1/c', 'https://[::1]/c']) expect([bad, clientAddress(bad)]).toEqual([bad, null])
    for (const bad of ['http://a.example/', 'javascript:alert(1)', 'data:text/html,x', 'app://x', 'https://u@a.example/', 'https://a.example/#x', '', 7, undefined]) expect([bad, redirectUrl(bad)]).toEqual([bad, null])
    expect(redirectAllowed('http://localhost:99/callback?x=1', ['http://localhost/callback'])).toBe(false)
    expect(redirectAllowed('http://127.0.0.1:99/callback', ['http://localhost/callback'])).toBe(false)
    expect(redirectAllowed('https://claude.ai:444/api/mcp/auth_callback', [BACK])).toBe(false)
  })

  it('its document is fetched only from the public internet, small, quickly and without following on', async () => {
    const seen: string[] = []
    const srv = http.createServer((req, res) => {
      seen.push(`${req.headers.host}${req.url}`)
      if (req.url === '/moved') return void res.writeHead(302, { location: '/ok' }).end()
      if (req.url === '/big') return void res.end('x'.repeat(40_000))
      if (req.url === '/slow') return
      res.writeHead(200, { 'cache-control': 'public, max-age=120' }).end('{"a":1}')
    })
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
    const { port } = srv.address() as AddressInfo
    const o = { plain: true, allowIp: () => true, resolve: async () => ['127.0.0.1'], ports: new Set([port]), timeoutMs: 400 }
    const at = (p: string) => new URL(`http://app.example:${port}${p}`)
    try {
      expect(await readDocument(at('/ok'), { ...o, timeoutMs: 5000 })).toEqual({ text: '{"a":1}', maxAgeMs: 120_000 })
      expect(seen).toEqual([`app.example:${port}/ok`])
      await expect(readDocument(at('/moved'), { ...o, timeoutMs: 5000 })).rejects.toThrow(/302/)
      await expect(readDocument(at('/big'), { ...o, timeoutMs: 5000 })).rejects.toThrow(/too big/)
      const asked = Date.now()
      await expect(readDocument(at('/slow'), o)).rejects.toThrow(/too long/)
      expect(Date.now() - asked).toBeLessThan(20_000)
      const before = seen.length
      await expect(readDocument(at('/ok'), { ...o, allowIp: undefined })).rejects.toThrow(/private or internal/)
      expect(seen).toHaveLength(before)
    } finally {
      srv.closeAllConnections()
      srv.close()
    }
  })
})
