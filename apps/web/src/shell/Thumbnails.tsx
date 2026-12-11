// Ready to post, part 8b (plans/next-roadmap.md on the reports branch): three thumbnails for an export. Producer offers
// six frames (the moments something is shown, then evenly through), cuts the person out of the one picked (free, on
// the server), has the space's AI write two to five words that add to the title (or takes the person's), and draws
// three designs by fixed code: You, cut out; Brand; Headline (job 'ai.export.thumbs'). Each is checked at the size it
// is seen in a list (core/thumbnails.ts checkThumbnail), and the one chosen becomes the export's thumbnail and its share
// page's poster. An AI picture behind is optional, on the space's picture key, its price said first.
import { THUMB_DESIGN_ABOUT, THUMB_DESIGN_NAMES, THUMB_LIST_WIDTH, type ExportThumbs, type ThumbDesign, type ThumbDesignResult, cleanThumbWords, thumbWordsProblems } from '@producer/core'
import { Check, Download, Package, RotateCcw, Sparkles, TriangleAlert } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import { api, waitForJob, type ThumbPicture } from '../lib/api'
import { claimJobNotice } from '../lib/notify'
import { toast, toastError } from '../lib/toast'
import { parseClock } from './ReadyToPost'
import { Modal, Progress, Spinner, useEditGate } from './ui'
import './thumbnails.css'

export interface ThumbTarget {
  exportId: string
  name: string
}

/** Open the thumbnails from anywhere (the export window, the Exports page, Ready to post). */
export const useThumbnails = create<{ target: ThumbTarget | null }>(() => ({ target: null }))
export const openThumbnails = (target: ThumbTarget) => useThumbnails.setState({ target })

/** The post kit (part 8c): one zip of the video, its thumbnails, its caption file and the words to post. */
export const postKitUrl = (exportId: string) => `/api/exports/${encodeURIComponent(exportId)}/kit`

/** Lists of exports hear when a design becomes an export's thumbnail (its picture and label change). */
const chosenListeners = new Set<(exportId: string, design: ThumbDesign) => void>()
export function onThumbChosen(fn: (exportId: string, design: ThumbDesign) => void): () => void {
  chosenListeners.add(fn)
  return () => void chosenListeners.delete(fn)
}

export function ThumbnailsHost() {
  const target = useThumbnails((s) => s.target)
  return target ? <Thumbnails key={target.exportId} target={target} onClose={() => useThumbnails.setState({ target: null })} /> : null
}

