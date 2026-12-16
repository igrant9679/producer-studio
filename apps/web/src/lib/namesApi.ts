// Names spelled right (roadmap step 22): the space's names, products and words (server routes/names.ts, core/names.ts),
// kept here once per space for the editor and Settings, and the everyday-word list, loaded only when a transcript is
// checked (it is 190 KB).
import type { SpaceName, SpaceNamesList } from '@producer/core'
import { create } from 'zustand'
import { req, reqOnce } from './api'

const base = (ws: string) => `/workspaces/${encodeURIComponent(ws)}/names`

export const namesApi = {
  list: (ws: string) => req<SpaceNamesList>('GET', base(ws)),
  /** Adds the name, or adds what it is heard as to the one with the same letters. */
  add: (ws: string, body: { right: string; heardAs?: string[] }) => reqOnce<{ name: SpaceName; added: boolean }>('POST', base(ws), body),
  update: (ws: string, id: string, body: { right?: string; heardAs?: string[] }) => req<{ name: SpaceName }>('PATCH', `${base(ws)}/${encodeURIComponent(id)}`, body),
  remove: (ws: string, id: string) => req<{ ok: true }>('DELETE', `${base(ws)}/${encodeURIComponent(id)}`),
}

interface NamesState {
  /** The list of the space it was read for; undefined until read (or with no space). */
  ws?: string
  list?: SpaceNamesList
  loading: boolean
  error?: unknown
  load: (ws: string | null | undefined, force?: boolean) => Promise<void>
  /** The list after a change made here (added, changed, deleted). */
  put: (ws: string, next: (names: SpaceName[]) => SpaceName[]) => void
}

export const useSpaceNames = create<NamesState>((set, get) => ({
  loading: false,
  load: async (ws, force) => {
    if (!ws) return set({ ws: undefined, list: undefined, loading: false, error: undefined })
    if (!force && get().ws === ws && (get().list || get().loading)) return
    set({ ws, loading: true, error: undefined, ...(get().ws !== ws ? { list: undefined } : {}) })
    try {
      const list = await namesApi.list(ws)
      if (get().ws === ws) set({ list, loading: false })
    } catch (error) {
      if (get().ws === ws) set({ error, loading: false })
    }
  },
  put: (ws, next) => {
    const s = get()
    if (s.ws !== ws || !s.list) return
    set({ list: { ...s.list, names: next(s.list.names) } })
  },
}))

let words: Promise<(w: string) => boolean> | undefined

/** Whether a lowercase word is an everyday one (core/commonWords.ts), loaded on first use. */
export function everydayWords(): Promise<(w: string) => boolean> {
  words ??= import('@producer/core/commonWords').then((m) => m.isCommonWord)
  return words
}
