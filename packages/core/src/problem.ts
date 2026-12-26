// "This isn't working" (roadmap step 42): a member tells the people who run Producer what went wrong. Routes:
//
// POST /api/problems ProblemReport               -> ProblemSent    (anyone signed in; a desktop passes it to the cloud)
// GET  /api/operator/problems                    -> Problem[]      (operator; the unanswered first)
// POST /api/operator/problems/:id/answered {answered} -> Problem   (operator; answering ends "you may open it")
// GET  /api/operator/problems/:id/project        -> ProblemProject (operator; only a project the member let them open)
//
// What is sent is what the member was shown: the window, the email and the Operator page all say it with
// `problemLines`. Their recordings, scripts and words are never in it. They can let the Producer team open the one
// project it is about, which ends when they are answered and after 30 days at most.
import type { Project } from './types'

/** Where a member asks for a change: public, unlike a report. A steward decides on each there. */
export const QUEUE_URL = 'https://www.meyousocial.com/queue/'

export const PROBLEM_LIMITS = { text: 4000, what: 120, error: 600, shown: 200, openDays: 30, keptDays: 365, answeredDays: 90 } as const

export interface ProblemReport {
  /** What happened, in their words. */
  text: string
  /** The page's pattern, never its address (core/crash.ts pagePattern): "/edit/…". */
  page: string
  /** "0.11.0 (index-JHjC2UZ1)" */
  version: string
  app: 'web' | 'desktop'
  /** "Chrome 141 on Windows" */
  browser: string
  /** The space's name, and its id for the server to check. */
  space?: string
  workspaceId?: string
  /** The job that failed: what it was and the reason they were shown. The id is kept only when the job is in a space of theirs. */
  job?: { id?: string; what: string; error?: string }
  /** The project the Producer team may open: sent only when they ticked it. */
  openProjectId?: string
}

export interface ProblemSent {
  id: string
  /** Where the answer goes. */
  answerTo: string
  /** Whether the project they ticked can be opened (it can't when it isn't on the server, or isn't theirs to share). */
  project?: boolean
}

export interface Problem extends Omit<ProblemReport, 'openProjectId'> {
  id: string
  at: number
  from: { id: string; name: string; email: string; confirmed: boolean }
  /** The project can be opened until then. */
  openUntil?: number
  /** Whether it reached the operators' mailbox. */
  emailed: boolean
  answeredAt?: number
}

export interface ProblemProject {
  name: string
  project: Project
}

/** Everything a report says besides the member's own words, as it is shown to them, emailed and listed. */
export function problemLines(r: Pick<ProblemReport, 'page' | 'version' | 'app' | 'browser' | 'space' | 'job'>): Array<{ label: string; text: string }> {
  return [
    ...(r.job ? [{ label: 'What failed', text: r.job.what }] : []),
    ...(r.job?.error ? [{ label: 'The reason given', text: r.job.error }] : []),
    ...(r.space ? [{ label: 'Space', text: r.space }] : []),
    { label: 'Page', text: r.page },
    { label: 'Producer', text: `${r.version}, ${r.app === 'desktop' ? 'the Windows app' : 'the website'}` },
    { label: 'Browser', text: r.browser },
  ]
}

/** One line of somebody's text, for a subject or a list. */
export function problemTitle(text: string, most = 70): string {
  const s = text.replace(/\s+/g, ' ').trim()
  return s.length > most ? `${s.slice(0, most - 1).trimEnd()}…` : s
}

/** The report as text, to copy when it can't be sent. */
export function problemText(r: ProblemReport): string {
  return [r.text.trim(), '', ...problemLines(r).map((l) => `${l.label}: ${l.text}`)].join('\n')
}

/** The project a page is about: "/edit/prj_1" and "/producer/prj_1". */
export function projectOfPage(path: string): string | undefined {
  const m = path.match(/^\/(?:edit|producer)\/([^/?#]+)/)
  return m && m[1] !== 'demo' && m[1] !== 'new' ? decodeURIComponent(m[1]) : undefined
}
