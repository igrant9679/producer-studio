// Agents (roadmap step 13): an AI app a person already uses (Claude, or any other that speaks MCP, the Model Context
// Protocol) connected to one of their spaces, reading and editing its projects as them. Shared by the server
// (apps/server/src/agents) and Settings → Agents.

/** What a connection may do. */
export type AgentAccess = 'read' | 'edit'

export const AGENT_ACCESS: ReadonlyArray<{ id: AgentAccess; name: string; hint: string }> = [
  { id: 'edit', name: 'Read and edit', hint: 'Sees the space’s projects and recordings, makes projects and changes the ones there.' },
  { id: 'read', name: 'Read only', hint: 'Sees the space’s projects, recordings and transcripts. Changes nothing.' },
]

/** A key as people see it: never the key itself. */
export interface AgentKeyView {
  id: string
  name: string
  access: AgentAccess
  /** The key's first characters, to tell keys apart. Empty for an app that signed in. */
  hint: string
  /** An app that signed in instead of using a key: where it runs (claude.ai, or this computer's own address). */
  signedInFrom?: string
  /** Whose rights it has: the person who made it. */
  by: { id: string; name: string }
  /** Made by the person asking. */
  mine: boolean
  createdAt: number
  lastUsedAt?: number
  /** What the app that last used it calls itself. */
  lastApp?: string
  /** Why it does less than it says now (its maker's role changed). */
  problem?: string
}

/** What /connect shows: an app asking a signed-in person to let it into one of their spaces. */
export interface AgentConnectAsk {
  /** What the app calls itself, and where the person is sent back to (`local`: an app on their own computer). */
  app: { name: string; host: string; local: boolean }
  spaces: Array<{ id: string; name: string; mayGive: AgentAccess[] }>
  /** It only asked to read. */
  readOnly: boolean
  /** Where No leads: back to the app, told so. */
  no: string
  /** What is wrong with the app's request: it can't be allowed, only sent back. */
  problem?: string
}

export interface AgentKeys {
  keys: AgentKeyView[]
  /** The address an app connects to. */
  url: string
  /** What the person asking may give a key. */
  mayGive: AgentAccess[]
}

/** Keys Producer makes for agents start with this. */
export const AGENT_KEY_PREFIX = 'psk_'
export const AGENT_KEY_NAME_MAX = 60
/** Keys one person may have in one space. */
export const AGENT_KEYS_MAX = 20

/** An app that signed in carries one of these, for an hour at a time. */
export const isAgentAccessToken = (s: string) => /^psa_[A-Za-z0-9_-]{43}$/.test(s)

export const isAgentKey = (s: string) => /^psk_[A-Za-z0-9_-]{43}$/.test(s)
export const agentKeyHint = (key: string) => `${key.slice(0, AGENT_KEY_PREFIX.length + 5)}…`

/** The command that connects Claude Code by signing in. */
export const claudeCodeSignIn = (url: string) => `claude mcp add --transport http producer ${url}`
export const CLAUDE_CODE_LOGIN = 'claude mcp login producer'
/** …and with a key. */
export const claudeCodeCommand = (url: string, key: string) => `claude mcp add --transport http producer ${url} --header "Authorization: Bearer ${key}"`
