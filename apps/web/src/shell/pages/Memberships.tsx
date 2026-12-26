// Operator → Memberships: who is on a free trial and who waits for a place (roadmap step 40), what the membership
// website has said to this server and what it was answered (40c), and the spaces whose membership ended (step 29,
// EndedSpaces.tsx).
import { websiteCallLine, type MembershipsView, type TrialRow, type WebsiteCall } from '@producer/core'
import { AlertTriangle, Check, Hourglass, Play, Plug } from 'lucide-react'
import { useEffect, useState } from 'react'
import { opsApi } from '../../lib/opsApi'
import { toast, toastError } from '../../lib/toast'
import { ConfirmDialog, EmptyState, Spinner } from '../ui'
import { relativeTime } from '../util'
import { EndedSpaces, day } from './EndedSpaces'
import './memberships.css'

const money = (n: number) => `$${n.toFixed(2)}`

function Trials({ v, onStart }: { v: MembershipsView['trials']; onStart: (t: TrialRow) => void }) {
  const line = !v.places
    ? `${v.taken} running. There is no limit on how many run at once.`
    : `${v.taken} of ${v.places} places taken${v.waiting ? `, ${v.waiting} waiting` : ''}. The next person to sign up ${v.taken >= v.places ? 'gets their space, and their AI and 14 days wait for a place' : 'starts straight away'}.`
  return (
    <section aria-label="Free trials">
      <h2 className="ps-mem-h">Free trials</h2>
      <p className="muted">{line}</p>
      {v.trials.length ? (
        <div className="ps-table-wrap">
          <table className="ps-table ps-mem-trials" aria-label="Free trials">
            <thead>
              <tr>
                <th scope="col">Space</th>
                <th scope="col">Plan</th>
                <th scope="col">Owners</th>
                <th scope="col">Trial</th>
                <th scope="col">AI used</th>
                <th scope="col" aria-label="Start" />
              </tr>
            </thead>
            <tbody>
              {v.trials.map((t) => (
                <tr key={t.workspaceId}>
                  <td>{t.name}</td>
                  <td>{t.plan}</td>
                  <td>{t.owners.join(', ') || t.email || '–'}</td>
                  <td>{t.waitingSince ? `Waiting since ${day(t.waitingSince)}` : `${day(t.startedAt!)} to ${day(t.endsAt!)}`}</td>
                  <td>{t.waitingSince ? '–' : t.limitUsd > 0 ? `${money(t.usedUsd)} of ${money(t.limitUsd)}` : money(t.usedUsd)}</td>
                  <td>
                    {t.waitingSince && (
                      <button className="btn sm" onClick={() => onStart(t)} aria-label={`Start the trial of “${t.name}” now`}>
                        <Play size={13} /> Start now…
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState icon={<Hourglass size={20} />} title="Nobody on a free trial" body="A trial shows here as soon as the website signs someone up." />
      )}
    </section>
  )
}

function Calls({ connected, calls }: { connected: boolean; calls: WebsiteCall[] }) {
  const good = calls.find((c) => c.ok)
  return (
    <section aria-label="What the website has said">
      <h2 className="ps-mem-h">What the website has said</h2>
      {!connected ? (
        <div className="ps-alert" role="alert">
          This server takes no calls from the website: PROVISION_SECRET isn’t set on Railway, or it is shorter than 32 characters.
        </div>
      ) : (
        <p className="muted">
          {good
            ? `The website last got through ${relativeTime(good.at)}.`
            : 'The website hasn’t got through in the last 30 days. In WordPress: Settings → MeYouSocial Accounts → Connections → Producer Studio, paste the secret and press “Save and test the connection”. The test shows here.'}
        </p>
      )}
      {calls.length > 0 && (
        <ul className="ps-mem-calls">
          {calls.map((c) => {
            const l = websiteCallLine(c)
            return (
              <li key={c.id} className={c.ok ? undefined : 'bad'}>
                {c.ok ? <Check size={15} aria-hidden="true" /> : <AlertTriangle size={15} aria-hidden="true" />}
                <div>
                  <strong>{l.text}</strong>
                  {l.fix && <span>{l.fix}</span>}
                  <span className="muted">
                    {relativeTime(c.at)}
                    {c.times > 1 ? ` · ${c.times} times` : ''}
                    {c.externalId ? ` · membership ${c.externalId}` : ''}
                    {!c.ok ? ` · answered ${c.status}` : ''}
                  </span>
                </div>
              </li>
            )
          })}
        </ul>
      )}
      {connected && !calls.length && <EmptyState icon={<Plug size={20} />} title="No calls yet" body="Each test, sign-up and change the website sends shows here, and every one that was refused, with why." />}
    </section>
  )
}

export function Memberships() {
  const [data, setData] = useState<MembershipsView>()
  const [error, setError] = useState<string>()
  const [asking, setAsking] = useState<TrialRow>()
  const [busy, setBusy] = useState(false)
  const load = () => opsApi.memberships().then(setData, (e) => setError(e instanceof Error ? e.message : String(e)))
  useEffect(() => void load(), [])

  async function start() {
    if (!asking) return
    setBusy(true)
    try {
      setData(await opsApi.startTrial(asking.workspaceId))
      toast(`The trial of “${asking.name}” has started`)
      setAsking(undefined)
    } catch (e) {
      toastError(e)
    } finally {
      setBusy(false)
    }
  }

  if (error) return <div className="ps-alert" role="alert">{error}</div>
  if (!data) return <Spinner size={18} />
  return (
    <>
      <Trials v={data.trials} onStart={setAsking} />
      <Calls connected={data.connected} calls={data.calls} />
      <EndedSpaces data={data} onChanged={load} />
      {asking && (
        <ConfirmDialog
          title={`Start the trial of “${asking.name}” now?`}
          body={`Its 14 days begin and it can use ${asking.limitUsd > 0 ? `up to ${money(asking.limitUsd)} of` : ''} the server’s AI, though every place is taken. Its owner gets an email.`}
          confirmLabel="Start the trial"
          busy={busy}
          onConfirm={() => void start()}
          onClose={() => setAsking(undefined)}
        />
      )}
    </>
  )
}
