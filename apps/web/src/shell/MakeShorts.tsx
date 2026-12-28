// Make shorts from a recording (roadmap step 7, part 7a; plans/next-roadmap.md on the reports branch). A long recording,
// uploaded or picked from the library, goes to the space's AI, which proposes its strongest moments by what is said
// (job 'ai.recording.shorts'; code checks every one). The person ticks, renames and nudges them a line at a time, plays
// each one, and every ticked moment becomes its own 9:16 project (core/shorts.ts shortProject): cut, captioned, hooked.
import { type AssetRecord, type CarriedCutaway, type ExportRoom, PUNCH_STYLES, canFrame, type Conversation, type Project, type PersonSample, type PunchStyle, type ShortMoment, type ShortsPlan, SHORT_SIZE, respellMoment, exportAllPlan, momentSeconds, momentText, nudgeMoment, overlapping, shortProject } from '@producer/core'
import clsx from 'clsx'
import { Download, Library, Megaphone, Package, Pause, Play, Smartphone, Upload } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { create } from 'zustand'
import { api, mediaUrl, waitForJob } from '../lib/api'
import { useSession } from '../lib/session'
import { toastError } from '../lib/toast'
import { PickRecording, nameOf } from './EditRecording'
import { uploadFiles, waitForAssetReady } from './stores'
import { Modal, Progress, Spinner, useAsync, useFilePicker } from './ui'
import { type ExportAllItem, exportAll, exportAllSummary, stopExportAll, useExportAll } from './exportAll'
import { openReadyToPost } from './ReadyToPost'
import { NamesAsk } from './names/NamesAsk'
import { SendAllToPublisher } from './publisher/SendAll'
import { postKitUrl } from './Thumbnails'
import { downloadUrl, formatDuration } from './util'
import './edit-recording.css'

/** Open Make shorts from anywhere (the editor's right-click menu), on a recording already in the space. */
export const useMakeShorts = create<{ assetId: string | null; cutaways?: CarriedCutaway[] }>(() => ({ assetId: null }))
/** `cutaways`: those over the recording in the project it is opened from (step 9c), carried into the shorts they fall in. */
export const openMakeShorts = (assetId: string, cutaways?: CarriedCutaway[]) => useMakeShorts.setState({ assetId, cutaways: cutaways?.length ? cutaways : undefined })

export function MakeShortsHost() {
  const assetId = useMakeShorts((s) => s.assetId)
  const cutaways = useMakeShorts((s) => s.cutaways)
  return assetId ? <MakeShortsModal assetId={assetId} cutaways={cutaways} onClose={() => useMakeShorts.setState({ assetId: null, cutaways: undefined })} /> : null
}

interface Row {
  /** Stays the same when the moment is nudged (the moment's id follows its lines). */
  key: string
  m: ShortMoment
  on: boolean
}
interface Made {
  id: string
  name: string
  /** The short as it was made (Export all's finish check reads it). */
  project?: Project
}
type Stage =
  | { step: 'pick' }
  | { step: 'library' }
  | { step: 'working'; message: string; progress?: number; jobId?: string }
  | { step: 'moments'; rec: AssetRecord; plan: ShortsPlan }
  | { step: 'making'; done: number; total: number; following?: number; jobId?: string }
  | { step: 'done'; made: Made[]; failed: string[]; note?: string }

/** Its seconds: as it will be, or the whole stretch when nothing is cut. */
const secs = (m: Pick<ShortMoment, 'start' | 'end' | 'seconds'>, cut = true) => Math.round(cut ? momentSeconds(m) : m.end - m.start)

/** Everything said in a moment, repeats and all: what a short that isn't cut says. */
const allSaid = (asset: AssetRecord['asset'], m: Pick<ShortMoment, 'start' | 'end'>) =>
  (asset.transcript?.segments ?? []).flatMap((s) => s.words).filter((w) => w.start >= m.start - 0.01 && w.end <= m.end + 0.01).map((w) => w.w.trim()).join(' ')

