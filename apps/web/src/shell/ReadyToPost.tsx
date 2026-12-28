// Ready to post (roadmap step 8, part 8a; plans/next-roadmap.md on the reports branch). For a finished export, the
// space's AI writes three titles (YouTube tests up to three), a description with chapters, hashtags and a caption for
// each platform (job 'ai.export.post'); code has checked them (core/postWords.ts), and every edit is checked again as
// it is typed: a number the video never says, a title or caption over its platform's limit, chapters YouTube would
// refuse. The words are kept on the export; Send to Publisher (step 12b) makes them a post that waits for approval there. "Write them again" with what should change is
// a correction (part 4c), so a habit can become a rule for the Posts area.
import {
  POST_LIMITS,
  POST_PLATFORMS,
  POST_PLATFORM_NAMES,
  type PostChapter,
  type PostPlatform,
  type PostProblem,
  type PostWords,
  type PublisherSendView,
  type RuleSuggestion,
  chapterClock,
  cleanHashtags,
  postProblems,
  postText,
  respell,
  respellPost,
} from '@producer/core'
import { Check, Copy, GalleryHorizontal, Image as ImageIcon, Package, Plus, RotateCcw, Trash2, TriangleAlert } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { create } from 'zustand'
import { api, waitForJob } from '../lib/api'
import { claimJobNotice } from '../lib/notify'
import { useSession } from '../lib/session'
import { toast, toastError } from '../lib/toast'
import { RuleSuggestionCard, noteCorrection } from './rules/SuggestRule'
import { NamesAsk } from './names/NamesAsk'
import { Modal, Progress, Spinner, TabPanel, Tabs, useEditGate } from './ui'
import { copyText } from './util'
import { openThumbnails, postKitUrl } from './Thumbnails'
import { openPicturesToPost } from './PicturesToPost'
import './ready-to-post.css'
import { SendToPublisher } from './publisher/SendToPublisher'

export interface PostTarget {
  exportId: string
  /** The export's name (the dialog's subtitle). */
  name: string
  projectId?: string
  projectName?: string
}

/** Open Ready to post from anywhere (the export window, the Exports page, Make shorts). */
export const useReadyToPost = create<{ target: PostTarget | null }>(() => ({ target: null }))
export const openReadyToPost = (target: PostTarget) => useReadyToPost.setState({ target })

export function ReadyToPostHost() {
  const target = useReadyToPost((s) => s.target)
  return target ? <ReadyToPost key={target.exportId} target={target} onClose={() => useReadyToPost.setState({ target: null })} /> : null
}

/** "1:05" or "1:02:09" back to seconds (undefined when it isn't a time). */
export function parseClock(s: string): number | undefined {
  const m = s.trim().match(/^(?:(\d+):)?(\d{1,2}):(\d{2})$/)
  if (!m) return undefined
  const v = Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3])
  return Number(m[3]) < 60 && (m[1] === undefined || Number(m[2]) < 60) ? v : undefined
}

const editable = (w: PostWords) => JSON.stringify([w.titles, w.description, w.chapters, w.hashtags, w.captions])
const tagText = (tags: string[]) => tags.map((t) => `#${t}`).join(' ')

type Working = { progress: number; message: string }

