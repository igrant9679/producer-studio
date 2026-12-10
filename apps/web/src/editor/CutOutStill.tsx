// The cut-out on one still (part 6d's leftover): before minutes of processing, the server cuts the person out of the
// frame under the playhead with the same model, in a second or two, and the panel shows them over the chosen
// background, so the edge (hair, hands, a second person) can be judged first. Nothing is added to the project.
import { type NewBackground, type VideoItem, clipSourceAt, itemEnd, sourceSpan } from '@producer/core'
import { Loader2, X } from 'lucide-react'
import { type CSSProperties, useEffect, useRef, useState } from 'react'
import { type CutOutStillResult, api } from '../lib/api'
import { demoBlocked } from './actions'
import { assetUrl } from './media'
import { useEditor } from './store'

/** Seconds into the clip's file the still is taken at: the frame under the playhead when it is on the clip, else its middle. */
export function stillTime(item: VideoItem, playhead: number): number {
  const local = playhead >= item.start && playhead < itemEnd(item) ? playhead - item.start : item.duration / 2
  return Math.max(0, Math.round(clipSourceAt(item, local) * 1000) / 1000)
}

/** About how long the whole clip's cut-out takes, in words (measured: about 3.3 minutes for each minute of video). */
export function wholeClipTime(item: VideoItem): string {
  const minutes = (sourceSpan(item) * 3.3) / 60
  if (minutes <= 1) return 'about a minute or less'
  return `about ${Math.round(minutes)} minutes`
}

/**
 * The background blur as the export draws it (core/evaluate.ts: 20 px at 100 on a 1080p canvas), in the still's own
 * width (cqi), so a small still is blurred as much, for its size, as the video will be.
 */
export function blurInStill(amount: number, width: number, height: number): string {
  const px1080 = (20 * Math.max(1, Math.min(100, amount))) / 100
  return `${((px1080 / 1080) * (Math.min(width, height) / width) * 100).toFixed(3)}cqi`
}

const clock = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`

type State = { status: 'idle' } | { status: 'working' } | { status: 'done'; r: CutOutStillResult } | { status: 'failed'; message: string }

export function CutOutStill({ item, background, why }: { item: VideoItem; background: NewBackground; why?: string }) {
  const playhead = useEditor((s) => s.playhead)
  const [state, setState] = useState<State>({ status: 'idle' })
  const [before, setBefore] = useState(false)
  // the answer to the latest ask only, and none once the clip shows another recording
  const asked = useRef(0)
  useEffect(() => {
    asked.current++
    setState({ status: 'idle' })
  }, [item.assetId])

  const take = async () => {
    if (demoBlocked('the cut-out preview')) return
    const n = ++asked.current
    setState({ status: 'working' })
    setBefore(false)
    try {
      const r = await api.cutOutStill(item.assetId, { at: stillTime(item, playhead) })
      if (asked.current === n) setState({ status: 'done', r })
    } catch (e) {
      if (asked.current === n) setState({ status: 'failed', message: e instanceof Error ? e.message : String(e) })
    }
  }

  const working = state.status === 'working'
  const done = state.status === 'done' ? state.r : null
  const picture = background.type === 'image' ? assetUrl(background.asset, background.asset.id, 'media') : undefined
  return (
    <div className="ed-still-wrap">
      <div className="ed-smart-tool">
        <button type="button" className="btn sm" disabled={!!why || working} onClick={() => void take()} title="Cut the person out of the frame under the playhead (or the clip’s middle) to see the edge before the whole clip">
          {done ? 'Preview again at the playhead' : 'Preview on a still'}
        </button>
        {working && (
          <span className="why" role="status">
            <Loader2 size={12} className="spin" aria-hidden /> Cutting out one frame…
          </span>
        )}
      </div>
      {state.status === 'failed' && (
        <p className="ed-note" role="alert">
          Couldn’t preview the cut-out: {state.message}
        </p>
      )}
      {done && (
        <figure className="ed-still" aria-label="The cut-out on a still">
          <div className="ed-still-pic" style={{ aspectRatio: `${done.width} / ${done.height}` } as CSSProperties}>
            {!before && background.type === 'color' && <div className="ed-still-bg" data-testid="still-colour" style={{ background: background.color }} />}
            {!before && background.type === 'blur' && <img className="ed-still-bg blur" alt="" src={done.frame} style={{ filter: `blur(${blurInStill(background.amount, done.width, done.height)})` }} />}
            {!before && background.type === 'image' && <img className="ed-still-bg" alt="" src={picture} />}
            <img className="ed-still-fg" alt={before ? 'The frame as recorded' : 'The person cut out, over the new background'} src={before ? done.frame : done.cutout} />
          </div>
          <figcaption className="ed-note">
            The frame at {clock(done.at)} in the file, cut out in {(done.ms / 1000).toFixed(1)} s. The whole clip takes {wholeClipTime(item)}. {done.note ?? ''}
          </figcaption>
          <div className="ed-still-actions">
            <button type="button" className="btn sm" aria-pressed={before} onClick={() => setBefore((b) => !b)}>
              {before ? 'Show the cut-out' : 'Show the frame as recorded'}
            </button>
            <button type="button" className="ed-mini" aria-label="Close the preview" title="Close" onClick={() => setState({ status: 'idle' })}>
              <X size={12} />
            </button>
          </div>
        </figure>
      )}
    </div>
  )
}
