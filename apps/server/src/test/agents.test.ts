// Agents (roadmap step 13a): /api/mcp speaks both eras of MCP on one address, with a key made in Settings → Agents that
// has its maker's rights in one space and no more; the tools read and edit that space's projects, each change one saved
// version, made again on the latest when someone saved meanwhile.
import { beforeAll, describe, expect, it } from 'vitest'
import { addAsset, addItem, createCaptionItem, createProject, createVideoItem, insertTrack, uid, type Asset, type Project } from '@producer/core'
import { and, eq } from 'drizzle-orm'
import { answer, headerValue, type McpServer } from '../agents/protocol'
import { jobForAgent, setAgentWait } from '../agents/common'
import { agentTools } from '../agents/tools'
import { TOOL_SCHEMAS } from '../ai/tools'
import { ctx } from '../context'
import { agentKeys, assets, auditLog, jobs, memberships, projectVersions, projects, users } from '../db/schema'
import { sha256 } from '../ids'
import { getJob } from '../jobs/queue'
import { resetLimits } from '../limits'
import { saveProjectDoc } from '../services/projects'
import { Client, setup, signup } from './helpers'

const MODERN = '2026-07-28'
const V = 'io.modelcontextprotocol/protocolVersion'
const CAPS = 'io.modelcontextprotocol/clientCapabilities'

let app: Awaited<ReturnType<typeof setup>>['app']
let owner: Client
let ws = ''
let ownerId = ''
let ownerEmail = ''
let key = ''
let readKey = ''

type Rpc = { status: number; body: any; headers: Headers } // eslint-disable-line @typescript-eslint/no-explicit-any

async function post(body: unknown, o: { key?: string | null; headers?: Record<string, string> } = {}): Promise<Rpc> {
  const k = o.key === undefined ? key : o.key
  const res = await app.request('/api/mcp', { method: 'POST', headers: { 'content-type': 'application/json', ...(k ? { authorization: `Bearer ${k}` } : {}), ...o.headers }, body: typeof body === 'string' ? body : JSON.stringify(body) })
  const text = await res.text()
  return { status: res.status, body: text ? JSON.parse(text) : undefined, headers: res.headers }
}

let n = 0
/** A request the older way. */
const old = (method: string, params?: unknown, o: Parameters<typeof post>[1] = {}) => post({ jsonrpc: '2.0', id: ++n, method, ...(params ? { params } : {}) }, o)
/** A request the 2026-07-28 way: everything on the request. */
const now = (method: string, params: Record<string, unknown> = {}, o: { headers?: Record<string, string | undefined>; meta?: Record<string, unknown>; key?: string } = {}) => {
  const headers: Record<string, string | undefined> = { 'mcp-protocol-version': MODERN, 'mcp-method': method, ...(params.name ? { 'mcp-name': String(params.name) } : {}), ...o.headers }
  return post(
    { jsonrpc: '2.0', id: ++n, method, params: { ...params, _meta: o.meta ?? { [V]: MODERN, [CAPS]: {}, 'io.modelcontextprotocol/clientInfo': { name: 'test-app', version: '1' } } } },
    { key: o.key, headers: Object.fromEntries(Object.entries(headers).filter(([, v]) => v !== undefined)) as Record<string, string> },
  )
}

/** Call a tool; its text (JSON read back when it is JSON). */
async function tool(name: string, args: Record<string, unknown> = {}, k = key) {
  const r = await old('tools/call', { name, arguments: args }, { key: k })
  expect(r.status).toBe(200)
  if (r.body.error) return { rpcError: r.body.error, isError: true, text: r.body.error.message, data: undefined }
  const text = r.body.result.content[0].text as string
  let data: any // eslint-disable-line @typescript-eslint/no-explicit-any
  try {
    data = JSON.parse(text)
  } catch {
    data = undefined
  }
  return { isError: !!r.body.result.isError, text, data }
}

const WORDS = 'So the first thing to know is this. Most launches stall in week two. We asked forty teams why.'
/** Words half a second each, a sentence at a time, a pause between. */
function transcript() {
  let t = 1
  return {
    language: 'en',
    engine: 'test',
    segments: WORDS.split(/(?<=\.) /).map((text) => {
      const words = text.split(' ').map((w) => {
        const x = { w, start: t, end: t + 0.4 }
        t += 0.5
        return x
      })
      t += 1.5
      return { start: words[0].start, end: words[words.length - 1].end, text, words }
    }),
  }
}

async function addRecording(o: { name?: string; kind?: string; workspaceId?: string; transcript?: boolean; status?: string; trashed?: boolean; duration?: number } = {}): Promise<string> {
  const id = uid('as')
  const at = Date.now()
  const kind = o.kind ?? 'video'
  await ctx()
    .db.insert(assets)
    .values({
      id,
      workspaceId: o.workspaceId ?? ws,
      kind,
      name: o.name ?? 'Talk.mp4',
      mime: kind === 'image' ? 'image/png' : 'video/mp4',
      status: o.status ?? 'ready',
      origin: 'upload',
      sourceKey: `ws/${ws}/assets/${id}/source.mp4`,
      meta: { ...(kind === 'image' ? {} : { duration: o.duration ?? 20, hasAudio: true }), width: 1920, height: 1080, ...(o.transcript ? { transcript: transcript() } : {}) },
      createdBy: ownerId,
      createdAt: at,
      updatedAt: at,
      trashedAt: o.trashed ? at : null,
    } as never)
  return id
}

