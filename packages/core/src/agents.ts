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
  /** The key's first characters, to tell keys apart. */
  hint: string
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

export const isAgentKey = (s: string) => /^psk_[A-Za-z0-9_-]{43}$/.test(s)
export const agentKeyHint = (key: string) => `${key.slice(0, AGENT_KEY_PREFIX.length + 5)}…`

/** The command that connects Claude Code. */
export const claudeCodeCommand = (url: string, key: string) => `claude mcp add --transport http producer ${url} --header "Authorization: Bearer ${key}"`