export function ReadyToPost({ target, onClose }: { target: PostTarget; onClose: () => void }) {
  const gate = useEditGate()
  const workspaceId = useSession((s) => s.workspaceId)
  const [saved, setSaved] = useState<PostWords | null | undefined>(undefined)
  const [draft, setDraft] = useState<PostWords | null>(null)
  const [tags, setTags] = useState('')
  const [working, setWorking] = useState<Working | null>(null)
  const [error, setError] = useState<string>()
  const [again, setAgain] = useState(false)
  const [note, setNote] = useState('')
  const [saving, setSaving] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const [tab, setTab] = useState<PostPlatform>('youtube')
  const [copied, setCopied] = useState<string>()
  const [suggest, setSuggest] = useState<RuleSuggestion>()
  const [send, setSend] = useState<PublisherSendView | null>(null)
  const alive = useRef(true)
  // set on every mount: React's development double mount runs the cleanup once before the real mount
  useEffect(() => {
    alive.current = true
    return () => void (alive.current = false)
  }, [])

  const show = (w: PostWords | null) => {
    setSaved(w)
    setDraft(w)
    setTags(w ? tagText(w.hashtags) : '')
  }

  useEffect(() => {
    api.postWords(target.exportId).then(
      (r) => alive.current && (show(r.post), setSend(r.send ?? null)),
      (e) => alive.current && (setSaved(null), setError(e instanceof Error ? e.message : String(e))),
    )
  }, [target.exportId])

  // the draft with the hashtags as typed, so every check sees what would be saved
  const current = useMemo(() => (draft ? { ...draft, hashtags: cleanHashtags([tags]) } : null), [draft, tags])
  const dirty = !!(current && saved && editable(current) !== editable(saved))
  const problems = useMemo(() => (current && current.decidedBy === 'ai' ? postProblems(current) : []), [current])
  const of = (part: string) => problems.filter((p) => p.part === part)
  // YouTube's text is the description, its chapters and the hashtags
  const flagged = (p: PostPlatform) => (p === 'youtube' ? ['youtube', 'description', 'chapters'] : [p]).some((part) => of(part).length > 0)

  async function write(withNote?: string) {
    setError(undefined)
    setWorking({ progress: 0, message: 'Starting' })
    try {
      const job = await api.writePost(target.exportId, withNote)
      claimJobNotice(job.id)
      const done = await waitForJob<{ post: PostWords }>(job.id, (j) => alive.current && setWorking({ progress: j.progress, message: j.message || 'Writing' }), 1000, { patienceMs: 60_000 })
      if (!alive.current) return
      if (done.status !== 'done' || !done.result) throw new Error(done.error || 'The words couldn’t be written')
      const w = done.result.post
      // a failed rewrite keeps the words there were (the server kept them too): say why beside them
      if (w.decidedBy === 'none' && saved && saved.decidedBy === 'ai') setError(w.note)
      else show(w)
      setAgain(false)
      setNote('')
      if (withNote) void noteCorrection(workspaceId, { kind: 'note', text: withNote, where: 'posts', occasion: target.exportId, from: { source: 'ready-to-post', ...(target.projectId ? { projectId: target.projectId } : {}), ...(target.projectName ? { projectName: target.projectName } : {}) } }).then((sg) => alive.current && sg && setSuggest(sg))
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : String(e))
    } finally {
      if (alive.current) setWorking(null)
    }
  }

  async function save(): Promise<boolean> {
    if (!current) return false
    setSaving(true)
    try {
      const r = await api.savePost(target.exportId, { titles: current.titles, description: current.description, chapters: current.chapters, hashtags: current.hashtags, captions: current.captions })
      if (alive.current) show(r.post)
      toast('Saved')
      return true
    } catch (e) {
      toastError(e)
      return false
    } finally {
      if (alive.current) setSaving(false)
    }
  }

  async function copy(key: string, text: string) {
    if (await copyText(text)) {
      setCopied(key)
      setTimeout(() => alive.current && setCopied((c) => (c === key ? undefined : c)), 2000)
    } else toast('Couldn’t copy: select the words and copy them yourself.')
  }

  const close = () => (dirty ? setLeaving(true) : onClose())
  const set = (f: (w: PostWords) => PostWords) => setDraft((w) => (w ? f(w) : w))
  const CopyBtn = ({ k, text, label }: { k: string; text: string; label: string }) => (
    <button type="button" className="btn sm" onClick={() => void copy(k, text)} disabled={!text.trim()} aria-label={label}>
      {copied === k ? <Check size={13} /> : <Copy size={13} />} {copied === k ? 'Copied' : 'Copy'}
    </button>
  )
  const Flags = ({ list }: { list: PostProblem[] }) =>
    list.length ? (
      <ul className="ps-rtp-flags">
        {list.map((p, i) => (
          <li key={i}><TriangleAlert size={12} /> {p.text}</li>
        ))}
      </ul>
    ) : null
  const count = (n: number, max: number) => <span className={`ps-rtp-count${n > max ? ' over' : ''}`}>{n.toLocaleString('en-US')} / {max.toLocaleString('en-US')}</span>

  const ready = current && current.decidedBy === 'ai'
  const footer = (
    <>
      {ready && (
        <button type="button" className="btn ghost" onClick={() => setAgain((a) => !a)} disabled={!!working || !gate.canEdit} data-tip={gate.tip}>
          <RotateCcw size={14} /> Write them again…
        </button>
      )}
      <button
        type="button"
        className="btn ghost"
        onClick={() => {
          onClose()
          openThumbnails({ exportId: target.exportId, name: target.name })
        }}
        disabled={dirty || !!working}
        data-tip={dirty ? 'Save or discard your changes first' : undefined}
      >
        <ImageIcon size={14} /> Thumbnails…
      </button>
      <button
        type="button"
        className="btn ghost"
        onClick={() => {
          onClose()
          openPicturesToPost({ exportId: target.exportId, name: target.name })
        }}
        disabled={dirty || !!working}
        data-tip={dirty ? 'Save or discard your changes first' : 'Quote cards and carousels from what you say, in each network’s size'}
      >
        <GalleryHorizontal size={14} /> Pictures to post…
      </button>
      {saved && (
        <a className="btn ghost" href={postKitUrl(target.exportId)} download title={dirty ? 'The kit has the words as last saved' : 'One zip: the video, its thumbnails, its caption file and these words'}>
          <Package size={14} /> Post kit
        </a>
      )}
      {saved && send && <SendToPublisher exportId={target.exportId} send={send} dirty={dirty} canEdit={gate.canEdit} onSent={(published) => setSend((s) => (s ? { ...s, published } : s))} />}
      <span className="spacer" />
      <button type="button" className="btn" onClick={close}>Close</button>
      {ready && (
        <button type="button" className="btn primary" onClick={() => void save()} disabled={!dirty || saving || !gate.canEdit} data-tip={gate.tip}>
          {saving && <Spinner size={14} />} Save
        </button>
      )}
    </>
  )

  return (
    <Modal title="Ready to post" subtitle={target.name} onClose={close} width={760} footer={footer} className="ps-rtp">
      {leaving && (
        <div className="ps-rtp-leaving" role="alert">
          <span>Your changes aren’t saved.</span>
          <span className="spacer" />
          <button type="button" className="btn sm" onClick={onClose}>Discard them</button>
          <button type="button" className="btn sm primary" onClick={() => void save().then((ok) => ok && onClose())}>Save and close</button>
        </div>
      )}
      {error && <p className="ed-note ed-note-warn ps-rtp-error" role="alert"><TriangleAlert size={13} /> {error}</p>}
      {saved === undefined ? (
        <div className="ps-rtp-loading"><Spinner size={16} /> Loading</div>
      ) : working ? (
        <div className="ps-rtp-working" aria-live="polite">
          <p>{working.message}…</p>
          <Progress value={working.progress} />
          <p className="ps-rtp-muted">Producer first reads what is said in the export (once per export), then your AI writes. You can close this: the words are kept with the export.</p>
        </div>
      ) : !current || current.decidedBy === 'none' ? (
        <div className="ps-rtp-intro">
          {current?.note && <p className="ed-note ed-note-warn">{current.note}</p>}
          <p>
            Producer reads what is said in this export and writes what goes with it when you post it: <b>three titles</b> (YouTube can test up to three against each other), <b>a description</b> with <b>chapters</b> for a longer video, <b>hashtags</b>, and <b>a caption</b> for TikTok, Instagram Reels and LinkedIn.
          </p>
          <p className="ps-rtp-muted">
            It is two questions to your space’s AI about the transcript (text only, no pictures): one writes them, and one checks every claim against what is said and puts right what isn’t. Together they cost about as much as writing a short script. Code checks the rest: any number the video never says is pointed out, and each platform’s limits are kept. Nothing is posted: you copy the words.
          </p>
          <div className="ps-rtp-actions">
            <button type="button" className="btn primary" onClick={() => void write()} disabled={!gate.canEdit} data-tip={gate.tip}>
              {current?.note ? 'Try again' : 'Write them'}
            </button>
          </div>
        </div>
      ) : (
        <div className="ps-rtp-body">
          {again && (
            <section className="ps-rtp-again" aria-label="Write them again">
              <label htmlFor="rtp-note">What should change? <span className="ps-rtp-muted">(optional, for example “no questions in the titles”)</span></label>
              <textarea id="rtp-note" className="input" rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
              <div className="ps-rtp-actions">
                <span className="ps-rtp-muted">This replaces the words below{dirty ? ', and the changes you haven’t saved' : ''}.</span>
                <button type="button" className="btn primary sm" onClick={() => void write(note.trim() || undefined)}>Write them again</button>
              </div>
            </section>
          )}
          <NamesAsk
            ws={workspaceId}
            names={gate.canEdit ? current.names : undefined}
            where="in these words"
            onSpell={(r) => {
              set((w) => respellPost(w, [r]))
              setTags((t) => respell(t, r))
            }}
          />
          {suggest && <RuleSuggestionCard suggestion={suggest} onDone={() => setSuggest(undefined)} compact />}

          <section aria-labelledby="rtp-titles">
            <h3 id="rtp-titles">Titles</h3>
            <p className="ps-rtp-muted">YouTube can test up to three titles against each other and keep the one watched longest: in YouTube Studio, the video’s A/B test. Testing titles can make YouTube look at the video again for search, so test thumbnails only on a video that gets much of its views from search.</p>
            {current.titles.map((t, i) => (
              <div key={i} className="ps-rtp-title">
                <div className="ps-rtp-row">
                  <input className="input" value={t.text} aria-label={`Title ${i + 1}`} disabled={!gate.canEdit} onChange={(e) => set((w) => ({ ...w, titles: w.titles.map((x, k) => (k === i ? { ...x, text: e.target.value } : x)) }))} />
                  {count(t.text.length, POST_LIMITS.youtube.title ?? 100)}
                  <CopyBtn k={`title${i}`} text={t.text} label={`Copy title ${i + 1}`} />
                </div>
                <p className="ps-rtp-quote">From what you say: “{t.quote}”</p>
                <Flags list={of(`title${i}`)} />
              </div>
            ))}
          </section>

          <section aria-labelledby="rtp-desc">
            <div className="ps-rtp-row">
              <h3 id="rtp-desc">Description</h3>
              <span className="spacer" />
              <span className="ps-rtp-muted">The first two lines show above “more”.</span>
            </div>
            <textarea className="input" rows={5} value={current.description} aria-labelledby="rtp-desc" disabled={!gate.canEdit} onChange={(e) => set((w) => ({ ...w, description: e.target.value }))} />
            <Flags list={of('description')} />
          </section>

          <section aria-labelledby="rtp-chapters">
            <h3 id="rtp-chapters">Chapters</h3>
            {current.chapters.length ? (
              <>
                <p className="ps-rtp-muted">YouTube reads these from the description: the first at 0:00, at least three, each at least ten seconds. They are added under the description when you copy it.</p>
                <ChapterList key={String(saved?.editedAt ?? saved?.writtenAt)} chapters={current.chapters} disabled={!gate.canEdit} onChange={(chapters) => set((w) => ({ ...w, chapters }))} />
              </>
            ) : (
              <p className="ps-rtp-muted">{current.chaptersNote ?? 'No chapters.'}</p>
            )}
            <Flags list={of('chapters')} />
          </section>

          <section aria-labelledby="rtp-tags">
            <h3 id="rtp-tags">Hashtags</h3>
            <input className="input" value={tags} aria-labelledby="rtp-tags" disabled={!gate.canEdit} onChange={(e) => setTags(e.target.value)} />
            <p className="ps-rtp-muted">Most relevant first. YouTube shows the first {POST_LIMITS.youtube.hashtags} above the title; Instagram takes at most {POST_LIMITS.instagram.hashtags}. Each platform’s text below has the right number.</p>
          </section>

          <section aria-labelledby="rtp-post">
            <h3 id="rtp-post">What to paste</h3>
            <Tabs id="rtp-platform" label="Platform" tabs={POST_PLATFORMS.map((p) => ({ id: p, label: POST_PLATFORM_NAMES[p], extra: flagged(p) ? <TriangleAlert size={12} className="ps-rtp-tabflag" aria-label="something to check" /> : null }))} value={tab} onChange={setTab} className="ps-seg" />
            <TabPanel tabs="rtp-platform" value={tab}>
                {tab === 'youtube' ? (
                  <p className="ps-rtp-muted">The description with its chapters and hashtags, as one text for YouTube’s description box.</p>
                ) : (
                  <textarea className="input" rows={4} value={current.captions[tab]} aria-label={`${POST_PLATFORM_NAMES[tab]} caption`} disabled={!gate.canEdit} onChange={(e) => set((w) => ({ ...w, captions: { ...w.captions, [tab]: e.target.value } }))} />
                )}
                <pre className="ps-rtp-preview" aria-label={`What is pasted on ${POST_PLATFORM_NAMES[tab]}`}>{postText(current, tab)}</pre>
                <div className="ps-rtp-row">
                  {count(postText(current, tab).length, POST_LIMITS[tab].text)}
                  <span className="spacer" />
                  <CopyBtn k={tab} text={postText(current, tab)} label={`Copy for ${POST_PLATFORM_NAMES[tab]}`} />
                </div>
                <Flags list={of(tab)} />
            </TabPanel>
          </section>

          <p className="ps-rtp-muted ps-rtp-foot">
            Written {new Date(current.writtenAt).toLocaleString()}{current.editedAt ? `, changed ${new Date(current.editedAt).toLocaleString()}` : ''}.{current.rules ? ` Your AI was given ${current.rules === 1 ? 'your space’s rule' : `your space’s ${current.rules} rules`} for posts.` : ''}{current.checked?.fixed.length ? ` Your AI checked them against the video and put right ${current.checked.fixed.length === 1 ? 'one that said' : `${current.checked.fixed.length} that said`} more than you do.` : ''}{current.note ? ` ${current.note}` : ''}
          </p>
        </div>
      )}
    </Modal>
  )
}

