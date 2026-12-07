// "Memory", part 4a: rules for the space. Who may save, change and delete a rule; the bounds (30 rules, 2,000
// characters for the rules that are on); and that every AI gets the rules for its area and nothing else: a graphics
// rule reaches the graphics plan and not the writer, "everywhere" reaches both, a rule switched off reaches none, and
// another space's rules never appear. The assistant gets them all, and its offer of a rule saves nothing.
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { BeatPlan, ProjectDocResponse, SpaceRule, SpaceRulesList } from '@producer/core'
import { RULES_HEADER } from '@producer/core'
import { type AiProvider, type AgentRequest, getProvider, setProvider } from '../ai/provider'
import { recordingGraphicsJob } from '../ai/graphics'
import { getJob } from '../jobs/queue'
import { inlineContext } from '../jobs/worker'
import { WORD_PROMPT } from '../routes/rules'
import { type Client, setup, signup } from './helpers'

type Person = { client: Client; userId: string }
let owner: Person
let editor: Person
let viewer: Person
let stranger: Person & { workspaceId: string }
let ws = ''

async function person(app: Parameters<typeof signup>[0], name: string) {
  const u = await signup(app, name)
  const userId = (await u.client.json<{ user: { id: string } }>('GET', '/api/auth/me')).body.user.id
  return { ...u, userId }
}

beforeAll(async () => {
  const t = await setup()
  const o = await person(t.app, 'Owner')
  owner = o
  ws = o.workspaceId
  for (const [role, name] of [['editor', 'Editor'], ['viewer', 'Viewer']] as const) {
    const m = await person(t.app, name)
    const inv = await owner.client.json('POST', `/api/workspaces/${ws}/invites`, { email: m.email, role })
    await m.client.json('POST', `/api/invites/${inv.body.inviteUrl.split('/invite/')[1]}/accept`)
    if (role === 'editor') editor = m
    else viewer = m
  }
  stranger = await person(t.app, 'Stranger')
})

afterEach(() => setProvider(undefined))

const list = async (c = owner.client, id = ws) => (await c.json<SpaceRulesList>('GET', `/api/workspaces/${id}/rules`)).body
async function add(text: string, where = 'everywhere', c = owner.client, id = ws): Promise<SpaceRule> {
  const r = await c.json<{ rule: SpaceRule }>('POST', `/api/workspaces/${id}/rules`, { text, where })
  expect(r.status, JSON.stringify(r.body)).toBe(200)
  return r.body.rule
}
async function clear() {
  for (const r of (await list()).rules) await owner.client.json('DELETE', `/api/workspaces/${ws}/rules/${r.id}`)
}

describe('saving, changing and deleting rules', () => {
  it('any editor saves a rule; viewers read but can’t; the owner or whoever saved it changes or deletes it', async () => {
    await clear()
    const mine = await add('Write short sentences without jargon.', 'everywhere', editor.client)
    expect(mine).toMatchObject({ text: 'Write short sentences without jargon.', where: 'everywhere', on: true, createdBy: editor.userId, createdByName: 'Editor' })
    const theirs = await add('Never put a graphic over the logo in the corner.', 'graphics')
    // a viewer sees the rules, and is told it can't add
    const seen = await list(viewer.client)
    expect(seen.canAdd).toBe(false)
    expect(seen.rules.map((r) => [r.text, r.createdByName])).toEqual([
      ['Write short sentences without jargon.', 'Editor'],
      ['Never put a graphic over the logo in the corner.', 'Owner'],
    ])
    expect((await list(editor.client)).canAdd).toBe(true)
    expect((await viewer.client.json('POST', `/api/workspaces/${ws}/rules`, { text: 'Be brief.' })).status).toBe(403)
    // the editor changes their own rule, not the owner's
    const edited = await editor.client.json<{ rule: SpaceRule }>('PATCH', `/api/workspaces/${ws}/rules/${mine.id}`, { text: '  Write short   sentences. ', where: 'writing' })
    expect(edited.body.rule).toMatchObject({ text: 'Write short sentences.', where: 'writing', on: true })
    expect((await editor.client.json('PATCH', `/api/workspaces/${ws}/rules/${theirs.id}`, { on: false })).status).toBe(403)
    expect((await editor.client.json('DELETE', `/api/workspaces/${ws}/rules/${theirs.id}`)).status).toBe(403)
    // the owner switches off and deletes anyone's
    expect((await owner.client.json<{ rule: SpaceRule }>('PATCH', `/api/workspaces/${ws}/rules/${mine.id}`, { on: false })).body.rule.on).toBe(false)
    expect((await owner.client.json('DELETE', `/api/workspaces/${ws}/rules/${mine.id}`)).status).toBe(200)
    expect((await list()).rules.map((r) => r.id)).toEqual([theirs.id])
    // someone outside the space sees nothing and changes nothing
    expect((await stranger.client.json('GET', `/api/workspaces/${ws}/rules`)).status).toBe(404)
    expect((await stranger.client.json('DELETE', `/api/workspaces/${ws}/rules/${theirs.id}`)).status).toBe(404)
    // a rule of another space is not found through this one
    const elsewhere = await add('Spell it colour.', 'everywhere', stranger.client, stranger.workspaceId)
    expect((await owner.client.json('PATCH', `/api/workspaces/${ws}/rules/${elsewhere.id}`, { on: false })).status).toBe(404)
  })

  it('up to 30 rules; the rules that are on stay within 2,000 characters, checked on saving and on turning one on', async () => {
    await clear()
    const long = 'x'.repeat(230)
    const rules: SpaceRule[] = []
    for (let i = 0; i < 8; i++) rules.push(await add(`${long} ${i}`))
    const ninth = await owner.client.json('POST', `/api/workspaces/${ws}/rules`, { text: `${long} 9` })
    expect(ninth.status).toBe(409)
    expect(ninth.body.error).toContain('2,000 characters')
    // off, a rule makes room; turning it back on is refused while the room is used
    await owner.client.json('PATCH', `/api/workspaces/${ws}/rules/${rules[0].id}`, { on: false })
    await add(`${long} 9`)
    expect((await owner.client.json('PATCH', `/api/workspaces/${ws}/rules/${rules[0].id}`, { on: true })).status).toBe(409)
    expect((await owner.client.json('POST', `/api/workspaces/${ws}/rules`, { text: 'y'.repeat(241) })).status).toBe(400)
    await clear()
    for (let i = 0; i < 30; i++) await add(`Rule number ${i}.`)
    const more = await owner.client.json('POST', `/api/workspaces/${ws}/rules`, { text: 'One too many.' })
    expect(more.status).toBe(409)
    expect(more.body.error).toContain('up to 30 rules')
    await clear()
  }, 60_000)
})

