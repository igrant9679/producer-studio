// Crash reports (roadmap step 20b): when a page breaks in somebody's browser, the app tells its own server what broke
// and where in our code, so it can be fixed. Routes:
//
// POST /api/crashes CrashReport                -> 204  (anyone, signed in or not; counted per person and per hour)
// GET  /api/operator/crashes                   -> CrashGroup[]  (operator; newest first)
// POST /api/operator/crashes/:id/fixed {fixed} -> CrashGroup    (operator; a fixed one comes back if the live version
//                                                                still crashes the same way)
//
// What a report may hold is decided here, by what is known to be safe and not by taking out what looks private: an
// error's message can quote somebody's text or a file name (a JSON error does, and so do our own), so a message goes only
// when it is one a browser makes about code. The rest says "message left out", and the place in the code says enough.
// The server runs the same functions over what it is sent.

/** A place in the app's built code: which file, line and column. Never a whole address. */
export interface CrashFrame {
  file: string
  line: number
  col: number
}

/** page: one page of the app broke; editor: the editor did; app: everything did; background: an action failed unseen. */
export type CrashWhere = 'page' | 'editor' | 'app' | 'background'

export interface CrashReport {
  where: CrashWhere
  /** The page's pattern, never its address: "/edit/…". */
  page: string
  /** "TypeError" */
  name: string
  message: string
  frames: CrashFrame[]
  /** The app's main built file, which names the version. */
  build: string
  /** "Chrome 141 on Windows" */
  browser: string
}

export interface CrashGroup {
  id: string
  name: string
  message: string
  /** Where in the code, when the server still had that version's map: "apps/web/src/editor/Canvas.tsx:428". */
  place?: string
  where: CrashWhere
  /** How many times, and how many signed-in people met it (signed-out visitors are only in `times`). */
  times: number
  people: number
  pages: string[]
  browsers: string[]
  firstAt: number
  lastAt: number
  /** Seen in the version that is live now. */
  current: boolean
  fixedAt?: number
  /** The way there, innermost first, as places in the code. */
  trail: string[]
}

export const CRASH_LIMITS = { frames: 8, pages: 6, browsers: 6, keptDays: 90, groups: 1000 } as const
export const MESSAGE_LEFT_OUT = 'message left out'

const ID = '[A-Za-z_$][\\w$]{0,60}'
/** A piece of code as a browser prints it: names, dots and empty calls, no quotes or spaces, so no text of anybody's. */
const CODE = `(?:\\(intermediate value\\)|${ID})(?:\\.${ID}|\\[${ID}\\]|\\(\\.\\.\\.\\)|\\(\\)|\\.?\\(intermediate value\\)){0,8}`
const API = "[A-Za-z][A-Za-z0-9]{0,40}"

