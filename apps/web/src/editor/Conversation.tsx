// Conversations (roadmap step 16; plans/conversations.md on the reports branch). A clip's right-click menu → Frame the
// conversation…, or Create new → Edit a conversation. The server works out who speaks when and where each sits; the
// person names each voice once (listening to a few seconds of it) and puts right anybody it placed wrong; then the
// timeline is cut to whoever is talking, with a split view for quick exchanges. Recorded with several cameras, they are
// lined up by their sound first and put on the timeline as one. One undo step; one shot can be changed in Properties.
import {
  type Conversation,
  type ConversationOptions,
  type ConversationPerson,
  type ConversationResult,
  type Seat,
  type VideoItem,
  MAX_PEOPLE,
  NAME_MAX,
  addAsset,
  camerasOf,
  editable,
  findItem,
  frameConversation,
  isFramed,
  itemEnd,
  layConversation,
  setShot,
  unframeConversation,
  wideCamera,
} from '@producer/core'
import clsx from 'clsx'
import { Play, Square, UserX } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { create } from 'zustand'
import { api, mediaUrl, waitForJob } from '../lib/api'
import { toast, toastError } from '../lib/toast'
import { LOCKED_NOTE, addAssetAt, demoBlocked } from './actions'
import { EditorDialog } from './Dialogs'
import { useEditor } from './store'
import './recording.css'
import './conversation.css'

type Phase =
  | { step: 'looking' }
  | { step: 'ask'; missing?: string }
  | { step: 'working'; progress: number; message: string; jobId?: string }
  | { step: 'ready'; c: Conversation }
  | { step: 'failed'; message: string }

interface State {
  open: boolean
  session: number
  /** The recording whose sound the conversation is kept with ('' until several cameras have been lined up). */
  recording: string
  /** Several recordings waiting to be lined up. */
  cameras?: string[]
  phase: Phase
  /** Conversations this visit has read, for the Shot buttons in Properties. */
  known: Record<string, Conversation>
}

export const useConversation = create<State>(() => ({ open: false, session: 0, recording: '', phase: { step: 'looking' }, known: {} }))
const S = () => useEditor.getState()
const C = () => useConversation.getState()
const go = (phase: Phase) => useConversation.setState({ phase })
const learn = (recording: string, c: Conversation) => useConversation.setState((s) => ({ known: { ...s.known, [recording]: c } }))

function start(over: Partial<State>): number {
  const session = C().session + 1
  useConversation.setState({ open: true, recording: '', cameras: undefined, phase: { step: 'looking' }, ...over, session })
  return session
}
const mine = (session: number) => C().open && C().session === session

export function closeConversation() {
  const { phase } = C()
  if (phase.step === 'working' && phase.jobId) void api.cancelJob(phase.jobId).catch(() => undefined)
  stopSample()
  useConversation.setState((s) => ({ open: false, session: s.session + 1 }))
}

/** From a clip: the conversation it shows, the one its linked sound is, or its own recording's. */
export async function openConversation(itemId: string) {
  if (demoBlocked('Frame the conversation')) return
  const p = S().project
  const f = findItem(p, itemId)
  if (!f || f.item.type !== 'video') return
  if (!editable(f)) return toast(LOCKED_NOTE)
  const it = f.item
  const sound = it.linkId ? p.tracks.flatMap((t) => t.items).flatMap((x) => (x.type === 'audio' && x.linkId === it.linkId ? [x.assetId] : [])) : []
  const tries = [...new Set([it.shot?.of, ...sound, it.assetId].filter((x): x is string => !!x))]
  const session = start({ recording: it.assetId })
  try {
    let missing: string | undefined
    for (const id of tries) {
      const r = await api.conversation(id)
      if (!mine(session)) return
      missing = r.missing
      if (!r.conversation) continue
      learn(id, r.conversation)
      return useConversation.setState({ recording: id, phase: { step: 'ready', c: r.conversation } })
    }
    go({ step: 'ask', missing })
  } catch (e) {
    if (mine(session)) go({ step: 'failed', message: e instanceof Error ? e.message : 'It failed' })
  }
}

