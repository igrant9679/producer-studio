// Edit my recording, part 1c: the look a space last chose for its recordings is remembered for next time, for that
// space only, and only a look that exists can be saved.
import { beforeAll, describe, expect, it } from 'vitest'
import { getSpaceSettings } from '../services/settings'
import { type Client, setup, signup } from './helpers'

let client: Client
let other: Client
let workspaceId = ''
let otherWorkspaceId = ''

beforeAll(async () => {
  const t = await setup()
  const u = await signup(t.app, 'Look')
  client = u.client
  workspaceId = u.workspaceId
  const o = await signup(t.app, 'Someone else')
  other = o.client
  otherWorkspaceId = o.workspaceId
})

const look = (c: Client, ws: string) => c.json<{ look: string | null }>('GET', `/api/ai/recording/look?workspaceId=${ws}`)

describe('the space’s recording look', () => {
  it('none at first; a saved look comes back, can be changed and cleared, and sits in the space’s settings', async () => {
    expect((await look(client, workspaceId)).body).toEqual({ look: null })
    const put = await client.json('PUT', '/api/ai/recording/look', { workspaceId, look: 'soft-skin' })
    expect(put.status, JSON.stringify(put.body)).toBe(200)
    expect((await look(client, workspaceId)).body).toEqual({ look: 'soft-skin' })
    expect((await getSpaceSettings(workspaceId)).recordingLook).toBe('soft-skin')
    await client.json('PUT', '/api/ai/recording/look', { workspaceId, look: 'noir' })
    expect((await look(client, workspaceId)).body).toEqual({ look: 'noir' })
    await client.json('PUT', '/api/ai/recording/look', { workspaceId, look: null })
    expect((await look(client, workspaceId)).body).toEqual({ look: null })
    expect('recordingLook' in (await getSpaceSettings(workspaceId))).toBe(false)
  })

  it('only a filter that exists; only members of the space (others are told it isn’t there)', async () => {
    expect((await client.json('PUT', '/api/ai/recording/look', { workspaceId, look: 'made-up' })).status).toBe(400)
    await client.json('PUT', '/api/ai/recording/look', { workspaceId, look: 'warm-gold' })
    expect((await look(other, workspaceId)).status).toBe(404)
    expect((await other.json('PUT', '/api/ai/recording/look', { workspaceId, look: 'noir' })).status).toBe(404)
    // the other space has its own (none)
    expect((await look(other, otherWorkspaceId)).body).toEqual({ look: null })
    expect((await look(client, workspaceId)).body).toEqual({ look: 'warm-gold' })
  })
})
