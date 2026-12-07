// "A finish check" (roadmap step 3, part 3a): the dialog lists the timeline's findings at once and the file's when
// the server's check comes back, in time order; Show me folds it into the top bar with the editor at that second;
// the ticked fixes go on as one undo step and their findings go away; Export again makes the same export, with the
// loudness set when that was ticked, and checks it when it's done.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { addAsset, createCaptionItem, createProject, createTrack, createVideoItem, type Asset, type FinishCheckResult, type Job, type Project } from '@producer/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../../lib/api'
import { useSession } from '../../lib/session'
import { useToasts } from '../../lib/toast'
import * as exportJobs from '../exportJobs'
import { FinishCheckButton, FinishCheckHost, closeFinishCheck, openFinishCheck, useFinishCheck } from '../FinishCheck'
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
})
