// Shorts from one recording (roadmap step 7, part 7a): the route checks the recording, the job numbers its transcript's
// lines, the space's AI picks moments by line number, code checks them, and without a usable AI there are none and the
// note says why. The transcript is stored on the asset, so no whisper runs here.
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { type ShortsPlan, type Transcript, type TranscriptWord, uid } from '@producer/core'
import { ctx } from '../context'
import { assets } from '../db/schema'
import { type AiProvider, setProvider } from '../ai/provider'
import { SHORTS_CHECK_SYSTEM, SHORTS_MAX_WORDS, SHORTS_SYSTEM, shortsJob, shortsPrompt } from '../ai/shorts'
import { getJob } from '../jobs/queue'
import { inlineContext } from '../jobs/worker'
import { type Client, setup, signup } from './helpers'

let client: Client
let workspaceId = ''
let otherClient: Client
const userId = 'u_shorts_test'

/** `n` distinct sentences of ten words, 0.6 s apart (about 4.1 s a line). */
function talk(n: number, wordsEach = 10): Transcript {
  const words: TranscriptWord[] = []
  let t = 0.5
  for (let s = 0; s < n; s++) {
    for (let k = 0; k < wordsEach; k++) {
      words.push({ w: k === wordsEach - 1 ? `end${s}.` : `s${s}w${k}`, start: Math.round(t * 1000) / 1000, end: Math.round((t + 0.3) * 1000) / 1000 })
      t += 0.35
    }
    t += 0.6
  }
  return { language: 'en', engine: 'whisper', segments: [{ start: words[0].start, end: words[words.length - 1].end, text: '', words }] }
}

async function addRecording(opts: { kind?: string; hasAudio?: boolean; transcript?: Transcript | null; status?: string } = {}): Promise<string> {
  const id = uid('as')
  const now = Date.now()
  await ctx().db.insert(assets).values({
    id,
    workspaceId,
    kind: opts.kind ?? 'video',
    name: 'my talk.mp4',
    mime: opts.kind === 'image' ? 'image/png' : 'video/mp4',
    status: opts.status ?? 'ready',
    sourceKey: `ws/${workspaceId}/assets/${id}/source.mp4`,
    meta: { duration: 200, hasAudio: opts.hasAudio ?? true, ...(opts.transcript === null ? {} : { transcript: opts.transcript ?? talk(40) }) },
    createdBy: userId,
    createdAt: now,
    updatedAt: now,
  })
  return id
}

async function plan(assetId: string): Promise<ShortsPlan> {
  const r = await client.json<{ id: string }>('POST', '/api/ai/recording/shorts', { assetId })
  expect(r.status, JSON.stringify(r.body)).toBe(200)
  const job = (await getJob(r.body.id))!
  expect(job.kind).toBe('ai.recording.shorts')
  return (await shortsJob(inlineContext({ id: job.id, kind: job.kind, workspaceId: job.workspaceId, userId: job.userId, projectId: job.projectId, input: job.input }))).plan
}

function fakeAi(answer: (req: { system: string; prompt: string }) => unknown, available = true) {
  const asked: Array<{ system: string; prompt: string }> = []
  setProvider({
    id: 'anthropic-key',
    status: async () => (available ? { available: true, detail: 'fake', model: 'fake' } : { available: false, detail: 'No AI key is set.', model: '' }),
    write: async () => '',
    runAgent: async () => ({ text: '' }),
    structured: (async (req: { system: string; prompt: string }) => {
      asked.push(req)
      return answer(req)
    }) as AiProvider['structured'],
  } as AiProvider)
  return asked
}

beforeAll(async () => {
  const t = await setup()
  const u = await signup(t.app, 'Shorts')
  client = u.client
  workspaceId = u.workspaceId
  otherClient = (await signup(t.app, 'Someone else')).client
})
afterEach(() => setProvider(undefined))

