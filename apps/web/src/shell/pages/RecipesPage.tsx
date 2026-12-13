// Recipes (roadmap step 15): the space's saved ways of editing a recording, and what they made. Runs are grouped by the
// recordings started together; each says what was done and what to look at, opens in the editor, and the whole group
// exports in one go.
import { type ExportRoom, type Recipe, type RecipeMade, type RecipeRunItem, exportAllPlan, recipeSays } from '@producer/core'
import { ChefHat, Download, Pencil, Play, Plus, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api } from '../../lib/api'
import { recipesApi } from '../../lib/recipesApi'
import { currentWorkspace, useSession } from '../../lib/session'
import { toast, toastError } from '../../lib/toast'
import { exportAll, exportAllSummary, stopExportAll, useExportAll } from '../exportAll'
import { ExportState, postsPrice } from '../MakeShorts'
import { SendAllToPublisher } from '../publisher/SendAll'
import { RunRecipeModal } from '../recipes/RunRecipe'
import { SaveRecipeModal } from '../recipes/SaveRecipe'
import { liveBus } from '../stores'
import { ConfirmDialog, EmptyState, Progress, Spinner, useAsync, useEditGate, usePageTitle } from '../ui'
import { formatDuration, relativeTime } from '../util'
import '../recipes/recipes.css'

/** The runs, the recordings started together side by side in the order they were picked; newest run first. */
export function batchesOf(runs: RecipeRunItem[]): RecipeRunItem[][] {
  const by = new Map<string, RecipeRunItem[]>()
  for (const r of runs) by.set(r.batch, [r, ...(by.get(r.batch) ?? [])])
  return [...by.values()]
}

