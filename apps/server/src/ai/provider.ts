// AI provider seam. Features (writer, Producer script, editor assistant) are written against AiProvider:
//   anthropic-api  – the cloud server's own Anthropic credentials (ANTHROPIC_API_KEY …)
//   anthropic-key  – a workspace/user-supplied Anthropic API key
//   openai, gemini – user-supplied OpenAI / Google AI Studio keys
//   claude-cli     – the locally installed Claude Code CLI (desktop, the user's own subscription)
// Prompts, schemas and tool handlers stay provider-agnostic: tools are plain data (name, description, JSON Schema)
// validated with zod and executed by `runTool` in tools.ts, so every provider (and the CLI over MCP) exposes the very
// same tools. Which provider serves a request is resolved per scope + feature in resolve.ts.
import type * as z from 'zod/v4'
import { type AiFeature, type AiProviderId, type ClaudeCliInfo, type RuleArea, type RulesBlock, type WriteRequest, withRules } from '@producer/core'

export type ProviderId = AiProviderId

export interface ProviderStatus {
  available: boolean
  detail: string
  model?: string
  /** builtin-off: the server's own key isn't turned on for this space (its owner can turn it on). */
  reason?: 'builtin-off'
  /** claude-cli: the CLI found, and which of its options are detected and used. */
  cli?: ClaudeCliInfo
}

export interface ScriptImage {
  label: string
  mediaType: 'image/jpeg' | 'image/png'
  /** base64 */
  data: string
}

export interface StructuredRequest<T> {
  system: string
  prompt: string
  images: ScriptImage[]
  /** zod schema of the expected JSON (providers may convert with z.toJSONSchema). */
  schema: z.ZodType<T>
  signal?: AbortSignal
  /**
   * Called as the answer arrives (often, unthrottled), by providers that stream it: a long answer is alive, not
   * stalled. A job passes its progress tick here so the no-progress watchdog doesn't stop it mid-answer.
   */
  onActivity?: () => void
  /**
   * How hard the model should think before answering, for providers that take it (absent: the model's own default,
   * which on the strongest models is long and dear). A drawing asks for 'medium': at the default one scene's code
   * took 15 to 25 minutes and sometimes used the whole answer on thinking.
   */
  effort?: 'low' | 'medium' | 'high'
}

export interface ToolSpec {
  name: string
  description: string
  /** JSON Schema (draft-7) of the tool input. */
  inputSchema: Record<string, unknown>
}

export interface AgentRequest {
  system: string
  messages: Array<{ role: 'user' | 'assistant'; text: string }>
  tools: ToolSpec[]
  /** Execute a tool call (validation included); isError results go back to the model as tool errors. */
  runTool: (name: string, input: unknown) => Promise<{ content: string; isError: boolean }>
  maxIterations: number
  onText: (delta: string) => void
  signal?: AbortSignal
}

export interface AiProvider {
  readonly id: ProviderId
  status(): Promise<ProviderStatus>
  /** Short streamed completion (AI writer). Returns the full text. */
  write(req: WriteRequest, onDelta: (text: string) => void, signal?: AbortSignal): Promise<string>
  /** Structured output (Producer script). Returns JSON already validated against `schema`. */
  structured<T>(req: StructuredRequest<T>): Promise<T>
  /** Tool-use loop (editor assistant). Returns the model's final text. */
  runAgent(req: AgentRequest): Promise<{ text: string }>
  /** How many of the space's rules every request through this provider carries (getProvider's `rules`). */
  readonly rulesFollowed?: number
}

/**
 * Which of the space's rules ("Memory", core/spaceRules.ts) the AI is given: an area's, or 'all' (the assistant).
 * `space` names the space when the settings scope doesn't (the desktop's writer has no scope).
 */
export interface RulesOption {
  rules?: RuleArea | 'all'
  space?: string
}

/** Every request through `p` carries the space's rules after its instructions (the writer's, through `rules`). */
export function followRules(p: AiProvider, block: RulesBlock): AiProvider {
  // the space's names come with the block (services/spaceRules.ts) even when it has no rules
  if (!block.count && !block.text) return p
  return {
    get id() {
      return p.id
    },
    get rulesFollowed() {
      // names alone are no rule followed
      return block.count || undefined
    },
    status: () => p.status(),
    write: (req, onDelta, signal) => p.write({ ...req, rules: block.text }, onDelta, signal),
    structured: (req) => p.structured({ ...req, system: withRules(req.system, block) }),
    runAgent: (req) => p.runAgent({ ...req, system: withRules(req.system, block) }),
  }
}

/** @deprecated use AiProvider (kept so existing imports keep working). */
export type ClaudeProvider = AiProvider

/** Settings scope: a workspace id on cloud; ignored on desktop (one local scope). */
export type AiScope = string | undefined

export const LOCAL_SCOPE = 'local'

export type { AiFeature }

let override: AiProvider | undefined

/** Provider for a scope + feature (feature undefined = the default provider), carrying the space's rules for an area. */
export async function getProvider(scope?: AiScope, feature?: AiFeature, opts: RulesOption = {}): Promise<AiProvider> {
  // every call is metered for the space (services/metering.ts)
  const { meterAi } = await import('../services/metering')
  const base = override ?? (await (await import('./resolve')).resolveProvider(scope, feature)).provider
  const metered = meterAi(base, scope, feature)
  if (!opts.rules) return metered
  const { spaceRulesBlock } = await import('../services/spaceRules')
  const space = opts.space ?? (scope && scope !== LOCAL_SCOPE ? scope : undefined)
  return followRules(metered, await spaceRulesBlock(space, opts.rules))
}

/** Test hook: force one provider for every scope and feature (undefined restores resolution). */
export function setProvider(p: AiProvider | undefined) {
  override = p
}

/** Throw 503 unless the provider for this scope + feature is usable. */
export async function requireProvider(scope?: AiScope, feature?: AiFeature, opts: RulesOption = {}): Promise<AiProvider> {
  const p = await getProvider(scope, feature, opts)
  const s = await p.status()
  if (!s.available) {
    const { HttpError } = await import('../http')
    const { notConfigured } = await import('./claude')
    // a chosen provider that isn't usable explains itself (e.g. "Claude isn't signed in"); nothing configured → the generic message
    if (s.reason === 'builtin-off') throw new HttpError(503, 'server', s.detail)
    throw p.id === 'none' || p.id === 'anthropic-api' || p.id === 'openrouter-api' ? notConfigured() : new HttpError(503, 'server', s.detail || notConfigured().message)
  }
  return p
}
