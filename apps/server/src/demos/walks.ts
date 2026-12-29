// The five jobs, done by pressing Producer's own buttons (roadmap step 38). Each walk goes from part to part of its demo
// (core demos.ts): what happens inside `part` is in the video, over that part's voice; what happens between parts, and
// every wait for a job, is not. Buttons are named as a person reads them, so a renamed one stops the demo and says so.
import { DEMO_IDEA, DEMO_MAIN, DEMO_SITE, demoIdeaFrom, type Asset, type DemoId, type Project } from '@producer/core'
import type { Screen } from './screen'

export interface Walk {
  s: Screen
  /** Record a part of the demo while `act` does it. */
  part(id: string, act: () => Promise<void>): Promise<void>
  /** The recording three of them use, by its name in the Library. */
  recording?: { id: string; name: string }
  /** A project with only the recording on it, as Upload then New project makes one. */
  recordingProject(name: string): Promise<string>
  /** Export a project made by the walk, as its result: played from `from` seconds. */
  result(projectId: string, from?: (p: Project) => number): Promise<void>
  /** Projects made in the space since the demo began, oldest first. */
  projectsMade(): Promise<Array<{ id: string; name: string }>>
}
export interface MadeResult {
  asset: Asset
  from: number
}

const DIALOG = { css: '[role=dialog]' }
const projectOf = (s: Screen) => {
  const id = /^\/edit\/([^/]+)/.exec(s.path)?.[1]
  if (!id) throw new Error('The editor didn’t open.')
  return id
}
/** The editor saves as it goes; leaving it sends what is left. */
const leaveEditor = async (s: Screen) => {
  const id = projectOf(s)
  await new Promise((r) => setTimeout(r, 3000))
  await s.go('/')
  return id
}

