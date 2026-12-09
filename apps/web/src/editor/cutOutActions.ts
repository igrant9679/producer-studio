// The speaker cut out in the editor (part 6d): the person in front of graphics, and a new background behind a
// recording. Both ask the server to cut the person out of the part of the recording's file they need (Remove
// background's job; the server's built-in model unless the owner set a tool of their own), then lay the cut-out over the
// recording (core/cutOut.ts). The job shows on the recording's Clean up section, where Stop stops it.
import { type Asset, CUT_OUT_REFUSED, type Project, type NewBackground, type SmartJobResult, type TimeWindow, applyCutOut, cutOutSourceRange, findItem, footageUnder, itemEnd, topTrackOf } from '@producer/core'
import { api, waitForJob } from '../lib/api'
import { toast, toastError } from '../lib/toast'
import { demoBlocked } from './actions'
import { useSmart } from './smartActions'
import { useEditor } from './store'
import { useLibrary } from './uploads'

const S = () => useEditor.getState()

/** What the panels say before a cut-out starts. */
export const CUT_OUT_ABOUT = 'Your server cuts the person out: about three minutes for each minute of video. It works best with one person filling a good part of the picture; hair and fast hands can come out soft.'

function setRunning(itemId: string, r: { progress: number; message: string; jobId?: string } | null) {
  const { [itemId]: _, ...rest } = useSmart.getState().running
  useSmart.setState({ running: r ? { ...rest, [itemId]: { tool: 'removeBackground', ...r } } : rest })
}

/** Cut the person out of this part of the recording's file on the server: the cut-out, where it starts, and its note. */
async function cutOut(recordingId: string, range: { from: number; to: number }, what: string): Promise<{ asset: Asset; offset: number; note?: string } | null> {
  const f = findItem(S().project, recordingId)
  if (!f || !('assetId' in f.item)) return null
  if (useSmart.getState().running[recordingId]) {
    toast('This recording is already being processed')
    return null
  }
  setRunning(recordingId, { progress: 0, message: `${what}: starting` })
  try {
    const job = await api.smartTool(f.item.assetId, 'remove-background', { from: range.from, to: range.to })
    setRunning(recordingId, { progress: 0, message: `${what}: ${job.message}`, jobId: job.id })
    const done = await waitForJob<SmartJobResult>(job.id, (j) => useSmart.getState().running[recordingId] && setRunning(recordingId, { progress: j.progress, message: `${what}: ${j.message}`, jobId: job.id }))
    const result = done.result
    if (!result) throw new Error('The job ended without a cut-out')
    const recs = useLibrary.getState().records
    if (!recs.some((r) => r.asset.id === result.asset.asset.id)) useLibrary.setState({ records: [result.asset, ...recs] })
    return { asset: result.asset.asset, offset: result.offset, note: result.note }
  } catch (e) {
    if (!/cancelled/i.test(e instanceof Error ? e.message : '')) toastError(e, 'Couldn’t cut the person out')
    return null
  } finally {
    setRunning(recordingId, null)
  }
}

/** Lay a cut-out in, if the project is still the one it was made for and the recording is still there. */
function place(session: number, recordingId: string, assetId: string, run: () => ReturnType<typeof applyCutOut>, label: string, note?: string) {
  const now = S()
  if (now.session !== session) return toast('The cut-out is in the media library')
  const cur = findItem(now.project, recordingId)?.item
  if (!cur || !('assetId' in cur) || cur.assetId !== assetId) return toast('The recording changed meanwhile, so the cut-out is in the media library')
  const r = run()
  if (r.refused) return toast(CUT_OUT_REFUSED[r.refused])
  now.commit(r.project, label)
  toast(`${label}. ${note ?? ''} Undo takes it off.`.replace(/\s+/g, ' '))
}

/** Of these clips, the ones with a recording under them that the person can be cut out of (for the right-click menu). */
export function personInFrontTargets(p: Project, ids: string[]): string[] {
  return ids.filter((id) => {
    const it = findItem(p, id)?.item
    if (!it || it.type === 'audio' || it.type === 'caption' || it.type === 'adjustment') return false
    return footageUnder(p, [id]).some((u) => !('refused' in cutOutSourceRange(p, u.recordingId, u.windows)))
  })
}

/**
 * Put the person in front of these graphics: for the times they are on, the recording under them is cut out and laid
 * on a track above them, so they sit behind the speaker.
 */
export async function putPersonInFront(graphicIds: string[]) {
  if (demoBlocked('Cutting the person out')) return
  const p = S().project
  const under = footageUnder(p, graphicIds)
  if (!under.length) return toast(CUT_OUT_REFUSED['no-footage'])
  const above = topTrackOf(p, graphicIds)
  const session = S().session
  for (const u of under) {
    const range = cutOutSourceRange(S().project, u.recordingId, u.windows)
    if ('refused' in range) {
      toast(CUT_OUT_REFUSED[range.refused])
      continue
    }
    const rec = findItem(S().project, u.recordingId)?.item
    if (!rec || !('assetId' in rec)) continue
    const made = await cutOut(u.recordingId, range, 'Cutting the person out')
    if (!made) return
    place(session, u.recordingId, rec.assetId, () => applyCutOut(S().project, { recordingId: u.recordingId, asset: made.asset, offset: made.offset, windows: u.windows, aboveTrackId: above && S().project.tracks.some((t) => t.id === above) ? above : topTrackOf(S().project, graphicIds) }), 'Person in front', made.note)
  }
}

/** A new background behind the person for the whole clip: a colour, a blur of the clip itself, or a picture. */
export async function newBackground(itemId: string, background: NewBackground) {
  if (demoBlocked('A new background')) return
  const f = findItem(S().project, itemId)
  if (!f || !('assetId' in f.item)) return
  const windows: TimeWindow[] = [{ start: f.item.start, end: itemEnd(f.item) }]
  const range = cutOutSourceRange(S().project, itemId, windows)
  if ('refused' in range) return toast(CUT_OUT_REFUSED[range.refused])
  const session = S().session
  const assetId = f.item.assetId
  const made = await cutOut(itemId, range, 'Cutting the person out')
  if (!made) return
  place(session, itemId, assetId, () => applyCutOut(S().project, { recordingId: itemId, asset: made.asset, offset: made.offset, windows, background }), 'New background', made.note)
}
