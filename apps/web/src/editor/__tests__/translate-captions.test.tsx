// Other languages (step 11a): the Captions tab's Translate…, each language its own caption track with the same timing.
import { createCaptionItem, createProject, insertTrack, type CaptionItem } from '@producer/core'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../../lib/api'
import { systemApi } from '../../shell/system'
import { CaptionsPanel } from '../panels/CaptionsPanel'
import { useEditor } from '../store'

const S = () => useEditor.getState()

function load() {
  const p = createProject({ id: 'p1', width: 1920, height: 1080 })
  const t = insertTrack(p, 'caption')
  t.language = 'en'
  t.items = [createCaptionItem(0, 2, 'Hello there'), createCaptionItem(2, 2, 'Thanks for watching')]
  S().load({ project: p, version: 1, projectId: 'p1', demo: false, workspaceId: 'w1' })
  return t.items as CaptionItem[]
}
const flush = () => act(async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve()
})

beforeEach(() => {
  vi.spyOn(systemApi, 'aiSettings').mockResolvedValue({ effective: { script: { provider: 'anthropic-api', model: 'claude-sonnet-4-5' } } } as never)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('Translate… on the Captions tab (step 11a)', () => {
  it('tick languages, the price first, each language its own track with the same times, one edit each', async () => {
    const [a, b] = load()
    const ask = vi.spyOn(api, 'translateCaptions').mockImplementation(async (_w, lang) => ({ id: `j-${lang}`, status: 'queued', progress: 0 }) as never)
    vi.spyOn(api, 'job').mockImplementation(async (id: string) => {
      const lang = id.slice(2)
      const words: Record<string, [string, string]> = { es: ['Hola', 'Gracias por ver'], fr: ['Bonjour', 'Merci d’avoir regardé'] }
      return { id, status: 'done', progress: 1, result: { language: lang, lines: { [a.id]: words[lang][0], [b.id]: words[lang][1] }, missing: 0 } } as never
    })
    render(<CaptionsPanel />)
    fireEvent.click(screen.getByRole('button', { name: /Translate…/ }))
    await flush()
    // English is there already, so it isn't offered
    expect(screen.queryByRole('checkbox', { name: 'English' })).toBeNull()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Spanish' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'French' }))
    const go = screen.getByRole('button', { name: /Translate into 2 languages \(roughly \$0\.01\)/ })
    await act(async () => {
      fireEvent.click(go)
      for (let i = 0; i < 40; i++) await Promise.resolve()
    })
    await vi.waitFor(() => expect(S().history.past.map((h) => h.label)).toEqual(['Captions in Spanish', 'Captions in French']))
    expect(ask).toHaveBeenCalledWith('w1', 'es', [{ id: a.id, text: 'Hello there' }, { id: b.id, text: 'Thanks for watching' }], 'en')
    const tracks = S().project.tracks.filter((t) => t.kind === 'caption')
    expect(tracks.map((t) => t.language).sort()).toEqual(['en', 'es', 'fr'])
    const es = tracks.find((t) => t.language === 'es')!
    expect((es.items as CaptionItem[]).map((i) => [i.start, i.duration, i.text])).toEqual([[0, 2, 'Hola'], [2, 2, 'Gracias por ver']])
    // the last one made is the one shown
    expect(tracks.filter((t) => !t.hidden).map((t) => t.language)).toEqual(['fr'])
  })

  it('at most five at once; no AI says where to add one', async () => {
    load()
    render(<CaptionsPanel />)
    fireEvent.click(screen.getByRole('button', { name: /Translate…/ }))
    await flush()
    for (const n of ['Spanish', 'French', 'German', 'Italian', 'Dutch']) fireEvent.click(screen.getByRole('checkbox', { name: n }))
    expect((screen.getByRole('checkbox', { name: 'Polish' }) as HTMLInputElement).disabled).toBe(true)
    cleanup()
    vi.spyOn(systemApi, 'aiSettings').mockResolvedValue({ effective: { script: { provider: 'none' } } } as never)
    render(<CaptionsPanel />)
    fireEvent.click(screen.getByRole('button', { name: /Translate…/ }))
    await flush()
    expect(screen.getByText(/needs your AI. Add one in Settings → AI/)).toBeTruthy()
  })

  it('a failed language stops there and says why; the ones done stay', async () => {
    const [a] = load()
    const ask = vi.spyOn(api, 'translateCaptions').mockImplementation(async (_w, lang) => ({ id: `j-${lang}`, status: 'queued', progress: 0 }) as never)
    vi.spyOn(api, 'job').mockImplementation(async (id: string) =>
      (id === 'j-es'
        ? { id, status: 'done', progress: 1, result: { language: 'es', lines: { [a.id]: 'Hola' }, missing: 1 } }
        : id === 'j-de'
          ? { id, status: 'done', progress: 1, result: { language: 'de', lines: { [a.id]: 'Hallo' }, missing: 0 } }
          : { id, status: 'error', progress: 1, error: 'Your AI couldn’t translate the captions into French (overloaded).' }) as never,
    )
    render(<CaptionsPanel />)
    fireEvent.click(screen.getByRole('button', { name: /Translate…/ }))
    await flush()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Spanish' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'French' }))
    fireEvent.click(screen.getByRole('checkbox', { name: 'German' }))
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Translate into 3 languages/ }))
      for (let i = 0; i < 40; i++) await Promise.resolve()
    })
    // finished: nothing is being translated, and the window has closed on the track that was made
    await vi.waitFor(() => {
      expect(screen.queryByRole('status')).toBeNull()
      expect(screen.queryByRole('button', { name: /Translate into/ })).toBeNull()
    }, { timeout: 15_000, interval: 100 })
    expect(S().history.past.map((h) => h.label)).toEqual(['Captions in Spanish'])
    const es = S().project.tracks.find((t) => t.language === 'es')!
    // the line it couldn't get keeps its own words
    expect((es.items as CaptionItem[]).map((i) => i.text)).toEqual(['Hola', 'Thanks for watching'])
    // nothing after the one that failed is asked for
    expect(S().project.tracks.some((t) => t.language === 'fr' || t.language === 'de')).toBe(false)
    expect(ask.mock.calls.map((c) => c[1])).toEqual(['es', 'fr'])
  })
})