const clock = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`
const cents = (p: ThumbPicture) => ('cents' in p && p.cents ? `about ${p.cents} cents` : 'a few cents')
const keyName = (p: ThumbPicture) => ('provider' in p ? (p.provider === 'openai' ? 'OpenAI' : p.provider === 'gemini' ? 'Gemini' : p.provider) : '')

type Working = { progress: number; message: string }

export function Thumbnails({ target, onClose }: { target: ThumbTarget; onClose: () => void }) {
  const gate = useEditGate()
  const [thumbs, setThumbs] = useState<ExportThumbs | null | undefined>(undefined)
  const [picture, setPicture] = useState<ThumbPicture>({ why: '' })
  const [working, setWorking] = useState<Working | null>(null)
  const [error, setError] = useState<string>()
  const [words, setWords] = useState('')
  const [frameAt, setFrameAt] = useState<number>()
  const [moment, setMoment] = useState('')
  const [behind, setBehind] = useState(false)
  const [choosing, setChoosing] = useState<ThumbDesign>()
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => void (alive.current = false)
  }, [])

  const show = (t: ExportThumbs | null) => {
    setThumbs(t)
    if (t) {
      setWords(t.words)
      setFrameAt(t.frameAt)
      setMoment('')
      setBehind(!!t.background)
    }
  }

  useEffect(() => {
    api.thumbs(target.exportId).then(
      (r) => {
        if (!alive.current) return
        setPicture(r.picture)
        show(r.thumbs)
      },
      (e) => alive.current && (setThumbs(null), setError(e instanceof Error ? e.message : String(e))),
    )
  }, [target.exportId])

  const canPicture = 'provider' in picture
  const typedAt = moment.trim() ? parseClock(moment) : undefined
  const pickedAt = typedAt ?? frameAt
  const wordsChanged = !!thumbs && cleanThumbWords(words) !== thumbs.words
  const typedProblems = words.trim() ? thumbWordsProblems(cleanThumbWords(words), '').filter((p) => p.startsWith('Use')) : ['Write two to five words.']

  async function make(o: { newWords?: boolean; newPicture?: boolean } = {}) {
    setError(undefined)
    setWorking({ progress: 0, message: 'Starting' })
    try {
      const background = behind ? (o.newPicture || !thumbs?.background ? 'make' : 'keep') : thumbs ? 'none' : undefined
      const job = await api.makeThumbs(target.exportId, {
        ...(thumbs && pickedAt !== undefined ? { frameAt: pickedAt } : {}),
        ...(thumbs && !o.newWords && (wordsChanged || thumbs.wordsBy === 'person') && words.trim() ? { words: cleanThumbWords(words) } : {}),
        ...(o.newWords ? { newWords: true } : {}),
        ...(background ? { background } : {}),
      })
      claimJobNotice(job.id)
      const done = await waitForJob<{ thumbs: ExportThumbs }>(job.id, (j) => alive.current && setWorking({ progress: j.progress, message: j.message || 'Drawing' }), 1000, { patienceMs: 120_000 })
      if (!alive.current) return
      if (done.status !== 'done' || !done.result) throw new Error(done.error || 'The thumbnails couldn’t be made')
      show(done.result.thumbs)
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : String(e))
    } finally {
      if (alive.current) setWorking(null)
    }
  }

  async function choose(d: ThumbDesign) {
    setChoosing(d)
    try {
      const r = await api.chooseThumb(target.exportId, d)
      if (alive.current) setThumbs(r.thumbs)
      for (const fn of chosenListeners) fn(target.exportId, d)
      toast('That is the export’s thumbnail now, and its share page’s poster.')
    } catch (e) {
      toastError(e)
    } finally {
      if (alive.current) setChoosing(undefined)
    }
  }

  const src = (kind: 'design' | 'frame', name: string | number) => `/api/exports/${encodeURIComponent(target.exportId)}/thumbs/${kind}/${name}?v=${thumbs?.madeAt ?? 0}`
  const footer = (
    <>
      <span className="ps-th-muted">
        {thumbs &&
          `Made ${new Date(thumbs.madeAt).toLocaleString()}. Words ${thumbs.wordsBy === 'ai' ? `by your AI${thumbs.rules ? ` (given your space’s ${thumbs.rules === 1 ? 'rule' : `${thumbs.rules} rules`} for posts)` : ''}` : thumbs.wordsBy === 'person' ? 'yours' : 'from the title'}.`}
      </span>
      <span className="spacer" />
      {thumbs && (
        <a className="btn ghost" href={postKitUrl(target.exportId)} download title="One zip: the video, these thumbnails (the one in use as thumbnail.jpg), its caption file and the words to post">
          <Package size={14} /> Post kit
        </a>
      )}
      <button type="button" className="btn" onClick={onClose}>Close</button>
    </>
  )

  const Behind = () => (
    <label className={`ps-th-behind${canPicture ? '' : ' off'}`}>
      <input type="checkbox" checked={behind} disabled={!canPicture || !gate.canEdit} onChange={(e) => setBehind(e.target.checked)} />
      <span>
        An AI picture behind you{' '}
        <span className="ps-th-muted">
          {canPicture ? `(${cents(picture)} on your space’s ${keyName(picture)} key${thumbs?.background ? '; the one made before is kept unless you ask for another' : ''})` : `(${'why' in picture && picture.why ? picture.why.replace(/\.$/, '') : 'your space has no picture key'})`}
        </span>
      </span>
    </label>
  )

  return (
    <Modal title="Thumbnails" subtitle={target.name} onClose={onClose} width={920} footer={footer} className="ps-th">
      {error && <p className="ed-note ed-note-warn ps-th-error" role="alert"><TriangleAlert size={13} /> {error}</p>}
      {thumbs === undefined ? (
        <div className="ps-th-loading"><Spinner size={16} /> Loading</div>
      ) : working ? (
        <div className="ps-th-working" aria-live="polite">
          <p>{working.message}…</p>
          <Progress value={working.progress} />
          <p className="ps-th-muted">You can close this: the thumbnails are kept with the export.</p>
        </div>
      ) : !thumbs ? (
        <div className="ps-th-intro">
          <p>
            Producer makes three thumbnails for this export, each a different design: <b>{THUMB_DESIGN_NAMES.cutout}</b>, <b>{THUMB_DESIGN_NAMES.brand}</b> and <b>{THUMB_DESIGN_NAMES.headline}</b>. It picks the frame from the moments you show something, cuts you out of it (free, on Producer’s server), and your space’s AI writes two to five words that add to the title (one short question, a few cents). You can change the frame and the words after.
          </p>
          <p className="ps-th-muted">
            Each one is checked at the size people see it in a list (about 170 pixels wide on a phone): the words tall enough to read, standing out from what is behind them, off your face, and nothing in the corner where YouTube shows the video’s length. A short gets a 9:16 cover for Shorts, Reels and TikTok instead.
          </p>
          <Behind />
          <div className="ps-th-actions">
            <button type="button" className="btn primary" onClick={() => void make()} disabled={!gate.canEdit} data-tip={gate.tip}>Make them</button>
          </div>
        </div>
      ) : (
        <div className="ps-th-body">
          {thumbs.note && <p className="ed-note ed-note-warn">{thumbs.note}</p>}
          <div className={`ps-th-designs ${thumbs.shape}`}>
            {thumbs.designs.map((d) => (
              <Design key={d.design} d={d} thumbs={thumbs} src={src('design', d.design)} chosen={thumbs.chosen === d.design} busy={choosing === d.design} canEdit={gate.canEdit} tip={gate.tip} onChoose={() => void choose(d.design)} />
            ))}
          </div>

          <section className="ps-th-change" aria-labelledby="th-change">
            <h3 id="th-change">Change them</h3>
            <div className="ps-th-field">
              <label htmlFor="th-words">The words</label>
              <input id="th-words" className="input" value={words} maxLength={60} disabled={!gate.canEdit} onChange={(e) => setWords(e.target.value)} />
              {thumbs.wordOptions.length > 1 && (
                <div className="ps-th-options" role="group" aria-label="Your AI’s other words">
                  {thumbs.wordOptions.map((w) => (
                    <button key={w} type="button" className={`btn sm${cleanThumbWords(words) === w ? ' primary' : ''}`} aria-pressed={cleanThumbWords(words) === w} onClick={() => setWords(w)} disabled={!gate.canEdit}>{w}</button>
                  ))}
                </div>
              )}
              {(wordsChanged ? typedProblems : thumbs.wordProblems).map((p) => (
                <p key={p} className="ps-th-flag"><TriangleAlert size={12} /> {p}</p>
              ))}
            </div>
            <div className="ps-th-field">
              <span className="ps-th-label" id="th-frames">The frame</span>
              <div className="ps-th-frames" role="radiogroup" aria-labelledby="th-frames">
                {thumbs.frames.map((f, i) => (
                  <button
                    key={f.at}
                    type="button"
                    role="radio"
                    aria-checked={typedAt === undefined && frameAt === f.at}
                    className={`ps-th-frame${typedAt === undefined && frameAt === f.at ? ' on' : ''}`}
                    onClick={() => {
                      setFrameAt(f.at)
                      setMoment('')
                    }}
                    disabled={!gate.canEdit}
                    data-tip={f.why}
                    aria-label={`${clock(f.at)}: ${f.why}`}
                  >
                    <img src={src('frame', i)} alt="" />
                    <span>{clock(f.at)}</span>
                  </button>
                ))}
              </div>
              <div className="ps-th-moment">
                <label htmlFor="th-moment">Or another moment</label>
                <input id="th-moment" className="input" placeholder="m:ss" value={moment} disabled={!gate.canEdit} onChange={(e) => setMoment(e.target.value)} />
                {moment.trim() && typedAt === undefined && <span className="ps-th-flag"><TriangleAlert size={12} /> Write the time as m:ss, for example 1:05.</span>}
              </div>
            </div>
            <Behind />
            <div className="ps-th-actions">
              <button type="button" className="btn ghost" onClick={() => void make({ newWords: true })} disabled={!gate.canEdit} data-tip={gate.tip}>
                <Sparkles size={14} /> New words from your AI
              </button>
              {behind && thumbs.background && (
                <button type="button" className="btn ghost" onClick={() => void make({ newPicture: true })} disabled={!gate.canEdit || !canPicture}>
                  Another picture behind ({cents(picture)})
                </button>
              )}
              <span className="spacer" />
              <button type="button" className="btn primary" onClick={() => void make()} disabled={!gate.canEdit || (wordsChanged && typedProblems.length > 0) || (!!moment.trim() && typedAt === undefined)} data-tip={gate.tip}>
                <RotateCcw size={14} /> Draw them again
              </button>
            </div>
          </section>
        </div>
      )}
    </Modal>
  )
}

function Design({ d, thumbs, src, chosen, busy, canEdit, tip, onChoose }: { d: ThumbDesignResult; thumbs: ExportThumbs; src: string; chosen: boolean; busy: boolean; canEdit: boolean; tip?: string; onChoose: () => void }) {
  const c = d.check
  const passed = !c.problems.length
  const list = THUMB_LIST_WIDTH[thumbs.shape]
  return (
    <article className={`ps-th-design${chosen ? ' chosen' : ''}`} aria-label={THUMB_DESIGN_NAMES[d.design]}>
      <img className="ps-th-full" src={src} alt={`${THUMB_DESIGN_NAMES[d.design]}: ${thumbs.words}`} />
      <div className="ps-th-head">
        <h3>{THUMB_DESIGN_NAMES[d.design]}</h3>
        {chosen && <span className="ps-th-badge"><Check size={12} /> Your thumbnail</span>}
      </div>
      <p className="ps-th-muted">{THUMB_DESIGN_ABOUT[d.design]}</p>
      <div className="ps-th-small">
        <img src={src} alt="" style={{ width: list }} />
        <span className="ps-th-muted">As it looks in a list</span>
      </div>
      {passed ? (
        <p className="ps-th-pass"><Check size={12} /> Readable in a list: words {Math.min(...c.lines)} px tall at {c.listWidth} px wide, {c.contrast ?? '–'}:1 against what is behind them, clear of your face and of where the platform prints over it.</p>
      ) : (
        <ul className="ps-th-flags">
          {c.problems.map((p) => (
            <li key={p.kind}><TriangleAlert size={12} /> {p.text}</li>
          ))}
        </ul>
      )}
      <div className="ps-th-actions">
        <a className="btn sm" href={`${src}&download=1`} download aria-label={`Download ${THUMB_DESIGN_NAMES[d.design]}`}>
          <Download size={13} /> Download
        </a>
        <span className="spacer" />
        <button type="button" className={`btn sm${passed && !chosen ? ' primary' : ''}`} onClick={onChoose} disabled={chosen || busy || !canEdit} data-tip={tip}>
          {busy && <Spinner size={12} />} {chosen ? 'In use' : 'Use this one'}
        </button>
      </div>
    </article>
  )
}
