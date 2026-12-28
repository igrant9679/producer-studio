// Pure state logic for the Producer AI wizard (no React, no network) — unit-tested in __tests__.
import { videoParts, PRODUCE_LIMITS, type ProducerMeta, type ProjectDocResponse, type RuleSuggestion, type ScriptScene } from '@producer/core'

export type Brief = NonNullable<ProducerMeta['brief']>
export type StepId = 'upload' | 'brief' | 'generate' | 'review' | 'rough' | 'assemble'

export const STEPS: Array<{ id: StepId; label: string; hint: string }> = [
  { id: 'upload', label: 'Start', hint: 'Recordings or an idea' },
  { id: 'brief', label: 'Brief', hint: 'Audience, look & voice' },
  { id: 'generate', label: 'Write', hint: 'Plan & script' },
  { id: 'review', label: 'Review', hint: 'Edit the script' },
  { id: 'rough', label: 'Rough cut', hint: 'Watch it first' },
  { id: 'assemble', label: 'Assemble', hint: 'Narrate & cut' },
]

/** The steps of this video: a rough cut comes before a video made from an idea (step 39); footage is its own picture. */
export function stepsFor(s: Pick<WizardState, 'brief'>): typeof STEPS {
  return isIdea(s) ? STEPS : STEPS.filter((x) => x.id !== 'rough')
}

export interface WizardAsset {
  localId: string
  assetId?: string
  name: string
  size: number
  status: 'uploading' | 'processing' | 'ready' | 'error'
  progress: number
  duration?: number
  /** false: no sound track (a screen recording without a microphone): nothing to transcribe. */
  hasAudio?: boolean
  error?: string
}

export interface WizardState {
  step: StepId
  projectId?: string
  /** The space this video belongs to (its project's, or where its first recording went): uploads and pickers use it. */
  workspaceId?: string
  assets: WizardAsset[]
  brief: Brief
  scenes: ScriptScene[]
  /** The brief the script was written from: changing what only the writer reads leaves the script stale. */
  scriptBrief?: Brief
  /** Part 4c: the rule suggested when this brief's notes were given again (shown on the review step). */
  notesSuggestion?: RuleSuggestion
  /** The idea text the tone was last picked from (toneForIdea): the same idea isn't asked twice, so a tone chosen by hand stays. */
  toneFor?: string
  /** Asset ids already transcribed for this project. */
  transcribed: string[]
  run: {
    status: 'idle' | 'running' | 'error' | 'done'
    phase?: 'create' | 'transcribe' | 'script' | 'rough' | 'assemble'
    message?: string
    progress?: number
    /** The share (0..1) of the recording being transcribed that has been heard. */
    heard?: number
    error?: string
    jobId?: string
    interrupted?: boolean
    /** Assembly is waiting for the person: the timeline was edited since it was assembled (message says so). */
    confirm?: 'edited'
    /** The scenes that assembly was to narrate again (kept for the person's answer). */
    renarrate?: string[]
  }
  /** Brief and script edits saved to the project (ai.brief, ai.script) as they're typed. */
  draft?: { state: 'pending' | 'saving' | 'saved' | 'error'; error?: string }
  assembledVersion?: number
  /** The voices on the scenes were made for a rough cut: nothing has been assembled from this script yet. */
  roughed?: boolean
  /** draftKey() of what the last assembly was made from: later edits aren't in the video until it's assembled again. */
  assembledFrom?: string
  /** What assembly did differently from the script (a visual that couldn't be made and what stands in for it), with why. */
  assembleNotes?: string[]
}

export const TONES = ['Confident', 'Friendly', 'Professional', 'Energetic', 'Calm', 'Playful']
export const DEFAULT_TONE = 'Confident'

/** Words in an idea that point at a tone (whole words, any case); the tone with the most of them wins. */
const TONE_WORDS: Array<[string, RegExp]> = [
  ['Calm', /\b(calm|gentle|gently|heart-?warming|bedtime|lullaby|peaceful|quiet|soothing|relax\w*|meditat\w*|mindful\w*|forest|nature|friendship|kind(ness)?|tender|cozy|cosy|soft|slow|sleep\w*|wellness|memorial|remembrance)\b/gi],
  ['Playful', /\b(kids?|child(ren)?|toddlers?|fun|funny|silly|playful|cartoon|cute|quirky|whimsical|games?|party|birthday|puppy|kitten|toys?|jokes?|goofy)\b/gi],
  ['Energetic', /\b(upbeat|launch\w*|race|racing|speed\w*|fast|sports?|fitness|workout|gym|hype|exciting|action|energy|energetic|sale|countdown|trailer|teaser|epic|adrenaline|festival|concert)\b/gi],
  ['Professional', /\b(professional|report|quarterly|annual|compliance|investors?|finance|financial|legal|policy|policies|audit|enterprise|b2b|board|shareholders?|regulat\w*|clinical|medical|insurance|procurement|governance)\b/gi],
  ['Friendly', /\b(welcome|how to|how-to|tutorial|guide|walk-?through|explainer?|explains?|onboarding|community|family|neighbou?r\w*|friendly|encouraging|customers?|small-business|tips?|recipe|learn\w*|teach\w*|lesson|introduc\w*|getting started)\b/gi],
]

