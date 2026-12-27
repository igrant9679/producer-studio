// Export all (roadmap step 7, part 7d): every short exports through the export queue with the Shorts preset. As many
// start as the space has room for; a full queue holds the rest in this tab until one of them finishes (or, with none
// of ours running, until time has passed); a month with no minutes left refuses the rest by name; Don't start the rest
// stops the waiting ones; the finish check runs on each one when asked and counts what it found.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { addItem, checkProject, createProject, createTextItem, shortExportRequest, type Finding, type FinishCheckResult, type Job, type Project } from '@producer/core'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HttpError, api } from '../../lib/api'
import { useSession } from '../../lib/session'
import { useToasts } from '../../lib/toast'
import { ROOM_RETRY_MS, exportAll, exportAllSummary, stopExportAll, useExportAll } from '../exportAll'
import { MakeShortsModal } from '../MakeShorts'

const shorts = (n: number) => Array.from({ length: n }, (_, i) => ({ projectId: `p${i + 1}`, name: `Short ${i + 1}` }))
const full = () => new HttpError(429, { error: 'This space already has 10 exports, voiceovers or AI runs waiting. Let one finish, or cancel one from the jobs list.', code: 'quota' })
const noMinutes = () => new HttpError(429, { error: 'This space has used this month’s 60 minutes of processing. It starts again in 3 hours.', code: 'quota' })
const result = (id: string) => ({ exportId: `ex_${id}`, url: `/files/${id}.mp4`, sizeBytes: 1000, duration: 30 })

/** Exports that finish when `release(id)` is called (or at once with `instant`); the check finds `found[id]`. */
function server(o: { instant?: boolean; found?: Record<string, Finding[]> } = {}) {
  const finished = new Set<string>()
  let n = 0
  const exportProject = vi.spyOn(api, 'exportProject').mockImplementation(async (projectId: string) => ({ id: `job_${projectId}_${++n}`, status: 'queued', progress: 0 }) as never)
  vi.spyOn(api, 'job').mockImplementation(async (id: string) => {
    if (id.startsWith('check_')) {
      const exportId = id.slice('check_'.length)
      const r: FinishCheckResult = { exportId, request: shortExportRequest('x'), findings: o.found?.[exportId] ?? [], framing: {}, changedSince: false, notes: [], checkedAt: 1 }
      return { id, status: 'done', progress: 1, result: r } as unknown as Job as never
    }
    const projectId = id.split('_')[1]
    return (o.instant || finished.has(projectId) ? { id, status: 'done', progress: 1, result: result(projectId) } : { id, status: 'running', progress: 0.5 }) as unknown as Job as never
  })
  const checkExport = vi.spyOn(api, 'checkExport').mockImplementation(async (exportId: string) => ({ id: `check_${exportId}`, status: 'queued', progress: 0 }) as never)
  return { exportProject, checkExport, release: (projectId: string) => finished.add(projectId) }
}

const states = () => useExportAll.getState().items.map((x) => x.state)