/** Create new → Edit a conversation, one recording: on the timeline (the project was just made for it), then the questions. */
export async function startConversationEdit(assetId: string) {
  try {
    const rec = await api.asset(assetId)
    const has = S().project.tracks.flatMap((t) => t.items).find((i) => i.type === 'video' && i.assetId === assetId)
    const itemId = has?.id ?? addAssetAt(rec.asset, 0)
    if (itemId) await openConversation(itemId)
  } catch (e) {
    toastError(e)
  }
}

/** …and several: the questions first, then they are lined up and laid out. */
export function startCameras(assetIds: string[]) {
  start({ cameras: assetIds, phase: { step: 'ask' } })
}

async function listen(count: number | undefined, sound: string | undefined) {
  const { session, cameras, recording } = C()
  go({ step: 'working', progress: 0, message: 'Starting' })
  try {
    const job = cameras ? await api.lineUp({ assetIds: cameras, count, sound, projectId: S().project.id }) : await api.findSpeakers(recording, count)
    if (!mine(session)) return void api.cancelJob(job.id).catch(() => undefined)
    go({ step: 'working', progress: job.progress, message: job.message, jobId: job.id })
    const done = await waitForJob<ConversationResult>(job.id, (j) => mine(session) && go({ step: 'working', progress: j.progress, message: j.message ?? '', jobId: job.id }))
    if (!mine(session)) return
    const r = done.result
    if (!r) throw new Error('What it heard didn’t come back')
    if (cameras) {
      const recs = await Promise.all([r.assetId, ...(r.conversation.cameras ?? []).map((x) => x.assetId)].map((id) => api.asset(id)))
      if (!mine(session)) return
      const p = recs.reduce((q, x) => addAsset(q, x.asset), S().project)
      S().commit(layConversation(p, r.assetId, r.conversation), 'Conversation laid out')
    } else if (r.transcript) S().updateMedia({ id: r.assetId, transcript: r.transcript })
    learn(r.assetId, r.conversation)
    useConversation.setState({ recording: r.assetId, cameras: undefined, phase: { step: 'ready', c: r.conversation } })
  } catch (e) {
    if (!mine(session)) return
    const message = e instanceof Error ? e.message : 'It failed'
    if (/cancelled/i.test(message)) return closeConversation()
    go({ step: 'failed', message })
  }
}

// ---------- listening to somebody ----------

let playing: { a: HTMLAudioElement; stop: () => void } | null = null
const stopSample = () => playing?.stop()
function playSample(recording: string, from: number, to: number, onEnd: () => void) {
  stopSample()
  const a = new Audio(mediaUrl(recording, 'source'))
  const stop = () => {
    if (playing?.a !== a) return
    playing = null
    clearInterval(watch)
    a.pause()
    onEnd()
  }
  const watch = setInterval(() => a.currentTime >= to && stop(), 60)
  playing = { a, stop }
  a.addEventListener('ended', stop, { once: true })
  a.addEventListener('error', stop, { once: true })
  a.addEventListener(
    'loadedmetadata',
    () => {
      a.currentTime = from
      void a.play().catch(stop)
    },
    { once: true },
  )
}

export function ConversationHost() {
  const open = useConversation((s) => s.open)
  const projectId = useEditor((s) => s.project.id)
  const opened = useRef(projectId)
  useEffect(() => {
    if (open && projectId !== opened.current) closeConversation()
    opened.current = projectId
  }, [projectId, open])
  return open ? <ConversationDialog /> : null
}

const clock = (s: number) => (s < 60 ? `${Math.round(s)} s` : `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`)