export default function RecipesPage() {
  usePageTitle('Recipes')
  const ws = useSession((s) => s.workspaceId)
  const me = useSession((s) => s.user?.id)
  const role = useSession(currentWorkspace)?.role
  const gate = useEditGate()
  const recipes = useAsync(() => (ws ? recipesApi.list(ws) : Promise.resolve({ recipes: [], canEdit: false })), [ws])
  const runs = useAsync(() => (ws ? recipesApi.runs(ws).then((r) => r.runs) : Promise.resolve([])), [ws])
  const [running, setRunning] = useState<Recipe>()
  const [editing, setEditing] = useState<Recipe | 'new'>()
  const [deleting, setDeleting] = useState<Recipe>()
  const [busy, setBusy] = useState(false)
  // ?run=<recipe>&on=<recordings>: the run window, ready to start (a link an AI app gives with the price)
  const [params, setParams] = useSearchParams()
  const [ticked, setTicked] = useState<string[]>()
  const want = params.get('run')
  const known = recipes.data?.recipes
  useEffect(() => {
    if (!want || !known) return
    const r = known.find((x) => x.id === want)
    if (!r) toast('That recipe isn’t in this space. Switch to the space it is in, then open the link again.')
    else if (gate.canEdit) {
      setTicked((params.get('on') ?? '').split(',').filter(Boolean))
      setRunning(r)
    }
    setParams({}, { replace: true })
  }, [want, known, gate.canEdit, params, setParams])
  const { reload, setData } = runs
  useEffect(
    () =>
      liveBus.onJob((j) => {
        if (j.kind !== 'recipe.run') return
        if (j.status === 'queued' || j.status === 'running') setData((d) => (d ?? []).map((r) => (r.jobId === j.id ? { ...r, status: j.status, progress: j.progress, message: j.message } : r)))
        else reload()
      }),
    [reload, setData],
  )
  useEffect(() => liveBus.onResync(() => reload()), [reload])
  const batches = useMemo(() => batchesOf(runs.data ?? []), [runs.data])
  const list = recipes.data?.recipes ?? []

  async function remove() {
    if (!ws || !deleting) return
    setBusy(true)
    try {
      await recipesApi.remove(ws, deleting.id)
      setDeleting(undefined)
      recipes.reload()
    } catch (e) {
      toastError(e)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="ps-page">
      <div className="ps-page-head">
        <div>
          <span className="eyebrow">Recipes</span>
          <h1>Edit recordings your way</h1>
          <p>Save how you like a recording edited, then run it on the next one, or on twenty.</p>
        </div>
        {list.length > 0 && <button className="btn primary" style={{ marginLeft: 'auto' }} {...gate.props} onClick={() => setEditing('new')}><Plus size={15} /> New recipe</button>}
      </div>

      <section className="ps-section" aria-label="Your recipes">
        {recipes.error ? (
          <div className="ps-alert" role="alert">Couldn’t load the recipes. <button className="btn sm" onClick={recipes.reload}>Retry</button></div>
        ) : !recipes.data ? (
          <div className="skeleton" style={{ height: 70 }} />
        ) : !list.length ? (
          <EmptyState
            icon={<ChefHat size={24} />}
            title="No recipes yet"
            body="Clean up a recording and press Save as a recipe at the end, or make one here from scratch."
            action={<button className="btn primary" {...gate.props} onClick={() => setEditing('new')}><Plus size={15} /> New recipe</button>}
          />
        ) : (
          <ul className="ps-rc-list">
            {list.map((r) => {
              const mine = gate.canEdit && (role === 'owner' || r.createdBy === me)
              return (
                <li key={r.id} className="ps-rc-row">
                  <div className="ps-rc-main">
                    <strong>{r.name}</strong>
                    <p>{recipeSays(r.steps).join(' · ')}</p>
                    <span className="ps-rc-meta">
                      {r.uses ? `Run on ${r.uses} ${r.uses === 1 ? 'recording' : 'recordings'}` : 'Not run yet'}
                      {r.createdByName ? ` · saved by ${r.createdByName}` : ''}
                    </span>
                  </div>
                  <div className="ps-rc-actions">
                    <button className="btn sm primary" {...gate.props} onClick={() => setRunning(r)} aria-label={`Run ${r.name}`}><Play size={13} /> Run</button>
                    {mine && <button className="btn sm ghost icon" onClick={() => setEditing(r)} aria-label={`Change ${r.name}`}><Pencil size={14} /></button>}
                    {mine && <button className="btn sm ghost icon" onClick={() => setDeleting(r)} aria-label={`Delete ${r.name}`}><Trash2 size={14} /></button>}
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      <section className="ps-section" style={{ marginTop: 32 }} aria-label="What they made">
        <div className="ps-section-head"><h2 className="ps-h2">What they made</h2></div>
        {runs.error ? (
          <div className="ps-alert" role="alert">Couldn’t load the runs. <button className="btn sm" onClick={runs.reload}>Retry</button></div>
        ) : !runs.data ? (
          <div className="skeleton" style={{ height: 70 }} />
        ) : !batches.length ? (
          <p className="muted">Nothing yet. What a recipe makes is listed here, with anything worth a look.</p>
        ) : (
          batches.map((b) => <Batch key={b[0].batch} ws={ws!} items={b} canEdit={gate.canEdit} />)
        )}
      </section>

      {running && (
        <RunRecipeModal
          recipe={running}
          ticked={ticked}
          onClose={() => {
            setRunning(undefined)
            setTicked(undefined)
          }}
          onStarted={() => {
            runs.reload()
            recipes.reload()
          }}
        />
      )}
      {editing && <SaveRecipeModal recipe={editing === 'new' ? undefined : editing} onClose={() => setEditing(undefined)} onSaved={() => recipes.reload()} />}
      {deleting && (
        <ConfirmDialog
          title={`Delete “${deleting.name}”?`}
          body="The projects it made stay, and any run already started finishes."
          confirmLabel="Delete the recipe"
          busy={busy}
          onConfirm={() => void remove()}
          onClose={() => setDeleting(undefined)}
        />
      )}
    </div>
  )
}

function Batch({ ws, items, canEdit }: { ws: string; items: RecipeRunItem[]; canEdit: boolean }) {
  const done = items.filter((r) => r.status === 'done').length
  const going = items.some((r) => r.status === 'queued' || r.status === 'running')
  const videos = items.flatMap((r) => r.result?.made ?? [])
  return (
    <div className="ps-rc-batch">
      <div className="ps-rc-batch-head">
        <h3>{items[0].recipeName}</h3>
        <span className="ps-rc-meta">
          {items.length === 1 ? '1 recording' : `${done} of ${items.length} recordings done`} · {relativeTime(items[0].createdAt)}
        </span>
      </div>
      <ul className="ps-rc-list">
        {items.map((r) => <Run key={r.jobId} r={r} />)}
      </ul>
      {canEdit && !going && videos.length > 0 && <ExportBatch ws={ws} videos={videos} posts={items.some((r) => r.result?.posts)} />}
    </div>
  )
}

function Run({ r }: { r: RecipeRunItem }) {
  return (
    <li className="ps-rc-row">
      <div className="ps-rc-main">
        <strong>{r.assetName}</strong>
        {r.status === 'queued' && <p>Waiting its turn</p>}
        {r.status === 'running' && (
          <>
            <p role="status"><Spinner size={12} /> {r.message ?? 'Working'}</p>
            <Progress value={r.progress} />
          </>
        )}
        {r.status === 'cancelled' && <p>Cancelled</p>}
        {r.status === 'error' && <p className="ps-rc-bad">Not edited: {r.error ?? 'it failed'}</p>}
        {r.result && (
          <>
            <p>{r.result.did.join(' · ')}</p>
            {r.result.look.length > 0 && (
              <ul className="ps-rc-look" aria-label={`Worth a look in ${r.assetName}`}>
                {r.result.look.map((x, i) => <li key={i}>{x}</li>)}
              </ul>
            )}
            <ul className="ps-rc-made" aria-label={`Made from ${r.assetName}`}>
              {r.result.made.map((m) => (
                <li key={m.projectId}>
                  <Link to={`/edit/${m.projectId}`}>{m.name}</Link>
                  <span className="ps-rc-meta">{m.kind === 'short' ? 'Short · ' : ''}{formatDuration(m.seconds)}</span>
                  <ExportState projectId={m.projectId} />
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </li>
  )
}

/** Everything the run made, exported in one go (Export all, as in Make shorts). */
function ExportBatch({ ws, videos, posts: wantsPosts }: { ws: string; videos: RecipeMade[]; posts: boolean }) {
  const [open, setOpen] = useState(false)
  const [check, setCheck] = useState(true)
  const [posts, setPosts] = useState(wantsPosts)
  const { running, check: checked, posts: posted, items } = useExportAll()
  const ours = items.length > 0 && items.map((x) => x.projectId).join(',') === videos.map((v) => v.projectId).join(',')
  const room = useAsync<ExportRoom | undefined>(() => (open ? api.exportRoom(ws) : Promise.resolve(undefined)), [ws, open])
  const plan = room.data ? exportAllPlan(videos.length, room.data) : null
  const all = videos.length === 1 ? 'Export it' : `Export all ${videos.length}`
  if (ours && running) {
    const waiting = items.some((x) => x.state === 'waiting')
    return (
      <p role="status" style={{ marginTop: 10 }}>
        <Spinner size={13} /> {items.filter((x) => x.state === 'done' || x.state === 'failed' || x.state === 'stopped').length} of {items.length} finished.
        {waiting && <> Keep Producer open until the last one has started. <button className="btn sm" onClick={stopExportAll}>Don’t start the rest</button></>}
      </p>
    )
  }
  return (
    <div style={{ marginTop: 10 }}>
      {ours && <p role="status">{exportAllSummary(items, checked, posted)}</p>}
      {ours && posted && <SendAllToPublisher workspaceId={ws} items={items} />}
      {!open ? (
        <button className="btn sm" onClick={() => setOpen(true)}><Download size={14} /> {ours ? 'Export again…' : `${all}…`}</button>
      ) : (
        <div className="ps-rc-price">
          {room.error ? <p className="muted">Couldn’t see how much room this space has; an export past its plan’s limit is said beside it.</p> : plan ? <p>{plan.words}</p> : <p className="muted"><Spinner size={12} /> Seeing how many fit…</p>}
          <div className="ps-rc-checks" style={{ margin: '10px 0' }}>
            <label><input type="checkbox" checked={check} onChange={(e) => setCheck(e.target.checked)} /> Run the finish check on each one</label>
            <label>
              <input type="checkbox" checked={posts} onChange={(e) => setPosts(e.target.checked)} />
              <span>Write the words to post and make a thumbnail for each. <span className="muted">{postsPrice(videos.length)}</span></span>
            </label>
          </div>
          <button
            className="btn sm primary"
            disabled={running || !!plan?.blocked || (!plan && !room.error)}
            title={running ? 'Another Export all is still going' : undefined}
            onClick={() => {
              setOpen(false)
              void exportAll(videos.map((v) => ({ projectId: v.projectId, name: v.name, kind: v.kind })), { check, posts })
            }}
          >
            <Download size={14} /> {all}
          </button>{' '}
          <button className="btn sm ghost" onClick={() => setOpen(false)}>Cancel</button>
        </div>
      )}
    </div>
  )
}
