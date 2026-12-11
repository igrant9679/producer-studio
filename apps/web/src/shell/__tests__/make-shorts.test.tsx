// Make shorts from a recording (roadmap step 7, part 7a): the window runs the job on the recording, lists the AI's
// moments to tick, rename and nudge, plays each one, warns when two overlap, and makes a 9:16 project for each ticked
// moment from the recording with its transcript. With no moments it says why and offers to try again.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { SHORT_SIZE, captionTracks, checkMoments, shortLines, type Asset, type AssetRecord, type Job, type Project, type ShortsPlan, type Transcript, type TranscriptWord } from '@producer/core'
import { StrictMode } from 'react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../../lib/api'
import { useSession } from '../../lib/session'
import { MakeShortsHost, MakeShortsModal, openMakeShorts, useMakeShorts } from '../MakeShorts'

/** `n` distinct sentences of ten words, 0.6 s apart (about 4.1 s a line). */
function talk(n: number): Transcript {
  const words: TranscriptWord[] = []
  let t = 0.5
  for (let s = 0; s < n; s++) {
    for (let k = 0; k < 10; k++) {
      words.push({ w: k === 9 ? `end${s}.` : `s${s}w${k}`, start: Math.round(t * 1000) / 1000, end: Math.round((t + 0.3) * 1000) / 1000 })
      t += 0.35
    }
    t += 0.6
  }
  return { language: 'en', engine: 'test', segments: [{ start: words[0].start, end: words[words.length - 1].end, text: '', words }] }
}
const transcript = talk(40)
const lines = shortLines(transcript)
const asset: Asset = { id: 'rec', kind: 'video', name: 'my talk.mp4', src: '/talk.mp4', duration: 170, width: 1920, height: 1080, hasAudio: true, transcript }
const record = (a: Asset = asset): AssetRecord => ({ asset: a, workspaceId: 'w1', status: 'ready', origin: 'upload', createdAt: 1 }) as AssetRecord
const twoMoments = (): ShortsPlan => ({
  assetId: 'rec',
  lines,
  decidedBy: 'ai',
  rules: 2,
  moments: checkMoments(lines, [
    { fromLine: 4, toLine: 9, title: 'The big mistake', hook: 'Everyone gets this wrong', why: 'a mistake and its fix' },
    { fromLine: 10, toLine: 15, title: 'The number', hook: 'Ninety percent fail here', why: 'a number that surprises' },
  ]),
})

function mockAll(plan: ShortsPlan) {
  const start = vi.spyOn(api, 'recordingShorts').mockResolvedValue({ id: 'j1', status: 'queued', progress: 0, message: 'Queued' } as never)
  vi.spyOn(api, 'job').mockImplementation(async (id: string) => ({ id, status: 'done', progress: 1, result: { plan } }) as unknown as Job as never)
  vi.spyOn(api, 'asset').mockResolvedValue(record() as never)
  let n = 0
  const create = vi.spyOn(api, 'createProject').mockImplementation(async (b) => ({ summary: { id: `p${++n}`, name: b.name } }) as never)
  return { start, create }
}

function show(node: React.ReactNode) {
  // in StrictMode, as the app runs in development: the window mounts, unmounts and mounts again
  return render(
    <StrictMode>
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route path="/" element={node} />
          <Route path="/edit/:id" element={<p>Editor open</p>} />
        </Routes>
      </MemoryRouter>
    </StrictMode>,
  )
}

