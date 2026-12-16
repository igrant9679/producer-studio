// Names spelled right (roadmap step 22): a space's names. Who may add, change and delete one; adding a name that is
// already there adds what it is heard as to it; what can't be saved; another space never sees them; and every AI that
// writes words gets the spellings (never what they are heard as), while the AI that cuts doesn't.
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { SpaceName, SpaceNamesList } from '@producer/core'
import { RULES_HEADER } from '@producer/core'
import { type AiProvider, getProvider, setProvider } from '../ai/provider'
import { type Client, setup, signup } from './helpers'

let owner: { client: Client; workspaceId: string }
let editor: { client: Client }
let viewer: { client: Client }
let stranger: { client: Client; workspaceId: string }
let ws = ''

beforeAll(async () => {
  const t = await setup()
  owner = await signup(t.app, 'Owner')
  ws = owner.workspaceId
  for (const [role, name] of [['editor', 'Editor'], ['viewer', 'Viewer']] as const) {
    const m = await signup(t.app, name)
    const inv = await owner.client.json('POST', `/api/workspaces/${ws}/invites`, { email: m.email, role })
    await m.client.json('POST', `/api/invites/${inv.body.inviteUrl.split('/invite/')[1]}/accept`)
    if (role === 'editor') editor = m
    else viewer = m
  }
  stranger = await signup(t.app, 'Stranger')
})

afterEach(() => setProvider(undefined))

const base = (id = ws) => `/api/workspaces/${id}/names`
const list = async (c = owner.client, id = ws) => (await c.json<SpaceNamesList>('GET', base(id))).body
async function clear() {
  for (const n of (await list()).names) await owner.client.json('DELETE', `${base()}/${n.id}`)
}

describe('the space’s names', () => {
  it('an editor adds one, a viewer reads them, a stranger sees nothing', async () => {
    await clear()
    const r = await editor.client.json<{ name: SpaceName; added: boolean }>('POST', base(), { right: '  ChatGPT ', heardAs: ['tragedy', 'chat GTP', 'Tragedy', 'chat gpt'] })
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    // tidied, one of each by letters, never the name itself spelled another way
    expect(r.body).toMatchObject({ added: true, name: { right: 'ChatGPT', heardAs: ['tragedy', 'chat GTP'], createdByName: 'Editor' } })
    const seen = await list(viewer.client)
    expect(seen.canEdit).toBe(false)
    expect(seen.names.map((n) => n.right)).toEqual(['ChatGPT'])
    expect((await viewer.client.json('POST', base(), { right: 'Claude' })).status).toBe(403)
    expect((await stranger.client.json('GET', base())).status).toBe(404)
    expect((await list(stranger.client, stranger.workspaceId)).names).toEqual([])
    expect((await list()).canEdit).toBe(true)
  })

  it('the same name again adds what it is heard as to it, keeping the spelling given now', async () => {
    await clear()
    const first = (await owner.client.json<{ name: SpaceName }>('POST', base(), { right: 'Moghbeli', heardAs: ['Mogbeli'] })).body.name
    const again = await editor.client.json<{ name: SpaceName; added: boolean }>('POST', base(), { right: 'moghbeli', heardAs: ['Mog Belly'] })
    expect(again.body).toMatchObject({ added: false, name: { id: first.id, right: 'moghbeli', heardAs: ['Mogbeli', 'Mog Belly'] } })
    expect((await list()).names).toHaveLength(1)
  })

  it('any editor changes or deletes any name; a spelling already on the list is refused', async () => {
    await clear()
    const a = (await owner.client.json<{ name: SpaceName }>('POST', base(), { right: 'Kirschbaum' })).body.name
    await owner.client.json('POST', base(), { right: 'Leepson' })
    const changed = await editor.client.json<{ name: SpaceName }>('PATCH', `${base()}/${a.id}`, { heardAs: ['Kirshbaum', 'Kirsch bomb'] })
    expect(changed.body.name.heardAs).toEqual(['Kirshbaum', 'Kirsch bomb'])
    const clash = await editor.client.json<{ error: string }>('PATCH', `${base()}/${a.id}`, { right: 'LEEPSON' })
    expect(clash.status).toBe(409)
    expect(clash.body.error).toContain('Leepson')
    expect((await viewer.client.json('DELETE', `${base()}/${a.id}`)).status).toBe(403)
    expect((await editor.client.json('DELETE', `${base()}/${a.id}`)).status).toBe(200)
    expect((await owner.client.json('DELETE', `${base()}/${a.id}`)).status).toBe(404)
    expect((await list()).names.map((n) => n.right)).toEqual(['Leepson'])
  })

  it('refuses what can’t be a name, and is listed in alphabetical order', async () => {
    await clear()
    expect((await owner.client.json('POST', base(), { right: 'x' })).status).toBe(400)
    expect((await owner.client.json('POST', base(), { right: '!!' })).status).toBe(400)
    expect((await owner.client.json('POST', base(), { right: 'Claude', heardAs: Array.from({ length: 13 }, (_, i) => `cloud ${i}`) })).status).toBe(400)
    for (const right of ['zapier', 'Anthropic', 'Claude']) await owner.client.json('POST', base(), { right })
    expect((await list()).names.map((n) => n.right)).toEqual(['Anthropic', 'Claude', 'zapier'])
    // another space can't change this one's
    const id = (await list()).names[0].id
    expect((await stranger.client.json('PATCH', `${base(stranger.workspaceId)}/${id}`, { right: 'Other' })).status).toBe(404)
  })
})

