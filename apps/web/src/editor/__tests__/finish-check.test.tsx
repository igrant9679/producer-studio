// "A finish check" (roadmap step 3, part 3a): the dialog lists the timeline's findings at once and the file's when
// the server's check comes back, in time order; Show me folds it into the top bar with the editor at that second;
// the ticked fixes go on as one undo step and their findings go away; Export again makes the same export, with the
// loudness set when that was ticked, and checks it when it's done.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { addAsset, addItem, createCaptionItem, createProject, createTextItem, createTrack, createVideoItem, type Asset, type FinishCheckResult, type Job, type LookResult, type Project } from '@producer/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../../lib/api'
import { useSession } from '../../lib/session'
import { useToasts } from '../../lib/toast'
import { systemApi } from '../../shell/system'
import * as exportJobs from '../exportJobs'
import { FinishCheckButton, FinishCheckHost, closeFinishCheck, openFinishCheck, useFinishCheck, usableScriptAi } from '../FinishCheck'
import * as persistence from '../persistence'
import { useEditor } from '../store'

const S = () => useEditor.getState()

/** Two clips with a two-frame gap between them, and a caption up for 0.3 s. */
function project(): Project {
  const a: Asset = { id: 'a', kind: 'video', name: 'one.mp4', src: '/a.mp4', duration: 60, width: 1920, height: 1080, hasAudio: false }
  const b: Asset = { id: 'b', kind: 'video', name: 'two.mp4', src: '/b.mp4', duration: 60, width: 1920, height: 1080, hasAudio: false }
  const p = addAsset(addAsset(createProject({ id: 'p1' }), a), b)
  const clips = createTrack('video', { id: 'clips', name: 'Clips' })
  clips.items = [createVideoItem(a, 0, { id: 'A', duration: 5 }), createVideoItem(b, 5 + 2 / 30, { id: 'B', duration: 5 })]
  p.tracks.push(clips)
  const cap = createTrack('caption', { id: 'cap' })
  cap.items = [{ ...createCaptionItem(8, 0.3, 'Too quick'), id: 'C' }]
  p.tracks.push(cap)
  return p
}

const RESULT: FinishCheckResult = {
  exportId: 'ex1',
  request: { resolution: '1080p', fps: 30, quality: 'standard', format: 'mp4', name: 'My video' },
  findings: [
    { id: 'clipping:file:', kind: 'clipping', from: 'file', what: 'The sound reaches full scale and clips: its loudest moments crackle.', sure: 'fault', reexport: { loudness: 'youtube' } },
    { id: 'black:A:2', kind: 'black', from: 'file', t: 2, until: 2.4, what: 'The picture goes black for 0.40 s in the export, where “one.mp4” should show.', sure: 'fault', itemIds: ['A'], reexport: {} },
  ],
  framing: {},
  changedSince: false,
  notes: [],
  checkedAt: 1,
}

beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined)
  localStorage.clear()
  useSession.setState({ status: 'ready', user: undefined, workspaces: [], workspaceId: undefined } as never)
  useToasts.setState({ toasts: [] })
  S().load({ project: project(), version: 1, projectId: 'p1', demo: false, workspaceId: 'w1' })
})
afterEach(() => {
  act(() => closeFinishCheck())
  cleanup()
  vi.restoreAllMocks()
})

function mockCheck(result: FinishCheckResult = RESULT) {
  const call = vi.spyOn(api, 'checkExport').mockResolvedValue({ id: 'jc', status: 'queued', progress: 0, message: 'Queued' } as Job as never)
  vi.spyOn(api, 'job').mockResolvedValue({ id: 'jc', status: 'done', progress: 1, result } as unknown as Job as never)
  return call
}