async function makeProject(assetId?: string, name = 'Launch talk'): Promise<{ id: string; itemId?: string }> {
  let p: Project = createProject({ id: uid('p'), name })
  let itemId: string | undefined
  if (assetId) {
    const asset = { id: assetId, kind: 'video', name: 'Talk.mp4', duration: 20, width: 1920, height: 1080, url: '', mime: 'video/mp4' } as unknown as Asset
    p = addAsset(p, asset)
    const it = createVideoItem(asset, 0)
    itemId = it.id
    p = addItem(p, it)
  }
  const r = await owner.json('POST', '/api/projects', { workspaceId: ws, id: p.id, project: p })
  expect(r.status).toBe(200)
  return { id: p.id, itemId }
}

const versionsOf = (id: string) => ctx().db.select().from(projectVersions).where(eq(projectVersions.projectId, id)).orderBy(projectVersions.version)
const docOf = async (id: string) => (await ctx().db.select().from(projects).where(eq(projects.id, id)))[0]

async function member(role: 'viewer' | 'editor'): Promise<{ client: Client; id: string; email: string }> {
  const s = await signup(app, role)
  const id = (await ctx().db.select().from(users).where(eq(users.email, s.email)))[0].id
  await ctx().db.insert(memberships).values({ workspaceId: ws, userId: id, role, createdAt: Date.now() } as never)
  return { client: s.client, id, email: s.email }
}

const newKey = async (c: Client, access: string, name = 'My laptop') => c.json('POST', `/api/agents/spaces/${ws}/keys`, { name, access })

beforeAll(async () => {
  ;({ app } = await setup())
  const s = await signup(app, 'Ada')
  owner = s.client
  ws = s.workspaceId
  ownerEmail = s.email
  ownerId = (await ctx().db.select().from(users).where(eq(users.email, s.email)))[0].id
  key = (await newKey(owner, 'edit')).body.secret
  readKey = (await newKey(owner, 'read', 'Just looking')).body.secret
  setAgentWait(0)
})

