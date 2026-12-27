// Carrying on with your own AI key (roadmap step 43; core/ownKey.ts has the words and the choice): what a space has
// used since its trial began and what the same work would cost on each provider, and one real, tiny piece of each kind
// of work tried on the space's own key, so a member hears "this would stop" before they need it, not after.
import { and, eq, gte, sql } from 'drizzle-orm'
import * as z from 'zod/v4'
import {
  AI_USES,
  type AiFeature,
  type AiKeyProvider,
  type AiProviderId,
  type AiUse,
  costWith,
  estimateCost,
  KEY_NAMES,
  type KeyUseCheck,
  keyModels,
  type OwnKeyPlan,
  PROVIDER_DOES,
  USE_WORDS,
  type UseTokens,
} from '@producer/core'
import { ctx } from '../context'
import { exportsTable, usageDaily } from '../db/schema'
import { HttpError } from '../http'
import { log } from '../log'
import { redact } from '../ai/common'
import { buildKeyProvider, visibleModels } from '../ai/keys'
import type { AiProvider } from '../ai/provider'
import { featureModel } from '../ai/resolve'
import { KEY_PROVIDERS, keyMeta, loadDoc, readKey } from '../ai/store'
import { candidates, type GenKind } from '../ai/generate/capabilities'
import { mirroredTrial, planOf, trialInfoOf } from './membership'
import { meterAi } from './metering'

const DAY = 86_400_000
const KIND: Partial<Record<AiUse, GenKind>> = { pictures: 'image', clips: 'video', dubbing: 'speech', music: 'music' }

/** `scope` is where the settings are (a space, or 'local' on the desktop); `workspaceId` whose work is counted. */
export async function ownKeyPlan(scope: string, workspaceId: string | undefined, canEdit: boolean, now = Date.now()): Promise<OwnKeyPlan> {
  const db = ctx().db
  const cloud = ctx().config.mode === 'cloud'
  const row = cloud && workspaceId ? await planOf(workspaceId) : undefined
  const trial = !workspaceId ? undefined : cloud ? ((await trialInfoOf(workspaceId, row)) ?? undefined) : (mirroredTrial(workspaceId) ?? undefined)
  const since = trial && !trial.waiting ? trial.startedAt : (row?.trialStartedAt ?? now - 30 * DAY)

  const text = new Map<string, { input: number; output: number; micro: number }>()
  const uses = new Map<string, UseTokens>()
  const counts = new Map<AiUse, number>()
  const add = (u: AiUse, n: number) => counts.set(u, (counts.get(u) ?? 0) + n)
  let videos = 0
  if (workspaceId) {
    const rows = await db
      .select({ metric: usageDaily.metric, subject: usageDaily.subject, n: sql<number>`sum(${usageDaily.amount})` })
      .from(usageDaily)
      .where(and(eq(usageDaily.workspaceId, workspaceId), gte(usageDaily.day, new Date(since).toISOString().slice(0, 10))))
      .groupBy(usageDaily.metric, usageDaily.subject)
    for (const r of rows) {
      const n = Number(r.n) || 0
      if (r.metric === 'use.count') {
        if ((AI_USES as string[]).includes(r.subject)) add(r.subject as AiUse, n)
      } else if (r.metric === 'use.input' || r.metric === 'use.output') {
        const e = uses.get(r.subject) ?? { use: r.subject as AiFeature, input: 0, output: 0 }
        if (r.metric === 'use.input') e.input += n
        else e.output += n
        uses.set(r.subject, e)
      } else if (r.metric === 'ai.input_tokens' || r.metric === 'ai.output_tokens' || r.metric === 'ai.cost_microusd') {
        const e = text.get(r.subject) ?? { input: 0, output: 0, micro: 0 }
        if (r.metric === 'ai.input_tokens') e.input += n
        else if (r.metric === 'ai.output_tokens') e.output += n
        else e.micro += n
        text.set(r.subject, e)
      } else if (r.metric === 'clip.count') add('clips', n)
      else if (r.metric === 'job.runs' && r.subject === 'ai.dub') add('dubbing', n)
      // from before uses were counted (step 43): the script job is the one that says what it was for
      else if (r.metric === 'job.runs' && r.subject === 'ai.produce.script' && !counts.has('script')) add('script', n)
    }
    const [v] = await db
      .select({ n: sql<number>`count(distinct ${exportsTable.projectId})` })
      .from(exportsTable)
      .where(and(eq(exportsTable.workspaceId, workspaceId), gte(exportsTable.createdAt, since)))
    videos = Number(v?.n ?? 0)
  }

  let usedUsd = 0
  const all = { input: 0, output: 0 }
  let ranOn: { id: AiProviderId; tokens: number } | undefined
  for (const [subject, b] of text) {
    const [provider, ...model] = subject.split('|')
    usedUsd += b.micro > 0 ? b.micro / 1_000_000 : estimateCost(provider!, model.join('|'), b.input, b.output)
    all.input += b.input
    all.output += b.output
    if (b.input + b.output > (ranOn?.tokens ?? 0)) ranOn = { id: provider as AiProviderId, tokens: b.input + b.output }
  }
  // the work that didn't say what it was for is priced on the provider's ordinary model
  const told = [...uses.values()]
  const other: UseTokens = {
    use: 'other',
    input: Math.max(0, all.input - told.reduce((n, t) => n + t.input, 0)),
    output: Math.max(0, all.output - told.reduce((n, t) => n + t.output, 0)),
  }
  const tokens = [...told, other]

  const doc = await loadDoc(scope)
  const meta = await keyMeta(scope)
  return {
    ...(workspaceId ? { workspaceId } : {}),
    since,
    ...(trial ? { trial } : {}),
    used: [...counts].filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]).map(([u]) => u),
    videos,
    usedUsd,
    ...(ranOn ? { ranOn: ranOn.id } : {}),
    options: KEY_PROVIDERS.map((p) => ({ provider: p, hasKey: Boolean(meta[p]), usd: costWith(p, tokens, keyModels(p, doc.providers[p], doc.animationModel)) })),
    canEdit,
  }
}