describe('the finish check', () => {
  it('lists the timeline’s findings and the file’s in time order, and fixes the ticked ones as one undo step', async () => {
    const call = mockCheck()
    render(<FinishCheckHost />)
    await act(() => openFinishCheck({ export: { exportId: 'ex1', name: 'My video', url: '/api/media/x/source' } }))
    expect(call).toHaveBeenCalledWith('ex1')
    const dialog = await screen.findByRole('dialog', { name: 'Finish check' })
    await within(dialog).findByText('4 things to look at, 3 with a fix.')
    within(dialog).getByText(/^Checked/)
    // the file has its own findings, so it isn't called fine
    expect(within(dialog).queryByText(/The file itself is fine/)).toBeNull()
    const rows = within(within(dialog).getByRole('list', { name: 'What to look at' })).getAllByRole('listitem')
    // in time order: the black second (2 s), the gap (5 s), the caption (8 s), then the whole file's sound
    expect(rows.map((r) => r.textContent)).toEqual([expect.stringMatching(/^0:02.*black/), expect.stringMatching(/^0:05.*flash of black/), expect.stringMatching(/^0:08.*Too quick/), expect.stringMatching(/^all.*clips/)])
    // tick the gap and the caption, and fix them together
    fireEvent.click(within(rows[1]).getByRole('checkbox'))
    fireEvent.click(within(rows[2]).getByRole('checkbox'))
    const before = S().project
    fireEvent.click(within(dialog).getByRole('button', { name: 'Fix the ticked 2' }))
    expect(S().project).not.toBe(before)
    await within(dialog).findByText('2 things to look at, 1 with a fix.')
    act(() => S().undo())
    expect(S().project.tracks.find((t) => t.id === 'clips')!.items).toEqual(before.tracks.find((t) => t.id === 'clips')!.items)
    await within(dialog).findByText('4 things to look at, 3 with a fix.')
  })

  it('Show me folds the check into the top bar with the editor at that second and the clip selected', async () => {
    mockCheck()
    render(
      <>
        <FinishCheckButton />
        <FinishCheckHost />
      </>,
    )
    await act(() => openFinishCheck({ export: { exportId: 'ex1', name: 'My video', url: '/x' } }))
    const dialog = await screen.findByRole('dialog', { name: 'Finish check' })
    await within(dialog).findByText(/4 things to look at/)
    fireEvent.click(within(dialog).getAllByRole('button', { name: 'Show me' })[0])
    expect(screen.queryByRole('dialog', { name: 'Finish check' })).toBeNull()
    expect(S().playhead).toBe(2)
    expect(S().selection).toEqual(['A'])
    fireEvent.click(screen.getByRole('button', { name: 'Finish check' }))
    await screen.findByRole('dialog', { name: 'Finish check' })
  })

  it('Export again makes the same export with the loudness set when that was ticked, and checks it when done', async () => {
    mockCheck()
    vi.spyOn(persistence, 'saveForExport').mockResolvedValue(null)
    const start = vi.spyOn(exportJobs, 'startExport').mockResolvedValue({ id: 'je' } as never)
    render(<FinishCheckHost />)
    await act(() => openFinishCheck({ export: { exportId: 'ex1', name: 'My video', url: '/x' } }))
    const dialog = await screen.findByRole('dialog', { name: 'Finish check' })
    await within(dialog).findByText(/4 things to look at/)
    const rows = within(within(dialog).getByRole('list', { name: 'What to look at' })).getAllByRole('listitem')
    fireEvent.click(within(rows[3]).getByRole('checkbox'))
    await act(async () => fireEvent.click(within(dialog).getByRole('button', { name: 'Export again, loudness set' })))
    expect(start).toHaveBeenCalledWith('p1', { ...RESULT.request, loudness: 'youtube' }, { check: true })
    expect(useFinishCheck.getState().open).toBe(false)
  })

  it('a clean file with findings on the timeline says the file itself is fine', async () => {
    mockCheck({ ...RESULT, findings: [] })
    render(<FinishCheckHost />)
    await act(() => openFinishCheck({ export: { exportId: 'ex1', name: 'My video', url: '/x' } }))
    const dialog = await screen.findByRole('dialog', { name: 'Finish check' })
    await within(dialog).findByText(/The file itself is fine/)
    within(dialog).getByText('2 things to look at, 2 with a fix.')
  })

  it('the timeline alone, before any export: no file check, and says so', async () => {
    const call = mockCheck()
    render(<FinishCheckHost />)
    await act(() => openFinishCheck())
    const dialog = await screen.findByRole('dialog', { name: 'Finish check' })
    within(dialog).getByText(/Export it to check the file too/)
    within(dialog).getByText('2 things to look at, 2 with a fix.')
    expect(call).not.toHaveBeenCalled()
  })

  it('a clipped join can be heard, given room in one undo step, and is gone from the list once it has it', async () => {
    const p = project()
    const said = { language: 'en', engine: 'whisper.cpp', sounds: [], segments: [{ start: 1, end: 20, text: 'Max is here', words: [{ w: 'Max', start: 1, end: 1.6 }, { w: 'here', start: 6, end: 6.5 }] }] }
    const main = p.tracks.find((t) => t.main)!
    const talk: Asset = { id: 'talk', kind: 'video', name: 'talk.mp4', src: '/t.mp4', duration: 30, width: 1920, height: 1080, hasAudio: true, transcript: said }
    p.assets.talk = talk
    main.items = [createVideoItem(talk, 0, { id: 'M1', in: 0, duration: 1.7 }), createVideoItem(talk, 1.7, { id: 'M2', in: 5, duration: 3 })]
    act(() => S().load({ project: p, version: 1, projectId: 'p1', demo: false, workspaceId: 'w1' }))
    mockCheck({
      ...RESULT,
      joins: 2,
      findings: [{ id: 'join-clipped:M1-end:1.7', kind: 'join-clipped', from: 'file', t: 1.7, what: '“Max” sounds clipped: the cut comes before it has ended.', sure: 'check', itemIds: ['M1'], join: { itemId: 'M1', side: 'end', src: 1.7, word: 'Max' }, fix: { label: 'Give “Max” 0.15 s more room', ops: [{ type: 'room', itemId: 'M1', edge: 'end', by: 0.15 }] } }],
    })
    let el: HTMLMediaElement | undefined
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
      el = this
      return Promise.resolve()
    })
    render(<FinishCheckHost />)
    await act(() => openFinishCheck({ export: { exportId: 'ex1', name: 'My video', url: '/api/media/x/source' } }))
    const dialog = await screen.findByRole('dialog', { name: 'Finish check' })
    const row = (await within(dialog).findByText(/“Max” sounds clipped/)).closest('li')!
    // a second and a half of the finished video before the join, and after it
    fireEvent.click(within(row).getByRole('button', { name: 'Play' }))
    expect(play).toHaveBeenCalledTimes(1)
    expect(el!.currentTime).toBeCloseTo(0.2, 2)
    el!.currentTime = 2
    act(() => void el!.dispatchEvent(new Event('timeupdate')))
    within(row).getByRole('button', { name: 'Stop' })
    el!.currentTime = 3.25
    act(() => void el!.dispatchEvent(new Event('timeupdate')))
    within(row).getByRole('button', { name: 'Play' })
    fireEvent.click(within(row).getByRole('checkbox'))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Fix the ticked one' }))
    expect(S().project.tracks.find((t) => t.main)!.items.map((i) => i.duration)).toEqual([1.85, 3])
    await waitFor(() => expect(within(dialog).queryByText(/“Max” sounds clipped/)).toBeNull())
    act(() => S().undo())
    await within(dialog).findByText(/“Max” sounds clipped/)
  })

  it('says so when the join can’t be played', async () => {
    mockCheck({ ...RESULT, findings: [{ id: 'join-clipped:A-end:5', kind: 'join-clipped', from: 'file', t: 5, what: '“Max” sounds clipped.', sure: 'check', itemIds: ['A'], join: { itemId: 'A', side: 'end', src: 5, word: 'Max' } }] })
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockRejectedValue(new Error('no'))
    render(<FinishCheckHost />)
    await act(() => openFinishCheck({ export: { exportId: 'ex1', name: 'My video', url: '/x' } }))
    const dialog = await screen.findByRole('dialog', { name: 'Finish check' })
    await act(async () => fireEvent.click(await within(dialog).findByRole('button', { name: 'Play' })))
    await within(dialog).findByText(/couldn’t be played here/)
  })

  describe('the AI’s look (part 3b)', () => {
    const LOOK: LookResult = {
      exportId: 'ex1',
      findings: [{ id: 'look-spelling:T:3', kind: 'look-spelling', from: 'look', t: 3, what: 'The title says “Retreival”.', sure: 'fault', itemIds: ['T'], fix: { label: 'Change “Retreival” to “Retrieval”', ops: [{ type: 'text', itemId: 'T', text: 'Retrieval' }] } }],
      frames: 9,
      sheets: 1,
      every: 2,
      checkedAt: 1,
    }
    /** The project with a title "Retreival" from 2 to 6 s. */
    const titled = () => S().load({ project: addItem(project(), createTextItem(2, 'heading', { id: 'T', duration: 4, text: 'Retreival' })), version: 1, projectId: 'p1', demo: false, workspaceId: 'w1' })
    const ai = (script: { provider: string; model?: string }) => vi.spyOn(systemApi, 'aiSettings').mockResolvedValue({ effective: { script } } as never)
    function mockBoth(look: LookResult | Error = LOOK) {
      vi.spyOn(api, 'checkExport').mockResolvedValue({ id: 'jc', status: 'queued', progress: 0 } as Job as never)
      const asked = vi.spyOn(api, 'lookExport').mockResolvedValue({ id: 'jl', status: 'queued', progress: 0 } as Job as never)
      vi.spyOn(api, 'job').mockImplementation(async (id: string) => {
        if (id === 'jc') return { id, status: 'done', progress: 1, result: { ...RESULT, findings: [] } } as never
        if (look instanceof Error) return { id, status: 'error', progress: 1, error: look.message, message: look.message } as never
        return { id, status: 'done', progress: 1, result: look } as never
      })
      return asked
    }

    it('shows its price first; what the AI saw joins the list, and its spelling fix goes on and comes off with Undo', async () => {
      titled()
      ai({ provider: 'anthropic-key', model: 'claude-opus-5-5' })
      const asked = mockBoth()
      render(<FinishCheckHost />)
      await act(() => openFinishCheck({ export: { exportId: 'ex1', name: 'My video', url: '/x' } }))
      const dialog = await screen.findByRole('dialog', { name: 'Finish check' })
      await within(dialog).findByText(/^roughly \$0\.\d\d\. It looks for text you can’t read/)
      expect(asked).not.toHaveBeenCalled()
      await act(async () => fireEvent.click(within(dialog).getByRole('button', { name: 'Have the AI look at the frames' })))
      expect(asked).toHaveBeenCalledWith('ex1')
      await within(dialog).findByText('The AI looked at 9 frames: 1 thing below.')
      const row = within(within(dialog).getByRole('list', { name: 'What to look at' })).getAllByRole('listitem').find((r) => r.textContent?.includes('Retreival'))!
      within(row).getByText('The AI saw')
      within(row).getByText('Fix: Change “Retreival” to “Retrieval”.')
      fireEvent.click(within(row).getByRole('checkbox'))
      fireEvent.click(within(dialog).getByRole('button', { name: 'Fix the ticked one' }))
      expect((S().project.tracks.flatMap((t) => t.items).find((i) => i.id === 'T') as { text: string }).text).toBe('Retrieval')
      await waitFor(() => expect(within(dialog).queryByText('The title says “Retreival”.')).toBeNull())
      act(() => S().undo())
      await within(dialog).findByText('The title says “Retreival”.')
    })

    it('the server’s own AI named but without a key is no AI; the shared OpenRouter key counts only when it is set', () => {
      const off = { id: 'anthropic-api' as const, available: false, detail: '' }
      expect(usableScriptAi({ effective: { script: { provider: 'anthropic-api', model: 'claude-opus-5' } } as never, builtin: off })).toEqual({ provider: 'none' })
      expect(usableScriptAi({ effective: { script: { provider: 'anthropic-api', model: 'claude-opus-5' } } as never, builtin: { ...off, available: true } })).toEqual({ provider: 'anthropic-api', model: 'claude-opus-5' })
      expect(usableScriptAi({ effective: { script: { provider: 'openrouter-api', model: 'x' } } as never, builtin: off })).toEqual({ provider: 'none' })
      expect(usableScriptAi({ effective: { script: { provider: 'openrouter-api', model: 'x' } } as never, builtin: off, openrouterShared: { available: true, detail: '', model: 'x' } }).provider).toBe('openrouter-api')
      expect(usableScriptAi({ effective: { script: { provider: 'anthropic-key', model: 'claude-opus-5-5' } } as never, builtin: off }).provider).toBe('anthropic-key')
    })

    it('without an AI, it says how to have one; on the person’s own Claude plan, it says so', async () => {
      ai({ provider: 'none' })
      mockBoth()
      render(<FinishCheckHost />)
      await act(() => openFinishCheck({ export: { exportId: 'ex1', name: 'My video', url: '/x' } }))
      const dialog = await screen.findByRole('dialog', { name: 'Finish check' })
      await within(dialog).findByText(/Set up an AI in Settings → AI to have it look at the frames too/)
      expect(within(dialog).queryByRole('button', { name: 'Have the AI look at the frames' })).toBeNull()
      act(() => closeFinishCheck())
      cleanup()
      ai({ provider: 'claude-cli', model: 'claude-opus-5-5' })
      render(<FinishCheckHost />)
      await act(() => openFinishCheck({ export: { exportId: 'ex1', name: 'My video', url: '/x' } }))
      await within(await screen.findByRole('dialog', { name: 'Finish check' })).findByText(/^on your own Claude plan\. /)
    })

    it('the AI failing says so plainly, and it can be asked again', async () => {
      ai({ provider: 'anthropic-key', model: 'claude-opus-5-5' })
      mockBoth(new Error('The AI is busy'))
      render(<FinishCheckHost />)
      await act(() => openFinishCheck({ export: { exportId: 'ex1', name: 'My video', url: '/x' } }))
      const dialog = await screen.findByRole('dialog', { name: 'Finish check' })
      await act(async () => fireEvent.click(await within(dialog).findByRole('button', { name: 'Have the AI look at the frames' })))
      await within(dialog).findByRole('alert')
      expect(within(dialog).getByRole('alert').textContent).toMatch(/^The AI couldn’t look: .*The other checks are complete\.$/)
      within(dialog).getByRole('button', { name: 'Ask the AI again' })
    })

    it('the timeline alone, before any export: no AI look offered', async () => {
      ai({ provider: 'anthropic-key', model: 'claude-opus-5-5' })
      render(<FinishCheckHost />)
      await act(() => openFinishCheck())
      const dialog = await screen.findByRole('dialog', { name: 'Finish check' })
      expect(within(dialog).queryByRole('button', { name: 'Have the AI look at the frames' })).toBeNull()
    })
  })
})
