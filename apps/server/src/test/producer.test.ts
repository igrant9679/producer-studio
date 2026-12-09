// Producer AI assembly never loses work: it uses the brief as it is now, keeps edits made to the project while it ran
// (and refuses to replace an edited timeline), reuses the voices a failed run made, asks before re-assembling over
// edits, and can assemble into a copy. Kokoro is replaced by a short sine WAV; everything else is real.
import fs from 'node:fs'
import { eq } from 'drizzle-orm'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { type AudioItem, createShapeItem, type Project, type ProjectDocResponse, type ScriptScene } from '@producer/core'
import { ctx } from '../context'
import { assets, jobs } from '../db/schema'
import { DRAWN_LIMITS, editedSinceAssembly, sceneSpans, timelineFingerprint } from '../ai/produce'
import { type AiProvider, setProvider } from '../ai/provider'
import { MUSIC_DUCK_DB, sfxManifest } from '../ai/soundtrack'
import { tts } from '../ai/tts'
import { enqueue, getJob } from '../jobs/queue'
import { inlineContext } from '../jobs/worker'
import { ffmpeg } from '../media/proc'
import { type Client, produceAssembleHere as produceAssemble, setup, signup } from './helpers'

let client: Client
let workspaceId = ''

const brief = { title: 'Spring tour', audience: 'Ops managers', goal: 'Show the new dashboard', tone: 'Friendly', template: 'studio-dark', voice: 'af_heart', aspect: '16:9' as const }
const scenes: ScriptScene[] = [
  { id: 's01', title: 'Hook', headline: 'Meet the dashboard', narration: 'Here is the dashboard you will see every morning.', footage: [] },
  { id: 's02', title: 'Close', headline: 'Start today', narration: 'Open it today and see for yourself.', footage: [] },
]

/** Stands in for Kokoro: a 1.2 s tone per line; `during(text)` runs while that line is being voiced. */
let during: (text: string) => Promise<void> = async () => undefined
const spoken: Array<{ text: string; voice: string }> = []
beforeAll(async () => {
  const t = await setup()
  const u = await signup(t.app, 'Producer')
  client = u.client
  workspaceId = u.workspaceId
  vi.spyOn(tts, 'synthesize').mockImplementation(async (text, out, opts) => {
    spoken.push({ text, voice: opts.voice })
    await during(text)
    await ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=24000', '-t', '1.2', out])
    return { duration: 1.2, sampleRate: 24000 }
  })
})
afterEach(() => {
  during = async () => undefined
  spoken.length = 0
})

async function newProject(name = 'Spring tour'): Promise<string> {
  const r = await client.json<ProjectDocResponse>('POST', '/api/projects', { workspaceId, name, kind: 'producer', width: 1920, height: 1080 })
  expect(r.status).toBe(200)
  return r.body.project.id
}
const load = async (id: string) => (await client.json<ProjectDocResponse>('GET', `/api/projects/${id}`)).body

/** Ask for an assembly, then run its job here (tests run no worker). */
async function assemble(projectId: string, body: Record<string, unknown> = {}) {
  const r = await client.json('POST', '/api/ai/produce/assemble', { projectId, scenes, brief, ...body })
  if (r.status !== 200) return { status: r.status, body: r.body, run: async () => undefined as never }
  const job = (await getJob(r.body.id))!
  const run = () => produceAssemble(inlineContext({ id: job.id, kind: 'ai.produce.assemble', workspaceId, userId: job.userId, projectId: job.projectId, input: job.input }))
  return { status: r.status, body: r.body, run }
}

/** Save an edit to the timeline the way the editor does. */
async function editTimeline(projectId: string) {
  const cur = await load(projectId)
  const doc: Project = structuredClone(cur.project)
  doc.tracks[0].items.push(createShapeItem(Math.max(0, ...doc.tracks[0].items.map((i) => i.start + i.duration)), { name: 'My own card', duration: 2 }))
  const r = await client.json('PUT', `/api/projects/${projectId}`, { project: doc, baseVersion: cur.version })
  expect(r.status).toBe(200)
}
const hasMyCard = (p: Project) => p.tracks.some((t) => t.items.some((i) => i.name === 'My own card'))