/** The tone an idea most likely wants (a gentle story is not narrated like a product pitch); the default when it says nothing. */
export function toneForIdea(idea: string): string {
  let best = DEFAULT_TONE
  let most = 0
  for (const [tone, re] of TONE_WORDS) {
    const n = idea.match(re)?.length ?? 0
    if (n > most) {
      most = n
      best = tone
    }
  }
  return best
}

export function briefTitleFromPrompt(prompt: string): string {
  const clean = prompt.replace(/\s+/g, ' ').trim().replace(/[.?!]+$/, '')
  if (!clean) return ''
  const words = clean.split(' ')
  const t = words.slice(0, 8).join(' ')
  return (t.charAt(0).toUpperCase() + t.slice(1)) + (words.length > 8 ? '…' : '')
}

export function defaultBrief(opts: { prompt?: string; aspect?: Brief['aspect']; voice?: string; template?: string } = {}): Brief {
  return {
    title: briefTitleFromPrompt(opts.prompt ?? ''),
    audience: '',
    goal: opts.prompt?.trim() ?? '',
    tone: toneForIdea(opts.prompt ?? ''),
    template: opts.template ?? '',
    voice: opts.voice ?? 'af_heart',
    aspect: opts.aspect ?? '16:9',
    notes: '',
    // a song from the media library that suits the tone (music composed in the tone's style where there is none)
    music: 'library',
    soundEffects: true,
    logoStamp: true,
  }
}

export function initialState(opts: Parameters<typeof defaultBrief>[0] = {}): WizardState {
  return { step: 'upload', assets: [], brief: defaultBrief(opts), scenes: [], transcribed: [], run: { status: 'idle' } }
}

/** Work that lives only in this tab: no project holds it yet, so starting over loses it. */
export function unsavedDraft(s: Pick<WizardState, 'projectId' | 'assets' | 'scenes' | 'brief'>): boolean {
  if (s.projectId) return false
  const title = s.brief.title?.trim()
  return s.assets.length > 0 || s.scenes.length > 0 || !!s.brief.idea?.trim() || (!!title && title !== initialState().brief.title)
}

export function readyAssetIds(s: Pick<WizardState, 'assets'>): string[] {
  return s.assets.filter((a) => a.status === 'ready' && a.assetId).map((a) => a.assetId!)
}

/** Made from an idea (no recordings) rather than from uploaded footage. */
export function isIdea(s: Pick<WizardState, 'brief'>): boolean {
  return s.brief.source === 'idea'
}

/** Lengths offered for a video made from an idea (seconds). */
export const IDEA_LENGTHS = [30, 60, 90, 120, 180]

export function sceneWords(text: string): number {
  return text.trim() ? text.trim().split(/\s+/).length : 0
}

/** ~150 wpm narration. */
export function narrationSeconds(text: string): number {
  return sceneWords(text) / 2.5
}

// the server's limits (PRODUCE_LIMITS), said before the long wait rather than as a validation error after it
export function validateScenes(scenes: ScriptScene[], silent = false): string | undefined {
  if (!scenes.length) return 'Add at least one scene'
  if (scenes.length > PRODUCE_LIMITS.scenes) return `A video can have at most ${PRODUCE_LIMITS.scenes} scenes: remove ${scenes.length - PRODUCE_LIMITS.scenes}`
  const empty = scenes.findIndex((s) => !s.narration.trim())
  if (empty >= 0) return silent ? `Scene ${empty + 1} doesn’t say what happens` : `Scene ${empty + 1} has no narration`
  const long = scenes.findIndex((s) => s.narration.length > PRODUCE_LIMITS.narrationChars)
  if (long >= 0) return `Scene ${long + 1}’s ${silent ? 'description' : 'narration'} is over ${PRODUCE_LIMITS.narrationChars.toLocaleString('en')} characters`
  const many = scenes.findIndex((s) => s.footage.length > PRODUCE_LIMITS.footagePerScene)
  if (many >= 0) return `Scene ${many + 1} has more than ${PRODUCE_LIMITS.footagePerScene} footage windows`
  const bad = scenes.findIndex((s) => s.footage.some((f) => !(f.end > f.start)))
  if (bad >= 0) return `Scene ${bad + 1} has a footage window that ends before it starts`
  return undefined
}

