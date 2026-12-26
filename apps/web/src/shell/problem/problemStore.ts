// "This isn't working" (roadmap step 42): which problem the report window is about. Kept apart from the window so the
// toasts and the editor can ask for it without loading it.
import type { Job, JobKind } from '@producer/core'
import { create } from 'zustand'
import { JOB_LABELS } from '../util'

export interface ProblemAsk {
  /** The job that failed: what it was, the reason shown, and its id when there is one. */
  job?: { id?: string; what: string; error?: string }
  /** The project it is about; without one, the project of the page the person is on. */
  projectId?: string
}

/** `draft`: what was typed and not sent yet, so closing the window by accident loses nothing. */
export const useProblem = create<{ ask: ProblemAsk | null; draft: string }>(() => ({ ask: null, draft: '' }))
export const reportProblem = (ask: ProblemAsk = {}) => useProblem.setState({ ask })

/** What a failed job is to the report window. */
export const problemOfJob = (j: Pick<Job, 'id' | 'kind' | 'error' | 'projectId'>): ProblemAsk => ({
  job: { id: j.id, what: JOB_LABELS[j.kind] ?? j.kind, ...(j.error ? { error: j.error } : {}) },
  ...(j.projectId ? { projectId: j.projectId } : {}),
})

/** What a failed step of the Producer wizard is to it. */
export const problemOfRun = (s: { projectId?: string; run: { jobId?: string; error?: string } }, kind: JobKind): ProblemAsk => ({
  job: { ...(s.run.jobId ? { id: s.run.jobId } : {}), what: JOB_LABELS[kind] ?? kind, ...(s.run.error ? { error: s.run.error } : {}) },
  ...(s.projectId ? { projectId: s.projectId } : {}),
})

/** The same as a toast's button. */
export const tellUs = (ask: ProblemAsk) => ({ label: 'Tell us', run: () => reportProblem(ask) })
