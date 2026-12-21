// A website as B-roll ("Cut-outs, websites, physics and maths", part 6c): a public page opened in its own headless
// Chrome (never the drawing sandbox, which has no network), at the video's size, recorded as a smooth scroll that holds
// on the headings and pictures the narration mentions as it says them, then encoded with ffmpeg.
//
// Safety (media/webGuard.ts does the checking): the address is checked before Chrome starts, and every request the page
// makes goes through the guard proxy, which checks it the same way and connects only to the address it checked. No
// downloads, no pop-ups, no dialogs, no other schemes; a time limit and a size limit. A consent banner is declined (or
// hidden when it has no decline); a page behind a sign-in or a "are you human" check is not got past: the capture says so.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import { ctx } from '../context'
import { HttpError } from '../http'
import { CancelledError } from '../jobs/worker'
import { log } from '../log'
import { AddressRefused, checkAddress, type GuardOptions, startGuardProxy } from './webGuard'

type Browser = import('puppeteer-core').Browser
type Page = import('puppeteer-core').Page

/** The longest scroll recorded (seconds) and the most frames a second (a scroll needs no more). */
export const WEB_CAPTURE_MAX_SECONDS = 60
export const WEB_CAPTURE_MAX_FPS = 30
/** The whole capture: open, settle, record and encode. */
const CAPTURE_LIMIT_MS = 8 * 60_000
/** What the page may fetch in all. */
const MAX_BYTES = 150 * 1024 * 1024
/** How far down a page the scroll goes, in screens. */
const MAX_SCREENS = 15

/** A part of the page worth holding on: a heading or a picture, where it is and its words. */
export interface PageSection {
  top: number
  height: number
  kind: 'heading' | 'picture'
  text: string
}
/** Where the scroll arrives, and when (it moves in just before and holds there). */
export interface ScrollKey {
  t: number
  y: number
  /** The section it holds on, if any (its words), and the narration's word that chose it. */
  text?: string
  word?: string
}
export interface Word {
  w: string
  start: number
}
/** A stop chosen by the space's AI (ai/webSections.ts): a part of the page and the word it belongs to. */
export interface ScrollPick {
  section: PageSection
  t: number
  word: string
}
/** Chooses the stops from the page's parts (top to bottom) and the narration: index pairs, or null for code to choose. */
export type ScrollChooser = (o: { sections: PageSection[]; words: Word[]; duration: number }) => Promise<Array<{ section: number; t: number; word: string }> | null>

const STOP = new Set(
  'about above after again against also among another because been before being below between both came come could does doing down during each even every from further have having here into just like made make many more most much must only other over same should since some such than that their them then there these they this those through under until upon very want were what when where which while will with within without would your yours you are and the for not but can our out its it’s who how why all any has had was one two use using get got new now see way may say said'.split(' '),
)
const norm = (s: string) => s.toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]+/g, ' ').trim()
/** The words of a text that can tie it to the narration: not common words, at least four letters (numbers count). */
export function keyWords(text: string): string[] {
  return norm(text)
    .split(' ')
    .filter((w) => (w.length >= 4 || /^\d+$/.test(w)) && !STOP.has(w))
}
// a word matches another when they share a stem: "pricing" and "prices", "plans" and "plan"
const stem = (w: string) => w.replace(/(ings|ing|ers|er|ies|es|s|ed)$/, '').slice(0, 7)

/**
 * The scroll for a page (by code, no AI): when the narration says a word that a heading or a picture's words share, the
 * scroll arrives at that section as the word is said and holds there. It only goes down the page, never back up, and
 * moves at most every 1.2 seconds. With no match it reads down the page at an easy pace, holding on headings.
 */
