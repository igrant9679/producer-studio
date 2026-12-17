// Pictures to post (roadmap step 24): quote cards and carousels from an export, in the brand's colours and fonts and in
// each network's size. Producer finds the lines (every line said, frames, and the space's AI's picks: quotes that stand
// alone and a carousel, each quote a line as it was said), the person picks or changes them, and fixed code draws the
// pictures (job 'ai.export.pictures'), each checked at the width a post has in a phone's feed. They are kept with the
// export, in its post kit, and Send to Publisher makes them a post that waits for approval there. Step 27: the space's AI
// can look at a set when asked (its price said first), for what the code's check can't judge.
import {
  CAROUSEL,
  KIND_SIZES,
  PICTURE_KIND_NAMES,
  PICTURE_SIZES,
  type CarouselPlan,
  type PictureKind,
  type PictureLine,
  type PictureSet,
  type PictureSize,
  type PictureSpec,
  type PostPictures,
  cleanQuote,
  pictureLookPrice,
  pictureFileName,
  setPasses,
  specProblems,
} from '@producer/core'
import { Check, Download, ExternalLink, Eye, Pencil, Plus, Send, Sparkles, Trash2, TriangleAlert } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { create } from 'zustand'
import { api, waitForJob } from '../lib/api'
import { claimJobNotice } from '../lib/notify'
import { toast, toastError } from '../lib/toast'
import { parseClock } from './ReadyToPost'
import { postKitUrl } from './Thumbnails'
import { Modal, Progress, Spinner, TabPanel, Tabs, useEditGate } from './ui'
import './pictures-to-post.css'

export interface PicturesTarget {
  exportId: string
  name: string
}

/** Open Pictures to post from anywhere (Ready to post, the Exports page, the export window). */
export const usePicturesToPost = create<{ target: PicturesTarget | null }>(() => ({ target: null }))
export const openPicturesToPost = (target: PicturesTarget) => usePicturesToPost.setState({ target })

export function PicturesToPostHost() {
  const target = usePicturesToPost((s) => s.target)
  return target ? <PicturesToPost key={target.exportId} target={target} onClose={() => usePicturesToPost.setState({ target: null })} /> : null
}

