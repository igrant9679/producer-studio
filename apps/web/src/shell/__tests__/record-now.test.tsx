// Record now (roadmap step 10, parts 10a and 10b): the recorder window with the browser's camera, recorder and
// storage stood in for (lib/recorder.ts recorderDeps).
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../../lib/api'
import { type ChunkStore, type MiniRecorder, type RecorderDeps, memoryStore, recorderDeps } from '../../lib/recorder'
import { RecordNow } from '../RecordNow'
import { systemApi } from '../system'

const real = { ...recorderDeps }

function track(kind: 'video' | 'audio') {
  const ended: Array<() => void> = []
  return { kind, stop: vi.fn(), addEventListener: (_: string, f: () => void) => ended.push(f), end: () => ended.forEach((f) => f()) }
}
function stream(...tracks: ReturnType<typeof track>[]) {
  return {
    tracks,
    getTracks: () => tracks,
    getVideoTracks: () => tracks.filter((t) => t.kind === 'video'),
    getAudioTracks: () => tracks.filter((t) => t.kind === 'audio'),
  } as unknown as MediaStream & { tracks: ReturnType<typeof track>[] }
}

class FakeRecorder implements MiniRecorder {
  state = 'inactive'
  ondataavailable: ((e: { data: Blob }) => void) | null = null
  onstop: (() => void) | null = null
  n = 0
  constructor(public stream: MediaStream) {}
  start() {
    this.state = 'recording'
  }
  pause() {
    this.state = 'paused'
  }
  resume() {
    this.state = 'recording'
  }
  piece() {
    this.ondataavailable?.({ data: new Blob([`piece${this.n++}|`]) })
  }
  stop() {
    this.piece()
    this.state = 'inactive'
    this.onstop?.()
  }
}

let rec: FakeRecorder | undefined
let st: ChunkStore
let deps: Partial<RecorderDeps>

function use(over: Partial<RecorderDeps> = {}) {
  deps = {
    available: () => true,
    canShareScreen: () => true,
    desktop: () => undefined,
    userMedia: vi.fn(async (c: MediaStreamConstraints) => (c.video ? stream(track('video'), track('audio')) : stream(track('audio')))),
    screen: vi.fn(async () => stream(track('video'))),
    devices: async () => [],
    mime: () => 'video/webm;codecs=vp9,opus',
    recorder: (s) => (rec = new FakeRecorder(s)),
    store: () => st,
    compose: vi.fn(() => null),
    combine: vi.fn((p: MediaStream, s: MediaStream) => stream(...(p.getVideoTracks() as never[]), ...(s.getAudioTracks() as never[]))),
    ...over,
  }
  Object.assign(recorderDeps, deps)
}

/** Time passes in steps, each its own act, so a step's effects (the next count's timer) are in place for the next. */
const tick = async (ms: number, most = 250) => {
  let left = ms
  do {
    const step = Math.min(most, left)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(step)
    })
    left -= step
  } while (left > 0)
}

// jsdom's FileReader waits on a timer: read with the real clock
const text = (b: Blob) =>
  new Promise<string>((resolve) => {
    vi.useRealTimers()
    const r = new FileReader()
    r.onload = () => resolve(String(r.result))
    r.readAsText(b)
  })

beforeEach(() => {
  vi.useFakeTimers()
  st = memoryStore()
  rec = undefined
  localStorage.removeItem('producer.prompter.script')
  URL.createObjectURL = vi.fn(() => 'blob:rec')
  URL.revokeObjectURL = vi.fn()
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  vi.spyOn(systemApi, 'aiSettings').mockResolvedValue({ effective: { script: { provider: 'anthropic-api', model: 'claude-sonnet-4-5' } } } as never)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  Object.assign(recorderDeps, real)
})

async function start(onUse = vi.fn(async () => true)) {
  render(<RecordNow workspaceId="w1" onUse={onUse} onBack={() => undefined} />)
  await tick(0)
  return onUse
}

