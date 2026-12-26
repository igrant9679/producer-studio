// The rough cut on show (step 39). It is kept apart from the wizard's own state, which is copied to sessionStorage on
// every change: this holds a whole timeline, and the server builds it again whenever it is asked.
import type { RoughCutView } from '@producer/core'
import { create } from 'zustand'
import { api } from '../../lib/api'
import { onUserReset } from '../../lib/session'

interface RoughStore {
  projectId?: string
  /** null: there is none to watch. */
  view?: RoughCutView | null
  loading: boolean
  error?: string
  /** Fetch it, unless it is here already (`fresh` asks again, as after one was made). */
  load: (projectId: string, fresh?: boolean) => Promise<void>
  clear: () => void
}

let asked = 0
export const useRough = create<RoughStore>((set, get) => ({
  loading: false,
  load: async (projectId, fresh) => {
    const st = get()
    if (!fresh && st.projectId === projectId && (st.view !== undefined || st.loading)) return
    const mine = ++asked
    // the one on show stays while a newer one of the same video is fetched
    set({ projectId, loading: true, error: undefined, ...(st.projectId === projectId ? {} : { view: undefined }) })
    try {
      const view = await api.roughCut(projectId)
      if (mine === asked) set({ view, loading: false })
    } catch (e) {
      if (mine === asked) set({ loading: false, error: e instanceof Error ? e.message : String(e) })
    }
  },
  clear: () => {
    asked++
    set({ projectId: undefined, view: undefined, loading: false, error: undefined })
  },
}))

onUserReset(() => useRough.getState().clear())