describe('Producer AI assembly', () => {
  it('uses the brief as it is now: voice, look and title changed after the script was written', async () => {
    const id = await newProject()
    const a = await assemble(id, { brief: { ...brief, title: 'Autumn tour', voice: 'am_eric' } })
    expect(a.status).toBe(200)
    await a.run()
    expect(spoken.map((s) => s.voice)).toEqual(['am_eric', 'am_eric'])
    const p = (await load(id)).project
    expect(p.tracks.some((t) => t.items.some((i) => i.type === 'text' && i.text === 'Autumn tour'))).toBe(true)
    expect(p.ai?.brief).toMatchObject({ title: 'Autumn tour', voice: 'am_eric' })
  })

  it('assembles a video made from an idea (animated text and a diagram) the same way', async () => {
    const id = await newProject('From an idea')
    const ideaScenes: ScriptScene[] = [
      { ...scenes[0], visual: { kind: 'motion', points: ['Every morning', 'One view'] } },
      { ...scenes[1], visual: { kind: 'diagram', diagram: { type: 'steps', items: ['Open', 'Look', 'Decide'] } } },
    ]
    const r = await client.json('POST', '/api/ai/produce/assemble', { projectId: id, scenes: ideaScenes, brief: { ...brief, source: 'idea', idea: 'A tour of the dashboard' } })
    expect(r.status).toBe(200)
    const job = (await getJob(r.body.id))!
    await produceAssemble(inlineContext({ id: job.id, kind: 'ai.produce.assemble', workspaceId, userId: job.userId, projectId: id, input: job.input }))
    const p = (await load(id)).project
    expect(p.ai?.status).toBe('assembled')
    expect(p.ai?.script?.scenes.map((s) => s.visual?.kind)).toEqual(['motion', 'diagram'])
    expect(p.tracks.some((t) => t.items.some((i) => i.type === 'text' && i.text === 'Decide'))).toBe(true)
  })

  it('adds music composed on the cuts (ducked under the voice) and sound effects as clips, made once and reused', async () => {
    const id = await newProject('With sound')
    const ideaScenes: ScriptScene[] = [
      { ...scenes[0], visual: { kind: 'motion', points: ['Every morning', 'One view'] } },
      { ...scenes[1], visual: { kind: 'diagram', diagram: { type: 'steps', items: ['Open', 'Look', 'Decide'] } } },
    ]
    const go = async () => {
      const a = await assemble(id, { scenes: ideaScenes, brief: { ...brief, source: 'idea', idea: 'A tour of the dashboard', music: 'mallet', soundEffects: true } })
      expect(a.status).toBe(200)
      return a.run()
    }
    const made = (kind: string) => ctx().db.select().from(assets).where(eq(assets.workspaceId, workspaceId)).then((rows) => rows.filter((r) => r.meta.generated?.kind === kind))
    const res = await go()
    expect(res.notes).toBeUndefined()
    const p = (await load(id)).project
    const layout = sceneSpans(ideaScenes, new Map(ideaScenes.map((s) => [s.id, { duration: 1.2 }])))
    // the music: one clip the length of the video, on its own track that ducks under the narration
    const music = p.tracks.find((t) => t.name === 'Music')!
    expect(music.duck).toBe(MUSIC_DUCK_DB)
    expect(music.items).toHaveLength(1)
    const song = p.assets[(music.items[0] as AudioItem).assetId]
    expect(song.duration).toBeGreaterThan(layout.duration - 0.2)
    expect(song.duration).toBeLessThan(layout.duration + 0.2)
    expect((await made('music'))[0].meta.generated).toMatchObject({ provider: 'huashu-motion', model: 'mallet' })
    // the effects: a whoosh whose peak lands on each cut, a landing on the title, pops on the graphics, a ding at the close
    const fx = p.tracks.find((t) => t.name === 'Sound effects')!
    const names = fx.items.map((i) => i.name)
    expect(names.filter((n) => n === 'cut sound')).toHaveLength(3)
    expect(names).toEqual(expect.arrayContaining(['title sound', 'appear sound', 'close sound']))
    const whoosh = sfxManifest()!.kits.crisp.roles['whoosh.short']
    const cuts = fx.items.filter((i) => i.name === 'cut sound')
    cuts.forEach((it, k) => {
      const take = whoosh.takes.find((t) => p.assets[(it as AudioItem).assetId].name.includes(t.file.split('/')[1].replace('.ogg', '')))!
      expect(it.start + take.sync).toBeCloseTo([...layout.spans.map((s) => s.start), layout.closeStart!][k], 2)
    })
    expect(fx.items.every((i) => i.start >= 0 && (i as AudioItem).volume > 0 && (i as AudioItem).volume <= 1)).toBe(true)
    // assembled again unchanged: the same music and the same effect files, nothing made twice
    const counts = [(await made('music')).length, (await made('sfx')).length]
    await go()
    expect([(await made('music')).length, (await made('sfx')).length]).toEqual(counts)
    // no music and no effects asked for: neither track
    const plain = await assemble(id, { scenes: ideaScenes, brief: { ...brief, music: 'off', soundEffects: false } })
    await plain.run()
    expect((await load(id)).project.tracks.map((t) => t.name)).not.toEqual(expect.arrayContaining(['Music']))
    expect((await load(id)).project.tracks.some((t) => t.name === 'Sound effects')).toBe(false)
  }, 240_000)

  it('leaves out what the brief turns off: no voice is made for a video with no narration, and the words and cards go', async () => {
    const id = await newProject('Just the animation')
    const silent: ScriptScene[] = [
      { ...scenes[0], narration: 'A square slides across the frame and settles in the middle of it.', visual: { kind: 'animation', style: 'row', objects: [{ name: 'rocket', label: 'Launch' }, { name: 'globe', label: 'World' }] } },
      { ...scenes[1], narration: 'Nothing could be made for this one, so its headline stands in.', visual: { kind: 'motion', points: [] } },
    ]
    const a = await assemble(id, { scenes: silent, brief: { ...brief, source: 'idea', idea: 'A rocket', narration: false, captions: false, onScreenText: false, cards: false } })
    expect(a.status).toBe(200)
    await a.run()
    expect(spoken).toEqual([])
    const p = (await load(id)).project
    const names = p.tracks.map((t) => t.name)
    expect(names).not.toContain('Voiceover')
    expect(names.some((n) => /caption/i.test(n))).toBe(false)
    const texts = p.tracks.flatMap((t) => t.items).filter((i) => i.type === 'text')
    // no cards, no labels, no headline but the scene with nothing else to show
    expect(texts.map((i) => i.name)).toEqual(['s02 headline'])
    const main = p.tracks.find((t) => t.main)!
    expect(main.items.map((i) => i.name)).not.toContain('Title card')
    expect(main.items.map((i) => i.name)).not.toContain('Close card')
    expect(main.items[0].start).toBe(0)
    expect(p.ai?.script?.scenes.every((s) => !s.voice)).toBe(true)
  })

  it('an AI-drawn scene is rendered into a clip filling the frame, reused while nothing changed; one with no AI becomes text', async ({ skip }) => {
    if (!ctx().config.chromePath || !fs.existsSync(ctx().config.chromePath!)) skip()
    const id = await newProject('Drawn')
    const code = 'function draw(ctx, t, env) { ctx.fillStyle = env.palette.accent; ctx.fillRect(40 + t * 50, env.H / 2 - 40, 80, 80); }'
    const drawn: ScriptScene[] = [
      { ...scenes[0], visual: { kind: 'drawn', prompt: 'A square slides right', code } },
      // no code yet and no AI in this space: animated text, with the reason
      { ...scenes[1], visual: { kind: 'drawn', prompt: 'A circle grows' } },
    ]
    const run = async (sc: ScriptScene[]) => {
      const r = await client.json('POST', '/api/ai/produce/assemble', { projectId: id, scenes: sc, brief: { ...brief, source: 'idea', idea: 'Shapes' } })
      expect(r.status).toBe(200)
      const job = (await getJob(r.body.id))!
      const out = await produceAssemble(inlineContext({ id: job.id, kind: 'ai.produce.assemble', workspaceId, userId: job.userId, projectId: id, input: job.input }))
      return { out, p: (await load(id)).project }
    }
    const { out, p } = await run(drawn)
    const made = p.ai!.script!.scenes[0].visual as Extract<ScriptScene['visual'], { kind: 'drawn' }>
    expect(made).toMatchObject({ kind: 'drawn', code, assetId: expect.any(String) })
    expect(p.tracks.find((t) => t.main)!.items.find((i) => i.type === 'video')).toMatchObject({ assetId: made.assetId, fit: 'cover', muted: true })
    const row = (await ctx().db.select().from(assets).where(eq(assets.id, made.assetId!)))[0]
    expect(row).toMatchObject({ origin: 'ai', kind: 'video', status: 'ready' })
    expect(row.meta.generated).toMatchObject({ kind: 'drawn', model: 'code' })
    // the scene that couldn't be drawn is text in this video (its headline stands in), and the script still asks for the
    // drawing, so the next assembly tries again
    expect(p.ai!.script!.scenes[1].visual).toEqual(drawn[1].visual)
    expect(p.tracks.flatMap((t) => t.items).some((i) => i.type === 'text' && i.name === 's02 headline')).toBe(true)
    expect(p.tracks.find((t) => t.main)!.items.filter((i) => i.type === 'video')).toHaveLength(1)
    expect(out.notes?.[0]).toMatch(/^s02: /)
    // again, unchanged: the same clip
    const again = await run(p.ai!.script!.scenes.map((s, i) => (i === 0 ? s : drawn[1])))
    expect((again.p.ai!.script!.scenes[0].visual as { assetId?: string }).assetId).toBe(made.assetId)
  }, 240_000)

  it('a scene drawn in another style is reused on the next assembly too, not drawn again', async ({ skip }) => {
    if (!ctx().config.chromePath || !fs.existsSync(ctx().config.chromePath!)) skip()
    const id = await newProject('Drawn in a style')
    const code = 'function draw(ctx, t, env) { ctx.fillStyle = env.palette.ink; ctx.fillRect(40 + t * 50, env.H / 2 - 40, 80, 80); }'
    const styled = { ...brief, source: 'idea', idea: 'Shapes', drawingStyle: 'sketchbook' }
    const run = async (sc: ScriptScene[]) => {
      const r = await client.json('POST', '/api/ai/produce/assemble', { projectId: id, scenes: sc, brief: styled })
      expect(r.status).toBe(200)
      const job = (await getJob(r.body.id))!
      const out = await produceAssemble(inlineContext({ id: job.id, kind: 'ai.produce.assemble', workspaceId, userId: job.userId, projectId: id, input: job.input }))
      return { out, p: (await load(id)).project }
    }
    const first = await run([{ ...scenes[0], visual: { kind: 'drawn', prompt: 'A square slides right', code, style: 'sketchbook' } as never }, scenes[1]])
    const made = first.p.ai!.script!.scenes[0].visual as { kind: string; style?: string; assetId?: string; code?: string }
    expect(made).toMatchObject({ kind: 'drawn', style: 'sketchbook', code, assetId: expect.any(String) })
    // the saved scenes go back as they are: there is no AI in this space, so a scene taken for another style's would
    // lose its code, fail to be written again and leave the video without its clip
    const again = await run(first.p.ai!.script!.scenes)
    expect(again.out.notes ?? []).toEqual([])
    expect(again.p.tracks.find((t) => t.main)!.items.find((i) => i.type === 'video')).toMatchObject({ assetId: made.assetId })
    expect((again.p.ai!.script!.scenes[0].visual as { assetId?: string }).assetId).toBe(made.assetId)
  }, 240_000)

  it('a clip that can’t be made is drawn by the AI instead of left a text card; with nothing to draw it with, text and the reason', async ({ skip }) => {
    if (!ctx().config.chromePath || !fs.existsSync(ctx().config.chromePath!)) skip()
    const code = 'function draw(ctx, t, env) { ctx.fillStyle = env.palette.accent; ctx.fillRect(40 + t * 50, env.H / 2 - 40, 80, 80); }'
    // no clip key in this space: every clip fails with the same reason
    const film: ScriptScene[] = [
      { ...scenes[0], visual: { kind: 'aiVideo', prompt: 'A red race car speeds down a city street at night' } },
      { ...scenes[1], id: 's02', title: 'Finish', narration: 'It crosses the line first.', visual: { kind: 'aiVideo', prompt: 'It crosses the finish line under a shower of sparks' } },
      { ...scenes[1], id: 's03', visual: { kind: 'aiVideo', prompt: 'The driver climbs out and waves to the crowd' } },
    ]
    const run = async (id: string, extra: Record<string, unknown>) => {
      const r = await client.json('POST', '/api/ai/produce/assemble', { projectId: id, scenes: film, brief: { ...brief, source: 'idea', idea: 'A race', ...extra } })
      expect(r.status).toBe(200)
      const job = (await getJob(r.body.id))!
      const out = await produceAssemble(inlineContext({ id: job.id, kind: 'ai.produce.assemble', workspaceId, userId: job.userId, projectId: id, input: job.input }))
      return { out, p: (await load(id)).project }
    }
    // the space's animation AI: writes the drawing, then finds nothing to change in its frames
    const asked: string[] = []
    let writing = 0
    let together = 0
    setProvider({
      id: 'anthropic-key',
      status: async () => ({ available: true, detail: 'fake', model: 'fake' }),
      write: async () => '',
      runAgent: async () => ({ text: '' }),
      structured: async (req: { prompt: string; images: unknown[] }) => {
        asked.push(req.prompt)
        if (req.images.length) return { problems: 'none', changed: false, code }
        // the model takes a while to write a drawing: the next scene's is asked for meanwhile
        together = Math.max(together, ++writing)
        await new Promise((r) => setTimeout(r, 400))
        writing--
        return { plan: 'A square slides across', code }
      },
    } as unknown as AiProvider)
    try {
      // a film asked for in full motion: each scene is drawn from its clip's own description
      const { out, p } = await run(await newProject('Clip fallback'), { motion: 'full' })
      const visuals = p.ai!.script!.scenes.map((s) => s.visual)
      expect(visuals.map((v) => v?.kind)).toEqual(['drawn', 'drawn', 'drawn'])
      expect(visuals[0]).toMatchObject({ kind: 'drawn', prompt: film[0].visual!.kind === 'aiVideo' ? film[0].visual.prompt : '', code, assetId: expect.any(String) })
      expect(asked.some((a) => a.includes('A red race car speeds down a city street at night'))).toBe(true)
      expect(asked.some((a) => a.includes('It crosses the finish line under a shower of sparks'))).toBe(true)
      expect(p.tracks.find((t) => t.main)!.items.filter((i) => i.type === 'video')).toHaveLength(3)
      // the first scene leads: the others are shown its code (the same car is the same car), and never the other way
      const SAME_FILM = 'THE SAME FILM, AN EARLIER SCENE'
      const writes = asked.filter((a) => !a.includes('THE CODE YOU WROTE'))
      expect(writes).toHaveLength(3)
      expect(writes[0]).not.toContain(SAME_FILM)
      expect(writes[0]).toContain('A red race car speeds down a city street at night')
      for (const w of writes.slice(1)) {
        expect(w).toContain(SAME_FILM)
        expect(w).toContain(code)
      }
      // drawings wait on the model for minutes, so the ones after the first are drawn two at a time
      expect(together).toBe(2)
      // one line for both scenes: what stands in, and why the clip wasn't made
      const lines = (out.notes ?? []).filter((n) => /^s0/.test(n))
      expect(lines).toHaveLength(1)
      expect(lines[0]).toMatch(/^s01, s02, s03: The AI drew this scene because its clip couldn’t be made\. \S/)
    } finally {
      setProvider(undefined)
    }
    // no AI to draw with (and drawn scenes weren't asked for): animated text, with the clip's reason and nothing else
    const { out, p } = await run(await newProject('Clip fallback, no AI'), {})
    // the video shows text; the script keeps asking for the clips, for the next assembly
    expect(p.ai!.script!.scenes.map((s) => s.visual?.kind)).toEqual(['aiVideo', 'aiVideo', 'aiVideo'])
    expect(p.tracks.find((t) => t.main)!.items.filter((i) => i.type === 'video')).toHaveLength(0)
    const lines = (out.notes ?? []).filter((n) => /^s0/.test(n))
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatch(/^s01, s02, s03: /)
    expect(lines[0]).not.toMatch(/The AI drew|stands in/)
  }, 300_000)

  it('a run stopped part way keeps the drawings it finished: the next assembly uses them and draws only the rest', async ({ skip }) => {
    if (!ctx().config.chromePath || !fs.existsSync(ctx().config.chromePath!)) skip()
    const id = await newProject('Stopped part way')
    const codeFor = (colour: string) => `function draw(ctx, t, env) { ctx.fillStyle = '${colour}'; ctx.fillRect(40 + t * 50, env.H / 2 - 40, 80, 80); }`
    const film: ScriptScene[] = [
      { ...scenes[0], visual: { kind: 'drawn', prompt: 'A red square slides right' } },
      { ...scenes[1], id: 's02', title: 'Middle', narration: 'It keeps going all the way.', visual: { kind: 'drawn', prompt: 'A blue square slides right' } },
      { ...scenes[1], id: 's03', visual: { kind: 'drawn', prompt: 'A green square slides right' } },
    ]
    const noteOf = (prompt: string) => /WHAT TO DRAW \(the director's note\)\n(.+)/.exec(prompt)?.[1] ?? ''
    const colourOf = (note: string) => (/red/.test(note) ? 'red' : /blue/.test(note) ? 'blue' : 'green')
    const drawnClips = async () => (await ctx().db.select().from(assets).where(eq(assets.projectId, id))).filter((r) => r.meta?.generated?.kind === 'drawn')
    const stop = new AbortController()
    let stopping = true
    let writes: Array<{ note: string; prompt: string }> = []
    setProvider({
      id: 'anthropic-key',
      status: async () => ({ available: true, detail: 'fake', model: 'fake' }),
      write: async () => '',
      runAgent: async () => ({ text: '' }),
      structured: async (req: { prompt: string; images: unknown[] }) => {
        const note = noteOf(req.prompt)
        const code = codeFor(colourOf(note))
        if (req.images.length) return { problems: 'none', changed: false, code }
        writes.push({ note, prompt: req.prompt })
        if (stopping && /blue/.test(note)) {
          // this one is still being written when the job is stopped: the other two are finished by then
          // (up to six minutes: on a busy machine two drawings take a while)
          for (let i = 0; i < 1800 && (await drawnClips()).filter((r) => r.status === 'ready').length < 2; i++) await new Promise((r) => setTimeout(r, 200))
          stop.abort()
          throw new Error('stopped')
        }
        return { plan: 'A square slides across', code }
      },
    } as unknown as AiProvider)
    const start = async () => {
      const r = await client.json('POST', '/api/ai/produce/assemble', { projectId: id, scenes: film, brief: { ...brief, source: 'idea', idea: 'Squares' } })
      expect(r.status).toBe(200)
      return (await getJob(r.body.id))!
    }
    try {
      const job = await start()
      const bar: number[] = []
      const said: string[] = []
      const first = produceAssemble({
        ...inlineContext({ id: job.id, kind: 'ai.produce.assemble', workspaceId, userId: job.userId, projectId: id, input: job.input }, stop.signal),
        progress: (p, m) => {
          bar.push(p)
          if (m) said.push(m)
        },
      })
      await expect(first).rejects.toBeTruthy()
      // while several scenes were being drawn the status was one line naming them all, not each scene's own in turn
      expect(said.some((m) => /^Drawing s\d\d( \([^)]+\))?(, s\d\d( \([^)]+\))?)* and s\d\d( \([^)]+\))?$/.test(m))).toBe(true)
      // nothing of the video was saved: the script still only asks for the drawings
      const before = (await load(id)).project
      expect(before.ai?.status).not.toBe('assembled')
      expect(before.tracks.flatMap((t) => t.items)).toHaveLength(0)
      // but the two finished drawings are kept, each clip with the code that draws it
      const kept = (await drawnClips()).filter((r) => r.status === 'ready')
      expect(kept).toHaveLength(2)
      expect(kept.map((r) => r.meta.generated!.code).sort()).toEqual([codeFor('green'), codeFor('red')])
      expect(kept.every((r) => /^[0-9a-f]{64}$/.test(r.meta.generated!.ask ?? ''))).toBe(true)
      // the bar counted all three drawings: two finished of three is not "nearly done", and it never went back
      expect(Math.max(...bar)).toBeLessThan(0.85)
      expect(bar.every((p, i) => i === 0 || p >= bar[i - 1])).toBe(true)

      // again: only the scene that wasn't finished is written, shown an earlier scene's code so the film stays one film
      stopping = false
      writes = []
      const again = await start()
      const out = await produceAssemble(inlineContext({ id: again.id, kind: 'ai.produce.assemble', workspaceId, userId: again.userId, projectId: id, input: again.input }))
      expect(writes.map((w) => w.note)).toEqual(['A blue square slides right'])
      expect(writes[0].prompt).toContain('THE SAME FILM, AN EARLIER SCENE')
      expect(writes[0].prompt).toContain(codeFor('red'))
      expect(out.notes ?? []).toEqual([])
      const p = (await load(id)).project
      const vis = p.ai!.script!.scenes.map((s) => s.visual as { kind: string; code?: string; assetId?: string })
      expect(vis.map((v) => [v.kind, v.code])).toEqual([['drawn', codeFor('red')], ['drawn', codeFor('blue')], ['drawn', codeFor('green')]])
      // the same clips, not rendered again
      expect([vis[0].assetId, vis[2].assetId].sort()).toEqual(kept.map((r) => r.id).sort())
      expect(p.tracks.find((t) => t.main)!.items.filter((i) => i.type === 'video')).toHaveLength(3)
      // a clip put in the trash is not picked up: that scene is drawn again
      await ctx().db.update(assets).set({ trashedAt: Date.now() }).where(eq(assets.id, vis[0].assetId!))
      writes = []
      const third = await start()
      await produceAssemble(inlineContext({ id: third.id, kind: 'ai.produce.assemble', workspaceId, userId: third.userId, projectId: id, input: third.input }))
      expect(writes.map((w) => w.note)).toEqual(['A red square slides right'])
    } finally {
      setProvider(undefined)
    }
  }, 900_000)

  it('a scene’s shot reaches its drawing and stays on the scene; another shot is drawn again, the same shot is found again', async ({ skip }) => {
    if (!ctx().config.chromePath || !fs.existsSync(ctx().config.chromePath!)) skip()
    const id = await newProject('Shots')
    const code = 'function draw(ctx, t, env) { const cam = env.camera2d(t, "orbit"); cam.apply(ctx); ctx.fillStyle = env.palette.accent; ctx.fillRect(40, env.H / 2 - 40, 80, 80); }'
    let prompts: string[] = []
    setProvider({
      id: 'anthropic-key',
      status: async () => ({ available: true, detail: 'fake', model: 'fake' }),
      write: async () => '',
      runAgent: async () => ({ text: '' }),
      structured: async (req: { prompt: string; images: unknown[] }) => {
        if (req.images.length) return { problems: 'none', changed: false, code }
        prompts.push(req.prompt)
        return { plan: 'A square, the camera circling', code }
      },
    } as unknown as AiProvider)
    const run = async (visual: ScriptScene['visual']) => {
      prompts = []
      const r = await client.json('POST', '/api/ai/produce/assemble', { projectId: id, scenes: [{ ...scenes[0], visual }, scenes[1]], brief: { ...brief, source: 'idea', idea: 'Squares' } })
      expect(r.status).toBe(200)
      const job = (await getJob(r.body.id))!
      await produceAssemble(inlineContext({ id: job.id, kind: 'ai.produce.assemble', workspaceId, userId: job.userId, projectId: id, input: job.input }))
      return (await load(id)).project.ai!.script!.scenes[0].visual as Extract<ScriptScene['visual'], { kind: 'drawn' }>
    }
    try {
      const orbit = await run({ kind: 'drawn', prompt: 'A square on a table', shot: 'orbit' })
      expect(prompts).toHaveLength(1)
      expect(prompts[0]).toContain('SHOT: Orbit.')
      expect(prompts[0]).toContain("env.camera2d(t, 'orbit'")
      expect(orbit).toMatchObject({ kind: 'drawn', shot: 'orbit', code, assetId: expect.any(String) })
      // the shot changed (the editor drops the drawing, as for a changed note): drawn again, with the new shot
      const push = await run({ kind: 'drawn', prompt: 'A square on a table', shot: 'push-in' })
      expect(prompts).toHaveLength(1)
      expect(prompts[0]).toContain('SHOT: Push in.')
      expect(push).toMatchObject({ shot: 'push-in' })
      expect(push.assetId).not.toBe(orbit.assetId)
      // back to the orbit: the drawing made for it is found, not paid for again
      const back = await run({ kind: 'drawn', prompt: 'A square on a table', shot: 'orbit' })
      expect(prompts).toHaveLength(0)
      expect(back).toMatchObject({ shot: 'orbit', assetId: orbit.assetId })
      // no shot: the note alone, and the drawing made with a shot isn't taken for it
      const free = await run({ kind: 'drawn', prompt: 'A square on a table' })
      expect(prompts).toHaveLength(1)
      expect(prompts[0]).not.toContain('SHOT:')
      expect(free.shot).toBeUndefined()
    } finally {
      setProvider(undefined)
    }
  }, 600_000)

  it('a 3D scene’s finish reaches its drawing and stays on the scene; another finish renders the same drawing again, with no AI', async ({ skip }) => {
    if (!ctx().config.chromePath || !fs.existsSync(ctx().config.chromePath!)) skip()
    const id = await newProject('Finish')
    const code = "function draw(ctx, t, env) { ctx.fillStyle = '#202020'; ctx.fillRect(0, 0, env.W, env.H); const s = env.stage3d('m', (THREE, st) => { st.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), env.material3d('#ff5500', 'glow'))); return {}; }, { ground: false }); s.render(ctx); }"
    let prompts: string[] = []
    setProvider({
      id: 'anthropic-key',
      status: async () => ({ available: true, detail: 'fake', model: 'fake' }),
      write: async () => '',
      runAgent: async () => ({ text: '' }),
      structured: async (req: { prompt: string; images: unknown[] }) => {
        if (req.images.length) return { problems: 'none', changed: false, code }
        prompts.push(req.prompt)
        return { plan: 'A glowing box', code }
      },
    } as unknown as AiProvider)
    const run = async (visual: ScriptScene['visual']) => {
      prompts = []
      const r = await client.json('POST', '/api/ai/produce/assemble', { projectId: id, scenes: [{ ...scenes[0], visual }, scenes[1]], brief: { ...brief, source: 'idea', idea: 'Boxes', drawingStyle: 'studio3d' } })
      expect(r.status).toBe(200)
      const job = (await getJob(r.body.id))!
      await produceAssemble(inlineContext({ id: job.id, kind: 'ai.produce.assemble', workspaceId, userId: job.userId, projectId: id, input: job.input }))
      return (await load(id)).project.ai!.script!.scenes[0].visual as Extract<ScriptScene['visual'], { kind: 'drawn' }>
    }
    try {
      // the style's own finish (3D studio: Cinematic), told to the drawing AI
      const own = await run({ kind: 'drawn', prompt: 'A box that glows' })
      expect(prompts).toHaveLength(1)
      expect(prompts[0]).toContain('FINISH: Cinematic.')
      expect(own).toMatchObject({ kind: 'drawn', style: 'studio3d', code, assetId: expect.any(String) })
      expect(own.finish).toBeUndefined()
      // the same again: the same clip
      const again = await run(own)
      expect(prompts).toHaveLength(0)
      expect(again.assetId).toBe(own.assetId)
      // Clean chosen (the editor keeps the drawing): rendered again from the same code, the AI not asked
      const clean = await run({ ...own, finish: 'clean' })
      expect(prompts).toHaveLength(0)
      expect(clean).toMatchObject({ code, finish: 'clean' })
      expect(clean.assetId).not.toBe(own.assetId)
      // and Clean kept: the clean clip again
      expect((await run(clean)).assetId).toBe(clean.assetId)
      // the scene without its drawing (its code lost): the earlier drawing is found, and the finish stays on it
      const found = await run({ kind: 'drawn', prompt: 'A box that glows', finish: 'clean' })
      expect(prompts).toHaveLength(0)
      expect(found).toMatchObject({ code, finish: 'clean', assetId: clean.assetId })
    } finally {
      setProvider(undefined)
    }
  }, 600_000)

  it('music is made before the drawings, which get its beats and say so; reveals land on the beat; the switch off gives none (part 5c)', async ({ skip }) => {
    if (!ctx().config.chromePath || !fs.existsSync(ctx().config.chromePath!)) skip()
    const id = await newProject('On the beat')
    // a drawing that can only be drawn with the music's beats in its env, and one only without them
    const withBeats = "function draw(ctx, t, env) { if (!env.beats.length || env.beatNear(env.beats[0] + 0.1) !== env.beats[0]) throw new Error('no beats'); ctx.fillStyle = '#ff5500'; ctx.fillRect(0, 0, 20, 20); }"
    const without = "function draw(ctx, t, env) { if (env.beats.length) throw new Error('beats'); ctx.fillStyle = '#ff5500'; ctx.fillRect(0, 0, 20, 20); }"
    let code = withBeats
    setProvider({
      id: 'anthropic-key',
      status: async () => ({ available: true, detail: 'fake', model: 'fake' }),
      write: async () => '',
      runAgent: async () => ({ text: '' }),
      structured: async (req: { prompt: string; images: unknown[] }) => (req.images.length ? { problems: 'none', changed: false, code } : { plan: 'A square', code }),
    } as unknown as AiProvider)
    const run = async (prompt: string, onBeat?: boolean) => {
      const r = await client.json('POST', '/api/ai/produce/assemble', { projectId: id, scenes: [{ ...scenes[0], visual: { kind: 'drawn', prompt } }, { ...scenes[1], visual: { kind: 'motion', points: ['Open it', 'See for yourself'] } }], brief: { ...brief, source: 'idea', idea: 'Squares', music: 'ambient', ...(onBeat === false ? { onBeat } : {}) } })
      expect(r.status).toBe(200)
      const job = (await getJob(r.body.id))!
      await produceAssemble(inlineContext({ id: job.id, kind: 'ai.produce.assemble', workspaceId, userId: job.userId, projectId: id, input: job.input }))
      return (await load(id)).project
    }
    try {
      const p = await run('A square on the beat')
      const music = p.tracks.find((t) => t.name === 'Music')!.items[0] as { assetId: string }
      const grid = p.assets[music.assetId].beats!
      // the composer's beat kept on the music, and the drawing drawn with the beats in its scene
      expect(grid.bpm).toBeGreaterThan(40)
      const v = p.ai!.script!.scenes[0].visual as Extract<ScriptScene['visual'], { kind: 'drawn' }>
      expect(v).toMatchObject({ kind: 'drawn', code: withBeats, assetId: expect.any(String), beat: true })
      // the motion scene's points: marked, each leader on a beat or on its word
      const marked = p.tracks.flatMap((t) => t.items).filter((i) => i.reveal)
      expect(marked.length).toBeGreaterThan(0)
      for (const i of marked) {
        const lead = i.start - i.reveal!.off
        expect(grid.times.some((b) => Math.abs(b - lead) < 2e-3) || Math.abs(lead - i.reveal!.at) < 1e-3).toBe(true)
      }
      // the switch off, a new drawing: no beats for it, none on the scene, the project's switch off
      code = without
      const off = await run('Another square, off the beat', false)
      const ov = off.ai!.script!.scenes[0].visual as Extract<ScriptScene['visual'], { kind: 'drawn' }>
      expect(ov).toMatchObject({ kind: 'drawn', code: without, assetId: expect.any(String) })
      expect(ov.beat).toBeUndefined()
      expect(off.onBeat).toBe(false)
      for (const i of off.tracks.flatMap((t) => t.items).filter((x) => x.reveal)) expect(i.start - i.reveal!.off).toBeCloseTo(i.reveal!.at, 3)
    } finally {
      setProvider(undefined)
    }
  }, 600_000)

  it('a drawing that hangs is given up after its limit and stood in for; the rest of the video is made', async () => {
    const id = await newProject('One scene hangs')
    const film: ScriptScene[] = [{ ...scenes[0], visual: { kind: 'drawn', prompt: 'A square that never arrives' } }, scenes[1]]
    let asked = 0
    setProvider({
      id: 'anthropic-key',
      status: async () => ({ available: true, detail: 'fake', model: 'fake' }),
      write: async () => '',
      runAgent: async () => ({ text: '' }),
      // the worst kind of hang: it never answers, and takes no notice of being told to stop
      structured: () => {
        asked++
        return new Promise(() => undefined)
      },
    } as unknown as AiProvider)
    const usual = DRAWN_LIMITS.sceneMs
    DRAWN_LIMITS.sceneMs = 1500
    try {
      const r = await client.json('POST', '/api/ai/produce/assemble', { projectId: id, scenes: film, brief: { ...brief, source: 'idea', idea: 'Squares' } })
      expect(r.status).toBe(200)
      const job = (await getJob(r.body.id))!
      const said: string[] = []
      const out = await produceAssemble({ ...inlineContext({ id: job.id, kind: 'ai.produce.assemble', workspaceId, userId: job.userId, projectId: id, input: job.input }), progress: (_p, m) => void (m && said.push(m)) })
      expect(asked).toBe(1)
      // the video exists, with text where the drawing would be, and says why
      expect(out.notes).toEqual(['s01: it took longer than 2 s to draw'])
      const p = (await load(id)).project
      expect(p.ai!.status).toBe('assembled')
      expect(p.tracks.flatMap((t) => t.items).some((i) => i.type === 'text' && i.name === 's01 headline')).toBe(true)
      // the script still asks for the drawing, so the next assembly tries again
      expect(p.ai!.script!.scenes[0].visual).toEqual(film[0].visual)
      // once given up, the scene says nothing more: the job went on to its sound and timeline
      const gaveUp = said.findIndex((m) => /Adding music|Assembling timeline/.test(m))
      expect(gaveUp).toBeGreaterThan(-1)
      expect(said.slice(gaveUp).some((m) => m.startsWith('Drawing s01'))).toBe(false)
    } finally {
      DRAWN_LIMITS.sceneMs = usual
      setProvider(undefined)
    }
    expect(DRAWN_LIMITS.sceneMs).toBe(30 * 60_000)
  }, 120_000)

  it('Blender scenes with no Blender here (no RunPod key, no Blender on the server) are drawn in the 3D studio style, and say why', async () => {
    const id = await newProject('Blender')
    const r = await client.json('POST', '/api/ai/produce/assemble', { projectId: id, scenes: [{ ...scenes[0], visual: { kind: 'drawn', prompt: 'A robot waves' } }], brief: { ...brief, source: 'idea', idea: 'Robots', drawingStyle: 'blender' } })
    expect(r.status).toBe(200)
    const job = (await getJob(r.body.id))!
    const out = await produceAssemble(inlineContext({ id: job.id, kind: 'ai.produce.assemble', workspaceId, userId: job.userId, projectId: id, input: job.input }))
    expect(out.notes).toContain('Blender scenes were drawn in the 3D studio style instead: Blender scenes need a RunPod key in Settings → AI')
    // and the capabilities don't offer it
    expect((await client.json('GET', `/api/ai/produce/capabilities?workspaceId=${workspaceId}`)).body.blender).toBeUndefined()
  }, 120_000)

  it('assembles your own image from the library, and never one from another space', async () => {
    const id = await newProject('From my photos')
    const me = (await client.json('GET', '/api/auth/me')).body.user.id as string
    const other = await signup((await setup()).app, 'Someone else')
    const now = Date.now()
    const row = (assetId: string, ws: string, by: string) => ({ id: assetId, workspaceId: ws, kind: 'image', name: `${assetId}.png`, mime: 'image/png', status: 'ready', origin: 'upload', meta: { width: 800, height: 600 }, sourceKey: `ws/${ws}/assets/${assetId}/source.png`, createdBy: by, createdAt: now, updatedAt: now })
    const otherUser = (await other.client.json('GET', '/api/auth/me')).body.user.id as string
    await ctx().db.insert(assets).values([row('as_mine_photo', workspaceId, me), row('as_theirs_photo', other.workspaceId, otherUser)] as never)
    const own: ScriptScene[] = [
      { ...scenes[0], visual: { kind: 'media', assetId: 'as_mine_photo' } },
      { ...scenes[1], visual: { kind: 'media', assetId: 'as_theirs_photo' } },
    ]
    const r = await client.json('POST', '/api/ai/produce/assemble', { projectId: id, scenes: own, brief: { ...brief, source: 'idea', idea: 'Our photos' } })
    expect(r.status).toBe(200)
    const job = (await getJob(r.body.id))!
    await produceAssemble(inlineContext({ id: job.id, kind: 'ai.produce.assemble', workspaceId, userId: job.userId, projectId: id, input: job.input }))
    const p = (await load(id)).project
    const main = p.tracks.find((t) => t.main)!
    expect(main.items.find((i) => i.type === 'image')).toMatchObject({ assetId: 'as_mine_photo', fit: 'cover' })
    expect(JSON.stringify(p.tracks)).not.toContain('as_theirs_photo')
    expect(p.assets.as_theirs_photo).toBeUndefined()
  })

  it('keeps a rename made while it ran', async () => {
    const id = await newProject()
    const a = await assemble(id)
    during = async (text) => {
      if (text !== scenes[1].narration) return
      expect((await client.json('PATCH', `/api/projects/${id}`, { name: 'Renamed meanwhile' })).status).toBe(200)
    }
    await a.run()
    const p = await load(id)
    expect(p.project.name).toBe('Renamed meanwhile')
    expect(p.project.ai?.status).toBe('assembled')
    expect(p.project.tracks.find((t) => t.name === 'Voiceover')?.items).toHaveLength(2)
  })

  it('never replaces a timeline edited while it ran: the new assembly goes into a copy, and it says so', async () => {
    const id = await newProject()
    const a = await assemble(id)
    expect(a.status).toBe(200)
    during = async (text) => {
      if (text === scenes[1].narration) await editTimeline(id)
    }
    const result = await a.run()
    expect(result.message).toMatch(/edited .*while it was being assembled.*kept.*copy/)
    const p = (await load(id)).project
    expect(hasMyCard(p)).toBe(true)
    expect(p.ai?.status).not.toBe('assembled')
    // the copy has the new assembly, with the voices this run made (not voiced twice)
    const copy = await load(result.copyProjectId!)
    expect(copy.summary.name).toBe('Spring tour (new assembly)')
    expect(copy.project.ai?.status).toBe('assembled')
    expect(hasMyCard(copy.project)).toBe(false)
    expect(copy.project.tracks.find((t) => t.name === 'Voiceover')?.items).toHaveLength(2)
    expect(spoken).toHaveLength(2)
    expect(editedSinceAssembly(copy.project)).toBe(false)
  })

  it('a retry reuses the voices the failed run made; each voice records its job', async () => {
    const id = await newProject()
    const first = await assemble(id)
    during = async (text) => {
      if (text === scenes[1].narration) throw new Error('TTS worker exited (code 1)')
    }
    await expect(first.run()).rejects.toThrow(/TTS worker exited/)
    const made = await ctx().db.select().from(assets).where(eq(assets.projectId, id))
    expect(made.map((m) => [m.status, m.meta.jobId])).toEqual([['ready', first.body.id]])
    during = async () => undefined
    spoken.length = 0
    const retry = await assemble(id)
    await retry.run()
    // only the scene that never got a voice is voiced again
    expect(spoken.map((s) => s.text)).toEqual([scenes[1].narration])
    const voiceTrack = (await load(id)).project.tracks.find((t) => t.name === 'Voiceover')!
    expect(voiceTrack.items.map((i) => (i.type === 'audio' ? i.assetId : ''))[0]).toBe(made[0].id)
  })

  it('one assembly of a video at a time: a second request is told which job is already making it', async () => {
    const id = await newProject('Once at a time')
    const first = await assemble(id)
    expect(first.status).toBe(200)
    // (tests run no worker: the first is still waiting in the queue)
    const second = await client.json('POST', '/api/ai/produce/assemble', { projectId: id, scenes, brief })
    expect(second.status).toBe(409)
    expect(second.body).toMatchObject({ error: 'This video is already being assembled.', code: 'conflict', details: { reason: 'assembling', jobId: first.body.id } })
    // asking to replace the timeline changes nothing about that
    expect((await client.json('POST', '/api/ai/produce/assemble', { projectId: id, scenes, brief, replace: true })).status).toBe(409)
    // into a copy is another video
    const copy = await client.json('POST', '/api/ai/produce/assemble', { projectId: id, scenes, brief, intoCopy: true })
    expect(copy.status).toBe(200)
    expect(copy.body.projectId).not.toBe(id)
    // the job history's Retry of an earlier, failed assembly of this video is refused the same way
    const userId = (await getJob(first.body.id))!.userId
    const failed = await enqueue('ai.produce.assemble', { projectId: id, scenes }, { workspaceId, userId, projectId: id })
    await ctx().db.update(jobs).set({ status: 'error', error: 'The AI key ran out of credit.', createdAt: Date.now() - 60_000 }).where(eq(jobs.id, failed.id))
    const retry = await client.json('POST', `/api/jobs/${failed.id}/retry`)
    expect(retry.status).toBe(409)
    expect(retry.body.details).toMatchObject({ reason: 'assembling', jobId: first.body.id })
    // once it has ended the video can be assembled again: finished …
    await first.run()
    const next = await assemble(id)
    expect(next.status).toBe(200)
    expect((await client.json('POST', '/api/ai/produce/assemble', { projectId: id, scenes, brief })).body.details).toMatchObject({ reason: 'assembling', jobId: next.body.id })
    // … or stopped: a stopped one no longer stands in the way, and the failed one can be retried now
    expect((await client.json('POST', `/api/jobs/${next.body.id}/cancel`)).status).toBe(200)
    const again = await client.json('POST', `/api/jobs/${failed.id}/retry`)
    expect(again.status).toBe(200)
    expect(again.body.kind).toBe('ai.produce.assemble')
    expect((await client.json('POST', `/api/jobs/${again.body.id}/cancel`)).status).toBe(200)
  })

  it('asks before re-assembling over edits made since, then replaces them or assembles into a copy', async () => {
    const id = await newProject()
    const a = await assemble(id)
    await a.run()
    let p = (await load(id)).project
    expect(editedSinceAssembly(p)).toBe(false)
    expect(p.ai?.assembled?.fingerprint).toBe(timelineFingerprint(p))
    // unchanged since: no question
    const unasked = await assemble(id)
    expect(unasked.status).toBe(200)
    // (stopped again, never run: one assembly of a video at a time)
    expect((await client.json('POST', `/api/jobs/${unasked.body.id}/cancel`)).status).toBe(200)

    await editTimeline(id)
    const asked = await assemble(id)
    expect(asked.status).toBe(409)
    expect(asked.body).toMatchObject({ code: 'conflict', details: { reason: 'edited' } })

    // into a copy: this project keeps its edits, the copy gets the new assembly
    const copy = await assemble(id, { intoCopy: true })
    expect(copy.status).toBe(200)
    expect(copy.body.projectId).not.toBe(id)
    await copy.run()
    const c = await load(copy.body.projectId)
    expect(c.summary).toMatchObject({ name: 'Spring tour copy', kind: 'producer', workspaceId })
    expect(c.project.ai?.status).toBe('assembled')
    expect(hasMyCard(c.project)).toBe(false)
    p = (await load(id)).project
    expect(hasMyCard(p)).toBe(true)

    // replace: the edits go
    const replaced = await assemble(id, { replace: true })
    expect(replaced.status).toBe(200)
    await replaced.run()
    expect(hasMyCard((await load(id)).project)).toBe(false)
  })

  it('a timeline built by hand before any assembly counts as edits; an empty one does not', async () => {
    const id = await newProject()
    expect(editedSinceAssembly((await load(id)).project)).toBe(false)
    await editTimeline(id)
    expect((await assemble(id)).status).toBe(409)
  })
})

