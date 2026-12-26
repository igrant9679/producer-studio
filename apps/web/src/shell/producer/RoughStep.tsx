// ⑤ The rough cut (roadmap step 39): watch the video before anything is paid for, say what is wrong where it is wrong,
// change or drop a scene, and only then make it. Sketches stand where a picture, a clip or a drawing would cost money.
import { DRAWING_STYLES, drawingStyleOf, needsSketch, roughSceneKey, type RoughCutView, type ScriptScene } from '@producer/core'
import clsx from 'clsx'
import { Clapperboard, MessageSquare, Pencil, RefreshCw, RotateCcw, Square, Trash2, Undo2 } from 'lucide-react'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { api } from '../../lib/api'
import { toast } from '../../lib/toast'
import { Progress, Spinner } from '../ui'
import { formatTime } from '../util'
import { TellUs } from '../problem/ReportProblem'
import { problemOfRun } from '../problem/problemStore'
import { RoughPlayer, type RoughPlayerHandle } from './RoughPlayer'
import { useRough } from './roughStore'
import { VISUAL_KIND_INFO } from './sceneVisuals'
import { insertScene, removeScene, updateScene, type WizardState } from './wizardLogic'
import { cancelRun, useWizard } from './wizardStore'

/** What a scene will show, in a few words. */
export function sceneShows(sc: ScriptScene, s: Pick<WizardState, 'brief'>): string {
  const k = sc.visual?.kind
  if (!k || k === 'footage') return 'Its words'
  return `${VISUAL_KIND_INFO[k].label}${needsSketch(sc, s.brief) ? ', not made yet' : ''}`
}

/** The scene on screen at `t` (the title card counts as the first scene, the closing card as the last). */
export function sceneAt(view: Pick<RoughCutView, 'scenes'>, t: number): RoughCutView['scenes'][number] | undefined {
  return view.scenes.find((x) => t < x.end) ?? view.scenes[view.scenes.length - 1]
}

export default function RoughStep({ s, onRough, card }: { s: WizardState; onRough: (opts?: { renarrate?: string[] }) => void; /** The review step's editor for one scene. */ card: (scene: ScriptScene, index: number) => ReactNode }) {
  const r = s.run
  const rough = useRough()
  const mine = rough.projectId === s.projectId
  const view = mine ? rough.view : undefined
  useEffect(() => {
    if (s.projectId && r.status !== 'running') void useRough.getState().load(s.projectId)
  }, [s.projectId, r.status])
  if (r.status === 'running')
    return (
      <div className="ps-wz-body ps-gen">
        <div className="ps-gen-orb" aria-hidden><Clapperboard size={32} /></div>
        <h2>Making a rough cut</h2>
        <p className="ps-gen-line" aria-live="polite">{r.message}</p>
        <div style={{ width: '100%', maxWidth: 440, margin: '4px auto 20px' }}><Progress value={r.progress ?? -1} /></div>
        <p className="muted" style={{ fontSize: '0.8125rem', margin: '0 0 12px' }}>About a minute for a short video. You can leave this page: it keeps going.</p>
        <button className="btn" onClick={cancelRun}><Square size={13} /> Stop</button>
      </div>
    )
  const failed = r.status === 'error' && r.phase === 'rough' ? r.error : undefined
  const paused = !!r.interrupted && r.phase === 'rough'
  if (!view || failed || paused) {
    const loading = mine && rough.loading && !failed
    return (
      <div className="ps-wz-body ps-gen">
        <div className="ps-gen-orb" aria-hidden><Clapperboard size={32} /></div>
        <h2>{failed ? 'The rough cut wasn’t made' : 'Watch it before it’s made'}</h2>
        <p className="ps-gen-line" role={failed ? 'alert' : undefined}>
          {failed ?? (paused ? r.message : mine && rough.error ? rough.error : 'A rough cut has the voice, the music and the captions, the stock and library pictures the video would use, and a sketch where a picture, a clip or a drawing would cost money. Change what’s wrong, then make it.')}
        </p>
        {loading ? <Spinner size={20} /> : (
          <button className="btn primary" onClick={() => onRough()}>
            {failed ? <><RotateCcw size={15} /> Try again</> : paused ? <><RefreshCw size={15} /> Resume</> : <><Clapperboard size={15} /> See a rough cut</>}
          </button>
        )}
        {failed && !loading && <TellUs className="btn" ask={problemOfRun(s, 'ai.produce.rough')} what="the rough cut" />}
      </div>
    )
  }
  return <Watching s={s} view={view} card={card} />
}

