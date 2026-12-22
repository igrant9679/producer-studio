// The Home card for a new space (A-6, step 31a). Until the first video, it asks what the person came to do: four ways
// in, each starting with Producer's own choices and nothing to set, and a one-minute public-domain sample recording
// for someone with nothing to hand. Beneath, four steps ticked from what the space really holds (a video made, one
// ready to post, a brand kit, a teammate), refreshed as things change, a link to the sample project, and Hide (kept per
// person and space). Viewers, who can't do the steps, don't see it.
import type { FirstChoiceId, OnboardingState, OnboardingStepId } from '@producer/core'
import { FIRST_CHOICES, ONBOARDING_STEPS, onboardingProgress } from '@producer/core'
import clsx from 'clsx'
import { Camera, Check, Circle, Clapperboard, Film, Lightbulb, Scissors, Smartphone, X } from 'lucide-react'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useSession } from '../../lib/session'
import { onboardingApi } from '../../lib/studioApi'
import { toast, toastError } from '../../lib/toast'
import { EditRecordingModal } from '../EditRecording'
import { MakeShortsModal } from '../MakeShorts'
import { setProducerHandoff } from '../producer/handoff'
import { liveBus } from '../stores'
import { Progress, useEditGate } from '../ui'
import { SeeItDone } from './SeeItDone'
import './onboarding.css'
import './trial-line.css'

const WAY_ICONS: Record<FirstChoiceId, ReactNode> = {
  cleanup: <Scissors size={16} />,
  shorts: <Smartphone size={16} />,
  record: <Camera size={16} />,
  idea: <Lightbulb size={16} />,
}

export function OnboardingChecklist() {
  const workspaceId = useSession((s) => s.workspaceId)
  const ws = useSession((s) => s.workspaces.find((w) => w.id === s.workspaceId))
  const gate = useEditGate()
  const navigate = useNavigate()
  const [state, setState] = useState<{ ws: string; s: OnboardingState }>()
  const [open, setOpen] = useState<'cleanup' | 'shorts' | 'record' | 'sample'>()

  const load = useCallback(() => {
    if (!workspaceId) return
    onboardingApi
      .get(workspaceId)
      .then((s) => setState({ ws: workspaceId, s }))
      // an older server, or a failed read: no checklist rather than a wrong one
      .catch(() => undefined)
  }, [workspaceId])

  useEffect(() => {
    load()
    if (!workspaceId) return
    // ticks itself: an upload, a Producer video or a kit saved elsewhere refreshes it
    const offA = liveBus.onAsset((a) => a.workspaceId === workspaceId && load())
    const offP = liveBus.onProject(() => load())
    const onFocus = () => document.visibilityState === 'visible' && load()
    document.addEventListener('visibilitychange', onFocus)
    window.addEventListener('focus', onFocus)
    return () => {
      offA()
      offP()
      document.removeEventListener('visibilitychange', onFocus)
      window.removeEventListener('focus', onFocus)
    }
  }, [workspaceId, load])

  /** A way in: each starts where Producer's own choices are already made. */
  const go = (id: FirstChoiceId) => {
    if (id === 'idea') {
      setProducerHandoff({ prompt: '', aspect: '16:9', files: [], source: 'idea' })
      navigate('/producer/new')
    } else setOpen(id)
  }

  const s = state && state.ws === workspaceId ? state.s : undefined
  if (!s || s.dismissed || !gate.canEdit) return null
  const { done, total } = onboardingProgress(s)
  const all = done === total

  async function hide() {
    if (!workspaceId) return
    const prev = state
    setState((cur) => cur && { ...cur, s: { ...cur.s, dismissed: true } })
    try {
      await onboardingApi.setDismissed(workspaceId, true)
      toast('Checklist hidden for this space')
    } catch (e) {
      setState(prev)
      toastError(e)
    }
  }

  const owner = ws?.role === 'owner'
  // the sample recording: wherever the server has it (the website, and the desktop app since 0.11.0), and not once it is
  // in the Library
  const sample = s.sampleRecording
  const action = (id: OnboardingStepId) => {
    switch (id) {
      case 'video':
        return null
      case 'post':
        return s.steps.video ? <Link className="btn sm" to="/exports">Your videos</Link> : null
      case 'brand':
        return <Link className="btn sm" to="/brand">Set up</Link>
      case 'invite':
        return owner ? <Link className="btn sm" to="/space">Invite</Link> : <span className="muted ps-onb-note">Ask an owner of this space</span>
    }
  }

  return (
    <section className="ps-onb card" aria-labelledby="ps-onb-title">
      <div className="ps-onb-head">
        <div>
          <h2 id="ps-onb-title" className="ps-h2">{all ? 'You’re all set' : 'Get started'}</h2>
          <p className="muted">{all ? 'Every step is done in this space.' : `${done} of ${total} done in ${ws?.name ?? 'this space'}.`}</p>
        </div>
        <span className="spacer" />
        {s.sampleProjectId && (
          <Link className="btn sm" to={`/edit/${s.sampleProjectId}`}><Clapperboard size={13} /> Open the sample project</Link>
        )}
        <button className="btn ghost sm icon" onClick={() => void hide()} aria-label="Hide the checklist" title="Hide the checklist"><X size={14} /></button>
      </div>
      {!s.steps.video && (
        <>
          <p className="ps-onb-ask">What did you come to do? Each starts with Producer’s own choices: nothing to set.</p>
          <div className="ps-onb-ways">
            {FIRST_CHOICES.map((c) => (
              <button key={c.id} type="button" className="ps-onb-way" onClick={() => go(c.id)}>
                <strong>{WAY_ICONS[c.id]} {c.title}</strong>
                <span>{c.body}</span>
              </button>
            ))}
          </div>
          <SeeItDone />
          {sample && (
            <div className="ps-onb-sample">
              <Film size={15} aria-hidden="true" />
              <span>{s.sampleRecordingId ? 'The sample recording is in your Library.' : 'No recording to hand? Try ours: a one-minute interview, public domain (NASA).'}</span>
              <button type="button" className="btn sm" onClick={() => setOpen('sample')}>
                {s.sampleRecordingId ? 'Clean up the sample' : 'Use the sample recording'}
              </button>
            </div>
          )}
        </>
      )}
      <Progress value={done / total} />
      <ol className="ps-onb-steps">
        {ONBOARDING_STEPS.map((step) => {
          const ok = s.steps[step.id]
          return (
            <li key={step.id} className={clsx('ps-onb-step', ok && 'done')}>
              <span className="ps-onb-mark" aria-hidden>{ok ? <Check size={14} strokeWidth={3} /> : <Circle size={14} />}</span>
              <div className="ps-onb-text">
                <strong>{step.title}<span className="sr-only">{ok ? ' (done)' : ' (to do)'}</span></strong>
                <span>{step.body}</span>
              </div>
              {!ok && action(step.id)}
            </li>
          )
        })}
      </ol>
      {(open === 'cleanup' || open === 'record' || open === 'sample') && (
        <EditRecordingModal start={open === 'cleanup' ? undefined : open} onClose={() => { setOpen(undefined); load() }} />
      )}
      {open === 'shorts' && <MakeShortsModal onClose={() => { setOpen(undefined); load() }} />}
    </section>
  )
}