beforeEach(() => {
  useExportAll.setState({ run: 0, running: false, check: false, posts: false, items: [] })
  useToasts.setState({ toasts: [] } as never)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('Export all (part 7d)', () => {
  it('exports every short with the Shorts preset, named after it, and says when they are all done', async () => {
    const { exportProject } = server({ instant: true })
    await exportAll(shorts(3), { check: false })
    expect(exportProject.mock.calls).toEqual([1, 2, 3].map((i) => [`p${i}`, shortExportRequest(`Short ${i}`)]))
    expect(states()).toEqual(['done', 'done', 'done'])
    expect(useExportAll.getState().items[1].result).toEqual(result('p2'))
    expect(useExportAll.getState().running).toBe(false)
    expect(useToasts.getState().toasts.map((t) => t.text)).toContain('All 3 shorts exported.')
  })

  it('a full queue holds the rest until one of ours finishes, then starts the next', async () => {
    const s = server()
    let room = 1
    s.exportProject.mockImplementation(async (projectId: string) => {
      if (room <= 0) throw full()
      room--
      return { id: `job_${projectId}_1`, status: 'queued', progress: 0 } as never
    })
    const done = exportAll(shorts(2), { check: false })
    await waitFor(() => expect(states()).toEqual(['exporting', 'waiting']))
    // the second was refused for room and is still waiting, not failed
    expect(s.exportProject).toHaveBeenCalledTimes(2)
    room = 1
    s.release('p1')
    await waitFor(() => expect(states()).toEqual(['done', 'exporting']), { timeout: 4000 })
    s.release('p2')
    await done
    expect(states()).toEqual(['done', 'done'])
  })

  it('with the queue full of work this tab didn’t start, asks again after a while', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    const s = server({ instant: true })
    s.exportProject.mockRejectedValueOnce(full())
    const done = exportAll(shorts(1), { check: false })
    await vi.advanceTimersByTimeAsync(10)
    expect(states()).toEqual(['waiting'])
    expect(s.exportProject).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(ROOM_RETRY_MS)
    await done
    expect(s.exportProject).toHaveBeenCalledTimes(2)
    expect(states()).toEqual(['done'])
  })

  it('once the month’s minutes are used, the rest are refused with the reason; any other refusal is that short’s alone', async () => {
    const s = server({ instant: true })
    s.exportProject
      .mockImplementationOnce(async () => {
        throw new HttpError(400, { error: 'The project is empty — add something to the timeline first', code: 'invalid' })
      })
      .mockImplementationOnce(async () => ({ id: 'job_p2_1', status: 'queued', progress: 0 }) as never)
      .mockImplementationOnce(async () => {
        throw noMinutes()
      })
    await exportAll(shorts(4), { check: false })
    const items = useExportAll.getState().items
    expect(items.map((x) => x.state)).toEqual(['failed', 'done', 'failed', 'failed'])
    expect(items[0].error).toMatch(/The project is empty/)
    expect(items[2].error).toMatch(/60 minutes of processing/)
    expect(items[3].error).toMatch(/60 minutes of processing/)
    expect(s.exportProject).toHaveBeenCalledTimes(3)
    expect(useToasts.getState().toasts.map((t) => t.text)).toContain('1 of 4 shorts exported. 3 couldn’t be.')
  })

  it('a failed render is said against its short; the others carry on', async () => {
    const s = server({ instant: true })
    vi.mocked(api.job).mockImplementation(async (id: string) =>
      (id.includes('p1') ? { id, status: 'error', progress: 0.2, error: 'Chrome crashed' } : { id, status: 'done', progress: 1, result: result('p2') }) as unknown as Job as never,
    )
    await exportAll(shorts(2), { check: false })
    expect(states()).toEqual(['failed', 'done'])
    expect(useExportAll.getState().items[0].error).toBe('Chrome crashed')
    expect(s.exportProject).toHaveBeenCalledTimes(2)
  })

  it('Don’t start the rest leaves the waiting ones unstarted; the one exporting finishes', async () => {
    const s = server()
    s.exportProject.mockImplementation(async (projectId: string) => {
      if (projectId !== 'p1') throw full()
      return { id: 'job_p1_1', status: 'queued', progress: 0 } as never
    })
    const done = exportAll(shorts(3), { check: false })
    await waitFor(() => expect(states()).toEqual(['exporting', 'waiting', 'waiting']))
    act(() => stopExportAll())
    s.release('p1')
    await done
    expect(states()).toEqual(['done', 'stopped', 'stopped'])
    expect(useToasts.getState().toasts.map((t) => t.text)).toContain('1 of 3 shorts exported. 2 not started.')
  })

  it('with the finish check, checks each export and counts the file’s findings and the short’s own', async () => {
    const outside = { id: 'black:3', kind: 'black', from: 'file', t: 3, what: 'Black picture', sure: 'fault' } as Finding
    const s = server({ instant: true, found: { ex_p2: [outside] } })
    // a short with a title half off the picture: the timeline check finds it as the editor would
    const off = addItem(createProject({ width: 1080, height: 1920 }), { ...createTextItem(0, 'heading', { text: 'Way off to the side', duration: 5 }, { width: 1080, height: 1920 }), transform: { x: 900, y: 0, scale: 1, rotation: 0, opacity: 1 } } as never)
    const own = checkProject(off).length
    expect(own).toBeGreaterThan(0)
    await exportAll([...shorts(2), { projectId: 'p3', name: 'Short 3', project: off }], { check: true })
    expect(s.checkExport.mock.calls.map((c) => c[0])).toEqual(['ex_p1', 'ex_p2', 'ex_p3'])
    const items = useExportAll.getState().items
    expect(items.map((x) => x.problems)).toEqual([0, 1, own])
    expect(useToasts.getState().toasts.map((t) => t.text)).toContain('All 3 shorts exported. 2 have something the finish check wants you to look at.')
  })

  it('a check that can’t run still leaves the export done, and says so', async () => {
    const s = server({ instant: true })
    s.checkExport.mockRejectedValue(new Error('The server is busy.'))
    await exportAll(shorts(1), { check: true })
    const [it1] = useExportAll.getState().items
    expect(it1.state).toBe('done')
    expect(it1.checkNote).toBe('It couldn’t be checked: The server is busy.')
    expect(exportAllSummary(useExportAll.getState().items, true)).toBe('The short was exported. 1 couldn’t be checked.')
  })

  it('one Export all at a time: a second while the first runs does nothing', async () => {
    const s = server()
    const first = exportAll(shorts(1), { check: false })
    await waitFor(() => expect(states()).toEqual(['exporting']))
    await exportAll(shorts(2), { check: false })
    expect(useExportAll.getState().items).toHaveLength(1)
    s.release('p1')
    await first
    expect(s.exportProject).toHaveBeenCalledTimes(1)
  })
})

/** The words and thumbnails jobs: `post_<ex>` and `thumbs_<ex>` finish at once; `bad` designs fail their checks. */
function posting(o: { words?: (exportId: string) => 'ai' | 'none'; failThumbs?: string[]; badDesigns?: string[] } = {}) {
  const order: string[] = []
  const exportsJob = vi.mocked(api.job).getMockImplementation()!
  vi.mocked(api.job).mockImplementation(async (id: string) => {
    if (id.startsWith('post_')) {
      const exportId = id.slice(5)
      const decidedBy = o.words?.(exportId) ?? 'ai'
      return { id, status: 'done', progress: 1, result: { post: { decidedBy, note: decidedBy === 'none' ? 'Your space has no AI key.' : undefined } } } as unknown as Job as never
    }
    if (id.startsWith('thumbs_')) {
      const designs = ['cutout', 'brand', 'headline'].map((design) => ({ design, check: { problems: o.badDesigns?.includes(design) ? ['The words are too small'] : [] } }))
      return { id, status: 'done', progress: 1, result: { thumbs: { designs } } } as unknown as Job as never
    }
    return exportsJob(id)
  })
  const writePost = vi.spyOn(api, 'writePost').mockImplementation(async (exportId: string) => {
    order.push(`words ${exportId}`)
    return { id: `post_${exportId}`, status: 'queued', progress: 0 } as never
  })
  const makeThumbs = vi.spyOn(api, 'makeThumbs').mockImplementation(async (exportId: string) => {
    order.push(`thumbs ${exportId}`)
    if (o.failThumbs?.includes(exportId)) throw new Error('A sound file has no picture.')
    return { id: `thumbs_${exportId}`, status: 'queued', progress: 0 } as never
  })
  const chooseThumb = vi.spyOn(api, 'chooseThumb').mockImplementation(async (exportId: string, design: string) => {
    order.push(`choose ${exportId} ${design}`)
    return { thumbs: {} } as never
  })
  return { order, writePost, makeThumbs, chooseThumb }
}

describe('Write their posts (part 8c)', () => {
  it('after the exports, writes each short’s words and makes its thumbnail, one short at a time, choosing the first design that passes', async () => {
    server({ instant: true })
    const p = posting({ badDesigns: ['cutout'] })
    await exportAll(shorts(2), { check: false, posts: true })
    // one short at a time: never two of the space's AI questions at once
    expect(p.order).toEqual(['words ex_p1', 'thumbs ex_p1', 'choose ex_p1 brand', 'words ex_p2', 'thumbs ex_p2', 'choose ex_p2 brand'])
    const items = useExportAll.getState().items
    expect(items.map((x) => [x.state, x.posted, x.cover, x.postNote])).toEqual([
      ['done', true, 'brand', undefined],
      ['done', true, 'brand', undefined],
    ])
    expect(useToasts.getState().toasts.map((t) => t.text)).toContain('Both shorts exported. Every one has its words and thumbnail.')
  })

  it('unticked, nothing is written', async () => {
    server({ instant: true })
    const p = posting()
    await exportAll(shorts(1), { check: false })
    expect(p.writePost).not.toHaveBeenCalled()
    expect(p.makeThumbs).not.toHaveBeenCalled()
  })

  it('a short whose words or thumbnail can’t be made says which, and the others carry on', async () => {
    server({ instant: true })
    const p = posting({ words: (ex) => (ex === 'ex_p1' ? 'none' : 'ai'), failThumbs: ['ex_p2'] })
    await exportAll(shorts(3), { check: false, posts: true })
    const items = useExportAll.getState().items
    expect(items[0].posted).toBeFalsy()
    expect(items[0].cover).toBe('cutout')
    expect(items[0].postNote).toBe('The words couldn’t be written (Your space has no AI key).')
    expect(items[1].posted).toBe(true)
    expect(items[1].cover).toBeUndefined()
    expect(items[1].postNote).toBe('The thumbnail couldn’t be made (A sound file has no picture).')
    expect(items[2]).toMatchObject({ state: 'done', posted: true, cover: 'cutout' })
    expect(p.chooseThumb).toHaveBeenCalledTimes(2)
    expect(exportAllSummary(items, false, true)).toBe('All 3 shorts exported. 1 of 3 have their words and thumbnail; 2 say what was missing.')
  })

  it('a full queue asks again after a while instead of giving up on the post', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    server({ instant: true })
    const p = posting()
    p.writePost.mockRejectedValueOnce(full())
    const done = exportAll(shorts(1), { check: false, posts: true })
    for (let k = 0; k < 6; k++) await vi.advanceTimersByTimeAsync(ROOM_RETRY_MS)
    await done
    expect(p.writePost).toHaveBeenCalledTimes(2)
    expect(useExportAll.getState().items[0]).toMatchObject({ state: 'done', posted: true, cover: 'cutout' })
  })

  it('a failed export gets no post', async () => {
    server({ instant: true })
    const p = posting()
    const rest = vi.mocked(api.job).getMockImplementation()!
    vi.mocked(api.job).mockImplementation(async (id: string) => (id.startsWith('job_p1') ? ({ id, status: 'error', progress: 0.2, error: 'Chrome crashed' } as unknown as Job as never) : rest(id)))
    await exportAll(shorts(2), { check: false, posts: true })
    expect(useExportAll.getState().items.map((x) => x.state)).toEqual(['failed', 'done'])
    expect(p.writePost.mock.calls.map((c) => c[0])).toEqual(['ex_p2'])
  })
})