// ---- trying a key ----

/** A red dot on white, 64 by 64: what a model that draws has to be able to look at. */
const DOT =
  'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAnUlEQVR42u3ZWRXAIAwF0ScJ/2rqpLUAIYUsw0HA3D9I9CY/AgAAAAAAAAAAAOB1njFmbkTAZLo7Q1fSHRm6W79v0N30fYaC1JsNilNvM/QD/FpvMCha/aqhE+BY/ZKhDeBw/bwBAAAAAAAAAAAAAM/pFAC+lAEA6acSDLZiANLPRitMpyvsB4psaCrsyIpsKVl0AwAAAAAAAAASAj55s14hUztVqQAAAABJRU5ErkJggg=='
const TRY_MS = 120_000

async function tryText(p: AiProvider, use: AiFeature, signal: AbortSignal): Promise<string> {
  if (use === 'writer') {
    const text = await p.write({ kind: 'headline', prompt: 'A short headline for a video about a lighthouse.', maxWords: 8 }, () => undefined, signal)
    if (!text.trim()) throw new Error('It answered with nothing.')
    return 'Wrote a headline.'
  }
  if (use === 'script') {
    await p.structured({
      system: 'You plan very short videos.',
      prompt: 'Two scenes about a lighthouse: a title and one short sentence of narration each.',
      images: [],
      schema: z.object({ scenes: z.array(z.object({ title: z.string(), narration: z.string() })) }),
      effort: 'low',
      signal,
    })
    return 'Planned a two-scene script.'
  }
  if (use === 'animation') {
    await p.structured({
      system: 'You draw in code and check your own pictures.',
      prompt: 'What is in this picture? Answer with its shape and its colour.',
      images: [{ label: 'The picture', mediaType: 'image/png', data: DOT }],
      schema: z.object({ shape: z.string(), colour: z.string() }),
      effort: 'low',
      signal,
    })
    return 'Looked at a picture, as it does when it draws a scene.'
  }
  let used = false
  await p.runAgent({
    system: 'You edit videos with the tools you are given. Always use the tool that does what is asked.',
    messages: [{ role: 'user', text: 'Turn the captions on.' }],
    tools: [{ name: 'set_captions', description: 'Turn the captions of the video on or off.', inputSchema: { type: 'object', properties: { on: { type: 'boolean' } }, required: ['on'], additionalProperties: false } }],
    runTool: async () => {
      used = true
      return { content: 'Captions are on.', isError: false }
    },
    maxIterations: 3,
    onText: () => undefined,
    signal,
  })
  if (!used) throw new Error('It answered, but didn’t use the editing tools.')
  return 'Used an editing tool.'
}

/**
 * One kind of work tried on the space's stored key. The four writing ones are really done, for a cent or two on the
 * key's own account; pictures, clips, dubbing and songs are only looked up, because making one costs more.
 */
export async function checkKeyFor(scope: string, provider: AiKeyProvider, use: AiUse): Promise<KeyUseCheck> {
  if (!PROVIDER_DOES[provider].includes(use)) return { use, ok: false, tried: false, detail: `${KEY_NAMES[provider]} doesn’t do this in Producer.${use in KIND ? ' A Google Gemini key does.' : ''}` }
  const key = await readKey(scope, provider)
  if (!key) throw new HttpError(404, 'not_found', `No ${KEY_NAMES[provider]} key is stored`)
  try {
    const kind = KIND[use]
    if (kind) {
      const have = new Set(await visibleModels(provider, key))
      const m = candidates(provider as 'gemini' | 'openai', kind).find((c) => have.has(c.id))
      return m
        ? { use, ok: true, tried: false, detail: 'This key can use it. We didn’t make one, because that costs more.' }
        : { use, ok: false, tried: false, detail: `This key isn’t offered a model for ${USE_WORDS[use].name}. Check that the account has credit.` }
    }
    const feature = use as AiFeature
    const doc = await loadDoc(scope)
    // metered as the space's own use of its key, but not as something the member did (no feature)
    const p = meterAi(buildKeyProvider(provider, key, featureModel(provider, doc, feature)), scope)
    return { use, ok: true, tried: true, detail: await tryText(p, feature, AbortSignal.timeout(TRY_MS)) }
  } catch (err) {
    const why = redact(err instanceof Error ? err.message : String(err)).split(key).join('[redacted]').slice(0, 400)
    log.info('own key: a use failed its check', { provider, use, why })
    return { use, ok: false, tried: true, detail: /timeout|aborted/i.test(why) ? 'It took longer than two minutes to answer.' : why }
  }
}