function ConversationDialog() {
  const phase = useConversation((s) => s.phase)
  const cameras = useConversation((s) => s.cameras)
  const recording = useConversation((s) => s.recording)
  return (
    <EditorDialog title={cameras ? 'Edit a conversation' : 'Frame the conversation'} onClose={closeConversation} className="ed-cleanup" style={{ maxWidth: 640 }}>
      {phase.step === 'looking' && (
        <div className="ed-cleanup-body" role="status">
          Looking at this recording…
        </div>
      )}
      {phase.step === 'ask' && <Ask missing={phase.missing} />}
      {phase.step === 'working' && (
        <>
          <div className="ed-cleanup-body" role="status">
            <p>{phase.message || 'Working'}</p>
            <progress max={1} value={phase.progress >= 0 ? phase.progress : undefined} aria-label="Working out who speaks when" />
            <p className="muted">A long recording takes a while, and longer if it hasn’t been transcribed yet. Nothing that is already on the timeline changes until you say so.</p>
          </div>
          <footer>
            <button type="button" className="btn sm" onClick={closeConversation}>
              Stop
            </button>
          </footer>
        </>
      )}
      {phase.step === 'failed' && (
        <>
          <div className="ed-cleanup-body">
            <p role="alert">Couldn’t work out who speaks when: {phase.message}</p>
          </div>
          <footer>
            <button type="button" className="btn sm" onClick={closeConversation}>
              Close
            </button>
            <button type="button" className="btn sm primary" onClick={() => go({ step: 'ask' })}>
              Try again
            </button>
          </footer>
        </>
      )}
      {phase.step === 'ready' && <Ready key={recording} c={phase.c} />}
    </EditorDialog>
  )
}

function Ask({ missing }: { missing?: string }) {
  const cameras = useConversation((s) => s.cameras)
  const [count, setCount] = useState('')
  const [sound, setSound] = useState('')
  const id = useId()
  return (
    <form className="ed-talk-form"
      onSubmit={(e) => {
        e.preventDefault()
        void listen(count ? +count : undefined, sound || undefined)
      }}
    >
      <div className="ed-cleanup-body">
        {missing ? (
          <p role="alert">{missing}</p>
        ) : (
          <>
            <p>
              {cameras
                ? `Producer lines up your ${cameras.length} recordings by their sound, works out who speaks when, and asks you to name each person. Then it cuts to whoever is talking.`
                : 'Producer works out who speaks when and asks you to name each person. Then it frames whoever is talking, with a split view for quick exchanges.'}
            </p>
            <div className="ed-talk-ask">
              <label htmlFor={`${id}n`}>How many people speak?</label>
              <select id={`${id}n`} className="input" value={count} onChange={(e) => setCount(e.target.value)} data-autofocus>
                <option value="">Work it out</option>
                {Array.from({ length: MAX_PEOPLE }, (_, i) => (
                  <option key={i} value={i + 1}>
                    {i + 1}
                  </option>
                ))}
              </select>
              {cameras && (
                <>
                  <label htmlFor={`${id}s`}>Which sound?</label>
                  <select id={`${id}s`} className="input" value={sound} onChange={(e) => setSound(e.target.value)}>
                    <option value="">The clearest one</option>
                    <option value="all">All of them together</option>
                  </select>
                </>
              )}
            </div>
            <p className="muted">
              Count everybody who is heard, on camera or not. {cameras ? 'If everybody recorded themselves in a different place, they are heard together and start at the same moment. ' : ''}This
              works on Producer’s own server: nothing is sent to an AI, and nobody is recognised.
            </p>
          </>
        )}
      </div>
      <footer>
        <button type="button" className="btn sm" onClick={closeConversation}>
          Cancel
        </button>
        {!missing && (
          <button type="submit" className="btn sm primary">
            Work out who speaks
          </button>
        )}
      </footer>
    </form>
  )
}

/** Somebody's face, from the recording itself at a moment it is clearly seen. */
function Face({ recording, seat, size = 44 }: { recording: string; seat: Seat; size?: number }) {
  const asset = seat.camera ?? recording
  const a = useEditor((s) => s.project.assets[asset])
  const ratio = (a?.width || 16) / (a?.height || 9)
  // the face and some room round it fills the circle
  const h = size / Math.min(1, seat.box.h * 1.7)
  const w = h * ratio
  return (
    <span className="ed-talk-face" style={{ width: size, height: size }} aria-hidden>
      <video
        src={`${mediaUrl(asset, a?.proxySrc ? 'proxy' : 'source')}#t=${seat.at}`}
        muted
        playsInline
        preload="metadata"
        style={{ width: w, height: h, left: size / 2 - seat.box.x * w, top: size / 2 - seat.box.y * h }}
      />
    </span>
  )
}

