// The nightly rehearsal's own space and account (roadmap step 26), and how it calls the server: through the same
// routes the website calls, signed in as its account, so every job is started exactly as a person starts it.
import crypto from 'node:crypto'
import { and, eq, inArray } from 'drizzle-orm'
import { ctx } from '../context'
import { memberships, sessions, users, workspaces } from '../db/schema'
import { randomToken, sha256 } from '../ids'
import { setBuiltinAi } from '../services/metering'
import { UNSET_PASSWORD_PREFIX } from '../services/membership'
import type { createApp } from '../app'

import { REHEARSAL_SPACE, REHEARSAL_USER } from './ids'
export { REHEARSAL_SPACE, REHEARSAL_USER, isRehearsalSpace } from './ids'
/** An address that can't receive mail (".invalid" is reserved): nobody can sign in as it or reset it. */
const EMAIL = 'nightly-rehearsal@producer.invalid'


/**
 * The account and the space, made the first time, with the server's own AI switched on for it (its AI has its own
 * monthly limit). The operators are owners of it too, so they can open what each night made.
 */
export async function ensureRehearsalSpace(): Promise<{ userId: string; workspaceId: string }> {
  const db = ctx().db
  const now = Date.now()
  await db
    .insert(users)
    .values({
      id: REHEARSAL_USER,
      email: EMAIL,
      name: 'Nightly rehearsal',
      passwordHash: `${UNSET_PASSWORD_PREFIX}${crypto.randomBytes(24).toString('base64url')}`,
      avatarColor: '#7c5cff',
      emailVerifiedAt: now,
      createdAt: now,
    })
    .onConflictDoNothing()
  await db.insert(workspaces).values({ id: REHEARSAL_SPACE, name: 'Nightly rehearsal', personal: false, createdBy: REHEARSAL_USER, createdAt: now }).onConflictDoNothing()
  const operators = ctx().config.operatorEmails.length
    ? await db.select({ id: users.id }).from(users).where(inArray(users.email, ctx().config.operatorEmails))
    : []
  for (const userId of [REHEARSAL_USER, ...operators.map((o) => o.id)]) {
    const [m] = await db
      .select({ role: memberships.role })
      .from(memberships)
      .where(and(eq(memberships.workspaceId, REHEARSAL_SPACE), eq(memberships.userId, userId)))
      .limit(1)
    if (!m) await db.insert(memberships).values({ workspaceId: REHEARSAL_SPACE, userId, role: 'owner', createdAt: now }).onConflictDoNothing()
  }
  await setBuiltinAi(REHEARSAL_SPACE, true, REHEARSAL_USER)
  return { userId: REHEARSAL_USER, workspaceId: REHEARSAL_SPACE }
}

/** What a route said when it refused (its own words), for the night's line. */
export class RouteError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

type App = ReturnType<typeof createApp>
let app: App | undefined
async function theApp(): Promise<App> {
  if (!app) app = (await import('../app')).createApp()
  return app
}

/** A request to the server's own routes, as from outside (the trial member's walk, trial.ts). */
export async function appRequest(path: string, init: RequestInit): Promise<Response> {
  return (await theApp()).request(path, init)
}

/** Signed in as the rehearsal's account for one night: a session row like any sign-in's, removed at the end. */
export class Caller {
  private constructor(private readonly token: string) {}

  static async open(userId = REHEARSAL_USER, hours = 8): Promise<Caller> {
    const token = randomToken(32)
    const now = Date.now()
    await ctx().db.insert(sessions).values({ id: sha256(token), userId, createdAt: now, expiresAt: now + hours * 3600_000, userAgent: 'Producer nightly rehearsal' })
    return new Caller(token)
  }

  async close() {
    await ctx().db.delete(sessions).where(eq(sessions.id, sha256(this.token)))
  }

  /** A request as the website makes it; a body that is bytes is sent as it is, anything else as JSON. */
  async req(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Response> {
    const h: Record<string, string> = { cookie: `ps_session=${this.token}`, ...headers }
    let b: BodyInit | undefined
    if (body instanceof Uint8Array) b = body as unknown as BodyInit
    else if (body !== undefined) {
      h['content-type'] = 'application/json'
      b = JSON.stringify(body)
    }
    return (await theApp()).request(path, { method, headers: h, body: b })
  }

  /** The answer as JSON; a refusal throws with the route's own message. */
  async json<T>(method: string, path: string, body?: unknown): Promise<T> {
    const r = await this.req(method, path, body)
    const text = await r.text()
    const parsed = text ? (JSON.parse(text) as unknown) : undefined
    if (!r.ok) {
      const msg = (parsed as { error?: string } | undefined)?.error ?? `${method} ${path} answered ${r.status}`
      throw new RouteError(r.status, msg)
    }
    return parsed as T
  }
}