describe('keys', () => {
  it('is shown once and kept only as a hash', async () => {
    expect(key).toMatch(/^psk_[A-Za-z0-9_-]{43}$/)
    const [row] = await ctx().db.select().from(agentKeys).where(eq(agentKeys.tokenHash, sha256(key)))
    expect(row).toMatchObject({ workspaceId: ws, userId: ownerId, access: 'edit', name: 'My laptop' })
    expect(JSON.stringify(row)).not.toContain(key)
    const list = await owner.json('GET', `/api/agents/spaces/${ws}`)
    expect(JSON.stringify(list.body)).not.toContain(key)
    expect(list.body.url).toMatch(/\/api\/mcp$/)
    expect(list.body.mayGive).toEqual(['edit', 'read'])
    expect(list.body.keys.map((k: { name: string }) => k.name)).toEqual(['Just looking', 'My laptop'])
    const audits = await ctx().db.select().from(auditLog).where(and(eq(auditLog.workspaceId, ws), eq(auditLog.kind, 'agent.key.created')))
    expect(audits).toHaveLength(2)
    expect(JSON.stringify(audits)).not.toContain(key)
  })

  it('says who is missing a key, and refuses one that isn’t ours, a device token and one in the address', async () => {
    const none = await old('ping', undefined, { key: null })
    expect(none.status).toBe(401)
    expect(none.headers.get('www-authenticate')).toMatch(/^Bearer /)
    expect((await old('ping', undefined, { key: `psk_${'x'.repeat(43)}` })).status).toBe(401)
    const res = await app.request(`/api/mcp?key=${key}&token=${key}`, { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }) })
    expect(res.status).toBe(401)
    // a signed-in browser isn't an agent
    expect((await owner.req('POST', '/api/mcp', { jsonrpc: '2.0', id: 1, method: 'ping' })).status).toBe(401)
  })

  it('gives a person at most twenty in a space', async () => {
    const e = await member('editor')
    const row = { workspaceId: ws, userId: e.id, name: 'x', access: 'read' as const, tokenHint: 'psk_x', createdAt: 1 }
    await ctx().db.insert(agentKeys).values(Array.from({ length: 20 }, (_, i) => ({ ...row, id: `ak_cap${i}`, tokenHash: `cap${i}` })))
    expect((await newKey(e.client, 'read')).status).toBe(409)
    await ctx().db.delete(agentKeys).where(eq(agentKeys.id, 'ak_cap0'))
    expect((await newKey(e.client, 'read')).status).toBe(200)
    await ctx().db.delete(agentKeys).where(eq(agentKeys.userId, e.id))
  })

  it('opens nothing but /api/mcp', async () => {
    const res = await app.request(`/api/projects?workspaceId=${ws}`, { headers: { authorization: `Bearer ${key}` } })
    expect(res.status).toBe(401)
  })

  it('takes the key as x-api-key, or without the word Bearer', async () => {
    expect((await old('ping', undefined, { key: null, headers: { 'x-api-key': key } })).status).toBe(200)
    expect((await old('ping', undefined, { key: null, headers: { authorization: key } })).status).toBe(200)
  })

  it('a viewer’s key only reads; an editor’s key only reads once they are a viewer; it ends when they leave', async () => {
    const v = await member('viewer')
    expect((await newKey(v.client, 'edit')).status).toBe(403)
    expect((await newKey(v.client, 'read')).status).toBe(200)
    const e = await member('editor')
    const k = (await newKey(e.client, 'edit', 'Ben')).body.secret
    expect((await tool('get_space', {}, k)).data.access).toBe('read and edit')
    await ctx().db.update(memberships).set({ role: 'viewer' }).where(and(eq(memberships.workspaceId, ws), eq(memberships.userId, e.id)))
    expect((await tool('get_space', {}, k)).data.access).toBe('read only')
    expect((await tool('create_project', { name: 'x' }, k)).isError).toBe(true)
    const list = await owner.json('GET', `/api/agents/spaces/${ws}`)
    expect(list.body.keys.find((x: { name: string }) => x.name === 'Ben').problem).toMatch(/only reads/)
    // removed from the space: the key is gone, and coming back doesn't bring it back
    expect((await owner.req('DELETE', `/api/workspaces/${ws}/members/${e.id}`)).status).toBe(200)
    expect((await old('ping', undefined, { key: k })).status).toBe(401)
    await ctx().db.insert(memberships).values({ workspaceId: ws, userId: e.id, role: 'editor', createdAt: Date.now() } as never)
    expect((await old('ping', undefined, { key: k })).status).toBe(401)
  })

  it('even a key left behind does nothing for someone who isn’t in the space, or whose account is disabled', async () => {
    const e = await member('editor')
    const k = (await newKey(e.client, 'edit', 'Left behind')).body.secret
    await ctx().db.update(users).set({ disabledAt: Date.now() }).where(eq(users.id, e.id))
    expect((await old('ping', undefined, { key: k })).status).toBe(401)
    await ctx().db.update(users).set({ disabledAt: null }).where(eq(users.id, e.id))
    expect((await old('ping', undefined, { key: k })).status).toBe(200)
    await ctx().db.delete(memberships).where(and(eq(memberships.workspaceId, ws), eq(memberships.userId, e.id)))
    expect((await old('ping', undefined, { key: k })).status).toBe(401)
  })

  it('signing out everywhere removes the person’s keys', async () => {
    const e = await member('editor')
    const k = (await newKey(e.client, 'edit', 'Everywhere')).body.secret
    expect((await e.client.req('POST', '/api/account/sign-out-everywhere', {})).status).toBe(200)
    expect((await old('ping', undefined, { key: k })).status).toBe(401)
    expect((await old('ping')).status).toBe(200)
  })

  it('people see and remove their own; owners see and remove everyone’s; strangers see nothing', async () => {
    const e = await member('editor')
    const made = (await newKey(e.client, 'read', 'Cara’s')).body
    const mine = await e.client.json('GET', `/api/agents/spaces/${ws}`)
    expect(mine.body.keys.map((k: { name: string }) => k.name)).toEqual(['Cara’s'])
    const ownersKey = (await ctx().db.select().from(agentKeys).where(eq(agentKeys.tokenHash, sha256(key))))[0]
    expect((await e.client.req('DELETE', `/api/agents/spaces/${ws}/keys/${ownersKey.id}`)).status).toBe(404)
    const stranger = await signup(app, 'Stranger')
    expect((await stranger.client.req('GET', `/api/agents/spaces/${ws}`)).status).toBe(404)
    // a key belongs to its space: asking through another space doesn't reach it
    expect((await stranger.client.req('DELETE', `/api/agents/spaces/${stranger.workspaceId}/keys/${made.key.id}`)).status).toBe(404)
    expect((await owner.req('DELETE', `/api/agents/spaces/${ws}/keys/${made.key.id}`)).status).toBe(200)
    expect((await old('ping', undefined, { key: made.secret })).status).toBe(401)
    const gone = await ctx().db.select().from(auditLog).where(and(eq(auditLog.workspaceId, ws), eq(auditLog.kind, 'agent.key.removed')))
    expect(gone[0]).toMatchObject({ target: 'Cara’s', data: { of: e.email } })
    expect((await owner.json('GET', `/api/workspaces/${ws}/audit`)).body.items.some((x: { kind: string }) => x.kind === 'agent.key.removed')).toBe(true)
  })

  it('shows when a key was last used and by what', async () => {
    await old('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'claude-ai', title: 'Claude <b>', version: '1' } }, { key: readKey })
    const k = (await owner.json('GET', `/api/agents/spaces/${ws}`)).body.keys.find((x: { name: string }) => x.name === 'Just looking')
    expect(k.lastApp).toBe('Claude b')
    expect(Date.now() - k.lastUsedAt).toBeLessThan(60_000)
  })

  it('has a limit per minute, its own', async () => {
    const limits = ctx().config.limits
    const was = limits.agentPerMinute
    await resetLimits()
    limits.agentPerMinute = 3
    try {
      for (let i = 0; i < 3; i++) expect((await old('ping', undefined, { key: readKey })).status).toBe(200)
      const r = await old('ping', undefined, { key: readKey })
      expect(r.status).toBe(429)
      expect(r.body.error.message).toMatch(/3 calls a minute/)
      expect((await old('ping')).status).toBe(200)
    } finally {
      limits.agentPerMinute = was
      await resetLimits()
    }
  })
})

