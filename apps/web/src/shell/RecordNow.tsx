// Recording in Producer (roadmap step 10, parts 10a and 10b; plans/next-roadmap.md on the reports branch). New video →
// Edit my recording → Record now: the camera, the screen, or the screen with the camera in a corner bubble, with a
// teleprompter at the top of the picture, under the camera. Stop, watch it back, Record again or Use this recording
// (an ordinary upload, then Edit my recording). The pieces are kept in the browser's storage as they are made
// (lib/recorder.ts), so a closed tab or a crash offers what was left the next time. Step 28: on a phone or tablet the
// window fills the screen, the front or back camera and an upright or sideways picture are offered, the screen stays on
// while recording, and a tap on the teleprompter holds it.
import { type CursorSample, PROMPTER_SCRIPT, focusSpans, scriptPrice } from '@producer/core'
import clsx from 'clsx'
import { Camera, Circle, FlipHorizontal, Mic, Monitor, MonitorPlay, Pause, Play, RectangleHorizontal, RectangleVertical, RotateCcw, Sparkles, Square, SwitchCamera, Upload } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usableScriptAi } from '../editor/FinishCheck'
import type { WaitingZoom } from '../editor/cursorZoomActions'
import { api, waitForJob, type RecordScript } from '../lib/api'
import {
  MAX_RECORD_MINUTES,
  PROMPTER_WPM,
  type CaptureSource,
  type ChunkStore,
  type Facing,
  type Shape,
  cameraConstraints,
  type MiniRecorder,
  type RecordKind,
  clock,
  prompterWord,
  recorderDeps,
  recordingName,
  scriptSeconds,
  scriptWords,
  ticker,
} from '../lib/recorder'
import { toastError } from '../lib/toast'
import { ScreenChooser } from './ScreenChooser'
import { systemApi } from './system'
import { Modal, Progress, Spinner } from './ui'
import './record-now.css'

const KINDS: Array<{ id: RecordKind; label: string; icon: typeof Camera }> = [
  { id: 'camera', label: 'Camera', icon: Camera },
  { id: 'screen', label: 'Screen', icon: Monitor },
  { id: 'both', label: 'Screen and camera', icon: MonitorPlay },
]

const SCRIPT_KEY = 'producer.prompter.script'
const SIZES = [28, 36, 46, 58]

type Phase = { at: 'setup' } | { at: 'count'; n: number } | { at: 'rec' } | { at: 'review'; blob: Blob; url: string; mime: string; session: string; seconds: number; startedAt: number; zoom?: WaitingZoom }
type Left = { session: string; startedAt: number; mime: string; bytes: number }