describe('Record now (step 10a)', () => {
  it('the camera: 3, 2, 1, recording with a clock, pause, stop, watch it back, then use it', async () => {
    use()
    const onUse = await start()
    expect(deps.userMedia).toHaveBeenCalledWith(expect.objectContaining({ video: expect.anything(), audio: expect.anything() }))
    fireEvent.click(screen.getByRole('button', { name: /^Record$/ }))
    expect(screen.getByText('3')).toBeTruthy()
    await tick(1000)
    expect(screen.getByText('2')).toBeTruthy()
    await tick(2000)
    expect(rec?.state).toBe('recording')
    // what is recorded is what is shown: the camera and its microphone
    expect(rec?.stream.getAudioTracks()).toHaveLength(1)
    await tick(5000)
    rec?.piece()
    expect(screen.getByText(/0:05/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Pause/ }))
    expect(rec?.state).toBe('paused')
    await tick(10_000)
    expect(screen.getByText(/0:05/)).toBeTruthy()
    expect(screen.getByText(/paused/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Carry on/ }))
    await tick(3000)
    // kept in the browser's storage while it is made
    expect((await st.sessions())[0].pieces).toBe(1)
    fireEvent.click(screen.getByRole('button', { name: /Stop/ }))
    await tick(0)
    expect(screen.getByLabelText('Your recording')).toBeTruthy()
    expect(screen.getByText(/0:08 recorded/)).toBeTruthy()
    // the camera is turned off once it has stopped
    fireEvent.click(screen.getByRole('button', { name: /Use this recording/ }))
    await tick(0)
    expect(onUse).toHaveBeenCalledTimes(1)
    const file = (onUse.mock.calls[0] as unknown as [File])[0]
    expect(file.name).toMatch(/^Recording \d+ \w{3} \d{4} \d\d\.\d\d\.webm$/)
    expect(file.type).toBe('video/webm')
    expect(await text(file)).toBe('piece0|piece1|')
    // used: no longer kept
    expect(await st.sessions()).toEqual([])
  })

  it('stops by itself at 60 minutes', async () => {
    use()
    await start()
    fireEvent.click(screen.getByRole('button', { name: /^Record$/ }))
    await tick(3000)
    await tick(59 * 60_000, 60_000)
    expect(rec?.state).toBe('recording')
    await tick(61_000, 1000)
    expect(rec?.state).toBe('inactive')
    expect(screen.getByText(/1:00:00 recorded/)).toBeTruthy()
  })

  it('Record again throws the take away and starts over; a failed upload keeps it', async () => {
    use()
    const onUse = await start(vi.fn(async () => false))
    fireEvent.click(screen.getByRole('button', { name: /^Record$/ }))
    await tick(3000)
    fireEvent.click(screen.getByRole('button', { name: /Stop/ }))
    await tick(0)
    fireEvent.click(screen.getByRole('button', { name: /Use this recording/ }))
    await tick(0)
    expect(onUse).toHaveBeenCalled()
    expect(await st.sessions()).toHaveLength(1)
    expect(screen.getByRole('button', { name: /Use this recording/ })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Record again/ }))
    await tick(0)
    expect(await st.sessions()).toEqual([])
    expect(screen.getByRole('button', { name: /^Record$/ })).toBeTruthy()
  })

  it('offers a recording left from before, in its order, or throws it away', async () => {
    use()
    await st.begin('old', 'video/webm', Date.now() - 60_000)
    await st.put('old', 1, new Blob(['b']))
    await st.put('old', 0, new Blob(['a']))
    // one with nothing in it (stopped before its first second) isn't offered
    await st.begin('empty', 'video/mp4', Date.now() - 30_000)
    const onUse = await start()
    const left = screen.getByText(/wasn’t finished/)
    expect(left.textContent).toMatch(/1 MB kept/)
    fireEvent.click(within(left).getByRole('button', { name: 'Use it' }))
    await tick(0)
    const file = (onUse.mock.calls[0] as unknown as [File])[0]
    expect(await text(file)).toBe('ab')
    expect((await st.sessions()).map((s) => s.session)).toEqual(['empty'])
  })

  it('Throw it away forgets the left recording', async () => {
    use()
    await st.begin('old', 'video/webm', Date.now() - 60_000)
    await st.put('old', 0, new Blob(['a']))
    await start()
    fireEvent.click(screen.getByRole('button', { name: 'Throw it away' }))
    await tick(0)
    expect(screen.queryByText(/wasn’t finished/)).toBeNull()
    expect(await st.sessions()).toEqual([])
  })

  it('says why when the camera is refused, and tries again', async () => {
    const no = Object.assign(new Error('denied'), { name: 'NotAllowedError' })
    use({ userMedia: vi.fn().mockRejectedValueOnce(no).mockResolvedValue(stream(track('video'), track('audio'))) })
    await start()
    expect(screen.getByRole('alert').textContent).toMatch(/said no to the camera/)
    expect(screen.queryByRole('button', { name: /^Record$/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await tick(0)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('button', { name: /^Record$/ })).toBeTruthy()
  })

  it('screen and camera: shared after a click, drawn together, and the browser’s Stop sharing ends the recording', async () => {
    const drawn = stream(track('video'))
    use({ compose: vi.fn(() => ({ stream: drawn, stop: vi.fn() })) })
    await start()
    fireEvent.click(screen.getByRole('radio', { name: /Screen and camera/ }))
    await tick(0)
    expect(deps.screen).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /Choose what to share/ }))
    await tick(0)
    const shared = await (deps.screen as ReturnType<typeof vi.fn>).mock.results[0].value
    expect(deps.compose).toHaveBeenCalledWith(shared, expect.anything())
    // the drawn picture with the microphone's sound
    expect((deps.combine as ReturnType<typeof vi.fn>).mock.calls[0][0]).toBe(drawn)
    fireEvent.click(screen.getByRole('button', { name: /^Record$/ }))
    await tick(3000)
    expect(rec?.stream.getVideoTracks()[0]).toBe(drawn.getVideoTracks()[0])
    await tick(2000)
    act(() => shared.tracks[0].end())
    await tick(0)
    expect(screen.getByLabelText('Your recording')).toBeTruthy()
  })

  it('the screen alone records the screen with the microphone, not the camera', async () => {
    use()
    await start()
    fireEvent.click(screen.getByRole('radio', { name: /^Screen$/ }))
    fireEvent.click(screen.getByRole('button', { name: /Choose what to share/ }))
    await tick(0)
    expect(deps.userMedia).toHaveBeenLastCalledWith({ audio: expect.anything() })
    expect(deps.compose).not.toHaveBeenCalled()
  })

  it('a browser that can’t record says so, and a browser that can’t share has only the camera, with no choice shown', async () => {
    use({ available: () => false })
    await start()
    expect(screen.getByRole('alert').textContent).toMatch(/can’t record video here/)
    cleanup()
    use({ canShareScreen: () => false })
    await start()
    expect(screen.queryByRole('radiogroup', { name: 'What to record' })).toBeNull()
    expect(deps.userMedia).toHaveBeenCalled()
  })
})

