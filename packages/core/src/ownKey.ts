// Carrying on with your own AI key (roadmap step 43): the page /ai-key takes a member from the free trial to a key of
// their own. It says what their videos used and would cost, recommends one provider from what they did in the trial,
// draws the five steps, then tries each thing they used on the new key and says which would stop.
// Provider facts (pages, button names, least amounts, limits) were read from each provider's own help on 26 Dec 2026.
import type { AiFeature, AiKeyProvider, AiProviderId } from './api'
import { strongestModel } from './strongestModel'
import type { TrialInfo } from './trial'
import { estimateCost, rateFamily } from './usage'

/** What a key is used for: the four writing features, and the media only some providers make. */
export type AiUse = AiFeature | 'pictures' | 'clips' | 'dubbing' | 'music'
export const TEXT_USES: AiFeature[] = ['writer', 'script', 'assistant', 'animation']
export const MEDIA_USES = ['pictures', 'clips', 'dubbing', 'music'] as const
export const AI_USES: AiUse[] = [...TEXT_USES, ...MEDIA_USES]

export const USE_WORDS: Record<AiUse, { name: string; hint: string }> = {
  script: { name: 'Video scripts', hint: 'Producer AI writing and cutting a video' },
  writer: { name: 'Writing help', hint: 'Voiceover lines, captions, headlines and posts' },
  assistant: { name: 'The editor’s assistant', hint: 'Editing the timeline by chat' },
  animation: { name: 'Drawn scenes', hint: 'Animations the AI draws and checks' },
  pictures: { name: 'AI pictures', hint: 'Pictures painted for a scene or a thumbnail' },
  clips: { name: 'AI video clips', hint: 'Moving clips made from a description' },
  dubbing: { name: 'Dubbing', hint: 'Your video spoken in another language' },
  music: { name: 'AI songs', hint: 'Songs written for your video' },
}

/** What each provider's key can do here. */
export const PROVIDER_DOES: Record<AiKeyProvider, AiUse[]> = {
  anthropic: [...TEXT_USES],
  openrouter: [...TEXT_USES],
  openai: [...TEXT_USES, 'pictures'],
  gemini: [...AI_USES],
}
export const missingWith = (p: AiKeyProvider, uses: readonly AiUse[]): AiUse[] => uses.filter((u) => !PROVIDER_DOES[p].includes(u))

/** One key for a provider, in a member's words. */
export const KEY_NAMES: Record<AiKeyProvider, string> = { anthropic: 'Claude', gemini: 'Google Gemini', openai: 'OpenAI', openrouter: 'OpenRouter' }

/** Tokens one kind of work used ('other': work from before uses were counted). */
export interface UseTokens {
  use: AiFeature | 'other'
  input: number
  output: number
}

/**
 * The models a new key runs on while its own list isn't known: Producer's default for the provider, and the most
 * capable one, which draws (resolve.ts featureModel). Drawing is where the price differs most.
 */
export const NEW_KEY_MODELS: Record<AiKeyProvider, { model: string; draws: string }> = {
  anthropic: { model: 'claude-opus-5', draws: 'claude-fable-5-2' },
  gemini: { model: 'gemini-3.1-pro-preview', draws: 'gemini-3.1-pro-preview' },
  openai: { model: 'gpt-5.5', draws: 'gpt-6.3-astra' },
  openrouter: { model: 'anthropic/claude-sonnet-5.5', draws: 'anthropic/claude-fable-5.2' },
}

/** The models this space's key would use: from its saved list when it has one. */
export function keyModels(p: AiKeyProvider, saved?: { model?: string; models?: string[] }, animationModel?: string | null): { model: string; draws: string } {
  const model = saved?.model || NEW_KEY_MODELS[p].model
  if (!saved?.models?.length) return { model, draws: NEW_KEY_MODELS[p].draws }
  const draws = animationModel && saved.models.includes(animationModel) ? animationModel : (strongestModel(p, saved.models) ?? model)
  return { model, draws }
}

/** The same work at a provider's list prices. An estimate: models write longer or shorter answers than each other. */
export function costWith(p: AiKeyProvider, tokens: readonly UseTokens[], models = NEW_KEY_MODELS[p]): number {
  return tokens.reduce((n, t) => n + estimateCost(p, t.use === 'animation' ? models.draws : models.model, t.input, t.output), 0)
}

