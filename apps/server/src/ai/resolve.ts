// Which provider serves a request. Resolution order for (scope, feature):
//   1. the per-feature override, 2. the default provider — each only if it's the built-in provider or a key-backed
//   provider that has a stored key; 3. the built-in provider (cloud: the server's ANTHROPIC_API_KEY; desktop: the
//   Claude Code CLI; AI_PROVIDER overrides); 4. none (503 "AI is not configured — add a key in Settings").
// Key-backed providers are cached per scope + provider + model + key hash, so a changed key or model is picked up on
// the next request and the SDK client is reused otherwise.
import crypto from 'node:crypto'
import { type AiChoice, type AiFeature, type AiKeyProvider, type AiSettings, type StoredKeyProvider, strongestModel } from '@producer/core'
import { ctx } from '../context'
import { HttpError } from '../http'
import { buildKeyProvider } from './keys'
import { sharedFrom, sharedWith } from './shares'
import type { AiProvider, AiScope } from './provider'
import { SCORE_SPACE, scoreTrial } from '../scoring/ids'
import { type AiSettingsDoc, FEATURES, KEY_PROVIDERS, MEDIA_KEY_PROVIDERS, keyMeta, loadDoc, readKey } from './store'

let builtin: AiProvider | undefined
let shared: { key: string; model: string; provider: AiProvider } | undefined

/**
 * The server's shared OpenRouter key (cloud, OPENROUTER_API_KEY) running `model`, else the model the operator chose for
 * it, else the newest Claude Sonnet on OpenRouter's list. Undefined when the server has no such key. It is the server's
 * AI: callers put it behind the members-only gate (gated()).
 */
export async function sharedOpenRouter(model?: string): Promise<AiProvider | undefined> {
  const key = ctx().config.openrouterKey
  if (ctx().config.mode !== 'cloud' || !key) return undefined
  let m = model?.trim()
  if (!m) {
    const { platformAi } = await import('../services/platform-ai')
    m = (await platformAi()).openrouterModel
  }
  if (!m) {
    const { defaultOpenRouterModel, openRouterModels } = await import('./openrouter')
    m = defaultOpenRouterModel(await openRouterModels().catch(() => []))
  }
  if (!shared || shared.key !== key || shared.model !== m) {
    const { OpenRouterProvider } = await import('./openrouter')
    shared = { key, model: m, provider: new OpenRouterProvider({ apiKey: key, model: m, shared: true }) }
  }
  return shared.provider
}

/** The edition's own provider (Claude CLI on desktop; on cloud the server's Claude, or its OpenRouter key when the
 * operator made that the default: services/platform-ai.ts). */
export async function builtinProvider(): Promise<AiProvider> {
  if (ctx().config.mode === 'cloud' && ctx().config.openrouterKey) {
    const { platformAi } = await import('../services/platform-ai')
    if ((await platformAi()).defaultProvider === 'openrouter') {
      const p = await sharedOpenRouter()
      if (p) return p
    }
  }
  if (builtin) return builtin
  const id = ctx().config.aiProvider
  if (id === 'claude-cli') {
    const { ClaudeCliProvider } = await import('./cli')
    builtin = new ClaudeCliProvider()
  } else if (id === 'anthropic-api') {
    const { AnthropicApiProvider } = await import('./anthropic')
    builtin = new AnthropicApiProvider()
  } else {
    const { NoProvider } = await import('./cli')
    builtin = new NoProvider()
  }
  return builtin
}

/** Forget cached probes (Claude CLI sign-in state) of the built-in provider. */
export async function invalidateBuiltin() {
  ;((await builtinProvider()) as { invalidate?: () => void }).invalidate?.()
}

const MAX_CACHED = 200
const cache = new Map<string, AiProvider>()

/**
 * The model a feature runs on with this provider's key: AI-drawn animation takes the model chosen for it, else the
 * most capable on the key's list (drawing in code and judging the frames is where a stronger model shows most);
 * everything else the provider's own model.
 */