describe('wizard drafts', () => {
  it('saves brief and script edits to the project as typed, leaving the timeline alone', async () => {
    const id = await newProject()
    await (await assemble(id)).run()
    const before = await load(id)
    // a scene still being written has no narration yet
    const edited: ScriptScene[] = [{ ...scenes[0], narration: 'Edited on the Review step.' }, { ...scenes[1], id: 'sc_new_x1', narration: '' }]
    const r = await client.json('PUT', '/api/ai/produce/draft', { projectId: id, brief: { ...brief, voice: 'am_eric' }, scenes: edited, scriptBrief: brief })
    expect(r.status).toBe(200)
    expect(r.body.version).toBe(before.version + 1)
    const p = (await load(id)).project
    expect(p.ai?.script?.scenes).toEqual(edited)
    expect(p.ai?.script?.brief).toMatchObject(brief)
    expect(p.ai).toMatchObject({ brief: { voice: 'am_eric' }, status: 'assembled' })
    expect(p.tracks).toEqual(before.project.tracks)
    // a draft is not a timeline edit: re-assembling doesn't ask
    expect(editedSinceAssembly(p)).toBe(false)
  })

  it('needs an editor of the project’s space', async () => {
    const id = await newProject()
    const other = await signup((await setup()).app, 'Outsider')
    expect((await other.client.json('PUT', '/api/ai/produce/draft', { projectId: id, brief, scenes })).status).toBe(404)
  })
})
