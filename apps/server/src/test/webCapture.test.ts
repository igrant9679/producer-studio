// A website as B-roll (part 6c): the scroll planned by code from the page's headings and pictures and the narration's
// words, and a real capture in the export's Chrome of a page served here, through the guard (a resolver table maps
// site.test to this test's own server; anything else the page asks for is refused). Needs Chrome (those parts skip).
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { websiteAddress, websiteLabel, websiteSize } from '@producer/core'
import { ctx } from '../context'
import { HttpError } from '../http'
import { CancelledError } from '../jobs/worker'
import { probe } from '../media/process'
import { type PageSection, captureWebsite, keyWords, planScroll, scrollAt } from '../media/webCapture'
import { WEB_PORTS } from '../media/webGuard'
import { tmpDir } from '../services/assets'
import { setup } from './helpers'

const H = 720
const sec = (top: number, text: string, kind: PageSection['kind'] = 'heading'): PageSection => ({ top, height: 60, kind, text })

describe('planning the scroll (a website as B-roll, part 6c)', () => {
  const sections = [sec(40, 'Acme makes invoices simple'), sec(900, 'Features'), sec(1800, 'Team dashboard screenshot', 'picture'), sec(2700, 'Pricing plans'), sec(3600, 'Customer stories')]
  it('holds on the section the narration names, as the word is said, only ever going down', () => {
    const keys = planScroll({ sections, pageHeight: 5000, viewportH: H, duration: 12, words: [{ w: 'Our', start: 0.2 }, { w: 'pricing', start: 3 }, { w: 'features', start: 6 }, { w: 'and', start: 7 }, { w: 'customers', start: 9 }] })
    expect(keys[0]).toEqual({ t: 0, y: 0 })
    // pricing first (down the page), then features is above it: never back up; customers further down
    expect(keys.slice(1).map((k) => k.word)).toEqual(['pricing', 'customers'])
    expect(keys[1]).toMatchObject({ t: 3, y: Math.round(2700 - H * 0.18), text: 'Pricing plans' })
    expect(keys[2]).toMatchObject({ t: 9, y: Math.round(3600 - H * 0.18) })
    for (let i = 1; i < keys.length; i++) expect(keys[i].y).toBeGreaterThan(keys[i - 1].y)
  })
  it('matches a word to a picture’s caption, by its stem, and never moves twice within 1.2 s', () => {
    const keys = planScroll({ sections, pageHeight: 5000, viewportH: H, duration: 10, words: [{ w: 'dashboards,', start: 2 }, { w: 'pricing', start: 2.6 }, { w: 'stories', start: 5 }] })
    expect(keys.slice(1).map((k) => [k.t, k.text])).toEqual([[2, 'Team dashboard screenshot'], [5, 'Customer stories']])
  })
  it('ignores the opening and closing moments and common words', () => {
    const keys = planScroll({ sections: [sec(1200, 'About the team'), sec(2200, 'Pricing')], pageHeight: 4000, viewportH: H, duration: 8, words: [{ w: 'pricing', start: 0.3 }, { w: 'about', start: 3 }, { w: 'team', start: 4 }, { w: 'pricing', start: 7.8 }] })
    expect(keys.slice(1).map((k) => k.word)).toEqual(['team'])
  })
  it('stops at the end of the page, and at fifteen screens', () => {
    const short = planScroll({ sections: [sec(1300, 'Pricing')], pageHeight: 1500, viewportH: H, duration: 6, words: [{ w: 'pricing', start: 2 }] })
    expect(short[1].y).toBe(1500 - H)
    const long = planScroll({ sections: [sec(40000, 'Pricing')], pageHeight: 50000, viewportH: H, duration: 6, words: [{ w: 'pricing', start: 2 }] })
    expect(long[1].y).toBe(H * 15 - H)
  })
  it('a page shorter than the screen does not move', () => {
    expect(planScroll({ sections, pageHeight: 600, viewportH: H, duration: 6, words: [{ w: 'pricing', start: 2 }] })).toEqual([{ t: 0, y: 0 }])
  })
  it('with no word matched, reads down the page at an easy pace, holding on headings', () => {
    const keys = planScroll({ sections, pageHeight: 5000, viewportH: H, duration: 10, words: [{ w: 'hello', start: 2 }] })
    expect(keys.length).toBeGreaterThan(1)
    expect(keys.at(-1)!.y).toBeLessThanOrEqual(H * 0.4 * 10)
    for (let i = 1; i < keys.length; i++) {
      expect(keys[i].y).toBeGreaterThan(keys[i - 1].y)
      expect(keys[i].t).toBeGreaterThan(keys[i - 1].t)
      expect(keys[i].t).toBeLessThanOrEqual(10)
      expect(sections.some((s) => Math.round(s.top - H * 0.18) === keys[i].y)).toBe(true)
    }
    // no headings within reach: one easy scroll down
    const plain = planScroll({ sections: [], pageHeight: 5000, viewportH: H, duration: 5, words: [] })
    expect(plain).toEqual([{ t: 0, y: 0 }, { t: 1 + 3.5, y: Math.round(H * 0.4 * 5) }])
  })
  it('scrolls smoothly into each hold, arriving as the word is said, and holds there', () => {
    const keys = [{ t: 0, y: 0 }, { t: 3, y: 1000 }, { t: 3.6, y: 1400 }]
    expect(scrollAt(0, keys)).toBe(0)
    expect(scrollAt(1.79, keys)).toBe(0)
    const mid = scrollAt(2.4, keys)
    expect(mid).toBeGreaterThan(400)
    expect(mid).toBeLessThan(600)
    expect(scrollAt(3, keys)).toBe(1000)
    // the second move is short (0.6 s apart): it travels over 0.42 s, from 3.18
    expect(scrollAt(3.1, keys)).toBe(1000)
    expect(scrollAt(3.4, keys)).toBeGreaterThan(1000)
    expect(scrollAt(3.6, keys)).toBe(1400)
    expect(scrollAt(20, keys)).toBe(1400)
    // eased: slow at the start of a move, fast in its middle
    const a = scrollAt(1.9, keys) - scrollAt(1.8, keys)
    const b = scrollAt(2.45, keys) - scrollAt(2.35, keys)
    expect(b).toBeGreaterThan(a * 3)
  })
  it('the words that can tie a section to the narration', () => {
    expect(keyWords('The NEW pricing, for 2025 — and your teams’ plans!')).toEqual(['pricing', '2025', 'teams', 'plans'])
  })
})

