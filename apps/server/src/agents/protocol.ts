// MCP, the Model Context Protocol, as a server of tools over HTTP (roadmap step 13a): what a POST to /api/mcp means and
// what is answered. Both eras on one address: revision 2026-07-28, where every request carries its version and there is
// no handshake or session, and the revisions before it that open with `initialize` (served without a session either: the
// key on each request says who is calling). Answers are plain JSON, never a stream. Pure: the tools are given.

/** Revisions where each request carries its version in `_meta` and headers. */
export const MODERN = ['2026-07-28'] as const
/** Revisions that open with `initialize`, newest first. */
export const LEGACY = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'] as const
export const SUPPORTED: readonly string[] = [...MODERN, ...LEGACY]

const VERSION_KEY = 'io.modelcontextprotocol/protocolVersion'
const CAPS_KEY = 'io.modelcontextprotocol/clientCapabilities'
const CLIENT_KEY = 'io.modelcontextprotocol/clientInfo'
const SERVER_KEY = 'io.modelcontextprotocol/serverInfo'

/** JSON-RPC and MCP error codes. */
export const E = { parse: -32700, request: -32600, method: -32601, params: -32602, internal: -32603, headers: -32020, version: -32022 } as const

export interface AgentTool {
  name: string
  title: string
  description: string
  inputSchema: Record<string, unknown>
  annotations: { readOnlyHint: boolean; destructiveHint: boolean; idempotentHint?: boolean; openWorldHint: boolean }
}

/** A picture beside the words, for a chat that can show or look at one. */
export interface ToolPicture {
  /** What it is of. */
  name: string
  /** Base64. */
  data: string
  mimeType: string
}

export interface ToolAnswer {
  text: string
  pictures?: ToolPicture[]
  isError?: boolean
}

/** What the server offers the caller, and how a tool runs. `callTool` answers null for a tool that isn't there. */
export interface McpServer {
  info: { name: string; title: string; version: string }
  instructions: string
  tools(): AgentTool[]
  callTool(name: string, args: Record<string, unknown>): Promise<ToolAnswer | null>
}

export interface McpReply {
  /** 202 has no body. */
  status: number
  body?: Record<string, unknown>
  /** What the app calling calls itself, when it said. */
  app?: unknown
}

type Id = string | number
const obj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

export const rpcError = (id: Id | null, code: number, message: string, data?: unknown) => ({ jsonrpc: '2.0', id, error: { code, message, ...(data !== undefined ? { data } : {}) } })

/** A header value as it was before the client made it safe for a header (`=?base64?…?=`); null when it can't be read. */
export function headerValue(v: string): string | null {
  const m = v.match(/^=\?base64\?([A-Za-z0-9+/]*={0,2})\?=$/)
  if (!m) return v.startsWith('=?base64?') && v.endsWith('?=') ? null : v
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(m[1], 'base64'))
  } catch {
    return null
  }
}

