// Make shorts from a recording (roadmap step 7, part 7a): the window runs the job on the recording, lists the AI's
// moments to tick, rename and nudge, plays each one, warns when two overlap, and makes a 9:16 project for each ticked
// moment from the recording with its transcript. With no moments it says why and offers to try again.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { type ConversationInfo, SHORT_SIZE, captionTracks, checkMoments, cleanLines, shortLines, type PersonSample, type Asset, type AssetRecord, type Job, type Project, type ShortsPlan, type Transcript, type TranscriptWord } from '@producer/core'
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
  learned: 3,
  checked: { fixed: [{ id: 'm4-9', part: 'title', wrong: 'only' }] },
  moments: checkMoments(lines, [
    { fromLine: 4, toLine: 9, title: 'The big mistake', hook: 'Everyone gets this wrong', why: 'a mistake and its fix' },
    { fromLine: 10, toLine: 15, title: 'The number', hook: 'Ninety percent fail here', why: 'a number that surprises' },
  ]),
})

/** The person over the whole recording: at 0.3 of the width, stepping over to 0.7 at 25 s. */
const walkingSamples = (): PersonSample[] => Array.from({ length: 341 }, (_, i) => ({ t: i / 2, head: { x: i / 2 < 25 ? 0.3 : 0.7, y: 0.3 } }))

function mockAll(plan: ShortsPlan, follow: { available: boolean; why?: string } = { available: true }, track: 'ok' | 'fail' = 'ok') {
  const start = vi.spyOn(api, 'recordingShorts').mockResolvedValue({ id: 'j1', status: 'queued', progress: 0, message: 'Queued' } as never)
  vi.spyOn(api, 'job').mockImplementation(async (id: string) =>
    (id === 'j2'
      ? track === 'ok'
        ? { id, status: 'done', progress: 1, result: { samples: walkingSamples(), step: 0.5 } }
        : { id, status: 'error', progress: 0.4, error: 'The server ran out of room.' }
      : { id, status: 'done', progress: 1, result: { plan } }) as unknown as Job as never,
  )
  vi.spyOn(api, 'asset').mockResolvedValue(record() as never)
  vi.spyOn(api, 'smartTools').mockResolvedValue({ follow, why: {} } as never)
  vi.spyOn(api, 'conversation').mockResolvedValue({ conversation: null })
  vi.spyOn(api, 'exportRoom').mockResolvedValue({ waiting: 0, limit: 10, minutesUsed: 0, minutesLimit: 0 })
  const trackPerson = vi.spyOn(api, 'trackPerson').mockResolvedValue({ id: 'j2', status: 'queued', progress: 0 } as never)
  let n = 0
  const create = vi.spyOn(api, 'createProject').mockImplementation(async (b) => ({ summary: { id: `p${++n}`, name: b.name } }) as never)
  return { start, create, trackPerson }
}

