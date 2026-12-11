// Record now in the desktop app (roadmap step 10, part 10c): "Zoom to where I was working". Record now keeps where the
// mouse was (for a whole-screen recording) until the recording is uploaded; the editor then puts the zooms on the
// recording once it is on the timeline, as one undoable edit. The handover is the tab's session storage, keyed by
// the recording's asset id, used once.
import { type CursorSample, applyCursorZooms, focusSpans, zoomCurve } from '@producer/core'
import { toast } from '../lib/toast'
import { useEditor } from './store'

const KEY = (assetId: string) => `producer.zoom.${assetId}`

export interface WaitingZoom {
  samples: CursorSample[]
  duration: number
}

/** Keep the mouse's path for a recording just uploaded, for the editor to put on. */
export function keepZoomsFor(assetId: string, z: WaitingZoom) {
  try {
    sessionStorage.setItem(KEY(assetId), JSON.stringify(z))
  } catch {
    /* storage full or off: no zooms, the recording is fine */
  }
}

/** The zooms waiting for a recording, taken (so a reload doesn't put them on again). */
export function takeZoomsFor(assetId: string): WaitingZoom | null {
  try {
    const raw = sessionStorage.getItem(KEY(assetId))
    if (!raw) return null
    sessionStorage.removeItem(KEY(assetId))
    const z = JSON.parse(raw) as WaitingZoom
    return Array.isArray(z.samples) && z.duration > 0 ? z : null
  } catch {
    return null
  }
}

/** How many zooms a path gives (Record now says so before the recording is used). */
export const zoomCount = (z: WaitingZoom) => focusSpans(z.samples, z.duration).length

/** Put the waiting zooms on the recording now on the timeline: one edit, Undo takes it off. */
export function putWaitingZooms(assetId: string): number {
  const z = takeZoomsFor(assetId)
  if (!z) return 0
  const spans = focusSpans(z.samples, z.duration)
  if (!spans.length) return 0
  const s = useEditor.getState()
  const after = applyCursorZooms(s.project, assetId, zoomCurve(spans, z.duration))
  if (after === s.project) return 0
  s.commit(after, 'Zoom to where I was working')
  toast(`${spans.length} ${spans.length === 1 ? 'zoom' : 'zooms'} to where you were working put on. They are keyframes you can change; Undo takes them off.`)
  return spans.length
}