/** Answer one POST body. `header` reads a request header. */
export async function answer(raw: string, header: (name: string) => string | undefined, server: McpServer): Promise<McpReply> {
  let msg: unknown
  try {
    msg = JSON.parse(raw)
  } catch {
    return { status: 400, body: rpcError(null, E.parse, 'The body isn’t JSON') }
  }
  if (Array.isArray(msg)) return { status: 400, body: rpcError(null, E.request, 'Send one message at a time: batches aren’t supported') }
  if (!obj(msg) || msg.jsonrpc !== '2.0') return { status: 400, body: rpcError(null, E.request, 'Not a JSON-RPC 2.0 message') }
  // an answer to something the server asked: it asks nothing
  if (typeof msg.method !== 'string') return 'result' in msg || 'error' in msg ? { status: 202 } : { status: 400, body: rpcError(null, E.request, 'The message has no method') }
  const method = msg.method
  // notifications (initialized, cancelled) have no id and no answer
  if (msg.id === undefined) return { status: 202 }
  if (typeof msg.id !== 'string' && typeof msg.id !== 'number') return { status: 400, body: rpcError(null, E.request, 'The id has to be text or a number') }
  const id = msg.id
  if (msg.params !== undefined && !obj(msg.params)) return { status: 400, body: rpcError(id, E.params, 'params has to be an object') }
  const params = (msg.params ?? {}) as Record<string, unknown>
  const meta = obj(params._meta) ? params._meta : {}
  const said = header('mcp-protocol-version')

  const unsupported = (requested: unknown): McpReply => ({ status: 400, body: rpcError(id, E.version, 'Unsupported protocol version', { supported: SUPPORTED, requested }) })
  const modern = meta[VERSION_KEY] !== undefined || (said !== undefined && (MODERN as readonly string[]).includes(said))
  if (!modern) {
    if (said !== undefined && method !== 'initialize' && !(LEGACY as readonly string[]).includes(said)) return unsupported(said)
    return legacy(id, method, params, server)
  }

  // ---- 2026-07-28: each request on its own ----
  const bad = (code: number, message: string): McpReply => ({ status: 400, body: rpcError(id, code, message) })
  const version = meta[VERSION_KEY]
  if (typeof version !== 'string') return bad(E.params, `_meta needs ${VERSION_KEY}`)
  if (!obj(meta[CAPS_KEY])) return bad(E.params, `_meta needs ${CAPS_KEY}`)
  if (said !== version) return bad(E.headers, `Header mismatch: MCP-Protocol-Version ${said === undefined ? 'is missing' : `is '${said}'`}, the body says '${version}'`)
  if (!(MODERN as readonly string[]).includes(version)) return unsupported(version)
  const named = header('mcp-method')
  if (named !== method) return bad(E.headers, `Header mismatch: Mcp-Method ${named === undefined ? 'is missing' : `is '${named}'`}, the body says '${method}'`)
  if (method === 'tools/call') {
    const h = header('mcp-name')
    const name = h === undefined ? undefined : headerValue(h)
    if (name === undefined || name === null || name !== params.name) return bad(E.headers, `Header mismatch: Mcp-Name ${h === undefined ? 'is missing' : name === null ? 'can’t be read' : `is '${name}'`}, the body says '${String(params.name)}'`)
  }
  const client = meta[CLIENT_KEY]
  const app = obj(client) ? (client.title ?? client.name) : undefined
  const done = (result: Record<string, unknown>): McpReply => ({ status: 200, app, body: { jsonrpc: '2.0', id, result: { resultType: 'complete', ...result, _meta: { [SERVER_KEY]: server.info } } } })
  switch (method) {
    case 'server/discover':
      return done({ supportedVersions: SUPPORTED, capabilities: { tools: {} }, instructions: server.instructions, ttlMs: 300_000, cacheScope: 'private' })
    case 'tools/list':
      // what is listed depends on the key
      return done({ tools: server.tools(), ttlMs: 300_000, cacheScope: 'private' })
    case 'tools/call': {
      const r = await call(id, params, server)
      return 'error' in r ? { status: 200, body: r.error, app } : done(r.result)
    }
    default:
      return { status: 404, app, body: rpcError(id, E.method, `Unknown method ${method}`) }
  }
}

/** The revisions that open with `initialize`. */
async function legacy(id: Id, method: string, params: Record<string, unknown>, server: McpServer): Promise<McpReply> {
  const done = (result: Record<string, unknown>, app?: unknown): McpReply => ({ status: 200, app, body: { jsonrpc: '2.0', id, result } })
  switch (method) {
    case 'initialize': {
      const asked = params.protocolVersion
      const client = params.clientInfo
      // a version we don't have is answered with the newest of these we do; the client decides whether it can go on
      const protocolVersion = typeof asked === 'string' && (LEGACY as readonly string[]).includes(asked) ? asked : LEGACY[0]
      return done({ protocolVersion, capabilities: { tools: {} }, serverInfo: server.info, instructions: server.instructions }, obj(client) ? (client.title ?? client.name) : undefined)
    }
    case 'ping':
      return done({})
    case 'tools/list':
      return done({ tools: server.tools() })
    case 'tools/call': {
      const r = await call(id, params, server)
      return 'error' in r ? { status: 200, body: r.error } : done(r.result)
    }
    default:
      return { status: 200, body: rpcError(id, E.method, `Unknown method ${method}`) }
  }
}

async function call(id: Id, params: Record<string, unknown>, server: McpServer): Promise<{ result: Record<string, unknown> } | { error: Record<string, unknown> }> {
  const { name, arguments: args } = params
  if (typeof name !== 'string') return { error: rpcError(id, E.params, 'tools/call needs the tool’s name') }
  if (args !== undefined && args !== null && !obj(args)) return { error: rpcError(id, E.params, 'arguments has to be an object') }
  const r = await server.callTool(name, (args as Record<string, unknown> | null | undefined) ?? {})
  if (!r) return { error: rpcError(id, E.params, `Unknown tool: ${name}`) }
  return { result: { content: [{ type: 'text', text: r.text }, ...(r.pictures ?? []).flatMap((p) => [{ type: 'text', text: `A picture of “${p.name}”:` }, { type: 'image', data: p.data, mimeType: p.mimeType }])], ...(r.isError ? { isError: true } : {}) } }
}