/** What “Just the animation” asks for when the person has ticked no moving picture of their own. */
const ANIMATED: NonNullable<Brief['visualKinds']> = ['animation', 'drawn']

/**
 * The visuals a film without words is made of, from the kinds the person ticked. Their choice stays theirs, and no
 * kind is ticked for them while they have a moving one (an AI-drawn scene is paid for, and so is an AI clip):
 *  - animations, AI-drawn scenes, library clips (they have no words in them) and AI clips they ticked stay (an AI clip
 *    is never ticked by default, so one that is ticked was asked for);
 *  - with none of those, stock footage stays if it is ticked (it usually is, by default, which is why it doesn't ride
 *    along with the kinds above: real footage in a film asked for as animation);
 *  - with nothing that moves ticked (only stills, diagrams or text), the two animated kinds.
 */
export function animationKinds(ticked: Brief['visualKinds']): NonNullable<Brief['visualKinds']> {
  const made = (ticked ?? []).filter((k) => k === 'animation' || k === 'drawn' || k === 'library' || k === 'aiVideo')
  if (made.length) return made
  return ticked?.includes('stock') ? ['stock'] : [...ANIMATED]
}

/** Pictures and music only: what “Just the animation” sets on a brief made from an idea (the tone is left alone). */
export function animationOnly(b: Brief): Brief {
  return { ...b, narration: false, captions: false, onScreenText: false, cards: false, visualKinds: animationKinds(b.visualKinds) }
}

/**
 * Undoes it: every part back. The visuals go back to the usual choice only when they are the two animated kinds the
 * preset sets by itself; a choice of the person's that the preset kept (AI clips only, say) is still theirs afterwards,
 * also when the button reads as pressed because they unticked the four parts by hand.
 */
export function everything(b: Brief): Brief {
  const kinds = b.visualKinds
  const preset = !!kinds && kinds.length === ANIMATED.length && ANIMATED.every((k) => kinds.includes(k))
  return { ...b, narration: true, captions: true, onScreenText: true, cards: true, visualKinds: preset ? undefined : kinds }
}

/**
 * The Assemble step's line under its heading: what assembly will do (`done` false) or did, said of the video as it is
 * made: no "narrated" when the brief has narration off, no captions promised without them, and "1 scene".
 */
export function assembleLine(s: Pick<WizardState, 'brief' | 'scenes'>, done: boolean): string {
  const n = s.scenes.length
  const count = `${n} ${n === 1 ? 'scene' : 'scenes'}`
  const parts = videoParts(s.brief)
  const idea = isIdea(s)
  if (!done) {
    const look = `apply your ${idea ? 'look' : 'template look'}${parts.captions ? ' and captions' : ''}`
    if (!idea) return `Producer will narrate ${count}, cut the footage and ${look}.`
    return parts.narration ? `Producer will narrate ${count}, make ${n === 1 ? 'its visual' : 'their visuals'} and ${look}.` : `Producer will make the visuals for ${count} and ${look}, without narration.`
  }
  const styled = `styled with the ${s.brief.template ? 'selected' : 'default'} look. Fine-tune anything in the editor.`
  if (!idea) return `${count} narrated, cut to your footage and ${styled}`
  return parts.narration ? `${count} narrated, ${n === 1 ? 'its visual' : 'their visuals'} built and ${styled}` : `${count} built without narration and ${styled}`
}

export function validateBrief(b: Brief): Partial<Record<keyof Brief, string>> {
  const e: Partial<Record<keyof Brief, string>> = {}
  if (!b.title.trim()) e.title = 'Give the video a title'
  if (!b.voice) e.voice = 'Pick a narration voice'
  return e
}

/**
 * Brief fields only the script writer reads (assembly uses the voice, look, title and aspect as they are now). Changed
 * after the script was written, the narration doesn't reflect them.
 */
export const WRITER_FIELDS: Array<{ key: keyof Brief; label: string }> = [
  { key: 'idea', label: 'idea' },
  { key: 'audience', label: 'audience' },
  { key: 'goal', label: 'goal' },
  { key: 'tone', label: 'tone' },
  { key: 'notes', label: 'notes' },
  { key: 'lengthSec', label: 'length' },
  { key: 'visualKinds', label: 'visuals' },
  { key: 'narration', label: 'narration' },
  { key: 'onScreenText', label: 'words on screen' },
]