beforeEach(() => {
  useSession.setState({ status: 'ready', user: undefined, workspaces: [], workspaceId: 'w1' } as never)
  useMakeShorts.setState({ assetId: null })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('Make shorts from a recording', () => {
  it('opened on a recording, lists the AI’s moments with their times, words and why', async () => {
    const { start } = mockAll(twoMoments())
    show(<MakeShortsHost />)
    act(() => openMakeShorts('rec'))
    expect(await screen.findByRole('heading', { name: '2 moments for shorts' })).toBeTruthy()
    expect(start).toHaveBeenCalledWith('rec')
    const list = screen.getByRole('list', { name: 'Moments' })
    const [one, two] = within(list).getAllByRole('listitem')
    expect((within(one).getByLabelText('Title') as HTMLInputElement).value).toBe('The big mistake')
    expect((within(one).getByLabelText('Hook') as HTMLInputElement).value).toBe('Everyone gets this wrong')
    expect(one.textContent).toContain('a mistake and its fix')
    expect(one.textContent).toContain('0:17–0:41 · 24 s')
    expect(within(one).getByText('What is said').closest('details')!.textContent).toContain('s4w0')
    expect((within(two).getByLabelText('Hook') as HTMLInputElement).value).toBe('Ninety percent fail here')
    expect(screen.getByText('Your AI followed your space’s 2 rules for cutting.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Make 2 shorts' })).toBeTruthy()
  })

  it('makes a 9:16 project for each ticked moment, with the edited title, nudged edges and the choices made', async () => {
    const { create } = mockAll(twoMoments())
    show(<MakeShortsModal assetId="rec" onClose={() => undefined} />)
    const list = await screen.findByRole('list', { name: 'Moments' })
    const [one, two] = within(list).getAllByRole('listitem')
    fireEvent.click(within(two).getByRole('checkbox', { name: 'Make a short of moment 2' }))
    expect(screen.getByRole('button', { name: 'Make 1 short' })).toBeTruthy()
    fireEvent.change(within(one).getByLabelText('Title'), { target: { value: 'Stop doing this' } })
    fireEvent.click(within(one).getByRole('button', { name: 'End moment 1 a line later' }))
    expect(one.textContent).toContain(`0:17–0:${Math.round(lines[10].end)}`)
    fireEvent.click(screen.getByRole('checkbox', { name: /Captions, word by word/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Make 1 short' }))
    expect(await screen.findByRole('heading', { name: '1 short is ready to edit' })).toBeTruthy()
    expect(create).toHaveBeenCalledTimes(1)
    const body = create.mock.calls[0][0]
    expect(body).toMatchObject({ workspaceId: 'w1', name: 'Stop doing this', width: SHORT_SIZE.width, height: SHORT_SIZE.height })
    const p = body.project as Project
    expect([p.width, p.height]).toEqual([1080, 1920])
    expect(p.assets.rec.transcript).toBeTruthy()
    const main = p.tracks.find((t) => t.main)!
    expect(main.items[0]).toMatchObject({ assetId: 'rec', fit: 'cover' })
    // the nudged end: the last piece plays up to line 10's end
    const last = main.items[main.items.length - 1] as { in: number; duration: number }
    expect(last.in + last.duration).toBeGreaterThan(lines[9].end)
    expect(captionTracks(p)).toHaveLength(0)
    expect(p.tracks.flatMap((t) => t.items).some((i) => i.type === 'text' && i.text === 'Everyone gets this wrong')).toBe(true)
    // open it
    fireEvent.click(screen.getByRole('button', { name: 'Open' }))
    expect(await screen.findByText('Editor open')).toBeTruthy()
  })

  it('warns when a nudged moment overlaps another, and a nudge that would break a moment is off', async () => {
    mockAll(twoMoments())
    show(<MakeShortsModal assetId="rec" onClose={() => undefined} />)
    const list = await screen.findByRole('list', { name: 'Moments' })
    const [, two] = within(list).getAllByRole('listitem')
    expect(screen.queryByText('Overlaps another short')).toBeNull()
    fireEvent.click(within(two).getByRole('button', { name: 'Start moment 2 a line earlier' }))
    expect(within(two).getByText('Overlaps another short')).toBeTruthy()
    // unticking the other clears the warning
    fireEvent.click(screen.getByRole('checkbox', { name: 'Make a short of moment 1' }))
    expect(screen.queryByText('Overlaps another short')).toBeNull()
    // a moment of two lines can't lose another
    const tiny = { ...twoMoments(), moments: [{ ...twoMoments().moments[0], fromLine: 4, toLine: 5, start: lines[4].start, end: lines[5].end }] }
    cleanup()
    mockAll(tiny)
    show(<MakeShortsModal assetId="rec" onClose={() => undefined} />)
    const row = (await screen.findByRole('list', { name: 'Moments' })).querySelector('li')!
    expect((within(row).getByRole('button', { name: 'End moment 1 a line earlier' }) as HTMLButtonElement).disabled).toBe(true)
    expect((within(row).getByRole('button', { name: 'Start moment 1 a line earlier' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('plays a moment from its start and stops at its end', async () => {
    mockAll(twoMoments())
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
    const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
    show(<MakeShortsModal assetId="rec" onClose={() => undefined} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Play moment 2' }))
    const video = screen.getByLabelText('The recording') as HTMLVideoElement
    expect(video.getAttribute('src')).toBe('/api/media/rec/proxy')
    expect(video.currentTime).toBeCloseTo(lines[10].start, 2)
    expect(play).toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Pause moment 2' })).toBeTruthy()
    Object.defineProperty(video, 'currentTime', { value: lines[15].end + 0.1, configurable: true })
    fireEvent.timeUpdate(video)
    expect(pause).toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Play moment 2' })).toBeTruthy()
  })

  it('with no moments says why and offers to try again', async () => {
    const { start } = mockAll({ assetId: 'rec', lines, moments: [], decidedBy: 'none', note: 'Picking the moments needs your AI, and it isn’t available (No AI key is set). Settings → AI.' })
    show(<MakeShortsModal assetId="rec" onClose={() => undefined} />)
    expect(await screen.findByRole('heading', { name: 'No moments for shorts' })).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toMatch(/No AI key is set/)
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(start).toHaveBeenCalledTimes(2))
  })

  it('reports a short that couldn’t be made and keeps the ones that were', async () => {
    const { create } = mockAll(twoMoments())
    create.mockImplementationOnce(async () => {
      throw new Error('This space has reached its project limit')
    })
    show(<MakeShortsModal assetId="rec" onClose={() => undefined} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Make 2 shorts' }))
    expect(await screen.findByRole('heading', { name: '1 short is ready to edit' })).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toContain('The big mistake: This space has reached its project limit')
    expect(screen.getByText('The number')).toBeTruthy()
  })
})