describe('picking the moments', () => {
  it('a recording in another language: the titles and hooks are asked for in it (step 11b)', async () => {
    const asked = fakeAi(() => ({ moments: [] }))
    await plan(await addRecording({ transcript: { ...talk(40), language: 'es' } }))
    expect(asked[0].system).toBe(`${SHORTS_SYSTEM}\n\nThe recording is in Spanish. Write every word you give back in Spanish, as its speakers would say it; don't translate anything into English.`)
  })

  it('the AI sees every line by number with its time, and its picks come back checked, best first', async () => {
    const asked = fakeAi(() => ({
      moments: [
        { fromLine: 12, toLine: 19, title: 'The turn', hook: 'This changed everything', why: 'a story with a turn' },
        { fromLine: 15, toLine: 22, title: 'Overlaps', hook: 'x', why: 'x' },
        { fromLine: 30, toLine: 30, title: 'Too short', hook: 'Wait for it', why: 'a number' },
      ],
    }))
    const p = await plan(await addRecording())
    // it picks them, then reads its titles and hooks again, each beside its own moment's words
    expect(asked).toHaveLength(2)
    expect(asked[0].system).toBe(SHORTS_SYSTEM)
    expect(asked[1].system).toBe(SHORTS_CHECK_SYSTEM)
    expect(asked[1].prompt).toContain('SHORT 1, everything said in it:\ns12w0')
    expect(asked[1].prompt).toContain('[title0]\nThe turn\n[hook0]\nThis changed everything')
    expect(asked[1].prompt).toContain('[title1]\nToo short\n[hook1]\nWait for it')
    expect(asked[1].prompt).not.toContain('s20w0')
    expect(p.checked).toEqual({ fixed: [] })
    expect(asked[0].prompt).toContain('THE TRANSCRIPT (40 lines)')
    expect(asked[0].prompt).toContain('L0 [0:00] s0w0 s0w1')
    expect(asked[0].prompt).toContain('L12 [0:49] s12w0')
    expect(asked[0].prompt).toContain('L39 [2:40] s39w0')
    expect(p.decidedBy).toBe('ai')
    expect(p.lines).toHaveLength(40)
    expect(p.moments.map((m) => [m.id, m.title, m.hook])).toEqual([
      ['m12-19', 'The turn', 'This changed everything'],
      ['m30-33', 'Too short', 'Wait for it'],
    ])
    expect(p.moments[0].start).toBe(p.lines[12].start)
    expect(p.note).toMatch(/1 of your AI’s picks overlapped or couldn’t be made 15–75 seconds long/)
  })

  const PICK = { moments: [{ fromLine: 2, toLine: 8, title: 'The only engineer', hook: 'It changed everything', why: 'W' }] }
  it('a title that says more than its moment is put right before anyone sees it, in the recording’s language', async () => {
    const asked = fakeAi((r) => (r.system.startsWith(SHORTS_CHECK_SYSTEM) ? { parts: [{ part: 'title0', claims: [{ words: 'only', said: '', supported: false }], text: 'An engineer' }, { part: 'hook0', claims: [{ words: 'changed', said: 'x', supported: true }], text: 'Not wanted' }] } : PICK))
    const p = await plan(await addRecording({ transcript: { ...talk(40), language: 'es' } }))
    expect(p.moments.map((m) => [m.id, m.title, m.hook])).toEqual([['m2-8', 'An engineer', 'It changed everything']])
    expect(p.checked).toEqual({ fixed: [{ id: 'm2-8', part: 'title', wrong: 'only' }] })
    expect(p.note).toBeUndefined()
    expect(asked[1].system).toContain('The recording is in Spanish')
  })

  it('a short that doesn’t give what it promises comes last and says why, and names are checked against the list', async () => {
    const two = { moments: [{ fromLine: 2, toLine: 8, title: 'Meet Christina Cook', hook: 'Why she left', why: 'W' }, { fromLine: 12, toLine: 18, title: 'What Vic Glover did', hook: 'H', why: 'W' }] }
    const kept = await client.json<{ name: { id: string } }>('POST', `/api/workspaces/${workspaceId}/names`, { right: 'Christina Koch', heardAs: ['Christina Cook'] })
    expect(kept.status).toBe(200)
    try {
      const asked = fakeAi((r) => (r.system.startsWith(SHORTS_CHECK_SYSTEM) ? { parts: [], names: ['Christina Cook', 'Vic Glover', 'Nobody Here'], shorts: [{ short: 1, delivers: false, why: 'She never says why she left' }, { short: 2, delivers: true, why: '' }] } : two))
      const p = await plan(await addRecording())
      expect(asked[1].prompt).toContain('say of every short whether it delivers')
      expect(p.moments.map((m) => [m.title, m.weak])).toEqual([['What Vic Glover did', undefined], ['Meet Christina Koch', 'She never says why she left']])
      expect(p.names).toEqual(['Vic Glover'])
    } finally {
      await client.json('DELETE', `/api/workspaces/${workspaceId}/names/${kept.body.name.id}`)
    }
  })

  it('a second reading that fails keeps the picks as they were, and says to read them', async () => {
    fakeAi((r) => {
      if (r.system.startsWith(SHORTS_CHECK_SYSTEM)) throw new Error('overloaded')
      return PICK
    })
    const p = await plan(await addRecording())
    expect(p).toMatchObject({ decidedBy: 'ai', note: 'Your AI couldn’t check the titles and hooks against what is said, so read them before you use them.' })
    expect(p.moments[0].title).toBe('The only engineer')
    expect(p.checked).toBeUndefined()
  })

  it('a line said twice is given once, unless the shorts keep repeats', async () => {
    const t = talk(30)
    const words = t.segments[0].words
    // sentence 5 again as sentence 6
    const twice: Transcript = { ...t, segments: [{ ...t.segments[0], words: words.map((w, i) => (i >= 60 && i < 70 ? { ...w, w: words[i - 10].w } : w)) }] }
    const asked = fakeAi(() => ({ moments: [{ fromLine: 2, toLine: 8, title: 'T', hook: 'H', why: 'W' }] }))
    const id = await addRecording({ transcript: twice })
    const p = await plan(id)
    expect(asked[0].prompt).toContain('THE TRANSCRIPT (29 lines)')
    expect(asked[0].prompt.match(/end5\./g)).toHaveLength(1)
    expect(p.lines).toHaveLength(29)
    expect(p.moments[0].seconds).toBeLessThan(p.moments[0].end - p.moments[0].start - 3)
    const job = inlineContext({ id: 'j_repeats', kind: 'ai.recording.shorts', workspaceId, userId, projectId: null, input: { workspaceId, assetId: id, repeats: true } } as never)
    expect((await shortsJob(job)).plan.lines).toHaveLength(30)
    // the third question: the first plan's titles were read again in between
    expect(asked[2].prompt.match(/end5\./g)).toHaveLength(2)
  })

  it('without a usable AI there are no moments, and the note says why and where to fix it', async () => {
    fakeAi(() => ({ moments: [] }), false)
    const p = await plan(await addRecording())
    expect(p).toMatchObject({ decidedBy: 'none', moments: [] })
    expect(p.note).toMatch(/needs your AI, and it isn’t available \(No AI key is set\)\. Settings → AI\./)
    expect(p.lines).toHaveLength(40)
  })

  it('says so when the AI fails, finds nothing, or the recording says too little', async () => {
    fakeAi(() => {
      throw new Error('overloaded')
    })
    expect((await plan(await addRecording())).note).toMatch(/couldn’t pick the moments \(overloaded\)/)
    const none = fakeAi(() => ({ moments: [] }))
    expect((await plan(await addRecording())).note).toBe('Your AI found no moment that would stand on its own as a short.')
    expect(none).toHaveLength(1)
    const asked = fakeAi(() => ({ moments: [] }))
    const short = await plan(await addRecording({ transcript: talk(2) }))
    expect(short.note).toMatch(/lasts 8 seconds: too short to cut shorts from/)
    expect(asked).toHaveLength(0)
  })

  it('reads at most SHORTS_MAX_WORDS words of a very long recording, and only picks from what it read', () => {
    const lines = Array.from({ length: 4000 }, (_, i) => ({ start: i * 4, end: i * 4 + 3.5, text: Array.from({ length: 10 }, (_, k) => `w${k}`).join(' ') }))
    const { prompt, shown } = shortsPrompt(lines)
    expect(shown).toBe(SHORTS_MAX_WORDS / 10)
    expect(prompt).toContain(`(4000 lines, the first ${shown} shown)`)
    expect(prompt).not.toContain(`L${shown} [`)
  })

  it('on a recording too long to read whole, a pick past what the AI read is left out, and the note says how much it read', async () => {
    const asked = fakeAi(() => ({ moments: [{ fromLine: 2450, toLine: 2456, title: 'Unseen', hook: 'x', why: 'x' }, { fromLine: 100, toLine: 106, title: 'Seen', hook: 'y', why: 'y' }] }))
    const p = await plan(await addRecording({ transcript: talk(2500) }))
    expect(asked[0].prompt).toContain('(2500 lines, the first 2400 shown)')
    expect(p.lines).toHaveLength(2500)
    expect(p.moments.map((m) => m.title)).toEqual(['Seen'])
    expect(p.note).toMatch(/^The recording is long, so your AI read its first 164 minutes\./)
  })

  it('refuses what isn’t a ready video with sound, and anyone outside the space', async () => {
    const pic = await addRecording({ kind: 'image' })
    expect((await client.json('POST', '/api/ai/recording/shorts', { assetId: pic })).status).toBe(400)
    const silent = await addRecording({ hasAudio: false })
    const r = await client.json<{ error: string }>('POST', '/api/ai/recording/shorts', { assetId: silent })
    expect(r.status).toBe(400)
    expect(r.body.error).toMatch(/no sound/)
    const busy = await addRecording({ status: 'processing' })
    expect((await client.json('POST', '/api/ai/recording/shorts', { assetId: busy })).status).toBe(409)
    const mine = await addRecording()
    expect((await otherClient.json('POST', '/api/ai/recording/shorts', { assetId: mine })).status).toBe(404)
    expect((await client.json('POST', '/api/ai/recording/shorts', {})).status).toBe(400)
  })
})