describe('Export all on the “shorts are ready” window', () => {
  beforeEach(() => {
    useSession.setState({ status: 'ready', user: undefined, workspaces: [], workspaceId: 'w1' } as never)
  })

  /** The window at its last step, with two shorts made. */
  async function made(room: { waiting: number; limit: number; minutesUsed: number; minutesLimit: number } | null = { waiting: 2, limit: 10, minutesUsed: 0, minutesLimit: 0 }) {
    const { checkMoments, shortLines } = await import('@producer/core')
    const words = Array.from({ length: 300 }, (_, i) => ({ w: i % 10 === 9 ? `end${i}.` : `w${i}`, start: 0.5 + i * 0.35, end: 0.8 + i * 0.35 }))
    const transcript = { language: 'en', engine: 'test', segments: [{ start: 0.5, end: words.at(-1)!.end, text: '', words }] }
    const lines = shortLines(transcript)
    const asset = { id: 'rec', kind: 'video', name: 'talk.mp4', src: '/talk.mp4', duration: 110, width: 1920, height: 1080, hasAudio: true, transcript }
    const plan = { assetId: 'rec', lines, decidedBy: 'ai', moments: checkMoments(lines, [{ fromLine: 1, toLine: 5, title: 'One', hook: 'h1', why: 'w' }, { fromLine: 7, toLine: 11, title: 'Two', hook: 'h2', why: 'w' }]) }
    vi.spyOn(api, 'recordingShorts').mockResolvedValue({ id: 'j1', status: 'queued', progress: 0 } as never)
    vi.spyOn(api, 'asset').mockResolvedValue({ asset, workspaceId: 'w1', status: 'ready', origin: 'upload', createdAt: 1 } as never)
    vi.spyOn(api, 'smartTools').mockResolvedValue({ follow: { available: false, why: 'off' }, why: {} } as never)
    vi.spyOn(api, 'conversation').mockResolvedValue({ conversation: null })
    let n = 0
    vi.spyOn(api, 'createProject').mockImplementation(async (b) => ({ summary: { id: `p${++n}`, name: b.name } }) as never)
    const exportRoom = room ? vi.spyOn(api, 'exportRoom').mockResolvedValue(room) : vi.mocked(api.exportRoom)
    const s = server({ instant: true })
    const exports = vi.mocked(api.job).getMockImplementation()!
    vi.mocked(api.job).mockImplementation(async (id: string) => (id === 'j1' ? ({ id, status: 'done', progress: 1, result: { plan } } as unknown as Job as never) : exports(id)))
    render(
      <MemoryRouter>
        <MakeShortsModal assetId="rec" onClose={() => undefined} />
      </MemoryRouter>,
    )
    fireEvent.click(await screen.findByRole('button', { name: 'Make 2 shorts' }))
    await screen.findByRole('heading', { name: '2 shorts are ready to edit' })
    return { ...s, exportRoom }
  }

  it('says how many fit before it starts, then exports both and offers each file', async () => {
    const s = await made({ waiting: 9, limit: 10, minutesUsed: 0, minutesLimit: 0 })
    const panel = screen.getByRole('region', { name: 'Export all' })
    expect(await within(panel).findByText(/and 9 are waiting now: 1 start now and the other 1 as those finish\. Keep Producer open/)).toBeTruthy()
    expect(s.exportRoom).toHaveBeenCalledWith('w1')
    fireEvent.click(within(panel).getByRole('checkbox', { name: /Run the finish check on each one/ }))
    fireEvent.click(within(panel).getByRole('button', { name: 'Export all 2' }))
    await waitFor(() => expect(panel.textContent).toContain('Both shorts exported. The finish check found nothing to fix.'), { timeout: 15000 })
    expect(s.exportProject.mock.calls.map((c) => c[1].name)).toEqual(['One', 'Two'])
    expect(s.checkExport).toHaveBeenCalledTimes(2)
    const links = screen.getAllByRole('link', { name: /^Download / })
    expect(links.map((a) => a.getAttribute('href'))).toEqual(['/files/p1.mp4?download=1', '/files/p2.mp4?download=1'])
    expect(screen.getAllByText('Checked: fine')).toHaveLength(2)
  })

  it('offers Write their posts unticked, with its price, and when ticked shows each short’s Post and Kit', async () => {
    await made()
    const panel = screen.getByRole('region', { name: 'Export all' })
    const box = within(panel).getByRole('checkbox', { name: /Write their posts/ }) as HTMLInputElement
    expect(box.checked).toBe(false)
    expect(panel.textContent).toContain('Three questions for each (6 in all) to your space’s AI')
    posting()
    fireEvent.click(box)
    fireEvent.click(within(panel).getByRole('button', { name: 'Export all 2' }))
    await waitFor(() => expect(panel.textContent).toContain('Every one has its words and thumbnail.'), { timeout: 15000 })
    expect(screen.getAllByRole('button', { name: /^Words to post for / })).toHaveLength(2)
    expect(screen.getAllByRole('link', { name: /^Post kit for / }).map((a) => a.getAttribute('href'))).toEqual(['/api/exports/ex_p1/kit', '/api/exports/ex_p2/kit'])
  })

  it('with the month’s minutes used, says so and can’t start', async () => {
    await made({ waiting: 0, limit: 10, minutesUsed: 60, minutesLimit: 60 })
    const panel = screen.getByRole('region', { name: 'Export all' })
    expect(await within(panel).findByText(/used this month’s 60 minutes of processing, so no export can start/)).toBeTruthy()
    expect((within(panel).getByRole('button', { name: 'Export all 2' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('when the room can’t be read, still lets the person start, and says the limit is checked per short', async () => {
    vi.spyOn(api, 'exportRoom').mockRejectedValue(new Error('Offline.'))
    const s = await made(null)
    const panel = screen.getByRole('region', { name: 'Export all' })
    expect(await within(panel).findByText(/Couldn’t see how much room this space has \(Offline\); any export past its plan’s limit is said against its short\./)).toBeTruthy()
    fireEvent.click(within(panel).getByRole('button', { name: 'Export all 2' }))
    expect(await within(panel).findByText('Both shorts exported.')).toBeTruthy()
    expect(s.exportProject).toHaveBeenCalledTimes(2)
  })
})
