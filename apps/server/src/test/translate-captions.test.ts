// Other languages (roadmap step 11, part 11a): POST /api/captions/translate queues 'ai.captions.translate'; the space's AI
// (a stand-in here) translates the lines in batches, and code checks every line came back.
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { type AiProvider, setProvider } from '../ai/provider'
import { translateCaptionsJob, translateSystem } from '../ai/translateCaptions'
import { getJob } from '../jobs/queue'
import { inlineContext } from '../jobs/worker'
import { type Client, setup, signup } from './helpers'

let client: Client
let viewer: Client
let stranger: Client
let workspaceId = ''

function fakeAi(answer: () => unknown, available = true) {
  const asked: Array<{ system: string; prompt: string }> = []
  setProvider({
    id: 'anthropic-key',
    status: async () => (available ? { available: true, detail: 'fake', model: 'fake' } : { available: false, detail: 'No AI key is set.', model: '' }),
    write: async () => '',
    runAgent: async () => ({ text: '' }),
    structured: (async (req: { system: string; prompt: string }) => {
      asked.push(req)
      return answer()
    }) as AiProvider['structured'],
  } as AiProvider)
  return asked
}

async function translate(b: Record<string, unknown>) {
  const r = await client.json<{ id: string; kind: string }>('POST', '/api/captions/translate', { workspaceId, language: 'es', from: 'en', lines: LINES, ...b })
  expect(r.status, JSON.stringify(r.body)).toBe(200)
  const job = (await getJob(r.body.id))!
  expect(job.kind).toBe('ai.captions.translate')
  return translateCaptionsJob(inlineContext({ id: job.id, kind: job.kind, workspaceId: job.workspaceId, userId: job.userId, projectId: job.projectId, input: job.input }))
}

const LINES = Array.from({ length: 45 }, (_, i) => ({ id: `c${i}`, text: `Line number ${i}` }))
const idsIn = (prompt: string) => prompt.split('\n').filter((l) => /^c\d+\t/.test(l)).map((l) => l.split('\t')[0])

beforeAll(async () => {
  const t = await setup()
  const u = await signup(t.app, 'Presenter')
  client = u.client
  workspaceId = ((await client.json('POST', '/api/workspaces', { name: 'Talking team' })).body as { id: string }).id
  stranger = (await signup(t.app, 'Stranger')).client
  const v = await signup(t.app, 'Watcher')
  viewer = v.client
  const inv = await client.json('POST', `/api/workspaces/${workspaceId}/invites`, { email: v.email, role: 'viewer' })
  const acc = await viewer.json('POST', `/api/invites/${inv.body.inviteUrl.split('/invite/')[1]}/accept`)
  expect(acc.status, JSON.stringify(acc.body)).toBe(200)
})
afterEach(() => setProvider(undefined))

describe('captions in other languages (step 11a)', () => {
  it('asks in batches with each line’s id, asks once more for the lines that didn’t come back', async () => {
    let n = 0
    const prompts: string[] = []
    // answer: everything asked for, except c3 the first time it is asked for
    const ai = fakeAi(() => {
      const p = ai.at(-1)!.prompt
      prompts.push(p)
      n++
      return { lines: idsIn(p).filter((id) => !(id === 'c3' && n === 1)).map((id) => ({ id, text: `Línea ${id.slice(1)}` })) }
    })
    const out = await translate({})
    expect(prompts.map(idsIn).map((ids) => ids.length)).toEqual([40, 1, 5])
    expect(idsIn(prompts[1])).toEqual(['c3'])
    expect(ai[0].system).toBe(translateSystem('es', 'en'))
    expect(ai[0].system).toContain('into Spanish (es)')
    expect(ai[0].system).toContain('from English')
    expect(out.language).toBe('es')
    expect(Object.keys(out.lines)).toHaveLength(45)
    expect(out.lines.c3).toBe('Línea 3')
    expect(out.missing).toBe(0)
  })

  it('a line still missing after asking again is counted, and keeps its own words in the editor', async () => {
    fakeAi(() => ({ lines: [{ id: 'c0', text: 'Hola' }] }))
    const out = await translate({ lines: LINES.slice(0, 2) })
    expect(out.lines).toEqual({ c0: 'Hola' })
    expect(out.missing).toBe(1)
  })

  it('no AI, or an AI that fails, says why', async () => {
    fakeAi(() => ({ lines: [] }), false)
    await expect(translate({ lines: LINES.slice(0, 1) })).rejects.toThrow(/Translating captions needs your AI, and it isn’t available \(No AI key is set\)\. Settings → AI/)
    fakeAi(() => {
      throw new Error('overloaded.')
    })
    await expect(translate({ lines: LINES.slice(0, 1) })).rejects.toThrow(/couldn’t translate the captions into Spanish \(overloaded\)/)
  })

  it('editors only, a real language code, some lines', async () => {
    const b = { workspaceId, language: 'fr', lines: LINES.slice(0, 2) }
    expect((await viewer.json('POST', '/api/captions/translate', b)).status).toBe(403)
    expect([403, 404]).toContain((await stranger.json('POST', '/api/captions/translate', b)).status)
    const bad = await client.json('POST', '/api/captions/translate', { ...b, language: 'French!' })
    expect(bad.status).toBe(400)
    expect(JSON.stringify(bad.body)).toContain('language code')
    const none = await client.json('POST', '/api/captions/translate', { ...b, lines: [] })
    expect(none.status).toBe(400)
    expect(JSON.stringify(none.body)).toContain('no caption lines')
    expect((await client.json('POST', '/api/captions/translate', { ...b, language: 'zh-Hant' })).status).toBe(200)
  })
})