describe('a website address in the editor (part 6c)', () => {
  it('adds https:// to a bare address, refuses what is not a web address, and shortens it for labels', () => {
    expect(websiteAddress('example.com/pricing')).toBe('https://example.com/pricing')
    expect(websiteAddress(' http://example.com ')).toBe('http://example.com/')
    for (const bad of ['', 'javascript:alert(1)', 'ftp://example.com', 'localhost', 'a b.com', 'https://user:pw@example.com', 'file:///etc/passwd']) expect(websiteAddress(bad), bad).toBeNull()
    expect(websiteLabel('https://www.example.com/pricing?x=1')).toBe('example.com/pricing?x=1')
    expect(websiteLabel('example.com')).toBe('example.com')
  })
  it('records a whole-screen website at the frame’s size, and a side panel at its box’s', () => {
    expect(websiteSize({ width: 1920, height: 1080 }, 'screen')).toEqual({ width: 1920, height: 1080 })
    expect(websiteSize({ width: 3840, height: 2160 }, 'screen')).toEqual({ width: 1920, height: 1080 })
    const panel = websiteSize({ width: 1920, height: 1080 }, 'panel')
    expect(panel.height).toBeGreaterThan(panel.width)
    expect(panel.width % 2 + (panel.height % 2)).toBe(0)
  })
})

// ---- a real capture ----