/** What GET /api/ai/own-key answers. */
export interface OwnKeyPlan {
  workspaceId?: string
  /** Counted from here: the trial's first day, else the last 30 days. */
  since: number
  trial?: TrialInfo
  /** What the space has used, most-used first. */
  used: AiUse[]
  /** Videos exported since then (different projects). */
  videos: number
  /** What the AI that wrote, scripted and drew them cost, in US dollars (an estimate from list prices). */
  usedUsd: number
  /** Whose AI did most of it. */
  ranOn?: AiProviderId
  options: OwnKeyOption[]
  /** Only owners can add a key. */
  canEdit: boolean
}
export interface OwnKeyOption {
  provider: AiKeyProvider
  hasKey: boolean
  /** The same work on this provider, US dollars (0 when nothing was used yet). */
  usd: number
}

/** POST /api/ai/keys/:provider/check answers this for one use. */
export interface KeyUseCheck {
  use: AiUse
  ok: boolean
  detail: string
  /** True when it was really done with the key; false when the key was only looked up (pictures, clips: they cost more). */
  tried: boolean
}

/**
 * The one provider to recommend, and why. Media decides it (one Gemini key does everything); otherwise the one the
 * trial ran on, so nothing about the work changes.
 */
export function recommendKey(uses: readonly AiUse[], ranOn?: AiProviderId): { provider: AiKeyProvider; why: string } {
  const media = uses.filter((u) => (MEDIA_USES as readonly AiUse[]).includes(u))
  if (media.length) {
    const names = listWords(media.map((u) => USE_WORDS[u].name.replace(/^Dubbing$/, 'dubbing')))
    return { provider: 'gemini', why: `You want ${names}. A Google Gemini key makes those and does the writing, the scripts and the drawing too, so it’s one key for everything.` }
  }
  if (ranOn && rateFamily(ranOn) === 'openrouter') return { provider: 'openrouter', why: 'It’s what your videos have been made with, so new ones will turn out the way you’re used to. You can also give the key a limit it can’t go past.' }
  if (ranOn && rateFamily(ranOn) !== 'anthropic' && ranOn in PROVIDER_DOES) return { provider: ranOn as AiKeyProvider, why: 'It’s what your videos have been made with, so new ones will turn out the way you’re used to.' }
  return {
    provider: 'anthropic',
    why: ranOn ? 'It’s the AI your videos have been made with, so new ones will turn out the way you’re used to.' : 'It writes the scripts, does the drawing and edits with you, and it’s the AI Producer was built with.',
  }
}

/** "AI pictures", "AI pictures and dubbing", "a, b and c". */
export function listWords(a: string[]): string {
  return a.length < 2 ? (a[0] ?? '') : `${a.slice(0, -1).join(', ')} and ${a.at(-1)}`
}

const NUMBERS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']
const count = (n: number) => NUMBERS[n] ?? String(n)
/** "about $4.10", "less than 5 cents". */
export const aboutUsd = (n: number) => (n < 0.05 ? 'less than 5 cents' : `about $${n.toFixed(2)}`)

/** "Your three videos used about $4.10 of AI, about $1.37 each." Nothing used yet: undefined. */
export function usedLine(p: Pick<OwnKeyPlan, 'videos' | 'usedUsd'>): string | undefined {
  if (p.usedUsd <= 0) return undefined
  if (!p.videos) return `You’ve used ${aboutUsd(p.usedUsd)} of AI so far.`
  if (p.videos === 1) return `Your one video used ${aboutUsd(p.usedUsd)} of AI.`
  return `Your ${count(p.videos)} videos used ${aboutUsd(p.usedUsd)} of AI, ${aboutUsd(p.usedUsd / p.videos)} each.`
}

/** What the same work comes to on another provider: "about $1.10 a video", or for all of it with no video yet. */
export function optionLine(o: Pick<OwnKeyOption, 'usd'>, videos: number): string | undefined {
  if (o.usd <= 0) return undefined
  return videos ? `${aboutUsd(o.usd / videos)} a video like yours` : `${aboutUsd(o.usd)} for what you’ve done so far`
}

/** The credit to start with: $10, and how many videos like theirs that makes. */
export const FIRST_CREDIT_USD = 10
export function creditLine(usd: number, videos: number): string {
  const each = videos ? usd / videos : 0
  const n = each > 0 ? Math.floor(FIRST_CREDIT_USD / each) : 0
  return n >= 2 ? `$${FIRST_CREDIT_USD} makes about ${n > 50 ? 'fifty or more' : count(n)} videos like yours.` : `$${FIRST_CREDIT_USD} is a good start.`
}

