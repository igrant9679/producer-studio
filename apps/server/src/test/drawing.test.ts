// AI-drawn scenes: the sandbox that runs the model's drawing code (frames from t alone, errors with their time, an
// endless loop stopped, no way out to the network) and the write → fix → look loop, with a scripted model. Needs the
// export's Chrome (skipped without it).
import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import * as z from 'zod/v4'
import { strongestModel } from '@producer/core'
import { DRAWING_LIMITS, DRAWN_SYSTEM, MAX_FIXES, MAX_LOOKS, THREE_GUIDE, TooSlowError, buildDrawingPrompt, drawingPalette, inWorkLine, stepReporter, writeDrawing } from '../ai/drawn'
import type { AiProvider, StructuredRequest } from '../ai/provider'
import { toSceneVisual, VisualSchema } from '../ai/scenes'
import { ctx } from '../context'
import { DrawingError, type DrawingEnv, renderDrawing, testDrawing, uses3d, usesMath, usesPhysics } from '../media/drawing'
import { probe } from '../media/process'
import { setup } from './helpers'

let chrome = false
beforeAll(async () => {
  await setup()
  chrome = !!ctx().config.chromePath && fs.existsSync(ctx().config.chromePath!)
}, 120_000)

const env: DrawingEnv = {
  width: 320,
  height: 180,
  fps: 10,
  duration: 1.2,
  words: [
    { w: 'Plant', start: 0.3 },
    { w: 'grow', start: 0.8 },
  ],
  palette: { canvas: '#101010', accent: '#ff5500', ink: '#ffffff' },
  fonts: { headline: 'Montserrat', body: 'Inter' },
}

/** A disc that moves right with t, the accent colour, entering on "grow". */
const GOOD = `function draw(ctx, t, env) {
  const k = env.progress(t, env.wordAt('grow') ?? 0.5, 0.3);
  ctx.fillStyle = env.palette.accent;
  ctx.beginPath(); ctx.arc(20 + t * 200, env.H / 2, 10 + 20 * k, 0, Math.PI * 2); ctx.fill();
  env.rough.line(0, 10, env.W, 10, { stroke: env.palette.ink, seed: 1 + Math.floor(t * 6) % 3 });
  const r = env.rand(7)(); if (r < 0 || r > 1) throw new Error('rand out of range');
}`