export function planScroll(o: { sections: PageSection[]; pageHeight: number; viewportH: number; duration: number; words: Word[]; /** The AI's stops, in place of matching words (the same rules apply). */ picks?: ScrollPick[] }): ScrollKey[] {
  const H = o.viewportH
  const maxY = Math.max(0, Math.min(o.pageHeight, H * MAX_SCREENS) - H)
  const at = (s: PageSection) => Math.round(Math.max(0, Math.min(maxY, s.top - H * 0.18)))
  const keys: ScrollKey[] = [{ t: 0, y: 0 }]
  if (maxY <= 0) return keys
  const sections = o.sections.filter((s) => s.text.trim() && s.top >= 0).sort((a, b) => a.top - b.top)
  const stems = sections.map((s) => new Set(keyWords(s.text).map(stem)))
  let y = 0
  let last = 0
  if (o.picks) {
    for (const p of [...o.picks].sort((a, b) => a.t - b.t)) {
      if (!(p.t >= 0.6 && p.t <= o.duration - 0.4) || p.t - last < 1.2) continue
      const ty = at(p.section)
      if (ty <= y + H * 0.1) continue
      y = ty
      last = p.t
      keys.push({ t: p.t, y, text: p.section.text.slice(0, 120), word: p.word })
    }
  }
  for (const w of o.picks ? [] : [...o.words].sort((a, b) => a.start - b.start)) {
    if (!(w.start >= 0.6 && w.start <= o.duration - 0.4)) continue
    const k = keyWords(w.w)
    if (!k.length) continue
    const st = stem(k[0])
    // the first section further down that has the word
    const i = sections.findIndex((s, j) => stems[j].has(st) && at(s) > y + H * 0.1)
    if (i < 0) continue
    if (w.start - last < 1.2) continue
    y = at(sections[i])
    last = w.start
    keys.push({ t: w.start, y, text: sections[i].text.slice(0, 120), word: w.w })
  }
  if (keys.length > 1) return keys
  // no word matched: read down the page, about 0.4 screens a second, holding on headings on the way
  const reach = Math.min(maxY, H * 0.4 * o.duration)
  const stops = Math.max(1, Math.floor(o.duration / 2.5))
  const heads = sections.filter((s) => s.kind === 'heading' && at(s) > H * 0.1 && at(s) <= reach)
  const pick = heads.length > stops ? Array.from({ length: stops }, (_, i) => heads[Math.floor(((i + 1) * heads.length) / (stops + 1))]) : heads
  const targets = pick.length ? [...new Set(pick.map(at))].sort((a, b) => a - b) : [Math.round(reach)]
  const span = Math.max(1, o.duration - 1.5)
  targets.forEach((ty, i) => keys.push({ t: 1 + (span * (i + 1)) / targets.length, y: ty, text: pick.length ? pick[i]?.text.slice(0, 120) : undefined }))
  return keys
}

const easeInOut = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2)
/** Where the scroll is at time t: it travels into each key over up to 1.2 s, arriving at the key's time, then holds. */
export function scrollAt(t: number, keys: ScrollKey[]): number {
  let y = keys[0]?.y ?? 0
  for (let i = 1; i < keys.length; i++) {
    const a = keys[i - 1], b = keys[i]
    const travel = Math.min(1.2, (b.t - a.t) * 0.7)
    const from = b.t - travel
    if (t <= from) return y
    if (t < b.t) return Math.round(a.y + (b.y - a.y) * easeInOut((t - from) / travel))
    y = b.y
  }
  return y
}

export interface CaptureOptions {
  url: string
  width: number
  height: number
  fps: number
  duration: number
  /** The narration's words over the clip, from 0 (when each is said). */
  words?: Word[]
  outFile: string
  signal?: AbortSignal
  onProgress?: (f: number) => void
  /** Tests: their own resolver, addresses and ports (the real guard otherwise). */
  guard?: GuardOptions
  /** The space's AI choosing the stops (else code does; also when it answers null). */
  choose?: ScrollChooser
}
export interface CaptureResult {
  title: string
  url: string
  keys: ScrollKey[]
  refused: number
  /** Who chose the stops. */
  chosenBy: 'ai' | 'code'
}

const plain = (msg: string, status = 422) => new HttpError(status, 'invalid', msg)

export interface PublicPageOptions {
  url: string
  width: number
  height: number
  signal?: AbortSignal
  /** The most it may take in all, and what to say when it takes longer. */
  limitMs: number
  tooLong: string
  guard?: GuardOptions
  onOpening?: () => void
}
export interface PublicPage {
  page: Page
  /** The host asked for. */
  host: string
  /** Requests the guard refused so far. */
  refused: string[]
}

/**
 * Opens a public page in its own Chrome behind the guard, its consent banner declined, and hands it to `use`; the browser
 * is gone when this returns. Throws a plain HttpError for an address that isn't public, a page that doesn't open, one
 * behind a sign-in and one that checks for people.
 */
