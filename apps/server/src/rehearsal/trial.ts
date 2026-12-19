// The rehearsal's trial member (roadmap step 31e): each night, the path a new member takes from the website, walked
// as they walk it, so a break in it shows the next morning.
//   1. signed up as the website signs a free trial up (a signed POST /api/provision/signup with status "trialing"),
//      the same account and space every night (REHEARSAL_TRIAL_ID); its trial begun again, so it is always day one
//   2. signed in with the one-time link the website sends its member to
//   3. Home: the trial's line (14 days and all of its AI left), the four ways in and the sample recording offered
//   4. the sample recording added, ready, and a minute long; asking again gives the same one
//   5. Usage: the server's AI on for the trial
//   6. tidied: the sample recording deleted through the Library's own delete, signed out
// No AI is used. Its address is ".invalid", so no notice can be mailed to it.
import { and, eq } from 'drizzle-orm'
import { REHEARSAL_TRIAL_EMAIL, REHEARSAL_TRIAL_ID } from './ids'
import { trialLine, type AssetRecord, type OnboardingState, type RehearsalCheck, type UsageSummary, type Workspace } from '@producer/core'
import { ctx } from '../context'
import { workspacePlans } from '../db/schema'
import { forgetPlan, signedHeaders } from '../services/membership'
import { appRequest } from './space'

const SAMPLE_SECONDS = 61.5
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** The answer as JSON, or the route's own words thrown. */
async function json<T>(res: Response, what: string): Promise<T> {
  const text = await res.text()
  const parsed = text ? (JSON.parse(text) as unknown) : undefined
  if (!res.ok) throw new Error(`${what}: ${(parsed as { error?: string } | undefined)?.error ?? `answered ${res.status}`}`)
  return parsed as T
}

/** What the website would send: signed with PROVISION_SECRET. */
async function asWebsite<T>(path: string, body: unknown, what: string): Promise<T> {
  const raw = JSON.stringify(body)
  return json<T>(await appRequest(path, { method: 'POST', headers: { 'content-type': 'application/json', ...signedHeaders(ctx().config.provisionSecret!, raw) }, body: raw }), what)
}

export async function walkTrial(stopped: () => void = () => undefined): Promise<RehearsalCheck[]> {
  const checks: RehearsalCheck[] = []
  // 1. the website's sign-up of a free trial
  const signup = await asWebsite<{ workspace: { id: string; created: boolean }; membership: { status: string }; signIn: { url: string } | null }>(
    '/api/provision/signup',
    { externalId: REHEARSAL_TRIAL_ID, email: REHEARSAL_TRIAL_EMAIL, name: 'Trial member (rehearsal)', plan: 'member', status: 'trialing', workspaceName: 'Trial member (rehearsal)' },
    'The website’s sign-up',
  )
  const ws = signup.workspace.id
  checks.push({ what: 'Signed up as the website signs up a free trial', ok: signup.membership.status === 'trialing', detail: signup.workspace.created ? 'a new account and space' : 'the same account and space as before' })
  // the trial begun again: a kept member is always on day one (the website would start a new one the same way)
  await ctx().db.update(workspacePlans).set({ status: 'trialing', trialStartedAt: Date.now(), endedAt: null, updatedAt: Date.now() }).where(and(eq(workspacePlans.workspaceId, ws), eq(workspacePlans.externalId, REHEARSAL_TRIAL_ID)))
  forgetPlan(ws)

  // 2. the one-time link, as the member's browser opens it
  const token = signup.signIn?.url.match(/\/link\/([^/?#]+)/)?.[1]
  if (!token) throw new Error('The sign-up gave no sign-in link')
  const signedIn = await appRequest('/api/auth/link', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token }) })
  const cookie = signedIn.headers.get('set-cookie')?.match(/ps_session=([^;]+)/)?.[1]
  await json(signedIn, 'The sign-in link')
  checks.push({ what: 'Signed in with the website’s one-time link', ok: !!cookie })
  if (!cookie) return checks
  const as = (method: string, path: string, body?: unknown) =>
    appRequest(path, { method, headers: { cookie: `ps_session=${cookie}`, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) })

  let sample: string | undefined
  try {
    // 3. Home
    const spaces = await json<Workspace[]>(await as('GET', '/api/workspaces'), 'The list of spaces')
    const space = spaces.find((w) => w.id === ws)
    const line = space?.trial ? trialLine(space.trial) : undefined
    checks.push({ what: 'Home shows the trial: 14 days and all of its AI left', ok: !!line && line.stage === 'on' && /14 days/.test(line.text) && (space!.trial!.limitUsd === 0 || line.text.includes(`$${space!.trial!.limitUsd.toFixed(2)}`)), detail: line?.text ?? 'no trial on the space' })
    const home = await json<OnboardingState>(await as('GET', `/api/workspaces/${ws}/onboarding`), 'Home’s first steps')
    checks.push({ what: 'Home offers the four ways in, with the sample recording', ok: !home.steps.video && !!home.sampleRecording, detail: home.sampleRecording ? undefined : 'no sample recording on this server' })

    // 4. the sample recording
    stopped()
    const t0 = Date.now()
    const added = await json<AssetRecord>(await as('POST', `/api/workspaces/${ws}/onboarding/sample-recording`, {}), 'Adding the sample recording')
    sample = added.asset.id
    let a: AssetRecord = added
    while (a.status !== 'ready' && a.status !== 'error') {
      if (Date.now() - t0 > 10 * 60_000) throw new Error('The sample recording was still processing after 10 minutes')
      await sleep(2000)
      stopped()
      a = await json<AssetRecord>(await as('GET', `/api/assets/${sample}`), 'The sample recording')
    }
    const d = a.asset.duration ?? 0
    checks.push({ what: 'The sample recording is ready', ok: a.status === 'ready', detail: a.status === 'ready' ? `in ${Math.round((Date.now() - t0) / 1000)} s` : a.error })
    checks.push({ what: 'It is a minute long', ok: Math.abs(d - SAMPLE_SECONDS) <= 0.5, detail: `${d.toFixed(1)} s` })
    const again = await json<AssetRecord>(await as('POST', `/api/workspaces/${ws}/onboarding/sample-recording`, {}), 'Asking for the sample again')
    checks.push({ what: 'Asking again gives the same one', ok: again.asset.id === sample })

    // 5. the server's AI, on for the trial
    const usage = await json<UsageSummary>(await as('GET', `/api/usage?workspaceId=${ws}&days=1`), 'Usage')
    const ai = usage.builtinAi
    checks.push({ what: 'The server’s AI is on for the trial', ok: ai.enabled && !ai.held && !!ai.trial, detail: ai.held ?? ai.whyNot })
  } finally {
    // 6. tidied, through the Library's own delete; signed out
    if (sample) {
      await as('DELETE', `/api/assets/${sample}`).catch(() => undefined)
      await as('POST', '/api/assets/trash/empty', { workspaceId: ws, ids: [sample] }).catch(() => undefined)
    }
    await as('POST', '/api/auth/logout', {}).catch(() => undefined)
  }
  return checks
}