describe('the drawing sandbox', () => {
  it('draws frames from t, with the helpers, the same every time', async ({ skip }) => {
    if (!chrome) skip()
    const [a, b] = await testDrawing(GOOD, env, [0.2, 1.0])
    expect(a.subarray(0, 2).equals(Buffer.from([0xff, 0xd8]))).toBe(true)
    expect(a.equals(b)).toBe(false)
    const [again] = await testDrawing(GOOD, env, [0.2])
    expect(again.equals(a)).toBe(true)
  }, 120_000)

  it('gives the music’s beats: env.beats, and env.beatNear(t) the beat within 0.15 s of t, else t (part 5c)', async ({ skip }) => {
    if (!chrome) skip()
    const check = (want: string) => `function draw(ctx, t, env) {
      const got = [env.beats.length, env.beatNear(0.7), env.beatNear(0.4), env.beatNear(undefined)].join(' ');
      if (got !== ${JSON.stringify(want)}) throw new Error('beats said ' + got);
      ctx.fillStyle = env.palette.accent; ctx.fillRect(0, 0, 10, 10);
    }`
    // beats at 0.6 and 1.0: 0.7 is 0.1 from 0.6, 0.4 is 0.2 from it
    await expect(testDrawing(check('2 0.6 0.4 '), { ...env, beats: [0.6, 1.0] }, [0])).resolves.toHaveLength(1)
    // no music: no beats, and every time stays as it is
    await expect(testDrawing(check('0 0.7 0.4 '), env, [0])).resolves.toHaveLength(1)
    // and the writer is told about them
    expect(DRAWN_SYSTEM).toContain('- env.beats: the music’s beats in seconds'.replace('’', "'"))
    expect(DRAWN_SYSTEM).toContain("env.beatNear(env.wordAt('word') ?? 2)")
    expect(DRAWN_SYSTEM).toMatch(/pulses on the beat stays small/)
  }, 120_000)

  it('says what failed and when: a compile error, a throw at some t, no draw function', async ({ skip }) => {
    if (!chrome) skip()
    await expect(testDrawing('function draw(ctx, t, env) { ctx.fillStyle = ; }', env, [0])).rejects.toBeInstanceOf(DrawingError)
    const err = (await testDrawing('function draw(ctx, t) { if (t > 0.5) throw new Error("boom at " + t.toFixed(1)) }', env, [0]).catch((e) => e)) as DrawingError
    expect(err).toBeInstanceOf(DrawingError)
    expect(err.message).toContain('boom at 0.6')
    expect(err.at).toBeCloseTo(0.6, 3)
    expect(((await testDrawing('const x = 1', env, [0]).catch((e) => e)) as Error).message).toMatch(/does not define function draw/)
  }, 120_000)

  it('stops an endless loop', async ({ skip }) => {
    if (!chrome) skip()
    const t0 = Date.now()
    const err = (await testDrawing('function draw() { for (;;) {} }', env, [0]).catch((e) => e)) as DrawingError
    expect(err).toBeInstanceOf(DrawingError)
    expect(Date.now() - t0).toBeLessThan(40_000)
  }, 60_000)

  it('reaches nothing outside: no fetch, no XHR, no images, no WebSocket, not even this machine', async ({ skip }) => {
    if (!chrome) skip()
    let hits = 0
    const server = http.createServer((_req, res) => {
      hits++
      res.end('ok')
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/x`
    try {
      const code = `function draw(ctx, t, env) {
        const tries = [];
        try { fetch('${url}?f'); tries.push('fetch'); } catch (e) {}
        try { const x = new XMLHttpRequest(); x.open('GET', '${url}?x'); x.send(); tries.push('xhr'); } catch (e) {}
        try { new WebSocket('ws://127.0.0.1:1'); tries.push('ws'); } catch (e) {}
        try { const i = document.createElement('img'); i.src = '${url}?img'; document.body.appendChild(i); } catch (e) {}
        try { const s = document.createElement('script'); s.src = '${url}?js'; document.body.appendChild(s); } catch (e) {}
        try { const f = document.createElement('iframe'); f.src = '${url}?frame'; document.body.appendChild(f); } catch (e) {}
        try { navigator.sendBeacon('${url}?beacon'); tries.push('beacon'); } catch (e) {}
        if (tries.length) throw new Error('reachable: ' + tries.join(','));
      }`
      await testDrawing(code, env, [0])
      await new Promise((r) => setTimeout(r, 800))
      expect(hits).toBe(0)
    } finally {
      server.close()
    }
  }, 120_000)

  it('gives the drawing anidoodle’s media and marks, built once and drawn the same every time', async ({ skip }) => {
    if (!chrome) skip()
    // a pencil line drawn on, a watercolour wash, a shaded form, hatching laid down in order, paper grain over it all
    const code = `function draw(ctx, t, env) {
      const d = env.doodle(ctx, t, 'pencil');
      d.group('paint', () => d.wash(env.shapes.oval(160, 95, 70, 45, 12), env.palette.accent, { alpha: 0.6, seed: 3 }));
      d.form(env.shapes.softBox(250, 90, 60, 50), '#7fb0d8', '#40607e', { seed: 4 });
      d.pen([[20, 150], [120, 120], [220, 150], [300, 130]], { color: env.palette.ink, seed: 5, progress: env.progress(t, 0, 1, env.ease.linear) });
      const inks = env.memo('hatch', () => env.marks.hatch(env.marks.ellR(70, 70, 45, 35), { ang: -0.9, gap: 5, len: 18, w: 1.2, col: env.palette.ink, a: 0.8, seed: 9 }));
      if (!inks.length) throw new Error('no hatching');
      env.marks.play(ctx, inks, t, 0.1, 1.0);
      d.paper('paper', 0.35);
    }`
    const [a, b] = await testDrawing(code, { ...env, palette: { canvas: '#f5f0e4', accent: '#d9632e', ink: '#3a3236' } }, [0.15, 1.1])
    expect(a.equals(b)).toBe(false)
    const [again] = await testDrawing(code, { ...env, palette: { canvas: '#f5f0e4', accent: '#d9632e', ink: '#3a3236' } }, [0.15])
    expect(again.equals(a)).toBe(true)
  }, 120_000)

  it('reads pictures it was given as data URLs, and nothing else', async ({ skip }) => {
    if (!chrome) skip()
    const png = await (await import('sharp')).default({ create: { width: 8, height: 8, channels: 3, background: '#00ff00' } }).png().toBuffer()
    const code = `function draw(ctx, t, env) {
      const img = env.image('pic');
      if (!img || img.naturalWidth !== 8) throw new Error('no picture');
      if (env.image('missing')) throw new Error('a picture that was never given');
      ctx.drawImage(img, 0, 0, env.W, env.H);
    }`
    const [f] = await testDrawing(code, { ...env, images: { pic: `data:image/png;base64,${png.toString('base64')}` } }, [0])
    const px = await (await import('sharp')).default(f).raw().toBuffer()
    expect(px[1]).toBeGreaterThan(200)
    expect(px[0]).toBeLessThan(60)
  }, 120_000)

  it('renders the whole scene to an mp4 at the frame rate', async ({ skip }) => {
    if (!chrome) skip()
    const out = path.join(ctx().config.dataDir, 'drawn-test.mp4')
    await renderDrawing(GOOD, env, out)
    const p = await probe(out)
    expect(p.width).toBe(320)
    expect(p.height).toBe(180)
    expect(p.duration).toBeGreaterThan(1.0)
    expect(p.duration).toBeLessThan(1.5)
  }, 120_000)
})

/** An answer that never comes: the request ends only when it is told to stop, as a real one does. */
const HANG = Symbol('an answer that never comes')

/** A model that answers each structured() call from a script, and records what it was sent. */
function scripted(answers: unknown[]): AiProvider & { calls: Array<StructuredRequest<unknown>> } {
  const calls: Array<StructuredRequest<unknown>> = []
  return {
    id: 'anthropic-api',
    calls,
    status: async () => ({ configured: true }) as never,
    write: async () => '',
    runAgent: async () => ({ text: '' }),
    structured: async <T,>(req: StructuredRequest<T>) => {
      calls.push(req as StructuredRequest<unknown>)
      const a = answers.shift()
      if (!a) throw new Error('no more answers')
      if (a === HANG) {
        return new Promise<T>((_, reject) => {
          const stop = () => reject(new Error('the request was aborted'))
          if (req.signal?.aborted) stop()
          else req.signal?.addEventListener('abort', stop, { once: true })
        })
      }
      return req.schema.parse(a) as T
    },
  }
}

describe('a drawing too slow to use', () => {
  it('is told so when its try-out takes too long, or its render could not finish in time, and how to make it lighter', async ({ skip }) => {
    if (!chrome) skip()
    // (env: 1.2 s at 10 fps = 12 frames to try, 12 to render)
    const slow = await testDrawing(GOOD, env, [0.2], undefined, { limitMs: 0 }).catch((e: unknown) => e)
    expect(slow).toBeInstanceOf(DrawingError)
    expect((slow as DrawingError).message).toMatch(/^Too slow to draw: 1 of its 12 test frames took \d+ s\. Build everything once \(env\.memo/)
    expect((slow as DrawingError).at).toBe(0)
    const heavy = await testDrawing(GOOD, env, [0.2], undefined, { renderLimitMs: 1 }).catch((e: unknown) => e)
    expect(heavy).toBeInstanceOf(DrawingError)
    expect((heavy as DrawingError).message).toMatch(/^Too slow to render: a frame takes about [\d.]+ s to draw, so this scene's 12 frames would take about \d+ minutes \(the limit is 0\)\. Build everything once/)
    // with the usual limits the same drawing passes, and says how far it is frame by frame
    const seen: number[] = []
    const shots = await testDrawing(GOOD, env, [0.2], undefined, { onProgress: (f) => seen.push(f) })
    expect(shots).toHaveLength(1)
    expect(seen).toHaveLength(12)
    expect(seen.at(-1)).toBe(1)
  }, 120_000)
})

describe('one film, many scenes', () => {
  const o = { description: 'The fox curls round the bird', narration: 'n', headline: 'h', env: { width: 1280, height: 720, fps: 30, duration: 5, words: [], palette: { canvas: '#fff', ink: '#111', accent: '#f60' }, fonts: { headline: 'A', body: 'B' } } }

  it('a later scene is shown an earlier scene’s code and told to keep what appears again the same', () => {
    const plain = buildDrawingPrompt(o as never)
    expect(plain).not.toContain('THE SAME FILM')
    const later = buildDrawingPrompt({ ...o, reference: 'function draw(ctx, t, env) { /* the fox */ }' } as never)
    expect(later).toContain('THE SAME FILM, AN EARLIER SCENE')
    expect(later).toContain('/* the fox */')
    expect(later).toMatch(/must look the same/)
    expect(later).toMatch(/never copy its action or its camera/)
    // a very long scene is cut, not sent whole
    expect(buildDrawingPrompt({ ...o, reference: 'x'.repeat(40_000) } as never).length).toBeLessThan(plain.length + 17_500)
  })

  it('the note’s own colours win over the palette, and characters stay big', () => {
    const p = buildDrawingPrompt({ ...o, style: 'studio3d' } as never)
    expect(p).toMatch(/an orange fox is orange, never the accent/)
    expect(p).toMatch(/at least a quarter of the frame's height/)
    expect(DRAWN_SYSTEM).toMatch(/A colour the director's note names is the note's to choose/)
  })
})

describe('writing a drawing', () => {
  it('fixes code that fails once, then looks at its frames and keeps a fix that runs', async ({ skip }) => {
    if (!chrome) skip()
    const model = scripted([
      { plan: 'a disc', code: 'function draw(ctx, t) { nope(); }' },
      { plan: 'a disc', code: '```js\n' + GOOD + '\n```' },
      { problems: 'too small', changed: true, code: GOOD.replace('10 + 20 * k', '14 + 20 * k') },
    ])
    const working: string[] = []
    const r = await writeDrawing(model, { description: 'A disc grows on grow', narration: 'Plant it and watch it grow.', headline: 'Grow', env, onWorking: (c) => working.push(c) })
    expect(r.code).toContain('14 + 20 * k')
    // the first code that runs is announced once (the video's other scenes start from it), before the looks change it
    expect(working).toEqual([GOOD])
    // write, fix, look (fixes it), look again (the scripted model has nothing more to say: the fix it made stays)
    expect(model.calls).toHaveLength(4)
    expect(model.calls[3].prompt).toMatch(/after 1 round of your own fixes/)
    expect(model.calls[3].prompt).toContain('14 + 20 * k')
    // the fix request carries the error; the look carries four frames
    expect(model.calls[1].prompt).toMatch(/YOUR CODE FAILED at t = 0\.00 s: nope is not defined/)
    expect(model.calls[2].images).toHaveLength(4)
    expect(model.calls[2].images[0]).toMatchObject({ mediaType: 'image/jpeg' })
    expect(z.toJSONSchema(model.calls[0].schema as z.ZodType)).toBeTruthy()
    // every request to the model can say its answer is still arriving (the job's no-progress watchdog listens)
    expect(model.calls.every((c) => typeof c.onActivity === 'function')).toBe(true)
    // and asks for medium thinking: the strongest models' default made one scene a 20-minute, several-dollar answer
    expect(model.calls.every((c) => c.effort === 'medium')).toBe(true)
  }, 180_000)

  it('while a long answer streams in, the step is reported again, but not on every chunk', () => {
    const said: string[] = []
    let now = 1_000_000
    const r = stepReporter((_f, m) => said.push(m), 20_000, () => now)
    r.say(0.05, 'Writing the animation')
    // the answer takes a minute to arrive, a chunk every second
    for (let i = 0; i < 60; i++) {
      now += 1000
      r.alive()
    }
    // (said again every 20 s; once a minute has gone by it says how long the step has taken)
    expect(said).toEqual(['Writing the animation', 'Writing the animation', 'Writing the animation', 'Writing the animation (1 min)'])
    // the next step replaces it, and is what gets repeated from then on
    r.say(0.3, 'Trying the animation')
    now += 25_000
    r.alive()
    r.alive()
    expect(said.slice(4)).toEqual(['Trying the animation', 'Trying the animation'])
    // nobody listening: nothing to do
    expect(() => stepReporter(undefined).alive()).not.toThrow()
  })

  it('several scenes in work are one status line naming them all, not two lines taking turns', () => {
    // one scene alone reads as it always did
    expect(inWorkLine([])).toBeUndefined()
    expect(inWorkLine([{ label: 'Drawing s01', step: 'Checking the animation (3 min)' }])).toBe('Drawing s01: Checking the animation (3 min)')
    expect(inWorkLine([{ label: 'Drawing s01' }])).toBe('Drawing s01')
    // two under way (seen on the live site on 15 Nov: the line flipped between them every 10 to 20 s)
    const s01 = { label: 'Drawing s01', step: 'Checking the animation (3 min)' }
    const s02 = { label: 'Drawing s02', step: 'Writing the animation (1 min)' }
    expect(inWorkLine([s01, s02])).toBe('Drawing s01 (checking, 3 min) and s02 (writing, 1 min)')
    // whichever of them reports, the line is the same until a step or a minute changes
    expect(inWorkLine([s01, { ...s02 }])).toBe(inWorkLine([s01, s02]))
    // the first leads and two more follow it: three at once; a step in its first minute has no time yet
    expect(inWorkLine([{ label: 'Drawing s01', step: 'Checking the animation again (2 min)' }, { label: 'Drawing s02', step: 'Trying the animation' }, { label: 'Drawing s03', step: 'Writing the animation again, more simply (1 min)' }])).toBe(
      'Drawing s01 (checking again, 2 min), s02 (trying) and s03 (writing again, 1 min)',
    )
    expect(inWorkLine([{ label: 'Drawing s01', step: 'Rendering the animation' }, { label: 'Drawing s02' }])).toBe('Drawing s01 (rendering) and s02')
    // different kinds of work keep their own words
    expect(inWorkLine([{ label: 'Making an AI clip for s01', step: 'Generating the clip' }, { label: 'Drawing s02', step: 'Writing the animation' }])).toBe('Making an AI clip for s01 (generating) and Drawing s02 (writing)')
  })

  it('a step under way is said again by the clock though nothing arrives (the model thinking sends no word), and not after it ends', async () => {
    const said: string[] = []
    let now = 1_000_000
    const r = stepReporter((_f, m) => said.push(m), 250, () => now)
    r.say(0.05, 'Writing the animation')
    // 1.2 s of work during which nothing calls alive(); the clock says a minute goes by every 280 ms
    const tick = setInterval(() => (now += 60_000), 280)
    const out = await r.during(new Promise<string>((res) => setTimeout(() => res('the code'), 1200)))
    clearInterval(tick)
    expect(out).toBe('the code')
    expect(said.length).toBeGreaterThanOrEqual(3)
    expect(said[0]).toBe('Writing the animation')
    expect(said.at(-1)).toMatch(/^Writing the animation \(\d+ min\)$/)
    const n = said.length
    await new Promise((res) => setTimeout(res, 700))
    expect(said).toHaveLength(n)
    // work that fails is passed on as it is, and the saying stops too
    await expect(r.during(Promise.reject(new Error('no')))).rejects.toThrow('no')
  })

  it('an answer that takes too long is given up, and the code is asked for once more with less thinking', async ({ skip }) => {
    if (!chrome) skip()
    const model = scripted([HANG, { plan: 'p', code: GOOD }, { problems: 'none', changed: false, code: GOOD }])
    const said: string[] = []
    const r = await writeDrawing(model, { description: 'd', narration: 'n', headline: 'h', env, limits: { writeMs: 200 }, progress: (_f, m) => said.push(m) })
    expect(r.code).toBe(GOOD)
    // the write (given up), the write again with less thinking, one look
    expect(model.calls.map((c) => c.effort)).toEqual(['medium', 'low', 'medium'])
    // the answer given up was told to stop; the next one wasn't
    expect(model.calls[0].signal?.aborted).toBe(true)
    expect(model.calls[1].signal?.aborted).toBe(false)
    expect(said).toContain('Writing the animation again, more simply')
    // the limits a real drawing gets: each well under the 20 minutes a silent job is given
    expect(DRAWING_LIMITS).toEqual({ writeMs: 12 * 60_000, againMs: 8 * 60_000, lookMs: 6 * 60_000, looksUntilMs: 15 * 60_000 })
  }, 120_000)

  it('too slow twice: the scene can’t be drawn, and says why; stopping the job is a stop, not slowness', async () => {
    // (no browser needed: nothing runs before the code arrives)
    const model = scripted([HANG, HANG])
    const err = await writeDrawing(model, { description: 'd', narration: 'n', headline: 'h', env, limits: { writeMs: 100, againMs: 150 } }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(TooSlowError)
    expect(err).toMatchObject({ status: 504, message: expect.stringMatching(/^the AI took longer than \d+ minutes to answer$/) })
    expect(model.calls).toHaveLength(2)
    expect(new TooSlowError(8 * 60_000).message).toBe('the AI took longer than 8 minutes to answer')
    // the job is stopped while an answer is awaited: that request is told to stop at once, and it isn't called slow
    const job = new AbortController()
    const waiting = scripted([HANG])
    const stopped = writeDrawing(waiting, { description: 'd', narration: 'n', headline: 'h', env, signal: job.signal }).catch((e: unknown) => e)
    setTimeout(() => job.abort(), 60)
    expect(await stopped).not.toBeInstanceOf(TooSlowError)
    expect(waiting.calls[0].signal?.aborted).toBe(true)
  })

  it('a look that takes too long is skipped, and no new look starts late: the code that runs is kept', async ({ skip }) => {
    if (!chrome) skip()
    const slowLook = scripted([{ plan: 'p', code: GOOD }, HANG])
    expect((await writeDrawing(slowLook, { description: 'd', narration: 'n', headline: 'h', env, limits: { lookMs: 200 } })).code).toBe(GOOD)
    expect(slowLook.calls).toHaveLength(2)
    expect(slowLook.calls[1].signal?.aborted).toBe(true)
    // a scene that has already taken long enough gets its first look and no more
    const v1 = GOOD.replace('10 + 20 * k', '11 + 20 * k')
    const picky = scripted([{ plan: 'p', code: GOOD }, { problems: 'more', changed: true, code: v1 }, { problems: 'more', changed: true, code: GOOD.replace('10 + 20 * k', '12 + 20 * k') }])
    expect((await writeDrawing(picky, { description: 'd', narration: 'n', headline: 'h', env, limits: { looksUntilMs: 1 } })).code).toBe(v1)
    expect(picky.calls).toHaveLength(2)
  }, 180_000)

  it('keeps the working code when the reviewed version breaks; gives up when the fix fails too', async ({ skip }) => {
    if (!chrome) skip()
    const keep = await writeDrawing(scripted([{ plan: 'p', code: GOOD }, { problems: 'x', changed: true, code: 'function draw() { boom() }' }]), { description: 'd', narration: 'n', headline: 'h', env })
    expect(keep.code).toBe(GOOD)
    // up to MAX_FIXES fixes, then it gives up with the last error
    const fails = writeDrawing(scripted([{ plan: 'p', code: 'function draw() { a() }' }, { plan: 'p', code: 'function draw() { b() }' }, { plan: 'p', code: 'function draw() { zz() }' }]), { description: 'd', narration: 'n', headline: 'h', env })
    await expect(fails).rejects.toMatchObject({ status: 502, message: expect.stringContaining('zz is not defined') })
    expect(MAX_FIXES).toBe(2)
  }, 180_000)

  it('looks again after each fix, up to MAX_LOOKS, and stops when it is happy', async ({ skip }) => {
    if (!chrome) skip()
    const v = (n: number) => GOOD.replace('10 + 20 * k', `${10 + n} + 20 * k`)
    const happy = scripted([{ plan: 'p', code: GOOD }, { problems: 'small', changed: true, code: v(1) }, { problems: 'none', changed: false, code: v(1) }])
    expect((await writeDrawing(happy, { description: 'd', narration: 'n', headline: 'h', env })).code).toBe(v(1))
    expect(happy.calls).toHaveLength(3)
    const picky = scripted([{ plan: 'p', code: GOOD }, ...[1, 2, 3, 4].map((n) => ({ problems: 'more', changed: true, code: v(n) }))])
    expect((await writeDrawing(picky, { description: 'd', narration: 'n', headline: 'h', env })).code).toBe(v(MAX_LOOKS))
    expect(picky.calls).toHaveLength(1 + MAX_LOOKS)
    // each look sees the frames of the version it is judging
    expect(picky.calls.slice(1).every((c) => c.images.length === 4)).toBe(true)
  }, 240_000)
})

describe('the writer and the API', () => {
  it('a drawn scene comes from the writer’s note, and the API takes its code back', () => {
    const blank = { points: [], diagramType: 'none', items: [], details: [], values: [], unit: '', center: '', leftTitle: '', leftPoints: [], rightTitle: '', rightPoints: [], prompt: '', query: '', mediaId: '', libraryId: '', animStyle: 'none', objects: [], labels: [] } as const
    expect(toSceneVisual({ ...blank, kind: 'drawn', prompt: ' A seed grows on "grow" ' } as never, ['motion', 'drawn'])).toEqual({ kind: 'drawn', prompt: 'A seed grows on "grow"' })
    expect(toSceneVisual({ ...blank, kind: 'drawn', prompt: '' } as never, ['motion', 'drawn']).kind).toBe('motion')
    expect(toSceneVisual({ ...blank, kind: 'drawn', prompt: 'x' } as never, ['motion']).kind).toBe('motion')
    expect(VisualSchema.safeParse({ kind: 'drawn', prompt: 'x', code: GOOD, assetId: 'as_1' }).success).toBe(true)
    expect(VisualSchema.safeParse({ kind: 'drawn', prompt: 'x', code: 'x'.repeat(60_001) }).success).toBe(false)
  })
})

describe('drawing styles and the bundled media', () => {
  it('asks for the style’s recipe and draws it on its own paper and ink, keeping the brand’s accent', () => {
    const brand = { canvas: '#101010', accent: '#ff5500', ink: '#ffffff' }
    expect(drawingPalette('clean', brand)).toEqual(brand)
    expect(drawingPalette('blueprint', brand)).toEqual({ canvas: '#1d4378', ink: '#f2f0e8', accent: '#ff5500' })
    const plain = buildDrawingPrompt({ description: 'A seed grows', narration: 'Plant it.', headline: 'Grow', env })
    expect(plain).not.toMatch(/DRAWING STYLE/)
    const styled = buildDrawingPrompt({ description: 'A seed grows', narration: 'Plant it.', headline: 'Grow', env, style: 'watercolour' })
    expect(styled).toMatch(/DRAWING STYLE: Pencil and watercolour\. Pencil and pan watercolour/)
  })

  it('the 3D styles get the stage guide and their own backdrop colours; the others don’t', () => {
    const brand = { canvas: '#101010', accent: '#ff5500', ink: '#ffffff' }
    expect(drawingPalette('clay3d', brand)).toEqual({ canvas: '#efe6d8', ink: '#3b3330', accent: '#ff5500' })
    const clay = buildDrawingPrompt({ description: 'A robot waves', narration: 'Meet Bolt.', headline: 'Bolt', env, style: 'clay3d' })
    expect(clay).toMatch(/DRAWING STYLE: 3D clay\. 3D clay animation/)
    expect(clay).toContain(THREE_GUIDE)
    expect(buildDrawingPrompt({ description: 'x', narration: 'y', headline: 'z', env, style: 'watercolour' })).not.toContain('env.stage3d')
    expect(uses3d("const s = env.stage3d('main', () => ({}))")).toBe(true)
    expect(uses3d('const m = env . material3d("#fff")')).toBe(true)
    expect(uses3d(GOOD)).toBe(false)
  })

  it('ships the three.js bundle built from the installed package, with its licence', async () => {
    const dir = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', '..', 'vendor', 'three')
    // @ts-expect-error plain .mjs script without types
    const { bundleThree } = await import('../../scripts/build-three.mjs')
    expect(fs.readFileSync(path.join(dir, 'three.js'), 'utf8').replace(/\r\n/g, '\n')).toBe(await bundleThree())
    expect(fs.readFileSync(path.join(dir, 'LICENSE'), 'utf8')).toMatch(/The MIT License/)
    expect(fs.readFileSync(path.join(dir, 'PROVENANCE.md'), 'utf8')).toMatch(/three@0\.186\.1/)
  }, 60_000)

  it('ships the anidoodle bundle built from the vendored sources, with its licence', async () => {
    const dir = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', '..', 'vendor', 'anidoodle')
    // @ts-expect-error plain .mjs script without types
    const { bundleAnidoodle } = await import('../../scripts/build-anidoodle.mjs')
    expect(fs.readFileSync(path.join(dir, 'anidoodle.js'), 'utf8').replace(/\r\n/g, '\n')).toBe(await bundleAnidoodle())
    expect(fs.readFileSync(path.join(dir, 'LICENSE'), 'utf8')).toMatch(/Apache License/)
    expect(fs.readFileSync(path.join(dir, 'NOTICE'), 'utf8')).toMatch(/Alex Greenshpun/)
  }, 60_000)
})

/** A lit 3D scene: a glossy rounded box turning on its word, a clay ball, a 2D label pinned to the ball. */
const CUBE = `function draw(ctx, t, env) {
  const g = ctx.createLinearGradient(0, 0, 0, env.H); g.addColorStop(0, '#ffffff'); g.addColorStop(1, env.palette.canvas);
  ctx.fillStyle = g; ctx.fillRect(0, 0, env.W, env.H);
  const s = env.stage3d('main', (THREE, st) => {
    const box = st.add(new THREE.Mesh(new THREE.RoundedBoxGeometry(2, 2, 2, 4, 0.3), env.material3d(env.palette.accent, 'glossy')));
    const ball = st.add(new THREE.Mesh(new THREE.SphereGeometry(0.7, 32, 24), env.material3d('#4a90e2', 'clay')));
    ball.position.set(2.4, 0.7, 0);
    return { box, ball };
  });
  s.parts.box.position.y = 1 + 0.3 * env.progress(t, env.wordAt('grow') ?? 0.5, 0.3, env.ease.back);
  s.parts.box.rotation.y = t * 1.5;
  s.render(ctx);
  const p = s.project(s.parts.ball);
  ctx.fillStyle = env.palette.ink; ctx.fillRect(p.x - 2, p.y - 2, 4, 4);
}`

describe('3D drawings', () => {
  it('render lit three.js scenes over the 2D frame, from t alone, the same every time', async ({ skip }) => {
    if (!chrome) skip()
    const e = { ...env, palette: { canvas: '#efe6d8', accent: '#ff5500', ink: '#222222' } }
    const [a, b] = await testDrawing(CUBE, e, [0.1, 1.0])
    expect(a.subarray(0, 2).equals(Buffer.from([0xff, 0xd8]))).toBe(true)
    expect(a.equals(b)).toBe(false)
    const [again] = await testDrawing(CUBE, e, [0.1])
    expect(again.equals(a)).toBe(true)
  }, 300_000)

  it('a drawing that doesn’t use 3D gets no WebGL at all, and a stage asked for in a roundabout way says why it can’t work', async ({ skip }) => {
    if (!chrome) skip()
    const probe = `function draw(ctx, t, env) { const c = document.createElement('canvas'); if (c.getContext('webgl') || c.getContext('webgl2')) throw new Error('webgl is on'); const stage = env['stage' + '3d']; if (window.THREE || !stage) throw new Error('three is loaded'); try { stage('x', () => ({})); } catch (e) { if (!/not loaded on this page/.test(e.message)) throw e; return; } throw new Error('stage3d worked'); }`
    await expect(testDrawing(probe, env, [0.5])).resolves.toHaveLength(1)
  }, 120_000)
})

describe('the animation model', () => {
  it('is the most capable on the key’s list: tier first, then version; never an image, audio or mini model', () => {
    expect(strongestModel('anthropic', ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5', 'claude-opus-4-1-20250805'])).toBe('claude-opus-5-5')
    expect(strongestModel('anthropic', ['claude-opus-5-5', 'claude-fable-5-2', 'claude-fable-5-1', 'claude-sonnet-5-5'])).toBe('claude-fable-5-2')
    expect(strongestModel('gemini', ['gemini-3-flash', 'gemini-3.1-pro-preview', 'gemini-3-pro', 'gemini-3.1-flash-image', 'gemini-3-flash-lite'])).toBe('gemini-3.1-pro-preview')
    expect(strongestModel('gemini', ['gemini-3-flash', 'gemini-3-flash-lite', 'gemini-2.5-pro-preview-tts'])).toBe('gemini-3-flash')
    expect(strongestModel('openai', ['gpt-5.5-mini', 'gpt-5.5', 'gpt-5.6', 'gpt-5.6-pro', 'gpt-realtime', 'gpt-image-2', 'gpt-5.10'])).toBe('gpt-5.10')
    expect(strongestModel('openai', ['text-embedding-3-small'])).toBeUndefined()
    expect(strongestModel('gemini', undefined)).toBeUndefined()
  })
})

describe('the four newer drawing styles (Motion-graphics breadth, part 5d)', () => {
  // each check runs inside the page and throws if the picture is wrong (exact pixels, before any JPEG)
  const px = `const at = (x, y) => Array.from(ctx.getImageData(x, y, 1, 1).data.slice(0, 3)).join(',');
    const want = (what, got, ok) => { if (!ok) throw new Error(what + ' was ' + got); };`

  it('env.pixels draws on a small canvas laid over the frame as crisp blocks, cleared every frame', async ({ skip }) => {
    if (!chrome) skip()
    const code = `function draw(ctx, t, env) {
      ${px}
      ctx.fillStyle = '#000000'; ctx.fillRect(0, 0, env.W, env.H);
      env.pixels(ctx, 32, (p, w, h) => {
        if (w !== 32 || h !== 18) throw new Error('small canvas ' + w + 'x' + h);
        p.fillStyle = '#ff0000'; p.fillRect(t < 0.5 ? 3 : 10, 2, 1, 1);
      });
      if (t < 0.5) {
        // pixel (3, 2) is the block 30..39 x 20..29, its edges exact
        want('the block', at(35, 25), at(35, 25) === '255,0,0');
        want('its corner', at(30, 20), at(30, 20) === '255,0,0');
        want('its far corner', at(39, 29), at(39, 29) === '255,0,0');
        want('just left of it', at(29, 25), at(29, 25) === '0,0,0');
        want('just right of it', at(40, 25), at(40, 25) === '0,0,0');
      } else {
        // the last frame's pixel is gone, this frame's is there
        want('the old block', at(35, 25), at(35, 25) === '0,0,0');
        want('the new block', at(105, 25), at(105, 25) === '255,0,0');
      }
    }`
    await expect(testDrawing(code, env, [0.2, 1.0])).resolves.toHaveLength(2)
  }, 120_000)

  it('env.steps holds t for each step; env.beatPulse is 1 on a beat falling to 0 over 0.2 s, 0 with no music', async ({ skip }) => {
    if (!chrome) skip()
    const check = (want: string) => `function draw(ctx, t, env) {
      const f = (v) => v.toFixed(3);
      const got = [env.steps(0.13, 8), env.steps(0.124, 8), env.steps(1, 8), env.steps(0.3), env.steps(0.55, 4),
        env.beatPulse(0.5), env.beatPulse(0.6), env.beatPulse(0.7), env.beatPulse(0.45), env.beatPulse(1.05, 0.1)].map(f).join(' ');
      if (got !== ${JSON.stringify(want)}) throw new Error('said ' + got);
      ctx.fillRect(0, 0, 4, 4);
    }`
    await expect(testDrawing(check('0.125 0.000 1.000 0.250 0.500 1.000 0.500 0.000 0.000 0.500'), { ...env, beats: [0.5, 1.0] }, [0])).resolves.toHaveLength(1)
    await expect(testDrawing(check('0.125 0.000 1.000 0.250 0.500 0.000 0.000 0.000 0.000 0.000'), env, [0])).resolves.toHaveLength(1)
  }, 120_000)

  it('env.countUp counts from 0 to the value, easing out, its last tick on the beat near its end (exactly the value after)', async ({ skip }) => {
    if (!chrome) skip()
    const check = (want: string) => `function draw(ctx, t, env) {
      const got = [env.countUp(0.2, 0.2, 40), env.countUp(0.85, 0.2, 40), env.countUp(1.45, 0.2, 40), env.countUp(1.5, 0.2, 40), env.countUp(3, 0.2, 40),
        env.countUp(0.85, 0.2, 10, 1.2, 1), env.countUp(0, 0.2, 40)].join(' ');
      if (got !== ${JSON.stringify(want)}) throw new Error('said ' + got);
      ctx.fillRect(0, 0, 4, 4);
    }`
    // a beat at 1.5 is 0.1 from the end (1.4): the count lands on it, so at 1.45 it is not there yet
    await expect(testDrawing(check('0 35 40 40 40 8.7 0'), { ...env, beats: [1.0, 1.5] }, [0])).resolves.toHaveLength(1)
    // no music: it lands at 1.4
    await expect(testDrawing(check('0 36 40 40 40 9 0'), env, [0])).resolves.toHaveLength(1)
  }, 120_000)

  it('env.papercut: a near layer casts a longer shadow than a far one; far layers are soft and move less with the pan', async ({ skip }) => {
    if (!chrome) skip()
    const tall: DrawingEnv = { ...env, width: 400, height: 1080 }
    const code = `function draw(ctx, t, env) {
      ${px}
      const grey = (x, y) => ctx.getImageData(x, y, 1, 1).data[0];
      ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, env.W, env.H);
      const sq = (x, y) => () => { ctx.fillStyle = '#000000'; ctx.fillRect(x, y, 100, 100); };
      // shadows: the front layer's (depth 0) reaches further below it than the back layer's (depth 1)
      env.papercut(ctx, 0, sq(20, 100));
      env.papercut(ctx, 1, sq(220, 100));
      want('above the front square', grey(70, 90), grey(70, 90) >= 250);
      want('the front shadow 12 px below', grey(70, 212), grey(70, 212) < 235);
      want('the back shadow 12 px below, lighter', grey(270, 212) + ' vs ' + grey(70, 212), grey(270, 212) > grey(70, 212) + 10);
      // no shadow: the back layer's edge is soft, the front's sharp
      env.papercut(ctx, 0, sq(20, 400), { shadow: 0 });
      env.papercut(ctx, 1, sq(220, 400), { shadow: 0 });
      want('just left of the front square', grey(19, 450), grey(19, 450) === 255);
      want('just left of the back square', grey(219, 450), grey(219, 450) < 245);
      // the pan: depth 0.5 moves half of it, depth 1 not at all
      env.papercut(ctx, 0.5, sq(20, 700), { shadow: 0, pan: [40, 0] });
      want('where the moved square was', grey(30, 750), grey(30, 750) === 255);
      want('where it moved to', grey(135, 750), grey(135, 750) === 0);
      env.papercut(ctx, 1, sq(220, 700), { shadow: 0, pan: [40, 0] });
      want('the back square stays', grey(240, 750), grey(240, 750) < 10);
    }`
    await expect(testDrawing(code, tall, [0])).resolves.toHaveLength(1)
  }, 120_000)

  it('each style asks for its recipe and helpers on its own paper and ink; 3D chart gets the 3D stage', () => {
    const brand = { canvas: '#ffffff', accent: '#ff5500', ink: '#111111' }
    const prompt = (style: 'pixelart' | 'neon' | 'papercut' | 'chart3d') => buildDrawingPrompt({ description: 'Sales grew 40%', narration: 'Sales grew forty percent.', headline: 'Growth', env, style })
    expect(prompt('pixelart')).toMatch(/DRAWING STYLE: Pixel art\. Pixel art, like a small hand-made game screen\./)
    expect(prompt('pixelart')).toContain('env.pixels(ctx, 192')
    expect(prompt('pixelart')).toContain('env.steps(t, 8)')
    expect(prompt('neon')).toContain('0.88 + 0.12 * env.beatPulse(t)')
    expect(prompt('neon')).toContain('env.glow(ctx, colour, 24')
    expect(prompt('papercut')).toContain('env.papercut(ctx, depth')
    expect(prompt('chart3d')).toContain('env.countUp(t, start, value, 1.2, decimals)')
    expect(prompt('chart3d')).toMatch(/never invent a figure/)
    expect(prompt('chart3d')).toContain(THREE_GUIDE)
    for (const s of ['pixelart', 'neon', 'papercut'] as const) expect(prompt(s)).not.toContain('env.stage3d(')
    expect(drawingPalette('neon', brand)).toEqual({ canvas: '#0d0b1a', ink: '#f3efff', accent: '#ff5500' })
    expect(drawingPalette('pixelart', brand).canvas).toBe('#dfeaf2')
    expect(drawingPalette('papercut', brand).canvas).toBe('#efe6d6')
    expect(drawingPalette('chart3d', brand).canvas).toBe('#eef1f5')
    // every drawing is told the helpers; the Count up shot names env.countUp
    for (const h of ['env.pixels(ctx, cols', 'env.steps(t, fps)', 'env.beatPulse(t)', 'env.countUp(t, start, value, dur, decimals)', 'env.papercut(ctx, depth']) expect(DRAWN_SYSTEM).toContain(h)
    expect(buildDrawingPrompt({ description: 'x', narration: 'y', headline: 'z', env, style: 'chart3d', shot: 'count-up' })).toContain('env.countUp(t, start, value) gives the number')
  })
})

describe('maths in drawings (Cut-outs, websites, physics and maths, part 6a)', () => {
  // the page's checks: count the lit pixels in a box and outside it (exact pixels, before any JPEG)
  const lit = `const img = () => ctx.getImageData(0, 0, env.W, env.H).data;
    const count = (test, x0, y0, x1, y1, inside = true) => { const d = img(); let n = 0;
      for (let y = 0; y < env.H; y++) for (let x = 0; x < env.W; x++) {
        const inBox = x >= x0 && x < x1 && y >= y0 && y < y1;
        if (inBox !== inside) continue;
        const i = (y * env.W + x) * 4; if (test(d[i], d[i + 1], d[i + 2])) n++; }
      return n; };
    const white = (r, g, b) => r > 60 && g > 60 && b > 60;
    const red = (r, g, b) => r > 120 && g < 60 && b < 60;
    const want = (what, ok) => { if (!ok) throw new Error(what); };
    const clear = () => { ctx.fillStyle = '#000000'; ctx.fillRect(0, 0, env.W, env.H); };`
  const tex = (s: string) => JSON.stringify(s)

  it('env.math draws a TeX formula inside its measured box, written on left to right with progress, in the colour asked or TeX’s own', async ({ skip }) => {
    if (!chrome) skip()
    const code = `function draw(ctx, t, env) {
      ${lit}
      const f = env.math(${tex(String.raw`a + b + c + d`)}, { size: 40 });
      want('a box ' + f.w + 'x' + f.h, f.w > 60 && f.w < 300 && f.h > 10 && f.h < 60 && f.parts >= 7);
      // size is the em: a 1em square is exactly size pixels, drawn where it says
      const sq = env.math(${tex(String.raw`\rule{1em}{1em}`)}, { size: 40 });
      want('a 1em square is ' + sq.w + 'x' + sq.h, Math.abs(sq.w - 40) < 0.01 && Math.abs(sq.h - 40) < 0.01);
      ctx.fillStyle = '#808080'; ctx.fillRect(0, 0, env.W, env.H); sq.draw(ctx, 100, 50, { baseline: 'top' });
      const grey = (r, g, b) => r === 128 && g === 128 && b === 128;
      want('drawn 40 across', count(grey, 100, 50, 140, 90) === 0 && count(grey, 99, 49, 141, 91) === 42 * 42 - 40 * 40);
      want('the same formula is built once', env.math(${tex(String.raw`a + b + c + d`)}, { size: 40 }).parts === f.parts);
      const x = 20, y = 90, top = y - f.h / 2;
      clear(); f.draw(ctx, x, y, { color: '#ffffff' });
      const inside = count(white, x - 2, top - 2, x + f.w + 2, top + f.h + 2), outside = count(white, x - 2, top - 2, x + f.w + 2, top + f.h + 2, false);
      want('lit inside ' + inside + ', outside ' + outside, inside > 150 && outside === 0);
      clear(); f.draw(ctx, x, y, { color: '#ffffff', progress: 0 });
      want('progress 0 draws nothing', count(white, 0, 0, env.W, env.H) === 0);
      clear(); f.draw(ctx, x, y, { color: '#ffffff', progress: 0.4 });
      const left = count(white, 0, 0, x + f.w * 0.5, env.H), right = count(white, x + f.w * 0.62, 0, env.W, env.H);
      want('written on from the left: ' + left + ' left, ' + right + ' right', left > 40 && right === 0);
      // a root is written sign first (MathJax draws what is under it first): the first symbol is at the far left
      const root = env.math(${tex(String.raw`\sqrt{xxxxxxxxxx}`)}, { size: 30 });
      clear(); root.draw(ctx, x, y, { color: '#ffffff', progress: 1 / root.parts });
      want('the root sign first', count(white, 0, 0, x + root.w * 0.1, env.H) > 10 && count(white, x + root.w * 0.2, 0, env.W, env.H) === 0);
      clear(); f.draw(ctx, env.W / 2, y, { color: '#ffffff', align: 'center', baseline: 'top' });
      want('centred, hanging from y', count(white, env.W / 2 - f.w / 2 - 2, y - 2, env.W / 2 + f.w / 2 + 2, y + f.h + 2, false) === 0);
      const r = env.math(${tex(String.raw`\textcolor{red}{x} = 1`)}, { size: 40 });
      clear(); r.draw(ctx, x, y, { color: '#ffffff' });
      want('TeX’s own colour', count(red, 0, 0, env.W, env.H) > 20 && count(white, 0, 0, env.W, env.H) > 20);
    }`
    await expect(testDrawing(code, env, [0.5])).resolves.toHaveLength(1)
  }, 120_000)

  it('a TeX mistake stops the drawing with what was wrong, and a page whose code doesn’t use env.math has no MathJax', async ({ skip }) => {
    if (!chrome) skip()
    await expect(testDrawing(`function draw(ctx, t, env) { env.math(${tex(String.raw`\frac{1`)}).draw(ctx, 10, 10); }`, env, [0.5])).rejects.toThrow(/TeX could not be read \(Missing close brace\)/)
    await expect(testDrawing(`function draw(ctx, t, env) { env.math(${tex(String.raw`\nosuch{x}`)}); }`, env, [0.5])).rejects.toThrow(/Undefined control sequence/)
    const probe = `function draw(ctx, t, env) { const m = env['ma' + 'th']; if (window.__psMath) throw new Error('mathjax is loaded'); try { m('x'); } catch (e) { if (!/not loaded on this page/.test(e.message)) throw e; ctx.fillRect(0, 0, 4, 4); return; } throw new Error('math worked'); }`
    await expect(testDrawing(probe, env, [0.5])).resolves.toHaveLength(1)
    expect(usesMath('const f = env.math("x")')).toBe(true)
    expect(usesMath('env . math(String.raw`x`)')).toBe(true)
    expect(usesMath('env.mathematics')).toBe(false)
    expect(usesMath(GOOD)).toBe(false)
  }, 120_000)

  it('env.graph maps its ranges into its box; axes, a curve drawn on from the left, a dot; env.tracker slides and lands on the beat', async ({ skip }) => {
    if (!chrome) skip()
    const code = (want: string) => `function draw(ctx, t, env) {
      ${lit}
      // widths and radii are in 1080p units: this frame is 180 high, so 24 is 4 pixels
      const g = env.graph([-2, 2], [0, 4], { x: 40, y: 20, w: 200, h: 120 });
      want('X and Y', g.X(-2) === 40 && g.X(2) === 240 && g.X(0) === 140 && g.Y(0) === 140 && g.Y(4) === 20 && g.Y(2) === 80);
      clear(); g.axes(ctx, { color: '#ffffff', ticks: false, width: 18 });
      want('the x axis along y = 0', count(white, 40, 139, 240, 142) > 150);
      want('the y axis at x = 0', count(white, 138, 20, 143, 140) > 90);
      clear(); g.plot(ctx, (x) => x * x, { color: '#ff0000', width: 24 });
      want('the curve through (1, 1)', count(red, g.X(1) - 4, g.Y(1) - 4, g.X(1) + 4, g.Y(1) + 4) > 4);
      want('and (-1.5, 2.25)', count(red, g.X(-1.5) - 4, g.Y(2.25) - 4, g.X(-1.5) + 4, g.Y(2.25) + 4) > 4);
      want('nothing outside the box', count(red, 36, 16, 244, 144, false) === 0);
      clear(); g.plot(ctx, (x) => x * x, { color: '#ff0000', width: 24, progress: 0.5 });
      want('half drawn: the left only', count(red, 0, 0, 140, env.H) > 30 && count(red, 145, 0, env.W, env.H) === 0);
      clear(); g.plot(ctx, (x) => 1 / x, { color: '#ff0000', width: 24 });
      // 1/x is infinite at 0 (a sample lands there): the pen lifts, so no line joins -60 to 60 down the middle
      want('1/x drawn', count(red, 0, 0, env.W, env.H) > 30);
      want('no line across the gap', count(red, 136, 20, 145, 140) === 0);
      want('clipped to the box', count(red, 36, 16, 244, 144, false) === 0);
      clear(); g.area(ctx, (x) => x * x, 0, 1, { color: '#ff0000', alpha: 1 });
      want('the area under x² from 0 to 1', count(red, g.X(0.8) - 2, g.Y(0.2) - 2, g.X(0.8) + 2, g.Y(0.2) + 2) === 16);
      want('not above the curve', count(red, g.X(0.2) - 2, g.Y(0.5) - 2, g.X(0.2) + 2, g.Y(0.5) + 2) === 0);
      want('nor past 1', count(red, g.X(1) + 3, 0, env.W, env.H) === 0 && count(red, 0, 0, g.X(0) - 2, env.H) === 0);
      clear(); g.dot(ctx, 1, 1, { color: '#ff0000', r: 36 });
      want('the dot at (1, 1)', count(red, g.X(1) - 4, g.Y(1) - 4, g.X(1) + 4, g.Y(1) + 4) > 30 && count(red, g.X(1) - 8, g.Y(1) - 8, g.X(1) + 8, g.Y(1) + 8, false) === 0);
      const f = (v) => v.toFixed(2);
      const got = [env.tracker(0, 0.2, 0, 3), env.tracker(0.2, 0.2, 0, 3), env.tracker(0.7, 0.2, 0, 3), env.tracker(1.1, 0.2, 0, 3), env.tracker(1, 0.2, 0, 3), env.tracker(3, 0.2, 0, 3), env.tracker(0.7, 0.2, 10, 2, 1)].map(f).join(' ');
      want('tracker said ' + got, got === ${JSON.stringify(want)});
    }`
    // no music: 0 → 3 over 0.2..1.2, eased in and out (halfway at 0.7)
    await expect(testDrawing(code('0.00 0.00 1.50 2.99 2.90 3.00 6.00'), env, [0])).resolves.toHaveLength(1)
    // a beat at 1.3 is near the end (1.2): it lands there instead, so every point is further back
    await expect(testDrawing(code('0.00 0.00 1.13 2.93 2.76 3.00 6.99'), { ...env, beats: [1.3] }, [0])).resolves.toHaveLength(1)
  }, 120_000)

  it('Blackboard maths asks for formulas, graphs and the tracker on a dark board; every drawing is told the maths helpers', () => {
    const brand = { canvas: '#ffffff', accent: '#ff5500', ink: '#111111' }
    const p = buildDrawingPrompt({ description: 'The area of a circle', narration: 'The area is pi r squared.', headline: 'Area', env, style: 'mathboard' })
    expect(p).toMatch(/DRAWING STYLE: Blackboard maths\. A maths lesson on a dark green-black board\./)
    for (const h of ['env.math (TeX', 'env.graph', 'env.tracker', 'progress })']) expect(p).toContain(h)
    expect(p).not.toContain('env.stage3d(')
    expect(drawingPalette('mathboard', brand)).toEqual({ canvas: '#1f2b28', ink: '#f2efe6', accent: '#ff5500' })
    expect(DRAWN_SYSTEM).toContain(String.raw`env.math(String.raw` + '`' + String.raw`\frac{a}{b} = c^2` + '`')
    for (const h of ['f.draw(ctx, x, y, {', "env.graph([x0, x1], [y0, y1]", 'g.plot(ctx, (x) => x * x', 'env.tracker(t, start, from, to, dur)', 'never invent one', String.raw`\ce{H2O}`]) expect(DRAWN_SYSTEM).toContain(h)
  })

  it('ships the MathJax bundle built from the installed package, with its licence', async () => {
    const dir = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', '..', 'vendor', 'mathjax')
    // @ts-expect-error plain .mjs script without types
    const { bundleMathjax } = await import('../../scripts/build-mathjax.mjs')
    expect(fs.readFileSync(path.join(dir, 'mathjax.js'), 'utf8').replace(/\r\n/g, '\n')).toBe(await bundleMathjax())
    expect(fs.readFileSync(path.join(dir, 'LICENSE'), 'utf8')).toMatch(/Apache License\s+Version 2\.0/)
    expect(fs.readFileSync(path.join(dir, 'PROVENANCE.md'), 'utf8')).toMatch(/`mathjax-full` 3\.2\.2/)
  }, 60_000)
})

describe('physics in drawings (Cut-outs, websites, physics and maths, part 6b)', () => {
  const checks = `const want = (what, ok) => { if (!ok) throw new Error(what); };
    const near = (a, b, d) => Math.abs(a - b) <= d;
    const f2 = (v) => v.toFixed(2);`

  it('env.physics runs the whole 2D simulation once and answers any time: held until drop, appears on spawn, the same at any frame size', async ({ skip }) => {
    if (!chrome) skip()
    const code = `function draw(ctx, t, env) {
      ${checks}
      if (t > 0) return;
      const build = (w) => {
        w.ground(170);
        const ball = w.ball(100, 20, 10, { label: 'ball' });
        w.drop(ball, 0.5);
        const box = w.box(200, 40, 30, 20, { label: 'box' });
        w.spawn(box, 1.0);
      };
      const world = env.physics('fall', build, { seconds: 3 });
      const [ground, ball, box] = world.bodies;
      want('three bodies, labelled', world.bodies.length === 3 && ball.label === 'ball' && box.label === 'box' && ball.kind === 'ball' && ball.r === 10);
      want('held until 0.5: ' + f2(ball.at(0.45).y), ball.at(0).y === 20 && ball.at(0.45).y === 20 && ball.at(0.6).y > 20.01);
      // 140 pixels of a 180-pixel frame is 840 of the world's 1080 units: about 0.9 s at 2000 units/s² (air slows it a little)
      let land = -1;
      for (let s = 0.5; s <= 3; s += 0.01) if (ball.at(s).y >= 159) { land = s; break; }
      want('lands near 1.45 s: ' + f2(land), land > 1.35 && land < 1.75);
      want('rests on the ground: ' + f2(ball.at(3).y), near(ball.at(3).y, 160, 1.2) && near(ball.at(2.8).y, ball.at(3).y, 0.3));
      want('hidden before its spawn', !box.at(0.99).shown && box.at(1.0).shown && box.at(2).shown && ball.at(0).shown);
      want('and not moving before it: ' + f2(box.at(0.99).y), box.at(0.5).y === 40 && box.at(1.0).y === 40 && box.at(1.0).x === 200);
      want('seconds default to the scene’s', env.physics('short', (w) => { w.ball(10, 10, 5); }).seconds === env.duration);
      want('the box comes to rest on the ground: ' + f2(box.at(3).y), near(box.at(3).y, 160, 1.5));
      want('times outside are held at the ends', ball.at(-1).y === 20 && ball.at(99).y === ball.at(3).y && ball.at(undefined).y === 20);
      // between two recorded steps (60 a second) the pose is in between
      const a = ball.at(1.0), b = ball.at(1.0 + 1 / 60), m = ball.at(1.0 + 0.5 / 60);
      want('in between', m.y > a.y && m.y < b.y && near(m.y, (a.y + b.y) / 2, 0.01));
      // built again under another name: exactly the same numbers
      const again = env.physics('fall-again', build, { seconds: 3 }).bodies[1];
      want('the same every time', [0.7, 1.3, 2.2, 3].every((s) => again.at(s).y === ball.at(s).y && again.at(s).x === ball.at(s).x));
      want('built once', env.physics('fall', () => { throw new Error('built twice'); }) === world);
      // the same scene in a frame twice the size moves the same, twice as far
      const big = window.__psPhysics.world2d((w) => { w.ground(340); w.drop(w.ball(200, 40, 20), 0.5); }, { W: 640, H: 360, seconds: 3 }).bodies[1];
      want('the same at any size: ' + f2(big.at(1.2).y / 2) + ' vs ' + f2(ball.at(1.2).y), [0.8, 1.2, 2].every((s) => near(big.at(s).y / 2, ball.at(s).y, 0.05)));
      // gravity 0 and a push: 100 pixels a second for one second
      const drift = env.physics('drift', (w) => { w.push(w.ball(50, 90, 8, { air: 0 }), 0.5, 100, 0); }, { seconds: 2, gravity: 0 }).bodies[0];
      want('pushed at 0.5: ' + f2(drift.at(1.5).x), drift.at(0.5).x === 50 && near(drift.at(1.5).x, 150, 1) && drift.at(1.5).y === 90);
      // a pendulum: pinned 60 pixels away, it swings down and stays 60 away
      const pend = env.physics('pendulum', (w) => { w.pin(w.ball(220, 20, 8), 160, 20); }, { seconds: 3 });
      const bob = pend.bodies[0];
      want('a rod keeps its length', [0.3, 0.8, 1.5, 2.5].every((s) => near(Math.hypot(bob.at(s).x - 160, bob.at(s).y - 20), 60, 1.5)));
      want('it swings down past the pin', [0.6, 0.7, 0.8, 0.9].some((s) => bob.at(s).y > 70 && near(bob.at(s).x, 160, 15)));
      want('a link', pend.links.length === 1 && pend.links[0].point.x === 160 && pend.links[0].b === bob);
      let threw = '';
      try { env.physics('bad', (w) => w.drop(w.ball(10, 10, 5), env.wordAt('nosuchword'))); } catch (e) { threw = e.message; }
      want('a time that is not a number says why: ' + threw, /drop: the time must be a number of seconds/.test(threw));
    }`
    await expect(testDrawing(code, env, [0])).resolves.toHaveLength(1)
  }, 120_000)

  it('world.draw paints each body shown at its pose, in its colour or by the drawing’s own paint, with the links', async ({ skip }) => {
    if (!chrome) skip()
    const code = `function draw(ctx, t, env) {
      ${checks}
      const img = () => ctx.getImageData(0, 0, env.W, env.H).data;
      const count = (test, x0, y0, x1, y1, inside = true) => { const d = img(); let n = 0;
        for (let y = 0; y < env.H; y++) for (let x = 0; x < env.W; x++) {
          const inBox = x >= x0 && x < x1 && y >= y0 && y < y1;
          if (inBox !== inside) continue;
          const i = (y * env.W + x) * 4; if (test(d[i], d[i + 1], d[i + 2])) n++; }
        return n; };
      const accent = (r, g, b) => r === 255 && g === 85 && b === 0;
      const red = (r, g, b) => r === 255 && g === 0 && b === 0;
      const reddish = (r, g, b) => r > 60 && g < 30 && b < 30;
      const white = (r, g, b) => r > 200 && g > 200 && b > 200;
      const clear = () => { ctx.fillStyle = '#000000'; ctx.fillRect(0, 0, env.W, env.H); };
      if (t > 0) return;
      const world = env.physics('scene', (w) => {
        w.ground(170);
        w.drop(w.ball(100, 20, 10), 0.2);
        w.spawn(w.box(250, 100, 20, 20, { color: '#ff0000' }), 2);
      }, { seconds: 3 });
      const p = world.bodies[1].at(1.8);
      clear(); world.draw(ctx, 1.8, null, { statics: false, width: 0 });
      want('the ball at its place', count(accent, p.x - 6, p.y - 6, p.x + 6, p.y + 6) === 144);
      want('nothing else (the ground left out, the box not there yet)', count(accent, p.x - 11, p.y - 11, p.x + 11, p.y + 11, false) === 0 && count(red, 0, 0, env.W, env.H) === 0);
      clear(); world.draw(ctx, 2.5, null, { width: 0 });
      want('the box in its own colour once it is there', count(red, 0, 0, env.W, env.H) > 200);
      want('the ground in the accent along the bottom', count(accent, 0, 172, env.W, env.H) === env.W * 8);
      clear();
      let seen = 0;
      world.draw(ctx, 1.8, (c, body, pose) => { seen++; if (body.kind !== 'ball') return; c.fillStyle = '#ff0000'; c.fillRect(-2, -2, 4, 4); want('the pose given', pose.x === p.x && pose.y === p.y); });
      want('its own paint, at the pose: ' + seen, seen === 2 && count(reddish, Math.floor(p.x) - 3, Math.floor(p.y) - 3, Math.floor(p.x) + 4, Math.floor(p.y) + 4) >= 16 && count(reddish, Math.floor(p.x) - 3, Math.floor(p.y) - 3, Math.floor(p.x) + 4, Math.floor(p.y) + 4, false) === 0);
      const pend = env.physics('pend', (w) => { w.pin(w.ball(220, 20, 8), 160, 20); }, { seconds: 2 });
      clear(); pend.draw(ctx, 0, () => {}, { width: 24 });
      want('the rod drawn from the pin to the bob', count(white, 170, 16, 210, 24) > 100 && count(white, 0, 30, env.W, env.H) === 0);
      // a long thin box turned a quarter turn is drawn standing up, at its angle
      const tilt = env.physics('tilt', (w) => { w.box(160, 90, 80, 10, { angle: Math.PI / 2, static: true }); }, { seconds: 1, gravity: 0 });
      want('its angle recorded', Math.abs(tilt.bodies[0].at(0.5).angle - Math.PI / 2) < 1e-6);
      clear(); tilt.draw(ctx, 0.5, null, { width: 0 });
      want('drawn turned: ' + count(accent, 157, 52, 164, 128) + ' up, ' + count(accent, 120, 80, 150, 100) + ' across', count(accent, 157, 52, 164, 128) > 300 && count(accent, 120, 80, 150, 100) === 0 && count(accent, 170, 80, 200, 100) === 0);
    }`
    await expect(testDrawing(code, env, [0])).resolves.toHaveLength(1)
  }, 120_000)

  it('env.physics3d records poses in metres on the stage: falls, rests, bounces, held, spawned, and poses a three.js object', async ({ skip }) => {
    if (!chrome) skip()
    const code = `function draw(ctx, t, env) {
      ${checks}
      if (t > 0) return;
      const world = env.physics3d('drop', (w) => {
        w.ground();
        w.drop(w.ball(0.5, [0, 5, 0], { bounce: 0 }), 0.5);
        w.ball(0.5, [2, 5, 0], { bounce: 0.8 });
        w.spawn(w.box([1, 1, 1], [-2, 3, 0], { rotation: [0.4, 0.2, 0.3] }), 1);
      }, { seconds: 4 });
      const [, dull, lively, box] = world.bodies;
      want('held until 0.5', dull.at(0.4).y === 5 && dull.at(0.7).y < 5);
      // 4.5 m in about 0.96 s
      let land = -1;
      for (let s = 0.5; s <= 4; s += 0.01) if (dull.at(s).y <= 0.55) { land = s; break; }
      want('lands near 1.46 s: ' + f2(land), land > 1.36 && land < 1.6);
      want('a ball of bounce 0 stays down: ' + f2(dull.at(3).y), near(dull.at(2).y, 0.5, 0.03) && near(dull.at(4).y, 0.5, 0.03));
      let top = 0, down = false;
      for (let s = 0; s <= 4; s += 0.01) { const y = lively.at(s).y; if (y < 0.6) down = true; else if (down) top = Math.max(top, y); }
      want('a ball of bounce 0.8 bounces back up: ' + f2(top), top > 2);
      want('the box appears at 1 and comes to rest on a face: ' + f2(box.at(4).y), !box.at(0.9).shown && box.at(1).shown && near(box.at(4).y, 0.5, 0.05));
      want('and stays where it was made until then', box.at(0.5).y === 3 && box.at(1).y === 3 && box.at(1).x === -2);
      const q = box.at(2.3).q;
      want('its turn is a unit quaternion', near(Math.hypot(q[0], q[1], q[2], q[3]), 1, 1e-6));
      const obj = { position: { set(x, y, z) { this.v = [x, y, z]; } }, quaternion: { set(x, y, z, w) { this.v = [x, y, z, w]; } }, visible: true };
      box.apply(obj, 0.5);
      want('apply hides it before it appears', obj.visible === false);
      box.apply(obj, 2.3);
      want('apply poses it', obj.visible === true && obj.position.v[1] === box.at(2.3).y && obj.quaternion.v[3] === q[3]);
      const again = env.physics3d('drop-again', (w) => { w.ground(); w.drop(w.ball(0.5, [0, 5, 0], { bounce: 0 }), 0.5); w.ball(0.5, [2, 5, 0], { bounce: 0.8 }); w.spawn(w.box([1, 1, 1], [-2, 3, 0], { rotation: [0.4, 0.2, 0.3] }), 1); }, { seconds: 4 });
      want('the same every time', [0.7, 1.5, 2.6, 4].every((s) => again.bodies[3].at(s).y === box.at(s).y && again.bodies[2].at(s).y === lively.at(s).y));
      const space = env.physics3d('space', (w) => { w.push(w.ball(0.2, [0, 1, 0]), 0, [1, 0, 0]); }, { seconds: 2, gravity: 0 });
      want('no gravity, a push: 1 m/s: ' + f2(space.bodies[0].at(1).x), near(space.bodies[0].at(1).x, 1, 0.03) && space.bodies[0].at(1).y === 1);
      // a spin of one turn a second about x: a quarter turn after 0.25 s; between two steps the turn stays a unit quaternion
      const spun = env.physics3d('spin', (w) => { w.push(w.ball(0.3, [0, 1, 0]), 0, [0, 0, 0], [1, 0, 0]); }, { seconds: 1, gravity: 0 }).bodies[0];
      const qa = spun.at(0.25).q, qm = spun.at(0.5 + 0.5 / 60).q;
      want('a quarter turn: ' + qa.map(f2).join(' '), near(qa[0], Math.SQRT1_2, 0.01) && near(qa[3], Math.SQRT1_2, 0.01) && near(qa[1], 0, 1e-3) && near(qa[2], 0, 1e-3));
      want('unit between steps: ' + Math.hypot(...qm), near(Math.hypot(qm[0], qm[1], qm[2], qm[3]), 1, 1e-6));
    }`
    await expect(testDrawing(code, env, [0])).resolves.toHaveLength(1)
  }, 120_000)

  it('on the 3D stage, body.apply poses a real three.js mesh from the record, and the stage renders it', async ({ skip }) => {
    if (!chrome) skip()
    const code = `function draw(ctx, t, env) {
      ${checks}
      const world = env.physics3d('balls', (w) => { w.ground(); w.drop(w.ball(0.6, [0, 2, 0]), 0.3); }, { seconds: 3 });
      const s = env.stage3d('main', (THREE, st) => { const m = new THREE.Mesh(new THREE.SphereGeometry(0.6, 24, 16), env.material3d('#ff5500', 'clay')); st.add(m); return { m }; });
      const ball = world.bodies[1];
      ball.apply(s.parts.m, t);
      want('posed from the record', s.parts.m.position.y === ball.at(t).y && s.parts.m.visible === true && s.parts.m.quaternion.w === ball.at(t).q[3]);
      s.render(ctx);
      const p = s.project(s.parts.m);
      const d = ctx.getImageData(Math.round(p.x), Math.round(p.y), 1, 1).data;
      want('the ball is drawn where it is: ' + d.join(','), d[0] > 120 && d[2] < 90);
    }`
    await expect(testDrawing(code, { ...env, duration: 0.6 }, [0, 0.5])).resolves.toHaveLength(2)
  }, 300_000)

  it('every drawing is told env.physics; only the 3D styles env.physics3d, with body.apply', () => {
    const p2 = buildDrawingPrompt({ description: 'Boxes tumble onto a shelf', narration: 'Then everything falls.', headline: 'Falls', env, style: 'clean' })
    expect(p2).not.toContain('env.physics3d(')
    const p3 = buildDrawingPrompt({ description: 'Boxes tumble onto a shelf', narration: 'Then everything falls.', headline: 'Falls', env, style: 'isometric3d' })
    expect(p3).toContain("const world = env.physics3d('name', (w) => { w.ground();")
    expect(p3).toContain('world.bodies[i].apply(mesh, t)')
    for (const h of ["w.drop(b, env.wordAt('falls') ?? 1.2)", 'world.draw(ctx, t, (ctx, body, pose) =>', 'body.at(t) gives { x, y, angle, shown }', 'never from t']) expect(DRAWN_SYSTEM).toContain(h)
    expect(THREE_GUIDE).toContain('RoundedBoxGeometry(w, h, d, 4, small radius)')
  })

  it('a page whose code doesn’t simulate has no physics; usesPhysics reads the code', async ({ skip }) => {
    if (!chrome) skip()
    const probe = `function draw(ctx, t, env) { const p = env['phy' + 'sics']; if (window.__psPhysics) throw new Error('physics is loaded'); try { p('x', () => {}); } catch (e) { if (!/not loaded on this page/.test(e.message)) throw e; ctx.fillRect(0, 0, 4, 4); return; } throw new Error('physics worked'); }`
    await expect(testDrawing(probe, env, [0.5])).resolves.toHaveLength(1)
    expect(usesPhysics('const w = env.physics("a", (w) => {})')).toBe(true)
    expect(usesPhysics('env . physics3d("a", b)')).toBe(true)
    expect(usesPhysics('env.physicsy')).toBe(false)
    expect(usesPhysics(GOOD)).toBe(false)
  }, 120_000)

  it('ships the physics bundle built from the installed packages, with both licences', async () => {
    const dir = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', '..', 'vendor', 'physics')
    // @ts-expect-error plain .mjs script without types
    const { bundlePhysics } = await import('../../scripts/build-physics.mjs')
    expect(fs.readFileSync(path.join(dir, 'physics.js'), 'utf8').replace(/\r\n/g, '\n')).toBe(await bundlePhysics())
    const licence = fs.readFileSync(path.join(dir, 'LICENSE'), 'utf8')
    expect(licence).toMatch(/Copyright \(c\) Liam Brummitt and contributors/)
    expect(licence).toMatch(/Copyright \(c\) 2015 cannon\.js Authors/)
    expect(licence.match(/Permission is hereby granted, free of charge/g)).toHaveLength(2)
    expect(fs.readFileSync(path.join(dir, 'PROVENANCE.md'), 'utf8')).toMatch(/`matter-js` 0\.20\.0[\s\S]*`cannon-es` 0\.20\.0/)
  }, 60_000)
})