export async function withPublicPage<T>(o: PublicPageOptions, use: (p: PublicPage) => Promise<T>): Promise<T> {
  const executablePath = ctx().config.chromePath
  if (!executablePath || !fs.existsSync(executablePath)) throw new HttpError(503, 'server', 'Showing a website needs the export’s browser, which isn’t on this server yet.')
  let checked
  try {
    checked = await checkAddress(o.url, o.guard)
  } catch (err) {
    if (err instanceof AddressRefused) throw plain(err.message)
    throw err
  }
  const { width, height } = o
  const proxy = await startGuardProxy({ ...o.guard, maxBytes: MAX_BYTES })
  const puppeteer = (await import('puppeteer-core')).default
  let browser: Browser | undefined
  let tooLong = false
  const timer = setTimeout(() => {
    tooLong = true
    if (browser) void shut(browser)
  }, o.limitMs)
  const onAbort = () => { if (browser) void shut(browser) }
  o.signal?.addEventListener('abort', onAbort, { once: true })
  const fail = (err: unknown): never => {
    if (o.signal?.aborted) throw new CancelledError()
    if (tooLong) throw new HttpError(504, 'server', o.tooLong)
    throw err
  }
  try {
    browser = await puppeteer.launch({
      executablePath,
      headless: true,
      protocolTimeout: 60_000,
      args: [
        ...(process.platform === 'linux' ? ['--no-sandbox'] : []),
        '--disable-dev-shm-usage',
        // every request, loopback included, goes through the guard proxy
        `--proxy-server=${proxy.url}`,
        '--proxy-bypass-list=<-loopback>',
        '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
        '--webrtc-ip-handling-policy=disable_non_proxied_udp',
        '--disable-background-networking',
        '--disable-component-update',
        '--disable-domain-reliability',
        '--disable-features=MediaRouter,DialMediaRouteProvider,Translate,OptimizationHints,AutofillServerCommunication',
        '--disable-extensions',
        '--disable-sync',
        '--no-first-run',
        '--no-default-browser-check',
        '--mute-audio',
        '--hide-scrollbars',
        '--autoplay-policy=user-gesture-required',
        `--window-size=${width},${height}`,
      ],
    })
    const page = await browser.newPage()
    await guardPage(browser, page)
    await page.setViewport({ width, height, deviceScaleFactor: 1 })
    o.onOpening?.()
    let res
    try {
      res = await page.goto(checked.url.href, { waitUntil: 'load', timeout: 30_000 })
    } catch (err) {
      if (proxy.refused.length && !res) throw plain(`The page couldn’t be opened: ${proxy.refused[0].replace(/^[^:]+:\d*:?\s*/, '')}`)
      const msg = err instanceof Error ? err.message : String(err)
      if (/timeout/i.test(msg)) throw plain('The page took too long to open.')
      throw plain('The page couldn’t be opened. Check the address, or try another page.')
    }
    if (!res) throw plain('The page couldn’t be opened.')
    if (res.status() >= 400) throw plain(`The page answered with an error (${res.status()}). Check the address.`)
    await page.waitForNetworkIdle({ idleTime: 700, timeout: 8_000 }).catch(() => undefined)
    if (o.signal?.aborted) throw new CancelledError()
    await declineConsent(page)
    const wall = await page.evaluate(WALL_JS)
    if (wall) throw plain(wall === 'signin' ? 'This page asks for a sign-in, which Producer doesn’t do. Try a public page.' : 'This page asks to check you’re human, which Producer doesn’t get past. Try another page.')
    return await use({ page, host: checked.host, refused: proxy.refused })
  } catch (err) {
    if (proxy.refused.length) log.info('web capture refused requests', { refused: proxy.refused.slice(0, 10) })
    return fail(err)
  } finally {
    clearTimeout(timer)
    o.signal?.removeEventListener('abort', onAbort)
    if (browser) await shut(browser)
    await proxy.close()
  }
}

/** Records a scroll through a public page as an MP4 at outFile. Throws a plain HttpError when it can't. */
export async function captureWebsite(o: CaptureOptions): Promise<CaptureResult> {
  const width = Math.max(320, Math.min(3840, Math.round(o.width)))
  const height = Math.max(240, Math.min(3840, Math.round(o.height)))
  const fps = Math.max(1, Math.min(WEB_CAPTURE_MAX_FPS, Math.round(o.fps) || 30))
  const duration = Math.max(1, Math.min(WEB_CAPTURE_MAX_SECONDS, o.duration))
  try {
    return await withPublicPage({ url: o.url, width, height, signal: o.signal, guard: o.guard, limitMs: CAPTURE_LIMIT_MS, tooLong: 'The website took longer than eight minutes to record.', onOpening: () => o.onProgress?.(0.02) }, async ({ page, host, refused }) => {
      o.onProgress?.(0.1)
      // scroll down once so pictures that load as they come into view load, then back to the top
      const info = (await page.evaluate(`(${PREPARE_JS})(${MAX_SCREENS})`)) as { height: number; title: string }
      await page.waitForNetworkIdle({ idleTime: 600, timeout: 6_000 }).catch(() => undefined)
      await page.evaluate('window.scrollTo(0, 0)')
      const sections = ((await page.evaluate(`(${SECTIONS_JS})(${MAX_SCREENS})`)) as PageSection[]).filter((s) => s.text.trim() && s.top >= 0).sort((a, b) => a.top - b.top)
      const words = o.words ?? []
      let picks: ScrollPick[] | undefined
      if (o.choose) {
        o.onProgress?.(0.12)
        const chosen = await o.choose({ sections, words, duration })
        if (chosen) picks = chosen.flatMap((c) => (sections[c.section] ? [{ section: sections[c.section], t: c.t, word: c.word }] : []))
      }
      const keys = planScroll({ sections, pageHeight: info.height, viewportH: height, duration, words, ...(picks ? { picks } : {}) })
      o.onProgress?.(0.15)
      await record(page, keys, { fps, duration, outFile: o.outFile, signal: o.signal, onProgress: (f) => o.onProgress?.(0.15 + f * 0.85) })
      return { title: String(info.title || host).slice(0, 200), url: page.url(), keys, refused: refused.length, chosenBy: picks ? 'ai' : 'code' }
    })
  } catch (err) {
    // the browser is gone by now, and the encoder has let go: no half-written video is left behind
    try {
      fs.rmSync(o.outFile, { force: true })
    } catch {
      fs.rm(o.outFile, { force: true, maxRetries: 5, retryDelay: 200 }, () => undefined)
    }
    throw err
  }
}

