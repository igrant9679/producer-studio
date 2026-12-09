// What's new (asked for on 9 Dec 2026): a banner at the top of the app with the changes made since the person last
// closed it, and a window with two views, "Since you were last here" and "This week". The changes are listed in
// packages/core/src/whatsNew.ts; when they last closed it is kept on their account (GET/POST /api/account/whats-new),
// so it follows them between devices. Closing the banner, or "Got it" in the window, marks everything shown as seen.
// The window can be opened at any time from the account menu → What's new.
import { type WhatsNewEntry, whatsNewSince, whatsNewThisWeek } from '@producer/core'
import { Sparkles, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { create } from 'zustand'
import { accountApi } from '../lib/accountApi'
import { Modal, TabPanel, Tabs } from './ui'

type View = 'since' | 'week'

interface WhatsNewState {
  /** When they last closed it (ms); undefined until loaded (or when it couldn't be read: no banner then). */
  seenAt?: number
  open: boolean
  view: View
  load: () => Promise<void>
  show: (view?: View) => void
  hide: () => void
  /** Everything live now counts as seen. */
  markSeen: () => Promise<void>
}

export const useWhatsNew = create<WhatsNewState>((set, get) => ({
  open: false,
  view: 'since',
  load: async () => {
    try {
      set({ seenAt: (await accountApi.whatsNew()).seenAt })
    } catch {
      /* signed out, or an older server: no banner */
    }
  },
  show: (view) => {
    const seenAt = get().seenAt
    const fresh = seenAt === undefined ? [] : whatsNewSince(seenAt, Date.now())
    set({ open: true, view: view ?? (fresh.length ? 'since' : 'week') })
  },
  hide: () => set({ open: false }),
  markSeen: async () => {
    const at = Date.now()
    // hide it straight away; the account catches up (a failure only means it shows again next time)
    set((s) => ({ seenAt: Math.max(s.seenAt ?? 0, at) }))
    try {
      set({ seenAt: (await accountApi.whatsNewSeen(at)).seenAt })
    } catch {
      /* shown again on the next visit */
    }
  },
}))

/** "3 new things" / "1 new thing". */
export function newThings(n: number): string {
  return `${n} new thing${n === 1 ? '' : 's'}`
}

/** The banner: only while something went live since they last closed it. */
export function WhatsNewBanner() {
  const seenAt = useWhatsNew((s) => s.seenAt)
  const { load, show, markSeen } = useWhatsNew.getState()
  useEffect(() => {
    if (useWhatsNew.getState().seenAt === undefined) void load()
  }, [load])
  if (seenAt === undefined) return null
  const fresh = whatsNewSince(seenAt, Date.now())
  if (!fresh.length) return null
  const shown = fresh.slice(0, 3)
  return (
    <div className="ps-whatsnew-banner" role="region" aria-label="What’s new">
      <Sparkles size={16} aria-hidden />
      <div className="ps-whatsnew-text">
        <b>{newThings(fresh.length)} since you were last here:</b> {shown.map((e) => e.title).join(' · ')}
        {fresh.length > shown.length ? ` and ${fresh.length - shown.length} more` : ''}
      </div>
      <button type="button" className="btn sm" onClick={() => show('since')}>
        See what’s new
      </button>
      <button type="button" className="btn ghost icon sm" aria-label="Close what’s new" data-tip="Close: these won’t show again" onClick={() => void markSeen()}>
        <X size={15} />
      </button>
    </div>
  )
}

/** The window: since they were last here, or this week. Mounted once at the app's root. */
export function WhatsNewModal() {
  const open = useWhatsNew((s) => s.open)
  const view = useWhatsNew((s) => s.view)
  const seenAt = useWhatsNew((s) => s.seenAt)
  const [now] = useState(() => Date.now())
  if (!open) return null
  const { hide, markSeen } = useWhatsNew.getState()
  const since = seenAt === undefined ? [] : whatsNewSince(seenAt, now)
  const week = whatsNewThisWeek(now)
  const list = view === 'since' ? since : week
  const close = () => {
    // reading the changes since they were last here counts as seeing them
    if (since.length) void markSeen()
    hide()
  }
  return (
    <Modal
      title="What’s new"
      onClose={close}
      width={620}
      className="ps-whatsnew"
      footer={
        <button type="button" className="btn primary" onClick={close}>
          Got it
        </button>
      }
    >
      <Tabs<View>
        id="ps-whatsnew-tabs"
        label="Which changes"
        value={view}
        onChange={(v) => useWhatsNew.setState({ view: v })}
        tabs={[
          { id: 'since', label: `Since you were last here (${since.length})` },
          { id: 'week', label: `This week (${week.length})` },
        ]}
      />
      <TabPanel tabs="ps-whatsnew-tabs" value={view} className="ps-whatsnew-list">
        {list.length ? (
          <ul>
            {list.map((e) => (
              <WhatsNewItem key={e.id} entry={e} now={now} />
            ))}
          </ul>
        ) : (
          <p className="muted">{view === 'since' ? 'Nothing new since you were last here.' : 'Nothing new this week.'}</p>
        )}
      </TabPanel>
    </Modal>
  )
}

function WhatsNewItem({ entry, now }: { entry: WhatsNewEntry; now: number }) {
  return (
    <li>
      <div className="ps-whatsnew-head">
        <b>{entry.title}</b>
        <span className="muted">{whenLive(entry.at, now)}</span>
      </div>
      <p>{entry.text}</p>
      {entry.where && (
        <p className="ps-whatsnew-where">
          <span className="muted">Where: </span>
          {entry.where}
        </p>
      )}
    </li>
  )
}

/** "Today", "Yesterday", or "Mon 8 Dec", in the person's own time zone. */
export function whenLive(at: string, now: number): string {
  const d = new Date(at)
  if (!Number.isFinite(d.getTime())) return ''
  const day = (t: Date) => new Date(t.getFullYear(), t.getMonth(), t.getDate()).getTime()
  const days = Math.round((day(new Date(now)) - day(d)) / 86_400_000)
  if (days === 0) return 'Today'
  if (days === 1) return 'Yesterday'
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
}
