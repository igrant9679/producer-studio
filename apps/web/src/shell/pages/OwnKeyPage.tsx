// Carrying on with your own AI key (roadmap step 43): from the free trial to a key of the member's own, on one page.
// What their videos used, one recommended provider (the others a click away) with what the same work costs on each, the
// five steps with a drawing of each page, then every kind of work they use tried on the key: what works, what
// wouldn't, and when Producer starts using it. The words, prices and choice are core's (ownKey.ts).
import {
  aboutUsd,
  type AiKeyProvider,
  type AiSettings,
  type AiUse,
  creditLine,
  KEY_NAMES,
  KEY_STEPS,
  type KeyStep,
  type KeyUseCheck,
  listWords,
  MEDIA_USES,
  missingWith,
  NEW_KEY_MODELS,
  optionLine,
  type OwnKeyPlan,
  recommendKey,
  stopsLine,
  TEXT_USES,
  trialStage,
  USE_WORDS,
  usedLine,
} from '@producer/core'
import clsx from 'clsx'
import { AlertTriangle, CheckCircle2, ExternalLink, KeyRound, MousePointer2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { HttpError } from '../../lib/api'
import { currentWorkspace, useSession } from '../../lib/session'
import { systemApi, useSystem } from '../system'
import { Spinner, usePageTitle } from '../ui'
import './own-key.css'

const ORDER: AiKeyProvider[] = ['anthropic', 'gemini', 'openai', 'openrouter']
const PLACEHOLDER: Record<AiKeyProvider, string> = { anthropic: 'sk-ant-…', gemini: 'Paste your key', openai: 'sk-…', openrouter: 'sk-or-v1-…' }
/** The effective provider ids that are the space's own key (not the server's). */
const OWN_ID: Record<AiKeyProvider, string> = { anthropic: 'anthropic-key', gemini: 'gemini', openai: 'openai', openrouter: 'openrouter' }

const words = (e: unknown) => (e instanceof HttpError ? e.body?.error || e.message : e instanceof Error ? e.message : String(e))
const outside = (url: string) => (window as unknown as { producerDesktop?: { openExternal(u: string): Promise<boolean> } }).producerDesktop?.openExternal(url)

function OutLink({ url, children }: { url: string; children: React.ReactNode }) {
  return (
    <a
      className="btn sm"
      href={url}
      target="_blank"
      rel="noreferrer noopener"
      onClick={(e) => {
        // the desktop app opens it in the computer's own browser
        if (outside(url)) e.preventDefault()
      }}
    >
      <ExternalLink size={13} /> {children}
    </a>
  )
}

/** Their page for a step, drawn: where you are, what to fill in and the one thing to press. */
function StepPicture({ step }: { step: KeyStep }) {
  const d = step.drawing
  const label = `Drawing of ${d.at}: ${d.heading}.${(d.fields ?? []).map((f) => ` ${f.label}: ${f.value}.`).join('')} Press ${d.press}.`
  return (
    <div className="ps-ok-pic" role="img" aria-label={label}>
      <div className="ps-ok-pic-bar" aria-hidden="true">
        <i /><i /><i />
        <span>{d.at}</span>
      </div>
      <div className="ps-ok-pic-body" aria-hidden="true">
        <b>{d.heading}</b>
        {d.fields?.map((f) => (
          <div key={f.label} className="ps-ok-pic-field">
            <span>{f.label}</span>
            <em>{f.value}</em>
          </div>
        ))}
        <div className="ps-ok-pic-press">
          {d.press}
          <MousePointer2 size={16} />
        </div>
      </div>
    </div>
  )
}

type Row = { use: AiUse; check?: KeyUseCheck }

function CheckList({ provider, rows }: { provider: AiKeyProvider; rows: Row[] }) {
  return (
    <ul className="ps-ok-checks" aria-label={`What works with this ${KEY_NAMES[provider]} key`}>
      {rows.map(({ use, check }) => (
        <li key={use} className={clsx(check && (check.ok ? 'ok' : 'bad'))}>
          {!check ? <Spinner size={15} /> : check.ok ? <CheckCircle2 size={16} aria-hidden="true" /> : <AlertTriangle size={16} aria-hidden="true" />}
          <div>
            <strong>
              {USE_WORDS[use].name}: {!check ? 'trying it…' : check.ok ? 'works' : 'wouldn’t work'}
            </strong>
            {check && <span>{check.detail}</span>}
          </div>
        </li>
      ))}
    </ul>
  )
}

export default function OwnKeyPage() {
  usePageTitle('Your own AI key')
  const ws = useSession(currentWorkspace)
  const desktop = useSystem((s) => s.info?.mode === 'desktop')
  const [plan, setPlan] = useState<OwnKeyPlan>()
  const [error, setError] = useState<string>()
  const [extra, setExtra] = useState<AiUse[]>([])
  const [picked, setPicked] = useState<AiKeyProvider>()
  const [others, setOthers] = useState(false)
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string>()
  const [rows, setRows] = useState<Row[]>()
  const [settings, setSettings] = useState<AiSettings>()
  const run = useRef(0)
  const wsId = ws?.id

  useEffect(() => {
    let alive = true
    setPlan(undefined)
    setError(undefined)
    setExtra([])
    setPicked(undefined)
    setRows(undefined)
    setKey('')
    setProblem(undefined)
    run.current++
    systemApi
      .ownKey(wsId)
      .then((p) => alive && setPlan(p))
      .catch((e) => alive && setError(words(e)))
    return () => {
      alive = false
      run.current++
    }
  }, [wsId])

  const uses = useMemo(() => {
    const all = new Set<AiUse>([...(plan?.used ?? []), ...extra])
    // nothing used yet: the key is for the writing, the scripts, the assistant and the drawing
    if (!TEXT_USES.some((u) => all.has(u))) TEXT_USES.forEach((u) => all.add(u))
    return [...all]
  }, [plan, extra])
  const best = useMemo(() => recommendKey(uses, plan?.ranOn), [uses, plan])
  const provider = picked ?? best.provider

  if (error) return <div className="ps-page narrow"><div className="ps-alert" role="alert">Couldn’t open this page: {error}</div></div>
  if (!plan) return <div className="ps-page narrow"><Spinner size={20} /></div>

  const steps = KEY_STEPS[provider]
  const option = plan.options.find((o) => o.provider === provider)
  const lost = missingWith(provider, uses)
  const spent = usedLine(plan) ?? (plan.trial && plan.trial.usedUsd > 0 ? `Your free trial has used ${aboutUsd(plan.trial.usedUsd)} of AI so far.` : undefined)
  const onTrial = !desktop && plan.trial && !['ended', 'aiUsed', 'waiting'].includes(trialStage(plan.trial))
  const done = rows?.every((r) => r.check)
  const checks = rows?.flatMap((r) => (r.check ? [r.check] : [])) ?? []

  function choose(p: AiKeyProvider) {
    if (busy) return
    setPicked(p)
    setRows(undefined)
    setProblem(undefined)
    setKey('')
  }

  async function tryAll(p: AiKeyProvider, s?: AiSettings) {
    const mine = ++run.current
    setSettings(s ?? (await systemApi.aiSettings(wsId).catch(() => undefined)))
    if (mine !== run.current) return
    setRows(uses.map((use) => ({ use })))
    await Promise.all(
      uses.map(async (use) => {
        const check = await systemApi.checkAiKey(p, use, wsId).catch((e): KeyUseCheck => ({ use, ok: false, tried: false, detail: words(e) }))
        if (mine === run.current) setRows((r) => r?.map((x) => (x.use === use ? { use, check } : x)))
      }),
    )
  }

  async function go(save: boolean) {
    const p = provider
    setBusy(true)
    setProblem(undefined)
    setRows(undefined)
    try {
      let s: AiSettings | undefined
      if (save) {
        const r = await systemApi.saveAiKey(p, key.trim(), wsId)
        s = r.settings
        setKey('')
        setPlan((x) => x && { ...x, options: x.options.map((o) => (o.provider === p ? { ...o, hasKey: true } : o)) })
        if (!r.ok) {
          setProblem(r.detail)
          return
        }
      }
      await tryAll(p, s)
      // the header's AI chip follows
      void useSystem.getState().load()
    } catch (e) {
      setProblem(words(e))
    } finally {
      setBusy(false)
    }
  }

  const effective = settings ? Object.values(settings.effective) : []
  const now = effective.length > 0 && effective.every((e) => e.provider === OWN_ID[provider])
  const starts = now
    ? desktop ? 'Producer on this computer uses this key from now on.' : 'Producer uses this key from now on.'
    : onTrial
      ? 'Your trial’s AI is used first. When it’s used up or the trial ends, Producer moves to this key by itself: there’s nothing more to do.'
      : `${desktop ? 'This computer' : 'This space'} is set to use another AI. To switch to this key, choose it as the default provider in Settings → AI.`
  const stops = done ? stopsLine(provider, checks) : undefined
  const geminiToo = done && provider !== 'gemini' && checks.some((c) => !c.ok && missingWith(provider, [c.use]).length)

  return (
    <div className="ps-page narrow ps-ok">
      <div className="ps-page-head">
        <div>
          <span className="eyebrow">{ws?.name ?? 'Space'}</span>
          <h1>Your own AI key</h1>
          <p>
            {desktop ? 'The AI on this computer can run' : 'After the free trial, the AI runs'} on a key of your own: an account with an AI company that you pay directly, for what you use. Everything you’ve made stays as it is.
          </p>
        </div>
      </div>

      <section className="card ps-ok-sec" aria-labelledby="ok-cost">
        <h2 id="ok-cost">What you’ve used</h2>
        {spent ? <p className="ps-ok-spent">{spent}</p> : <p>You haven’t used any AI here yet, so there’s no cost to go by. We’ll choose for the usual work: scripts, writing, editing and drawing.</p>}
        {plan.used.length > 0 && <p className="muted">For {listWords(plan.used.map((u) => lower(USE_WORDS[u].name)))}.</p>}
        <fieldset className="ps-ok-extra">
          <legend>Do you also want…</legend>
          {MEDIA_USES.map((u) => {
            const had = plan.used.includes(u)
            return (
              <label key={u}>
                <input type="checkbox" checked={had || extra.includes(u)} disabled={had || busy} onChange={(e) => { setExtra((x) => (e.target.checked ? [...x, u] : x.filter((y) => y !== u))); setRows(undefined) }} />
                <span>
                  <strong>{USE_WORDS[u].name}</strong> {USE_WORDS[u].hint}
                </span>
              </label>
            )
          })}
        </fieldset>
      </section>

      <section className="card ps-ok-sec" aria-labelledby="ok-pick">
        <h2 id="ok-pick">{provider === best.provider ? `We’d choose ${KEY_NAMES[provider]}` : `You chose ${KEY_NAMES[provider]}`}</h2>
        <p>{provider === best.provider ? best.why : lost.length ? `${listWords(lost.map((u) => USE_WORDS[u].name))} wouldn’t work: ${KEY_NAMES[provider]} doesn’t make ${lost.length > 1 ? 'them' : 'that'} in Producer.` : 'It does everything you use.'}</p>
        {option && optionLine(option, plan.videos) && (
          <p className="ps-ok-price">
            <strong>{cap(optionLine(option, plan.videos)!)}</strong>
            <span className="muted"> An estimate from {KEY_NAMES[provider]}’s list prices for the writing, scripts and drawing you did.{uses.includes('animation') && NEW_KEY_MODELS[provider].draws !== NEW_KEY_MODELS[provider].model ? ' On your own key, drawn scenes use the strongest model, which costs more.' : ''} {uses.some((u) => (MEDIA_USES as readonly AiUse[]).includes(u)) ? 'Pictures, clips, dubbing and songs cost extra.' : ''}</span>
          </p>
        )}
        <button type="button" className="btn sm" aria-expanded={others} onClick={() => setOthers(!others)}>
          {others ? 'Hide the others' : 'See the other choices'}
        </button>
        {others && (
          <div className="ps-ok-opts" role="radiogroup" aria-label="AI company">
            {ORDER.map((p) => {
              const o = plan.options.find((x) => x.provider === p)
              const no = missingWith(p, uses)
              return (
                <label key={p} className={clsx('ps-ok-opt', provider === p && 'on')}>
                  <input type="radio" name="ok-provider" checked={provider === p} disabled={busy} onChange={() => choose(p)} />
                  <span>
                    <strong>{KEY_NAMES[p]}{p === best.provider ? ' (our choice)' : ''}</strong>
                    <span>{(o && optionLine(o, plan.videos)) ?? 'Pay for what you use'}</span>
                    <span>{no.length ? `Without ${listWords(no.map((u) => lower(USE_WORDS[u].name)))}` : 'Does everything you use'}</span>
                    {o?.hasKey && <span>This space already has a key for it</span>}
                  </span>
                </label>
              )
            })}
          </div>
        )}
      </section>

      <section className="card ps-ok-sec" aria-labelledby="ok-steps">
        <h2 id="ok-steps">Five steps</h2>
        {!plan.canEdit ? (
          <p>Only an owner of this space can add its AI key. Send them this page.</p>
        ) : (
          <>
            <p className="muted">The first four are on {KEY_NAMES[provider]}’s site, and only you should do them: Producer never sees your password or your card. The pictures are drawings, so their pages will look a little different.</p>
            <ol className="ps-ok-steps">
              {steps.map((s, i) => (
                <li key={s.title}>
                  <div className="ps-ok-step">
                    <h3><span aria-hidden="true">{i + 1}</span> {s.title}</h3>
                    <p>{s.text}{i === 1 ? ` ${creditLine(option?.usd ?? 0, plan.videos)}` : ''}</p>
                    {s.note && <p className="ps-ok-note">{s.note}</p>}
                    <OutLink url={s.url}>Open their page</OutLink>
                  </div>
                  <StepPicture step={s} />
                </li>
              ))}
              <li>
                <div className="ps-ok-step wide">
                  <h3><span aria-hidden="true">{steps.length + 1}</span> Paste it here</h3>
                  <p>We save it encrypted, then try each thing you use with it. That spends a few cents at most, on your key.{desktop ? ' It stays on this computer: to use it on the website too, add it there as well.' : ''}</p>
                  <form
                    className="ps-ok-paste"
                    onSubmit={(e) => {
                      e.preventDefault()
                      if (key.trim() && !busy) void go(true)
                    }}
                  >
                    <label htmlFor="ok-key">Your {KEY_NAMES[provider]} key</label>
                    <input id="ok-key" className="input mono" type="password" autoComplete="off" spellCheck={false} placeholder={PLACEHOLDER[provider]} value={key} disabled={busy} onChange={(e) => setKey(e.target.value)} />
                    <button className="btn primary" type="submit" disabled={!key.trim() || busy}>
                      {busy ? <Spinner size={13} /> : <KeyRound size={14} />} Save and check
                    </button>
                    {option?.hasKey && !key && (
                      <button className="btn" type="button" disabled={busy} onClick={() => void go(false)}>
                        Check the saved key
                      </button>
                    )}
                  </form>
                  {problem && <div className="ps-alert" role="alert">{problem}</div>}
                </div>
              </li>
            </ol>
          </>
        )}
      </section>

      {rows && (
        <section className="card ps-ok-sec" aria-labelledby="ok-result">
          <h2 id="ok-result">{!done ? 'Trying your key' : stops ? 'Your key is saved, with something to know' : 'Your key works'}</h2>
          <CheckList provider={provider} rows={rows} />
          <div role="status">
            {done && (
              <>
                <p>{stops ?? 'Everything you use works with it.'}</p>
                <p>{starts}</p>
              </>
            )}
          </div>
          {done && (
            <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
              {geminiToo && (
                <button type="button" className="btn" onClick={() => choose('gemini')}>
                  <KeyRound size={14} /> Add a Google Gemini key as well
                </button>
              )}
              <Link className="btn ghost" to="/settings#ai">Settings → AI</Link>
            </div>
          )}
        </section>
      )}
    </div>
  )
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
/** "Video scripts" inside a sentence; "AI pictures" keeps its capitals. */
const lower = (s: string) => (s.startsWith('AI ') ? s : s.charAt(0).toLowerCase() + s.slice(1))