const sizeWords = (bytes: number) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`)
const whenWords = (t: number) => new Date(t).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })

/** "Write it for me": the price in words ("roughly $0.01", "on your own Claude plan"), '' when no price is known. */
export function scriptPriceWords(ai: { provider: string; model?: string }, minutes: number): string {
  if (ai.provider === 'claude-cli') return 'on your own Claude plan'
  const usd = scriptPrice(ai.provider, ai.model, minutes)
  if (!(usd > 0)) return ''
  return `roughly $${usd < 0.01 ? '0.01' : usd.toFixed(2)}`
}

export function RecordNow({ workspaceId, onUse, onBack }: { workspaceId: string; onUse: (file: File, extra?: { zoom?: WaitingZoom }) => Promise<boolean>; onBack: () => void }) {
  const deps = recorderDeps
  const desktop = deps.desktop()
  const handheld = useMemo(() => deps.handheld(), [deps])
  const [facing, setFacing] = useState<Facing>('user')
  const [shape, setShape] = useState<Shape>('upright')
  // the desktop app: its own chooser, and (for a whole screen) where the mouse settles, for the zooms
  const [choosing, setChoosing] = useState(false)
  const follow = useRef(false)
  const [zoomOn, setZoomOn] = useState(true)
  const store = useRef<ChunkStore>(deps.store())
  const [kind, setKind] = useState<RecordKind>('camera')
  const [phase, setPhase] = useState<Phase>({ at: 'setup' })
  const [preview, setPreview] = useState<MediaStream | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [cams, setCams] = useState<MediaDeviceInfo[]>([])
  const [mics, setMics] = useState<MediaDeviceInfo[]>([])
  const [cam, setCam] = useState('')
  const [mic, setMic] = useState('')
  const [level, setLevel] = useState(0)
  const [paused, setPaused] = useState(false)
  const [seconds, setSeconds] = useState(0)
  const [left, setLeft] = useState<Left[]>([])
  const [using, setUsing] = useState(false)
  // the teleprompter
  const [script, setScript] = useState(() => {
    try {
      return localStorage.getItem(SCRIPT_KEY) ?? ''
    } catch {
      return ''
    }
  })
  const [wpm, setWpm] = useState(PROMPTER_WPM.start)
  const [mirror, setMirror] = useState(false)
  const [size, setSize] = useState(handheld ? 0 : 1)
  const [prompt, setPrompt] = useState({ word: 0, held: false })
  const parts = useRef<{ screen?: MediaStream; camera?: MediaStream; composed?: { stop: () => void } }>({})
  const rec = useRef<{ r: MiniRecorder; session: string; chunks: Blob[]; puts: Promise<void>[]; mime: string; ms: number; last: number; stop: () => void } | null>(null)
  const pace = useRef({ from: 0, since: 0, secs: 0 })
  const words = useMemo(() => scriptWords(script), [script])
  const supported = deps.available()

  useEffect(() => {
    try {
      localStorage.setItem(SCRIPT_KEY, script)
    } catch {
      /* private window */
    }
  }, [script])

  // what was left from before
  useEffect(() => {
    let alive = true
    store.current
      .sessions()
      .then((s) => alive && setLeft(s.filter((x) => x.pieces > 0)))
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])

  const stopPreview = useCallback(() => {
    const p = parts.current
    p.composed?.stop()
    for (const s of [p.screen, p.camera]) s?.getTracks().forEach((t) => t.stop())
    parts.current = {}
    setPreview(null)
  }, [])
  useEffect(() => stopPreview, [stopPreview])

  /** Ask for what this kind records, and show it. */
  const turnOn = useCallback(
    async (k: RecordKind, camId = cam, micId = mic, look: { facing: Facing; shape: Shape } = { facing, shape }) => {
      stopPreview()
      setProblem(null)
      try {
        const audio: MediaTrackConstraints | boolean = micId ? { deviceId: { exact: micId }, echoCancellation: true, noiseSuppression: true } : { echoCancellation: true, noiseSuppression: true }
        const video = cameraConstraints({ camId: camId || undefined, handheld: handheld && k === 'camera', ...look })
        let out: MediaStream
        if (k === 'camera') {
          const c = await deps.userMedia({ video, audio })
          parts.current = { camera: c }
          out = c
        } else {
          const screen = await deps.screen()
          const c = await deps.userMedia(k === 'both' ? { video: { ...video, width: { ideal: 640 }, height: { ideal: 640 } }, audio } : { audio })
          parts.current = { screen, camera: c }
          let picture = screen
          if (k === 'both') {
            const composed = deps.compose(screen, c)
            if (composed) {
              parts.current.composed = composed
              picture = composed.stream
            }
          }
          out = deps.combine(picture, c)
          // the browser's own "Stop sharing" ends a recording
          screen.getVideoTracks()[0]?.addEventListener?.('ended', () => (rec.current ? rec.current.stop() : stopPreview()))
        }
        setPreview(out)
        const list = await deps.devices().catch(() => [] as MediaDeviceInfo[])
        setCams(list.filter((d) => d.kind === 'videoinput'))
        setMics(list.filter((d) => d.kind === 'audioinput'))
      } catch (e) {
        const name = (e as { name?: string })?.name
        setProblem(
          name === 'NotAllowedError' || name === 'SecurityError'
            ? k === 'camera'
              ? 'Your browser said no to the camera or microphone. Allow them for this site (the icon at the left of the address bar), then Try again.'
              : 'Nothing is shared yet. Choose a screen or window to share, and allow the microphone.'
            : name === 'NotFoundError' || name === 'OverconstrainedError'
              ? 'No camera or microphone was found. Plug one in, then Try again.'
              : name === 'NotReadableError'
                ? 'Another app is using the camera or microphone. Close it, then Try again.'
                : `The browser couldn’t start it (${e instanceof Error ? e.message : String(e)}).`,
        )
      }
    },
    [cam, deps, mic, stopPreview, facing, shape, handheld],
  )

  /** The other camera, or the other shape (phone and tablet). */
  const changeLook = (next: { facing?: Facing; shape?: Shape }) => {
    const look = { facing: next.facing ?? facing, shape: next.shape ?? shape }
    setFacing(look.facing)
    setShape(look.shape)
    void turnOn('camera', '', mic, look)
  }

  // the camera turns on by itself; sharing the screen needs a click (browsers ask for one)
  useEffect(() => {
    if (supported && kind === 'camera' && phase.at === 'setup') void turnOn('camera')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, supported])

  // the sound meter
  useEffect(() => {
    const track = preview?.getAudioTracks()[0]
    const AC = (globalThis as { AudioContext?: typeof AudioContext }).AudioContext
    if (!track || !AC) return
    const ac = new AC()
    const an = ac.createAnalyser()
    an.fftSize = 512
    ac.createMediaStreamSource(new MediaStream([track])).connect(an)
    const buf = new Uint8Array(an.fftSize)
    const id = setInterval(() => {
      an.getByteTimeDomainData(buf)
      let peak = 0
      for (const v of buf) peak = Math.max(peak, Math.abs(v - 128))
      setLevel(Math.min(1, peak / 100))
    }, 100)
    return () => {
      clearInterval(id)
      void ac.close().catch(() => undefined)
    }
  }, [preview])

  const begin = useCallback(async () => {
    if (!preview) return
    const mime = deps.mime()
    if (!mime) return setProblem('This browser can’t record video. Use Chrome, Edge or Safari, or upload a recording.')
    const startedAt = Date.now()
    const session = `r${startedAt.toString(36)}${Math.random().toString(36).slice(2, 6)}`
    await store.current.begin(session, mime, startedAt).catch(() => undefined)
    const r = deps.recorder(preview, mime)
    const state = { r, session, chunks: [] as Blob[], puts: [] as Promise<void>[], mime, ms: 0, last: Date.now(), stop: () => undefined as void }
    let i = 0
    r.ondataavailable = (e) => {
      if (!e.data?.size) return
      state.chunks.push(e.data)
      state.puts.push(store.current.put(session, i++, e.data).catch(() => undefined))
    }
    // where the mouse is, by the recording's own seconds (not while paused)
    const cursor: CursorSample[] = []
    // a screen alone: with the camera bubble drawn in, a zoom would cut the bubble off
    const cap = follow.current && kind === 'screen' ? desktop : undefined
    const stopMouse = cap
      ? ticker(100, () => {
          if (r.state !== 'recording') return
          const t = (state.ms + (Date.now() - state.last)) / 1000
          void cap
            .cursor()
            .then((pt) => pt && cursor.push({ t: Math.round(t * 1000) / 1000, x: pt.x, y: pt.y }))
            .catch(() => undefined)
        })
      : () => undefined
    const stopTick = ticker(250, () => {
      const now = Date.now()
      if (r.state === 'recording') state.ms += now - state.last
      state.last = now
      const secs = state.ms / 1000
      setSeconds(secs)
      if (secs >= MAX_RECORD_MINUTES * 60) state.stop()
    })
    r.onstop = () => {
      stopTick()
      stopMouse()
      rec.current = null
      void Promise.all(state.puts).then(() => {
        const blob = new Blob(state.chunks, { type: mime.split(';')[0] })
        stopPreview()
        const seconds = state.ms / 1000
        const zoom = cap && focusSpans(cursor, seconds).length ? { samples: cursor, duration: seconds } : undefined
        setPhase({ at: 'review', blob, url: URL.createObjectURL(blob), mime, session, seconds, startedAt, ...(zoom ? { zoom } : {}) })
      })
    }
    state.stop = () => {
      if (r.state !== 'inactive') {
        const now = Date.now()
        if (r.state === 'recording') state.ms += now - state.last
        state.last = now
        r.stop()
      }
    }
    rec.current = state
    pace.current = { from: 0, since: 0, secs: 0 }
    setPrompt({ word: 0, held: false })
    setSeconds(0)
    setPaused(false)
    r.start(1000)
    setPhase({ at: 'rec' })
  }, [deps, desktop, kind, preview, stopPreview])

  // the screen stays on while counting down and recording (a phone dims and locks while you talk); it is asked again when
  // the page comes back into view, as the browser lets it go when it is hidden
  const awake = phase.at === 'count' || phase.at === 'rec'
  useEffect(() => {
    if (!awake) return
    let release: (() => void) | null = null
    let gone = false
    const ask = () =>
      void deps.keepAwake().then((r) => {
        if (gone) r?.()
        else {
          release?.()
          release = r
        }
      })
    ask()
    const back = () => document.visibilityState === 'visible' && ask()
    document.addEventListener('visibilitychange', back)
    return () => {
      gone = true
      document.removeEventListener('visibilitychange', back)
      release?.()
    }
  }, [awake, deps])

  // 3, 2, 1
  useEffect(() => {
    if (phase.at !== 'count') return
    const id = setTimeout(() => (phase.n > 1 ? setPhase({ at: 'count', n: phase.n - 1 }) : void begin()), 1000)
    return () => clearTimeout(id)
  }, [phase, begin])

  // the prompter moves on while recording, unless the person holds it (Space) or pauses the recording
  useEffect(() => {
    if (phase.at !== 'rec' || !words.length) return
    let last = Date.now()
    const stop = ticker(100, () => {
      const now = Date.now()
      const dt = (now - last) / 1000
      last = now
      setPrompt((p) => {
        if (p.held || rec.current?.r.state !== 'recording') return p
        pace.current.secs += dt
        return { ...p, word: prompterWord({ seconds: pace.current.secs, wpm, from: pace.current.from, since: pace.current.since, total: words.length }) }
      })
    })
    return stop
  }, [phase.at, words.length, wpm])

  const changePace = (next: number) => {
    const v = Math.min(PROMPTER_WPM.max, Math.max(PROMPTER_WPM.min, next))
    pace.current = { from: prompt.word, since: pace.current.secs, secs: pace.current.secs }
    setWpm(v)
  }

  // Space holds the prompter, ↑ ↓ change its pace (not while typing)
  useEffect(() => {
    if (phase.at !== 'rec') return
    const on = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return
      if (e.key === ' ') {
        e.preventDefault()
        setPrompt((p) => ({ ...p, held: !p.held }))
      } else if (e.key === 'ArrowUp') {
        e.preventDefault()
        changePace(wpm + PROMPTER_WPM.step)
      } else if (e.key === 'ArrowDown') {
        e.preventDefault()
        changePace(wpm - PROMPTER_WPM.step)
      }
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  })

  const pauseResume = () => {
    const r = rec.current?.r
    if (!r) return
    if (r.state === 'recording') {
      r.pause()
      setPaused(true)
    } else if (r.state === 'paused') {
      if (rec.current) rec.current.last = Date.now()
      r.resume()
      setPaused(false)
    }
  }

  const again = async () => {
    if (phase.at !== 'review') return
    URL.revokeObjectURL(phase.url)
    await store.current.remove(phase.session).catch(() => undefined)
    setPhase({ at: 'setup' })
    setSeconds(0)
    if (kind === 'camera') void turnOn('camera')
  }

  const use = async (blob: Blob, mime: string, at: Date, session: string, zoom?: WaitingZoom) => {
    setUsing(true)
    // the file's date is when it was started, so the same recording tried again is the same file: its upload carries on
    // from the parts already sent (step 28)
    const ok = await onUse(new File([blob], recordingName(at, mime), { type: mime.split(';')[0], lastModified: at.getTime() }), zoom ? { zoom } : undefined).catch((e) => {
      toastError(e)
      return false
    })
    if (ok) await store.current.remove(session).catch(() => undefined)
    else setUsing(false)
  }

  const useLeft = async (l: Left) => {
    const blob = await store.current.whole(l.session).catch(() => null)
    if (!blob) {
      await store.current.remove(l.session).catch(() => undefined)
      setLeft((x) => x.filter((y) => y.session !== l.session))
      return
    }
    await use(blob, l.mime, new Date(l.startedAt), l.session)
  }

  const recording = phase.at === 'rec'
  const footer =
    phase.at === 'review' ? (
      <>
        <button className="btn ghost" onClick={() => void again()} disabled={using}>
          <RotateCcw size={15} /> Record again
        </button>
        <button className="btn primary" onClick={() => void use(phase.blob, phase.mime, new Date(phase.startedAt), phase.session, zoomOn ? phase.zoom : undefined)} disabled={using}>
          {using ? <Spinner /> : <Upload size={15} />} Use this recording
        </button>
      </>
    ) : (
      <button className="btn ghost" onClick={onBack} disabled={recording || phase.at === 'count'}>
        Back
      </button>
    )

  return (
    <Modal title="Record now" subtitle={handheld ? 'Your camera, with your script on a teleprompter. When you stop, watch it back, then Producer edits it with you.' : 'Your camera, your screen, or both, with your script on a teleprompter under the camera. When you stop, watch it back, then Producer edits it with you.'} onClose={onBack} width={860} className={clsx('ps-rec', handheld && 'handheld')} footer={footer}>
      {!supported ? (
        <p className="ps-rec-problem" role="alert">
          This browser can’t record video here. Use Chrome, Edge or Safari, or go Back and upload a recording.
        </p>
      ) : phase.at === 'review' ? (
        <div className="ps-rec-review">
          <video src={phase.url} controls playsInline aria-label="Your recording" />
          <p className="muted">
            {clock(phase.seconds)} recorded. Watch it back; when it’s right, Use this recording and Producer cuts the mistakes and pauses, polishes your voice and adds captions with you.
          </p>
          {phase.zoom && (
            <label className="ps-rec-zoom">
              <input type="checkbox" checked={zoomOn} onChange={(e) => setZoomOn(e.target.checked)} /> Zoom to where I was working ({focusSpans(phase.zoom.samples, phase.zoom.duration).length} {focusSpans(phase.zoom.samples, phase.zoom.duration).length === 1 ? 'place' : 'places'} your mouse settled; smooth zooms you can change in the editor)
            </label>
          )}
        </div>
      ) : (
        <>
          {left.length > 0 && phase.at === 'setup' && (
            <div className="ps-rec-left" role="status">
              {left.slice(0, 1).map((l) => (
                <span key={l.session}>
                  A recording from {whenWords(l.startedAt)} wasn’t finished ({sizeWords(l.bytes)} kept).{' '}
                  <button className="btn sm" onClick={() => void useLeft(l)} disabled={using}>Use it</button>{' '}
                  <button
                    className="btn sm ghost"
                    onClick={() => {
                      void store.current.remove(l.session).catch(() => undefined)
                      setLeft((x) => x.filter((y) => y.session !== l.session))
                    }}
                  >
                    Throw it away
                  </button>
                </span>
              ))}
            </div>
          )}
          {using ? (
            <div role="status" style={{ padding: '18px 0' }}>
              <p><Spinner /> Uploading your recording…</p>
            </div>
          ) : (
            <>
              {/* a phone can't share its screen: with the camera the only choice, there is nothing to pick */}
              {deps.canShareScreen() && <div className="ps-rec-kinds" role="radiogroup" aria-label="What to record">
                {KINDS.map((k) => (
                  <button
                    key={k.id}
                    role="radio"
                    aria-checked={kind === k.id}
                    className={clsx('ps-rec-kind', kind === k.id && 'on')}
                    disabled={recording || phase.at === 'count'}
                    onClick={() => {
                      if (k.id === kind) return
                      stopPreview()
                      setKind(k.id)
                    }}
                  >
                    <k.icon size={16} /> {k.label}
                  </button>
                ))}
              </div>}
              <div className="ps-rec-stage">
                {choosing && desktop && (
                  <ScreenChooser
                    capture={desktop}
                    zooms={kind === 'screen'}
                    onCancel={() => setChoosing(false)}
                    onPick={(src: CaptureSource) => {
                      setChoosing(false)
                      void desktop.choose(src.id).then((ok) => {
                        follow.current = ok && src.kind === 'screen'
                        if (ok) void turnOn(kind)
                        else setProblem('That screen or window is gone. Choose again.')
                      })
                    }}
                  />
                )}
                <div className={clsx('ps-rec-picture', handheld && kind === 'camera' && shape === 'upright' && 'upright')} hidden={choosing}>
                  {preview ? <Preview stream={preview} mirror={kind === 'camera' && (!handheld || facing === 'user')} /> : <div className="ps-rec-empty">{kind === 'camera' && !problem ? <Spinner /> : null}</div>}
                  {words.length > 0 && (phase.at !== 'setup' || preview) && (
                    <Prompter words={words} at={prompt.word} size={SIZES[size]} mirror={mirror} held={prompt.held && recording} tapHint={handheld} onTap={recording ? () => setPrompt((p) => ({ ...p, held: !p.held })) : undefined} />
                  )}
                  {phase.at === 'count' && <div className="ps-rec-count" aria-live="assertive">{phase.n}</div>}
                  {recording && (
                    <div className={clsx('ps-rec-clock', paused && 'paused')} aria-live="off">
                      <Circle size={10} fill="currentColor" /> {clock(seconds)}
                      {paused && ' · paused'}
                    </div>
                  )}
                </div>
                {problem && (
                  <p className="ps-rec-problem" role="alert">
                    {problem} <button className="btn sm" onClick={() => void turnOn(kind)}>Try again</button>
                  </p>
                )}
                <div className="ps-rec-bar">
                  {!preview && kind !== 'camera' && phase.at === 'setup' && !choosing && (
                    <button className="btn primary" onClick={() => (desktop ? setChoosing(true) : void turnOn(kind))}>
                      <Monitor size={15} /> Choose what to share
                    </button>
                  )}
                  {preview && phase.at === 'setup' && (
                    <button className="btn primary ps-rec-go" onClick={() => setPhase({ at: 'count', n: 3 })}>
                      <Circle size={14} fill="currentColor" /> Record
                    </button>
                  )}
                  {recording && (
                    <>
                      <button className="btn" onClick={pauseResume}>
                        {paused ? <Play size={15} /> : <Pause size={15} />} {paused ? 'Carry on' : 'Pause'}
                      </button>
                      <button className="btn primary" onClick={() => rec.current?.stop()}>
                        <Square size={14} fill="currentColor" /> Stop
                      </button>
                    </>
                  )}
                  {preview && (
                    <span className="ps-rec-meter" title="How loud the microphone hears you">
                      <Mic size={14} />
                      <span className="ps-rec-meter-bar">
                        <span style={{ width: `${Math.round(level * 100)}%` }} />
                      </span>
                    </span>
                  )}
                  {phase.at === 'setup' && handheld && kind === 'camera' && (
                    <span className="ps-rec-look">
                      <button type="button" className="btn" onClick={() => changeLook({ facing: facing === 'user' ? 'environment' : 'user' })} aria-label={facing === 'user' ? 'Use the back camera' : 'Use the front camera'}>
                        <SwitchCamera size={15} /> {facing === 'user' ? 'Back camera' : 'Front camera'}
                      </button>
                      <span className="ps-seg" role="radiogroup" aria-label="Shape of the picture">
                        <button type="button" role="radio" aria-checked={shape === 'upright'} className={clsx(shape === 'upright' && 'on')} onClick={() => shape !== 'upright' && changeLook({ shape: 'upright' })}>
                          <RectangleVertical size={14} /> Upright 9:16
                        </button>
                        <button type="button" role="radio" aria-checked={shape === 'sideways'} className={clsx(shape === 'sideways' && 'on')} onClick={() => shape !== 'sideways' && changeLook({ shape: 'sideways' })}>
                          <RectangleHorizontal size={14} /> Sideways 16:9
                        </button>
                      </span>
                    </span>
                  )}
                  {phase.at === 'setup' && preview && (
                    <span className="ps-rec-devices">
                      {kind !== 'screen' && !handheld && cams.length > 1 && (
                        <select
                          aria-label="Camera"
                          value={cam}
                          onChange={(e) => {
                            setCam(e.target.value)
                            void turnOn(kind, e.target.value, mic)
                          }}
                        >
                          <option value="">Camera: the browser’s choice</option>
                          {cams.map((d, i) => (
                            <option key={d.deviceId || i} value={d.deviceId}>{d.label || `Camera ${i + 1}`}</option>
                          ))}
                        </select>
                      )}
                      {mics.length > 1 && (
                        <select
                          aria-label="Microphone"
                          value={mic}
                          onChange={(e) => {
                            setMic(e.target.value)
                            void turnOn(kind, cam, e.target.value)
                          }}
                        >
                          <option value="">Microphone: the browser’s choice</option>
                          {mics.map((d, i) => (
                            <option key={d.deviceId || i} value={d.deviceId}>{d.label || `Microphone ${i + 1}`}</option>
                          ))}
                        </select>
                      )}
                    </span>
                  )}
                </div>
              </div>
              <ScriptPanel
                workspaceId={workspaceId}
                script={script}
                setScript={setScript}
                locked={recording || phase.at === 'count'}
                wpm={wpm}
                setWpm={recording ? changePace : setWpm}
                mirror={mirror}
                setMirror={setMirror}
                size={size}
                setSize={setSize}
                recording={recording}
                held={prompt.held}
                handheld={handheld}
              />
            </>
          )}
        </>
      )}
    </Modal>
  )
}

function Preview({ stream, mirror }: { stream: MediaStream; mirror: boolean }) {
  const ref = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const v = ref.current
    if (!v) return
    v.srcObject = stream
    void v.play?.()?.catch?.(() => undefined)
  }, [stream])
  return <video ref={ref} muted playsInline aria-label="What is being recorded" className={clsx(mirror && 'mirror')} />
}

/** The teleprompter: the script in large type at the top of the picture, the line being read at the top. */
function Prompter({ words, at, size, mirror, held, onTap, tapHint }: { words: string[]; at: number; size: number; mirror: boolean; held: boolean; onTap?: () => void; tapHint?: boolean }) {
  const box = useRef<HTMLDivElement>(null)
  const now = Math.floor(at)
  useEffect(() => {
    const el = box.current?.querySelector<HTMLElement>(`[data-w="${now}"]`)
    if (box.current && el) box.current.scrollTop = Math.max(0, el.offsetTop - size * 0.4)
  }, [now, size])
  return (
    <div ref={box} className={clsx('ps-rec-prompter', mirror && 'mirror', held && 'held')} style={{ fontSize: size }} aria-label="Teleprompter" data-at={now} onClick={onTap}>
      {words.map((w, i) => (
        <span key={i} data-w={i} className={clsx(i < now && 'read', i === now && 'now')}>
          {w}{' '}
        </span>
      ))}
      {held && <span className="ps-rec-held">{tapHint ? 'Held · tap to go on' : 'Held · Space to go on'}</span>}
    </div>
  )
}

function ScriptPanel(p: {
  workspaceId: string
  script: string
  setScript: (s: string) => void
  locked: boolean
  wpm: number
  setWpm: (n: number) => void
  mirror: boolean
  setMirror: (b: boolean) => void
  size: number
  setSize: (n: number) => void
  recording: boolean
  held: boolean
  handheld?: boolean
}) {
  const [writing, setWriting] = useState(false)
  const secs = scriptSeconds(p.script, p.wpm)
  return (
    <section className="ps-rec-script" aria-label="Your script">
      <div className="ps-rec-script-head">
        <strong>Teleprompter</strong>
        <span className="muted">
          {p.script.trim() ? `${scriptWords(p.script).length} words, about ${clock(secs)} at ${p.wpm} words a minute` : 'Type or paste what you’ll say, or have your AI write it. Leave it empty to record without one.'}
        </span>
        {!p.locked && !writing && (
          <button className="btn sm" onClick={() => setWriting(true)}>
            <Sparkles size={14} /> Write it for me
          </button>
        )}
      </div>
      {writing && !p.locked && <WriteIt workspaceId={p.workspaceId} onClose={() => setWriting(false)} onScript={(s) => { p.setScript(s); setWriting(false) }} />}
      {!p.recording && <textarea aria-label="Script" value={p.script} onChange={(e) => p.setScript(e.target.value)} rows={4} disabled={p.locked} placeholder="What you’ll say to the camera…" />}
      <div className="ps-rec-script-tools">
        <label>
          Pace{' '}
          <button className="btn sm ghost" aria-label="Slower" onClick={() => p.setWpm(p.wpm - PROMPTER_WPM.step)} disabled={p.wpm <= PROMPTER_WPM.min}>−</button>
          <span aria-live="polite">{p.wpm} words a minute</span>
          <button className="btn sm ghost" aria-label="Faster" onClick={() => p.setWpm(p.wpm + PROMPTER_WPM.step)} disabled={p.wpm >= PROMPTER_WPM.max}>+</button>
        </label>
        <label>
          Text size{' '}
          <input type="range" min={0} max={SIZES.length - 1} value={p.size} onChange={(e) => p.setSize(Number(e.target.value))} aria-label="Text size" />
        </label>
        <label>
          <input type="checkbox" checked={p.mirror} onChange={(e) => p.setMirror(e.target.checked)} /> <FlipHorizontal size={14} /> Mirror (for prompter glass)
        </label>
        {p.recording && <span className="muted">{p.held ? 'Held. ' : ''}{p.handheld ? 'Tap the words to hold them; − and + change the pace.' : 'Space holds it; ↑ ↓ change the pace.'}</span>}
      </div>
    </section>
  )
}

/** "Write it for me": a topic and a length, the price first, then one AI answer. */
export function WriteIt({ workspaceId, onScript, onClose }: { workspaceId: string; onScript: (s: string) => void; onClose: () => void }) {
  const [topic, setTopic] = useState('')
  const [note, setNote] = useState('')
  const [minutes, setMinutes] = useState(PROMPTER_SCRIPT.minutes.start)
  const [ai, setAi] = useState<{ provider: string; model?: string }>()
  const [working, setWorking] = useState<{ progress: number; message: string } | null>(null)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    systemApi
      .aiSettings(workspaceId)
      .then((x) => alive.current && setAi(usableScriptAi(x)))
      .catch(() => alive.current && setAi({ provider: 'none' }))
    return () => {
      alive.current = false
    }
  }, [workspaceId])
  const none = ai?.provider === 'none'
  const price = ai && !none ? scriptPriceWords(ai, minutes) : ''
  const go = async () => {
    setWorking({ progress: 0, message: 'Asking your AI' })
    try {
      const job = await api.recordScript(workspaceId, topic.trim(), minutes, note.trim() || undefined)
      const done = await waitForJob<RecordScript>(job.id, (j) => alive.current && setWorking({ progress: j.progress, message: j.message || 'Writing your script' }), 1000, { patienceMs: 60_000 })
      if (!alive.current) return
      if (done.status !== 'done' || !done.result?.script) throw new Error(done.error || 'Your AI couldn’t write it. Try again in a moment.')
      onScript(done.result.script)
    } catch (e) {
      if (alive.current) {
        toastError(e)
        setWorking(null)
      }
    }
  }
  if (working)
    return (
      <div className="ps-rec-write" role="status">
        <p><Spinner /> {working.message}…</p>
        <Progress value={working.progress} />
      </div>
    )
  return (
    <div className="ps-rec-write">
      <label>
        What it’s about
        <input value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="Why our new plan saves small teams a day a week" maxLength={400} autoFocus />
      </label>
      <div className="row">
        <label>
          How long
          <select value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} aria-label="How long">
            {[0.5, 1, 2, 3, 5, 10].map((m) => (
              <option key={m} value={m}>{m < 1 ? '30 seconds' : `${m} minute${m === 1 ? '' : 's'}`}</option>
            ))}
          </select>
        </label>
        <label style={{ flex: 1 }}>
          Anything to keep in mind (optional)
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="For people new to the product" maxLength={300} />
        </label>
      </div>
      {none ? (
        <p className="muted">Writing it needs your AI. Add one in Settings → AI.</p>
      ) : (
        <p className="muted">Your AI writes it in your space’s voice, following its writing rules. You can change every word before you record.</p>
      )}
      <div className="row">
        <button className="btn primary" onClick={() => void go()} disabled={none || !ai || topic.trim().length < 3}>
          <Sparkles size={14} /> {price ? `Write it (${price})` : 'Write it'}
        </button>
        <button className="btn ghost" onClick={onClose}>Cancel</button>
      </div>
    </div>
  )
}