/** The drawing beside a step: a small browser window with one thing to press. */
export interface StepDrawing {
  /** The address shown. */
  at: string
  heading: string
  /** Fields on the page: a label and what to put there. */
  fields?: Array<{ label: string; value: string }>
  /** The button to press. */
  press: string
}
export interface KeyStep {
  title: string
  text: string
  /** Their page for this step. */
  url: string
  drawing: StepDrawing
  /** Worth knowing before paying or copying. */
  note?: string
}

/** The four steps on the provider's site; the fifth, pasting the key, is on Producer's page. */
export const KEY_STEPS: Record<AiKeyProvider, KeyStep[]> = {
  anthropic: [
    {
      title: 'Make an account',
      text: 'Open the Claude Console and sign up, or sign in if you have an account there.',
      note: 'A Claude Pro or Max plan doesn’t cover this: it pays for the Claude app, and Producer needs the Console.',
      url: 'https://platform.claude.com/',
      drawing: { at: 'platform.claude.com', heading: 'Claude Console', fields: [{ label: 'Email', value: 'you@example.com' }], press: 'Sign up' },
    },
    {
      title: 'Add credit',
      text: 'On the Billing page press Buy credits. The least you can buy is $5.',
      note: 'Credit lasts a year and isn’t refunded. Leave auto-reload off and it can never charge you by itself.',
      url: 'https://platform.claude.com/spending/billing',
      drawing: { at: 'platform.claude.com/spending/billing', heading: 'Credit balance', fields: [{ label: 'Amount', value: '$10' }], press: 'Buy credits' },
    },
    {
      title: 'Set a spending limit',
      text: 'On the Spend limits page press Set limit (or Adjust limit) and type the most you want to spend in a month.',
      note: 'When it’s reached, the AI stops until the next month or until you raise it.',
      url: 'https://platform.claude.com/spending/spend-limits',
      drawing: { at: 'platform.claude.com/spending/spend-limits', heading: 'Monthly spend limit', fields: [{ label: 'Limit', value: '$20' }], press: 'Set limit' },
    },
    {
      title: 'Copy your key',
      text: 'On the API keys page press Create key. If it asks how you want to connect, choose Somewhere else. Name it “Producer”, then copy it.',
      note: 'The whole key is shown only once. It has an end date you choose: when it ends, come back and make a new one.',
      url: 'https://platform.claude.com/keys/api-keys',
      drawing: { at: 'platform.claude.com/keys/api-keys', heading: 'API keys', fields: [{ label: 'Name', value: 'Producer' }], press: 'Create key' },
    },
  ],
  gemini: [
    {
      title: 'Make an account',
      text: 'Open Google AI Studio and sign in with your Google account.',
      note: 'A Google AI Pro or Ultra plan doesn’t cover this: it pays for the Gemini app.',
      url: 'https://aistudio.google.com/',
      drawing: { at: 'aistudio.google.com', heading: 'Google AI Studio', fields: [{ label: 'Google account', value: 'you@example.com' }], press: 'Sign in' },
    },
    {
      title: 'Add credit',
      text: 'On the Billing page press Buy credits. The least is usually $5; the page shows yours.',
      note: 'AI pictures, clips and dubbing need credit: they have no free allowance. Credit lasts a year and isn’t refunded.',
      url: 'https://aistudio.google.com/billing',
      drawing: { at: 'aistudio.google.com/billing', heading: 'Billing', fields: [{ label: 'Credits', value: '$10' }], press: 'Buy credits' },
    },
    {
      title: 'Set a spending limit',
      text: 'On the Spend page press Edit spend cap and type the most you want to spend in a month.',
      note: 'Google counts about 10 minutes behind, so a long job can go a little past it.',
      url: 'https://aistudio.google.com/spend',
      drawing: { at: 'aistudio.google.com/spend', heading: 'Monthly spend cap', fields: [{ label: 'Cap', value: '$20' }], press: 'Edit spend cap' },
    },
    {
      title: 'Copy your key',
      text: 'On the API keys page press Create API key, or use the one Google made for you, and copy it.',
      note: 'If Set up billing shows beside the key’s project, press it, or the key only gets the free allowance.',
      url: 'https://aistudio.google.com/api-keys',
      drawing: { at: 'aistudio.google.com/api-keys', heading: 'API keys', fields: [{ label: 'Name', value: 'Producer' }], press: 'Create API key' },
    },
  ],
  openai: [
    {
      title: 'Make an account',
      text: 'Open the OpenAI platform and sign up, or sign in with your ChatGPT account. It asks for a mobile number.',
      note: 'ChatGPT Plus or Pro doesn’t cover this: it pays for ChatGPT.',
      url: 'https://platform.openai.com/',
      drawing: { at: 'platform.openai.com', heading: 'OpenAI Platform', fields: [{ label: 'Email', value: 'you@example.com' }], press: 'Sign up' },
    },
    {
      title: 'Add credit',
      text: 'On the Billing page press Add payment details, then buy credit. The least is $5.',
      note: 'Auto-recharge starts switched on: turn it off there if you don’t want it buying more by itself. Credit lasts a year and isn’t refunded.',
      url: 'https://platform.openai.com/settings/organization/billing',
      drawing: { at: 'platform.openai.com/settings/…/billing', heading: 'Billing', fields: [{ label: 'Credit', value: '$10' }, { label: 'Auto-recharge', value: 'Off' }], press: 'Add payment details' },
    },
    {
      title: 'Set a spending limit',
      text: 'On the Limits page press Edit spend limit, type the most for a month, turn on Enforce a hard limit, and save.',
      note: 'Without Enforce a hard limit it only sends you a warning.',
      url: 'https://platform.openai.com/settings/organization/limits',
      drawing: { at: 'platform.openai.com/settings/…/limits', heading: 'Spend', fields: [{ label: 'Monthly spend limit', value: '$20' }, { label: 'Enforce a hard limit', value: 'On' }], press: 'Edit spend limit' },
    },
    {
      title: 'Copy your key',
      text: 'On the API keys page make a new key, name it “Producer”, and copy it.',
      note: 'Copy it before you close the window, and keep it private: whoever has it can spend your credit.',
      url: 'https://platform.openai.com/api-keys',
      drawing: { at: 'platform.openai.com/api-keys', heading: 'API keys', fields: [{ label: 'Name', value: 'Producer' }], press: 'Create a key' },
    },
  ],
  openrouter: [
    {
      title: 'Make an account',
      text: 'Open OpenRouter and sign up, or sign in if you have an account there.',
      url: 'https://openrouter.ai/',
      drawing: { at: 'openrouter.ai', heading: 'OpenRouter', fields: [{ label: 'Email', value: 'you@example.com' }], press: 'Sign up' },
    },
    {
      title: 'Add credit',
      text: 'On the Credits page press Add Credits.',
      note: 'Paying by card adds a fee of 5.5%, at least 80 cents: $10 of credit costs $10.80. Credit may expire after a year.',
      url: 'https://openrouter.ai/settings/credits',
      drawing: { at: 'openrouter.ai/settings/credits', heading: 'Credits', fields: [{ label: 'Amount', value: '$10' }], press: 'Add Credits' },
    },
    {
      title: 'Set a spending limit',
      text: 'The limit belongs to the key. On the Keys page start a new key, name it “Producer”, give it a credit limit, and let it reset every month.',
      note: 'When the key has used its limit, the AI stops until the next month or until you raise it.',
      url: 'https://openrouter.ai/settings/keys',
      drawing: { at: 'openrouter.ai/settings/keys', heading: 'New key', fields: [{ label: 'Name', value: 'Producer' }, { label: 'Credit limit', value: '$20' }, { label: 'Resets', value: 'Monthly' }], press: 'Create' },
    },
    {
      title: 'Copy your key',
      text: 'Copy the key it shows you.',
      note: 'The whole key is shown only once.',
      url: 'https://openrouter.ai/settings/keys',
      drawing: { at: 'openrouter.ai/settings/keys', heading: 'Your new key', fields: [{ label: 'Key', value: 'sk-or-v1-••••••••' }], press: 'Copy' },
    },
  ],
}

/** What doesn't work with this key, from the checks (a use the provider can't do counts too); undefined when everything works. */
export function stopsLine(p: AiKeyProvider, checks: readonly KeyUseCheck[]): string | undefined {
  const bad = checks.filter((c) => !c.ok).map((c) => USE_WORDS[c.use].name)
  return bad.length ? `${listWords(bad)} wouldn’t work with this ${KEY_NAMES[p]} key.` : undefined
}
