// Somebody approved a video, or asked for changes, on a share link (roadmap step 18): tell the people whose link or
// project it is, wherever they are in Producer, and in a browser notification while they look at something else.
import type { ReviewEvent } from '@producer/core'
import { browserNotify } from './notify'
import { onUserReset, useSession } from './session'
import { toast } from './toast'

/** The editor and the app around it can both hear the same event. */
const told = new Set<string>()
onUserReset(() => told.clear())

export function decisionText(ev: ReviewEvent): string {
  const d = ev.decision!
  return `${d.name} ${d.verdict === 'approved' ? 'approved' : 'asked for changes on'} “${ev.projectName}”`
}

export function tellDecision(ev: ReviewEvent, o: { open?: () => void; anyone?: boolean } = {}) {
  const me = useSession.getState().user?.id
  if (!ev.decision || !me || told.has(ev.decision.id)) return
  if (!o.anyone && !ev.to?.includes(me)) return
  told.add(ev.decision.id)
  const text = decisionText(ev)
  toast(text, o.open ? { label: ev.decision.verdict === 'changes' ? 'See the notes' : 'Open', run: o.open } : undefined)
  void browserNotify(text, ev.decision.note ?? 'Producer Studio', () => o.open?.(), 'producer-review')
}