/** What changed in the brief since the script was written, among the fields only the writer reads. */
export function staleBriefFields(s: Pick<WizardState, 'brief' | 'scriptBrief' | 'scenes'>): string[] {
  const was = s.scriptBrief
  if (!was || !s.scenes.length) return []
  const norm = (v: unknown) => JSON.stringify(Array.isArray(v) ? (v.length ? [...v].sort() : '') : typeof v === 'string' ? v.trim() : v ?? '')
  return WRITER_FIELDS.filter((f) => norm(s.brief[f.key]) !== norm(was[f.key])).map((f) => f.label)
}

/** What is saved to the project as the wizard's draft (and what an assembly was made from). */
export function draftKey(s: Pick<WizardState, 'brief' | 'scenes' | 'scriptBrief'>): string {
  return JSON.stringify({ brief: s.brief, scenes: s.scenes, scriptBrief: s.scriptBrief })
}

/** The space the wizard works in: its own once it has one, else the one the person is in. */
export function wizardWorkspace(s: Pick<WizardState, 'workspaceId'>, sessionWorkspaceId: string | undefined): string | undefined {
  return s.workspaceId ?? sessionWorkspaceId
}

/** The person switched to another space while this video belongs to a different one. */
export function workspaceMismatch(s: Pick<WizardState, 'workspaceId'>, sessionWorkspaceId: string | undefined): boolean {
  return !!s.workspaceId && !!sessionWorkspaceId && s.workspaceId !== sessionWorkspaceId
}

/** Can the user move forward from `step`? */
export function canAdvance(s: WizardState, step: StepId = s.step): { ok: boolean; reason?: string } {
  switch (step) {
    case 'upload': {
      if (isIdea(s)) {
        const idea = (s.brief.idea ?? '').trim()
        if (idea.length > PRODUCE_LIMITS.ideaChars) return { ok: false, reason: `Shorten the idea to ${PRODUCE_LIMITS.ideaChars.toLocaleString('en')} characters` }
        // your own clips and images are optional, but the writer needs them ready to look at
        if (s.assets.some((a) => a.status === 'uploading' || a.status === 'processing')) return { ok: false, reason: 'Waiting for your clips and images to finish processing' }
        const over = readyAssetIds(s).length - PRODUCE_LIMITS.recordings
        if (over > 0) return { ok: false, reason: `A video can use at most ${PRODUCE_LIMITS.recordings} of your clips and images: remove ${over}` }
        return idea.length >= 10 ? { ok: true } : { ok: false, reason: 'Describe the video in a sentence or more' }
      }
      if (s.assets.some((a) => a.status === 'uploading' || a.status === 'processing')) return { ok: false, reason: 'Waiting for uploads to finish processing' }
      if (!readyAssetIds(s).length) return { ok: false, reason: 'Add at least one recording' }
      const extra = readyAssetIds(s).length - PRODUCE_LIMITS.recordings
      if (extra > 0) return { ok: false, reason: `A video can use at most ${PRODUCE_LIMITS.recordings} recordings: remove ${extra}` }
      return { ok: true }
    }
    case 'brief': {
      const errs = validateBrief(s.brief)
      const first = Object.values(errs)[0]
      return first ? { ok: false, reason: first } : { ok: true }
    }
    case 'generate':
      return s.scenes.length ? { ok: true } : { ok: false, reason: 'The script is not ready yet' }
    case 'rough':
    case 'review': {
      const r = validateScenes(s.scenes, !videoParts(s.brief).narration)
      if (r) return { ok: false, reason: r }
      return staleBriefFields(s).length ? { ok: false, reason: 'Rewrite the script or keep it first' } : { ok: true }
    }
    case 'assemble':
      return { ok: s.run.status === 'done' && s.run.phase === 'assemble' }
  }
}

/** Furthest step the user may jump to via the stepper. */
export function maxReachableStep(s: WizardState): number {
  const order = stepsFor(s).map((x) => x.id)
  let i = 0
  while (i < order.length - 1 && canAdvance(s, order[i]).ok) i++
  // Generate is a process step; if a script exists the user can hop straight to review.
  return i
}

/** Whether the stepper (or the browser's Back and Forward) may show `step` now. Writing is a process, not a page. */
export function canShowStep(s: WizardState, step: StepId): boolean {
  const i = stepsFor(s).findIndex((x) => x.id === step)
  return s.run.status !== 'running' && i >= 0 && i <= maxReachableStep(s) && step !== 'generate' && !(step === 'assemble' && !s.scenes.length)
}

