// The speaker cut out in the editor (part 6d): a new background from the Smart tab, and the person put in front of a
// graphic. The server's job is a stand-in; the layering itself is tested in core (cutOut.test.ts).
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { addAsset, addItem, createImageItem, createProject, updateItem, createTextItem, createVideoItem, findItem, type Asset, type Job, type Project, type SmartJobResult, type SmartToolsInfo, type VideoItem } from '@producer/core'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../../lib/api'
import { useSession } from '../../lib/session'
import { useToasts } from '../../lib/toast'
import { personInFrontTargets, putPersonInFront } from '../cutOutActions'
import { blurInStill, stillTime, wholeClipTime } from '../CutOutStill'
import { PropertiesPanel } from '../PropertiesPanel'
import { useSmart } from '../smartActions'
import { useEditor } from '../store'
import { useLibrary } from '../uploads'

const S = () => useEditor.getState()

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
})

const video = (id: string, duration = 20, over: Partial<Asset> = {}): Asset => ({ id, kind: 'video', name: `${id}.mp4`, src: `/demo/${id}.mp4`, duration, width: 1920, height: 1080, hasAudio: true, ...over })

const TOOLS: SmartToolsInfo = { stabilise: { method: 'vidstab' }, denoise: { audio: ['afftdn'], video: ['hqdn3d'] }, removeBackground: { available: true }, voice: { available: true }, sketch: { available: true }, why: {} }
const NOTE = 'The edge was worked out 6 times a second. It works best with one person filling a good part of the picture; hair and fast hands can come out soft.'

/** A recording 0..8 s from 4 s into its file, and a title over its first 3 s. */
function project(): Project {
  let p = createProject({ id: 'p1' })
  p = addAsset(p, video('a'))
  p = addItem(p, createVideoItem(p.assets.a, 0, { id: 'va', duration: 8, in: 4 }))
  p = addItem(p, createTextItem(0, 'title-serif', { id: 'tt', text: 'Hi', duration: 3 }))
  return p
}

const cutCopy = (seconds: number) => ({ asset: video('cut', seconds, { name: 'a (background removed).webm', alpha: true } as Partial<Asset>), status: 'ready', workspaceId: 'w1', origin: 'smart', createdAt: 0 })
const toasts = () => useToasts.getState().toasts.map((t) => t.text)

function mockJob(result: SmartJobResult) {
  const call = vi.spyOn(api, 'smartTool').mockResolvedValue({ id: 'j1', status: 'queued', progress: 0, message: 'Queued' } as never)
  vi.spyOn(api, 'job').mockResolvedValue({ id: 'j1', status: 'done', progress: 1, result } as unknown as Job as never)
  return call
}

