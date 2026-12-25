// Producer's own screen, used and recorded (roadmap step 38). A headless Chrome opens this server's own website signed
// in as the demos' account, finds buttons by the words on them, and presses them as a person would; a button that has
// been renamed or moved out of reach stops the demo with its name, which is how a changed screen is noticed. Each change
// is kept as a picture at twice the size; the video is drawn from them afterwards (timeline.ts), with a pointer.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import { ctx } from '../context'
import { log } from '../log'
import { type Act, type Box, type Frame, frameAt, planScreen, type View } from './timeline'

type Browser = import('puppeteer-core').Browser
type Page = import('puppeteer-core').Page

export const VIEW: View = { width: 1440, height: 810 }
const FPS = 30
const OUT = { width: 1920, height: 1080 }

export interface Target {
  /** The words on it: exactly, or as they start, or a pattern. */
  name?: string | RegExp
  /** Or a CSS selector (a field, a list). */
  css?: string
}
const said = (t: Target) => (t.name ? `“${t.name instanceof RegExp ? t.name.source.replace(/[\\^$]/g, '') : t.name}”` : `“${t.css}”`)

// scripts for the page are plain strings: the server's own compiler would add helpers the page doesn't have
const FIND_JS = `(want) => {
  const seen = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && s.display !== 'none' && !e.closest('[inert]'); };
  const tidy = (s) => (s || '').replace(/\\s+/g, ' ').trim();
  const names = (e) => [tidy(e.innerText), tidy(e.getAttribute('aria-label')), tidy(e.getAttribute('title'))].filter(Boolean);
  const boxes = [...document.querySelectorAll('[role=dialog], [role=alertdialog]')].filter(seen);
  const roots = boxes.length ? [boxes[boxes.length - 1], document] : [document];
  for (const root of roots) {
    if (want.css) { const e = [...root.querySelectorAll(want.css)].filter(seen)[0]; if (e) return e; continue; }
    const all = [...root.querySelectorAll('button, a, [role=button], [role=menuitem], [role=radio], [role=tab], [role=option], label, summary, h1, h2, h3')].filter(seen);
    const re = want.re ? new RegExp(want.re, want.flags) : null;
    const hit = re
      ? all.find((e) => names(e).some((n) => re.test(n)))
      : all.find((e) => names(e).includes(want.name)) || all.find((e) => names(e).some((n) => n.startsWith(want.name)));
    if (hit) return hit;
  }
  return null;
}`
const SETTLED_JS = `() => document.getAnimations().every((a) => a.playState !== 'running' || (a.effect && a.effect.getComputedTiming().endTime === Infinity)) && [...document.images].every((i) => i.complete || i.loading === 'lazy')`
/** The canvas each frame is drawn on: the picture (and the one under it), as close as asked, then the pointer. */
const PAINT_JS = `(() => {
  const c = document.createElement('canvas'); c.width = ${OUT.width}; c.height = ${OUT.height};
  const g = c.getContext('2d', { alpha: false }); g.imageSmoothingQuality = 'high';
  const kept = new Map();
  window.give = async (n, url) => { const i = new Image(); i.src = url; await i.decode(); kept.set(n, i); for (const k of kept.keys()) if (kept.size > 3 && k !== n) { kept.delete(k); break; } };
  window.has = (n) => kept.has(n);
  window.paint = (f, W) => {
    const put = (n, a) => { const i = kept.get(n); const k = i.naturalWidth / W; g.globalAlpha = a; g.drawImage(i, f.view.x * k, f.view.y * k, f.view.width * k, f.view.height * k, 0, 0, c.width, c.height); };
    if (f.under !== undefined) put(f.under, 1);
    put(f.picture, f.mix);
    g.globalAlpha = 1;
    const k = c.width / f.view.width, x = (f.x - f.view.x) * k, y = (f.y - f.view.y) * k;
    if (f.press !== null) { g.beginPath(); g.arc(x, y, 14 + f.press * 34, 0, 7); g.lineWidth = 5; g.strokeStyle = 'rgba(109,40,217,' + (0.85 * (1 - f.press)).toFixed(3) + ')'; g.stroke(); }
    const s = f.press !== null && f.press < 0.5 ? 1.55 : 1.75;
    g.save(); g.translate(x, y); g.scale(s, s); g.beginPath();
    g.moveTo(0, 0); g.lineTo(0, 17); g.lineTo(4, 13.2); g.lineTo(6.7, 19.4); g.lineTo(9.4, 18.2); g.lineTo(6.7, 12.2); g.lineTo(12, 12.2); g.closePath();
    g.shadowColor = 'rgba(0,0,0,.35)'; g.shadowBlur = 6; g.shadowOffsetY = 2; g.fillStyle = '#111827'; g.fill(); g.shadowColor = 'transparent';
    g.lineWidth = 1.4; g.strokeStyle = '#ffffff'; g.stroke(); g.restore();
    return c.toDataURL('image/jpeg', 0.92).slice(23);
  };
})()`

