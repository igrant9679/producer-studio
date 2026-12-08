// "Memory", part 4c: rules suggested from corrections. A correction typed again on something else, or a kind of
// graphic turned off in three videos, comes back as a suggestion; viewers keep none and are offered none; "Not now"
// and a rule saved from it stop it for good; one space's corrections never reach another's; the last 300 are kept;
// deleting the space deletes them.
import { beforeAll, describe, expect, it } from 'vitest'
import { CORRECTIONS_MAX, type RuleSuggestion, type SpaceRule } from '@producer/core'
import { eq } from 'drizzle-orm'
import { ctx } from '../context'
import { spaceCorrections } from '../db/schema'
import { purgeWorkspace } from '../routes/workspaces'
import { addCorrection, listCorrections } from '../services/spaceCorrections'
import { type Client, setup, signup } from './helpers'

type Person = { client: Client; userId: string; workspaceId: string; email: string }
let owner: Person
let editor: Person
let viewer: Person
let stranger: Person
let ws = ''

async function person(app: Parameters<typeof signup>[0], name: string): Promise<Person> {
  const u = await signup(app, name)
  const userId = (await u.client.json<{ user: { id: string } }>('GET', '/api/auth/me')).body.user.id
  return { ...u, userId }
}

beforeAll(async () => {
  const t = await setup()
  owner = await person(t.app, 'Owner')
  ws = owner.workspaceId
  for (const [role, name] of [['editor', 'Editor'], ['viewer', 'Viewer']] as const) {
    const m = await person(t.app, name)
    const inv = await owner.client.json('POST', `/api/workspaces/${ws}/invites`, { email: m.email, role })
    await m.client.json('POST', `/api/invites/${inv.body.inviteUrl.split('/invite/')[1]}/accept`)
    if (role === 'editor') editor = m
    else viewer = m
  }
  stranger = await person(t.app, 'Stranger')
})

type Correct = { kept: number; suggestion?: RuleSuggestion }
const correct = (body: object, c = owner.client, id = ws) => c.json<Correct>('POST', `/api/workspaces/${id}/rules/corrections`, body)
const note = (text: string, occasion: string, c = owner.client, extra: object = {}) => correct({ kind: 'note', text, occasion, from: { source: 'rewrite', projectName: occasion.split('|')[0] }, ...extra }, c)
const suggestions = async (c = owner.client, id = ws) => (await c.json<{ suggestions: RuleSuggestion[] }>('GET', `/api/workspaces/${id}/rules/suggestions`)).body.suggestions
const clear = () => ctx().db.delete(spaceCorrections).where(eq(spaceCorrections.workspaceId, ws))

