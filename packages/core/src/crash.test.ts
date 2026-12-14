import { describe, expect, it } from 'vitest'
import { appFrames, browserName, cleanReport, crashReport, MESSAGE_LEFT_OUT, notACrash, pagePattern, safeMessage, safeName } from './crash'

const stack = (...lines: string[]) => ['TypeError: x', ...lines].join('\n')
const at = (file: string, l: number, c: number) => `    at a (https://producerstudio.app/assets/${file}:${l}:${c})`
const err = (name: string, message: string, s = stack(at('index-Ab_1.js', 12, 345))) => Object.assign(new Error(message), { name, stack: s })
const report = (e: unknown, over: Partial<Parameters<typeof crashReport>[0]> = {}) =>
  crashReport({ error: e, where: 'page', path: '/library', build: 'index-Ab_1.js', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36', ...over })

describe('what a crash report may say', () => {
  it('keeps what browsers say about code', () => {
    const keep: Array<[string, string, string]> = [
      ['TypeError', "Cannot read properties of undefined (reading 'x')", 'Cannot read properties of undefined'],
      ['TypeError', 'Cannot read properties of null', 'Cannot read properties of null'],
      ['TypeError', "Cannot set properties of null (setting 'src')", 'Cannot set properties of null'],
      ['TypeError', 'e.items.map is not a function', 'e.items.map is not a function'],
      ['TypeError', 'n(...) is not a function', 'n(...) is not a function'],
      ['TypeError', '(intermediate value).foo is not a function', '(intermediate value).foo is not a function'],
      ['TypeError', 't is not iterable', 't is not iterable'],
      ['ReferenceError', 'foo is not defined', 'foo is not defined'],
      ['ReferenceError', "Cannot access 'a' before initialization", 'Cannot access a before initialization'],
      ['TypeError', 'can\'t access property "Holiday 2026.mp4", o[t] is undefined', 'o[t] is undefined'],
      ['TypeError', "undefined is not an object (evaluating 'a.b')", 'undefined is not an object'],
      ['TypeError', "Cannot destructure property 'x' of 'y' as it is undefined.", 'Cannot destructure a property of undefined'],
      ['RangeError', 'Maximum call stack size exceeded', 'Maximum call stack size exceeded'],
      ['InternalError', 'too much recursion', 'Maximum call stack size exceeded'],
      ['RangeError', 'Invalid time value', 'Invalid time value'],
      ['NotFoundError', "Failed to execute 'removeChild' on 'Node': The node to be removed is not a child of this node.", 'Failed to execute removeChild on Node'],
      ['Error', 'Minified React error #185; visit https://react.dev/errors/185 for the full message', 'React error #185'],
      ['Error', 'Rendered more hooks than during the previous render.', 'Rendered more hooks than before'],
    ]
    for (const [n, m, want] of keep) {
      expect(safeMessage(n, m), m).toBe(want)
      // the server goes over it again: what was kept stays the same
      expect(safeMessage(n, want), want).toBe(want)
    }
  })

  it('leaves out anything that could hold somebody’s text, a file name or an address', () => {
    for (const [n, m] of [
      ['SyntaxError', `Unexpected token 'M', "Maria said no" is not valid JSON`],
      ['Error', 'Holiday 2026.mp4: this server can’t take uploads in parts'],
      ['Error', 'Maria is not defined'],
      ['TypeError', '"Maria Smith".foo is not a function'],
      ['TypeError', 'Maria Smith is not a function'],
      ['TypeError', 'Invalid URL: https://producerstudio.app/r/secret-token'],
      ['DOMException', "Failed to parse 'my secret notes'"],
      ['Error', 'Cannot read properties of undefined'],
      ['TypeError', 12],
      ['TypeError', undefined],
    ] as Array<[string, unknown]>)
      expect(safeMessage(n, m), String(m)).toBe(MESSAGE_LEFT_OUT)
    // a key somebody named goes, and so does what follows a sentence we know
    for (const m of ["Cannot read properties of undefined (reading 'Maria Smith.mp4')", "Cannot read property 'Maria' of undefined", 'Cannot read properties of undefined Maria', "Failed to execute 'atob' on 'Window': Maria"]) expect(safeMessage('TypeError', m)).not.toMatch(/Maria/)
    expect(safeName('TypeError')).toBe('TypeError')
    expect(safeName('Maria’s Error')).toBe('Error')
    expect(safeName('Maria')).toBe('Error')
    expect(safeName(undefined)).toBe('Error')
  })

  it('says which page without its ids, tokens or words', () => {
    expect(pagePattern('/edit/prj_123?t=4#x')).toBe('/edit/…')
    expect(pagePattern('/edit/demo')).toBe('/edit/demo')
    expect(pagePattern('/r/tok123')).toBe('/r/…')
    expect(pagePattern('/r/library')).toBe('/r/…')
    expect(pagePattern('/reset/abc')).toBe('/reset/…')
    expect(pagePattern('/producer/new')).toBe('/producer/new')
    expect(pagePattern('/maria/smith')).toBe('/…/…')
    expect(pagePattern('/')).toBe('/')
    expect(pagePattern(undefined)).toBe('/')
    expect(pagePattern('/a/b/c/d/e/f')).toBe('/…/…/…/…')
    for (const p of ['/edit/…', '/r/…', '/…/…']) expect(pagePattern(p)).toBe(p)
  })

  it('keeps the places in our own files, innermost first, and never an address', () => {
    expect(appFrames(stack(at('EditorPage-x9.js', 3, 77), '    at https://producerstudio.app/edit/prj_1:1:1', at('index-Ab_1.js', 12, 345)))).toEqual([
      { file: 'EditorPage-x9.js', line: 3, col: 77 },
      { file: 'index-Ab_1.js', line: 12, col: 345 },
    ])
    expect(appFrames('a@https://producerstudio.app/assets/index-Ab_1.js:1:2\n@https://producerstudio.app/assets/index-Ab_1.js:3:4')).toHaveLength(2)
    expect(appFrames(stack('    at x (chrome-extension://abc/assets/index-Ab_1.js:1:2)', '    at y (moz-extension://abc/assets/index-Ab_1.js:1:2)'))).toEqual([])
    expect(appFrames(stack(...Array.from({ length: 30 }, (_, i) => at('index-Ab_1.js', i + 1, 1))))).toHaveLength(8)
    expect(appFrames(undefined)).toEqual([])
  })

  it('names the browser and the system, and nothing else of the user agent', () => {
    const W = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.7390.55 Safari/537.36'
    expect(browserName(W)).toBe('Chrome 141 on Windows')
    expect(browserName(`${W} Edg/141.0.1`)).toBe('Edge 141 on Windows')
    expect(browserName(`${W} OPR/120.0`)).toBe('Opera 120 on Windows')
    expect(browserName('Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:143.0) Gecko/20100101 Firefox/143.0')).toBe('Firefox 143 on macOS')
    expect(browserName('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1')).toBe('Safari 18 on iOS')
    expect(browserName('Mozilla/5.0 (Linux; Android 15; Maria phone) AppleWebKit/537.36 Chrome/141.0 Mobile Safari/537.36')).toBe('Chrome 141 on Android')
    expect(browserName('curl')).toBe('Unknown browser')
    expect(browserName(undefined)).toBe('Unknown browser')
  })
})

describe('what is worth a report', () => {
  it('reports a fault of ours, and passes over the network, old tabs, answers the app shows and other people’s scripts', () => {
    expect(report(err('TypeError', 'e is not a function'))).toEqual({ where: 'page', page: '/library', name: 'TypeError', message: 'e is not a function', frames: [{ file: 'index-Ab_1.js', line: 12, col: 345 }], build: 'index-Ab_1.js', browser: 'Chrome 141 on Windows' })
    for (const m of ['Failed to fetch', 'Load failed', 'NetworkError when attempting to fetch resource.', 'Failed to fetch dynamically imported module: https://x/assets/a.js', 'Importing a module script failed.', 'ResizeObserver loop completed with undelivered notifications.']) expect(notACrash('TypeError', m), m).toBe(true)
    expect(report(err('AbortError', 'The user aborted a request.'))).toBeUndefined()
    expect(report(Object.assign(err('Error', 'Not found'), { status: 404 }))).toBeUndefined()
    const foreign = err('TypeError', 'e is not a function', stack('    at x (https://cdn.example.com/a.js:1:1)'))
    expect(report(foreign, { where: 'background' })).toBeUndefined()
    // a page that broke is one even when the stack says nothing
    expect(report(foreign)).toMatchObject({ frames: [], where: 'page' })
    expect(report('a string was thrown')).toMatchObject({ name: 'Error', message: MESSAGE_LEFT_OUT, frames: [] })
    expect(report(undefined, { where: 'background' })).toBeUndefined()
    expect(report(err('TypeError', 'e is not a function'), { build: 'C:\\Users\\maria' })?.build).toBe('unknown')
  })

  it('goes over a report again on arrival, so a made-up one can’t carry text either', () => {
    const good = report(err('TypeError', 'e is not a function'))!
    expect(cleanReport(good)).toEqual(good)
    const bad = cleanReport({ where: 'page', page: '/maria/says/hi', name: 'Maria', message: 'Maria said so', frames: [{ file: '../../etc/passwd', line: 1, col: 1 }, { file: 'ok-1.js', line: 1, col: 1 }], build: '<b>', browser: 'Maria 1 on Windows' })
    expect(bad).toEqual({ where: 'page', page: '/…/…/…', name: 'Error', message: MESSAGE_LEFT_OUT, frames: [{ file: 'ok-1.js', line: 1, col: 1 }], build: 'unknown', browser: 'Unknown browser' })
    expect(cleanReport({ ...good, frames: Array.from({ length: 20 }, () => good.frames[0]) }).frames).toHaveLength(8)
  })
})