/** The step in the wizard's URL (`?step=`); none is the first. */
export function stepFromSearch(q: URLSearchParams): StepId {
  const v = q.get('step')
  return STEPS.some((x) => x.id === v) ? (v as StepId) : 'upload'
}

/** This script was made into a video before (so another assembly can go into a copy, and a scene can be narrated again there). */
export function assembledOnce(s: Pick<WizardState, 'assembledVersion' | 'scenes' | 'roughed'>): boolean {
  return s.assembledVersion !== undefined || (!s.roughed && s.scenes.some((sc) => !!sc.voice))
}

export function moveScene(scenes: ScriptScene[], from: number, to: number): ScriptScene[] {
  if (from === to || from < 0 || to < 0 || from >= scenes.length || to >= scenes.length) return scenes
  const next = scenes.slice()
  const [s] = next.splice(from, 1)
  next.splice(to, 0, s)
  return next
}

let sceneSeq = 0
export function newScene(assetId?: string, after?: ScriptScene, idea = false): ScriptScene {
  const start = after?.footage[after.footage.length - 1]?.end ?? 0
  return {
    id: `sc_new_${Date.now().toString(36)}_${++sceneSeq}`,
    title: 'New scene',
    headline: '',
    narration: '',
    footage: assetId && !idea ? [{ assetId, start, end: start + 5 }] : [],
    ...(idea ? { visual: { kind: 'motion' as const, points: [] } } : {}),
  }
}

export function insertScene(scenes: ScriptScene[], index: number, scene: ScriptScene): ScriptScene[] {
  const next = scenes.slice()
  next.splice(Math.max(0, Math.min(index, next.length)), 0, scene)
  return next
}

export function updateScene(scenes: ScriptScene[], id: string, patch: Partial<ScriptScene>): ScriptScene[] {
  return scenes.map((s) => (s.id === id ? { ...s, ...patch } : s))
}

export function removeScene(scenes: ScriptScene[], id: string): ScriptScene[] {
  return scenes.filter((s) => s.id !== id)
}

/** Make persisted state safe to resume: interrupted uploads/runs become recoverable states. */
export function sanitizeForResume(s: WizardState): WizardState {
  return {
    ...s,
    assets: s.assets.map((a) => (a.status === 'uploading' && !a.assetId ? { ...a, status: 'error', error: 'Upload was interrupted — add the file again' } : a.status === 'uploading' ? { ...a, status: 'processing' } : a)),
    run: s.run.status === 'running' ? { ...s.run, status: 'idle', interrupted: true, message: 'Interrupted — pick up where you left off' } : s.run,
    // a save that was in flight never finished: send it again
    ...(s.draft?.state === 'saving' ? { draft: { state: 'pending' as const } } : {}),
  }
}

export function storageKey(projectId?: string): string {
  return projectId ? `ps.producer.${projectId}` : 'ps.producer.draft'
}

/** Rebuild wizard state from a saved producer project (resuming from the Library on another device). */
export function stateFromProject(res: ProjectDocResponse): WizardState {
  const { project, summary } = res
  const ai = project.ai ?? {}
  const scenes = ai.script?.scenes ?? []
  const ids = new Set<string>()
  for (const sc of scenes) for (const f of sc.footage) ids.add(f.assetId)
  for (const sc of scenes) if (sc.visual?.kind === 'media') ids.add(sc.visual.assetId)
  for (const a of Object.values(project.assets ?? {})) if (a.kind === 'video' && !ids.size) ids.add(a.id)
  const assets: WizardAsset[] = [...ids].map((id) => {
    const a = project.assets?.[id]
    return { localId: id, assetId: id, name: a?.name ?? 'Recording', size: a?.sizeBytes ?? 0, status: 'ready', progress: 1, duration: a?.duration, hasAudio: a?.hasAudio }
  })
  const brief: Brief = ai.brief ?? { ...defaultBrief(), title: summary.name }
  const status = ai.status
  const step: StepId = status === 'assembled' ? 'assemble' : scenes.length ? (ai.rough && brief.source === 'idea' ? 'rough' : 'review') : assets.length || brief.source === 'idea' ? 'brief' : 'upload'
  return {
    step,
    projectId: summary.id,
    workspaceId: summary.workspaceId,
    assets,
    brief,
    scenes,
    ...(scenes.length ? { scriptBrief: ai.script?.brief ?? brief } : {}),
    transcribed: status && status !== 'draft' ? [...ids] : [],
    run: status === 'assembled' ? { status: 'done', phase: 'assemble', message: 'Video assembled' } : { status: 'idle' },
    draft: { state: 'saved' },
    ...(ai.rough && status !== 'assembled' ? { roughed: true } : {}),
  }
}
