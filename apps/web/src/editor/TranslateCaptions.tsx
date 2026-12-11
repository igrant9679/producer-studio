// Other languages (roadmap step 11, part 11a): the Captions tab's "Translate…". Tick up to five languages; the space's
// AI translates the shown track's lines, one job per language, and each language becomes its own caption track with
// the same timing (core addTranslatedTrack), one undoable edit each. The price is on the button first.
import { CAPTION_LANGUAGES, TRANSLATE, addTranslatedTrack, captionLanguages, languageName, linesToTranslate, translatePrice } from '@producer/core'
import { Languages } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api, waitForJob, type TranslatedCaptions } from '../lib/api'
import { toast, toastError } from '../lib/toast'
import { systemApi } from '../shell/system'
import { usableScriptAi } from './FinishCheck'
import { useEditor } from './store'

export function translatePriceWords(ai: { provider: string; model?: string }, words: number, languages: number): string {
  if (ai.provider === 'claude-cli') return 'on your own Claude plan'
  const usd = translatePrice(ai.provider, ai.model ?? '', words, languages)
  if (!(usd > 0)) return ''
  return `roughly $${usd < 0.01 ? '0.01' : usd.toFixed(2)}`
}

export function TranslateCaptions({ trackId, onDone, onClose }: { trackId: string; onDone: (trackId: string) => void; onClose: () => void }) {
  const project = useEditor((s) => s.project)
  const workspaceId = useEditor((s) => s.workspaceId)
  const source = project.tracks.find((t) => t.id === trackId)
  const have = new Set(captionLanguages(project).map((l) => l.toLowerCase()))
  const offered = CAPTION_LANGUAGES.filter((l) => !have.has(l.toLowerCase()))
  const [picked, setPicked] = useState<string[]>([])
  const [ai, setAi] = useState<{ provider: string; model?: string }>()
  const [working, setWorking] = useState<string | null>(null)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    if (workspaceId)
      systemApi
        .aiSettings(workspaceId)
        .then((x) => alive.current && setAi(usableScriptAi(x)))
        .catch(() => alive.current && setAi({ provider: 'none' }))
    return () => {
      alive.current = false
    }
  }, [workspaceId])
  const lines = linesToTranslate(project, trackId)
  const words = lines.reduce((n, l) => n + l.text.split(/\s+/).length, 0)
  const none = ai?.provider === 'none'
  const price = ai && !none && picked.length ? translatePriceWords(ai, words, picked.length) : ''
  const toggle = (l: string) => setPicked((p) => (p.includes(l) ? p.filter((x) => x !== l) : p.length < TRANSLATE.most ? [...p, l] : p))

  const go = async () => {
    if (!workspaceId) return
    let last: string | undefined
    let short = 0
    for (const lang of picked) {
      const name = languageName(lang)
      setWorking(`Translating into ${name}`)
      try {
        // the lines as they are now (the person may have edited them while an earlier language ran)
        const now = linesToTranslate(useEditor.getState().project, trackId)
        const job = await api.translateCaptions(workspaceId, lang, now, source?.language)
        const done = await waitForJob<TranslatedCaptions>(job.id, (j) => alive.current && setWorking(j.message || `Translating into ${name}`), 1000, { patienceMs: 120_000 })
        if (done.status !== 'done' || !done.result) throw new Error(done.error || `Your AI couldn’t translate the captions into ${name}. Try again in a moment.`)
        const s = useEditor.getState()
        const r = addTranslatedTrack(s.project, trackId, lang, done.result.lines)
        if (!r.trackId) throw new Error('The caption track is gone.')
        s.commit(r.project, `Captions in ${name}`)
        last = r.trackId
        short += done.result.missing
      } catch (e) {
        toastError(e)
        break
      }
    }
    if (!alive.current) return
    setWorking(null)
    if (last) {
      toast(short ? `Translated. ${short} line${short === 1 ? '' : 's'} kept ${short === 1 ? 'its' : 'their'} own words; change them on the new track.` : 'Translated. Each language is its own caption track; the one shown is the one exports burn in.')
      onDone(last)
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
        Translate these {lines.length} lines into other languages. Each becomes its own caption track with the same timing; pick which one shows in the video. Up to {TRANSLATE.most} at once.
      </p>
      <div className="cap-langgrid" role="group" aria-label="Languages">
        {offered.map((l) => (
          <label key={l} className="row" style={{ gap: 6 }}>
            <input type="checkbox" checked={picked.includes(l)} disabled={!picked.includes(l) && picked.length >= TRANSLATE.most} onChange={() => toggle(l)} /> {languageName(l)}
          </label>
        ))}
      </div>
      {none && <p className="muted">Translating needs your AI. Add one in Settings → AI.</p>}
      <div className="row">
        <button className="btn primary sm" onClick={() => void go()} disabled={none || !ai || !picked.length || !lines.length}>
          <Languages size={13} /> {picked.length ? `Translate into ${picked.length === 1 ? languageName(picked[0]) : `${picked.length} languages`}${price ? ` (${price})` : ''}` : 'Translate'}
        </button>
        <button className="btn sm ghost" onClick={onClose}>Cancel</button>
      </div>
    </div>
  )
}
