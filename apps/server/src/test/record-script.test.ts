// Recording in Producer (roadmap step 10, part 10b): "Write it for me" for the teleprompter. POST /api/record/script
// queues 'ai.record.script'; the space's AI (a stand-in here) answers, and code tidies the words to say.
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { type AiProvider, setProvider } from '../ai/provider'
import { RECORD_SCRIPT_SYSTEM, recordScriptJob, recordScriptPrompt } from '../ai/recordScript'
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

async function write(b: Record<string, unknown>) {
  const r = await client.json<{ id: string; kind: string }>('POST', '/api/record/script', { workspaceId, topic: 'Saving a day a week', minutes: 2, ...b })
  expect(r.status, JSON.stringify(r.body)).toBe(200)
  const job = (await getJob(r.body.id))!
  expect(job.kind).toBe('ai.record.script')
  return recordScriptJob(inlineContext({ id: job.id, kind: job.kind, workspaceId: job.workspaceId, userId: job.userId, projectId: job.projectId, input: job.input }))
}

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

describe('Write it for me (step 10b)', () => {
  it('asks once for the words to say at the prompter’s pace, and tidies the answer', async () => {
    const asked = fakeAi(() => ({ script: '## Hook\n\n**Most teams** lose a day a week. [smile]\n\n- Here is how\n- to get it back.' }))
    const out = await write({ note: 'For people new to the product' })
    expect(asked).toHaveLength(1)
    expect(asked[0].system).toBe(RECORD_SCRIPT_SYSTEM)
    expect(asked[0].prompt).toBe('Topic: Saving a day a week\n\nKeep in mind: For people new to the product\n\nLength: about 280 words (2 minutes at a natural pace). Write the words to say.')
    expect(out.script).toBe('Hook\n\nMost teams lose a day a week.\n\nHere is how to get it back.')
    expect(out.words).toBe(15)
  })

  it('half a minute, and no note, says so', () => {
    expect(recordScriptPrompt({ topic: ' Why it matters ', minutes: 0.5 })).toBe('Topic: Why it matters\n\nLength: about 70 words (0.5 minutes at a natural pace). Write the words to say.')
    expect(recordScriptPrompt({ topic: 'x', minutes: 1 })).toContain('(1 minute at')
  })

  it('an answer with no words, or no AI, fails with a reason', async () => {
    fakeAi(() => ({ script: '[smile] (pause)' }))
    await expect(write({})).rejects.toThrow(/Your AI couldn’t write it \(the answer had no words to say\)/)
    fakeAi(() => ({ script: 'x' }), false)
    await expect(write({})).rejects.toThrow(/needs your AI, and it isn’t available \(No AI key is set\)\. Settings → AI/)
  })

  it('editors only, a topic of a few words, a length in range', async () => {
    const body = { workspaceId, topic: 'Saving a day a week', minutes: 2 }
    expect((await viewer.json('POST', '/api/record/script', body)).status).toBe(403)
    expect([403, 404]).toContain((await stranger.json('POST', '/api/record/script', body)).status)
    const short = await client.json('POST', '/api/record/script', { ...body, topic: 'ab' })
    expect(short.status).toBe(400)
    expect(JSON.stringify(short.body)).toContain('Say what it is about')
    expect((await client.json('POST', '/api/record/script', { ...body, minutes: 11 })).status).toBe(400)
    expect((await client.json('POST', '/api/record/script', { ...body, minutes: 0.25 })).status).toBe(400)
  })
})