export function featureModel(p: AiKeyProvider, doc: AiSettingsDoc, feature?: AiFeature): string {
  const own = doc.providers[p]?.model ?? ''
  if (feature !== 'animation') return own
  const models = doc.providers[p]?.models
  const chosen = doc.animationModel?.trim()
  // a chosen model belongs to one provider: it applies when that provider's list has it (or there is no list yet)
  if (chosen && (!models?.length || models.includes(chosen))) return chosen
  return strongestModel(p, models) ?? own
}

async function keyProvider(scope: AiScope, p: AiKeyProvider, doc: AiSettingsDoc, feature?: AiFeature): Promise<AiProvider | undefined> {
  const key = await readKey(scope, p)
  if (!key) return undefined
  const model = featureModel(p, doc, feature)
  const hash = crypto.createHash('sha256').update(key).digest('hex').slice(0, 16)
  const id = `${scope ?? 'local'}|${p}|${model}|${hash}`
  let prov = cache.get(id)
  if (!prov) {
    prov = buildKeyProvider(p, key, model)
    if (cache.size >= MAX_CACHED) cache.delete(cache.keys().next().value!)
    cache.set(id, prov)
  }
  // the last key test failed (rejected key, no quota …): report it instead of pretending the provider is ready
  const d = doc.providers[p]
  if (d?.valid === false) return new FailedKeyProvider(prov, d.error || 'The key failed its last test. Test it again in Settings → AI.')
  return prov
}

/** A key provider whose last test failed: status (and so requireProvider's 503) says why until the key is re-tested. */
class FailedKeyProvider implements AiProvider {
  constructor(
    private readonly inner: AiProvider,
    private readonly reason: string,
  ) {}
  get id() {
    return this.inner.id
  }
  async status() {
    const s = await this.inner.status()
    return { ...s, available: false, detail: this.reason }
  }
  write: AiProvider['write'] = (...a) => this.inner.write(...a)
  structured: AiProvider['structured'] = (req) => this.inner.structured(req)
  runAgent: AiProvider['runAgent'] = (req) => this.inner.runAgent(req)
}

/**
 * The workspace chose a provider and saved its key, but the key can't be decrypted (SECRETS_KEY changed). Its work
 * must not quietly go to the server's own key instead: the owner picked another provider, and the operator pays.
 */
class UnreadableKeyProvider implements AiProvider {
  constructor(readonly id: AiProvider['id']) {}
  private readonly reason = 'The saved AI key for this space can’t be read any more (the server’s secrets key changed). An owner needs to enter it again in Settings → AI.'
  async status() {
    return { available: false, detail: this.reason }
  }
  private refuse(): never {
    throw new HttpError(503, 'server', this.reason)
  }
  write: AiProvider['write'] = async () => this.refuse()
  structured: AiProvider['structured'] = async () => this.refuse()
  runAgent: AiProvider['runAgent'] = async () => this.refuse()
}

export const BUILTIN_OFF = 'This space doesn’t use the server’s AI. An owner can turn it on under Usage, or add your own key in Settings → AI.'

/**
 * The server's own key while a space can't use it (P-1): not turned on, or (step 29) a trial that has used its limit, a
 * paid membership (own keys), an ended one. Unavailable, saying why and what to do.
 */
class BuiltinOffProvider implements AiProvider {
  constructor(
    private readonly inner: AiProvider,
    private readonly reason = BUILTIN_OFF,
  ) {}
  get id() {
    return this.inner.id
  }
  async status() {
    const s = await this.inner.status()
    // a server without its own key says that instead
    return s.available ? { ...s, available: false, detail: this.reason, reason: 'builtin-off' as const } : s
  }
  private refuse(): never {
    throw new HttpError(503, 'server', this.reason)
  }
  write: AiProvider['write'] = async () => this.refuse()
  structured: AiProvider['structured'] = async () => this.refuse()
  runAgent: AiProvider['runAgent'] = async () => this.refuse()
}