/** Each: what a browser says about code → what is kept of it. The property names of `reading '…'` are dropped (a key can be somebody's file name). */
const SAFE: Array<[RegExp, (m: RegExpMatchArray) => string]> = [
  [/^Cannot (read|set) propert(?:y|ies) (?:'.*' )?of (undefined|null)(?:\s|$)/s, (m) => `Cannot ${m[1]} properties of ${m[2]}`],
  [new RegExp(`^(${CODE}) is not (a function|defined|iterable|a constructor|an object)(?: or its return value is not iterable)?\\.?$`), (m) => `${m[1]} is not ${m[2]}`],
  [new RegExp(`^(${CODE}) is (undefined|null)$`), (m) => `${m[1]} is ${m[2]}`],
  [new RegExp(`^can't access property .*, (${CODE}) is (undefined|null)$`, 's'), (m) => `${m[1]} is ${m[2]}`],
  [/^(undefined|null) is not (an object|a function)(?: \(.*\))?$/s, (m) => `${m[1]} is not ${m[2]}`],
  [new RegExp(`^Cannot access '(${ID})' before initialization$`), (m) => `Cannot access ${m[1]} before initialization`],
  [new RegExp(`^can't access lexical declaration '(${ID})' before initialization$`), (m) => `Cannot access ${m[1]} before initialization`],
  [/^Cannot destructure property .* as it is (undefined|null)\.?$/s, (m) => `Cannot destructure a property of ${m[1]}`],
  [/^Assignment to constant variable\.?$/, () => 'Assignment to constant variable'],
  [/^(Maximum call stack size exceeded|too much recursion)\.?$/, () => 'Maximum call stack size exceeded'],
  [/^(Invalid array length|Invalid time value|Invalid count value|Array buffer allocation failed|Invalid string length|out of memory)\b/i, (m) => m[1]],
  [new RegExp(`^Failed to execute '(${API})' on '(${API})'`), (m) => `Failed to execute ${m[1]} on ${m[2]}`],
  [/^Minified React error #(\d{1,4})\b/, (m) => `React error #${m[1]}`],
  [/^Rendered (more|fewer) hooks than\b/, (m) => `Rendered ${m[1]} hooks than before`],
  [/^Too many re-renders\b/, () => 'Too many re-renders'],
  [/^Converting circular structure to JSON\b/, () => 'Converting circular structure to JSON'],
  // the server sees messages this has already been over
  [/^Cannot destructure a property of (undefined|null)$/, (m) => m[0]],
  [new RegExp(`^Cannot access ${ID} before initialization$`), (m) => m[0]],
  [new RegExp(`^Failed to execute ${API} on ${API}$`), (m) => m[0]],
  [/^React error #\d{1,4}$/, (m) => m[0]],
]

/** The kinds a browser makes itself. A plain Error is somebody's own sentence, so of those only React's numbered ones are read. */
const ENGINE = /^(?:TypeError|ReferenceError|RangeError|InternalError|[A-Z][A-Za-z]*(?:Exception)|NotFoundError|InvalidStateError|IndexSizeError|HierarchyRequestError|DataCloneError|QuotaExceededError|SecurityError|NotSupportedError|InvalidAccessError)$/
const REACT = /^(?:Minified React error #|React error #|Rendered (?:more|fewer) hooks|Too many re-renders)/

/** What may be said of an error's message: what a browser says about code, or that it was left out. */
export function safeMessage(name: unknown, message: unknown): string {
  if (typeof message !== 'string') return MESSAGE_LEFT_OUT
  const s = message.trim().slice(0, 2000)
  if (!ENGINE.test(String(name)) && !REACT.test(s)) return MESSAGE_LEFT_OUT
  for (const [re, keep] of SAFE) {
    const m = s.match(re)
    if (m) return keep(m).slice(0, 160)
  }
  return MESSAGE_LEFT_OUT
}

/** An error's kind when it is a plain name ("TypeError"), else "Error". */
export function safeName(name: unknown): string {
  return typeof name === 'string' && /^[A-Z][A-Za-z]{0,40}(?:Error|Exception)$/.test(name) ? name : 'Error'
}

const FRAME = /\/assets\/([\w-]+(?:\.[\w-]+)*\.js)(?:\?[^\s:)]*)?:(\d{1,7}):(\d{1,7})/g

/** The places in the app's own files a stack goes through, innermost first. Extensions and addresses are passed over. */
export function appFrames(stack: unknown): CrashFrame[] {
  if (typeof stack !== 'string') return []
  const out: CrashFrame[] = []
  for (const line of stack.slice(0, 20_000).split('\n')) {
    if (/\b(?:chrome|moz|safari-web)-extension:/.test(line)) continue
    // the place is the last on its line (a function's name can hold anything)
    const m = [...line.matchAll(FRAME)].pop()
    if (!m) continue
    out.push({ file: m[1], line: Number(m[2]), col: Number(m[3]) })
    if (out.length >= CRASH_LIMITS.frames) break
  }
  return out
}

/** The app's addresses. Anything in an address that isn't one of these words is an id, a token or somebody's own words. */
const WORDS = new Set(['login', 'signup', 'forgot', 'reset', 'verify', 'link', 'r', 'edit', 'demo', 'connect', 'dictate', 'editor', 'producer', 'new', 'voice', 'templates', 'library', 'tools', 'recipes', 'brand', 'space', 'welcome', 'exports', 'results', 'activity', 'audit', 'operator', 'usage', 'jobs', 'settings', 'invite', 'account'])
/** The pages whose next part is always an id or a token, even when it reads like one of the words. */
const TAKES_ID = new Set(['reset', 'verify', 'link', 'r', 'invite'])

/** "/edit/prj_8f…?x=1" → "/edit/…" */
export function pagePattern(path: unknown): string {
  if (typeof path !== 'string') return '/'
  const parts = path.split(/[?#]/)[0].split('/').filter(Boolean).slice(0, 4)
  return '/' + parts.map((p, i) => (WORDS.has(p) && !TAKES_ID.has(parts[i - 1]) ? p : '…')).join('/')
}

/** "Chrome 141 on Windows" from a user agent, with nothing else of it. */
export function browserName(ua: unknown): string {
  if (typeof ua !== 'string') return 'Unknown browser'
  const tries: Array<[string, RegExp]> = [['Edge', /Edg(?:A|iOS)?\/(\d{1,4})/], ['Opera', /OPR\/(\d{1,4})/], ['Firefox', /(?:Firefox|FxiOS)\/(\d{1,4})/], ['Chrome', /(?:Chrome|CriOS)\/(\d{1,4})/], ['Safari', /Version\/(\d{1,4})[\d.]* .*Safari\//]]
  let browser = 'Unknown browser'
  for (const [name, re] of tries) {
    const m = ua.match(re)
    if (m) {
      browser = `${name} ${m[1]}`
      break
    }
  }
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /CrOS/.test(ua) ? 'ChromeOS' : /Linux/.test(ua) ? 'Linux' : ''
  return os ? `${browser} on ${os}` : browser
}
const BROWSER = /^(?:Unknown browser|(?:Edge|Opera|Firefox|Chrome|Safari) \d{1,4})(?: on (?:iOS|Android|Windows|macOS|ChromeOS|Linux))?$/

/** Not a fault of the app: the network, a cancelled request, an old tab whose files were replaced, or an answer the app shows itself. */
export function notACrash(name: unknown, message: unknown): boolean {
  if (name === 'AbortError' || name === 'NotAllowedError' || name === 'HttpError' || name === 'ChunkLoadError') return true
  return typeof message === 'string' && /Failed to fetch|NetworkError when|^Load failed$|dynamically imported module|Loading chunk|Importing a module script failed|^ResizeObserver loop/i.test(message)
}

const buildFile = (s: unknown): string => (typeof s === 'string' && /^[\w-]{1,60}\.js$/.test(s) ? s : 'unknown')

/** The report for an error, or undefined when there is nothing to fix, or nothing of ours in it. */
export function crashReport(o: { error: unknown; where: CrashWhere; path: string; build: string; userAgent: string }): CrashReport | undefined {
  const e = (o.error && typeof o.error === 'object' ? o.error : {}) as { name?: unknown; message?: unknown; stack?: unknown; status?: unknown }
  if (notACrash(e.name, e.message) || typeof e.status === 'number') return undefined
  const frames = appFrames(e.stack)
  // out of sight of any page, only what went through our own files counts (extensions and injected scripts fail too)
  if (o.where === 'background' && !frames.length) return undefined
  return { where: o.where, page: pagePattern(o.path), name: safeName(e.name), message: safeMessage(e.name, e.message), frames, build: buildFile(o.build), browser: browserName(o.userAgent) }
}

/** A report as it arrived, put through the same rules again: the server takes nobody's word for it. */
export function cleanReport(r: CrashReport): CrashReport {
  return {
    where: r.where,
    page: pagePattern(r.page),
    name: safeName(r.name),
    message: safeMessage(r.name, r.message),
    frames: r.frames.slice(0, CRASH_LIMITS.frames).filter((f) => /^[\w-]+(?:\.[\w-]+)*\.js$/.test(f.file)),
    build: buildFile(r.build),
    browser: BROWSER.test(r.browser) ? r.browser : 'Unknown browser',
  }
}