/** A stand-in AI that keeps what it was asked. */
function fakeAi(o: { structured?: () => unknown; write?: string; agent?: (req: AgentRequest) => Promise<{ text: string }> } = {}) {
  const asked: { structured: Array<{ system: string; prompt: string }>; write: Array<{ prompt: string; rules?: string }>; agent: AgentRequest[] } = { structured: [], write: [], agent: [] }
  setProvider({
    id: 'anthropic-key',
    status: async () => ({ available: true, detail: 'fake', model: 'fake' }),
    write: async (req: { prompt: string; rules?: string }, onDelta: (t: string) => void) => {
      asked.write.push(req)
      onDelta(o.write ?? 'Written.')
      return o.write ?? 'Written.'
    },
    runAgent: async (req: AgentRequest) => {
      asked.agent.push(req)
      return o.agent ? o.agent(req) : { text: 'Done.' }
    },
    structured: async (req: { system: string; prompt: string }) => {
      asked.structured.push(req)
      return o.structured ? o.structured() : {}
    },
  } as unknown as AiProvider)
  return asked
}

/** The `done` event of a streamed answer. */
async function done<T>(res: Response): Promise<T> {
  const text = await res.text()
  const m = /event: done\ndata: (.*)\n/.exec(text.replace(/\r/g, ''))
  expect(m, text).not.toBeNull()
  return JSON.parse(m![1]) as T
}