async function shut(browser: Browser) {
  const proc = browser.process()
  await Promise.race([browser.close().catch(() => undefined), new Promise((r) => setTimeout(r, 3_000))])
  if (proc && proc.exitCode === null) proc.kill('SIGKILL')
}

/** No downloads, no pop-ups, no dialogs, only web requests (the proxy checks where they go). */
async function guardPage(browser: Browser, page: Page) {
  const cdp = await page.createCDPSession()
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'deny' }).catch(() => undefined)
  browser.on('targetcreated', (t) => {
    if (t.type() === 'page') void t.page().then((p) => (p && p !== page ? p.close() : undefined)).catch(() => undefined)
  })
  page.on('dialog', (d) => void d.dismiss().catch(() => undefined))
  await page.evaluateOnNewDocument(() => {
    window.open = () => null
  })
  await page.setRequestInterception(true)
  page.on('request', (r) => {
    const u = r.url()
    if (/^(https?|data|blob):/i.test(u)) void r.continue().catch(() => undefined)
    else void r.abort('blockedbyclient').catch(() => undefined)
  })
}

const DECLINE = /^(reject( all)?( cookies)?|decline( all)?( cookies)?|deny( all)?|refuse( all)?|disagree|(use |allow )?(only )?(strictly )?(necessary|essential)( cookies)?( only)?|continue without (accepting|agreeing)|no,? thanks|i do not accept|do not accept|(reject|decline|refuse) (all )?(optional|additional|non-?essential)( cookies)?)$/i

/** Declines a consent banner: a visible "Reject all" / "Only necessary" button in the page or its frames, else hides it. */
async function declineConsent(page: Page) {
  const click = `(() => {
    const re = ${DECLINE};
    const seen = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && +s.opacity > 0.05; };
    for (const el of document.querySelectorAll('button, a, [role="button"], input[type="button"], input[type="submit"]')) {
      const t = (el.innerText || el.value || el.getAttribute('aria-label') || '').replace(/\\s+/g, ' ').trim();
      if (t && t.length < 60 && re.test(t) && seen(el)) { el.click(); return true; }
    }
    return false;
  })()`
  let done = false
  for (const f of page.frames()) {
    try {
      if (await f.evaluate(click)) { done = true; break }
    } catch {
      // a frame that went away
    }
  }
  if (done) await new Promise((r) => setTimeout(r, 900))
  // what is left of a banner (or one with no decline): hidden, and the page allowed to scroll again
  await page.evaluate(`(() => {
    const words = /cookie|consent|privacy|gdpr|tracking/i;
    for (const el of document.querySelectorAll('body *')) {
      const s = getComputedStyle(el);
      if (s.position !== 'fixed' && s.position !== 'sticky') continue;
      const r = el.getBoundingClientRect();
      if (r.width * r.height < innerWidth * innerHeight * 0.04) continue;
      if (words.test(el.innerText || '') || words.test(el.id + ' ' + el.className)) el.style.setProperty('display', 'none', 'important');
    }
    for (const el of [document.documentElement, document.body]) if (el && getComputedStyle(el).overflow === 'hidden') el.style.setProperty('overflow', 'auto', 'important');
  })()`).catch(() => undefined)
}