/** The chapters, each a time and a name; times are typed as YouTube writes them (1:05). */
function ChapterList({ chapters, onChange, disabled }: { chapters: PostChapter[]; onChange: (c: PostChapter[]) => void; disabled?: boolean }) {
  const [times, setTimes] = useState(() => chapters.map((c) => chapterClock(c.at)))
  useEffect(() => setTimes(chapters.map((c) => chapterClock(c.at))), [chapters.length]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="ps-rtp-chapters">
      {chapters.map((c, i) => (
        <div key={i} className="ps-rtp-row">
          <input
            className={`input ps-rtp-time${parseClock(times[i] ?? '') === undefined ? ' bad' : ''}`}
            value={times[i] ?? ''}
            aria-label={`Chapter ${i + 1} starts at`}
            disabled={disabled}
            onChange={(e) => {
              const v = e.target.value
              setTimes((t) => t.map((x, k) => (k === i ? v : x)))
              const at = parseClock(v)
              if (at !== undefined) onChange(chapters.map((x, k) => (k === i ? { ...x, at } : x)))
            }}
          />
          <input className="input" value={c.title} aria-label={`Chapter ${i + 1} name`} disabled={disabled} maxLength={60} onChange={(e) => onChange(chapters.map((x, k) => (k === i ? { ...x, title: e.target.value } : x)))} />
          <button type="button" className="btn sm ghost" aria-label={`Remove chapter ${i + 1}`} disabled={disabled} onClick={() => onChange(chapters.filter((_, k) => k !== i))}><Trash2 size={13} /></button>
        </div>
      ))}
      <button
        type="button"
        className="btn sm ghost"
        disabled={disabled}
        onClick={() => onChange([...chapters, { at: (chapters[chapters.length - 1]?.at ?? 0) + 60, title: '' }])}
      >
        <Plus size={13} /> Add a chapter
      </button>
    </div>
  )
}