const clock = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`
type Working = { progress: number; message: string }

/** What is being made: the words, what is behind them and the sizes; `setId` when a set is being changed. */
interface Draft {
  kind: PictureKind
  quote: string
  at: number
  by: string
  plan: CarouselPlan
  frame: 'brand' | number
  moment: string
  sizes: PictureSize[]
  setId?: string
}

const emptyPlan = (): CarouselPlan => ({ cover: '', points: [], end: 'Watch the whole video' })

function startDraft(p: PostPictures, kind: PictureKind = 'quote'): Draft {
  const q = p.quotes[0] ?? p.lines[0]
  return { kind, quote: q ? cleanQuote(q.text) : '', at: q?.at ?? 0, by: '', plan: p.plan ? structuredClone(p.plan) : emptyPlan(), frame: 'brand', moment: '', sizes: [...KIND_SIZES[kind]], setId: undefined }
}

function draftOf(set: PictureSet, p: PostPictures): Draft {
  const s = set.spec
  const base = startDraft(p, s.kind)
  const frame = s.frameAt == null ? 'brand' : p.frames.findIndex((f) => Math.abs(f.at - s.frameAt!) < 0.01)
  return {
    ...base,
    ...(s.kind === 'quote' ? { quote: s.quote, at: s.at } : { plan: structuredClone(s.plan) }),
    by: s.by,
    frame: frame === 'brand' ? 'brand' : frame >= 0 ? frame : 'brand',
    moment: frame !== 'brand' && frame < 0 && s.frameAt != null ? clock(s.frameAt) : '',
    sizes: [...s.sizes],
    setId: set.id,
  }
}

export function PicturesToPost({ target, onClose }: { target: PicturesTarget; onClose: () => void }) {
  const gate = useEditGate()
  const [pictures, setPictures] = useState<PostPictures | null | undefined>(undefined)
  const [publisher, setPublisher] = useState<{ connected: boolean } | null>(null)
  const [ai, setAi] = useState<{ provider: string; model?: string } | null>(null)
  const [working, setWorking] = useState<Working | null>(null)
  const [error, setError] = useState<string>()
  const [draft, setDraft] = useState<Draft | null>(null)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => void (alive.current = false)
  }, [])

  const show = (p: PostPictures | null) => {
    setPictures(p)
    if (p) setDraft((d) => d ?? startDraft(p))
  }

  useEffect(() => {
    api.pictures(target.exportId).then(
      (r) => {
        if (!alive.current) return
        setPublisher(r.publisher)
        setAi(r.ai ?? null)
        show(r.pictures)
      },
      (e) => alive.current && (setPictures(null), setError(e instanceof Error ? e.message : String(e))),
    )
  }, [target.exportId]) // eslint-disable-line react-hooks/exhaustive-deps

  async function run(start: () => Promise<{ id: string }>, what: string): Promise<PostPictures | null> {
    setError(undefined)
    setWorking({ progress: 0, message: 'Starting' })
    try {
      const job = await start()
      claimJobNotice(job.id)
      const done = await waitForJob<{ pictures: PostPictures }>(job.id, (j) => alive.current && setWorking({ progress: j.progress, message: j.message || what }), 1000, { patienceMs: 180_000 })
      if (!alive.current) return null
      if (done.status !== 'done' || !done.result) throw new Error(done.error || `${what} didn’t work`)
      return done.result.pictures
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : String(e))
      return null
    } finally {
      if (alive.current) setWorking(null)
    }
  }

  async function find() {
    const p = await run(() => api.suggestPictures(target.exportId), 'Finding the lines')
    if (p) {
      setPictures(p)
      setDraft(startDraft(p, draft?.kind))
    }
  }

  const said = useMemo(() => (pictures?.lines ?? []).map((l) => l.text).join(' '), [pictures])
  const typedAt = draft?.moment.trim() ? parseClock(draft.moment) : undefined
  const spec: PictureSpec | null = draft
    ? (() => {
        const frameAt = typedAt ?? (draft.frame === 'brand' ? null : (pictures?.frames[draft.frame]?.at ?? null))
        return draft.kind === 'quote'
          ? { kind: 'quote', quote: cleanQuote(draft.quote), at: draft.at, by: draft.by.trim(), frameAt, sizes: draft.sizes }
          : { kind: 'carousel', plan: draft.plan, by: draft.by.trim(), frameAt, sizes: draft.sizes }
      })()
    : null
  const problems = spec ? specProblems(spec, said) : []
  const blocked = !spec
    ? 'Find the lines first.'
    : !spec.sizes.length
      ? 'Choose at least one size.'
      : spec.kind === 'quote' && !spec.quote
        ? 'Pick or write the quote.'
        : spec.kind === 'carousel' && (!spec.plan.cover.trim() || spec.plan.points.length < CAROUSEL.minPoints || spec.plan.points.some((p) => !p.heading.trim() || !p.quote.trim()))
          ? `A carousel needs a cover and at least ${CAROUSEL.minPoints} points, each with a heading and a line.`
          : draft?.moment.trim() && typedAt === undefined
            ? 'Write the moment as m:ss, for example 1:05.'
            : null

  async function drawIt() {
    if (!spec || blocked) return
    const p = await run(() => api.drawPictures(target.exportId, spec, draft?.setId), 'Drawing the pictures')
    if (p) {
      setPictures(p)
      setDraft((d) => (d ? { ...d, setId: undefined } : d))
      toast(draft?.setId ? 'Drawn again.' : 'Made. It is at the top of the list, and in the post kit.')
    }
  }

  const footer = (
    <>
      <span className="ps-pp-muted">
        {pictures && `Lines found ${new Date(pictures.madeAt).toLocaleString()}${pictures.suggestedBy === 'ai' ? `, picked by your AI${pictures.rules ? ` (given your space’s ${pictures.rules === 1 ? 'rule' : `${pictures.rules} rules`} for posts)` : ''}` : ''}.`}
      </span>
      <span className="spacer" />
      {!!pictures?.sets.length && (
        <a className="btn ghost" href={postKitUrl(target.exportId)} download title="One zip: the video, its thumbnails, these pictures, its caption file and the words to post">
          Post kit
        </a>
      )}
      <button type="button" className="btn" onClick={onClose}>Close</button>
    </>
  )

  return (
    <Modal title="Pictures to post" subtitle={target.name} onClose={onClose} width={980} footer={footer} className="ps-pp">
      {error && <p className="ed-note ed-note-warn ps-pp-error" role="alert"><TriangleAlert size={13} /> {error}</p>}
      {pictures === undefined ? (
        <div className="ps-pp-loading"><Spinner size={16} /> Loading</div>
      ) : working ? (
        <div className="ps-pp-working" aria-live="polite">
          <p>{working.message}…</p>
          <Progress value={working.progress} />
          <p className="ps-pp-muted">You can close this: the pictures are kept with the export.</p>
        </div>
      ) : !pictures ? (
        <div className="ps-pp-intro">
          <p>
            Make pictures to post beside the video, from what you say in it: a <b>quote card</b> (one line, big) or a <b>carousel</b> (a cover, a few points each quoting you, and an end), in your brand’s colours and fonts and in each network’s size: portrait 4:5 for Instagram, Facebook and Threads, square for LinkedIn, wide for X and Bluesky, and 9:16 for stories.
          </p>
          <p className="ps-pp-muted">
            First Producer reads what is said and your space’s AI picks the lines that stand alone and a carousel (one short question about the transcript, a few cents). Every quote is a line exactly as you said it; you can shorten it. Each picture is checked at the size it is seen in a phone’s feed: the words big enough, standing out from what is behind them, and clear of the edges.
          </p>
          <div className="ps-pp-actions">
            <button type="button" className="btn primary" onClick={() => void find()} disabled={!gate.canEdit} data-tip={gate.tip}>Find the lines</button>
          </div>
        </div>
      ) : (
        <div className="ps-pp-body">
          {pictures.note && <p className="ed-note ed-note-warn">{pictures.note}</p>}
          {!!pictures.sets.length && (
            <section aria-labelledby="pp-made" className="ps-pp-made">
              <h3 id="pp-made">Made</h3>
              {pictures.sets.map((s) => (
                <SetCard
                  key={s.id}
                  set={s}
                  pictures={pictures}
                  exportId={target.exportId}
                  publisher={publisher}
                  ai={ai}
                  canEdit={gate.canEdit}
                  tip={gate.tip}
                  onChange={setPictures}
                  onEdit={() => setDraft(draftOf(s, pictures))}
                  editing={draft?.setId === s.id}
                />
              ))}
            </section>
          )}
          {draft && (
            <Maker
              draft={draft}
              setDraft={(fn) => setDraft((d) => (d ? fn(d) : d))}
              pictures={pictures}
              exportId={target.exportId}
              problems={problems}
              blocked={blocked}
              canEdit={gate.canEdit}
              tip={gate.tip}
              onDraw={() => void drawIt()}
              onFind={() => void find()}
            />
          )}
        </div>
      )}
    </Modal>
  )
}

/** The look's price in words ("Roughly $0.02", "On your own Claude plan"), '' when no price is known. */
export function lookPriceText(ai: { provider: string; model?: string }, pictures: number): string {
  if (ai.provider === 'claude-cli') return 'On your own Claude plan'
  const usd = pictureLookPrice(ai.provider, ai.model, pictures)
  if (!(usd > 0)) return ''
  return usd < 0.01 ? 'Under a cent' : `Roughly $${usd.toFixed(2)}`
}

const pictureUrl = (exportId: string, set: PictureSet, size: PictureSize, slide: number) => `/api/exports/${encodeURIComponent(exportId)}/pictures/${encodeURIComponent(set.id)}/${size}/${slide}?v=${set.madeAt}`

function SetCard({ set, pictures, exportId, publisher, ai, canEdit, tip, onChange, onEdit, editing }: {
  set: PictureSet
  pictures: PostPictures
  exportId: string
  publisher: { connected: boolean } | null
  ai: { provider: string; model?: string } | null
  canEdit: boolean
  tip?: string
  onChange: (p: PostPictures | null) => void
  onEdit: () => void
  editing: boolean
}) {
  const [size, setSize] = useState<PictureSize>(set.sizes[0]?.size ?? 'portrait')
  const [caption, setCaption] = useState(set.caption)
  const [busy, setBusy] = useState<'save' | 'send' | 'remove' | 'look' | null>(null)
  const [looking, setLooking] = useState<string>()
  useEffect(() => setCaption(set.caption), [set.caption])
  const drawn = set.sizes.find((z) => z.size === size) ?? set.sizes[0]
  const number = pictures.sets.filter((s) => s.spec.kind === set.spec.kind).reverse().indexOf(set) + 1
  const title = `${PICTURE_KIND_NAMES[set.spec.kind]} ${number}`
  const passes = setPasses(set)
  const failed = set.sizes.flatMap((z) => z.slides.flatMap((s, i) => s.check.problems.map((p) => `${PICTURE_SIZES[z.size].name}${z.slides.length > 1 ? `, picture ${i + 1}` : ''}: ${p.text}`)))
  const changed = caption !== set.caption

  async function save() {
    setBusy('save')
    try {
      onChange((await api.pictureCaption(exportId, set.id, caption)).pictures)
    } catch (e) {
      toastError(e)
    } finally {
      setBusy(null)
    }
  }
  async function remove() {
    if (!window.confirm(`Remove ${title} and its pictures?${set.sent ? ' The post in Publisher stays there.' : ''}`)) return
    setBusy('remove')
    try {
      onChange((await api.removePictures(exportId, set.id)).pictures)
    } catch (e) {
      toastError(e)
      setBusy(null)
    }
  }
  async function send() {
    setBusy('send')
    try {
      if (changed) onChange((await api.pictureCaption(exportId, set.id, caption)).pictures)
      const job = await api.sendPictures(exportId, set.id)
      const done = await waitForJob<{ sent: NonNullable<PictureSet['sent']> }>(job.id, undefined, 1500, { patienceMs: 420_000 })
      if (done.status !== 'done' || !done.result) throw new Error(done.error || 'Publisher didn’t take the pictures. Try again in a minute.')
      const r = await api.pictures(exportId)
      onChange(r.pictures)
      toast(done.result.sent.existing ? 'Publisher already had these pictures: its post is unchanged.' : 'Sent to Publisher. The post waits there for approval.')
    } catch (e) {
      toastError(e)
    } finally {
      setBusy(null)
    }
  }
  async function look() {
    setBusy('look')
    setLooking('Starting')
    try {
      const job = await api.lookAtPictures(exportId, set.id)
      claimJobNotice(job.id)
      const done = await waitForJob<{ pictures: PostPictures }>(job.id, (j) => setLooking(j.message || 'The AI is looking'), 1000, { patienceMs: 180_000 })
      if (done.status !== 'done' || !done.result) throw new Error(done.error || 'The AI couldn’t look. Try again in a minute.')
      onChange(done.result.pictures)
    } catch (e) {
      toastError(e)
    } finally {
      setBusy(null)
      setLooking(undefined)
    }
  }
  const pictureCount = (set.sizes.find((z) => z.size === 'portrait') ?? set.sizes[0])?.slides.length ?? 1
  const lookPrice = ai ? lookPriceText(ai, pictureCount) : ''
  const sendBlocked = !publisher ? null : !publisher.connected ? 'Connect this space to Publisher first: a space owner does it in Settings → Publisher.' : !canEdit ? 'Viewers can’t send pictures.' : !caption.trim() ? 'Write the words to post first.' : null

  return (
    <article className={`ps-pp-set${editing ? ' editing' : ''}`} aria-label={title}>
      <div className="ps-pp-set-head">
        <h4>{title}</h4>
        <span className="ps-pp-muted">{set.spec.kind === 'quote' ? `“${cleanQuote(set.spec.quote).slice(0, 80)}${set.spec.quote.length > 80 ? '…' : ''}”` : set.spec.plan.cover}</span>
        <span className="spacer" />
        {set.sizes.length > 1 && (
          <div className="ps-pp-sizes" role="group" aria-label={`${title}: size`}>
            {set.sizes.map((z) => (
              <button key={z.size} type="button" className={`btn sm${z.size === drawn.size ? ' primary' : ''}`} aria-pressed={z.size === drawn.size} onClick={() => setSize(z.size)}>{PICTURE_SIZES[z.size].name}</button>
            ))}
          </div>
        )}
      </div>
      <div className={`ps-pp-strip ${drawn.size}`}>
        {drawn.slides.map((_, i) => (
          <a key={i} className="ps-pp-pic" href={pictureUrl(exportId, set, drawn.size, i)} target="_blank" rel="noreferrer" title="Open it full size">
            <img src={pictureUrl(exportId, set, drawn.size, i)} alt={`${title}, ${PICTURE_SIZES[drawn.size].name}${drawn.slides.length > 1 ? `, picture ${i + 1} of ${drawn.slides.length}` : ''}`} loading="lazy" />
          </a>
        ))}
      </div>
      <p className="ps-pp-muted">{PICTURE_SIZES[drawn.size].width} × {PICTURE_SIZES[drawn.size].height} for {PICTURE_SIZES[drawn.size].where}.</p>
      {passes ? (
        <p className="ps-pp-pass"><Check size={12} /> Readable in a phone’s feed, every size: the words big enough, standing out from what is behind them, and clear of the edges.</p>
      ) : (
        <ul className="ps-pp-flags">{failed.map((t) => <li key={t}><TriangleAlert size={12} /> {t}</li>)}</ul>
      )}
      {!!set.wordProblems.length && <ul className="ps-pp-flags">{set.wordProblems.map((t) => <li key={t}><TriangleAlert size={12} /> {t}</li>)}</ul>}
      {set.look ? (
        set.look.seen.length ? (
          <ul className="ps-pp-flags" aria-label={`What the AI saw on ${title}`}>
            {set.look.seen.map((s, i) => (
              <li key={i}><Eye size={12} /> {pictureCount > 1 ? `Picture ${s.picture}: ` : ''}{s.what}{s.sure ? '' : ' (worth a look)'}</li>
            ))}
          </ul>
        ) : (
          <p className="ps-pp-pass"><Eye size={12} /> The AI looked at the {PICTURE_SIZES[set.look.size].name.toLowerCase()} {pictureCount > 1 ? 'pictures' : 'picture'} and saw nothing wrong.</p>
        )
      ) : (
        ai && (
          <p className="ps-pp-muted ps-pp-look">
            <button type="button" className="btn sm ghost" onClick={() => void look()} disabled={!canEdit || busy !== null} data-tip={tip}>
              {busy === 'look' ? <Spinner size={12} /> : <Eye size={13} />} {busy === 'look' ? looking : 'Have the AI look at them'}
            </button>{' '}
            {lookPrice ? `${lookPrice}. ` : ''}It looks for a word misspelt or cut off, words lost in the picture behind them, a logo or picture that looks broken.
          </p>
        )
      )}
      <label className="ps-pp-label" htmlFor={`pp-cap-${set.id}`}>Words to post with it</label>
      <textarea id={`pp-cap-${set.id}`} className="input" rows={3} maxLength={5000} value={caption} disabled={!canEdit} onChange={(e) => setCaption(e.target.value)} />
      <div className="ps-pp-actions">
        {drawn.slides.map((_, i) => (
          <a key={i} className="btn sm ghost" href={`${pictureUrl(exportId, set, drawn.size, i)}&download=1`} download={pictureFileName(set, number, drawn.size, i)} aria-label={`Download ${pictureFileName(set, number, drawn.size, i)}`}>
            <Download size={13} /> {drawn.slides.length > 1 ? i + 1 : 'Download'}
          </a>
        ))}
        <span className="spacer" />
        {changed && <button type="button" className="btn sm" onClick={() => void save()} disabled={busy !== null}>{busy === 'save' && <Spinner size={12} />} Save the words</button>}
        <button type="button" className="btn sm ghost" onClick={onEdit} disabled={!canEdit || busy !== null} data-tip={tip}><Pencil size={13} /> Change</button>
        <button type="button" className="btn sm ghost" onClick={() => void remove()} disabled={!canEdit || busy !== null} aria-label={`Remove ${title}`} data-tip={tip}><Trash2 size={13} /></button>
        {publisher &&
          (set.sent ? (
            <a className="btn sm" href={set.sent.url} target="_blank" rel="noreferrer" title="The post these pictures became in Publisher"><ExternalLink size={13} /> Open in Publisher</a>
          ) : (
            <button type="button" className="btn sm primary" onClick={() => void send()} disabled={busy !== null || !!sendBlocked} data-tip={sendBlocked ?? 'A post in Publisher with these pictures and words, each network in its own size, waiting there for approval'}>
              {busy === 'send' ? <Spinner size={12} /> : <Send size={13} />} {busy === 'send' ? 'Sending…' : 'Send to Publisher'}
            </button>
          ))}
      </div>
    </article>
  )
}

function Maker({ draft, setDraft, pictures, exportId, problems, blocked, canEdit, tip, onDraw, onFind }: {
  draft: Draft
  setDraft: (fn: (d: Draft) => Draft) => void
  pictures: PostPictures
  exportId: string
  problems: string[]
  blocked: string | null
  canEdit: boolean
  tip?: string
  onDraw: () => void
  onFind: () => void
}) {
  const [search, setSearch] = useState('')
  const found = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return []
    return pictures.lines.filter((l) => l.text.toLowerCase().includes(q)).slice(0, 8)
  }, [search, pictures.lines])
  const kinds: PictureKind[] = ['quote', 'carousel']
  const pickQuote = (l: PictureLine) => setDraft((d) => ({ ...d, quote: cleanQuote(l.text), at: l.at }))
  const plan = draft.plan
  const setPlan = (fn: (p: CarouselPlan) => CarouselPlan) => setDraft((d) => ({ ...d, plan: fn(d.plan) }))
  const frameSrc = (i: number) => `/api/exports/${encodeURIComponent(exportId)}/pictures/frame/${i}?v=${pictures.madeAt}`

  return (
    <section className="ps-pp-make" aria-labelledby="pp-make">
      <div className="ps-pp-make-head">
        <h3 id="pp-make">{draft.setId ? 'Change it' : 'Make one'}</h3>
        <span className="spacer" />
        {!draft.setId && (
          <button type="button" className="btn sm ghost" onClick={onFind} disabled={!canEdit} data-tip={tip ?? 'Read the video again and ask your AI for new picks (a few cents)'}>
            <Sparkles size={13} /> Find new lines
          </button>
        )}
      </div>
      <Tabs id="pp-kind" label="What to make" tabs={kinds.map((k) => ({ id: k, label: PICTURE_KIND_NAMES[k] }))} value={draft.kind} onChange={(k) => !draft.setId && setDraft((d) => ({ ...d, kind: k, sizes: [...KIND_SIZES[k]] }))} className="ps-seg" />
      <TabPanel tabs="pp-kind" value={draft.kind} className="ps-pp-panel">
        {draft.kind === 'quote' ? (
          <>
            {!!pictures.quotes.length && (
              <div className="ps-pp-field">
                <span className="ps-pp-label" id="pp-picks">{pictures.suggestedBy === 'ai' ? 'Lines your AI picked' : 'Lines that could stand alone'}</span>
                <div className="ps-pp-picks" role="radiogroup" aria-labelledby="pp-picks">
                  {pictures.quotes.map((l) => (
                    <button key={l.at} type="button" role="radio" aria-checked={draft.at === l.at} className={`ps-pp-pick${draft.at === l.at ? ' on' : ''}`} onClick={() => pickQuote(l)} disabled={!canEdit}>
                      <span className="ps-pp-at">{clock(l.at)}</span> {l.text}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <div className="ps-pp-field">
              <label className="ps-pp-label" htmlFor="pp-search">Or any line you say</label>
              <input id="pp-search" className="input" type="search" placeholder="A word from the line" value={search} onChange={(e) => setSearch(e.target.value)} disabled={!canEdit} />
              {found.map((l) => (
                <button key={l.at} type="button" className="ps-pp-pick" onClick={() => (pickQuote(l), setSearch(''))}>
                  <span className="ps-pp-at">{clock(l.at)}</span> {l.text}
                </button>
              ))}
              {search.trim() && !found.length && <p className="ps-pp-muted">No line says that.</p>}
            </div>
            <div className="ps-pp-field">
              <label className="ps-pp-label" htmlFor="pp-quote">The quote <span className="ps-pp-muted">(shorten it if you like)</span></label>
              <textarea id="pp-quote" className="input" rows={3} value={draft.quote} disabled={!canEdit} onChange={(e) => setDraft((d) => ({ ...d, quote: e.target.value }))} />
            </div>
          </>
        ) : (
          <>
            <div className="ps-pp-field">
              <label className="ps-pp-label" htmlFor="pp-cover">The cover</label>
              <input id="pp-cover" className="input" maxLength={120} value={plan.cover} disabled={!canEdit} onChange={(e) => setPlan((p) => ({ ...p, cover: e.target.value }))} placeholder="What someone gets from swiping" />
            </div>
            {plan.points.map((pt, i) => (
              <div key={i} className="ps-pp-point">
                <span className="ps-pp-num">{i + 1}</span>
                <div className="ps-pp-point-body">
                  <input className="input" aria-label={`Point ${i + 1}: heading`} maxLength={120} value={pt.heading} disabled={!canEdit} onChange={(e) => setPlan((p) => ({ ...p, points: p.points.map((x, k) => (k === i ? { ...x, heading: e.target.value } : x)) }))} placeholder="A short heading" />
                  <select className="input" aria-label={`Point ${i + 1}: the line it quotes`} value={String(pt.at)} disabled={!canEdit} onChange={(e) => {
                    const l = pictures.lines.find((x) => String(x.at) === e.target.value)
                    if (l) setPlan((p) => ({ ...p, points: p.points.map((x, k) => (k === i ? { ...x, quote: cleanQuote(l.text), at: l.at } : x)) }))
                  }}>
                    {!pictures.lines.some((l) => l.at === pt.at) && <option value={String(pt.at)}>{pt.quote}</option>}
                    {pictures.lines.map((l) => <option key={l.at} value={String(l.at)}>{clock(l.at)} {l.text.length > 110 ? `${l.text.slice(0, 109)}…` : l.text}</option>)}
                  </select>
                  <textarea className="input" rows={2} aria-label={`Point ${i + 1}: the quote (shorten it if you like)`} value={pt.quote} disabled={!canEdit} onChange={(e) => setPlan((p) => ({ ...p, points: p.points.map((x, k) => (k === i ? { ...x, quote: e.target.value } : x)) }))} />
                </div>
                <button type="button" className="btn sm ghost" aria-label={`Remove point ${i + 1}`} disabled={!canEdit} onClick={() => setPlan((p) => ({ ...p, points: p.points.filter((_, k) => k !== i) }))}><Trash2 size={13} /></button>
              </div>
            ))}
            {plan.points.length < CAROUSEL.maxPoints && pictures.lines.length > 0 && (
              <button type="button" className="btn sm ghost ps-pp-add" disabled={!canEdit} onClick={() => {
                const used = new Set(plan.points.map((p) => p.at))
                const l = pictures.lines.find((x) => !used.has(x.at) && x.text.split(/\s+/).length >= 6) ?? pictures.lines.find((x) => !used.has(x.at)) ?? pictures.lines[0]
                setPlan((p) => ({ ...p, points: [...p.points, { heading: '', quote: cleanQuote(l.text), at: l.at }].sort((a, b) => a.at - b.at) }))
              }}>
                <Plus size={13} /> Add a point
              </button>
            )}
            <div className="ps-pp-field">
              <label className="ps-pp-label" htmlFor="pp-end">The last picture</label>
              <input id="pp-end" className="input" maxLength={120} value={plan.end} disabled={!canEdit} onChange={(e) => setPlan((p) => ({ ...p, end: e.target.value }))} />
            </div>
          </>
        )}
        <div className="ps-pp-field">
          <label className="ps-pp-label" htmlFor="pp-by">{draft.kind === 'quote' ? 'Under the quote' : 'Your name'} <span className="ps-pp-muted">(optional: who said it)</span></label>
          <input id="pp-by" className="input" maxLength={60} value={draft.by} disabled={!canEdit} onChange={(e) => setDraft((d) => ({ ...d, by: e.target.value }))} />
        </div>
        <div className="ps-pp-field">
          <span className="ps-pp-label" id="pp-behind">Behind the words{draft.kind === 'carousel' ? ' on the cover' : ''}</span>
          <div className="ps-pp-frames" role="radiogroup" aria-labelledby="pp-behind">
            <button type="button" role="radio" aria-checked={draft.frame === 'brand' && !draft.moment.trim()} className={`ps-pp-frame brand${draft.frame === 'brand' && !draft.moment.trim() ? ' on' : ''}`} onClick={() => setDraft((d) => ({ ...d, frame: 'brand', moment: '' }))} disabled={!canEdit}>
              <span className="ps-pp-swatch" />
              <span>Your brand colour</span>
            </button>
            {pictures.frames.map((f, i) => (
              <button key={f.at} type="button" role="radio" aria-checked={draft.frame === i && !draft.moment.trim()} className={`ps-pp-frame${draft.frame === i && !draft.moment.trim() ? ' on' : ''}`} onClick={() => setDraft((d) => ({ ...d, frame: i, moment: '' }))} disabled={!canEdit} data-tip={f.why} aria-label={`The frame at ${clock(f.at)}: ${f.why}`}>
                <img src={frameSrc(i)} alt="" />
                <span>{clock(f.at)}</span>
              </button>
            ))}
          </div>
          {!!pictures.frames.length && (
            <div className="ps-pp-moment">
              <label htmlFor="pp-moment">Or the frame at</label>
              <input id="pp-moment" className="input" placeholder="m:ss" value={draft.moment} disabled={!canEdit} onChange={(e) => setDraft((d) => ({ ...d, moment: e.target.value }))} />
            </div>
          )}
        </div>
        <div className="ps-pp-field">
          <span className="ps-pp-label" id="pp-sizes">Sizes</span>
          <div className="ps-pp-sizelist" role="group" aria-labelledby="pp-sizes">
            {KIND_SIZES[draft.kind].map((s) => (
              <label key={s} className="ps-pp-size">
                <input type="checkbox" checked={draft.sizes.includes(s)} disabled={!canEdit} onChange={(e) => setDraft((d) => ({ ...d, sizes: e.target.checked ? KIND_SIZES[d.kind].filter((x) => x === s || d.sizes.includes(x)) : d.sizes.filter((x) => x !== s) }))} />
                <span><b>{PICTURE_SIZES[s].name}</b> <span className="ps-pp-muted">{PICTURE_SIZES[s].where}</span></span>
              </label>
            ))}
          </div>
          {draft.kind === 'carousel' && <p className="ps-pp-muted">Carousels aren’t made wide: X and Bluesky show at most four pictures, as a grid.</p>}
        </div>
        {!!problems.length && <ul className="ps-pp-flags">{problems.map((t) => <li key={t}><TriangleAlert size={12} /> {t}</li>)}</ul>}
        <div className="ps-pp-actions">
          {draft.setId && <button type="button" className="btn ghost" onClick={() => setDraft((d) => ({ ...startDraft(pictures, d.kind) }))}>Cancel</button>}
          <span className="spacer" />
          {blocked && <span className="ps-pp-muted">{blocked}</span>}
          <button type="button" className="btn primary" onClick={onDraw} disabled={!canEdit || !!blocked} data-tip={tip}>
            {draft.setId ? 'Draw it again' : draft.kind === 'quote' ? 'Make the quote card' : 'Make the carousel'}
          </button>
        </div>
      </TabPanel>
    </section>
  )
}
