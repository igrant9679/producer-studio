import type { ProjectSummary } from '@producer/core'
import { ArrowRight, ArrowUpRight, AudioLines, Camera, Captions, Clapperboard, FileText, FolderOpen, ImageIcon, LayoutTemplate, Lightbulb, Paperclip, Plus, Sparkles, Video, X } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api } from '../../lib/api'
import { useSession } from '../../lib/session'
import { projectPath, useCreateAndOpen, type EditorTab } from '../actions'
import { OnboardingChecklist } from '../components/Onboarding'
import { TrialLine } from '../components/TrialLine'
import { ProjectCard } from '../components/ProjectCard'
import { AspectPickerModal } from '../modals'
import { liveBus } from '../stores'
import { setProducerHandoff } from '../producer/handoff'
import { EditRecordingModal } from '../EditRecording'
import { CardSkeletons, EmptyState, useAsync, useEditGate, useFilePicker, usePageTitle } from '../ui'
import { formatBytes } from '../util'

/** `lockedTip`: the card makes something and the viewer can't (useEditGate's tip): disabled, saying who can. */
export function QuickCard({ icon, title, body, onClick, glow, iconBg, iconFg, soon, badge, lockedTip }: { icon: ReactNode; title: string; body: string; onClick?: () => void; glow?: string; iconBg?: string; iconFg?: string; soon?: boolean; badge?: string; lockedTip?: string }) {
  return (
    <button className={`ps-qcard ${soon || lockedTip ? 'disabled' : ''}`} onClick={soon ? undefined : onClick} disabled={!!lockedTip} data-tip={lockedTip} style={{ ['--glow' as string]: glow, ['--icon-bg' as string]: iconBg, ['--icon-fg' as string]: iconFg }} aria-disabled={soon}>
      <div className="ps-qcard-icon">{icon}</div>
      <h3>{title}</h3>
      <p>{body}</p>
      {soon ? <span className="ps-soon">Coming soon</span> : badge && <span className="ps-soon">{badge}</span>}
    </button>
  )
}

export const CYAN = { glow: 'var(--cyan-soft)', iconBg: 'var(--cyan-soft)', iconFg: 'var(--cyan)' }
export const AMBER = { glow: 'var(--amber-soft)', iconBg: 'var(--amber-soft)', iconFg: 'var(--amber)' }
export const GREEN = { glow: 'var(--green-soft)', iconBg: 'var(--green-soft)', iconFg: 'var(--green)' }
export const VIOLET = { glow: 'var(--violet-soft)', iconBg: 'var(--violet-soft)', iconFg: 'var(--violet)' }

const ASPECTS = ['16:9', '9:16', '1:1'] as const
const IDEAS = ['A 60-second animated explainer of how our product works', 'A vertical teaser built from our product photos', 'A 90-second product tour from my screen recording']
const attachable = (f: File) => f.type.startsWith('video/') || f.type.startsWith('image/')

export function useRecentProjects(limit = 8) {
  const workspaceId = useSession((s) => s.workspaceId)
  const recent = useAsync<ProjectSummary[]>(async () => {
    if (!workspaceId) return []
    const list = await api.projects(workspaceId)
    return list.filter((p) => !p.trashed).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, limit)
  }, [workspaceId, limit])
  // somebody answered on a share link: the card says so at once
  const { reload } = recent
  useEffect(() => liveBus.onReview(() => reload()), [reload])
  return recent
}