/** Server minutes to follow the person through these moments: two looks a second, about a third of a second each. */
export function followMinutes(moments: Array<Pick<ShortMoment, 'start' | 'end'>>): number {
  const seconds = moments.reduce((s, m) => s + (m.end - m.start), 0)
  return Math.max(1, Math.round((seconds * 2 * 0.35) / 60))
}

type Options = { cut: boolean; captions: boolean; hook: boolean; follow: boolean; punch: PunchStyle; cutaways: boolean }

export function MakeShortsModal({ onClose, assetId, cutaways }: { onClose: () => void; assetId?: string; /** Over `assetId` in the edit it was opened from. */ cutaways?: CarriedCutaway[] }) {
  const navigate = useNavigate()
  const workspaceId = useSession((s) => s.workspaceId)
  const [stage, setStage] = useState<Stage>({ step: 'pick' })
  const [rows, setRows] = useState<Row[]>([])
  const [opts, setOpts] = useState<Options>({ cut: true, captions: true, hook: true, follow: true, punch: 'smooth', cutaways: true })
  const [over, setOver] = useState(false)
  // a run that was cancelled or replaced drops its answer
  const run = useRef(0)
  const live = useRef(true)
  useEffect(() => {
    // set again on mount: React's development double-mount runs the cleanup once before the window is really shown
    live.current = true
    return () => {
      live.current = false
    }
  }, [])

  const plan = async (rec0: AssetRecord) => {
    const mine = ++run.current
    const ok = () => live.current && run.current === mine
    try {
      let rec = rec0
      if (rec.status !== 'ready') {
        setStage({ step: 'working', message: 'Getting your recording ready' })
        rec = await waitForAssetReady(rec.asset.id)
      }
      if (rec.status === 'error') throw new Error(rec.error ?? 'The recording couldn’t be read')
      if (!ok()) return
      setStage({ step: 'working', message: 'Starting' })
      const job = await api.recordingShorts(rec.asset.id)
      if (!ok()) return void api.cancelJob(job.id).catch(() => undefined)
      setStage({ step: 'working', message: job.message ?? 'Waiting to start', progress: job.progress, jobId: job.id })
      const done = await waitForJob<{ plan: ShortsPlan }>(job.id, (j) => ok() && setStage({ step: 'working', message: j.message ?? '', progress: j.progress, jobId: job.id }))
      if (!ok()) return
      const p = done.result?.plan
      if (!p) throw new Error('The moments didn’t come back')
      // the transcript is on the recording now (the job made it): the shorts are cut and captioned from it
      const full = await api.asset(rec.asset.id)
      if (!ok()) return
      setRows(p.moments.map((m) => ({ key: m.id, m, on: !m.weak })))
      setStage({ step: 'moments', rec: full, plan: p })
    } catch (e) {
      if (!ok()) return
      if (!/cancelled/i.test(e instanceof Error ? e.message : '')) toastError(e)
      setStage({ step: 'pick' })
    }
  }

  // opened on a recording (the editor's right-click menu): straight to its moments
  const started = useRef(false)
  useEffect(() => {
    if (!assetId || started.current) return
    started.current = true
    setStage({ step: 'working', message: 'Opening the recording' })
    api.asset(assetId).then(
      (rec) => void plan(rec),
      (e) => {
        toastError(e)
        setStage({ step: 'pick' })
      },
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assetId])

  const upload = async (file: File) => {
    if (!workspaceId) return
    setStage({ step: 'working', message: 'Uploading your recording' })
    const [rec] = await uploadFiles(workspaceId, [file])
    if (!rec) return setStage({ step: 'pick' })
    await plan(rec)
  }
  const pick = useFilePicker('video/*', false, (files) => files[0] && void upload(files[0]))

  const cancel = () => {
    if ((stage.step === 'working' || stage.step === 'making') && stage.jobId) void api.cancelJob(stage.jobId).catch(() => undefined)
    run.current++
    onClose()
  }

  const make = async (rec: AssetRecord, follow: boolean, talk: Conversation | undefined, looking: boolean) => {
    if (!workspaceId) return
    const ticked = rows.filter((r) => r.on)
    if (looking && opts.follow) {
      // pressed before it was known whether this is a conversation: asked here, so the press counts
      setStage({ step: 'making', done: 0, total: ticked.length })
      const c = (await api.conversation(rec.asset.id).catch(() => null))?.conversation
      if (!live.current) return
      if (canFrame(c)) [follow, talk] = [true, c]
    }
    const made: Made[] = []
    const failed: string[] = []
    let samples: PersonSample[] | undefined
    let note: string | undefined
    if (follow && !talk && ticked.length) {
      // where the person is over every ticked moment, in one job, before any short is made
      setStage({ step: 'making', done: 0, total: ticked.length, following: 0 })
      try {
        const job = await api.trackPerson(rec.asset.id, ticked.map((r) => ({ start: r.m.start, end: r.m.end })))
        if (!live.current) return void api.cancelJob(job.id).catch(() => undefined)
        setStage({ step: 'making', done: 0, total: ticked.length, following: job.progress, jobId: job.id })
        const done = await waitForJob<{ samples: PersonSample[] }>(job.id, (j) => live.current && setStage({ step: 'making', done: 0, total: ticked.length, following: j.progress, jobId: job.id }))
        samples = done.result?.samples
      } catch (e) {
        if (!live.current) return
        const why = e instanceof Error ? e.message.replace(/\.$/, '') : 'it failed'
        if (/cancelled/i.test(why)) return setStage({ step: 'moments', rec, plan: (stage as { plan: ShortsPlan }).plan })
        note = `The shorts don’t follow you (${why}). They are framed from the middle; you can move the picture in each one.`
      }
      if (!live.current) return
      setStage({ step: 'making', done: 0, total: ticked.length })
    } else setStage({ step: 'making', done: 0, total: ticked.length })
    for (const [i, r] of ticked.entries()) {
      const name = r.m.title.trim() || `${nameOf(rec.asset.name)} short ${i + 1}`
      try {
        const carried = opts.cutaways && rec.asset.id === assetId ? cutaways : undefined
        const project = shortProject({ asset: rec.asset, moment: r.m, name, cut: opts.cut, captions: opts.captions, hook: opts.hook, punch: opts.punch, samples, ...(follow && talk ? { conversation: talk } : {}), ...(carried?.length ? { cutaways: carried } : {}) })
        const res = await api.createProject({ workspaceId, name, width: SHORT_SIZE.width, height: SHORT_SIZE.height, project })
        made.push({ id: res.summary.id, name: res.summary.name, project })
      } catch (e) {
        failed.push(`${name}: ${e instanceof Error ? e.message : 'it failed'}`)
      }
      if (!live.current) return
      setStage({ step: 'making', done: i + 1, total: ticked.length })
    }
    setStage({ step: 'done', made, failed, ...(note ? { note } : {}) })
  }

  if (stage.step === 'library' && workspaceId) return <PickRecording workspaceId={workspaceId} action="Find its shorts" onClose={() => setStage({ step: 'pick' })} onPick={(rec) => void plan(rec)} />

  if (stage.step === 'moments') return <Moments rec={stage.rec} plan={stage.plan} rows={rows} setRows={setRows} opts={opts} setOpts={setOpts} cutaways={stage.rec.asset.id === assetId ? (cutaways?.length ?? 0) : 0} onClose={cancel} onAgain={() => void plan(stage.rec)} onOther={() => setStage({ step: 'pick' })} onMake={(follow, talk, looking) => void make(stage.rec, follow, talk, looking)} />

  if (stage.step === 'done') {
    const open = (id: string) => {
      onClose()
      navigate(`/edit/${id}`)
    }
    return (
      <Modal
        title={stage.made.length ? `${stage.made.length} ${stage.made.length === 1 ? 'short is' : 'shorts are'} ready to edit` : 'No shorts were made'}
        subtitle="Each one is its own project in your projects list: 9:16, cut, with captions and its hook. Open one to check it, or export them all below."
        onClose={onClose}
        width={560}
        footer={
          <>
            <button className="btn ghost" onClick={onClose}>Close</button>
            <button className={stage.made.length ? 'btn' : 'btn primary'} onClick={() => { onClose(); navigate('/editor') }}>See them in Projects</button>
          </>
        }
      >
        {stage.note && <p className="ps-alert" role="status">{stage.note}</p>}
        {stage.failed.length > 0 && (
          <div className="ps-alert" role="alert">
            {stage.failed.length === 1 ? 'One short couldn’t be made:' : `${stage.failed.length} shorts couldn’t be made:`}
            <ul>{stage.failed.map((f) => <li key={f}>{f}</li>)}</ul>
          </div>
        )}
        <ul className="ps-ms-made">
          {stage.made.map((m) => (
            <li key={m.id}>
              <Smartphone size={15} /> <span>{m.name}</span>
              <ExportState projectId={m.id} />
              <button className="btn sm" onClick={() => open(m.id)}>Open</button>
            </li>
          ))}
        </ul>
        {workspaceId && stage.made.length > 0 && <ExportAllPanel workspaceId={workspaceId} made={stage.made} />}
      </Modal>
    )
  }

  return (
    <Modal
      title="Make shorts from a recording"
      subtitle="A long recording of you talking: a talk, a webinar, a podcast. Your AI picks the moments that stand on their own; you choose which become shorts. Each one is made 9:16, cut, with captions and a hook."
      onClose={cancel}
      width={560}
      footer={<button className="btn ghost" onClick={cancel}>Cancel</button>}
    >
      {stage.step === 'working' || stage.step === 'making' ? (
        <div role="status" style={{ padding: '18px 0' }}>
          {stage.step === 'working' ? (
            <>
              <p><Spinner /> {stage.message || 'Working'}…</p>
              {stage.progress !== undefined && <Progress value={stage.progress} />}
              <p className="muted" style={{ fontSize: 13 }}>Producer transcribes the recording first (once; it is kept). A long recording takes a few minutes.</p>
            </>
          ) : (
            stage.following !== undefined ? (
              <>
                <p><Spinner /> Finding where you are in {stage.total === 1 ? 'the moment' : `the ${stage.total} moments`}, so the frame can follow you…</p>
                <Progress value={stage.following} />
              </>
            ) : (
              <>
                <p><Spinner /> Making short {Math.min(stage.done + 1, stage.total)} of {stage.total}…</p>
                <Progress value={stage.total ? stage.done / stage.total : 0} />
              </>
            )
          )}
        </div>
      ) : (
        <>
          <div
            className={clsx('ps-er-drop', over && 'over')}
            onDragOver={(e) => {
              e.preventDefault()
              setOver(true)
            }}
            onDragLeave={() => setOver(false)}
            onDrop={(e) => {
              e.preventDefault()
              setOver(false)
              const f = Array.from(e.dataTransfer.files).find((x) => x.type.startsWith('video/'))
              if (f) void upload(f)
            }}
          >
            <div className="ps-er-drop-icon"><Upload size={26} /></div>
            <strong>Drop your recording here</strong>
            <span className="muted">One video: MP4, MOV or WebM</span>
            <div className="row" style={{ marginTop: 10 }}>
              <button className="btn primary" onClick={pick}><Upload size={15} /> Choose a video</button>
              <button className="btn" onClick={() => setStage({ step: 'library' })}><Library size={15} /> From library</button>
            </div>
          </div>
          <p className="muted" style={{ fontSize: 13, marginTop: 12 }}>
            Picking the moments is two questions to your space’s AI (text only, no pictures): one picks and names them, and one checks each title and hook against what is said. Together they cost about as much as writing a short script. Nothing is made until you choose.
          </p>
        </>
      )}
    </Modal>
  )
}

function Moments({ rec, plan, rows, setRows, opts, setOpts, cutaways, onClose, onAgain, onOther, onMake }: {
  /** Cutaways in the edit it was opened from (step 9c). */
  cutaways: number
  rec: AssetRecord
  plan: ShortsPlan
  rows: Row[]
  setRows: (f: (r: Row[]) => Row[]) => void
  opts: Options
  setOpts: (f: (o: Options) => Options) => void
  onClose: () => void
  onAgain: () => void
  onOther: () => void
  onMake: (follow: boolean, talk: Conversation | undefined, looking: boolean) => void
}) {
  const workspaceId = useSession((s) => s.workspaceId)
  // whether this server can find the person (the cut-out model); an older server doesn't say, and the job is tried
  const tools = useAsync(() => api.smartTools(), [])
  // who speaks when, if that was worked out for this recording (Frame the conversation…): each short shows whoever is talking
  const known = useAsync(() => api.conversation(rec.asset.id).catch(() => null), [rec.asset.id])
  const talk = canFrame(known.data?.conversation) ? known.data!.conversation! : undefined
  const followable = !!talk || tools.data?.follow?.available !== false
  const follow = opts.follow && followable
  const video = useRef<HTMLVideoElement>(null)
  const [playing, setPlaying] = useState<string | null>(null)
  const stopAt = useRef<number | null>(null)
  const ticked = rows.filter((r) => r.on)
  const clash = overlapping(ticked.map((r) => r.m))
  const set = (key: string, f: (r: Row) => Row) => setRows((rs) => rs.map((r) => (r.key === key ? f(r) : r)))
  const nudge = (r: Row, edge: 'start' | 'end', dir: -1 | 1) => nudgeMoment(plan.lines, r.m, edge, dir)
  const play = (m: ShortMoment) => {
    const v = video.current
    if (!v) return
    if (playing === m.id) {
      v.pause()
      return setPlaying(null)
    }
    v.currentTime = m.start
    stopAt.current = m.end
    setPlaying(m.id)
    void v.play().catch(() => setPlaying(null))
  }
  return (
    <Modal
      title={rows.length ? `${rows.length} ${rows.length === 1 ? 'moment' : 'moments'} for shorts` : 'No moments for shorts'}
      subtitle={rec.asset.name}
      onClose={onClose}
      width={820}
      footer={
        <>
          <button className="btn ghost" onClick={onOther}>Another recording</button>
          {rows.length > 0 ? (
            <button className="btn primary" disabled={!ticked.length} onClick={() => onMake(follow, talk, known.loading)}>
              {ticked.length === 1 ? 'Make 1 short' : `Make ${ticked.length} shorts`}
            </button>
          ) : (
            <button className="btn primary" onClick={onAgain}>Try again</button>
          )}
        </>
      }
    >
      {plan.note && <p className={rows.length ? 'muted' : 'ps-alert'} role={rows.length ? undefined : 'alert'} style={{ fontSize: 13 }}>{plan.note}</p>}
      {rows.length > 0 && (
        <>
          <div className="ps-ms-top">
            <video
              ref={video}
              className="ps-ms-video"
              src={mediaUrl(rec.asset.id, 'proxy')}
              poster={mediaUrl(rec.asset.id, 'thumb')}
              playsInline
              preload="metadata"
              aria-label="The recording"
              onError={(e) => {
                const v = e.currentTarget
                if (!v.dataset.fallback) {
                  v.dataset.fallback = '1'
                  v.src = mediaUrl(rec.asset.id, 'source')
                }
              }}
              onTimeUpdate={(e) => {
                if (stopAt.current !== null && e.currentTarget.currentTime >= stopAt.current) {
                  e.currentTarget.pause()
                  stopAt.current = null
                  setPlaying(null)
                }
              }}
              onPause={() => setPlaying(null)}
            />
            <fieldset className="ps-ms-opts">
              <legend>Every short gets</legend>
              <label><input type="checkbox" checked={opts.cut} onChange={(e) => setOpts((o) => ({ ...o, cut: e.target.checked }))} /> Pauses, fillers and retakes cut</label>
              <label><input type="checkbox" checked={opts.captions} onChange={(e) => setOpts((o) => ({ ...o, captions: e.target.checked }))} /> Captions, word by word</label>
              <label><input type="checkbox" checked={opts.hook} onChange={(e) => setOpts((o) => ({ ...o, hook: e.target.checked }))} /> Its hook on screen for the first seconds</label>
              {cutaways > 0 && (
                <label>
                  <input type="checkbox" checked={opts.cutaways} onChange={(e) => setOpts((o) => ({ ...o, cutaways: e.target.checked }))} /> The {cutaways === 1 ? 'cutaway' : `${cutaways} cutaways`} from your edit, in the shorts {cutaways === 1 ? 'it falls' : 'they fall'} inside
                </label>
              )}
              <label className="ps-ms-punch">
                Punch-in zooms{' '}
                <select value={opts.punch} onChange={(e) => setOpts((o) => ({ ...o, punch: e.target.value as PunchStyle }))} title={PUNCH_STYLES.find((x) => x.style === opts.punch)?.hint}>
                  {PUNCH_STYLES.map((x) => (
                    <option key={x.style} value={x.style}>{x.label}</option>
                  ))}
                </select>
              </label>
              <label><input type="checkbox" checked={follow} disabled={!followable} onChange={(e) => setOpts((o) => ({ ...o, follow: e.target.checked }))} /> {talk ? 'The frame shows whoever is talking' : 'The frame follows you when you move'}</label>
              <p className="muted">
                {!followable
                  ? `This server can’t find you in the picture (${tools.data?.follow?.why?.replace(/\.$/, '') ?? 'no cut-out model'}), so the recording fills the frame from its middle. You can move it in each short’s project.`
                  : talk && follow
                    ? 'You have named the people in this recording, so each short cuts to whoever is talking, with the two of them one above the other in quick exchanges.'
                    : follow
                    ? `Finding where you are takes about ${followMinutes(ticked.map((r) => r.m))} min on the server first. The camera holds still while you stay near the middle and pans when you move.`
                    : 'The recording fills the 9:16 frame from its middle. You can move it in each short’s project.'}
              </p>
              {plan.rules ? <p className="muted">Your AI followed {plan.rules === 1 ? 'your space’s rule' : `your space’s ${plan.rules} rules`} for cutting.</p> : null}
              {plan.checked ? <p className="muted">Your AI checked the titles and hooks against what is said{plan.checked.fixed.length ? ` and put ${plan.checked.fixed.length} right` : ''}.</p> : null}
              {plan.learned ? <p className="muted">It was told how {plan.learned === 1 ? 'one earlier video' : `${plan.learned} earlier videos`} of yours did well. <a href="/results" target="_blank" rel="noreferrer">Results</a></p> : null}
            </fieldset>
          </div>
          <NamesAsk ws={workspaceId} names={plan.names} where="in a title or hook" onSpell={(n) => setRows((rs) => rs.map((r) => ({ ...r, m: respellMoment(r.m, [n]) })))} />
          <ol className="ps-ms-list" aria-label="Moments">
            {rows.map((r, i) => (
              <li key={r.key} className={clsx('ps-ms-row', r.on && 'on')}>
                <div className="ps-ms-head">
                  <label className="ps-ms-tick">
                    <input type="checkbox" checked={r.on} onChange={(e) => set(r.key, (x) => ({ ...x, on: e.target.checked }))} aria-label={`Make a short of moment ${i + 1}`} />
                    <span className="ps-ms-num">{i + 1}</span>
                  </label>
                  <button className="btn sm" onClick={() => play(r.m)} aria-label={playing === r.m.id ? `Pause moment ${i + 1}` : `Play moment ${i + 1}`}>
                    {playing === r.m.id ? <Pause size={14} /> : <Play size={14} />}
                  </button>
                  <span className="ps-ms-time">
                    {formatDuration(r.m.start)}–{formatDuration(r.m.end)} · {secs(r.m, opts.cut)} s
                  </span>
                  {r.on && clash.has(r.m.id) && <span className="ps-ms-warn">Overlaps another short</span>}
                </div>
                <div className="ps-ms-fields">
                  <label>
                    <span>Title</span>
                    <input className="input" value={r.m.title} maxLength={80} onChange={(e) => set(r.key, (x) => ({ ...x, m: { ...x.m, title: e.target.value } }))} />
                  </label>
                  <label>
                    <span>Hook</span>
                    <input className="input" value={r.m.hook} maxLength={90} onChange={(e) => set(r.key, (x) => ({ ...x, m: { ...x.m, hook: e.target.value } }))} />
                  </label>
                </div>
                {r.m.why && <p className="ps-ms-why"><strong>Why:</strong> {r.m.why}</p>}
                {r.m.weak && <p className="ps-ms-why ps-ms-weak"><strong>It may not give what its title promises:</strong> {r.m.weak} Tick it to make it anyway.</p>}
                <details className="ps-ms-said">
                  <summary>What is said</summary>
                  <p>{(!opts.cut && allSaid(rec.asset, r.m)) || momentText(plan.lines, r.m)}</p>
                </details>
                <div className="ps-ms-nudge" role="group" aria-label={`Moment ${i + 1}’s edges`}>
                  <span>Start</span>
                  <NudgeButton label="a line earlier" aria={`Start moment ${i + 1} a line earlier`} next={nudge(r, 'start', -1)} onPick={(m) => set(r.key, (x) => ({ ...x, m }))} />
                  <NudgeButton label="a line later" aria={`Start moment ${i + 1} a line later`} next={nudge(r, 'start', 1)} onPick={(m) => set(r.key, (x) => ({ ...x, m }))} />
                  <span>End</span>
                  <NudgeButton label="a line earlier" aria={`End moment ${i + 1} a line earlier`} next={nudge(r, 'end', -1)} onPick={(m) => set(r.key, (x) => ({ ...x, m }))} />
                  <NudgeButton label="a line later" aria={`End moment ${i + 1} a line later`} next={nudge(r, 'end', 1)} onPick={(m) => set(r.key, (x) => ({ ...x, m }))} />
                </div>
              </li>
            ))}
          </ol>
        </>
      )}
    </Modal>
  )
}

function NudgeButton({ label, aria, next, onPick }: { label: string; aria: string; next: ShortMoment | null; onPick: (m: ShortMoment) => void }) {
  return (
    <button className="btn sm ghost" aria-label={aria} disabled={!next} title={next ? `${formatDuration(next.start)}–${formatDuration(next.end)} · ${secs(next)} s` : 'Not possible here'} onClick={() => next && onPick(next)}>
      {label}
    </button>
  )
}

/** What writing every short's post asks of the space's AI, said before it starts (part 8c). */
export function postsPrice(n: number): string {
  const q = n * 3
  return `${n === 1 ? 'Three questions' : `Three questions for each (${q} in all)`} to your space’s AI, each at most about as much as writing a short script; the thumbnail’s cut-out is free, on Producer’s server.`
}

/** Export all (part 7d): how many fit the space's plan, said before anything starts; then one go through the queue. */
function ExportAllPanel({ workspaceId, made }: { workspaceId: string; made: Made[] }) {
  const ids = made.map((m) => m.id).join(',')
  const { running, check: checking, posts: postsAsked, items } = useExportAll()
  // this run is about these shorts (an earlier run's are another list)
  const ours = items.length > 0 && items.map((x) => x.projectId).join(',') === ids
  const room = useAsync<ExportRoom>(() => api.exportRoom(workspaceId), [workspaceId, ids, ours && !running])
  const [check, setCheck] = useState(false)
  const [posts, setPosts] = useState(false)
  const plan = room.data ? exportAllPlan(made.length, room.data) : null
  const busy = running && ours
  const other = running && !ours
  return (
    <section className="ps-ms-exportall" aria-label="Export all">
      <h3>Export them all</h3>
      {ours && !running ? (
        <p role="status">{exportAllSummary(items, checking, postsAsked)}</p>
      ) : busy ? (
        <p role="status">
          <Spinner /> {items.filter((x) => x.state === 'done' || x.state === 'failed' || x.state === 'stopped').length} of {items.length} finished. You can close this: they carry on, and you’ll hear when the last one is done{items.some((x) => x.state === 'waiting') ? ' (keep Producer open until the last one has started)' : ''}.
        </p>
      ) : (
        <>
          <p className="muted">Each one as an MP4 for Shorts, Reels and TikTok (9:16, 1080p, captions drawn on), through the export queue like any export.</p>
          {room.error ? <p className="muted">Couldn’t see how much room this space has ({room.error instanceof Error ? room.error.message.replace(/\.$/, '') : 'it failed'}); any export past its plan’s limit is said against its short.</p> : plan ? <p>{plan.words}</p> : <p className="muted"><Spinner /> Seeing how many fit…</p>}
          <label className="ps-ms-check">
            <input type="checkbox" checked={check} onChange={(e) => setCheck(e.target.checked)} /> Run the finish check on each one when it’s done (black or frozen picture, missing sound, captions outside the safe zones)
          </label>
          <label className="ps-ms-check">
            <input type="checkbox" checked={posts} onChange={(e) => setPosts(e.target.checked)} /> Write their posts: the words to post (titles, a description, hashtags and a caption for each platform) and a 9:16 thumbnail for each short, once it is exported.{' '}
            <span className="muted">{postsPrice(made.length)}</span>
          </label>
        </>
      )}
      {ours && !running && postsAsked && <SendAllToPublisher workspaceId={workspaceId} items={items} />}
      <div className="ps-ms-exportall-actions">
        {busy && items.some((x) => x.state === 'waiting') && <button className="btn" onClick={stopExportAll}>Don’t start the rest</button>}
        {!busy && (
          <button
            className="btn primary"
            disabled={other || !!plan?.blocked || (!plan && !room.error)}
            title={other ? 'Another Export all is still going' : undefined}
            onClick={() => void exportAll(made.map((m) => ({ projectId: m.id, name: m.name, project: m.project })), { check, posts })}
          >
            <Download size={15} /> {ours ? 'Export them all again' : made.length === 1 ? 'Export it' : `Export all ${made.length}`}
          </button>
        )}
      </div>
    </section>
  )
}

/** One short's (or a recipe's video's) part in Export all, beside its name. */
export function ExportState({ projectId }: { projectId: string }) {
  const it: ExportAllItem | undefined = useExportAll((s) => s.items.find((x) => x.projectId === projectId))
  if (!it) return null
  const pct = (p?: number) => (p ? ` ${Math.round(p * 100)}%` : '')
  switch (it.state) {
    case 'waiting':
      return <em className="ps-ms-state muted">Waiting for room</em>
    case 'stopped':
      return <em className="ps-ms-state muted">Not started</em>
    case 'exporting':
      return <em className="ps-ms-state"><Spinner /> Exporting{pct(it.progress)}</em>
    case 'checking':
      return <em className="ps-ms-state"><Spinner /> Checking</em>
    case 'posting':
      return <em className="ps-ms-state"><Spinner /> Writing its post{pct(it.progress)}</em>
    case 'failed':
      return <em className="ps-ms-state ps-ms-bad" title={it.error}>Not exported: {it.error}</em>
    case 'done':
      return (
        <>
          {it.problems ? <em className="ps-ms-state ps-ms-bad">{it.problems === 1 ? '1 thing to look at' : `${it.problems} things to look at`}</em> : null}
          {it.problems === 0 && <em className="ps-ms-state muted">Checked: fine</em>}
          {it.checkNote && <em className="ps-ms-state muted" title={it.checkNote}>Not checked</em>}
          {it.postNote && <em className="ps-ms-state ps-ms-bad" title={it.postNote}>{it.posted || it.cover ? 'Post partly written' : 'No post written'}</em>}
          {it.result && (it.posted || it.cover) && (
            <button className="btn sm" onClick={() => openReadyToPost({ exportId: it.result!.exportId, name: it.name, projectId: it.projectId, projectName: it.name })} aria-label={`Words to post for ${it.name}`}>
              <Megaphone size={14} /> Post
            </button>
          )}
          {it.result && (it.posted || it.cover) && (
            <a className="btn sm" href={postKitUrl(it.result.exportId)} download aria-label={`Post kit for ${it.name}`}>
              <Package size={14} /> Kit
            </a>
          )}
          {it.result && <a className="btn sm" href={downloadUrl(it.result.url)} download aria-label={`Download ${it.name}`}><Download size={14} /> Download</a>}
        </>
      )
  }
}
