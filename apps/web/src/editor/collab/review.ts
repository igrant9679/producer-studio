// Where the open project's review stands (roadmap step 18): asked for with a share link, answered there, shown in the
// Comments panel and the top bar. Loaded with the project and kept current by `review` live updates.
import { type ProjectReview, type ReviewEvent } from '@producer/core'
import { create } from 'zustand'
import { collabApi } from '../../lib/collabApi'
import { tellDecision } from '../../lib/reviewNotice'
import { toast, toastError } from '../../lib/toast'
import { useEditor } from '../store'

export const useReview = create<{ projectId?: string; review: ProjectReview | null; busy: boolean }>(() => ({ review: null, busy: false }))

export async function loadReview(projectId: string) {
  if (useReview.getState().projectId !== projectId) useReview.setState({ projectId, review: null, busy: false })
  try {
    const { review } = await collabApi.review(projectId)
    if (useReview.getState().projectId === projectId) useReview.setState({ review })
  } catch {
    // the notes themselves say when the server can't be reached; a review that can't be read isn't shown
  }
}

export function resetReview() {
  useReview.setState({ projectId: undefined, review: null, busy: false })
}

// A save after the export the answer was about: what is here now isn't what they saw, without waiting for a reload.
useEditor.subscribe((s, was) => {
  const { review, projectId } = useReview.getState()
  if (review && !review.edited && s.projectId === projectId && was.projectId === projectId && s.version > was.version) useReview.setState({ review: { ...review, edited: true } })
})

export const openNotes = () => useEditor.setState({ activeLeftTab: 'comments', leftCollapsed: false })

/** A `review` live update: somebody answered, or a link that asks was made, changed or stopped. */
export function onReviewEvent(ev: ReviewEvent) {
  const here = ev.projectId === useReview.getState().projectId
  if (here) useReview.setState({ review: ev.review })
  // whoever has the project open is working on it: they hear of it whether or not the link is theirs
  if (ev.decision) tellDecision(ev, here ? { open: openNotes, anyone: true } : {})
}

/** The links people already have show the newest export, and ask again. */
export async function askAgain() {
  const { projectId, busy } = useReview.getState()
  if (!projectId || busy) return
  useReview.setState({ busy: true })
  try {
    const { review } = await collabApi.reviewAgain(projectId)
    if (useReview.getState().projectId === projectId) useReview.setState({ review })
    toast(review ? `The link now shows “${review.exportName}” and asks again` : 'The link now shows the new version')
  } catch (e) {
    toastError(e, 'Couldn’t show the new version')
  } finally {
    useReview.setState({ busy: false })
  }
}
