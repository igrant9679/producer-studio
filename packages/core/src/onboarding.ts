// First-run onboarding: what a new space's Home offers (roadmap step 31a; the checklist was A-6), ticked from what the
// space really holds, and its sample project and sample recording.

// GET  /api/workspaces/:id/onboarding                  -> OnboardingState (viewer+)
// PUT  /api/workspaces/:id/onboarding {dismissed}      -> OnboardingState (any member: it's their own checklist)
// POST /api/workspaces/:id/onboarding/sample-recording -> AssetRecord (editor+): the one-minute sample, added once
export type OnboardingStepId = 'video' | 'post' | 'brand' | 'invite'

export interface OnboardingState {
  /**
   * Done, from the space's real state: a video exported, one downloaded, shared or sent to Publisher, the brand kit
   * saved, a teammate in (or invited).
   */
  steps: Record<OnboardingStepId, boolean>
  /** This person hid the checklist in this space. */
  dismissed: boolean
  /** The sample project made with the space, while it still exists. */
  sampleProjectId?: string
  /** This server has the sample recording to offer (the hosted site does; a desktop doesn't). */
  sampleRecording?: boolean
  /** The sample recording already added to this space, while it is still there (opened rather than added again). */
  sampleRecordingId?: string
}

export const ONBOARDING_STEPS: ReadonlyArray<{ id: OnboardingStepId; title: string; body: string }> = [
  { id: 'video', title: 'Make your first video', body: 'Clean up a recording, make shorts, record yourself or start from an idea, then export it.' },
  { id: 'post', title: 'Get it ready to post', body: 'Download it, share a link for comments, or send it to Publisher with its words and thumbnail.' },
  { id: 'brand', title: 'Set your brand kit', body: 'Colours, fonts, logo and voice, used by every video in this space. Producer can read them from your website.' },
  { id: 'invite', title: 'Invite a teammate', body: 'Editors make and change videos; viewers watch and comment.' },
]

/** The four ways in a new space's Home offers, each starting with what Producer would choose (step 31a). */
export const FIRST_CHOICES = [
  { id: 'cleanup', title: 'Clean up a recording', body: 'Repeats, false starts, pauses and fillers out; the voice polished; captions on.' },
  { id: 'shorts', title: 'Make shorts from a long one', body: 'The moments worth posting from a talk, webinar or interview, cut to size.' },
  { id: 'record', title: 'Record yourself now', body: 'Camera and teleprompter in the browser, on a computer or a phone.' },
  { id: 'idea', title: 'A video from an idea', body: 'Describe it or paste a script: written, narrated and animated for you.' },
] as const
export type FirstChoiceId = (typeof FIRST_CHOICES)[number]['id']

/** The sample recording's name in the Library (public domain: NASA, as the nightly rehearsal's recordings). */
export const SAMPLE_RECORDING_NAME = 'Sample recording (NASA interview, public domain).mp4'

export function onboardingProgress(s: Pick<OnboardingState, 'steps'>): { done: number; total: number } {
  const total = ONBOARDING_STEPS.length
  return { done: ONBOARDING_STEPS.filter((x) => s.steps[x.id]).length, total }
}