describe('Record now on a phone or tablet (step 28)', () => {
  it('the front camera upright by default; the back camera and sideways ask the camera again; the window fills the screen', async () => {
    use({ handheld: () => true, canShareScreen: () => false })
    await start()
    const ask = deps.userMedia as ReturnType<typeof vi.fn>
    expect(ask.mock.calls[0][0].video).toMatchObject({ facingMode: { ideal: 'user' }, aspectRatio: { ideal: 9 / 16 }, width: { ideal: 1080 }, height: { ideal: 1920 } })
    expect(document.querySelector('.modal.ps-rec.handheld')).toBeTruthy()
    expect(document.querySelector('.ps-rec-picture.upright')).toBeTruthy()
    // the front camera is shown as in a mirror; the back one isn't
    expect(screen.getByLabelText('What is being recorded').classList.contains('mirror')).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Use the back camera' }))
    await tick(0)
    expect(ask.mock.calls.at(-1)![0].video).toMatchObject({ facingMode: { ideal: 'environment' }, aspectRatio: { ideal: 9 / 16 } })
    expect(screen.getByLabelText('What is being recorded').classList.contains('mirror')).toBe(false)
    fireEvent.click(screen.getByRole('radio', { name: /Sideways 16:9/ }))
    await tick(0)
    expect(ask.mock.calls.at(-1)![0].video).toMatchObject({ facingMode: { ideal: 'environment' }, aspectRatio: { ideal: 16 / 9 }, width: { ideal: 1920 } })
    expect(document.querySelector('.ps-rec-picture.upright')).toBeNull()
    // no camera list on a phone (front and back say it), and no screen to share
    expect(screen.queryByLabelText('Camera')).toBeNull()
    expect(screen.queryByRole('radio', { name: /Screen/ })).toBeNull()
  })

  it('a computer is asked for its own camera, with no front or back', async () => {
    use({ handheld: () => false })
    await start()
    const video = (deps.userMedia as ReturnType<typeof vi.fn>).mock.calls[0][0].video
    expect(video.facingMode).toBeUndefined()
    expect(screen.queryByRole('button', { name: /back camera/i })).toBeNull()
  })

  it('keeps the screen on from the count until it stops, and asks again when the page comes back', async () => {
    const released = vi.fn()
    const keepAwake = vi.fn(async () => released)
    use({ handheld: () => true, keepAwake })
    await start()
    expect(keepAwake).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /^Record$/ }))
    await tick(0)
    expect(keepAwake).toHaveBeenCalledTimes(1)
    await tick(3000)
    expect(rec?.state).toBe('recording')
    // the phone was locked and unlocked: the browser let the lock go, so it is asked for again
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' })
    document.dispatchEvent(new Event('visibilitychange'))
    await tick(0)
    expect(keepAwake).toHaveBeenCalledTimes(2)
    fireEvent.click(screen.getByRole('button', { name: /Stop/ }))
    await tick(0)
    expect(released).toHaveBeenCalled()
    expect(screen.getByLabelText('Your recording')).toBeTruthy()
  })

  it('the same recording used again is the same file (its date is when it started), so its upload carries on', async () => {
    use({ handheld: () => true })
    const onUse = vi.fn(async () => false)
    await start(onUse)
    fireEvent.click(screen.getByRole('button', { name: /^Record$/ }))
    await tick(3000)
    const startedAt = Date.now()
    await tick(4000)
    fireEvent.click(screen.getByRole('button', { name: /Stop/ }))
    await tick(0)
    fireEvent.click(screen.getByRole('button', { name: /Use this recording/ }))
    await tick(5000)
    fireEvent.click(screen.getByRole('button', { name: /Use this recording/ }))
    await tick(0)
    const [a, b] = (onUse.mock.calls as unknown as Array<[File]>).map((c) => c[0])
    expect(a.lastModified).toBe(b.lastModified)
    expect(a.name).toBe(b.name)
    expect(Math.abs(a.lastModified - startedAt)).toBeLessThan(1000)
  })

  it('a tap on the teleprompter holds it, and another lets it go on', async () => {
    use({ handheld: () => true })
    localStorage.setItem('producer.prompter.script', Array.from({ length: 80 }, (_, i) => `word${i}`).join(' '))
    await start()
    fireEvent.click(screen.getByRole('button', { name: /^Record$/ }))
    await tick(3000)
    await tick(2000)
    const prompter = screen.getByLabelText('Teleprompter')
    const at = Number(prompter.getAttribute('data-at'))
    expect(at).toBeGreaterThan(0)
    fireEvent.click(prompter)
    expect(screen.getByText(/Held · tap to go on/)).toBeTruthy()
    await tick(3000)
    expect(Number(prompter.getAttribute('data-at'))).toBe(at)
    expect(screen.getByText(/Tap the words to hold them/)).toBeTruthy()
    fireEvent.click(prompter)
    await tick(2000)
    expect(Number(prompter.getAttribute('data-at'))).toBeGreaterThan(at)
  })
})

