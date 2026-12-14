// Producer Studio editor: top bar, left rail + asset panel, canvas, properties, timeline.
import { ChevronsLeft, Loader2, TriangleAlert, Upload } from 'lucide-react'
import { Component, useEffect, useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { HttpError } from '../lib/api'
import { reportCrash } from '../lib/crash'
import { toast, toastError } from '../lib/toast'
import { Canvas } from './Canvas'
import { ExportDialog, HelpDialog } from './Dialogs'
import { ReplaceMediaHost } from './clipMedia'
import { PasteAttributesHost } from './PasteAttributes'
import { FinishCheckHost, openFinishCheckFor } from './FinishCheck'
import { GraphicsHost } from './GraphicsOverFootage'
import { RecordingCleanupHost, startRecordingEdit } from './RecordingCleanup'
import { MakeShortsHost } from '../shell/MakeShorts'
import { SaveRecipeHost } from '../shell/recipes/SaveRecipe'
import { ConversationHost, startCameras, startConversationEdit } from './Conversation'
import { PunchInsHost } from './PunchIns'
import { SmoothJobsHost } from './SpeedPanel'
import './editor.css'
import { StorageBanner } from '../shell/StorageBanner'
import { SkipLink } from '../shell/ui'
import { AssetPanel, LeftRail } from './LeftPanel'
import { isFileDrag } from './media'
import { flush, keepBoth, loadInto, onProjectEvent, overwriteServer, reloadTheirs, resyncProject, startAutosave } from './persistence'
import { startPhoneSheets } from './phone'
import { startSaveAnnouncements } from './saveAnnounce'
import { startPlaybackClock } from './playback'
import { PropertiesPanel } from './PropertiesPanel'
import { useShortcuts } from './shortcuts'
import { useEditor, type LeftTab } from './store'
import { Timeline } from './Timeline'
import { JournalBanner, SaveErrorBanner, TopBar } from './TopBar'
import { VersionPreviewBanner, VersionsPanel } from './VersionsPanel'
import { loadLibrary, subscribeWorkspace, uploadFiles } from './uploads'
import { isReadOnly, refuseReadOnly, startViewerMode } from './viewer'
import { loadComments, onCommentEvent, resetComments } from './collab/comments'
import { loadReview, onReviewEvent, resetReview } from './collab/review'
import { onPresenceEvent, startPresence } from './collab/presence'
import { useBrandFamilies } from './brandFonts'

export function EditorPage({ demo = false }: { demo?: boolean }) {
  const params = useParams()
  const id = demo ? 'demo' : params.projectId ?? ''
  const loaded = useEditor((s) => s.loaded && s.projectId === id)
  const name = useEditor((s) => s.project.name)
  const workspaceId = useEditor((s) => s.workspaceId)
  // the space's uploaded brand fonts, so text in them previews as it exports (A-21)
  useBrandFamilies()
  const [error, setError] = useState<{ msg: string; code?: number } | null>(null)

  useEffect(() => {
    setError(null)
    useEditor.setState({ loaded: false })
    loadInto(id, demo).catch((e) => setError({ msg: e instanceof Error ? e.message : String(e), code: e instanceof HttpError ? e.status : undefined }))
    return () => {
      void flush().catch(() => undefined)
    }
  }, [id, demo])

  // Deep links from the shell (All tools, Home cards): /edit/:id?tab=captions opens that panel.
  const [search, setSearch] = useSearchParams()
  const tabParam = search.get('tab')
  // ?export=1 (the Library's "Export this project first" before a share link) opens the export dialog
  const exportParam = search.get('export') === '1'
  // ?recording=<assetId> (New video → Edit my recording): the recording goes on the timeline and the four steps start
  const recordingParam = search.get('recording')
  // ?check=<exportId> (the Exports page's Check): the finish check on that export
  const checkParam = search.get('check')
  useEffect(() => {
    if (loaded && exportParam && !isReadOnly()) useEditor.setState({ exportOpen: true, playing: false })
  }, [loaded, exportParam])
  useEffect(() => {
    if (!loaded || !recordingParam || demo || isReadOnly()) return
    // once: a reload mustn't add the recording again
    setSearch((cur) => {
      const next = new URLSearchParams(cur)
      next.delete('recording')
      return next
    }, { replace: true })
    void startRecordingEdit(recordingParam)
  }, [loaded, recordingParam, demo, setSearch])
  // ?conversation=<assetId> or ?cameras=<id>,<id>… (Create new → Edit a conversation): who speaks when, then the framing
  const talkParam = search.get('conversation')
  const camerasParam = search.get('cameras')
  useEffect(() => {
    if (!loaded || !(talkParam || camerasParam) || demo || isReadOnly()) return
    setSearch((cur) => {
      const next = new URLSearchParams(cur)
      next.delete('conversation')
      next.delete('cameras')
      return next
    }, { replace: true })
    if (talkParam) void startConversationEdit(talkParam)
    else startCameras(camerasParam!.split(',').filter(Boolean))
  }, [loaded, talkParam, camerasParam, demo, setSearch])
  useEffect(() => {
    if (!loaded || !checkParam || demo || isReadOnly()) return
    setSearch((cur) => {
      const next = new URLSearchParams(cur)
      next.delete('check')
      return next
    }, { replace: true })
    void openFinishCheckFor(checkParam)
  }, [loaded, checkParam, demo, setSearch])
  useEffect(() => {
    if (!loaded || !tabParam) return
    const tabs: LeftTab[] = ['media', 'audio', 'text', 'captions', 'transcript', 'effects', 'transitions', 'filters', 'brand', 'ai', 'comments']
    if ((tabs as string[]).includes(tabParam)) useEditor.setState({ activeLeftTab: tabParam as LeftTab, leftCollapsed: false })
  }, [loaded, tabParam])

  useEffect(() => startPhoneSheets(), [])
  useEffect(() => startSaveAnnouncements(), [])
  useEffect(() => startPlaybackClock(), [])
  useEffect(() => startAutosave(), [])
  useEffect(() => startViewerMode(), [])
  useShortcuts()

  useEffect(() => {
    if (!loaded) return
    document.title = `${name || 'Untitled'} · Producer Studio`
  }, [loaded, name])

  useEffect(() => {
    if (demo || !workspaceId) return
    void loadLibrary(workspaceId)
    return subscribeWorkspace(workspaceId, (ev) => void onProjectEvent(ev), { onResync: () => (void resyncProject(), void loadComments(useEditor.getState().projectId), void loadReview(useEditor.getState().projectId)), on: { comment: onCommentEvent, review: onReviewEvent, presence: onPresenceEvent } })
  }, [demo, workspaceId])

  // review comments and who else is here (E-22, A-23)
  useEffect(() => {
    if (!loaded || demo) return
    void loadComments(id)
    void loadReview(id)
    const stop = startPresence(id)
    return () => {
      stop()
      resetComments()
      resetReview()
    }
  }, [loaded, demo, id])

  if (error)
    return (
      <div className="ed-fatal">
        <TriangleAlert size={28} color="var(--danger)" />
        <h2>{error.code === 404 ? 'Project not found' : error.code === 403 ? 'No access to this project' : 'Could not open the project'}</h2>
        <p className="muted">{error.msg}</p>
        <div className="row">
          <Link className="btn" to="/">Back to home</Link>
          <Link className="btn primary" to="/edit/demo">Open the demo</Link>
        </div>
      </div>
    )
  if (!loaded)
    return (
      <div className="ed-fatal">
        <Loader2 size={22} className="spin" />
        <p className="muted">Opening project…</p>
      </div>
    )
  return (
    <EditorErrorBoundary>
      <EditorShell />
    </EditorErrorBoundary>
  )
}

export class EditorErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null }
  static getDerivedStateFromError(error: Error) {
    return { error }
  }
  componentDidCatch(error: Error) {
    console.error('Editor crashed', error)
    reportCrash(error, 'editor')
    // keep the user's work: push whatever is in memory to storage/server
    void flush().catch(() => undefined)
  }
  render() {
    if (!this.state.error) return this.props.children
    return (
      <div className="ed-fatal">
        <TriangleAlert size={28} color="var(--danger)" />
        <h2>The editor hit a problem</h2>
        <p className="muted">{this.state.error.message}. Your last changes were saved where possible.</p>
        <div className="row">
          <button className="btn" onClick={() => this.setState({ error: null })}>Try again</button>
          <button className="btn primary" onClick={() => location.reload()}>Reload editor</button>
        </div>
      </div>
    )
  }
}