const videoItems = (p: Project) => p.tracks.flatMap((t) => t.items).filter((i) => i.type === 'video') as Array<{ keyframes?: { x?: Array<{ t: number; value: number }> }; transform: { x: number } }>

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
  useMakeShorts.setState({ assetId: null, cutaways: undefined })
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
    expect(screen.getByText('Your AI checked the titles and hooks against what is said and put 1 right.')).toBeTruthy()
    expect(screen.getByText(/It was told how 3 earlier videos of yours did well/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Make 2 shorts' })).toBeTruthy()
  })

  it('a moment that may not give what its title promises says why and isn’t ticked', async () => {
    const plan = twoMoments()
    mockAll({ ...plan, moments: [plan.moments[0], { ...plan.moments[1], weak: 'The fix is never said.' }] })
    show(<MakeShortsModal assetId="rec" onClose={() => undefined} />)
    expect(await screen.findByText(/The fix is never said\./)).toBeTruthy()
    expect(screen.getByRole<HTMLInputElement>('checkbox', { name: 'Make a short of moment 1' }).checked).toBe(true)
    const weak = screen.getByRole<HTMLInputElement>('checkbox', { name: 'Make a short of moment 2' })
    expect(weak.checked).toBe(false)
    fireEvent.click(weak)
    expect(screen.getByRole('button', { name: 'Make 2 shorts' })).toBeTruthy()
  })

  it('a moment with a line said twice shows the short’s own words and seconds, or all of it when nothing is cut', async () => {
    const words = transcript.segments[0].words.map((w, i, all) => (i >= 60 && i < 70 ? { ...w, w: all[i - 10].w } : w))
    const twice: Transcript = { ...transcript, segments: [{ ...transcript.segments[0], words }] }
    const clean = cleanLines(twice)
    const moments = checkMoments(clean, [{ fromLine: 3, toLine: 8, title: 'Said twice', hook: 'h', why: 'w' }])
    mockAll({ assetId: 'rec', lines: clean, decidedBy: 'ai', moments })
    vi.spyOn(api, 'asset').mockResolvedValue(record({ ...asset, transcript: twice }) as never)
    show(<MakeShortsModal assetId="rec" onClose={() => undefined} />)
    const one = within(await screen.findByRole('list', { name: 'Moments' })).getAllByRole('listitem')[0]
    const m = moments[0]
    expect(Math.round(m.seconds!)).toBeLessThan(Math.round(m.end - m.start))
    expect(one.textContent).toContain(`· ${Math.round(m.seconds!)} s`)
    const said = () => within(one).getByText('What is said').closest('details')!.textContent!
    expect(said().match(/s5w0/g)).toHaveLength(1)
    fireEvent.click(screen.getByRole('checkbox', { name: 'Pauses, fillers and retakes cut' }))
    // the recording's own words come with its record, which may still be on its way
    await waitFor(() => expect(said().match(/s5w0/g)).toHaveLength(2))
    expect(one.textContent).toContain(`· ${Math.round(m.end - m.start)} s`)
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
    fireEvent.click(await screen.findByRole('checkbox', { name: 'The frame follows you when you move' }))
    fireEvent.click(screen.getByRole('button', { name: 'Make 1 short' }))
    expect(await screen.findByRole('heading', { name: '1 short is ready to edit' })).toBeTruthy()
    expect(create).toHaveBeenCalledTimes(1)
    expect(api.trackPerson).not.toHaveBeenCalled()
    expect(videoItems(create.mock.calls[0][0].project as Project).every((v) => !v.keyframes?.x)).toBe(true)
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

  const seat = (id: string, x: number) => ({ id, box: { x, y: 0.4, w: 0.08, h: 0.2 }, share: 1, at: 1 })
  const TALK: ConversationInfo = {
    conversation: {
      version: 1,
      named: true,
      people: [
        { id: 'p1', name: 'Sam', seconds: 90, sample: { start: 1, end: 4 }, seat: 's1' },
        { id: 'p2', name: 'Ada', seconds: 80, sample: { start: 26, end: 30 }, seat: 's2' },
      ],
      turns: [{ start: 0, end: 25, who: 0 }, { start: 25, end: 60, who: 1 }, { start: 60, end: 170, who: 0 }],
      seats: [seat('s1', 0.25), seat('s2', 0.75)],
    },
  }
  it('cuts to whoever is talking when the people in the recording are known, without looking for anybody', async () => {
    const { create, trackPerson } = mockAll(twoMoments(), { available: false })
    vi.mocked(api.conversation).mockResolvedValue(TALK)
    show(<MakeShortsModal assetId="rec" onClose={() => undefined} />)
    const box = (await screen.findByRole('checkbox', { name: 'The frame shows whoever is talking' })) as HTMLInputElement
    expect([box.checked, box.disabled]).toEqual([true, false])
    fireEvent.click(screen.getByRole('button', { name: 'Make 2 shorts' }))
    expect(await screen.findByRole('heading', { name: '2 shorts are ready to edit' })).toBeTruthy()
    expect(trackPerson).not.toHaveBeenCalled()
    const first = (create.mock.calls[0][0].project as Project).tracks.find((t) => t.main)!.items as Array<{ shot?: { label?: string } }>
    const shown = first.map((i) => i.shot?.label).filter((l, k, all) => l !== all[k - 1])
    expect(shown).toEqual(['Sam', 'Ada'])
  })

  it('counts a press made before it is known who speaks, and still cuts to whoever is talking', async () => {
    const { create, trackPerson } = mockAll(twoMoments(), { available: false })
    let tell!: (v: ConversationInfo) => void
    vi.mocked(api.conversation).mockReturnValue(new Promise((r) => (tell = r)))
    show(<MakeShortsModal assetId="rec" onClose={() => undefined} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Make 2 shorts' }))
    expect(create).not.toHaveBeenCalled()
    tell(TALK)
    expect(await screen.findByRole('heading', { name: '2 shorts are ready to edit' })).toBeTruthy()
    expect(trackPerson).not.toHaveBeenCalled()
    expect(JSON.stringify(create.mock.calls[0][0].project)).toContain('"label":"Sam"')
  })

  it('finds where the person is over the ticked moments first, and each short’s frame follows them', async () => {
    const { create, trackPerson } = mockAll(twoMoments())
    show(<MakeShortsModal assetId="rec" onClose={() => undefined} />)
    await screen.findByRole('list', { name: 'Moments' })
    const box = (await screen.findByRole('checkbox', { name: 'The frame follows you when you move' })) as HTMLInputElement
    expect(box.checked).toBe(true)
    expect(screen.getByText(/Finding where you are takes about 1 min on the server first/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Make 2 shorts' }))
    expect(await screen.findByRole('heading', { name: '2 shorts are ready to edit' })).toBeTruthy()
    const moments = twoMoments().moments
    expect(trackPerson).toHaveBeenCalledTimes(1)
    expect(trackPerson).toHaveBeenCalledWith('rec', moments.map((m) => ({ start: m.start, end: m.end })))
    // moment 1 (0:17–0:41) spans the step at 25 s: its frame starts left of the middle and pans right
    const one = videoItems(create.mock.calls[0][0].project as Project)
    const xs = one.flatMap((v) => v.keyframes?.x?.map((k) => k.value) ?? [v.transform.x])
    expect(xs[0]).toBeGreaterThan(100)
    expect(xs[xs.length - 1]).toBeLessThan(-100)
    // moment 2 (0:41–) is after the step: held still, to the right
    const two = videoItems(create.mock.calls[1][0].project as Project)
    expect(two.every((v) => !v.keyframes?.x && v.transform.x < -100)).toBe(true)
  })

  it('without the cut-out model on the server, says so and frames from the middle', async () => {
    const { create, trackPerson } = mockAll(twoMoments(), { available: false, why: 'The cut-out model isn’t on this server.' })
    show(<MakeShortsModal assetId="rec" onClose={() => undefined} />)
    await screen.findByRole('list', { name: 'Moments' })
    await waitFor(() => expect((screen.getByRole('checkbox', { name: 'The frame follows you when you move' }) as HTMLInputElement).disabled).toBe(true))
    expect((screen.getByRole('checkbox', { name: 'The frame follows you when you move' }) as HTMLInputElement).checked).toBe(false)
    expect(screen.getByText(/This server can’t find you in the picture \(The cut-out model isn’t on this server\)/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Make 2 shorts' }))
    expect(await screen.findByRole('heading', { name: '2 shorts are ready to edit' })).toBeTruthy()
    expect(trackPerson).not.toHaveBeenCalled()
    expect(videoItems(create.mock.calls[0][0].project as Project).every((v) => !v.keyframes?.x && v.transform.x === 0)).toBe(true)
  })

  it('when finding the person fails, still makes the shorts, from the middle, and says why', async () => {
    const { create } = mockAll(twoMoments(), { available: true }, 'fail')
    show(<MakeShortsModal assetId="rec" onClose={() => undefined} />)
    await screen.findByRole('list', { name: 'Moments' })
    fireEvent.click(screen.getByRole('button', { name: 'Make 2 shorts' }))
    expect(await screen.findByRole('heading', { name: '2 shorts are ready to edit' })).toBeTruthy()
    expect(create).toHaveBeenCalledTimes(2)
    expect(screen.getByRole('status').textContent).toBe('The shorts don’t follow you (The server ran out of room). They are framed from the middle; you can move the picture in each one.')
    expect(videoItems(create.mock.calls[0][0].project as Project).every((v) => !v.keyframes?.x)).toBe(true)
  })

  it('finds the person over the ticked moments only', async () => {
    const { trackPerson } = mockAll(twoMoments())
    show(<MakeShortsModal assetId="rec" onClose={() => undefined} />)
    const list = await screen.findByRole('list', { name: 'Moments' })
    fireEvent.click(within(list).getByRole('checkbox', { name: 'Make a short of moment 1' }))
    await screen.findByRole('checkbox', { name: 'The frame follows you when you move' })
    fireEvent.click(screen.getByRole('button', { name: 'Make 1 short' }))
    expect(await screen.findByRole('heading', { name: '1 short is ready to edit' })).toBeTruthy()
    const m = twoMoments().moments[1]
    expect(trackPerson).toHaveBeenCalledWith('rec', [{ start: m.start, end: m.end }])
  })

  it('punches in at the cuts smoothly by default, and None leaves every piece its size', async () => {
    const { create } = mockAll(twoMoments(), { available: false })
    show(<MakeShortsModal assetId="rec" onClose={() => undefined} />)
    await screen.findByRole('list', { name: 'Moments' })
    const zoom = screen.getByRole('combobox', { name: /Punch-in zooms/ }) as HTMLSelectElement
    expect(zoom.value).toBe('smooth')
    fireEvent.click(screen.getByRole('button', { name: 'Make 2 shorts' }))
    expect(await screen.findByRole('heading', { name: '2 shorts are ready to edit' })).toBeTruthy()
    const zoomed = videoItems(create.mock.calls[0][0].project as Project) as unknown as Array<{ transform: { scale: number } }>
    expect(zoomed.length).toBeGreaterThan(1)
    expect(zoomed[0].transform.scale).toBe(1)
    expect(zoomed[1].transform.scale).toBeGreaterThan(1)
    cleanup()
    create.mockClear()
    show(<MakeShortsModal assetId="rec" onClose={() => undefined} />)
    await screen.findByRole('list', { name: 'Moments' })
    fireEvent.change(screen.getByRole('combobox', { name: /Punch-in zooms/ }), { target: { value: 'none' } })
    fireEvent.click(screen.getByRole('button', { name: 'Make 2 shorts' }))
    expect(await screen.findByRole('heading', { name: '2 shorts are ready to edit' })).toBeTruthy()
    const plain = videoItems(create.mock.calls[0][0].project as Project) as unknown as Array<{ transform: { scale: number }; keyframes: { scale?: unknown } }>
    expect(plain.every((v) => v.transform.scale === 1 && !v.keyframes.scale)).toBe(true)
  })

  it('step 9c: opened from an edit with cutaways, keeps those inside each short (on to start), or none when unticked', async () => {
    const { create } = mockAll(twoMoments(), { available: false })
    const stock: Asset = { id: 'stock', kind: 'video', name: 'Cutaway', src: '/s.mp4', duration: 10, width: 1280, height: 720 }
    const moments = twoMoments().moments
    // one over the second moment's words; one before both
    const at = moments[1].start + 3
    act(() => openMakeShorts('rec', [{ asset: stock, at: 2, duration: 4, in: 0.5, name: 'Cutaway · early' }, { asset: stock, at, duration: 4, in: 0.5, name: 'Cutaway · fishing boats' }]))
    show(<MakeShortsHost />)
    await screen.findByRole('list', { name: 'Moments' })
    const box = screen.getByRole('checkbox', { name: 'The 2 cutaways from your edit, in the shorts they fall inside' }) as HTMLInputElement
    expect(box.checked).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Make 2 shorts' }))
    expect(await screen.findByRole('heading', { name: '2 shorts are ready to edit' })).toBeTruthy()
    const cuts = (k: number) => (create.mock.calls[k][0].project as Project).tracks.find((t) => t.name === 'Cutaways')?.items ?? []
    expect(cuts(0)).toEqual([])
    expect(cuts(1).map((i) => i.name)).toEqual(['Cutaway · fishing boats'])
    expect((create.mock.calls[1][0].project as Project).assets.stock).toBeTruthy()
    cleanup()
    create.mockClear()
    // unticked: none
    act(() => openMakeShorts('rec', [{ asset: stock, at, duration: 4, in: 0.5, name: 'Cutaway · fishing boats' }]))
    show(<MakeShortsHost />)
    await screen.findByRole('list', { name: 'Moments' })
    fireEvent.click(screen.getByRole('checkbox', { name: 'The cutaway from your edit, in the shorts it falls inside' }))
    fireEvent.click(screen.getByRole('button', { name: 'Make 2 shorts' }))
    expect(await screen.findByRole('heading', { name: '2 shorts are ready to edit' })).toBeTruthy()
    expect(cuts(1)).toEqual([])
  })

  it('step 9c: opened without cutaways (from the shell), offers none', async () => {
    mockAll(twoMoments(), { available: false })
    show(<MakeShortsModal assetId="rec" onClose={() => undefined} />)
    await screen.findByRole('list', { name: 'Moments' })
    expect(screen.queryByRole('checkbox', { name: /from your edit/ })).toBeNull()
  })
})