describe('the protocol: versions that open with initialize', () => {
  it('agrees on a version it has, else offers its newest of them', async () => {
    for (const v of ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']) {
      const r = await old('initialize', { protocolVersion: v, capabilities: {}, clientInfo: { name: 'x', version: '1' } })
      expect(r.body.result).toMatchObject({ protocolVersion: v, capabilities: { tools: {} }, serverInfo: { name: 'producer-studio' } })
      expect(r.body.result.instructions).toMatch(/Producer Studio/)
    }
    expect((await old('initialize', { protocolVersion: '2020-01-01', capabilities: {} })).body.result.protocolVersion).toBe('2025-11-25')
    // no session is handed out
    expect((await old('initialize', { protocolVersion: '2025-11-25' })).headers.get('mcp-session-id')).toBeNull()
  })

  it('answers ping, 202 to a notification, and an unknown method as JSON-RPC does', async () => {
    expect((await old('ping')).body.result).toEqual({})
    const r = await post({ jsonrpc: '2.0', method: 'notifications/initialized' })
    expect(r).toMatchObject({ status: 202, body: undefined })
    expect((await old('resources/list')).body.error.code).toBe(-32601)
    expect((await old('tools/call', { name: 'rm_rf' })).body.error).toMatchObject({ code: -32602 })
    expect((await old('tools/call', { name: 'constructor' })).body.error).toMatchObject({ code: -32602 })
  })

  it('refuses a version header it doesn’t know, and what isn’t one message', async () => {
    const r = await old('tools/list', undefined, { headers: { 'mcp-protocol-version': '2031-01-01' } })
    expect(r).toMatchObject({ status: 400, body: { error: { code: -32022, data: { requested: '2031-01-01' } } } })
    expect((await old('tools/list', undefined, { headers: { 'mcp-protocol-version': '2025-06-18' } })).status).toBe(200)
    expect((await post('{nope')).body.error.code).toBe(-32700)
    expect((await post([{ jsonrpc: '2.0', id: 1, method: 'ping' }])).status).toBe(400)
    expect((await post({ jsonrpc: '2.0', id: null, method: 'ping' })).status).toBe(400)
  })

  it('has nothing to GET or DELETE, and refuses web pages it doesn’t know', async () => {
    const g = await app.request('/api/mcp', { headers: { authorization: `Bearer ${key}`, accept: 'text/event-stream' } })
    expect(g.status).toBe(405)
    expect(g.headers.get('allow')).toBe('POST')
    expect((await app.request('/api/mcp', { method: 'DELETE' })).status).toBe(405)
    expect((await old('ping', undefined, { headers: { origin: 'https://evil.example' } })).status).toBe(403)
    expect((await old('ping', undefined, { headers: { origin: 'null' } })).status).toBe(403)
    expect((await old('ping', undefined, { headers: { origin: 'https://claude.ai' } })).status).toBe(200)
  })
})

describe('the protocol: 2026-07-28, each request on its own', () => {
  it('discovers, lists and calls with complete results that name the server', async () => {
    const d = await now('server/discover')
    expect(d.status).toBe(200)
    expect(d.body.result).toMatchObject({ resultType: 'complete', capabilities: { tools: {} }, cacheScope: 'private' })
    expect(d.body.result.supportedVersions[0]).toBe(MODERN)
    expect(d.body.result.ttlMs).toBeGreaterThanOrEqual(0)
    expect(d.body.result._meta['io.modelcontextprotocol/serverInfo'].name).toBe('producer-studio')
    const l = await now('tools/list')
    expect(l.body.result).toMatchObject({ resultType: 'complete', cacheScope: 'private' })
    expect(l.body.result.tools.length).toBeGreaterThan(25)
    const c = await now('tools/call', { name: 'get_space', arguments: {} })
    expect(c.body.result.resultType).toBe('complete')
    expect(JSON.parse(c.body.result.content[0].text).access).toBe('read and edit')
  })

  it('wants the headers to say what the body says', async () => {
    for (const headers of [{ 'mcp-protocol-version': undefined }, { 'mcp-protocol-version': '2025-11-25' }, { 'mcp-method': undefined }, { 'mcp-method': 'tools/call' }]) {
      const r = await now('tools/list', {}, { headers })
      expect(r).toMatchObject({ status: 400, body: { error: { code: -32020 } } })
    }
    for (const name of [undefined, 'get_timeline', '=?base64?!!?=']) expect(await now('tools/call', { name: 'get_space' }, { headers: { 'mcp-name': name } })).toMatchObject({ status: 400, body: { error: { code: -32020 } } })
    const coded = `=?base64?${Buffer.from('get_space').toString('base64')}?=`
    expect((await now('tools/call', { name: 'get_space' }, { headers: { 'mcp-name': coded } })).status).toBe(200)
  })

  it('refuses a request without its version or capabilities, a version it lacks, and an unknown method with 404', async () => {
    expect(await now('tools/list', {}, { meta: {} })).toMatchObject({ status: 400, body: { error: { code: -32602 } } })
    expect((await now('tools/list', {}, { meta: { [CAPS]: {} } })).body.error).toMatchObject({ code: -32602, message: expect.stringContaining(V) })
    // one message at a time, and it says so
    expect(await post([{ jsonrpc: '2.0', id: 1, method: 'ping' }])).toMatchObject({ status: 400, body: { error: { message: expect.stringMatching(/one message at a time/) } } })
    expect(await now('tools/list', {}, { meta: { [V]: MODERN } })).toMatchObject({ status: 400, body: { error: { code: -32602 } } })
    const r = await now('tools/list', {}, { meta: { [V]: '1900-01-01', [CAPS]: {} }, headers: { 'mcp-protocol-version': '1900-01-01' } })
    expect(r).toMatchObject({ status: 400, body: { error: { code: -32022, data: { requested: '1900-01-01' } } } })
    expect(r.body.error.data.supported).toContain(MODERN)
    expect(await now('ping')).toMatchObject({ status: 404, body: { error: { code: -32601 } } })
  })

  it('reads a header value sent as Base64', () => {
    expect(headerValue('plain')).toBe('plain')
    expect(headerValue(`=?base64?${Buffer.from('Héllo').toString('base64')}?=`)).toBe('Héllo')
    expect(headerValue('=?base64?/w==?=')).toBeNull()
  })

  it('a tool that throws is a server fault, not an answer', async () => {
    const server: McpServer = { info: { name: 'x', title: 'x', version: '1' }, instructions: '', tools: () => [], callTool: async () => { throw new Error('boom') } }
    await expect(answer(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'a' } }), () => undefined, server)).rejects.toThrow('boom')
  })
})

