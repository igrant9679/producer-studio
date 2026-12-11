// Other languages (step 11c): the Captions tab's Dub…, a Gemini voice speaking a translated caption track on its own
// sound track, the recording ducking under it.
import { addAsset, addItem, createCaptionItem, createProject, createVideoItem, insertTrack, type Asset, type Project } from '@producer/core'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { api } from '../../lib/api'
import { CaptionsPanel } from '../panels/CaptionsPanel'
import { useEditor } from '../store'

const S = () => useEditor.getState()
const talk: Asset = { id: 'rec', kind: 'video', name: 'Talk.mp4', src: '/r', duration: 10, width: 1920, height: 1080, hasAudio: true, transcript: { language: 'en', engine: 'whisper.cpp', segments: [{ start: 0, end: 3, text: 'Hello there', words: [] }] } }
const dubbed: Asset = { id: 'dub1', kind: 'audio', name: 'Dub · Spanish.m4a', src: '/d', duration: 4.5, transcript: { language: 'es', engine: 'gemini:gemini-3.8-flash-tts', segments: [{ start: 0, end: 1.6, text: 'Hola', words: [] }] } }

function load(shown: 'en' | 'es'): Project {
  let p = createProject({ id: 'p1', width: 1920, height: 1080 })
  p = addAsset(p, talk)
  p = addItem(p, createVideoItem(p.assets.rec, 0, { id: 'v' }))
  const en = insertTrack(p, 'caption')
  en.language = 'en'
  en.items = [createCaptionItem(0, 2, 'Hello there'), createCaptionItem(2, 2, 'Thanks for watching')]
  const es = insertTrack(p, 'caption')
  es.language = 'es'
  es.items = [createCaptionItem(0, 2, 'Hola'), createCaptionItem(2, 2, 'Gracias por ver')]
  ;(shown === 'es' ? en : es).hidden = true
  S().load({ project: p, version: 1, projectId: 'p1', demo: false, workspaceId: 'w1' })
  return p
}
const flush = (n = 20) => act(async () => {
  for (let i = 0; i < n; i++) await Promise.resolve()
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('Dub… on the Captions tab (step 11c)', () => {
  it('offered on a translated track, not on the recording’s own language', async () => {
    vi.spyOn(api, 'produceCapabilities').mockResolvedValue({ speech: { provider: 'gemini', model: 'gemini-3.8-flash-tts' } } as never)
    load('en')
    render(<CaptionsPanel />)
    await flush()
    expect(screen.queryByRole('button', { name: /Dub…/ })).toBeNull()
    cleanup()
    load('es')
    render(<CaptionsPanel />)
    await flush()
    expect(screen.getByRole('button', { name: /Dub…/ })).toBeTruthy()
  })

  it('pick a voice, the price first; the dub on its own track, the recording ducked, one edit', async () => {
    vi.spyOn(api, 'produceCapabilities').mockResolvedValue({ speech: { provider: 'gemini', model: 'gemini-3.8-flash-tts' } } as never)
    const ask = vi.spyOn(api, 'dubCaptions').mockResolvedValue({ id: 'j1', status: 'queued', progress: 0 } as never)
    vi.spyOn(api, 'job').mockResolvedValue({ id: 'j1', status: 'done', progress: 1, result: { asset: dubbed, language: 'es', lines: 2, sped: 0, over: 0, model: 'gemini-3.8-flash-tts' } } as never)
    load('es')
    render(<CaptionsPanel />)
    fireEvent.click(screen.getByRole('button', { name: /Dub…/ }))
    await flush()
    fireEvent.change(screen.getByRole('combobox', { name: 'Voice' }), { target: { value: 'Sulafat' } })
    const go = screen.getByRole('button', { name: /Dub into Spanish \(roughly \$0\.01\)/ })
    await act(async () => {
      fireEvent.click(go)
      for (let i = 0; i < 40; i++) await Promise.resolve()
    })
    await vi.waitFor(() => expect(S().history.past.map((h) => h.label)).toEqual(['Dub in Spanish']))
    expect(ask).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: 'w1', projectId: 'p1', language: 'es', voice: 'Sulafat', lines: [expect.objectContaining({ text: 'Hola', start: 0, end: 2 }), expect.objectContaining({ text: 'Gracias por ver', start: 2, end: 4 })] }))
    const p = S().project
    const dub = p.tracks.find((t) => t.name === 'Dub · Spanish')!
    expect(dub).toMatchObject({ kind: 'audio', language: 'es' })
    expect(dub.items[0]).toMatchObject({ assetId: 'dub1', start: 0 })
    expect(p.tracks.find((t) => t.items.some((i) => i.id === 'v'))!.duck).toBeGreaterThan(0)
    expect(screen.queryByRole('button', { name: /Dub into/ })).toBeNull()
    // the dub's own Spanish words don't count as a recording in Spanish: another voice can dub it again
    expect(screen.getByRole('button', { name: /Dub…/ })).toBeTruthy()
  })

  it('no Gemini key: says where to add one, and the button waits', async () => {
    vi.spyOn(api, 'produceCapabilities').mockResolvedValue({} as never)
    const ask = vi.spyOn(api, 'dubCaptions')
    load('es')
    render(<CaptionsPanel />)
    fireEvent.click(screen.getByRole('button', { name: /Dub…/ }))
    await flush()
    expect(screen.getByText(/Dubbing needs a Gemini API key/)).toBeTruthy()
    expect((screen.getByRole('button', { name: /Dub into Spanish/ }) as HTMLButtonElement).disabled).toBe(true)
    expect(ask).not.toHaveBeenCalled()
  })

  it('a dub that fails says why and leaves the project as it was', async () => {
    vi.spyOn(api, 'produceCapabilities').mockResolvedValue({ speech: { provider: 'gemini', model: 'gemini-3.8-flash-tts' } } as never)
    vi.spyOn(api, 'dubCaptions').mockResolvedValue({ id: 'j2', status: 'queued', progress: 0 } as never)
    vi.spyOn(api, 'job').mockResolvedValue({ id: 'j2', status: 'error', progress: 0, error: 'Your Gemini key has run out of credit.' } as never)
    const before = load('es')
    render(<CaptionsPanel />)
    fireEvent.click(screen.getByRole('button', { name: /Dub…/ }))
    await flush()
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Dub into Spanish/ }))
      for (let i = 0; i < 40; i++) await Promise.resolve()
    })
    await vi.waitFor(() => expect(screen.getByRole('button', { name: /Dub into Spanish/ })).toBeTruthy())
    expect(S().history.past).toEqual([])
    expect(S().project.tracks.length).toBe(before.tracks.length)
  })
})
