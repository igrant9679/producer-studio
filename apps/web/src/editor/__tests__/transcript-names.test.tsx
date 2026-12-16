// Names spelled right (roadmap step 22) in the transcript panel: Correct writes the words as they should be, in the
// transcript and its captions, and offers to add the name to the space's list; Names shows what may be one of the
// space's names, changes only what is ticked, and doesn't offer again what was set aside.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { addAsset, addItem, createProject, createVideoItem, generateCaptions, type Asset, type CaptionItem, type Project, type SpaceName, type Transcript } from '@producer/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSpaceNames } from '../../lib/namesApi'
import { useSession } from '../../lib/session'
import { TranscriptPanel } from '../panels/TranscriptPanel'
import { useEditor } from '../store'

const S = () => useEditor.getState()

const transcript: Transcript = {
  language: 'en',
  engine: 'test',
  segments: [
    { start: 0, end: 2, text: 'We asked chat GTP today', words: [{ w: 'We', start: 0.1, end: 0.3 }, { w: 'asked', start: 0.4, end: 0.7 }, { w: 'chat', start: 0.8, end: 1.0 }, { w: 'GTP', start: 1.05, end: 1.3 }, { w: 'today', start: 1.4, end: 1.8 }] },
    { start: 2, end: 4, text: 'and Kirshbaum agreed.', words: [{ w: 'and', start: 2.1, end: 2.3 }, { w: 'Kirshbaum', start: 2.4, end: 3.0 }, { w: 'agreed.', start: 3.1, end: 3.6 }] },
    { start: 4, end: 5, text: 'What a tragedy.', words: [{ w: 'What', start: 4.1, end: 4.3 }, { w: 'a', start: 4.35, end: 4.4 }, { w: 'tragedy.', start: 4.45, end: 4.9 }] },
  ],
}
const asset: Asset = { id: 'as1', kind: 'video', name: 'talk.mp4', src: '/api/media/as1/source', duration: 5, width: 1920, height: 1080, hasAudio: true, transcript }

function project(): Project {
  let p = createProject({ id: 'p1' })
  p = addAsset(p, asset)
  return generateCaptions(addItem(p, createVideoItem(p.assets.as1, 0)))
}

const word = (w: string) => screen.getAllByText(w).find((el) => el.classList.contains('w'))!
const captionText = () => S().project.tracks.filter((t) => t.kind === 'caption').flatMap((t) => t.items as CaptionItem[]).map((c) => c.text).join(' ')
const words = () => S().project.assets.as1.transcript!.segments.flatMap((s) => s.words.map((w) => w.w)).join(' ')

let names: SpaceName[] = []
let posted: unknown[] = []
const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { 'content-type': 'application/json' } })

beforeEach(() => {
  names = []
  posted = []
  useSpaceNames.setState({ ws: undefined, list: undefined, loading: false, error: undefined })
  useSession.setState({ workspaces: [{ id: 'w1', name: 'Mine', role: 'editor', personal: false, memberCount: 2 }] } as never)
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    const u = String(url)
    if (u.endsWith('/workspaces/w1/names') && (!init?.method || init.method === 'GET')) return json({ names, canEdit: true })
    if (u.endsWith('/workspaces/w1/names') && init?.method === 'POST') {
      const body = JSON.parse(String(init.body))
      posted.push(body)
      return json({ name: { id: 'n9', right: body.right, heardAs: body.heardAs, createdBy: 'u', createdAt: 1, updatedAt: 1 }, added: true })
    }
    if (u.includes('/assets/as1')) return json({ id: 'as1' })
    return json({})
  })
  S().load({ project: project(), version: 1, projectId: 'p1', demo: false, workspaceId: 'w1' })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('Correct', { timeout: 40_000 }, () => {
  it('writes the selected word as it should be, in the transcript and its captions, and adds it to the names heard as it was', async () => {
    render(<TranscriptPanel />)
    await waitFor(() => expect(useSpaceNames.getState().list).toBeTruthy())
    fireEvent.mouseDown(word('Kirshbaum'))
    fireEvent.click(screen.getByRole('button', { name: /Correct/ }))
    const input = screen.getByLabelText(/Correct “Kirshbaum” to/) as HTMLInputElement
    expect(input.value).toBe('Kirshbaum')
    fireEvent.change(input, { target: { value: 'Kirschbaum' } })
    expect(screen.getByText(/Add “Kirschbaum” to this space’s names, heard as “Kirshbaum”/)).toBeTruthy()
    await act(async () => {
      fireEvent.submit(input.form!)
    })
    expect(words()).toBe('We asked chat GTP today and Kirschbaum agreed. What a tragedy.')
    expect(captionText()).toContain('and Kirschbaum agreed.')
    expect(S().history.past.at(-1)?.label).toBe('Correct words')
    await waitFor(() => expect(posted).toEqual([{ right: 'Kirschbaum', heardAs: ['Kirshbaum'] }]))
    expect(useSpaceNames.getState().list?.names.map((n) => n.right)).toEqual(['Kirschbaum'])
  })

  it('a viewer can’t correct', async () => {
    useSession.setState({ workspaces: [{ id: 'w1', name: 'Mine', role: 'viewer', personal: false, memberCount: 2 }] } as never)
    render(<TranscriptPanel />)
    fireEvent.mouseDown(word('Kirshbaum'))
    expect(screen.queryByRole('button', { name: /Correct/ })).toBeNull()
  })
})

describe('Names', { timeout: 40_000 }, () => {
  it('shows what may be the space’s names with the words around them; changes only what is ticked', async () => {
    names = [
      { id: 'n1', right: 'ChatGPT', heardAs: ['chat GTP', 'tragedy'], createdBy: 'u', createdAt: 1, updatedAt: 1 },
      { id: 'n2', right: 'Kirschbaum', heardAs: [], createdBy: 'u', createdAt: 1, updatedAt: 1 },
    ]
    render(<TranscriptPanel />)
    // the sound-alike waits for the everyday words to load
    const button = await screen.findByRole('button', { name: 'Names (3)' }, { timeout: 15_000 })
    fireEvent.click(button)
    const listed = screen.getByRole('checkbox', { name: 'Change “chat GTP” to ChatGPT' }) as HTMLInputElement
    const sound = screen.getByRole('checkbox', { name: 'Change “Kirshbaum” to Kirschbaum' }) as HTMLInputElement
    const everyday = screen.getByRole('checkbox', { name: 'Change “tragedy” to ChatGPT' }) as HTMLInputElement
    // what can only be the name: ticked; a sound-alike or an everyday word: the person listens and decides
    expect(listed.checked).toBe(true)
    expect(sound.checked).toBe(false)
    expect(everyday.checked).toBe(false)
    expect(screen.getByText(/an everyday word too: listen first/)).toBeTruthy()
    expect(screen.getByText(/We asked/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Change 1/ }))
    expect(words()).toBe('We asked ChatGPT today and Kirshbaum agreed. What a tragedy.')
    expect(captionText()).toContain('ChatGPT')
    expect(S().history.past.at(-1)?.label).toBe('Spell names right')
    // set aside: not offered again
    for (const b of screen.getAllByRole('button', { name: 'Not this' })) fireEvent.click(b)
    expect(S().project.assets.as1.transcript!.notNames).toHaveLength(2)
    expect(screen.queryByRole('button', { name: /Names \(/ })).toBeNull()
  })
})
