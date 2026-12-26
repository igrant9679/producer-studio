// Hono application: middleware, routes, JSON errors, SPA static serving.
import fs from 'node:fs'
import path from 'node:path'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { eq } from 'drizzle-orm'
import { type AppEnv, sessionMiddleware } from './auth'
import { ctx } from './context'
import { assets, jobs, projects } from './db/schema'
import { assetRecord, jobDto } from './dto'
import { HttpError } from './http'
import { idempotency } from './idempotency'
import { log } from './log'
import { countRequest, metricsRoute } from './metrics'
import { openApiFor } from './openapi'
import { requestId, requestIdOf, serverErrorMessage } from './request-id'
import { healthRoutes } from './routes/health'
import { spaceAuditRoutes } from './routes/audit'
import { crashRoutes } from './routes/crashes'
import { problemRoutes } from './routes/problems'
import { operatorRoutes } from './routes/operator'
import { aiRoutes } from './routes/ai'
import { voiceRoutes } from './routes/voice'
import { musicRoutes } from './routes/music'
import { clipRoutes } from './routes/clips'
import { aiSettingsRoutes } from './routes/ai-settings'
import { assetRoutes, mediaRoutes, uploadRoutes } from './routes/assets'
import { sceneRoutes } from './routes/scenes'
import { smartRoutes, smartToolsRoutes } from './routes/smart'
import { smoothRoutes } from './routes/smooth'
import { provisionRoutes } from './routes/provision'
import { authRoutes } from './routes/auth'
import { accountRoutes } from './routes/account'
import { demoRoutes } from './routes/demos'
import { eventRoutes, jobRoutes } from './routes/jobs'
import { preferenceRoutes } from './routes/preferences'
import { projectRoutes } from './routes/projects'
import { versionRoutes } from './routes/versions'
import { exportRoutes, projectExportRoutes, shareRoutes, workspaceShareRoutes } from './routes/share'
import { publisherRoutes } from './routes/publisher'
import { agentRoutes } from './routes/agents'
import { mcpRoutes } from './routes/mcp'
import { connectRoutes } from './routes/connect'
import { oauthRoutes, wellKnownRoutes } from './routes/oauth'
import { searchRoutes, spaceExportRoutes } from './routes/library'
import { activityRoutes, commentRoutes, projectCollabRoutes } from './routes/collab'
import { deviceRoutes, syncRoutes, systemRoutes } from './routes/sync'
import { toolRoutes } from './routes/tools'
import { brandRoutes } from './routes/brand'
import { onboardingRoutes } from './routes/onboarding'
import { voiceStudioRoutes } from './routes/voiceStudio'
import { recipeRoutes } from './routes/recipes'
import { nameRoutes } from './routes/names'
import { pictureTemplateRoutes } from './routes/pictureTemplates'
import { ruleRoutes } from './routes/rules'
import { spaceGraphicRoutes } from './routes/spaceGraphics'
import { producerRoutes } from './routes/producer'
import { templateRoutes } from './routes/templates'
import { usageRoutes } from './routes/usage'
import { websiteRoutes } from './routes/website'
import { cutawayRoutes } from './routes/cutaways'
import { footageRoutes } from './routes/footage'
import { recordRoutes } from './routes/record'
import { captionRoutes } from './routes/captions'
import { inviteRoutes, workspaceRoutes } from './routes/workspaces'
import { desktopGuard, desktopRoutes } from './desktop'
import { withActor } from './services/metering'
import { presenceOf } from './services/presence'
import { bodyLimitFor, cloudHeaders } from './security'
import { serveStatic } from './static'
import { aiAppsPage } from './routes/aiApps'
import { AI_APPS_PATH } from '@producer/core'

/** Postgres/PGlite unique_violation (23505), possibly wrapped by Drizzle as the error's `cause`. */
function isUniqueViolation(err: unknown): boolean {
  for (let e = err as { code?: unknown; cause?: unknown } | undefined, depth = 0; e && depth < 4; e = e.cause as typeof e, depth++) {
    if (e.code === '23505') return true
  }
  return false
}