const EXCHANGES: Array<{ value: NonNullable<ConversationOptions['exchange']>; label: string; hint: string }> = [
  { value: 'split', label: 'Side by side', hint: 'The two of them in a split view' },
  { value: 'wide', label: 'Everyone', hint: 'The whole picture' },
  { value: 'one', label: 'Whoever talks', hint: 'A cut every time' },
]

type Now = { id: string; name: string; seat: string | null }

function Ready({ c }: { c: Conversation }) {
  const recording = useConversation((s) => s.recording)
  const project = useEditor((s) => s.project)
  const radio = useId()
  const [people, setPeople] = useState<Now[]>(() => c.people.map((p) => ({ id: p.id, name: c.named ? p.name : '', seat: p.seat ?? null })))
  const [hearing, setHearing] = useState<string | null>(null)
  const [exchange, setExchange] = useState<NonNullable<ConversationOptions['exchange']>>('split')
  const [pace, setPace] = useState<NonNullable<ConversationOptions['pace']>>('lively')
  const [busy, setBusy] = useState(false)
  useEffect(() => stopSample, [])
  const framed = isFramed(project, recording, c)
  const several = camerasOf(c, recording).length > 1
  const alone = c.cameras?.filter((x) => x.heard === false) ?? []
  const hasWide = !!wideCamera(c, recording) && c.seats.length > 1
  // a place holds one person: taking it leaves whoever had it off camera
  const change = (id: string, over: Partial<Now>) => setPeople((ps) => ps.map((p) => (p.id === id ? { ...p, ...over } : over.seat && p.seat === over.seat ? { ...p, seat: null } : p)))
  const seen = people.some((p) => p.seat)
  const canShow = seen && !c.edited
  const unsure = c.people.some((p) => p.match === 'guess' && people.find((x) => x.id === p.id)?.seat === p.seat)

  const apply = async (frame: boolean) => {
    setBusy(true)
    const { session } = C()
    try {
      const r = await api.nameSpeakers(recording, people.map((p, i) => ({ id: p.id, name: p.name.trim() || c.people[i].name, seat: p.seat })))
      S().updateMedia({ id: recording, transcript: r.asset.asset.transcript })
      learn(recording, r.conversation)
      if (!mine(session)) return
      if (!frame) toast('The names are on the transcript')
      else {
        const s = S()
        const f = frameConversation(s.project, recording, r.conversation, { exchange: exchange === 'wide' && !hasWide ? 'split' : exchange, pace })
        if (f.project === s.project) toast('Nothing to frame: this conversation isn’t on an unlocked track')
        else {
          s.commit(f.project, 'Frame the conversation')
          const n = f.shots.one + f.shots.split + f.shots.wide
          toast(
            `Framed: ${n} ${n === 1 ? 'shot' : 'shots'}${f.shots.split ? `, ${f.shots.split} side by side` : ''}.${f.closest >= 2 ? ` The closest is enlarged ${f.closest} times, so it looks softer.` : ''} Click a clip to change who it shows; Undo takes it all off.`,
          )
        }
      }
      closeConversation()
    } catch (e) {
      toastError(e)
    } finally {
      setBusy(false)
    }
  }
  const takeOff = () => {
    const s = S()
    s.commit(unframeConversation(s.project, recording, c), 'Take the framing off')
    toast('The framing is off. Undo puts it back.')
    closeConversation()
  }
  return (
    <form className="ed-talk-form"
      onSubmit={(e) => {
        e.preventDefault()
        void apply(canShow)
      }}
    >
      <div className="ed-cleanup-body">
        <p>
          {c.people.length === 1 ? 'One person speaks. Press play to hear them, and type their name.' : `${c.people.length} people speak. Press play to hear each, and type their name. Give two of them the same name if they are one person.`}
        </p>
        {alone.length > 0 && (
          <p className="ed-cleanup-note">
            {alone.map((x) => x.name).join(' and ')} {alone.length === 1 ? 'has' : 'have'} no sound in common with the rest, so every recording starts at the same moment. If somebody’s lips don’t match, trim the recordings to start together and do this again.
          </p>
        )}
        <ul className="ed-talk-people">
          {c.people.map((p, i) => (
            <PersonRow
              key={p.id}
              c={c}
              p={p}
              i={i}
              recording={recording}
              now={people[i]}
              hearing={hearing === p.id}
              onHear={() => {
                if (hearing === p.id) return stopSample()
                playSample(recording, p.sample.start, p.sample.end, () => setHearing((h) => (h === p.id ? null : h)))
                setHearing(p.id)
              }}
              onChange={(o) => change(p.id, o)}
            />
          ))}
        </ul>
        {c.edited ? (
          <p className="ed-cleanup-note">This video already cuts from one person to another, so there is nobody to frame apart. The names still go on the transcript.</p>
        ) : !c.seats.length ? (
          <p className="ed-cleanup-note">No faces were found in the picture, so there is nobody to frame. The names still go on the transcript.</p>
        ) : (
          <>
            {unsure && <p className="muted">Check the faces marked “best guess”: their lips didn’t clearly match one voice.</p>}
            <fieldset className="ed-talk-choice">
              <legend>When they talk quickly back and forth, show</legend>
              {EXCHANGES.filter((x) => x.value !== 'wide' || hasWide).map((x) => (
                <label key={x.value} title={x.hint}>
                  <input type="radio" name={`${radio}x`} checked={exchange === x.value} onChange={() => setExchange(x.value)} /> {x.label}
                </label>
              ))}
            </fieldset>
            <fieldset className="ed-talk-choice">
              <legend>Cuts</legend>
              <label title="Short lines get a shot of their own">
                <input type="radio" name={`${radio}p`} checked={pace === 'lively'} onChange={() => setPace('lively')} /> Lively
              </label>
              <label title="Longer shots; a short line doesn’t change the picture">
                <input type="radio" name={`${radio}p`} checked={pace === 'calm'} onChange={() => setPace('calm')} /> Calm
              </label>
            </fieldset>
            <p className="muted">{several ? 'Each person is shown from their own camera.' : 'Each person is framed out of the one picture, so a 4K recording stays sharper.'} What you hear doesn’t change.</p>
          </>
        )}
      </div>
      <footer>
        <button type="button" className="btn sm ghost" onClick={() => go({ step: 'ask' })} disabled={busy}>
          Listen again…
        </button>
        <span style={{ flex: 1 }} />
        {framed && (
          <button type="button" className="btn sm" onClick={takeOff} disabled={busy}>
            Take the framing off
          </button>
        )}
        {canShow && (
          <button type="button" className="btn sm" onClick={() => void apply(false)} disabled={busy}>
            Only the names
          </button>
        )}
        <button type="submit" className="btn sm primary" disabled={busy}>
          {!canShow ? 'Keep the names' : framed ? 'Frame it again' : 'Frame it'}
        </button>
      </footer>
    </form>
  )
}

