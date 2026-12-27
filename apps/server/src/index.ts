// Producer Studio server entry: API (Hono) and/or job worker, per ROLE=all|api|worker.
import { serve } from '@hono/node-server'
import { createApp } from './app'
import { takeDesktopSecrets } from './child-env'
import { loadConfig } from './config'
import { initCtx } from './context'
import { registerHandlers } from './jobs/handlers'
import { startWorker, stopWorker } from './jobs/worker'
import { log } from './log'
import { tts } from './ai/tts'
import { startStorageMonitor, stopStorageMonitor } from './services/storage-health'
import { startLooking, stopLooking } from './services/footage-index'

// first, before anything can spawn a child: the desktop secrets live in memory only, never in our environment
takeDesktopSecrets()
const config = loadConfig()
const c = await initCtx(config)
registerHandlers()
const desktop = config.mode === 'desktop' ? await import('./desktop') : undefined
if (desktop) await desktop.initDesktop()

let server: ReturnType<typeof serve> | undefined
if (config.role === 'all' || config.role === 'api') {
  const app = createApp()
  // desktop: loopback only, never the LAN
  const hostname = config.mode === 'desktop' ? '127.0.0.1' : (process.env.HOST ?? '0.0.0.0')
  server = serve({ fetch: app.fetch, port: config.port, hostname }, (info) => {
    log.info('listening', { port: info.port, host: hostname, mode: config.mode, role: config.role, db: c.database.driver, storage: c.storage.kind, production: config.production })
  })
  // desktop: live dictation WebSocket → VoiceStudio
  if (desktop) desktop.attachUpgrades(server as unknown as import('node:http').Server, config.port)
  // A request must arrive in full within this time (slow-body clients can't hold connections open forever). With
  // S3, uploads go straight to the bucket and the largest body here is a project save; with local storage the
  // upload itself comes through this server, so there's no cap. Responses (SSE, media) aren't affected.
  const s = server as unknown as { requestTimeout?: number; headersTimeout?: number }
  s.requestTimeout = config.s3 ? 10 * 60_000 : 0
  s.headersTimeout = 120_000
} else {
  // worker-only services still expose health (with the worker's own state: a stuck worker answers 503) and metrics
  const { Hono } = await import('hono')
  const { healthRoutes } = await import('./routes/health')
  const { metricsRoute } = await import('./metrics')
  const h = new Hono()
  h.route('/api/health', healthRoutes())
  h.get('/api/metrics', metricsRoute)
  server = serve({ fetch: h.fetch, port: config.port })
}
if (config.role === 'all' || config.role === 'worker') {
  // a rehearsal a restart cut short says so, and its jobs left in the queue go before the worker claims them
  await (await import('./rehearsal')).recoverRehearsal().catch((err) => log.warn('rehearsal recovery failed', { err }))
  // and so do the jobs of a demo video that was being made
  await (await import('./demos')).recoverDemos().catch((err) => log.warn('demo recovery failed', { err }))
  await (await import('./scoring')).recoverScoring().catch((err) => log.warn('scoring recovery failed', { err }))
  startWorker({ concurrency: config.workerConcurrency })
  // WORKER_STUCK_EXIT_MINUTES: a worker stuck that long exits so the platform restarts it
  ;(await import('./routes/health')).startWorkerWatchdog()
  // a fresh server fetches the voice model now, not during someone's first voiceover
  void tts.prepare()
  // what each clip's pictures show, for search: looked at behind everything else (nothing to do without its model)
  startLooking()
}
// cloud only: a desktop's local disk needs no watching, and its cloud media has its own error paths
if (config.mode === 'cloud') startStorageMonitor()
// cloud only: the music library's tracks are composed in the background, so the first listen is instant (a desktop
// composes a track when it is first played, on its owner's machine, rather than spend its CPU at every start)
// the music library composed on the server's disk before 21 Nov 2026 (replaced by AI songs kept in storage)
if (config.mode === 'cloud' && (config.role === 'all' || config.role === 'api')) {
  const library = await import('./services/media-library')
  library.removeOldMusicLibrary()
  // the full-motion clips heard with their library songs (23 Nov 2026), a little after the server is up
  setTimeout(() => void library.scoreLibraryClips(), 20_000).unref?.()
}
if (desktop) await desktop.startDesktopServices()

let closing = false
async function shutdown(sig: string) {
  if (closing) return
  closing = true
  log.info('shutting down', { sig })
  // past this, exit anyway (the desktop app waits a little longer than this before it ends the process itself)
  setTimeout(() => process.exit(0), 10_000).unref()
  stopStorageMonitor()
  // desktop: VoiceStudio gets a bounded stop of its own, awaited before the database closes
  const desktopStopped = desktop?.stopDesktopServices()
  server?.close()
  // running jobs go back in the queue (not a failed attempt), then their processes are stopped
  await stopLooking().catch((err) => log.warn('stopping the footage look failed', { err }))
  await stopWorker().catch((err) => log.warn('stopping the worker failed', { err }))
  await desktopStopped?.catch((err) => log.warn('stopping desktop services failed', { err }))
  tts.stop()
  await c.database.close().catch(() => undefined)
  process.exit(0)
}
process.on('SIGINT', () => void shutdown('SIGINT'))
// desktop: the Electron main process holds our stdin; when it goes away (crash, kill), shut down too
if (process.env.DESKTOP_PARENT_STDIN === '1') {
  process.stdin.on('end', () => void shutdown('parent-exit'))
  process.stdin.on('close', () => void shutdown('parent-exit'))
  process.stdin.resume()
}
// desktop, hosted in an Electron utility process (packaged builds): the main process asks us to stop over the parent
// port (Electron ends a utility process whose parent has gone)
const parentPort = (process as unknown as { parentPort?: { on(event: 'message', fn: (e: { data: unknown }) => void): void } }).parentPort
if (process.env.DESKTOP_PARENT_PORT === '1' && parentPort) parentPort.on('message', (e) => (e.data as { type?: unknown } | null)?.type === 'stop' && void shutdown('parent-stop'))
process.on('SIGTERM', () => void shutdown('SIGTERM'))
process.on('unhandledRejection', (err) => log.error('unhandled rejection', { err }))
