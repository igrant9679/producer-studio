// Plays a project outside the editor (the rough cut): the same renderer as the editor's canvas and the export, with a
// clock of its own that waits while media loads and follows what is playing.
import { StageRenderer, projectDuration, type Project } from '@producer/core'
import { Pause, Play } from 'lucide-react'
import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react'
import { makeResolver } from '../../editor/media'
import { formatTime } from '../util'

export interface RoughPlayerHandle {
  /** Go to a moment, seconds; it stops there. */
  seek: (t: number) => void
  pause: () => void
}

/** Share of the gap to the media's own time closed each frame (as the editor's clock does). */
const FOLLOW = 0.2

export const RoughPlayer = forwardRef<RoughPlayerHandle, { project: Project; onTime?: (t: number) => void; label?: string }>(function RoughPlayer({ project, onTime, label = 'Place in the rough cut' }, ref) {
  const box = useRef<HTMLDivElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const renderer = useRef<StageRenderer | null>(null)
  const at = useRef(0)
  const buffering = useRef(false)
  const tell = useRef(onTime)
  tell.current = onTime
  const [scale, setScale] = useState(0)
  const [time, setTime] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [waiting, setWaiting] = useState(false)
  const end = projectDuration(project)

  const show = (t: number) => {
    at.current = Math.max(0, Math.min(end, t))
    renderer.current?.render(at.current)
    setTime(at.current)
    tell.current?.(at.current)
  }
  useImperativeHandle(ref, () => ({
    seek: (t) => {
      setPlaying(false)
      show(t)
    },
    pause: () => setPlaying(false),
  }))

  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const fit = () => setScale(Math.min(el.clientWidth / project.width, el.clientHeight / project.height))
    const ro = new ResizeObserver(fit)
    ro.observe(el)
    fit()
    return () => ro.disconnect()
  }, [project.width, project.height])

  useEffect(() => {
    const resolve = makeResolver(() => project)
    const r = new StageRenderer(stage.current!, project, {
      mode: 'preview',
      resolveUrl: (id, kind) => resolve(id, kind === 'media' ? 'proxy' : kind),
      onBuffering: (b) => {
        buffering.current = b
        setWaiting(b)
      },
    })
    renderer.current = r
    show(Math.min(at.current, end))
    let alive = true
    void document.fonts?.ready.then(() => alive && r.render(at.current))
    return () => {
      alive = false
      renderer.current = null
      buffering.current = false
      setPlaying(false)
      setWaiting(false)
      r.destroy()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project])

  useEffect(() => {
    const r = renderer.current
    if (!r || !playing) return
    let raf = 0
    let last = 0
    r.setPlaying(true, 1)
    const tick = (now: number) => {
      const dt = last ? Math.min(0.1, (now - last) / 1000) : 0
      last = now
      if (!buffering.current) {
        let t = at.current + dt
        const m = r.mediaClock()
        if (m !== undefined && Math.abs(m - t) < 1) t += (m - t) * FOLLOW
        show(t)
        if (at.current >= end) return setPlaying(false)
      } else r.render(at.current)
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(raf)
      r.setPlaying(false, 1)
      if (renderer.current === r) r.render(at.current)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, project])

  const toggle = () => {
    if (!playing && at.current >= end - 0.05) show(0)
    setPlaying(!playing)
  }
  return (
    <div className="ps-rough-player">
      <div ref={box} className="ps-rough-screen" style={{ aspectRatio: `${project.width} / ${project.height}`, ['--shape' as string]: project.width / project.height }} onClick={toggle}>
        <div style={{ position: 'absolute', left: '50%', top: '50%', width: project.width, height: project.height, transform: `translate(-50%, -50%) scale(${scale})` }}>
          <div ref={stage} style={{ width: project.width, height: project.height }} aria-hidden />
        </div>
        {!playing && time === 0 && <span className="ps-rough-play" aria-hidden><Play size={26} fill="currentColor" /></span>}
        {playing && waiting && <span className="ps-rough-wait" role="status">Loading…</span>}
      </div>
      <div className="ps-rough-bar">
        <button className="btn ghost sm icon" onClick={toggle} aria-label={playing ? 'Pause' : 'Play'}>{playing ? <Pause size={15} /> : <Play size={15} />}</button>
        <input type="range" className="ps-range" min={0} max={end} step={0.05} value={time} onChange={(e) => show(Number(e.target.value))} aria-label={label} aria-valuetext={`${formatTime(time)} of ${formatTime(end)}`} />
        <span className="ps-rough-time">{formatTime(time)} / {formatTime(end)}</span>
      </div>
    </div>
  )
})
