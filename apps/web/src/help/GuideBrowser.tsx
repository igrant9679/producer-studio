// The guides in Help (roadmap step 23): a search box, this page's guides first, then the rest; one guide at a time,
// with its steps, what is good to know and, for some, a button to where the job starts. Used by the shell's Help and
// the editor's.
import { ArrowLeft, ArrowRight, BookOpen, Search } from 'lucide-react'
import { Fragment, useId, useMemo, useState } from 'react'
import { GUIDES, type Guide } from './guides'
import { guidesFor, pageFirst, searchGuides } from './guideSearch'
import './help.css'

/** Guide text with its on-screen names in bold. */
export function GuideText({ text }: { text: string }) {
  const parts = text.split(/\*\*(.+?)\*\*/g)
  return (
    <>
      {parts.map((p, i) => (i % 2 ? <b key={i} className="help-ui">{p}</b> : <Fragment key={i}>{p}</Fragment>))}
    </>
  )
}

export function GuideBrowser({ page, desktop, initial, inputClass = 'input', onGo, guides = GUIDES }: {
  /** The page Help was opened on (a path). */
  page: string
  desktop: boolean
  /** A guide to open straight away. */
  initial?: string
  inputClass?: string
  /** Go to where a job starts (closes Help). Without it, no "go there" buttons. */
  onGo?: (to: string) => void
  guides?: Guide[]
}) {
  const list = useMemo(() => guidesFor(desktop, guides), [desktop, guides])
  const [q, setQ] = useState('')
  const [open, setOpen] = useState<string | undefined>(() => (initial && list.some((g) => g.id === initial) ? initial : undefined))
  const searchId = useId()
  const guide = list.find((g) => g.id === open)

  if (guide) {
    return (
      <article className="help-guide" aria-labelledby={`${searchId}-title`}>
        <button className="btn sm ghost help-back" onClick={() => setOpen(undefined)}>
          <ArrowLeft size={14} /> All guides
        </button>
        <h3 id={`${searchId}-title`} className="help-guide-title">{guide.title}</h3>
        <p className="help-guide-summary">{guide.summary}</p>
        <ol className="help-steps">
          {guide.steps.map((s, i) => (
            <li key={i}><GuideText text={s} /></li>
          ))}
        </ol>
        {!!guide.notes?.length && (
          <>
            <div className="eyebrow help-notes-head">Good to know</div>
            <ul className="help-notes">
              {guide.notes.map((n, i) => (
                <li key={i}><GuideText text={n} /></li>
              ))}
            </ul>
          </>
        )}
        {guide.start && onGo && (
          <button className="btn primary sm help-go" onClick={() => onGo(guide.start!.to)}>
            {guide.start.label} <ArrowRight size={14} />
          </button>
        )}
      </article>
    )
  }

  const term = q.trim()
  const found = term ? searchGuides(term, list) : []
  const { here, rest } = pageFirst(page, list)
  const row = (g: Guide) => (
    <li key={g.id}>
      <button className="help-row" onClick={() => setOpen(g.id)}>
        <BookOpen size={15} className="help-row-icon" aria-hidden />
        <span>
          <span className="help-row-title">{g.title}</span>
          <span className="help-row-summary">{g.summary}</span>
        </span>
      </button>
    </li>
  )
  return (
    <div className="help-browser">
      <div className="help-search">
        <Search size={15} aria-hidden />
        <input
          id={searchId}
          className={inputClass}
          type="search"
          aria-label="Search the guides"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="What do you want to do? Try “shorts” or “captions”"
          autoComplete="off"
        />
      </div>
      {term ? (
        found.length ? (
          <section aria-label="Guides found">
            <div className="eyebrow help-head">{found.length === 1 ? '1 guide' : `${found.length} guides`}</div>
            <ul className="help-list">{found.map(row)}</ul>
          </section>
        ) : (
          <div className="help-none" role="status">
            <p>No guide matches “{term}”.</p>
            <p className="muted">Try another word for the job, like “export”, “captions” or “invite”. The search at the top of every page (Ctrl K) finds pages, settings and your own projects.</p>
            <button className="btn sm" onClick={() => setQ('')}>Show all guides</button>
          </div>
        )
      ) : (
        <>
          {here.length > 0 && (
            <section aria-label="For this page">
              <div className="eyebrow help-head">For this page</div>
              <ul className="help-list">{here.map(row)}</ul>
            </section>
          )}
          <section aria-label={here.length ? 'Everything else' : 'All guides'}>
            <div className="eyebrow help-head">{here.length ? 'Everything else' : 'All guides'}</div>
            <ul className="help-list">{rest.map(row)}</ul>
          </section>
        </>
      )}
    </div>
  )
}