describe('corrections kept, rules suggested', () => {
  it('a note typed again on another scene is suggested where it was made; again on the same scene is not', async () => {
    await clear()
    const first = await note('Make it shorter please', 'Launch|s1', editor.client)
    expect(first.status).toBe(200)
    expect(first.body).toEqual({ kept: 1 })
    expect((await note('shorter', 'Launch|s1', editor.client)).body.suggestion).toBeUndefined()
    const again = await note('Shorter!', 'Launch|s2', editor.client)
    expect(again.body.suggestion).toMatchObject({ kind: 'note', text: 'Shorter!', where: 'writing', times: 2, projects: ['Launch'] })
    expect(again.body.suggestion!.ids).toHaveLength(3)
    // the rules page lists it too; a viewer is offered none and can keep none
    expect((await suggestions()).map((s) => s.text)).toEqual(['Shorter!'])
    // a correction that belongs to no suggestion answers with none, though one is waiting
    expect((await note('end with a call to action', 'Other|s1', editor.client)).body.suggestion).toBeUndefined()
    expect(await suggestions(viewer.client)).toEqual([])
    expect((await note('shorter', 'Other|s1', viewer.client)).status).toBe(403)
    // another space's people can't keep one here, nor read these
    expect((await correct({ kind: 'note', text: 'shorter', occasion: 'x' }, stranger.client)).status).toBe(404)
    expect((await stranger.client.json('GET', `/api/workspaces/${ws}/rules/suggestions`)).status).toBe(404)
    expect(await suggestions(stranger.client, stranger.workspaceId)).toEqual([])
  })

  it('“Not now” puts it aside for good, even when it comes back again', async () => {
    await clear()
    await note('no jargon', 'A|s1')
    const s = (await note('No jargon, please', 'B|s1')).body.suggestion!
    expect(s).toBeTruthy()
    // another space putting these ids aside (in its own space) puts nothing aside here
    expect((await stranger.client.json('POST', `/api/workspaces/${stranger.workspaceId}/rules/suggestions/dismiss`, { ids: s.ids })).status).toBe(200)
    expect((await suggestions()).map((x) => x.id)).toEqual([s.id])
    expect((await viewer.client.json('POST', `/api/workspaces/${ws}/rules/suggestions/dismiss`, { ids: s.ids })).status).toBe(403)
    expect((await owner.client.json('POST', `/api/workspaces/${ws}/rules/suggestions/dismiss`, { ids: s.ids })).status).toBe(200)
    expect(await suggestions()).toEqual([])
    expect((await note('no jargon at all', 'C|s1')).body.suggestion).toBeUndefined()
  })

  it('a rule saved from a suggestion puts it aside, and says where it came from', async () => {
    await clear()
    await note('Always say Data 360, never D360', 'A|s1')
    const s = (await note('say Data 360 not D360', 'B|s2')).body.suggestion!
    const r = await owner.client.json<{ rule: SpaceRule }>('POST', `/api/workspaces/${ws}/rules`, { text: 'Always write the product as “Data 360”.', where: s.where, from: { source: 'suggestion', projectName: 'A' }, corrections: s.ids })
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    expect(r.body.rule.from).toEqual({ source: 'suggestion', projectName: 'A' })
    expect(await suggestions()).toEqual([])
    expect((await note('Data 360 never D360', 'C|s1')).body.suggestion).toBeUndefined()
    await owner.client.json('DELETE', `/api/workspaces/${ws}/rules/${r.body.rule.id}`)
    // with the rule gone, the corrections stay put aside
    expect(await suggestions()).toEqual([])
  })

  it('a kind of graphic turned off in three videos is suggested as a graphics rule', async () => {
    await clear()
    const off = (projectId: string, graphics: string[]) => correct({ kind: 'graphic-off', graphics, occasion: projectId, from: { projectId, projectName: `Video ${projectId}` } }, editor.client)
    expect((await off('p1', ['list', 'term'])).body).toEqual({ kept: 2 })
    expect((await off('p2', ['list'])).body.suggestion).toBeUndefined()
    expect((await off('p2', ['list'])).body.suggestion).toBeUndefined()
    const s = (await off('p3', ['list', 'stat'])).body.suggestion
    expect(s).toMatchObject({ kind: 'graphic-off', graphic: 'list', where: 'graphics', times: 3, text: 'Don’t put list cards over the footage.', projects: ['Video p3', 'Video p2', 'Video p1'] })
    expect((await correct({ kind: 'graphic-off', graphics: ['sparkles'], occasion: 'p4' })).status).toBe(400)
  })

  it('keeps the space’s last 300, and deleting the space deletes them', async () => {
    const t = await setup()
    const solo = await person(t.app, 'Solo')
    for (let i = 0; i < CORRECTIONS_MAX + 5; i++) await addCorrection(solo.workspaceId, { id: `cr_t${i}`, kind: 'note', text: `note ${i}`, where: 'writing', occasion: `o${i}`, dismissed: false, createdBy: solo.userId, createdAt: 1_000_000 + i })
    const kept = await listCorrections(solo.workspaceId)
    expect(kept).toHaveLength(CORRECTIONS_MAX)
    // let go, not just left unread
    expect(await ctx().db.select().from(spaceCorrections).where(eq(spaceCorrections.workspaceId, solo.workspaceId))).toHaveLength(CORRECTIONS_MAX)
    expect(kept.at(-1)!.id).toBe('cr_t5')
    await purgeWorkspace(solo.workspaceId)
    expect(await ctx().db.select().from(spaceCorrections).where(eq(spaceCorrections.workspaceId, solo.workspaceId))).toEqual([])
  })
})