function PersonRow({ c, p, i, recording, now, hearing, onHear, onChange }: { c: Conversation; p: ConversationPerson; i: number; recording: string; now: Now; hearing: boolean; onHear: () => void; onChange: (o: Partial<Now>) => void }) {
  const called = now.name.trim() || p.name
  const guess = p.match === 'guess' && !!p.seat && now.seat === p.seat
  return (
    <li>
      <button type="button" className="btn sm icon" onClick={onHear} aria-label={hearing ? `Stop ${called}` : `Hear ${called}`}>
        {hearing ? <Square size={13} /> : <Play size={13} />}
      </button>
      <span className="ed-talk-name">
        <input className="input" value={now.name} maxLength={NAME_MAX} placeholder={p.name} aria-label={`Name of speaker ${i + 1}`} onChange={(e) => onChange({ name: e.target.value })} data-autofocus={i === 0 || undefined} />
        <small className="muted">
          talks for {clock(p.seconds)}
          {guess ? ' · best guess' : ''}
        </small>
      </span>
      {c.seats.length > 0 && !c.edited && (
        <span className="ed-talk-faces" role="group" aria-label={`Where ${called} is`}>
          {c.seats.map((s, k) => (
            <button key={s.id} type="button" aria-pressed={now.seat === s.id} className={clsx(now.seat === s.id && 'on')} onClick={() => onChange({ seat: s.id })} aria-label={whereIs(c, s, k)} title={whereIs(c, s, k)}>
              <Face recording={recording} seat={s} />
            </button>
          ))}
          <button type="button" aria-pressed={now.seat === null} className={clsx(now.seat === null && 'on')} onClick={() => onChange({ seat: null })} aria-label="Off camera" title="Off camera">
            <span className="ed-talk-face off">
              <UserX size={18} />
            </span>
          </button>
        </span>
      )}
    </li>
  )
}