/** A sign-in wall or a human check on the page: 'signin', 'human' or ''. */
const WALL_JS = `(() => {
  const seen = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const text = (document.body && document.body.innerText || '').length;
  // a page of its own around one is a form or a badge in the corner (reCAPTCHA's invisible kind), not a wall
  if (text < 1500 && [...document.querySelectorAll('iframe')].some((f) => /recaptcha|hcaptcha|challenges\\.cloudflare\\.com|turnstile|arkoselabs|funcaptcha/i.test(f.src) && seen(f))) return 'human';
  if (/just a moment|attention required|are you a robot|verify you are human|access denied/i.test(document.title)) return 'human';
  const pw = [...document.querySelectorAll('input[type="password"]')].filter(seen);
  if (pw.length && text < 4000) return 'signin';
  return '';
})()`

/** Scrolls down the page once (pictures that load on view load), and says how tall it is and its title. */
export const PREPARE_JS = `async (screens) => {
  document.documentElement.style.setProperty('scroll-behavior', 'auto', 'important');
  const end = Math.min(document.scrollingElement.scrollHeight, innerHeight * screens);
  for (let y = 0; y < end; y += Math.round(innerHeight * 0.8)) { window.scrollTo(0, y); await new Promise((r) => setTimeout(r, 120)); }
  window.scrollTo(0, end);
  await new Promise((r) => setTimeout(r, 250));
  return { height: document.scrollingElement.scrollHeight, title: document.title };
}`

/** The headings and big pictures on the page (to the depth the scroll reaches), with where they are and their words. */
const SECTIONS_JS = `(screens) => {
  const out = [];
  const max = innerHeight * screens;
  const seen = (el) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  for (const el of document.querySelectorAll('h1, h2, h3, img, figure')) {
    if (!seen(el)) continue;
    const r = el.getBoundingClientRect();
    const top = r.top + scrollY;
    if (top > max) continue;
    if (/^H[1-3]$/.test(el.tagName)) { const t = el.innerText.replace(/\\s+/g, ' ').trim(); if (t) out.push({ top, height: r.height, kind: 'heading', text: t.slice(0, 300) }); continue; }
    if (el.tagName === 'IMG' && (r.width < innerWidth * 0.2 || r.height < 120)) continue;
    const cap = el.tagName === 'FIGURE' ? (el.querySelector('figcaption') || {}).innerText || '' : (el.getAttribute('alt') || el.getAttribute('title') || '');
    if (cap.trim()) out.push({ top, height: r.height, kind: 'picture', text: cap.replace(/\\s+/g, ' ').trim().slice(0, 300) });
  }
  return out;
}`

/** The frames: the scroll set for each frame's time, a screenshot of the page, straight to ffmpeg. */
async function record(page: Page, keys: ScrollKey[], o: { fps: number; duration: number; outFile: string; signal?: AbortSignal; onProgress?: (f: number) => void }) {
  const frames = Math.max(1, Math.round(o.duration * o.fps))
  const enc = spawn(
    ctx().config.ffmpegPath,
    ['-hide_banner', '-nostdin', '-y', '-f', 'image2pipe', '-framerate', String(o.fps), '-c:v', 'mjpeg', '-i', '-', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2', '-movflags', '+faststart', '-an', o.outFile],
    { stdio: ['pipe', 'ignore', 'pipe'] },
  )
  let stderr = ''
  enc.stderr.on('data', (d: Buffer) => (stderr = (stderr + d.toString()).slice(-2000)))
  const done = new Promise<number>((resolve) => enc.on('close', (c) => resolve(c ?? 1)))
  enc.stdin.on('error', () => undefined)
  let said = 0
  try {
    for (let i = 0; i < frames; i++) {
      if (o.signal?.aborted) throw new CancelledError()
      await page.evaluate((y: number) => window.scrollTo(0, y), scrollAt(i / o.fps, keys))
      const shot = (await page.screenshot({ type: 'jpeg', quality: 88, optimizeForSpeed: true })) as Uint8Array
      if (!enc.stdin.write(shot)) await new Promise((r) => enc.stdin.once('drain', r))
      if (i % 15 === 0 || Date.now() - said > 5_000) {
        said = Date.now()
        o.onProgress?.(i / frames)
      }
    }
    enc.stdin.end()
    if ((await done) !== 0) {
      log.warn('web capture encode failed', { stderr })
      throw new HttpError(502, 'server', 'The website could not be made into a video.')
    }
  } catch (err) {
    enc.kill('SIGKILL')
    // wait until it has let go of the file (on Windows an open file can't be deleted), so the half-written video is cleared
    await Promise.race([done, new Promise((r) => setTimeout(r, 5_000))])
    throw err
  }
}