async function pickRecording(w: Walk) {
  const { s } = w
  await s.press({ name: 'From library' })
  await s.until({ css: '.ps-er-pick' })
  await s.see()
  // its tile says how long it is, then its name
  await s.press({ name: new RegExp(`${w.recording!.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) })
}

export const WALKS: Record<DemoId, (w: Walk) => Promise<void>> = {
  async cleanup(w) {
    const { s } = w
    await s.go('/')
    await w.part('pick', async () => {
      s.hold(0.6)
      await s.press({ name: 'Create new' })
      s.hold(0.6)
      await s.press({ name: 'Edit my recording' })
      s.hold(0.4)
      await pickRecording(w)
      s.hold(0.8)
    })
    await s.press({ name: 'Edit this recording' }, { quiet: true })
    await s.until({ name: /^Apply \d+ cut/ }, { minutes: 25, or: { name: 'Try again' } })
    await w.part('plan', async () => {
      s.hold(0.8)
      await s.zoom(DIALOG)
      s.hold(2)
      await s.scroll('.ed-cleanup-list', 0.6)
      s.hold(1.6)
      await s.press({ name: /^Apply \d+ cut/ })
      s.hold(0.4)
    })
    await s.until({ name: 'Polish the voice' })
    await w.part('sound', async () => {
      await s.zoom(DIALOG)
      s.hold(0.7)
      await s.press({ name: 'Polish the voice' }, { quiet: true })
      await s.until({ name: 'Use the polished voice' }, { minutes: 15 })
      await s.see()
      s.hold(1.2)
      await s.press({ name: 'Use the polished voice' })
    })
    await s.until({ css: '.ed-cleanup-looks' })
    await w.part('look', async () => {
      await s.zoom(DIALOG)
      s.hold(0.7)
      // the first look after “No look”
      await s.press({ css: '.ed-cleanup-looks button:nth-child(2)' })
      s.hold(0.4)
      await s.press({ name: /^Use / })
      await s.until({ name: 'Add captions' })
      await s.see()
      s.hold(0.7)
      await s.press({ name: 'Add captions' }, { quiet: true })
      await s.until({ css: '.ed-cleanup-report' }, { minutes: 5 })
      await s.see()
    })
    await w.part('done', async () => {
      await s.zoom(DIALOG)
      s.hold(1.2)
      await s.press({ name: 'Close' })
      await s.zoom(null)
      s.hold(1.4)
    })
    await w.result(await leaveEditor(s))
  },

  async shorts(w) {
    const { s } = w
    await s.go('/')
    await w.part('pick', async () => {
      s.hold(0.6)
      await s.press({ name: 'Create new' })
      s.hold(0.6)
      await s.press({ name: 'Make shorts from a recording' })
      s.hold(0.4)
      await pickRecording(w)
      s.hold(0.8)
    })
    await s.press({ name: 'Find its shorts' }, { quiet: true })
    await s.until({ name: /^Make \d+ short/ }, { minutes: 25, or: { name: 'Try again' } })
    await w.part('moments', async () => {
      s.hold(0.8)
      await s.zoom(DIALOG)
      s.hold(1.4)
      await s.scroll(null, 0.8)
      // close enough to read why it was chosen
      await s.zoom({ css: '.ps-ms-row' })
      s.hold(2)
    })
    await w.part('make', async () => {
      await s.zoom(DIALOG)
      s.hold(0.6)
      await s.press({ name: /^Make \d+ short/ }, { quiet: true })
      await s.until({ name: /ready to edit$/ }, { minutes: 15 })
      await s.see()
      s.hold(1.6)
    })
    const made = (await w.projectsMade()).slice(0, 3)
    if (!made.length) throw new Error('No shorts were made.')
    for (const p of made) await w.result(p.id)
  },

  async graphics(w) {
    const { s } = w
    const id = await w.recordingProject('A talk about recording yourself')
    await s.go(`/edit/${id}`)
    await s.until({ css: '.tl-clip.t-video' })
    await w.part('open', async () => {
      s.hold(0.6)
      await s.press({ css: '.tl-clip.t-video' }, { button: 'right' })
      s.hold(0.4)
      // the menu is long and small: close enough to read
      await s.zoom({ name: 'Add graphics…' })
      s.hold(0.4)
      await s.point({ name: 'Add graphics…' })
      s.hold(0.4)
    })
    await s.press({ name: 'Add graphics…' }, { quiet: true })
    await s.until({ name: 'See the stills' }, { minutes: 25, or: { name: 'Try again' } })
    await w.part('moments', async () => {
      await s.zoom(DIALOG)
      s.hold(1.6)
      await s.scroll(null, 0.7)
      s.hold(1.4)
      await s.press({ name: 'See the stills' })
      s.hold(0.3)
    })
    await s.until({ name: /^Put (the|\d+) graphic/ })
    await w.part('stills', async () => {
      await s.zoom(DIALOG)
      s.hold(1.4)
      await s.scroll(null, 0.8)
      s.hold(1.4)
    })
    await w.part('put', async () => {
      await s.press({ name: /^Put (the|\d+) graphic/ }, { quiet: true })
      await s.until({ name: 'Close' }, { minutes: 5 })
      await s.see()
      s.hold(0.7)
      await s.press({ name: 'Close' })
      await s.zoom(null)
      s.hold(1.2)
    })
    await leaveEditor(s)
    // from just before the first graphic comes on
    await w.result(id, (p) => Math.max(0, Math.min(...p.tracks.flatMap((t) => (t.main || t.kind === 'audio' || t.kind === 'caption' ? [] : t.items.map((i) => i.start))), 1e6) - 1))
  },

  async idea(w) {
    const { s } = w
    await s.go('/producer/new')
    if (await s.sees({ name: 'From an idea, clips or images' })) await s.press({ name: 'From an idea, clips or images' }, { quiet: true })
    await s.until({ css: '#ps-idea' })
    // scenes the AI draws, as the voice says: every other visual is unticked (animated text is always allowed)
    await s.until({ css: '.ps-kind[data-kind=drawn]:has(input:enabled:checked)' })
    const other = { css: '.ps-kinds .ps-kind:not([data-kind=drawn]):has(input:enabled:checked)' }
    for (let i = 0; i < 12 && (await s.sees(other)); i++) await s.press(other)
    await s.point({ name: 'Describe your video' })
    await w.part('idea', async () => {
      s.hold(0.5)
      await s.zoom({ css: '#ps-idea' })
      await s.type('#ps-idea', DEMO_IDEA.idea)
      s.hold(0.6)
      await s.press({ name: `${DEMO_IDEA.lengthSec} seconds` })
      s.hold(0.4)
      await s.zoom({ css: '.ps-kind[data-kind=drawn]' })
      s.hold(1)
    })
    await s.press({ name: 'Continue to brief' }, { quiet: true })
    await s.until({ css: '#b-title' })
    await w.part('brief', async () => {
      await s.type('#b-title', DEMO_IDEA.title)
      s.hold(0.6)
      await s.scroll(null, 0.8)
      s.hold(1)
    })
    await s.press({ name: 'Write the script' }, { quiet: true })
    // the script step may ask once more before it writes
    if (!(await s.sees({ name: 'Assemble video' })) && (await s.sees({ name: 'Write the script' }))) await s.press({ name: 'Write the script' }, { quiet: true })
    await s.until({ name: 'Assemble video' }, { minutes: 15, or: { name: 'Try again' } })
    await w.part('script', async () => {
      s.hold(0.5)
      await s.zoom({ css: '.ps-scene' })
      s.hold(1.8)
      await s.zoom(null)
      await s.scroll(null, 0.8)
      s.hold(1)
      await s.scroll(null, 0.8)
      s.hold(0.8)
    })
    await w.part('assemble', async () => {
      await s.press({ name: 'Assemble video' }, { quiet: true })
      await new Promise((r) => setTimeout(r, 2500))
      if (await s.sees({ name: 'Assemble video' })) await s.press({ name: 'Assemble video' }, { quiet: true })
      await new Promise((r) => setTimeout(r, 6000))
      await s.see()
      s.hold(1.2)
      await s.until({ name: 'Your video is ready' }, { minutes: 60, or: { name: 'Assembly failed' } })
      await s.see()
      s.hold(1)
    })
    await s.press({ name: 'Open in editor' }, { quiet: true })
    await s.until({ css: '.tl-clip' }, { minutes: 2 })
    await w.result(await leaveEditor(s), demoIdeaFrom)
  },

  async brandkit(w) {
    const { s } = w
    await s.go('/brand')
    await s.until({ name: 'Fill in from your website' })
    await w.part('address', async () => {
      s.hold(0.8)
      await s.press({ name: 'Fill in from your website' })
      await s.zoom(DIALOG)
      s.hold(0.4)
      await s.type('#brand-site-url', DEMO_SITE)
      s.hold(0.5)
      await s.press({ name: 'Read the website' })
      s.hold(0.4)
    })
    await s.until({ name: 'Fill in the kit' }, { minutes: 6, or: { css: '#brand-site-err' } })
    await w.part('found', async () => {
      await s.zoom(DIALOG)
      s.hold(0.6)
      // the dialog fills the window: closer, to read where the colours came from
      await s.zoom({ css: '.ps-bfs-row:nth-of-type(2)' })
      s.hold(1)
      // its ink as the main colour: white words and every colour of the logo read on it
      if (await s.sees({ name: `Make ${DEMO_MAIN} the main colour` })) await s.press({ name: `Make ${DEMO_MAIN} the main colour` })
      s.hold(1)
      await s.zoom(DIALOG)
      await s.scroll(null, 0.8)
      s.hold(0.8)
    })
    await w.part('saved', async () => {
      await s.press({ name: 'Fill in the kit' }, { quiet: true })
      await s.until({ name: 'Save changes' }, { minutes: 2 })
      await s.see()
      s.hold(0.7)
      await s.press({ name: 'Save changes' })
      await new Promise((r) => setTimeout(r, 1500))
      await s.see()
      s.hold(1.4)
    })
  },
}

