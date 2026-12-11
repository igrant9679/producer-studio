// Record now (roadmap step 10a) inside New video → Edit my recording: offered when the browser can record, and a
// recording used goes up like a file and opens the editor on it.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../../lib/api'
import { type MiniRecorder, memoryStore, recorderDeps } from '../../lib/recorder'
import { useSession } from '../../lib/session'
import { EditRecordingModal } from '../EditRecording'

const uploaded: File[] = []
vi.mock('../stores', async (orig) => ({
  ...((await orig()) as object),
  uploadFiles: async (_ws: string, files: File[]) => {
    uploaded.push(...files)
    return [{ asset: { id: 'a_rec', kind: 'video', name: files[0].name, width: 1280, height: 720, duration: 4 }, status: 'ready' }]
  },
}))

const real = { ...recorderDeps }
const fakeStream = () => {
  const t = [{ kind: 'video', stop: vi.fn() }, { kind: 'audio', stop: vi.fn() }]
  return { getTracks: () => t, getVideoTracks: () => t.slice(0, 1), getAudioTracks: () => t.slice(1) } as unknown as MediaStream
}

function Where() {
  const l = useLocation()
  return <div data-testid="where">{l.pathname + l.search}</div>
}

beforeEach(() => {
  uploaded.length = 0
  useSession.setState({ status: 'ready', workspaceId: 'w1' } as never)
  URL.createObjectURL = vi.fn(() => 'blob:rec')
  URL.revokeObjectURL = vi.fn()
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  const st = memoryStore()
  Object.assign(recorderDeps, {
    available: () => true,
    canShareScreen: () => true,
    userMedia: async () => fakeStream(),
    devices: async () => [],
    mime: () => 'video/webm',
    store: () => st,
    recorder: (): MiniRecorder => {
      const r: MiniRecorder = {
        state: 'inactive',
        ondataavailable: null,
        onstop: null,
        start: () => void (r.state = 'recording'),
        pause: () => undefined,
        resume: () => undefined,
        stop: () => {
          r.ondataavailable?.({ data: new Blob(['take']) })
          r.state = 'inactive'
          r.onstop?.()
        },
      }
      return r
    },
  })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  Object.assign(recorderDeps, real)
})

const show = () =>
  render(
    <MemoryRouter initialEntries={['/']}>
      <Routes>
        <Route path="/" element={<EditRecordingModal onClose={() => undefined} />} />
        <Route path="/edit/:id" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  )

describe('Record now in Edit my recording (step 10a)', () => {
  it('records, then the recording goes up like a file and the editor opens on it', async () => {
    vi.useFakeTimers()
    const made = vi.spyOn(api, 'createProject').mockResolvedValue({ summary: { id: 'p_new' } } as never)
    show()
    fireEvent.click(screen.getByRole('button', { name: /Record now/ }))
    expect(screen.getByRole('dialog', { name: /Record now/ })).toBeTruthy()
    for (let i = 0; i < 20; i++)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(250)
      })
    fireEvent.click(screen.getByRole('button', { name: /^Record$/ }))
    for (let i = 0; i < 16; i++)
      await act(async () => {
        await vi.advanceTimersByTimeAsync(250)
      })
    fireEvent.click(screen.getByRole('button', { name: /Stop/ }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    fireEvent.click(screen.getByRole('button', { name: /Use this recording/ }))
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0)
    })
    expect(uploaded.map((f) => f.type)).toEqual(['video/webm'])
    expect(made).toHaveBeenCalledWith({ workspaceId: 'w1', name: uploaded[0].name.replace(/\.webm$/, ''), width: 1280, height: 720 })
    expect(screen.getByTestId('where').textContent).toBe('/edit/p_new?recording=a_rec')
  })

  it('a desktop screen recording’s zooms wait for the editor, under the uploaded recording’s id', async () => {
    vi.spyOn(api, 'createProject').mockResolvedValue({ summary: { id: 'p_new' } } as never)
    const mod = await import('../RecordNow')
    const seen: Array<(f: File, extra?: unknown) => Promise<boolean>> = []
    vi.spyOn(mod, 'RecordNow').mockImplementation(((props: { onUse: (f: File, extra?: unknown) => Promise<boolean> }) => {
      seen.push(props.onUse)
      return null
    }) as never)
    show()
    fireEvent.click(screen.getByRole('button', { name: /Record now/ }))
    expect(seen.length).toBeGreaterThan(0)
    const zoom = { samples: [{ t: 1, x: 0.5, y: 0.5 }], duration: 9 }
    await act(async () => {
      await seen[0](new File(['x'], 'Recording.webm', { type: 'video/webm' }), { zoom })
    })
    expect(JSON.parse(sessionStorage.getItem('producer.zoom.a_rec')!)).toEqual(zoom)
    sessionStorage.clear()
  })

  it('Back returns to the choices; a browser that can’t record isn’t offered it', () => {
    show()
    fireEvent.click(screen.getByRole('button', { name: /Record now/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getByRole('button', { name: /Choose a video/ })).toBeTruthy()
    cleanup()
    recorderDeps.available = () => false
    show()
    expect(screen.queryByRole('button', { name: /Record now/ })).toBeNull()
    expect(screen.getByRole('button', { name: /Choose a video/ })).toBeTruthy()
  })
})