beforeEach(() => {
  localStorage.clear()
  useSession.setState({ status: 'ready', user: undefined, workspaces: [], workspaceId: undefined } as never)
  useSmart.setState({ tools: TOOLS, toolsError: undefined, maskEdit: null, drawing: null, picking: null, running: {} })
  useToasts.setState({ toasts: [] })
  useLibrary.setState({ records: [] })
  vi.spyOn(api, 'brand').mockResolvedValue({ colors: ['#112233', '#ff0066'], fonts: { headline: 'Inter', body: 'Inter' } } as never)
  vi.spyOn(api, 'smartTools').mockResolvedValue(TOOLS)
  S().load({ project: project(), version: 1, projectId: 'p1', demo: false, workspaceId: 'w1' })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function openSmart(id = 'va') {
  act(() => S().select([id]))
  render(<PropertiesPanel />)
  fireEvent.click(screen.getByRole('tab', { name: 'Smart' }))
}

describe('a new background, from the Smart tab', () => {
  it('cuts the person out of the part the clip uses and puts the brand colour behind them, in one undo step', async () => {
    const call = mockJob({ tool: 'removeBackground', asset: cutCopy(8) as never, offset: 4, sourceAssetId: 'a', note: NOTE })
    openSmart()
    expect(screen.getByText(/about three minutes for each minute of video/)).toBeTruthy()
    // the brand's first colour, once the kit has come
    await waitFor(() => expect((screen.getByRole('textbox', { name: 'Colour' }) as HTMLInputElement).value.toLowerCase()).toBe('#112233'))
    fireEvent.click(screen.getByRole('button', { name: 'Replace the background' }))
    // the clip shows 4..12 s of its file, all of it
    expect(call).toHaveBeenCalledWith('a', 'remove-background', { from: 4, to: 12 })
    await waitFor(() => expect(S().history.past.at(-1)?.label).toBe('New background'))
    const names = S().project.tracks.map((t) => t.name)
    expect(names.slice(0, 3)).toEqual(['Main', 'Background 1', 'Person 1'])
    expect(S().project.tracks[1].items[0]).toMatchObject({ type: 'shape', fill: '#112233', start: 0, duration: 8 })
    expect(S().project.tracks[2].items[0]).toMatchObject({ type: 'video', assetId: 'cut', in: 0, start: 0, duration: 8, muted: true })
    // the recording is still there with its sound
    expect((findItem(S().project, 'va')!.item as VideoItem).assetId).toBe('a')
    expect(toasts().at(-1)).toBe(`New background. ${NOTE} Undo takes it off.`)
    // the cut-out is in the media library too
    expect(useLibrary.getState().records.map((r) => r.asset.id)).toEqual(['cut'])
    act(() => S().undo())
    expect(S().project.tracks.map((t) => t.name)).not.toContain('Person 1')
  })

  it('blurs the recording itself for a blurred background', async () => {
    mockJob({ tool: 'removeBackground', asset: cutCopy(8) as never, offset: 4, sourceAssetId: 'a', note: NOTE })
    openSmart()
    fireEvent.click(screen.getByRole('button', { name: /^Blurred:/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Replace the background' }))
    await waitFor(() => expect(S().history.past.at(-1)?.label).toBe('New background'))
    expect((findItem(S().project, 'va')!.item as VideoItem).effects).toEqual([expect.objectContaining({ type: 'blur', intensity: 60 })])
    expect(S().project.tracks[1].name).toBe('Person 1')
  })

  it('asks for a picture in the project first, and says why it can’t run', () => {
    openSmart()
    fireEvent.click(screen.getByRole('button', { name: /^Picture:/ }))
    const btn = screen.getByRole('button', { name: 'Replace the background' }) as HTMLButtonElement
    expect(btn.disabled).toBe(true)
    expect(document.getElementById(btn.getAttribute('aria-describedby')!)!.textContent).toBe('Add a picture to the project first (from the media library)')
    cleanup()
    useSmart.setState({ tools: { ...TOOLS, removeBackground: { available: false }, why: { removeBackground: 'Background removal isn’t available on this server: The cut-out model isn’t on this server.' } } })
    openSmart()
    const off = screen.getByRole('button', { name: 'Replace the background' }) as HTMLButtonElement
    expect(off.disabled).toBe(true)
    expect(document.getElementById(off.getAttribute('aria-describedby')!)!.textContent).toMatch(/cut-out model isn’t on this server/)
  })
})

describe('Remove background', () => {
  it('says how often the edge was worked out, and the weak spots, when the copy goes in', async () => {
    mockJob({ tool: 'removeBackground', asset: cutCopy(10) as never, offset: 3, sourceAssetId: 'a', note: NOTE })
    openSmart()
    fireEvent.click(screen.getByRole('button', { name: 'Remove background' }))
    await waitFor(() => expect(toasts().at(-1)).toBe(`Background removed. ${NOTE} Undo puts the original back.`))
  })

  it('a new background isn’t offered on a reversed clip', () => {
    act(() => S().commit({ ...S().project, tracks: S().project.tracks.map((t) => ({ ...t, items: t.items.map((i) => (i.id === 'va' ? { ...i, reverse: true } : i)) })) }, 'Reverse'))
    openSmart()
    const btn = screen.getByRole('button', { name: 'Replace the background' }) as HTMLButtonElement
    expect(btn.disabled).toBe(true)
    expect(document.getElementById(btn.getAttribute('aria-describedby')!)!.textContent).toBe('Not on a reversed, frozen or speed-ramped clip')
  })
})

describe('the person in front of a graphic', () => {
  it('offers it for a graphic over a recording only', () => {
    expect(personInFrontTargets(S().project, ['tt'])).toEqual(['tt'])
    expect(personInFrontTargets(S().project, ['va'])).toEqual([])
  })

  it('cuts out the part under the graphic and lays the person above it', async () => {
    const call = mockJob({ tool: 'removeBackground', asset: cutCopy(3) as never, offset: 4, sourceAssetId: 'a', note: NOTE })
    await act(() => putPersonInFront(['tt']))
    // the title is on 0..3 s, which is 4..7 s of the file
    expect(call).toHaveBeenCalledWith('a', 'remove-background', { from: 4, to: 7 })
    const titleTrack = S().project.tracks.findIndex((t) => t.items.some((i) => i.id === 'tt'))
    const person = S().project.tracks[titleTrack + 1]
    expect(person.name).toBe('Person 1')
    expect(person.items[0]).toMatchObject({ assetId: 'cut', start: 0, duration: 3, in: 0, muted: true })
    expect(S().history.past.at(-1)?.label).toBe('Person in front')
    expect(useSmart.getState().running).toEqual({})
  })

  it('stopping one cut-out stops the rest', async () => {
    // a second recording later on, with a title of its own
    let p = S().project
    p = addAsset(p, video('b'))
    p = addItem(p, createVideoItem(p.assets.b, 8, { id: 'vb', duration: 6 }))
    p = addItem(p, createTextItem(9, 'title-serif', { id: 't2', text: 'Two', duration: 2 }))
    act(() => S().commit(p, 'More'))
    const call = vi.spyOn(api, 'smartTool').mockResolvedValue({ id: 'j1', status: 'queued', progress: 0, message: 'Queued' } as never)
    vi.spyOn(api, 'job').mockResolvedValue({ id: 'j1', status: 'cancelled', progress: 0.3, error: 'Cancelled' } as unknown as Job as never)
    await act(() => putPersonInFront(['tt', 't2']))
    expect(call).toHaveBeenCalledTimes(1)
  })

  it('leaves the project alone when the cut-out is stopped', async () => {
    vi.spyOn(api, 'smartTool').mockResolvedValue({ id: 'j1', status: 'queued', progress: 0, message: 'Queued' } as never)
    vi.spyOn(api, 'job').mockResolvedValue({ id: 'j1', status: 'cancelled', progress: 0.3, error: 'Cancelled' } as unknown as Job as never)
    const before = S().project
    await act(() => putPersonInFront(['tt']))
    expect(S().project).toBe(before)
    expect(toasts()).toEqual([])
  })
})

describe('the cut-out on a still', () => {
  const STILL = { at: 6, width: 960, height: 540, cutout: 'data:image/png;base64,Q1VU', frame: 'data:image/jpeg;base64,RlJBTUU=', ms: 1234 }
  const pic = () => document.querySelector('.ed-still-pic')!
  const fg = () => pic().querySelector('.ed-still-fg') as HTMLImageElement
  const bg = () => pic().querySelector('.ed-still-bg') as HTMLElement | null

  it('cuts out the frame under the playhead and shows it over the brand colour, adding nothing to the project', async () => {
    const call = vi.spyOn(api, 'cutOutStill').mockResolvedValue(STILL)
    act(() => S().setPlayhead(2))
    openSmart()
    await waitFor(() => expect((screen.getByRole('textbox', { name: 'Colour' }) as HTMLInputElement).value.toLowerCase()).toBe('#112233'))
    const before = S().project
    fireEvent.click(screen.getByRole('button', { name: 'Preview on a still' }))
    expect(screen.getByText(/Cutting out one frame/)).toBeTruthy()
    // 2 s into a clip that starts 4 s into its file
    expect(call).toHaveBeenCalledWith('a', { at: 6 })
    await screen.findByRole('figure', { name: 'The cut-out on a still' })
    expect(fg().getAttribute('src')).toBe(STILL.cutout)
    expect(fg().alt).toBe('The person cut out, over the new background')
    expect((screen.getByTestId('still-colour') as HTMLElement).style.background).toBe('rgb(17, 34, 51)')
    expect((pic() as HTMLElement).style.aspectRatio).toBe('960 / 540')
    expect(screen.getByText(/The frame at 0:06.0 in the file, cut out in 1.2 s. The whole clip takes about a minute or less./)).toBeTruthy()
    expect(S().project).toBe(before)
    expect(screen.getByRole('button', { name: 'Preview again at the playhead' })).toBeTruthy()
  })

  it('follows the background chosen without asking the server again, and shows the frame as recorded', async () => {
    const call = vi.spyOn(api, 'cutOutStill').mockResolvedValue(STILL)
    act(() => S().commit(addAsset(S().project, { id: 'bg', kind: 'image', name: 'beach.jpg', src: '/demo/beach.jpg', width: 1600, height: 900 }), 'add'))
    openSmart()
    fireEvent.click(screen.getByRole('button', { name: 'Preview on a still' }))
    await screen.findByRole('figure', { name: 'The cut-out on a still' })
    fireEvent.click(screen.getByRole('button', { name: /^Blurred:/ }))
    expect(bg()!.tagName).toBe('IMG')
    expect(bg()!.getAttribute('src')).toBe(STILL.frame)
    expect(bg()!.style.filter).toBe(`blur(${blurInStill(60, 960, 540)})`)
    // the frame as recorded stands alone, with no blurred copy behind it
    fireEvent.click(screen.getByRole('button', { name: 'Show the frame as recorded' }))
    expect(bg()).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Show the cut-out' }))
    fireEvent.click(screen.getByRole('button', { name: /^Picture:/ }))
    expect(bg()!.getAttribute('src')).toBe('/demo/beach.jpg')
    fireEvent.click(screen.getByRole('button', { name: 'Show the frame as recorded' }))
    expect(fg().getAttribute('src')).toBe(STILL.frame)
    expect(bg()).toBeNull()
    expect(screen.getByRole('button', { name: 'Show the cut-out' }).getAttribute('aria-pressed')).toBe('true')
    expect(call).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'Close the preview' }))
    expect(screen.queryByRole('figure')).toBeNull()
  })

  it('takes the clip’s middle when the playhead is off it, and says the server’s reason when it fails', async () => {
    const call = vi.spyOn(api, 'cutOutStill').mockRejectedValue(new Error('The server is busy with other previews. Try again in a moment.'))
    act(() => S().setPlayhead(50))
    openSmart()
    fireEvent.click(screen.getByRole('button', { name: 'Preview on a still' }))
    expect(call).toHaveBeenCalledWith('a', { at: 8 })
    expect((await screen.findByRole('alert')).textContent).toBe('Couldn’t preview the cut-out: The server is busy with other previews. Try again in a moment.')
    expect(screen.queryByRole('figure')).toBeNull()
  })

  it('drops an answer that comes after the clip changed to another recording', async () => {
    let answer!: (r: typeof STILL) => void
    vi.spyOn(api, 'cutOutStill').mockReturnValue(new Promise((r) => (answer = r)))
    openSmart()
    fireEvent.click(screen.getByRole('button', { name: 'Preview on a still' }))
    act(() => {
      const p = addAsset(S().project, video('b'))
      S().commit(updateItem<VideoItem>(p, 'va', { assetId: 'b' }), 'swap')
    })
    await act(async () => answer(STILL))
    expect(screen.queryByRole('figure')).toBeNull()
    expect(screen.queryByText(/Cutting out one frame/)).toBeNull()
  })

  it('isn’t offered without the cut-out model, or on a freeze frame', () => {
    useSmart.setState({ tools: { ...TOOLS, removeBackground: { available: false }, why: { removeBackground: 'Background removal isn’t available on this server.' } } })
    openSmart()
    expect((screen.getByRole('button', { name: 'Preview on a still' }) as HTMLButtonElement).disabled).toBe(true)
    cleanup()
    useSmart.setState({ tools: TOOLS })
    act(() => S().commit(updateItem<VideoItem>(S().project, 'va', { freezeAt: 5 }), 'freeze'))
    openSmart()
    expect((screen.getByRole('button', { name: 'Preview on a still' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('works out the time, the wait and the blur', () => {
    const fast = { ...(findItem(project(), 'va')!.item as VideoItem), speed: 2 }
    expect(stillTime(fast, 2)).toBe(8)
    expect(stillTime(fast, 9)).toBe(12)
    expect(stillTime({ ...fast, start: 10 }, 12)).toBe(8)
    expect(wholeClipTime({ ...fast, speed: 1, duration: 60 })).toBe('about 3 minutes')
    expect(wholeClipTime({ ...fast, speed: 1, duration: 18 })).toBe('about a minute or less')
    // the file seconds it covers, not the timeline's: 30 s at double speed is a minute of video
    expect(wholeClipTime({ ...fast, duration: 30 })).toBe('about 3 minutes')
    // 12 px on a 1080p canvas at 60; the still's short side is 540/960 of its width
    expect(blurInStill(60, 960, 540)).toBe('0.625cqi')
    expect(blurInStill(100, 540, 960)).toBe(`${((20 / 1080) * 100).toFixed(3)}cqi`)
  })
})