export default function HomePage() {
  usePageTitle('Home')
  const navigate = useNavigate()
  const user = useSession((s) => s.user)
  const [prompt, setPrompt] = useState('')
  const [aspect, setAspect] = useState<(typeof ASPECTS)[number]>('16:9')
  const [files, setFiles] = useState<File[]>([])
  const [aspectModal, setAspectModal] = useState(false)
  const [recording, setRecording] = useState(false)
  const [create, creating] = useCreateAndOpen()
  const gate = useEditGate()
  const recent = useRecentProjects(8)
  const pick = useFilePicker('video/*,image/*', true, (f) => setFiles((cur) => [...cur, ...f.filter(attachable)]))

  function makeIt() {
    if (!gate.canEdit) return
    setProducerHandoff({ prompt: prompt.trim(), aspect, files })
    navigate('/producer/new')
  }
  /** Producer AI starting on one source, with nothing typed yet. */
  const startFrom = (source: 'recordings' | 'idea') => () => {
    setProducerHandoff({ prompt: '', aspect, files: [], source })
    navigate('/producer/new')
  }

  const tool = (tab: EditorTab, name: string) => () => void create({ tab, name })
  const first = user?.name?.split(' ')[0]

  return (
    <div className="ps-page">
      <section className="ps-hero">
        <span className="eyebrow">{first ? `Good to see you, ${first}` : 'Producer Studio'}</span>
        <h1>
          What do you want to <em>make</em>?
        </h1>
        <form
          className="ps-prompt"
          onSubmit={(e) => {
            e.preventDefault()
            makeIt()
          }}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault()
            const f = Array.from(e.dataTransfer.files).filter(attachable)
            if (f.length && gate.canEdit) setFiles((cur) => [...cur, ...f])
          }}
        >
          <textarea
            className="ps-prompt-input"
            placeholder="Describe the video — an animated explainer, a teaser from your photos, a product tour from a screen recording. Attach clips, images or recordings with +"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            rows={3}
            aria-label="Describe the video you want to make"
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) makeIt()
            }}
          />
          {files.length > 0 && (
            <div className="ps-attach-list">
              {files.map((f, i) => (
                <span key={i} className="ps-attach">
                  {f.type.startsWith('image/') ? <ImageIcon size={13} /> : <Video size={13} />}
                  <span className="ps-attach-name">{f.name}</span>
                  <span className="muted">{formatBytes(f.size)}</span>
                  <button type="button" aria-label={`Remove ${f.name}`} onClick={() => setFiles((cur) => cur.filter((_, j) => j !== i))}>
                    <X size={12} />
                  </button>
                </span>
              ))}
            </div>
          )}
          <div className="ps-prompt-bar">
            <button type="button" className="btn icon ps-prompt-plus" onClick={pick} aria-label="Attach clips, images or recordings" title="Attach clips, images or screen recordings">
              <Plus size={18} />
            </button>
            <div className="ps-seg" role="radiogroup" aria-label="Aspect ratio">
              {ASPECTS.map((a) => (
                <button type="button" key={a} role="radio" aria-checked={aspect === a} className={aspect === a ? 'on' : ''} onClick={() => setAspect(a)}>
                  <i className={`ps-ar ps-ar-${a.replace(':', '-')}`} /> {a}
                </button>
              ))}
            </div>
            <span className="spacer" />
            <span className="ps-prompt-model"><Sparkles size={13} /> Producer AI</span>
            <button className="btn primary ps-make" type="submit" {...gate.props}>
              Make it <ArrowRight size={16} />
            </button>
          </div>
        </form>
        <div className="ps-ideas">
          {IDEAS.map((idea) => (
            <button key={idea} className="chip" onClick={() => setPrompt(idea)}>
              {idea}
            </button>
          ))}
        </div>
      </section>

      <TrialLine />
      <OnboardingChecklist />

      <section className="ps-section">
        <div className="ps-section-head">
          <h2 className="ps-h2">Quick start</h2>
          <span className="spacer" />
          <Link to="/tools" className="btn ghost sm">All tools <ArrowUpRight size={14} /></Link>
        </div>
        <div className="ps-grid ps-quick">
          <QuickCard icon={<Camera size={20} />} title="Record yourself" body="Camera and teleprompter in the browser, on a computer or a phone; the editor opens on the recording." onClick={() => setRecording(true)} lockedTip={gate.tip} />
          <QuickCard icon={<Clapperboard size={20} />} title="Video Editor" body="Start a blank multi-track timeline in any aspect ratio." onClick={() => setAspectModal(true)} lockedTip={gate.tip} />
          <QuickCard icon={<Lightbulb size={20} />} title="Animated video from an idea" body="Describe it or paste a script; add your own clips and photos if you like. No recording needed." onClick={startFrom('idea')} lockedTip={gate.tip} {...VIOLET} />
          <QuickCard icon={<Sparkles size={20} />} title="Producer AI from a recording" body="Upload a capture; get a scripted, narrated, branded cut." onClick={startFrom('recordings')} lockedTip={gate.tip} {...VIOLET} />
          <QuickCard icon={<Captions size={20} />} title="Auto captions" body="Transcribe speech into styled, word-timed captions." onClick={tool('captions', 'Auto captions')} lockedTip={gate.tip} {...CYAN} />
          <QuickCard icon={<FileText size={20} />} title="Transcript editing" body="Edit the video by deleting words from its transcript." onClick={tool('transcript', 'Transcript edit')} lockedTip={gate.tip} {...AMBER} />
          <QuickCard icon={<AudioLines size={20} />} title="Voiceover" body="Type a script and generate natural narration." onClick={() => navigate('/voice')} {...GREEN} />
          <QuickCard icon={<LayoutTemplate size={20} />} title="Start from a template" body="Built-in looks and your team’s saved projects, ready to fill in." onClick={() => navigate('/templates')} />
        </div>
      </section>

      <section className="ps-section">
        <div className="ps-section-head">
          <h2 className="ps-h2">Recent projects</h2>
          <span className="spacer" />
          <Link to="/library" className="btn ghost sm">View all <ArrowUpRight size={14} /></Link>
        </div>
        {recent.error ? (
          <div className="ps-alert">Couldn’t load your projects. <button className="btn sm" onClick={recent.reload}>Retry</button></div>
        ) : recent.loading && !recent.data ? (
          <div className="ps-grid">
            <CardSkeletons n={4} />
          </div>
        ) : recent.data?.length ? (
          <div className="ps-grid">
            {recent.data.map((p) => (
              <ProjectCard key={p.id} p={p} onOpen={() => navigate(projectPath(p))} />
            ))}
          </div>
        ) : (
          <EmptyState
            icon={<FolderOpen size={24} />}
            title="No projects yet"
            body="Describe a video above — from an idea, your own clips and photos, or a recording — and let Producer AI do the first cut for you."
            action={
              <div className="row">
                <button className="btn primary" {...gate.props} onClick={startFrom('idea')}><Lightbulb size={15} /> New from an idea</button>
                <button className="btn" {...gate.props} onClick={startFrom('recordings')}><Sparkles size={15} /> From a recording</button>
                <button className="btn" {...gate.props} onClick={() => setAspectModal(true)}>Blank project</button>
              </div>
            }
          />
        )}
      </section>

      {recording && <EditRecordingModal start="record" onClose={() => setRecording(false)} />}
      {aspectModal && <AspectPickerModal onClose={() => setAspectModal(false)} busy={creating} onPick={(a) => void create({ width: a.width, height: a.height, name: a.name })} />}
    </div>
  )
}