let server: http.Server
let port = 0
let chrome = false
const hits: string[] = []
const page = (body: string, title = 'Acme') => `<!doctype html><html><head><title>${title}</title><style>body{margin:0;font:20px sans-serif} section{height:900px;padding:40px} h2{margin:0}</style></head><body>${body}</body></html>`
const PAGES: Record<string, string> = {
  '/': page(`
    <div id="cookie-banner" style="position:fixed;bottom:0;left:0;right:0;height:180px;background:#222;color:#fff;padding:20px">
      We use cookies. <button onclick="fetch('/accepted');this.parentNode.remove()">Accept all</button> <button onclick="fetch('/declined');this.parentNode.remove()">Reject all</button>
    </div>
    <section style="background:#fde"><h1>Acme makes invoices simple</h1><img src="http://blocked.test/tracker.gif" width="1" height="1" alt=""></section>
    <section style="background:#dfe"><h2>Features</h2></section>
    <section style="background:#def"><h2>Pricing plans</h2></section>
    <section style="background:#ffd"><h2>Customer stories</h2></section>
    <script>fetch('http://private.test/steal').catch(()=>{}); window.open('/popup')</script>`),
  '/hidden-banner': page(`<div class="cookie-consent" style="position:fixed;top:0;left:0;right:0;height:300px;background:#000;color:#fff">This site uses cookies to improve your experience. <a href="/policy">Read more</a></div><section style="background:#fde"><h1>Hello</h1></section><section><h2>More</h2></section>`),
  '/login': page(`<h1>Sign in</h1><form><input name="u"><input type="password" name="p"><button>Sign in</button></form>`, 'Sign in'),
  '/human': page(`<h1>Checking your browser</h1>`, 'Just a moment...'),
}