/**
 * On cloud, a space uses the server's own keys (its Claude, or its shared OpenRouter key) only once an owner has turned
 * the server's AI on, which since 26 Nov needs a membership (services/membership.ts builtinAiRefusal).
 */
async function gated(scope: AiScope, b: AiProvider): Promise<AiProvider> {
  if (ctx().config.mode !== 'cloud' || (b.id !== 'anthropic-api' && b.id !== 'openrouter-api')) return b
  const { builtinAiEnabled } = await import('../services/metering')
  // what the space's membership allows of it now (step 29: a trial's limit, own keys once paid, nothing once ended)
  const { serverAiHold } = await import('../services/membership')
  const hold = scope ? await serverAiHold(scope) : null
  if (!(await builtinAiEnabled(scope))) return new BuiltinOffProvider(b, hold ?? BUILTIN_OFF)
  return hold ? new BuiltinOffProvider(b, hold) : b
}

async function builtinFor(scope: AiScope): Promise<AiProvider> {
  if (scope === SCORE_SPACE && scoreTrial.model) {
    const { AnthropicApiProvider } = await import('./anthropic')
    return gated(scope, new AnthropicApiProvider({ model: scoreTrial.model }))
  }
  return gated(scope, await builtinProvider())
}

export interface Resolved {
  provider: AiProvider
  /** Which step picked it. */
  source: 'feature' | 'default' | 'builtin'
  choice: AiChoice
}

export async function resolveProvider(scope: AiScope, feature?: AiFeature, preloaded?: { doc: AiSettingsDoc; keys: Set<AiKeyProvider> }): Promise<Resolved> {
  const scoped = ctx().config.mode === 'desktop' ? 'local' : scope
  const doc = preloaded?.doc ?? (await loadDoc(scoped))
  const keys = preloaded?.keys ?? new Set(Object.keys(await keyMeta(scoped)) as AiKeyProvider[])
  const candidates: Array<[Resolved['source'], AiChoice | null | undefined]> = [
    ['feature', feature ? doc.perFeature[feature] : undefined],
    ['default', doc.defaultProvider],
  ]
  // the server's AI isn't this space's to use now (a trial past its limit, a paid membership: step 29)
  const { serverAiHold } = await import('../services/membership')
  const held = async () => ctx().config.mode === 'cloud' && Boolean(scoped) && Boolean(await serverAiHold(scoped!))
  const own = KEY_PROVIDERS.filter((p) => keys.has(p))
  for (const [source, choice] of candidates) {
    if (!choice) continue
    // chosen in the trial, over now: the member's own key carries on instead of an AI that can't answer (step 43)
    if (own.length && (choice === 'builtin' || (choice === 'openrouter' && !keys.has(choice))) && (await held())) continue
    if (choice === 'builtin') return { provider: await builtinFor(scoped), source, choice }
    // OpenRouter without a key of the space's own: the server's shared key, as the server's AI (members only)
    if (choice === 'openrouter' && !keys.has(choice)) {
      const s = await sharedOpenRouter(featureModel('openrouter', doc, feature))
      if (s) return { provider: await gated(scoped, s), source, choice }
      continue
    }
    if (!keys.has(choice)) continue
    const p = await keyProvider(scoped, choice, doc, feature)
    // a saved key that can't be opened stops here (503 with the reason), never falls through to the built-in key
    return { provider: p ?? new UnreadableKeyProvider(choice as AiProvider['id']), source, choice }
  }
  const builtin = await builtinFor(scoped)
  // the server's AI isn't its to use now: its own writing key carries on, without its owner having to choose it as well
  // (one that failed its last test only when there is no other)
  if (own.length && (await held())) {
    for (const p of [...own].sort((a, b) => Number(doc.providers[a]?.valid === false) - Number(doc.providers[b]?.valid === false))) {
      const mine = await keyProvider(scoped, p, doc, feature)
      if (mine) return { provider: mine, source: 'default', choice: p }
    }
  }
  return { provider: builtin, source: 'builtin', choice: 'builtin' }
}