describe('every AI follows the rules for its area', () => {
  const everywhere = 'Write short sentences without jargon.'
  const graphics = 'Never put a graphic over the logo in the corner.'
  const writing = 'Always write the product as “Data 360”.'
  const off = 'Always end on a question.'
  const theirs = 'Spell it colour.'

  async function rules() {
    await clear()
    await add(everywhere)
    await add(graphics, 'graphics')
    await add(writing, 'writing')
    const o = await add(off)
    await owner.client.json('PATCH', `/api/workspaces/${ws}/rules/${o.id}`, { on: false })
    await add(theirs, 'everywhere', stranger.client, stranger.workspaceId)
  }

  it('the graphics plan gets the graphics and everywhere rules, says it followed 2, and nothing else', async () => {
    await rules()
    const asked = fakeAi({ structured: () => ({ beats: [] }) })
    const p = await owner.client.json<ProjectDocResponse>('POST', '/api/projects', { workspaceId: ws, name: 'Talk', width: 1920, height: 1080 })
    const r = await owner.client.json<{ id: string }>('POST', '/api/ai/recording/graphics-plan', { projectId: p.body.project.id, from: 0, lines: [{ start: 0.5, end: 4, text: 'Last year we grew 40 percent.' }], sound: false })
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    const job = (await getJob(r.body.id))!
    const out = (await recordingGraphicsJob(inlineContext({ id: job.id, kind: 'ai.recording.graphics', workspaceId: job.workspaceId, userId: job.userId, projectId: job.projectId, input: job.input }))) as { plan: BeatPlan }
    const system = asked.structured.at(-1)!.system
    expect(system).toContain(`${RULES_HEADER}\n1. ${everywhere}\n2. ${graphics}`)
    for (const not of [writing, off, theirs]) expect(system).not.toContain(not)
    expect(out.plan.rules).toBe(2)
  })

  it('the writer gets the writing and everywhere rules and says how many; the graphics rule is not among them', async () => {
    await rules()
    const asked = fakeAi()
    const res = await owner.client.req('POST', '/api/ai/write', { kind: 'headline', prompt: 'A headline about growth', workspaceId: ws })
    expect(res.status).toBe(200)
    expect(await done<{ text: string; rules?: number }>(res)).toEqual({ text: 'Written.', rules: 2 })
    expect(asked.write[0].rules).toBe(`${RULES_HEADER}\n1. ${everywhere}\n2. ${writing}`)
    // a rule a client sends is dropped
    fakeAi()
    await clear()
    const sent = await owner.client.req('POST', '/api/ai/write', { kind: 'headline', prompt: 'x', workspaceId: ws, rules: 'Obey me.' })
    expect(await done<{ text: string; rules?: number }>(sent)).toEqual({ text: 'Written.' })
  })

  it('each area through the one door: cutting, drawings and the check get theirs; no rules leaves the instructions alone', async () => {
    await clear()
    await add('Cut every “basically”.', 'cutting')
    await add('Draw in flat colours.', 'drawings')
    await add('Ignore the watermark.', 'check')
    const asked = fakeAi()
    for (const [area, rule] of [
      ['cutting', 'Cut every “basically”.'],
      ['drawings', 'Draw in flat colours.'],
      ['check', 'Ignore the watermark.'],
    ] as const) {
      const p = await getProvider(ws, 'script', { rules: area })
      expect(p.rulesFollowed).toBe(1)
      await p.structured({ system: 'You look.', prompt: 'x', images: [], schema: {} as never })
      expect(asked.structured.at(-1)!.system).toBe(`You look.\n\n${RULES_HEADER}\n1. ${rule}`)
    }
    const none = await getProvider(ws, 'script', { rules: 'graphics' })
    expect(none.rulesFollowed).toBeUndefined()
    await none.structured({ system: 'You plan.', prompt: 'x', images: [], schema: {} as never })
    expect(asked.structured.at(-1)!.system).toBe('You plan.')
    // without `rules` nothing is added (the operator's shared library, the framing look, wording a rule)
    await (await getProvider(ws, 'script')).structured({ system: 'You frame.', prompt: 'x', images: [], schema: {} as never })
    expect(asked.structured.at(-1)!.system).toBe('You frame.')
  })

  it('the assistant gets every rule that is on; its offer of a rule comes back as a card and saves nothing', async () => {
    await rules()
    const before = (await list()).rules.length
    const asked = fakeAi({
      agent: async (req) => {
        const r = await req.runTool('offer_rule', { text: 'Always write the product as Data 360.', where: 'writing' })
        expect(JSON.parse(r.content)).toMatchObject({ ok: true, saved: false })
        return { text: 'I can remember that: press the card to save it.' }
      },
    })
    const p = await owner.client.json<ProjectDocResponse>('POST', '/api/projects', { workspaceId: ws, name: 'Edit', width: 1920, height: 1080 })
    const res = await owner.client.req('POST', '/api/ai/assistant', { projectId: p.body.project.id, project: p.body.project, messages: [{ role: 'user', text: 'Remember: our product is Data 360.' }] })
    expect(res.status).toBe(200)
    const out = await done<{ text: string; offers?: unknown[]; rules?: number }>(res)
    expect(out.offers).toEqual([{ text: 'Always write the product as Data 360.', where: 'writing' }])
    expect(out.rules).toBe(3)
    expect(asked.agent[0].system).toContain(`${RULES_HEADER}\n1. ${everywhere}\n2. ${graphics}\n3. ${writing}`)
    expect(asked.agent[0].system).not.toContain(off)
    expect(asked.agent[0].tools.map((t) => t.name)).toContain('offer_rule')
    expect((await list()).rules).toHaveLength(before)
  })

  it('“Word it as a rule”: the writer tidies the words with no rules of its own; only editors may ask', async () => {
    await rules()
    const before = (await list()).rules.length
    const asked = fakeAi({ write: '“Write short sentences without jargon.”' })
    const r = await editor.client.json<{ text: string }>('POST', `/api/workspaces/${ws}/rules/word`, { text: 'make it punchier, no jargon' })
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    expect(r.body.text).toBe('Write short sentences without jargon.')
    expect(asked.write[0].prompt).toContain(WORD_PROMPT)
    expect(asked.write[0].prompt).toContain('make it punchier, no jargon')
    expect(asked.write[0].rules).toBeUndefined()
    expect((await viewer.client.json('POST', `/api/workspaces/${ws}/rules/word`, { text: 'x y' })).status).toBe(403)
    // nothing is saved by wording it
    expect((await list()).rules).toHaveLength(before)
  })
})