const nap = (ms: number) => new Promise((r) => setTimeout(r, ms))

export class Screen {
  private acts: Act[] = []
  private pictures: Uint8Array[] = []
  private recording = false
  /** The last page error the browser reported: what a stopped demo says besides the missing button. */
  private pageError?: string

  private constructor(
    private readonly browser: Browser,
    readonly page: Page,
    private readonly base: string,
    private readonly stopped: () => void,
  ) {}

  /** This server's website, signed in with `token`; no first-time banners, light, and still (no moving decoration). */
  static async open(o: { base: string; token: string; stopped: () => void }): Promise<Screen> {
    const executablePath = ctx().config.chromePath
    if (!executablePath || !fs.existsSync(executablePath)) throw new Error('The browser that exports use isn’t on this server.')
    const puppeteer = (await import('puppeteer-core')).default
    const browser = await puppeteer.launch({
      executablePath,
      headless: true,
      protocolTimeout: 120_000,
      args: [...(process.platform === 'linux' ? ['--no-sandbox'] : []), '--disable-dev-shm-usage', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-sync', '--disable-background-networking', '--mute-audio', '--hide-scrollbars', '--font-render-hinting=none', `--window-size=${VIEW.width},${VIEW.height}`],
    })
    try {
      const page = await browser.newPage()
      await page.setViewport({ ...VIEW, deviceScaleFactor: 2 })
      await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }, { name: 'prefers-color-scheme', value: 'light' }])
      await browser.setCookie({ name: 'ps_session', value: o.token, domain: new URL(o.base).hostname, path: '/', httpOnly: true, expires: -1 } as Parameters<Browser['setCookie']>[0])
      const s = new Screen(browser, page, o.base, o.stopped)
      page.on('pageerror', (e) => (s.pageError = e instanceof Error ? e.message : String(e)))
      page.on('dialog', (d) => void d.accept().catch(() => undefined))
      return s
    } catch (err) {
      await browser.close().catch(() => undefined)
      throw err
    }
  }

  async close() {
    const proc = this.browser.process()
    await Promise.race([this.browser.close().catch(() => undefined), nap(3000)])
    if (proc && proc.exitCode === null) proc.kill('SIGKILL')
  }

  async go(path: string) {
    await this.page.goto(`${this.base}${path}`, { waitUntil: 'load', timeout: 60_000 })
    await this.page.waitForNetworkIdle({ idleTime: 600, timeout: 15_000 }).catch(() => undefined)
    await this.settle()
  }
  get path() {
    return new URL(this.page.url()).pathname
  }

  // ---- finding things ----

  private async handle(t: Target) {
    const want = t.css ? { css: t.css } : t.name instanceof RegExp ? { re: t.name.source, flags: t.name.flags } : { name: t.name }
    const h = await this.page.evaluateHandle(`(${FIND_JS})(${JSON.stringify(want)})`)
    return h.asElement() as import('puppeteer-core').ElementHandle<Element> | null
  }
  /** Is it on the screen now? */
  async sees(t: Target): Promise<boolean> {
    const h = await this.handle(t)
    await h?.dispose()
    return !!h
  }
  /** Wait for it, however long the job behind it takes. Not in the video. `or`: what ends the wait as a failure. */
  async until(t: Target, o: { minutes?: number; or?: Target } = {}) {
    const end = Date.now() + (o.minutes ?? 0.5) * 60_000
    // an error Producer shows is gone in seconds, long before the wait is over: kept, to say what went wrong
    let error = ''
    for (;;) {
      this.stopped()
      if (await this.sees(t)) return void (await this.settle())
      error = String(await this.page.evaluate(`(document.querySelector('.toast.error')?.innerText ?? '').replace(/\\s+/g, ' ').trim().slice(0, 220)`).catch(() => '')) || error
      if (o.or && (await this.sees(o.or))) throw new Error(`Producer said ${said(o.or)} where ${said(t)} was expected: ${await this.words()}`)
      if (Date.now() > end) throw new Error(`${said(t)} didn’t come up on the screen.${error ? ` Producer said: ${error}` : ''} It showed: ${await this.words()}${this.pageError ? ` (the page reported: ${this.pageError})` : ''}`)
      await nap(500)
    }
  }
  /** The first words on the screen (the open dialog's, when there is one): what a stopped demo says it saw. */
  private async words(): Promise<string> {
    return String(await this.page.evaluate(`(() => { const d = [...document.querySelectorAll('[role=dialog]')].pop() || document.querySelector('main') || document.body; return d.innerText.replace(/\\s+/g, ' ').trim().slice(0, 220) })()`).catch(() => ''))
  }
  /** Nothing moving and its pictures loaded, or three seconds. */
  async settle() {
    await nap(150)
    for (const end = Date.now() + 3000; Date.now() < end; await nap(100)) if (await this.page.evaluate(`(${SETTLED_JS})()`).catch(() => false)) break
  }
  private async box(t: Target): Promise<Box> {
    await this.until(t, { minutes: 0.25 })
    const h = await this.handle(t)
    if (!h) throw new Error(`${said(t)} isn’t on the screen.`)
    // out of sight (past the window's edge, or cut off by the box it scrolls in): scroll to it first, as a person would
    const hidden = await h.evaluate((e) => {
      const r = e.getBoundingClientRect()
      const at = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
      return !(at && (e.contains(at) || at.contains(e))) || r.height > window.innerHeight
    })
    if (hidden) {
      await h.evaluate((e) => e.scrollIntoView({ block: 'nearest' }))
      await nap(120)
      await this.see()
    }
    const b: Box = await h.evaluate((e) => {
      const r = e.getBoundingClientRect()
      return { x: r.x, y: r.y, width: r.width, height: r.height }
    })
    await h.dispose()
    return b
  }

  // ---- what goes in the video ----

  /** A new part starts here, on the screen as it is. */
  async begin() {
    this.acts = []
    this.pictures = []
    this.recording = true
    await this.see()
  }
  private async shoot(): Promise<number> {
    this.pictures.push(new Uint8Array(await this.page.screenshot({ type: 'jpeg', quality: 90, optimizeForSpeed: true })))
    return this.pictures.length - 1
  }
  /** The screen as it is now becomes the picture. */
  async see() {
    if (this.recording) this.acts.push({ kind: 'show', pictures: [await this.shoot()] })
  }
  hold(weight = 1) {
    this.acts.push({ kind: 'hold', weight })
  }
  async zoom(t: Target | null) {
    this.acts.push({ kind: 'zoom', box: t ? await this.box(t) : null })
  }
  /** The pointer goes to it. */
  async point(t: Target): Promise<Box> {
    const b = await this.box(t)
    const x = b.x + Math.min(b.width / 2, 220)
    const y = b.y + b.height / 2
    this.acts.push({ kind: 'move', x, y })
    await this.page.mouse.move(x, y)
    return { ...b, x, y }
  }
  /** Press it, and see what comes of it. */
  async press(t: Target, o: { button?: 'left' | 'right'; quiet?: boolean } = {}) {
    const { x, y } = await this.point(t)
    this.acts.push({ kind: 'press' })
    await this.page.mouse.click(x, y, { button: o.button ?? 'left' })
    if (o.quiet) return
    await this.settle()
    await this.see()
  }
  /** Type into a field, seen a few letters at a time. */
  async type(css: string, text: string) {
    await this.press({ css })
    // over what is there already, as a title filled in for you
    await this.page.keyboard.down('Control')
    await this.page.keyboard.press('KeyA')
    await this.page.keyboard.up('Control')
    const pictures: number[] = []
    const n = Math.min(18, Math.ceil(text.length / 4))
    for (let i = 0; i < n; i++) {
      await this.page.keyboard.type(text.slice(Math.round((i * text.length) / n), Math.round(((i + 1) * text.length) / n)))
      if (this.recording) pictures.push(await this.shoot())
    }
    if (pictures.length) this.acts.push({ kind: 'show', pictures, each: Math.min(0.16, Math.max(0.09, (text.length / n) * 0.03)) })
  }
  /** Read down a list, or the page: `by` of its own height. */
  async scroll(css: string | null, by = 0.7) {
    const js = (k: number) =>
      `(() => { const all = (${css ? `[...document.querySelectorAll(${JSON.stringify(css)})]` : '[...document.querySelectorAll("[role=dialog], [role=dialog] *")].length ? [...document.querySelectorAll("[role=dialog], [role=dialog] *")] : [...document.querySelectorAll("main, main *"), document.scrollingElement]'}); const e = all.filter((x) => x && x.scrollHeight > x.clientHeight + 24 && x.clientHeight > 120 && /auto|scroll/.test(getComputedStyle(x).overflowY + (x === document.scrollingElement ? 'auto' : ''))).sort((a, b) => b.clientHeight - a.clientHeight)[0]; if (!e) return false; if (e.__from === undefined) e.__from = e.scrollTop; const far = Math.min(e.scrollHeight - e.clientHeight - e.__from, e.clientHeight * ${by}); e.scrollTop = e.__from + far * ${k}; ${k === 1 ? 'delete e.__from;' : ''} return far > 8 })()`
    const pictures: number[] = []
    const N = 16
    for (let i = 1; i <= N; i++) {
      const k = i / N
      if (!(await this.page.evaluate(js(k === 1 ? 1 : k * k * (3 - 2 * k))))) return
      pictures.push(await this.shoot())
    }
    this.acts.push({ kind: 'show', pictures, each: 0.06 })
  }
  /** The part's picture for the listings: the screen as it is. */
  async still(): Promise<Uint8Array> {
    return new Uint8Array(await this.page.screenshot({ type: 'png' }))
  }

  /** Draw what was done as a video at `file`, laid out over `want` seconds. */
  async save(file: string, want: number): Promise<number> {
    this.recording = false
    if (this.acts.at(-1)?.kind !== 'hold') this.hold()
    const plan = planScreen(this.acts, want, VIEW)
    const frames = Math.max(1, Math.round(plan.seconds * FPS))
    const page = await this.browser.newPage()
    const enc = spawn(
      ctx().config.ffmpegPath,
      ['-hide_banner', '-nostdin', '-y', '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', file],
      { stdio: ['pipe', 'ignore', 'pipe'] },
    )
    let stderr = ''
    enc.stderr.on('data', (d: Buffer) => (stderr = (stderr + d.toString()).slice(-2000)))
    const done = new Promise<number>((resolve) => {
      enc.on('close', (c) => resolve(c ?? 1))
      enc.on('error', () => resolve(1))
    })
    enc.stdin.on('error', () => undefined)
    try {
      await page.evaluate(PAINT_JS)
      let last = ''
      let jpeg: Buffer = Buffer.alloc(0)
      const have = async (n: number | undefined) => {
        if (n !== undefined && !(await page.evaluate(`window.has(${n})`))) await page.evaluate(`window.give(${n}, ${JSON.stringify(`data:image/jpeg;base64,${Buffer.from(this.pictures[n]!).toString('base64')}`)})`)
      }
      for (let i = 0; i < frames; i++) {
        if (i % 15 === 0) this.stopped()
        const f: Frame = frameAt(plan, i / FPS)
        const key = JSON.stringify(f)
        if (key !== last) {
          await have(f.under)
          await have(f.picture)
          jpeg = Buffer.from((await page.evaluate(`window.paint(${key}, ${VIEW.width})`)) as string, 'base64')
          last = key
        }
        if (!enc.stdin.write(jpeg)) await new Promise((r) => enc.stdin.once('drain', r))
      }
      enc.stdin.end()
      if ((await done) !== 0) {
        log.warn('demo screen encode failed', { stderr })
        throw new Error('The screen recording could not be made into a video.')
      }
    } catch (err) {
      enc.kill('SIGKILL')
      throw err
    } finally {
      await page.close().catch(() => undefined)
      this.pictures = []
      this.acts = []
    }
    return frames / FPS
  }
}