export function createApp() {
  const app = new Hono<AppEnv>()

  // a request id first (P-7): every log line below carries it, and so does every error body
  app.use('*', requestId)
  // request log
  app.use('*', async (c, next) => {
    const t0 = performance.now()
    await next()
    const p = c.req.path
    if (p.startsWith('/api/') && !p.startsWith('/api/health') && p !== '/api/metrics' && !p.startsWith('/api/events')) {
      const ms = Math.round(performance.now() - t0)
      log.info('http', { method: c.req.method, path: p, status: c.res.status, ms })
      countRequest(c.res.status)
    }
  })

  // desktop: Host allow-list, loopback peers, CSP — before any route (health and the SPA included)
  if (ctx().config.mode === 'desktop') app.use('*', desktopGuard)
  else app.use('*', cloudHeaders)

  app.onError((err, c) => {
    // every error answer names the request, so a person can quote it and an operator can find its log lines
    const ref = { requestId: requestIdOf(c) }
    if (err instanceof HttpError) {
      if (err.status >= 500) log.warn('request failed', { path: c.req.path, status: err.status, error: err.message })
      return c.json({ error: err.message, code: err.code, ...(err.details !== undefined ? { details: err.details } : {}), ...ref }, err.status as 400)
    }
    const status = (err as { status?: number }).status
    if (status === 413) return c.json({ error: 'Request body too large', code: 'quota', ...ref }, 413)
    // two identical requests at once (a double click, a retry): the second hits a unique key, which is a conflict
    if (isUniqueViolation(err)) return c.json({ error: 'This already exists. Refresh and try again.', code: 'conflict', ...ref }, 409)
    log.error('unhandled error', { path: c.req.path, err })
    return c.json({ error: serverErrorMessage(ref.requestId), code: 'server', ...ref }, 500)
  })

  // health (liveness, readiness, the platform's check) and metrics: before sign-in, so their bearer token isn't read
  // as a device token
  app.route('/api/health', healthRoutes())
  app.get('/api/metrics', metricsRoute)
  // P-24: the API described from its routes and their zod request schemas
  app.get('/api/openapi.json', async (c) => c.json(await openApiFor(app)))

  // every request body is capped before anything reads it (sign-in included); the upload stream has its own cap
  app.use('/api/*', async (c, next) => {
    const max = bodyLimitFor(c.req.method, c.req.path)
    if (max === null) return next()
    return bodyLimit({ maxSize: max, onError: (x) => x.json({ error: 'Request body too large', code: 'quota', requestId: requestIdOf(x) }, 413) })(c, next)
  })
  // a membership website's signed server-to-server calls: before sign-in (a signature, not a session or device token)
  app.route('/api/provision', provisionRoutes)
  // an AI app's calls (MCP): an agent key, not a session or device token
  app.route('/api/mcp', mcpRoutes)
  // …and how an app signs a person in instead of using a key (roadmap step 13c)
  app.route('/.well-known', wellKnownRoutes)
  app.route('/api/oauth', oauthRoutes)
  app.use('/api/*', sessionMiddleware)
  // usage (AI tokens) inside the request is charged to the signed-in person
  app.use('/api/*', (c, next) => withActor(c.get('user')?.id, next))
  app.use('/api/*', idempotency)

  // desktop-only routes first: they shadow signup and (while linked) workspace creation
  if (ctx().config.mode === 'desktop') app.route('/api', desktopRoutes)
  app.route('/api/auth', authRoutes)
  app.route('/api/account', accountRoutes)
  app.route('/api/demos', demoRoutes)
  app.route('/api/me', preferenceRoutes)
  app.route('/api/workspaces', workspaceShareRoutes)
  app.route('/api/workspaces', activityRoutes)
  app.route('/api/workspaces', spaceAuditRoutes)
  app.route('/api/workspaces', brandRoutes)
  app.route('/api/workspaces', onboardingRoutes)
  app.route('/api/workspaces', voiceStudioRoutes)
  app.route('/api/workspaces', ruleRoutes)
  app.route('/api/workspaces', nameRoutes)
  app.route('/api/workspaces', pictureTemplateRoutes)
  app.route('/api/workspaces', recipeRoutes)
  app.route('/api/workspaces', spaceGraphicRoutes)
  app.route('/api/workspaces', workspaceRoutes)
  app.route('/api/invites', inviteRoutes)
  app.route('/api/projects', projectExportRoutes)
  app.route('/api/projects', versionRoutes)
  app.route('/api/projects', projectCollabRoutes)
  app.route('/api/comments', commentRoutes)
  app.route('/api/projects', projectRoutes)
  app.route('/api/uploads', uploadRoutes)
  app.route('/api/assets', sceneRoutes)
  app.route('/api/assets', smartRoutes)
  app.route('/api/smart-tools', smartToolsRoutes)
  app.route('/api/assets', smoothRoutes)
  app.route('/api/assets', assetRoutes)
  app.route('/api/media', mediaRoutes)
  app.route('/api/website', websiteRoutes)
  app.route('/api/cutaways', cutawayRoutes)
  app.route('/api/footage', footageRoutes)
  app.route('/api/record', recordRoutes)
  app.route('/api/captions', captionRoutes)
  app.route('/api/jobs', jobRoutes)
  app.route('/api/usage', usageRoutes)
  app.route('/api/events', eventRoutes)
  app.route('/api/ai', aiSettingsRoutes)
  app.route('/api/ai', producerRoutes)
  app.route('/api/ai', aiRoutes)
  app.route('/api/voice', voiceRoutes)
  app.route('/api/music', musicRoutes)
  app.route('/api/clips', clipRoutes)
  app.route('/api/exports', spaceExportRoutes)
  app.route('/api/exports', exportRoutes)
  app.route('/api/publisher', publisherRoutes)
  app.route('/api/agents/connect', connectRoutes)
  app.route('/api/agents', agentRoutes)
  app.route('/api/search', searchRoutes)
  app.route('/api/share', shareRoutes)
  app.route('/api/templates', templateRoutes)
  app.route('/api/system', systemRoutes)
  app.route('/api/devices', deviceRoutes)
  app.route('/api/sync', syncRoutes)
  app.route('/api/tools', toolRoutes)
  app.route('/api/operator', operatorRoutes)
  app.route('/api/crashes', crashRoutes)
  app.route('/api/problems', problemRoutes)

  app.all('/api/*', (c) => c.json({ error: `No route for ${c.req.method} ${c.req.path}`, code: 'not_found', requestId: requestIdOf(c) }, 404))

  // the public page AI apps' directories link to
  app.get(AI_APPS_PATH, aiAppsPage)

  // SPA (production build) with index.html fallback for client routes (/edit/:id, /r/:token, ...)
  app.get('*', async (c) => {
    const dist = ctx().config.webDist
    const index = path.join(dist, 'index.html')
    if (!fs.existsSync(index)) return c.text('Producer Studio API is running. Build the web app (npm run build -w @producer/web) to serve the UI here.', 200)
    let rel: string
    try {
      rel = decodeURIComponent(c.req.path).replace(/^\/+/, '')
    } catch {
      return c.text('Bad request', 400)
    }
    const root = path.resolve(dist)
    let file = path.resolve(root, rel)
    const inside = path.relative(root, file)
    const contained = Boolean(inside) && !inside.startsWith('..') && !path.isAbsolute(inside)
    // source maps stay on the build machine: they hold the app's full source
    if (path.extname(file) === '.map') return c.text('Not found', 404)
    if (!contained || !rel || !fs.existsSync(file) || !fs.statSync(file).isFile()) file = index
    return serveStatic(file, index, c.req.header('accept-encoding'))
  })

  // Cross-process event rehydration (NOTIFY carries references only).
  ctx().bus.setLoader(async (event, id) => {
    const db = ctx().db
    if (event === 'job') {
      const j = (await db.select().from(jobs).where(eq(jobs.id, id)).limit(1))[0]
      return j ? { workspaceId: j.workspaceId, data: jobDto(j) } : null
    }
    if (event === 'asset') {
      const a = (await db.select().from(assets).where(eq(assets.id, id)).limit(1))[0]
      return a ? { workspaceId: a.workspaceId, data: assetRecord(a, { light: true }) } : null
    }
    if (event === 'presence') {
      const ws = (await db.select({ ws: projects.workspaceId }).from(projects).where(eq(projects.id, id)).limit(1))[0]
      return ws ? { workspaceId: ws.ws, data: await presenceOf(id) } : null
    }
    const p = (await db.select({ id: projects.id, ws: projects.workspaceId, version: projects.version }).from(projects).where(eq(projects.id, id)).limit(1))[0]
    return p ? { workspaceId: p.ws, data: { id: p.id, version: p.version } } : null
  })

  return app
}