function EditorShell() {
  const exportOpen = useEditor((s) => s.exportOpen)
  const shortcutsOpen = useEditor((s) => s.shortcutsOpen)
  const rightCollapsed = useEditor((s) => s.rightCollapsed)
  const leftCollapsed = useEditor((s) => s.leftCollapsed)
  const saveState = useEditor((s) => s.saveState)
  const versionsOpen = useEditor((s) => s.versionsOpen)
  const readOnly = useEditor((s) => s.readOnly)
  const [fileDrag, setFileDrag] = useState(false)

  useEffect(() => {
    let depth = 0
    const enter = (e: DragEvent) => {
      if (!isFileDrag(e) || isReadOnly()) return
      depth++
      setFileDrag(true)
    }
    const leave = (e: DragEvent) => {
      if (!isFileDrag(e)) return
      depth = Math.max(0, depth - 1)
      if (!depth) setFileDrag(false)
    }
    const over = (e: DragEvent) => {
      if (isFileDrag(e)) e.preventDefault()
    }
    const drop = (e: DragEvent) => {
      if (!isFileDrag(e)) return
      // the timeline took the drop: it uploads the files and puts them where they were dropped
      const taken = e.defaultPrevented
      e.preventDefault()
      depth = 0
      setFileDrag(false)
      if (!taken && e.dataTransfer?.files.length && !refuseReadOnly()) {
        useEditor.setState({ activeLeftTab: 'media', leftCollapsed: false })
        void uploadFiles(e.dataTransfer.files).catch(toastError)
      }
    }
    window.addEventListener('dragenter', enter)
    window.addEventListener('dragleave', leave)
    window.addEventListener('dragover', over)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('dragenter', enter)
      window.removeEventListener('dragleave', leave)
      window.removeEventListener('dragover', over)
      window.removeEventListener('drop', drop)
    }
  }, [])

  return (
    <div className={`ed-root${leftCollapsed ? ' left-collapsed' : ''}${readOnly ? ' ed-readonly' : ''}`}>
      <SkipLink target="[data-canvas]">Skip to the canvas</SkipLink>
      <SkipLink target='.tl-clip[tabindex="0"], .tl-rows'>Skip to the timeline</SkipLink>
      <TopBar />
      <StorageBanner />
      {saveState === 'conflict' && <ConflictBanner />}
      <SaveErrorBanner />
      <JournalBanner />
      <VersionPreviewBanner />
      <div className="ed-body">
        <LeftRail />
        <AssetPanel />
        <div className="ed-work">
          <div className="ed-stagebar">
            <div className="ed-center">
              <Canvas />
            </div>
            {versionsOpen ? (
              <VersionsPanel />
            ) : rightCollapsed ? (
              <button className="ed-expand" title="Show properties" onClick={() => useEditor.setState({ rightCollapsed: false })}>
                <ChevronsLeft size={14} />
                <span>Properties</span>
              </button>
            ) : (
              <PropertiesPanel />
            )}
          </div>
          <Timeline />
        </div>
      </div>
      {exportOpen && <ExportDialog />}
      {shortcutsOpen && <HelpDialog />}
      <ReplaceMediaHost />
      <PasteAttributesHost />
      <RecordingCleanupHost />
      <MakeShortsHost />
      <SaveRecipeHost />
      <PunchInsHost />
      <ConversationHost />
      <GraphicsHost />
      <FinishCheckHost />
      <SmoothJobsHost />
      {fileDrag && (
        <div className="ed-filedrop">
          <div>
            <Upload size={28} />
            <b>Drop to upload</b>
            <span>Video, audio and images are added to your media library; drop on the timeline to place them there too</span>
          </div>
        </div>
      )}
    </div>
  )
}

function ConflictBanner() {
  const [busy, setBusy] = useState(false)
  const nav = useNavigate()
  const run = (fn: () => Promise<void>) => async () => {
    setBusy(true)
    try {
      await fn()
    } catch (e) {
      toastError(e)
    } finally {
      setBusy(false)
    }
  }
  const what = useEditor((s) => s.conflictWhat)
  return (
    <div className="ed-banner">
      <TriangleAlert size={15} />
      <span>
        This project was saved somewhere else (another tab, teammate or device) while you had unsaved edits
        {what ? `, and both of you changed ${what}, so the two couldn’t be combined.` : '.'}
      </span>
      <div className="spacer" />
      <button className="btn sm" disabled={busy} onClick={run(reloadTheirs)} title="Discard your unsaved edits and load the other version">Reload theirs</button>
      <button className="btn sm" disabled={busy} onClick={run(overwriteServer)} title="Replace the other version with yours">Overwrite with mine</button>
      <button
        className="btn sm primary"
        disabled={busy}
        title="Save your version as a separate conflicted copy and open it"
        onClick={run(async () => {
          const id = await keepBoth()
          toast('Saved your version as a conflicted copy')
          nav(`/edit/${id}`)
        })}
      >
        Keep both
      </button>
    </div>
  )
}