describe('Record now in the desktop app (step 10c)', () => {
  function desktopApp(sources = [
    { id: 'screen:0:0', name: 'Your whole screen', kind: 'screen' as const, thumbnail: 'data:image/png;base64,AA==' },
    { id: 'window:7:0', name: 'Spreadsheet', kind: 'window' as const, thumbnail: 'data:image/png;base64,AA==' },
  ]) {
    // the mouse rests at 70% across, 30% down from 2 s to 6 s, and moves about otherwise
    let n = 0
    const cap = {
      sources: vi.fn(async () => sources),
      choose: vi.fn(async (_id: string) => true),
      cursor: vi.fn(async () => {
        const t = n++ / 10
        return t >= 2 && t <= 6 ? { x: 0.7, y: 0.3 } : { x: (t * 0.37) % 1, y: (t * 0.53) % 1 }
      }),
    }
    use({ desktop: () => cap })
    return cap
  }

  async function shareAndRecord(name: RegExp, seconds: number) {
    fireEvent.click(screen.getByRole('radio', { name: /^Screen$/ }))
    fireEvent.click(screen.getByRole('button', { name: /Choose what to share/ }))
    await tick(0)
    fireEvent.click(screen.getByRole('radio', { name }))
    fireEvent.click(screen.getByRole('button', { name: 'Share this' }))
    await tick(0)
    fireEvent.click(screen.getByRole('button', { name: /^Record$/ }))
    await tick(3000)
    await tick(seconds * 1000, 100)
    fireEvent.click(screen.getByRole('button', { name: /Stop/ }))
    await tick(0)
  }

  it('its own chooser instead of the browser’s; a whole screen zooms to where the mouse settled', async () => {
    const cap = desktopApp()
    const onUse = await start()
    await shareAndRecord(/Your whole screen/, 9)
    expect(cap.choose).toHaveBeenCalledWith('screen:0:0')
    expect(deps.screen).toHaveBeenCalledTimes(1)
    const box = screen.getByRole('checkbox', { name: /Zoom to where I was working \(1 place/ }) as HTMLInputElement
    expect(box.checked).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: /Use this recording/ }))
    await tick(0)
    const extra = (onUse.mock.calls[0] as unknown as [File, { zoom: { samples: Array<{ t: number }>; duration: number } }])[1]
    expect(extra.zoom.duration).toBeCloseTo(9, 0)
    // by the recording's own seconds, about ten a second
    expect(extra.zoom.samples.length).toBeGreaterThan(80)
    expect(extra.zoom.samples[0].t).toBeLessThan(0.3)
  })

  it('unticked, the recording goes without zooms; a window has none to offer', async () => {
    desktopApp()
    let onUse = await start()
    await shareAndRecord(/Your whole screen/, 9)
    fireEvent.click(screen.getByRole('checkbox', { name: /Zoom to where I was working/ }))
    fireEvent.click(screen.getByRole('button', { name: /Use this recording/ }))
    await tick(0)
    expect((onUse.mock.calls[0] as unknown[])[1]).toBeUndefined()
    cleanup()
    const cap = desktopApp()
    onUse = await start()
    await shareAndRecord(/Spreadsheet/, 9)
    expect(cap.cursor).not.toHaveBeenCalled()
    expect(screen.queryByRole('checkbox', { name: /Zoom to where/ })).toBeNull()
  })

  it('Screen and camera follows no mouse: a zoom would cut the camera bubble off', async () => {
    const cap = desktopApp()
    await start()
    fireEvent.click(screen.getByRole('radio', { name: /Screen and camera/ }))
    fireEvent.click(screen.getByRole('button', { name: /Choose what to share/ }))
    await tick(0)
    expect(screen.queryByText(/notes where your mouse settles/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Share this' }))
    await tick(0)
    fireEvent.click(screen.getByRole('button', { name: /^Record$/ }))
    await tick(8000)
    expect(cap.cursor).not.toHaveBeenCalled()
  })

  it('Cancel goes back; nothing to share says how to allow it', async () => {
    desktopApp([])
    await start()
    fireEvent.click(screen.getByRole('radio', { name: /^Screen$/ }))
    fireEvent.click(screen.getByRole('button', { name: /Choose what to share/ }))
    await tick(0)
    expect(screen.getByRole('alert').textContent).toMatch(/Screen Recording/)
    cleanup()
    desktopApp()
    await start()
    fireEvent.click(screen.getByRole('radio', { name: /^Screen$/ }))
    fireEvent.click(screen.getByRole('button', { name: /Choose what to share/ }))
    await tick(0)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByRole('button', { name: /Choose what to share/ })).toBeTruthy()
    expect(deps.screen).not.toHaveBeenCalled()
  })
})