describe('the AI is given the spellings', () => {
  function fakeAi() {
    const asked: string[] = []
    setProvider({
      id: 'anthropic-key',
      status: async () => ({ available: true, detail: 'fake', model: 'fake' }),
      structured: async (req: { system: string }) => (asked.push(req.system), {}),
    } as unknown as AiProvider)
    return asked
  }

  it('every area that writes words gets them after the rules, never what they are heard as; cutting does not', async () => {
    await clear()
    await owner.client.json('POST', base(), { right: 'ChatGPT', heardAs: ['tragedy'] })
    await owner.client.json('POST', base(), { right: 'Producer Studio' })
    const asked = fakeAi()
    const line = 'This space’s names, products and words, spelled exactly like this wherever you write them: ChatGPT; Producer Studio.'.replace('’', "'")
    for (const area of ['writing', 'graphics', 'posts', 'check', 'all'] as const) {
      const p = await getProvider(ws, 'script', { rules: area })
      // names are no rule: nothing says a rule was followed
      expect(p.rulesFollowed).toBeUndefined()
      await p.structured({ system: 'You write.', prompt: 'x', images: [], schema: {} as never })
      expect(asked.at(-1)).toBe(`You write.\n\n${line}`)
      expect(asked.at(-1)).not.toContain('tragedy')
    }
    await (await getProvider(ws, 'script', { rules: 'cutting' })).structured({ system: 'You cut.', prompt: 'x', images: [], schema: {} as never })
    expect(asked.at(-1)).toBe('You cut.')
    // with a rule, the names come after it
    const rule = await owner.client.json<{ rule: { id: string } }>('POST', `/api/workspaces/${ws}/rules`, { text: 'Write short sentences.', where: 'everywhere' })
    const p = await getProvider(ws, 'script', { rules: 'writing' })
    expect(p.rulesFollowed).toBe(1)
    await p.structured({ system: 'You write.', prompt: 'x', images: [], schema: {} as never })
    expect(asked.at(-1)).toBe(`You write.\n\n${RULES_HEADER}\n1. Write short sentences.\n\n${line}`)
    await owner.client.json('DELETE', `/api/workspaces/${ws}/rules/${rule.body.rule.id}`)
    // another space's AI never sees them
    await (await getProvider(stranger.workspaceId, 'script', { rules: 'writing' })).structured({ system: 'You write.', prompt: 'x', images: [], schema: {} as never })
    expect(asked.at(-1)).toBe('You write.')
  })
})
