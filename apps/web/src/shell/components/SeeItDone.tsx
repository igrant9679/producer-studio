// "See it done" on a new space's first screen (roadmap step 38): a short video of each job, made by Producer, for the
// ones an operator chose to show. None chosen, an older server or a desktop: nothing is here.
import type { ShownDemo } from '@producer/core'
import { Play } from 'lucide-react'
import { useEffect, useState } from 'react'
import { onboardingApi } from '../../lib/studioApi'
import { Modal } from '../ui'
import '../pages/demos.css'

export function SeeItDone() {
  const [demos, setDemos] = useState<ShownDemo[]>([])
  const [open, setOpen] = useState<ShownDemo>()
  useEffect(() => {
    let alive = true
    onboardingApi.demos().then((r) => alive && setDemos(r.demos ?? []), () => undefined)
    return () => {
      alive = false
    }
  }, [])
  if (!demos.length) return null
  return (
    <div className="ps-demo-watch" role="group" aria-label="See it done">
      <span className="muted">See it done:</span>
      {demos.map((d) => (
        <button key={d.id} type="button" className="btn sm" onClick={() => setOpen(d)}>
          <Play size={12} aria-hidden /> {d.title} <span className="muted">{Math.round(d.seconds)} s</span>
        </button>
      ))}
      {open && (
        <Modal title={open.title} subtitle={open.line} width={860} onClose={() => setOpen(undefined)}>
          <video className="ps-demo-player" controls autoPlay poster={`/api/demos/${open.id}/poster?v=${open.at}`} src={`/api/demos/${open.id}/video?v=${open.at}`} aria-label={open.title} />
        </Modal>
      )}
    </div>
  )
}