function Watching({ s, view, card }: { s: WizardState; view: RoughCutView; card: (scene: ScriptScene, index: number) => ReactNode }) {
  const patch = useWizard((st) => st.patch)
  const player = useRef<RoughPlayerHandle>(null)
  const [t, setT] = useState(0)
  const [comment, setComment] = useState('')
  const [asking, setAsking] = useState<string>()
  const [error, setError] = useState<string>()
  const [done, setDone] = useState<{ sceneId: string; changed: string; was: ScriptScene }>()
  const [editing, setEditing] = useState<string>()
  const was = new Map(view.rough.scenes.map((x) => [x.id, roughSceneKey(x)]))
  const spans = new Map(view.scenes.map((x) => [x.id, x]))
  // the scene on screen, if it is still in the script
  const on = sceneAt(view, t)
  const here = on ? s.scenes.findIndex((x) => x.id === on.id) : -1
  const drawn = s.scenes.some((x) => x.visual?.kind === 'drawn')
  const box = useRef<HTMLTextAreaElement>(null)

  async function change() {
    const text = comment.trim()
    if (!text || !on || here < 0 || asking) return
    const before = s.scenes[here]
    player.current?.pause()
    setAsking(before.id)
    setError(undefined)
    setDone(undefined)
    try {
      const got = await api.produceRevise({ projectId: s.projectId!, brief: s.brief, scenes: s.scenes, sceneId: before.id, comment: text, at: Math.max(0, Math.round((t - on.start) * 10) / 10) })
      const cur = useWizard.getState().s
      if (cur.projectId !== s.projectId || !cur.scenes.some((x) => x.id === before.id)) return
      patch((st) => ({ scenes: updateScene(st.scenes, before.id, got.scene) }))
      setDone({ sceneId: before.id, changed: got.changed, was: before })
      setComment('')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setAsking(undefined)
    }
  }
  const number = (id: string) => s.scenes.findIndex((x) => x.id === id) + 1

  return (
    <div className="ps-wz-body">
      <div className="ps-wz-intro">
        <h2>Watch the rough cut</h2>
        <p>The voice, music and captions are the video’s own. Where a picture would cost money there’s a sketch, with a line saying what will be made.</p>
      </div>
      <div className="ps-rough">
        <RoughPlayer ref={player} project={view.project} onTime={setT} />
        <form
          className="ps-rough-say"
          onSubmit={(e) => {
            e.preventDefault()
            void change()
          }}
        >
          <label className="label" htmlFor="ps-rough-comment"><MessageSquare size={13} style={{ verticalAlign: -2 }} /> {here >= 0 ? `What should change at ${formatTime(t)}, in scene ${here + 1}?` : 'This scene was dropped from the script'}</label>
          <textarea
            id="ps-rough-comment"
            ref={box}
            className="input"
            rows={3}
            maxLength={1000}
            value={comment}
            disabled={here < 0}
            onFocus={() => player.current?.pause()}
            onChange={(e) => setComment(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void change()
            }}
            placeholder="Show the bakery from outside. Say this more simply. Just words here."
          />
          <div className="row" style={{ gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
            <button type="submit" className="btn sm primary" disabled={!comment.trim() || here < 0 || !!asking}>{asking ? <><Spinner size={13} /> Changing scene {number(asking)}…</> : 'Change the scene'}</button>
            <span className="muted" style={{ fontSize: '0.75rem' }}>Your AI changes only this scene. Update the rough cut to see it.</span>
          </div>
          {error && <div className="ps-alert" role="alert" style={{ marginTop: 10 }}>{error}</div>}
          {done && number(done.sceneId) > 0 && (
            <div className="ps-alert info" role="status" style={{ marginTop: 10, alignItems: 'center' }}>
              <span style={{ flex: 1 }}><strong>Scene {number(done.sceneId)}:</strong> {done.changed}</span>
              <button
                type="button"
                className="btn sm ghost"
                onClick={() => {
                  patch((st) => ({ scenes: updateScene(st.scenes, done.sceneId, { ...done.was, voice: done.was.voice, visual: done.was.visual }) }))
                  setDone(undefined)
                }}
              >
                <Undo2 size={13} /> Undo
              </button>
            </div>
          )}
          {!!view.rough.notes?.length && (
            <ul className="ps-rough-notes muted">
              {view.rough.notes.map((n) => <li key={n}>{n}</li>)}
            </ul>
          )}
        </form>
      </div>
      <div className="row ps-rough-head">
        <h3>Scenes</h3>
        <span className="spacer" />
        {drawn && (
          <label className="row" style={{ gap: 8, fontSize: '0.8125rem' }}>
            <span className="muted">Drawing style</span>
            <select className="input" style={{ width: 'auto' }} value={drawingStyleOf(s.brief.drawingStyle)} onChange={(e) => patch((st) => ({ brief: { ...st.brief, drawingStyle: e.target.value as WizardState['brief']['drawingStyle'] } }))}>
              {DRAWING_STYLES.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
            </select>
          </label>
        )}
      </div>
      <ol className="ps-rough-scenes">
        {s.scenes.map((sc, i) => {
          const span = spans.get(sc.id)
          const changed = was.get(sc.id) !== roughSceneKey(sc)
          return (
            <li key={sc.id} className={clsx(on?.id === sc.id && 'on')}>
              <div className="ps-rough-row">
                <button className="ps-rough-thumb" disabled={!span} onClick={() => span && player.current?.seek(span.start + Math.min(1.5, (span.end - span.start) / 2))} aria-label={span ? `Go to scene ${i + 1}, ${formatTime(span.start)}` : `Scene ${i + 1} isn’t in this rough cut yet`} aria-current={on?.id === sc.id || undefined}>
                  {span?.picture && !changed ? <img src={span.picture} alt="" loading="lazy" /> : <span>{i + 1}</span>}
                </button>
                <div className="ps-rough-words">
                  <strong>{sc.headline || sc.title || `Scene ${i + 1}`}</strong>
                  <span>{sc.narration}</span>
                  <span className="muted">{span ? `${formatTime(span.start)} · ` : ''}{sceneShows(sc, s)}{changed && <em className="ps-rough-flag">{was.has(sc.id) ? 'Changed' : 'New'}</em>}</span>
                </div>
                <button className="btn ghost sm" aria-expanded={editing === sc.id} onClick={() => setEditing(editing === sc.id ? undefined : sc.id)}><Pencil size={13} /> {editing === sc.id ? 'Close' : 'Edit'}</button>
                <button
                  className="btn ghost sm icon"
                  aria-label={`Drop scene ${i + 1}`}
                  title="Drop this scene"
                  disabled={s.scenes.length < 2}
                  onClick={() => {
                    patch((st) => ({ scenes: removeScene(st.scenes, sc.id) }))
                    toast(`Scene ${i + 1} dropped`, { label: 'Undo', run: () => patch((st) => (st.scenes.some((x) => x.id === sc.id) ? {} : { scenes: insertScene(st.scenes, i, sc) })) })
                  }}
                >
                  <Trash2 size={14} />
                </button>
              </div>
              {editing === sc.id && card(sc, i)}
            </li>
          )
        })}
      </ol>
    </div>
  )
}
