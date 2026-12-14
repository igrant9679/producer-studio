// Step 18: an answer on a share link of yours (or on your project) is said wherever you are in the app, with a way to
// its notes. The editor does the same for the project that is open in it (editor/collab/review.ts).
import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { tellDecision } from '../lib/reviewNotice'
import { liveBus } from './stores'

export function useReviewNotices() {
  const navigate = useNavigate()
  useEffect(() => liveBus.onReview((ev) => tellDecision(ev, { open: () => navigate(`/edit/${ev.projectId}?tab=comments`) })), [navigate])
}