beforeAll(async () => {
  await setup()
  chrome = !!ctx().config.chromePath && fs.existsSync(ctx().config.chromePath!)
  server = http.createServer((req, res) => {
    hits.push(req.url ?? '')
    const body = PAGES[(req.url ?? '/').split('?')[0]]
    if (req.url === '/missing') return void res.writeHead(404, { 'content-type': 'text/html' }).end('<h1>Not found</h1>')
    if (body) return void res.writeHead(200, { 'content-type': 'text/html' }).end(body)
    res.writeHead(204).end()
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  port = (server.address() as AddressInfo).port
}, 120_000)
afterAll(() => new Promise<void>((r) => server.close(() => r())))

/** site.test is this test's server; private.test a private address; blocked.test the cloud metadata address. */
const guard = () => ({
  resolve: async (h: string) => {
    const table: Record<string, string[]> = { 'site.test': ['127.0.0.1'], 'private.test': ['10.0.0.9'], 'blocked.test': ['169.254.169.254'] }
    if (!table[h]) throw new Error('ENOTFOUND')
    return table[h]
  },
  allowIp: (ip: string) => ip === '127.0.0.1',
  ports: new Set([...WEB_PORTS, port]),
})

describe('recording a website in the export’s Chrome (part 6c)', () => {
  it('records a smooth scroll at the video’s size, declines the cookie banner, holds on what is said, and refuses every request off the page’s own server', async ({ skip }) => {
    if (!chrome) skip()
    const out = path.join(tmpDir('webtest'), 'site.mp4')
    hits.length = 0
    const r = await captureWebsite({
      url: `http://site.test:${port}/`,
      width: 640,
      height: 360,
      fps: 10,
      duration: 4,
      words: [{ w: 'our', start: 0.2 }, { w: 'pricing', start: 2.2 }],
      outFile: out,
      guard: guard(),
    })
    expect(r.title).toBe('Acme')
    expect(r.keys.map((k) => k.text)).toEqual([undefined, 'Pricing plans'])
    expect(r.keys[1].y).toBeGreaterThan(1500)
    // the banner's decline was clicked, never its accept
    expect(hits).toContain('/declined')
    expect(hits).not.toContain('/accepted')
    // the tracker on the metadata address and the call to a private network were refused; no pop-up opened
    expect(r.refused).toBeGreaterThanOrEqual(2)
    expect(hits).not.toContain('/popup')
    const v = await probe(out)
    expect(v).toMatchObject({ width: 640, height: 360 })
    expect(v.duration).toBeGreaterThan(3.5)
    expect(v.duration).toBeLessThan(4.6)
    // the frames really scroll: the first shows the top section (pink), the last the pricing section (blue)
    const colourAt = (t: number) => {
      const px = path.join(path.dirname(out), `px-${t}.rgb`)
      execFileSync(ctx().config.ffmpegPath, ['-v', 'error', '-y', '-ss', String(t), '-i', out, '-frames:v', '1', '-vf', 'crop=40:40:560:150,scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', px])
      return [...fs.readFileSync(px)]
    }
    const [r0, , b0] = colourAt(0.1)
    expect(r0).toBeGreaterThan(b0 + 8)
    const [r1, , b1] = colourAt(3.8)
    expect(b1).toBeGreaterThan(r1 + 8)
  }, 120_000)

  it('stops where the space’s AI chose when asked (its parts top to bottom), else where code chose', async ({ skip }) => {
    if (!chrome) skip()
    const out = path.join(tmpDir('webtest'), 'ai.mp4')
    let seen: string[] = []
    const r = await captureWebsite({
      url: `http://site.test:${port}/`,
      width: 480,
      height: 320,
      fps: 5,
      duration: 3,
      words: [{ w: 'look', start: 2 }],
      outFile: out,
      guard: guard(),
      choose: async ({ sections }) => {
        seen = sections.map((x) => x.text)
        return [{ section: sections.findIndex((x) => x.text === 'Customer stories'), t: 2, word: 'look' }]
      },
    })
    expect(seen).toEqual(['Acme makes invoices simple', 'Features', 'Pricing plans', 'Customer stories'])
    expect(r.chosenBy).toBe('ai')
    expect(r.keys.slice(1)).toMatchObject([{ t: 2, text: 'Customer stories', word: 'look' }])
    // the AI answering nothing: code chooses
    const code = await captureWebsite({ url: `http://site.test:${port}/`, width: 480, height: 320, fps: 5, duration: 3, words: [{ w: 'features', start: 2 }], outFile: out, guard: guard(), choose: async () => null })
    expect(code.chosenBy).toBe('code')
    expect(code.keys.slice(1)).toMatchObject([{ text: 'Features' }])
  }, 120_000)

  it('stopped partway through recording: it ends as cancelled and leaves no half-written video', async ({ skip }) => {
    if (!chrome) skip()
    const out = path.join(tmpDir('webtest'), 'stopped.mp4')
    const stop = new AbortController()
    const err = await captureWebsite({
      url: `http://site.test:${port}/`,
      width: 480,
      height: 320,
      fps: 10,
      duration: 12,
      outFile: out,
      guard: guard(),
      signal: stop.signal,
      // stop only once the encoder has written part of the video, so there is a half-written file to clear
      onProgress: (f) => {
        if (f > 0.3 && fs.existsSync(out) && fs.statSync(out).size > 0) stop.abort()
      },
    }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(CancelledError)
    expect(fs.existsSync(out)).toBe(false)
  }, 120_000)

  it('hides a banner that has no decline', async ({ skip }) => {
    if (!chrome) skip()
    const out = path.join(tmpDir('webtest'), 'hidden.mp4')
    await captureWebsite({ url: `http://site.test:${port}/hidden-banner`, width: 480, height: 320, fps: 5, duration: 1, outFile: out, guard: guard() })
    // the first frame has no black band across its top (the banner was hidden)
    const frame = path.join(path.dirname(out), 'first.png')
    execFileSync(ctx().config.ffmpegPath, ['-v', 'error', '-y', '-i', out, '-frames:v', '1', '-vf', 'crop=480:40:0:0,scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', frame])
    const px = fs.readFileSync(frame)
    expect(px[0] + px[1] + px[2]).toBeGreaterThan(300)
  }, 120_000)

  it('says plainly when the page needs a sign-in, a human check, or answers with an error, and refuses a private address before opening anything', async ({ skip }) => {
    if (!chrome) skip()
    const out = path.join(tmpDir('webtest'), 'no.mp4')
    const fails = async (url: string, why: RegExp) => {
      const err = await captureWebsite({ url, width: 480, height: 320, fps: 5, duration: 1, outFile: out, guard: guard() }).catch((e: unknown) => e)
      expect(err, url).toBeInstanceOf(HttpError)
      expect((err as HttpError).message, url).toMatch(why)
      expect(fs.existsSync(out)).toBe(false)
    }
    await fails(`http://site.test:${port}/login`, /sign-in/)
    await fails(`http://site.test:${port}/human`, /human/)
    await fails(`http://site.test:${port}/missing`, /error \(404\)/)
    hits.length = 0
    await fails(`http://private.test:${port}/`, /private|isn’t public|not public|refused/i)
    await fails('http://localhost/', /.+/)
    await fails('javascript:alert(1)', /.+/)
    expect(hits).toEqual([])
  }, 120_000)
})
