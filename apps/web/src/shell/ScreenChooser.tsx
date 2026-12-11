// Record now in the desktop app (roadmap step 10, part 10c): the app's own chooser of what to share (Windows gives an
// Electron app none), a small picture of each screen and window. A whole screen also gets "Zoom to where I was working".
import clsx from 'clsx'
import { Check, Monitor } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { CaptureSource, DesktopCapture } from '../lib/recorder'
import { Spinner } from './ui'

export function ScreenChooser({ capture, onPick, onCancel, zooms = true }: { capture: DesktopCapture; onPick: (s: CaptureSource) => void; onCancel: () => void; zooms?: boolean }) {
  const [list, setList] = useState<CaptureSource[] | null>(null)
  const [sel, setSel] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    capture
      .sources()
      .then((l) => {
        if (!alive) return
        setList(l)
        setSel(l.find((s) => s.kind === 'screen')?.id ?? l[0]?.id ?? null)
      })
      .catch(() => alive && setList([]))
    return () => {
      alive = false
    }
  }, [capture])
  const picked = list?.find((s) => s.id === sel)
  if (!list)
    return (
      <p role="status">
        <Spinner /> Finding your screens and windows…
      </p>
    )
  if (!list.length) return <p className="ps-rec-problem" role="alert">No screen or window can be recorded. On a Mac, allow Producer Studio under System Settings → Privacy &amp; Security → Screen Recording, then try again.</p>
  return (
    <div className="ps-rec-sources">
      <div className="ps-rec-source-grid" role="radiogroup" aria-label="What to share">
        {list.map((s) => (
          <button key={s.id} role="radio" aria-checked={sel === s.id} className={clsx('ps-rec-source', sel === s.id && 'on')} onClick={() => setSel(s.id)} onDoubleClick={() => onPick(s)}>
            <img src={s.thumbnail} alt="" />
            <span>
              {s.kind === 'screen' && <Monitor size={13} />} {s.name}
            </span>
            {sel === s.id && <Check className="ps-rec-source-check" size={14} strokeWidth={3} />}
          </button>
        ))}
      </div>
      {zooms && <p className="muted">{picked?.kind === 'window' ? 'A window records just that window. Choose a whole screen to have Producer zoom to where you were working.' : 'A whole screen: Producer notes where your mouse settles, to zoom there afterwards.'}</p>}
      <div className="row">
        <button className="btn primary" disabled={!picked} onClick={() => picked && onPick(picked)}>
          Share this
        </button>
        <button className="btn ghost" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  )
}