function whereIs(c: Conversation, s: Seat, k: number): string {
  const beside = c.seats.filter((x) => x.camera === s.camera)
  const cam = c.cameras?.find((x) => x.assetId === s.camera)?.name
  const at = beside.length > 1 ? `face ${beside.indexOf(s) + 1} from the left` : ''
  const text = [cam, at].filter(Boolean).join(', ') || `face ${k + 1}`
  return text[0].toUpperCase() + text.slice(1)
}

// ---------- one shot, in Properties ----------

/** The Shot buttons of a framed clip: who it shows, changed with a click. */
export function ShotButtons({ item }: { item: VideoItem }) {
  const of = item.shot?.half ? undefined : item.shot?.of
  const c = useConversation((s) => (of ? s.known[of] : undefined))
  useEffect(() => {
    if (of && !C().known[of])
      void api
        .conversation(of)
        .then((r) => r.conversation && learn(of, r.conversation))
        .catch(() => undefined)
  }, [of])
  const choices = useMemo(() => {
    if (!c || !of) return []
    const seen = c.people.filter((p) => c.seats.some((s) => s.id === p.seat))
    const pairs = seen.flatMap((a, i) => seen.slice(i + 1).map((b) => [a, b]))
    return [
      ...seen.map((p) => ({ kind: 'one' as const, who: [p.id], label: p.name })),
      ...(pairs.length <= 6 ? pairs : []).map((p) => ({ kind: 'split' as const, who: p.map((x) => x.id), label: p.map((x) => x.name).join(' + ') })),
      ...(wideCamera(c, of) ? [{ kind: 'wide' as const, who: [] as string[], label: 'Everyone' }] : []),
    ]
  }, [c, of])
  const now = item.shot
  if (!c || !of || !now) return <p className="muted" style={{ margin: 0 }}>{now?.half ? 'The other half of a split view. Change it on the clip under it.' : now?.label}</p>
  const same = (x: { kind: string; who: string[] }) => x.kind === now.kind && [...x.who].sort().join() === [...now.who].sort().join()
  const show = (x: (typeof choices)[number]) => {
    const s = S()
    const next = setShot(s.project, item.id, of, c, x.kind, x.who)
    const after = findItem(next, item.id)?.item as VideoItem | undefined
    if (next === s.project || !after?.shot) return
    if (after.shot.kind !== x.kind) return toast(`${x.label} can’t be shown here: no camera has them at this moment`)
    s.commit(next, `Show ${x.label}`)
    if (s.playhead < item.start || s.playhead >= itemEnd(item)) S().setPlayhead(item.start)
  }
  return (
    <div className="ed-talk-shots" role="group" aria-label="Who this shot shows">
      {choices.map((x) => (
        <button key={x.kind + x.who.join()} type="button" className={clsx('btn sm', same(x) && 'primary')} aria-pressed={same(x)} onClick={() => !same(x) && show(x)}>
          {x.label}
        </button>
      ))}
    </div>
  )
}