/** The masked settings document the API returns (no key material, only hasKey + last4). */
export async function describeSettings(scope: AiScope, canEdit: boolean): Promise<AiSettings> {
  const scoped = ctx().config.mode === 'desktop' ? 'local' : scope
  const doc = await loadDoc(scoped)
  const meta = await keyMeta(scoped)
  const keys = new Set(Object.keys(meta) as AiKeyProvider[])
  const b = await builtinProvider()
  const bs = await (await builtinFor(scoped)).status()
  // shared keys (cloud): where a key in use comes from (everyone sees it) and where this space's keys go (owners)
  const cloud = ctx().config.mode !== 'desktop' && Boolean(scoped)
  const lentBy = cloud && Object.values(meta).some((m) => m?.sharedFrom) ? await sharedFrom(scoped!) : []
  const lentTo = cloud && canEdit ? await sharedWith(scoped!) : []
  const keyFacts = (p: StoredKeyProvider) => {
    const m = meta[p]
    if (!m) return {}
    if (m.sharedFrom) return { shared: { workspaceId: m.sharedFrom, name: lentBy.find((s) => s.provider === p)?.name ?? 'another space' } }
    const to = lentTo.filter((s) => s.provider === p).map((s) => ({ workspaceId: s.workspaceId, name: s.name }))
    return { keyLast4: m.last4, updatedAt: m.updatedAt, ...(to.length ? { sharedWith: to } : {}) }
  }
  const providers: AiSettings['providers'] = {}
  for (const p of KEY_PROVIDERS) {
    const d = doc.providers[p]
    const m = meta[p]
    if (!d && !m) continue
    providers[p] = {
      model: d?.model ?? '',
      hasKey: Boolean(m),
      ...keyFacts(p),
      ...(d?.models ? { models: d.models } : {}),
      ...(d?.valid !== undefined ? { valid: d.valid } : {}),
      ...(d?.error ? { error: d.error } : {}),
      ...(d?.checkedAt ? { checkedAt: d.checkedAt } : {}),
    }
  }
  const media: NonNullable<AiSettings['media']> = {}
  for (const p of MEDIA_KEY_PROVIDERS) {
    const d = doc.media?.[p]
    const m = meta[p]
    if (!m) continue
    media[p] = {
      hasKey: true,
      ...keyFacts(p),
      ...(d?.valid !== undefined ? { valid: d.valid } : {}),
      ...(d?.error ? { error: d.error } : {}),
      ...(d?.price ? { price: d.price } : {}),
      ...(d?.checkedAt ? { checkedAt: d.checkedAt } : {}),
    }
  }
  const effective = {} as AiSettings['effective']
  for (const f of FEATURES) {
    const r = await resolveProvider(scoped, f, { doc, keys })
    const s = r.provider === b ? bs : await r.provider.status()
    effective[f] = { provider: r.provider.id, model: s.model }
  }
  // the server's shared OpenRouter key: a space can pick OpenRouter without a key of its own (members only)
  const sharedOr = cloud ? await sharedOpenRouter(doc.providers.openrouter?.model) : undefined
  const sharedStatus = sharedOr ? await (await gated(scoped, sharedOr)).status() : undefined
  return {
    defaultProvider: doc.defaultProvider,
    perFeature: doc.perFeature,
    providers,
    media,
    videoProvider: doc.videoProvider ?? null,
    animationModel: doc.animationModel ?? null,
    builtin: { id: b.id, available: bs.available, detail: bs.detail, model: bs.model, ...(bs.cli ? { cli: bs.cli } : {}) },
    ...(sharedStatus ? { openrouterShared: { available: sharedStatus.available, detail: sharedStatus.detail, model: sharedStatus.model ?? '' } } : {}),
    effective,
    canEdit,
  }
}