describe('the tools', () => {
  it('offers the editing tools with a project id, and only the reading ones to a key that reads', async () => {
    const all = agentTools('edit')
    const read = agentTools('read')
    expect(read.every((t) => t.annotations.readOnlyHint)).toBe(true)
    expect(read.map((t) => t.name)).toEqual(['get_space', 'list_projects', 'get_timeline', 'get_transcript', 'list_recordings', 'search_footage', 'get_recording_lines', 'get_job', 'list_exports', 'get_post', 'get_results', 'get_rough_cut', 'list_recipes', 'get_review_notes', 'find_guide', 'get_names'])
    for (const name of Object.keys(TOOL_SCHEMAS)) expect(all.some((t) => t.name === name)).toBe(name !== 'offer_rule')
    for (const t of all) {
      expect(t.inputSchema.type).toBe('object')
      expect(t.title && t.description).toBeTruthy()
    }
    expect(new Set(all.map((t) => t.name)).size).toBe(all.length)
    const trans = all.find((t) => t.name === 'add_transition')!
    expect(trans.inputSchema.required).toEqual(['projectId', 'itemId', 'type'])
    // nothing that deletes a project or media, invites, pays or changes settings
    expect(all.filter((t) => /project|media|recording|space/.test(t.name)).map((t) => t.name)).toEqual(['get_space', 'list_projects', 'list_recordings', 'get_recording_lines', 'create_project', 'add_media', 'transcribe_recording'])
    const listed = await old('tools/list', undefined, { key: readKey })
    expect(listed.body.result.tools).toHaveLength(16)
    const refused = await tool('split_at', { projectId: 'x', time: 1 }, readKey)
    expect(refused).toMatchObject({ isError: true })
    expect(refused.text).toMatch(/only reads/)
  })

  it('answers “how do I…” from Producer’s own guides, and reads and adds to the space’s names (step 27)', async () => {
    const g = await tool('find_guide', { query: 'how do I add captions' }, readKey)
    expect(g.isError).toBeFalsy()
    expect(g.data.guides.length).toBeGreaterThan(0)
    expect(g.data.guides[0].title).toMatch(/caption/i)
    expect(g.data.guides[0].steps.join(' ')).toMatch(/\*\*.+\*\*/)
    // the website's guides only: a desktop-only one isn't offered
    const { GUIDES } = await import('@producer/core')
    const desk = GUIDES.find((x) => x.edition === 'desktop')
    if (desk) expect((await tool('find_guide', { query: desk.title }, readKey)).data.guides?.map((x: { id: string }) => x.id) ?? []).not.toContain(desk.id)
    // no guide for it: it says so, with what the guides cover
    const none = await tool('find_guide', { query: 'zebra spaceship' }, readKey)
    expect(none.data).toMatchObject({ none: true, titles: expect.arrayContaining([GUIDES[0].title]) })
    expect((await tool('get_names', {}, readKey)).data).toMatchObject({ names: [], note: expect.stringMatching(/Settings → Names/) })
    // adding takes a key that edits
    expect((await tool('add_name', { right: 'Kokoro' }, readKey)).text).toMatch(/only reads/)
    const added = await tool('add_name', { right: 'Kokoro', heardAs: ['coke roll'] })
    expect(added.data).toMatchObject({ ok: true, added: true, name: 'Kokoro', heardAs: ['coke roll'] })
    expect((await tool('add_name', { right: 'kokoro', heardAs: ['cocoa row'] })).data).toMatchObject({ added: false, heardAs: ['coke roll', 'cocoa row'] })
    expect((await tool('get_names', {}, readKey)).data.names).toEqual([{ name: 'kokoro', heardAs: ['coke roll', 'cocoa row'] }])
    // the same list the website shows, added by the person who made the key
    const site = await owner.json('GET', `/api/workspaces/${ws}/names`)
    expect(site.body.names[0]).toMatchObject({ right: 'kokoro', createdBy: ownerId })
    expect((await tool('add_name', { right: 'K' })).isError).toBe(true)
  })

  it('finds a moment by what is said, with the time add_media takes, and never another space’s', async () => {
    const rec = await addRecording({ name: 'Interview.mp4', transcript: true })
    const other = await signup(app, 'Other footage')
    await addRecording({ workspaceId: other.workspaceId, name: 'Theirs.mp4', transcript: true })
    const r = await tool('search_footage', { query: 'launches' }, readKey)
    expect(r.isError).toBeFalsy()
    const mine = r.data.says.find((m: { assetId: string }) => m.assetId === rec)
    expect(mine).toMatchObject({ recording: 'Interview.mp4', kind: 'video', in: expect.any(Number), until: expect.any(Number), said: expect.stringContaining('launches') })
    expect(r.text).not.toContain('Theirs')
    // no picture model here: it says so instead of "nothing found"
    expect(r.data.note).toMatch(/Pictures can’t be searched/)
    expect((await tool('search_footage', { query: 'Interview' })).data.named).toEqual([{ assetId: rec, recording: 'Interview.mp4', kind: 'video' }])
  })

  it('lists the space’s projects and recordings, and never another space’s or the trash', async () => {
    const other = await signup(app, 'Other')
    const theirs = await addRecording({ workspaceId: other.workspaceId, name: 'Secret.mp4', transcript: true })
    const theirProject = (await other.client.json('POST', '/api/projects', { workspaceId: other.workspaceId, name: 'Secret plan' })).body.summary.id
    const rec = await addRecording({ name: '100%_done.mp4', transcript: true })
    await addRecording({ name: '100 percent done.mp4' })
    await addRecording({ name: 'Binned.mp4', trashed: true })
    const all = await tool('list_recordings')
    const names = all.data.recordings.map((r: { name: string }) => r.name)
    expect(names).toContain('100%_done.mp4')
    expect(names).not.toContain('Secret.mp4')
    expect(names).not.toContain('Binned.mp4')
    expect(all.text).not.toContain('launches')
    // % and _ in a search are themselves
    expect((await tool('list_recordings', { query: '%_' })).data.recordings).toEqual([expect.objectContaining({ id: rec, transcript: true, seconds: 20 })])
    expect((await tool('list_recordings', { limit: 1 })).data).toMatchObject({ recordings: [expect.anything()], more: expect.any(String) })

    const { id } = await makeProject(rec, 'Quarter update')
    const binned = (await makeProject(rec, 'Binned update')).id
    await owner.req('PATCH', `/api/projects/${binned}`, { trashed: true })
    const list = await tool('list_projects', { query: 'update' })
    expect(list.data.projects).toEqual([expect.objectContaining({ id, name: 'Quarter update', seconds: 20, url: expect.stringMatching(new RegExp(`/edit/${id}$`)) })])
    for (const [name, args] of [['get_timeline', { projectId: theirProject }], ['split_at', { projectId: theirProject, time: 1 }], ['add_media', { projectId: theirProject, assetId: rec }], ['add_media', { projectId: id, assetId: theirs }], ['get_recording_lines', { assetId: theirs }], ['transcribe_recording', { assetId: theirs }], ['create_project', { name: 'x', assetIds: [theirs] }], ['get_timeline', { projectId: binned }]] as const) {
      const r = await tool(name, args)
      expect(r.isError, name).toBe(true)
      expect(r.text).toMatch(/in this space|in the trash/)
      expect(r.text).not.toContain('Secret')
    }
  })

  it('reads a timeline, a recording’s numbered lines and an item’s words', async () => {
    const rec = await addRecording({ transcript: true })
    const { id, itemId } = await makeProject(rec)
    const t = await tool('get_timeline', { projectId: id })
    expect(t.data).toMatchObject({ id, name: 'Launch talk', duration: 20 })
    expect(t.data.playhead).toBeUndefined()
    expect(t.data.tracks.find((x: { main?: boolean }) => x.main).items[0]).toMatchObject({ id: itemId, start: 0, end: 20 })
    const lines = await tool('get_recording_lines', { assetId: rec })
    expect(lines.text.split('\n')[0]).toMatch(/“Talk.mp4”, 0:20 long, 3 lines, language en/)
    expect(lines.text.split('\n')[2]).toMatch(/^1 \[[\d.]+–[\d.]+\] Most launches stall in week two\.$/)
    const one = await tool('get_recording_lines', { assetId: rec, fromLine: 1, toLine: 1 })
    expect(one.text.split('\n')).toHaveLength(2)
    expect((await tool('get_recording_lines', { assetId: rec, fromLine: 9 })).text).toMatch(/3 lines, numbered 0 to 2/)
    const words = await tool('get_transcript', { projectId: id, itemId })
    expect(words.data.words[0]).toEqual(['So', 1, 1.4])
    expect((await tool('get_transcript', { projectId: id, itemId, from: 1.5, to: 2.5 })).data.words.map((w: string[]) => w[0])).toEqual(['the', 'first'])
  })

  it('shows only the first caption lines unless asked', async () => {
    const rec = await addRecording({ transcript: true })
    const { id } = await makeProject(rec)
    expect((await tool('generate_captions', { projectId: id })).isError).toBe(false)
    const cap = (d: { tracks: Array<{ kind: string; items: unknown[]; captionLines?: number }> }) => d.tracks.find((x) => x.kind === 'caption')!
    const all = cap((await tool('get_timeline', { projectId: id, captions: true })).data)
    const some = cap((await tool('get_timeline', { projectId: id })).data)
    if (all.items.length > 5) expect(some).toMatchObject({ captionLines: all.items.length, items: expect.any(Array) })
    expect(some.items.length).toBe(Math.min(5, all.items.length))
  })

  it('each change is one saved version, with the key’s name; the project before the first is kept', async () => {
    const rec = await addRecording({ transcript: true })
    const { id, itemId } = await makeProject(rec)
    const r = await tool('split_at', { projectId: id, time: 5 })
    expect(r.data).toMatchObject({ ok: true, change: 'Split at 5s' })
    await tool('add_text', { projectId: id, text: 'Hello', start: 0, duration: 2 })
    const row = await docOf(id)
    expect(row.version).toBe(3)
    expect(row.doc.tracks.find((t) => t.main)!.items).toHaveLength(2)
    const v = await versionsOf(id)
    expect(v.map((x) => [x.version, x.label, x.note])).toEqual([
      [1, 'before-ai', null],
      [2, 'autosave', 'Agent “My laptop”: Split at 5s'],
      [3, 'autosave', 'Agent “My laptop”: Added text "Hello" at 0s'],
    ])
    expect(v[2].createdBy).toBe(ownerId)
    // a tool that can't do it says so and saves nothing
    const bad = await tool('split_at', { projectId: id, time: 500 })
    expect(bad.isError).toBe(true)
    expect((await tool('trim_item', { projectId: id, itemId, edge: 'middle', time: 1 })).text).toMatch(/Invalid input for trim_item/)
    expect((await docOf(id)).version).toBe(3)
  })

  it('shows the first few caption lines, or all of them when asked', async () => {
    let p = createProject({ name: 'Captioned' })
    const track = insertTrack(p, 'caption')
    for (let i = 0; i < 8; i++) p = addItem(p, createCaptionItem(i, 1, `Line ${i}`), track.id)
    expect((await owner.json('POST', '/api/projects', { workspaceId: ws, id: p.id, project: p })).status).toBe(200)
    const lines = async (args: object) => (await tool('get_timeline', { projectId: p.id, ...args })).data.tracks.find((t: { kind: string }) => t.kind === 'caption')
    const few = await lines({})
    expect(few.items).toHaveLength(5)
    expect(few).toMatchObject({ captionLines: 8, note: expect.stringMatching(/captions: true/) })
    expect((await lines({ captions: true })).items).toHaveLength(8)
  })

  /** A job of this kind for a clip, once the tool has asked for it. */
  async function asked(kind: string) {
    for (let i = 0; i < 200; i++) {
      const [j] = await ctx().db.select().from(jobs).where(and(eq(jobs.workspaceId, ws), eq(jobs.kind, kind), eq(jobs.status, 'queued'))).limit(1)
      if (j) return j
      await new Promise((r) => setTimeout(r, 20))
    }
    throw new Error(`no ${kind} job`)
  }
  const ended = (id: string, set: Record<string, unknown>) => ctx().db.update(jobs).set(set as never).where(eq(jobs.id, id))

  it('a save someone made while the tool worked is kept: the change is made again on it, the slow work once', async () => {
    const rec = await addRecording({ name: 'Quiet.mp4' })
    // no sound: its transcript needs no speech model, so the job is asked for here
    await ctx().db.update(assets).set({ meta: { duration: 20, hasAudio: false } } as never).where(eq(assets.id, rec))
    const { id, itemId } = await makeProject(rec)
    setAgentWait(10_000)
    try {
      const going = tool('remove_filler_words', { projectId: id, itemId })
      const job = await asked('ai.transcribe')
      const row = await docOf(id)
      await saveProjectDoc(id, { ...row.doc, background: '#123456' }, row.version, { userId: ownerId })
      const t = transcript()
      t.segments[0].words[1].w = 'um'
      await ctx().db.update(assets).set({ meta: { duration: 20, hasAudio: false, transcript: t } } as never).where(eq(assets.id, rec))
      await ended(job.id, { status: 'done' })
      const r = await going
      expect(r.isError, r.text).toBe(false)
      const after = await docOf(id)
      expect(after.doc.background).toBe('#123456')
      expect(after.doc.tracks.find((x) => x.main)!.items.length).toBeGreaterThan(1)
      expect(after.version).toBe(3)

      // a voiceover: made once, though the change is made twice
      const voice = await addRecording({ name: 'Voice.wav', kind: 'audio', duration: 4 })
      const speaking = tool('add_voiceover', { projectId: id, text: 'Hello there' })
      const tts = await asked('ai.tts')
      const was = await docOf(id)
      await saveProjectDoc(id, { ...was.doc, background: '#654321' }, was.version, { userId: ownerId })
      await ended(tts.id, { status: 'done', result: { asset: { asset: { id: voice } }, duration: 4 } })
      const said = await speaking
      expect(said.isError, said.text).toBe(false)
      const doc = (await docOf(id)).doc
      expect(doc.background).toBe('#654321')
      expect(doc.tracks.flatMap((x) => x.items).filter((x) => x.type === 'audio')).toHaveLength(1)
      expect(await ctx().db.select().from(jobs).where(and(eq(jobs.projectId, id), eq(jobs.kind, 'ai.tts')))).toHaveLength(1)
    } finally {
      setAgentWait(0)
    }
  })

  it('asks for a transcript once, and says when it couldn’t be made', async () => {
    const rec = await addRecording({ name: 'Quiet two.mp4' })
    await ctx().db.update(assets).set({ meta: { duration: 20, hasAudio: false } } as never).where(eq(assets.id, rec))
    const first = await tool('get_recording_lines', { assetId: rec })
    expect(first.text).toMatch(/is being transcribed \(job \S+, 0%\)/)
    const again = (await tool('transcribe_recording', { assetId: rec })).data
    expect(first.text).toContain(again.jobId)
    expect(again.status).toBe('queued')
    setAgentWait(10_000)
    try {
      const going = tool('get_recording_lines', { assetId: rec })
      await new Promise((r) => setTimeout(r, 100))
      await ended(again.jobId, { status: 'error', error: 'The file has no speech we can read' })
      expect((await going).text).toMatch(/couldn’t be transcribed: /)
    } finally {
      setAgentWait(0)
    }
  })

  it('three agents at once lose no change', async () => {
    const { id } = await makeProject()
    const all = await Promise.all(['one', 'two', 'three'].map((text, i) => tool('add_text', { projectId: id, text, start: i * 3, duration: 2 })))
    expect(all.map((r) => r.isError)).toEqual([false, false, false])
    const texts = (await docOf(id)).doc.tracks.flatMap((t) => t.items).map((x) => (x as { text?: string }).text).filter(Boolean)
    expect(texts.sort()).toEqual(['one', 'three', 'two'])
    expect((await docOf(id)).version).toBe(4)
  })

  it('makes a project with recordings end to end, and puts media on a timeline', async () => {
    const a = await addRecording({ name: 'A.mp4' })
    const b = await addRecording({ name: 'B.mp4', duration: 8 })
    const pic = await addRecording({ name: 'Logo.png', kind: 'image' })
    const song = await addRecording({ name: 'Song.mp3', kind: 'audio', duration: 60 })
    const made = await tool('create_project', { name: 'Recap', aspect: '9:16', assetIds: [a, b] })
    expect(made.data).toMatchObject({ ok: true, seconds: 28, url: expect.stringContaining('/edit/') })
    const id = made.data.projectId
    const row = await docOf(id)
    expect(row).toMatchObject({ name: 'Recap', width: 1080, height: 1920, createdBy: ownerId, workspaceId: ws })
    const end = await tool('add_media', { projectId: id, assetId: a, in: 4, duration: 3 })
    expect(end.data).toMatchObject({ start: 28, seconds: 3, duration: 31 })
    const over = await tool('add_media', { projectId: id, assetId: pic, on: 'overlay', start: 2 })
    expect(over.data).toMatchObject({ start: 2, seconds: 5 })
    const again = await tool('add_media', { projectId: id, assetId: pic, on: 'overlay', start: 4 })
    expect(again.isError).toBe(false)
    expect((await tool('add_media', { projectId: id, assetId: song, duration: 31 })).data).toMatchObject({ start: 0, seconds: 31 })
    expect((await tool('add_media', { projectId: id, assetId: song, on: 'main' })).isError).toBe(true)
    expect((await tool('add_media', { projectId: id, assetId: b, in: 30 })).text).toMatch(/8 seconds long/)
    // more than is left of it: what is left
    expect((await tool('add_media', { projectId: id, assetId: b, in: 5, duration: 60 })).data).toMatchObject({ seconds: 3 })
    const doc = (await docOf(id)).doc
    expect(doc.tracks.find((t) => t.main)!.items.map((i) => i.start)).toEqual([0, 20, 28, 31])
    const where = doc.tracks.filter((t) => t.items.some((i) => i.type === 'image'))
    expect(where).toHaveLength(2)
    expect(where.every((t) => !t.main && t.kind === 'overlay')).toBe(true)
    expect(doc.tracks.find((t) => t.items.some((i) => i.type === 'audio'))!.kind).toBe('audio')
    // an overlay on an empty project stays off the main track
    const blank = await makeProject()
    await tool('add_media', { projectId: blank.id, assetId: pic, on: 'overlay', start: 3 })
    expect((await docOf(blank.id)).doc.tracks.find((t) => t.main)!.items).toHaveLength(0)
    expect((await tool('add_media', { projectId: id, assetId: await addRecording({ status: 'processing' }) })).text).toMatch(/still being processed/)
  })

  it('a key that only reads starts no transcription', async () => {
    const rec = await addRecording({ name: 'Silent so far.mp4' })
    const r = await tool('get_recording_lines', { assetId: rec }, readKey)
    expect(r.text).toMatch(/has no transcript yet, and this connection only reads/)
    const { id, itemId } = await makeProject(rec)
    expect((await tool('get_transcript', { projectId: id, itemId }, readKey)).isError).toBe(true)
    expect((await ctx().db.select().from(jobs).where(eq(jobs.kind, 'ai.transcribe'))).filter((j) => (j.input as { assetId: string }).assetId === rec)).toHaveLength(0)
  })

  it('says how slow work is going, in this space only', async () => {
    const at = Date.now()
    const row = { kind: 'ai.tts', input: {}, userId: ownerId, attempts: 0, createdAt: at, updatedAt: at, runAfter: 0 }
    await ctx().db.insert(jobs).values([
      { ...row, id: 'j_mine', workspaceId: ws, status: 'running', progress: 0.4, message: 'Generating voice' },
      { ...row, id: 'j_done', workspaceId: ws, status: 'done', progress: 1, message: 'ok', result: { asset: { asset: { id: 'as_voice', transcript: 'long' } }, duration: 3.217 } },
      { ...row, id: 'j_theirs', workspaceId: 'ws_other', status: 'running', progress: 0, message: 'Secret' },
    ] as never)
    expect((await tool('get_job', { jobId: 'j_mine' })).data).toEqual({ jobId: 'j_mine', kind: 'ai.tts', status: 'running', progress: '40%', message: 'Generating voice' })
    expect((await tool('get_job', { jobId: 'j_done' })).data).toEqual({ jobId: 'j_done', kind: 'ai.tts', status: 'done', assetId: 'as_voice', seconds: 3.22 })
    expect((await tool('get_job', { jobId: 'j_theirs' })).text).toMatch(/No job/)
    expect(jobForAgent((await getJob('j_mine'))!).status).toBe('running')
  })

  it('a voiceover that takes long answers with its job, and changes nothing', async () => {
    const { id } = await makeProject()
    const r = await tool('add_voiceover', { projectId: id, text: 'Hello there' })
    expect(r.isError).toBe(true)
    const job = r.text.match(/job (\S+)\)/)?.[1]
    expect((await getJob(job!))).toMatchObject({ kind: 'ai.tts', workspaceId: ws, userId: ownerId, projectId: id })
    expect((await docOf(id)).version).toBe(1)
  })

  it('spends none of the space’s AI', async () => {
    expect(ownerEmail).toBeTruthy()
    const kinds = new Set((await ctx().db.select({ k: jobs.kind }).from(jobs).where(eq(jobs.workspaceId, ws))).map((x) => x.k))
    for (const k of kinds) expect(['ai.tts', 'ai.transcribe', 'asset.process']).toContain(k)
  })
})

describe('a deleted space', () => {
  it('takes its keys with it', async () => {
    const made = await owner.json('POST', '/api/workspaces', { name: 'Short-lived' })
    const id = made.body.id ?? made.body.workspace?.id
    const k = (await owner.json('POST', `/api/agents/spaces/${id}/keys`, { name: 'x', access: 'edit' })).body.secret
    expect((await old('ping', undefined, { key: k })).status).toBe(200)
    expect((await owner.req('DELETE', `/api/workspaces/${id}`, { name: 'Short-lived', password: 'correct-horse-1' })).status).toBe(200)
    expect((await old('ping', undefined, { key: k })).status).toBe(401)
    expect(await ctx().db.select().from(agentKeys).where(eq(agentKeys.workspaceId, id))).toHaveLength(0)
  })
})