describe('the teleprompter (step 10b)', () => {
  it('scrolls at the pace while recording; Space holds it; faster moves on from where it is', async () => {
    use()
    await start()
    const words = Array.from({ length: 400 }, (_, i) => `w${i}`).join(' ')
    fireEvent.change(screen.getByLabelText('Script'), { target: { value: words } })
    expect(screen.getByText(/400 words, about 2:51 at 140 words a minute/)).toBeTruthy()
    const prompter = () => screen.getByLabelText('Teleprompter')
    expect(prompter().getAttribute('data-at')).toBe('0')
    fireEvent.click(screen.getByRole('button', { name: /^Record$/ }))
    await tick(3000)
    await tick(30_000)
    expect(Number(prompter().getAttribute('data-at'))).toBeGreaterThanOrEqual(69)
    expect(Number(prompter().getAttribute('data-at'))).toBeLessThanOrEqual(71)
    fireEvent.keyDown(window, { key: ' ' })
    await tick(10_000)
    expect(Number(prompter().getAttribute('data-at'))).toBeLessThanOrEqual(71)
    expect(screen.getByText(/Held · Space to go on/)).toBeTruthy()
    fireEvent.keyDown(window, { key: ' ' })
    const at = Number(prompter().getAttribute('data-at'))
    // ↑ twice: 160 words a minute from here on
    fireEvent.keyDown(window, { key: 'ArrowUp' })
    fireEvent.keyDown(window, { key: 'ArrowUp' })
    expect(screen.getByText('160 words a minute')).toBeTruthy()
    await tick(30_000)
    const now = Number(prompter().getAttribute('data-at'))
    expect(now - at).toBeGreaterThanOrEqual(79)
    expect(now - at).toBeLessThanOrEqual(81)
    // paused recording: the prompter waits too
    fireEvent.click(screen.getByRole('button', { name: /Pause/ }))
    await tick(10_000)
    expect(Number(prompter().getAttribute('data-at'))).toBe(now)
  })

  it('keeps the script for next time, and mirrors for prompter glass', async () => {
    use()
    await start()
    fireEvent.change(screen.getByLabelText('Script'), { target: { value: 'Hello there.' } })
    fireEvent.click(screen.getByRole('checkbox', { name: /Mirror/ }))
    expect(screen.getByLabelText('Teleprompter').className).toMatch(/mirror/)
    cleanup()
    await start()
    expect((screen.getByLabelText('Script') as HTMLTextAreaElement).value).toBe('Hello there.')
  })

  it('Write it for me: its price first, then the script in the box', async () => {
    use()
    const ask = vi.spyOn(api, 'recordScript').mockResolvedValue({ id: 'js', status: 'queued', progress: 0 } as never)
    vi.spyOn(api, 'job').mockResolvedValue({ id: 'js', status: 'done', progress: 1, result: { script: 'Most teams lose a day a week.\n\nHere is how to get it back.', words: 12 } } as never)
    await start()
    fireEvent.click(screen.getByRole('button', { name: /Write it for me/ }))
    await tick(0)
    const go = screen.getByRole('button', { name: /^Write it/ })
    expect(go.textContent).toMatch(/Write it \(roughly \$0\.\d\d\)/)
    expect((go as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(screen.getByPlaceholderText(/Why our new plan/), { target: { value: 'Saving a day a week' } })
    fireEvent.change(screen.getByLabelText('How long'), { target: { value: '2' } })
    fireEvent.click(screen.getByRole('button', { name: /^Write it/ }))
    await tick(1500)
    expect(ask).toHaveBeenCalledWith('w1', 'Saving a day a week', 2, undefined)
    expect((screen.getByLabelText('Script') as HTMLTextAreaElement).value).toBe('Most teams lose a day a week.\n\nHere is how to get it back.')
  })

  it('Write it for me with no AI says where to add one', async () => {
    use()
    vi.spyOn(systemApi, 'aiSettings').mockResolvedValue({ effective: { script: { provider: 'none' } } } as never)
    await start()
    fireEvent.click(screen.getByRole('button', { name: /Write it for me/ }))
    await tick(0)
    expect(screen.getByText(/needs your AI. Add one in Settings → AI/)).toBeTruthy()
    fireEvent.change(screen.getByPlaceholderText(/Why our new plan/), { target: { value: 'Saving a day a week' } })
    expect((screen.getByRole('button', { name: /^Write it/ }) as HTMLButtonElement).disabled).toBe(true)
  })
})
