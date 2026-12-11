// Other languages (roadmap step 11, part 11c): the Captions tab's "Dub…". The shown caption track's lines (a language
// other than the recording's) are spoken by a Gemini voice on the space's own key (job 'ai.dub'), and the dub goes on
// its own track; the recording ducks under it and that language's captions show (core placeDub, one undoable edit).
// The price is on the button first. Cloned voices stay in Voice Studio on the desktop.
import { DUB_VOICES, dubLines, dubPrice, languageName, placeDub, type Asset } from '@producer/core'
import { AudioLines } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api, waitForJob } from '../lib/api'
import { toast, toastError } from '../lib/toast'
import { useEditor } from './store'

export interface DubbedResult {
  asset: Asset
  language: string
  lines: number
  sped: number
  over: number
  model: string
}

export const dubPriceWords = (usd: number) => (usd > 0 ? `roughly $${usd < 0.01 ? '0.01' : usd.toFixed(2)}` : '')

export function DubCaptions({ trackId, onClose }: { trackId: string; onClose: () => void }) {
  const project = useEditor((s) => s.project)
  const workspaceId = useEditor((s) => s.workspaceId)
  const projectId = useEditor((s) => s.projectId)
  const track = project.tracks.find((t) => t.id === trackId)
  const language = track?.language ?? ''
  const name = language ? languageName(language) : ''
  const [voice, setVoice] = useState<string>(DUB_VOICES[0].id)
  const [speech, setSpeech] = useState<{ model: string } | null>()
  const [working, setWorking] = useState<string | null>(null)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    if (workspaceId)
      api
        .produceCapabilities(workspaceId)
        .then((c) => alive.current && setSpeech(c.speech ?? null))
        .catch(() => alive.current && setSpeech(null))
    return () => {
      alive.current = false
    }
  }, [workspaceId])
  const lines = dubLines(project, trackId)
  const price = dubPriceWords(dubPrice(lines))

  const go = async () => {
    if (!workspaceId || !language) return
    setWorking(`Dubbing into ${name}`)
    try {
      // the lines as they are now
      const now = dubLines(useEditor.getState().project, trackId)
      const job = await api.dubCaptions({ workspaceId, projectId: projectId || undefined, language, voice, lines: now })
      const done = await waitForJob<DubbedResult>(job.id, (j) => alive.current && setWorking(j.message || `Dubbing into ${name}`), 1000, { patienceMs: 300_000 })
      if (done.status !== 'done' || !done.result) throw new Error(done.error || `The dub into ${name} didn’t finish. Try again in a moment.`)
      const s = useEditor.getState()
      const r = placeDub(s.project, done.result.asset, language, trackId)
      s.commit(r.project, `Dub in ${name}`)
      const { over } = done.result
      toast(
        over
          ? `Dubbed into ${name}. ${over} line${over === 1 ? ' runs' : 's run'} a little past ${over === 1 ? 'its' : 'their'} caption; shorten ${over === 1 ? 'it' : 'them'} and dub again if it matters.`
          : `Dubbed into ${name}. Your own voice drops while the dub speaks; mute the “Dub · ${name}” track to hear the original.`,
      )
      onClose()
    } catch (e) {
      toastError(e)
      if (alive.current) setWorking(null)
    }
  }

  if (working)
    return (
      <div className="cap-translate" role="status">
        <p>{working}…</p>
      </div>
    )
  return (
    <div className="cap-translate">
      <p className="ed-note" style={{ marginTop: 0 }}>
        A voice speaks these {lines.length} {name} lines at their caption times, on its own track. Your own voice drops underneath it; music and sound effects stay.
      </p>
      <label className="row" style={{ gap: 6 }}>
        Voice{' '}
        <select value={voice} onChange={(e) => setVoice(e.target.value)} aria-label="Voice">
          {DUB_VOICES.map((v) => (
            <option key={v.id} value={v.id}>
              {v.id} ({v.sound})
            </option>
          ))}
        </select>
      </label>
      {speech === null && <p className="muted">Dubbing needs a Gemini API key (Google’s speech voices). Add one in Settings → AI.</p>}
      <p className="muted" style={{ fontSize: 12 }}>Billed to your Gemini key. To dub in your own cloned voice, use Voice Studio in the desktop app.</p>
      <div className="row">
        <button className="btn primary sm" onClick={() => void go()} disabled={!speech || !lines.length || !language}>
          <AudioLines size={13} /> {`Dub into ${name}${price ? ` (${price})` : ''}`}
        </button>
        <button className="btn sm ghost" onClick={onClose}>Cancel</button>
      </div>
    </div>
  )
}
