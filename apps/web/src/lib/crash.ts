// When a page breaks, tell our own server what broke and where in the code (roadmap step 20b). What may be said is
// decided in core/crash.ts. Each fault once per page load, five at most, and a report that can't be sent is dropped.
import { type CrashWhere, crashReport } from '@producer/core'

const MOST = 5
let sent = new Set<string>()
let seen = new WeakSet<object>()
let live = import.meta.env.PROD

/** The file this page was started from, which names the version. */
export function appBuild(): string {
  const src = document.querySelector<HTMLScriptElement>('script[type="module"][src*="/assets/"]')?.src ?? ''
  return src.split('/').pop()?.split('?')[0] ?? ''
}

export function reportCrash(error: unknown, where: CrashWhere): void {
  if (!live) return
  try {
    // a fault a page caught can come by the window as well
    if (error && typeof error === 'object') {
      if (seen.has(error)) return
      seen.add(error)
    }
    const r = crashReport({ error, where, path: window.location.pathname, build: appBuild(), userAgent: navigator.userAgent })
    if (!r) return
    const key = JSON.stringify([r.name, r.message, r.frames[0]])
    if (sent.has(key) || sent.size >= MOST) return
    sent.add(key)
    // `keepalive`: it is sent even when the person reloads at once, as the message on screen suggests
    void fetch('/api/crashes', { method: 'POST', credentials: 'include', keepalive: true, headers: { 'content-type': 'application/json' }, body: JSON.stringify(r) }).catch(() => undefined)
  } catch {
    /* a report must never be a second fault */
  }
}

/** What no page catches: a button whose work failed unseen. */
export function watchForCrashes(): () => void {
  const error = (e: ErrorEvent) => reportCrash(e.error, 'background')
  const rejection = (e: PromiseRejectionEvent) => reportCrash(e.reason, 'background')
  window.addEventListener('error', error)
  window.addEventListener('unhandledrejection', rejection)
  return () => {
    window.removeEventListener('error', error)
    window.removeEventListener('unhandledrejection', rejection)
  }
}

/** For tests: reports on or off (they are only sent from a built app), starting afresh. */
export function resetCrashReports(on: boolean): void {
  live = on
  sent = new Set()
  seen = new WeakSet()
}
