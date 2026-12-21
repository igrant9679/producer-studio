// A brand kit from a website (roadmap step 34): a public page opened behind the guard (media/webCapture.ts), its colours,
// fonts, name, words and logo read, and handed to core's siteBrand, which makes the suggestion. The logo is a picture
// of what the page draws (every other thing on the page hidden), never the site's file: an SVG's script or a tracking
// address can't come along. The 'brand.site' job; nothing goes into a kit here.
import fs from 'node:fs'
import path from 'node:path'
import type { Page } from 'puppeteer-core'
import { type SiteBrand, type SiteReading, relativeLuminance, siteBrand } from '@producer/core'
import { siteTone } from '../ai/brandTone'
import { ctx } from '../context'
import type { JobContext } from '../jobs/worker'
import { log } from '../log'
import { tmpDir } from '../services/assets'
import { imageColours, withoutBlends } from '../services/palette'
import { PREPARE_JS, withPublicPage } from './webCapture'
import type { GuardOptions } from './webGuard'

export const BRAND_SITE_JOB = 'brand.site'

export interface BrandSiteInput {
  workspaceId: string
  url: string
  /** The space's AI says how the site talks. */
  tone: boolean
}
/** The suggestion; its pictures are at /api/workspaces/:id/brand/site/:jobId/{page.jpg,logo.png}. */
export type BrandSiteResult = SiteBrand

const VIEW = { width: 1280, height: 900 }
/** How far down the page is read, in screens. */
const SCREENS = 6
const LIMIT_MS = 75_000
/** The longer side of the logo's picture, in pixels. */
const LOGO_SIDE = 800
/** What of the page's words the AI is given. */
const WORDS_MAX = 6000

/** Tests: a guard of their own. Never set in production. */
let testGuard: GuardOptions | undefined
export function setBrandSiteGuardForTests(g: GuardOptions | undefined) {
  testGuard = g
}
export const brandSiteGuard = () => testGuard

interface RawLogo {
  from: 'logo' | 'icon'
  on: string
}
interface RawReading extends SiteReading {
  logo?: RawLogo
}

/**
 * Reads the page as it is drawn: the colours of its buttons, links, headings, words and sections (a gradient gives its
 * own colours), the fonts it asks for, its names and words. Marks the logo with data-ps-logo.
 */
const READ_JS = `(screens) => {
  const cv = document.createElement('canvas'); cv.width = cv.height = 1;
  const g = cv.getContext('2d', { willReadFrequently: true });
  const cache = new Map();
  // any CSS colour (rgb, oklch, color(...)) as [hex, alpha]
  const colour = (c) => {
    if (!c) return null;
    if (cache.has(c)) return cache.get(c);
    g.clearRect(0, 0, 1, 1); g.fillStyle = '#000'; g.fillStyle = c; g.fillRect(0, 0, 1, 1);
    const d = g.getImageData(0, 0, 1, 1).data;
    const out = d[3] < 153 ? null : '#' + [d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, '0')).join('');
    cache.set(c, out);
    return out;
  };
  const gradient = (img) => /gradient\\(/.test(img || '') ? [...img.matchAll(/(?:rgba?|hsla?|oklch|oklab|lab|lch|color)\\([^()]*\\)|#[0-9a-f]{3,8}\\b/gi)].map((m) => colour(m[0])).filter(Boolean).slice(0, 3) : [];
  const max = innerHeight * screens;
  const box = (el) => { const r = el.getBoundingClientRect(); return { x: r.left, y: r.top + scrollY, w: r.width, h: r.height }; };
  const seen = (el) => { const r = box(el); if (r.w < 2 || r.h < 2 || r.y > max || r.y + r.h < 0 || r.x > innerWidth || r.x + r.w < 0) return false; const s = getComputedStyle(el); return s.visibility !== 'hidden' && s.display !== 'none' && +s.opacity > 0.05; };
  const text = (el) => (el.innerText || '').replace(/\\s+/g, ' ').trim();
  const found = new Map();
  const add = (hex, place, n) => { if (!hex || !(n > 0)) return; const k = hex + place; found.set(k, { hex, place, n: (found.get(k)?.n || 0) + n }); };
  const behind = (el) => { for (let e = el; e; e = e.parentElement) { const s = getComputedStyle(e); const c = colour(s.backgroundColor) || gradient(s.backgroundImage)[0]; if (c) return c; } return '#ffffff'; };

  for (const el of [...document.querySelectorAll('button, a, [role="button"], input[type="submit"], input[type="button"]')].slice(0, 1500)) {
    if (!seen(el)) continue;
    const s = getComputedStyle(el), r = box(el);
    const fill = colour(s.backgroundColor), grad = gradient(s.backgroundImage);
    if ((fill || grad.length) && r.w >= 48 && r.w <= 520 && r.h >= 22 && r.h <= 110 && (text(el) || el.value)) {
      // the button that asks for something is bigger than a tab or a tag
      const n = Math.min(2, (r.w * r.h) / 6000);
      if (grad.length) for (const c of grad) add(c, 'buttons', n / grad.length); else if (fill !== behind(el.parentElement || el)) add(fill, 'buttons', n);
    } else if (el.tagName === 'A' && !el.querySelector('img, svg') && text(el)) add(colour(s.color), 'links', 0.5);
  }
  let head = null;
  for (const el of [...document.querySelectorAll('h1, h2, h3')].slice(0, 200)) {
    if (!seen(el) || !text(el)) continue;
    const s = getComputedStyle(el);
    add(colour(s.webkitTextFillColor) || colour(s.color) || gradient(s.backgroundImage)[0], 'headings', 1);
    const size = parseFloat(s.fontSize) + (el.tagName === 'H1' ? 1000 : 0);
    if (!head || size > head.size) head = { size, font: s.fontFamily };
  }
  const bodies = new Map();
  for (const el of [...document.querySelectorAll('p, li, dd')].slice(0, 800)) {
    if (!seen(el)) continue;
    const t = text(el); if (t.length < 40) continue;
    const s = getComputedStyle(el);
    add(colour(s.color), 'text', Math.min(1, t.length / 300));
    bodies.set(s.fontFamily, (bodies.get(s.fontFamily) || 0) + t.length);
  }
  const ground = behind(document.body);
  add(ground, 'page', 3);
  for (const el of [...document.querySelectorAll('header, footer, section, main, nav, article, body > div, body > div > div, body > div > div > div, main > *, main > * > *')].slice(0, 1500)) {
    if (!seen(el)) continue;
    const r = box(el); if (r.w < innerWidth * 0.6 || r.h < 60) continue;
    const s = getComputedStyle(el);
    const share = Math.min(1.5, (r.w * Math.min(r.h, max - r.y)) / (innerWidth * innerHeight));
    const c = colour(s.backgroundColor), grad = gradient(s.backgroundImage);
    if (c && c !== ground) add(c, 'sections', share);
    for (const x of grad) add(x, 'sections', share / grad.length);
  }
  for (const m of document.querySelectorAll('meta[name="theme-color"]')) if (!m.media || matchMedia(m.media).matches) { add(CSS.supports('color', m.content) ? colour(m.content) : null, 'theme', 1); break; }

  const meta = (q) => (document.querySelector(q)?.getAttribute('content') || '').trim() || undefined;
  let orgName;
  for (const s of [...document.querySelectorAll('script[type="application/ld+json"]')].slice(0, 20)) {
    try {
      const walk = (o, d) => { if (!o || typeof o !== 'object' || d > 5 || orgName) return; if (Array.isArray(o)) return o.slice(0, 50).forEach((x) => walk(x, d + 1)); if (/Organization|LocalBusiness|Corporation|Store/.test(String(o['@type'])) && typeof o.name === 'string') { orgName = o.name.slice(0, 120); return; } if (o['@graph']) walk(o['@graph'], d + 1); if (o.publisher) walk(o.publisher, d + 1); };
      walk(JSON.parse(s.textContent || ''), 0);
    } catch { /* not JSON */ }
  }

  // the logo: a picture near the top that says it is one, or sits in the header and leads home
  const says = (el) => [el.id, el.getAttribute('class'), el.getAttribute('alt'), el.getAttribute('src'), el.getAttribute('aria-label'), el.getAttribute('title')].join(' ');
  let best = null;
  for (const el of [...document.querySelectorAll('img, svg, [class*="logo" i], [id*="logo" i]')].slice(0, 800)) {
    if (!seen(el) || el.closest('svg') !== (el.tagName.toLowerCase() === 'svg' ? el : null)) continue;
    const pic = /^(img|svg)$/i.test(el.tagName);
    if (!pic && (!/url\\(/.test(getComputedStyle(el).backgroundImage) || el.querySelector('img, svg'))) continue;
    const r = box(el);
    if (r.w < 20 || r.h < 12 || r.w > 640 || r.h > 260 || r.y > innerHeight * 1.2 || r.w / r.h > 14) continue;
    let score = 0;
    const up = [el, el.parentElement, el.parentElement?.parentElement].filter(Boolean);
    if (up.some((e) => /logo|brand/i.test(says(e)))) score += 5;
    const a = el.closest('a');
    if (a) { try { const u = new URL(a.href, location.href); if (u.origin === location.origin && /^\\/(index\\.\\w+)?([a-z]{2}(-[a-z]{2})?\\/?)?$/i.test(u.pathname)) score += 4; else if (u.origin !== location.origin) score -= 4; } catch { /* no address */ } }
    if (el.closest('header, nav, [role="banner"], [class*="header" i], [class*="navbar" i]')) score += 3;
    if (r.y < 160) score += 2;
    if (r.x < innerWidth * 0.5) score += 1;
    if (r.w < 36 && r.h < 36) score -= 2;
    // a wall of customers' logos
    if (el.closest('[class*="client" i], [class*="partner" i], [class*="customer" i], [class*="sponsor" i], [class*="marquee" i], footer')) score -= 6;
    if (score >= 5 && (!best || score > best.score)) best = { el, score };
  }
  let logo, logoAlt;
  if (best) {
    best.el.setAttribute('data-ps-logo', '1');
    logo = { from: 'logo', on: behind(best.el) };
    logoAlt = (best.el.getAttribute('alt') || best.el.getAttribute('aria-label') || best.el.querySelector?.('title')?.textContent || '').trim().slice(0, 120) || undefined;
  }

  const words = [];
  let n = 0;
  for (const el of document.querySelectorAll('h1, h2, h3, p, blockquote')) {
    if (n > ${WORDS_MAX}) break;
    if (!seen(el) || el.closest('nav, footer, [class*="cookie" i], [class*="consent" i]')) continue;
    const t = text(el).slice(0, 500);
    if (t.length < (/^H/.test(el.tagName) ? 3 : 25) || words.includes(t)) continue;
    words.push(t); n += t.length;
  }
  const desc = meta('meta[name="description"]') || meta('meta[property="og:description"]');
  if (desc) words.unshift(desc.slice(0, 500));
  return {
    title: document.title.slice(0, 300), siteName: meta('meta[property="og:site_name"]') || meta('meta[name="application-name"]'), orgName, logoAlt,
    colours: [...found.values()], headlineFont: head?.font, bodyFont: [...bodies.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || getComputedStyle(document.body).fontFamily,
    loadedFonts: [...new Set([...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family.replace(/^["']|["']$/g, '')))].slice(0, 60), words, logo,
  };
}`

/** No logo in the header: the site's icon, the biggest it names, drawn at the top of the page and marked. */
const ICON_JS = `async () => {
  const size = (l) => Math.max(0, ...(l.getAttribute('sizes') || '').split(/\\s+/).map((s) => parseInt(s) || 0)) || (/svg/i.test(l.type + l.href) ? 512 : /apple/i.test(l.rel) ? 180 : 32);
  document.querySelectorAll('[data-ps-logo]').forEach((e) => e.removeAttribute('data-ps-logo'));
  const links = [...document.querySelectorAll('link[rel~="icon" i], link[rel="apple-touch-icon" i], link[rel="apple-touch-icon-precomposed" i]')].sort((a, b) => size(b) - size(a)).slice(0, 3);
  for (const l of links) {
    const img = new Image();
    img.src = l.href;
    try { await Promise.race([img.decode(), new Promise((_, no) => setTimeout(no, 5000))]); } catch { continue; }
    if (img.naturalWidth && img.naturalWidth < 48) continue;
    img.setAttribute('data-ps-logo', '1');
    img.style.cssText = 'position:absolute;left:0;top:0;width:180px;height:auto;z-index:2147483647';
    document.body.appendChild(img);
    return true;
  }
  return false;
}`

/** Everything but the logo hidden, nothing behind it, so a screenshot of it has a clear background. */
const LOGO_ONLY = `html, body { background: transparent !important; }
*, *::before, *::after { visibility: hidden !important; transition: none !important; animation: none !important; }
[data-ps-logo], [data-ps-logo] * { visibility: visible !important; }`

/** Where a reading's pictures are kept while the person decides. */
export const sitePicturesPrefix = (workspaceId: string) => `ws/${workspaceId}/brand-site/`
export const SITE_PICTURES = { 'page.jpg': 'image/jpeg', 'logo.png': 'image/png' } as const
export const sitePictureKey = (workspaceId: string, jobId: string, file: keyof typeof SITE_PICTURES) => `${sitePicturesPrefix(workspaceId)}${jobId}/${file}`
const KEEP_MS = 24 * 3600_000

/** The pictures of readings more than a day old go when the space reads another site. */
async function clearOld(workspaceId: string) {
  const s = ctx().storage
  if (!s.list) return
  for await (const o of s.list(sitePicturesPrefix(workspaceId))) if (o.mtimeMs < Date.now() - KEEP_MS) await s.delete(o.key)
}

/**
 * A picture of the marked logo with a clear background, drawn again larger (a small header logo has to do for a whole
 * video), its colours added to the reading. Undefined when nothing is drawn or the page fights back: the rest stands.
 */
async function takeLogo(page: Page, file: string, raw: RawReading, signal?: AbortSignal): Promise<SiteBrand['logo']> {
  try {
    await page.evaluate(`((css) => { const s = new CSSStyleSheet(); s.replaceSync(css); document.adoptedStyleSheets = [...document.adoptedStyleSheets, s]; })(${JSON.stringify(LOGO_ONLY)})`)
    const box = await (await page.$('[data-ps-logo]'))?.boundingBox()
    if (!box || box.width < 8 || box.height < 8) return undefined
    const scale = Math.max(1, Math.min(10, LOGO_SIDE / Math.max(box.width, box.height)))
    fs.writeFileSync(file, (await page.screenshot({ type: 'png', omitBackground: true, captureBeyondViewport: true, clip: { ...box, scale } })) as Uint8Array)
    const colours = withoutBlends(await imageColours(file, 5, { sharp: true }))
    if (!colours.length) return undefined
    colours.forEach((hex, i) => raw.colours.push({ hex, place: 'logo', n: 2 / (i + 1) }))
    const from = raw.logo!.from
    // a white icon must not be shown on white
    const on = from === 'icon' && colours.every((c) => relativeLuminance(c) > 0.85) ? '#111111' : raw.logo!.on
    return { from, width: Math.round(box.width * scale), height: Math.round(box.height * scale), on }
  } catch (err) {
    if (signal?.aborted || !page.browser().connected) throw err
    log.info('brand from a website: no logo', { err })
    return undefined
  }
}

export interface PageBrand {
  brand: SiteBrand
  words: string[]
  /** Files in the folder given: a small picture of the top of the page, and the logo. */
  shot: string
  logo?: string
}

/** Opens the page and reads its brand. Throws a plain HttpError when the page can't be opened. */
export async function readPageBrand(o: { url: string; dir: string; signal?: AbortSignal; guard?: GuardOptions; onProgress?: (f: number, m: string) => void }): Promise<PageBrand> {
  const shot = path.join(o.dir, 'page.jpg')
  const logoFile = path.join(o.dir, 'logo.png')
  const read = await withPublicPage({ url: o.url, ...VIEW, signal: o.signal, guard: o.guard, limitMs: LIMIT_MS, tooLong: 'The website took too long to read.', onOpening: () => o.onProgress?.(0.05, 'Opening the page') }, async ({ page }) => {
    o.onProgress?.(0.35, 'Reading its colours and fonts')
    // down and back up once, so what loads as it comes into view is there
    await page.evaluate(`(${PREPARE_JS})(${SCREENS})`)
    await page.evaluate('window.scrollTo(0, 0)')
    await page.waitForNetworkIdle({ idleTime: 500, timeout: 4_000 }).catch(() => undefined)
    await page.evaluate('document.fonts.ready.then(() => true)').catch(() => undefined)
    fs.writeFileSync(shot, (await page.screenshot({ type: 'jpeg', quality: 70 })) as Uint8Array)
    const raw = (await page.evaluate(`(${READ_JS})(${SCREENS})`)) as RawReading
    const url = page.url()
    // the header's logo; when there is none, or nothing of it is drawn (a name shown only on hover), the site's icon
    let logo: SiteBrand['logo']
    if (raw.logo) o.onProgress?.(0.6, 'Taking the logo')
    if (raw.logo) logo = await takeLogo(page, logoFile, raw, o.signal)
    if (!logo && (await page.evaluate(`(${ICON_JS})()`).catch(() => false))) logo = await takeLogo(page, logoFile, { ...raw, logo: { from: 'icon', on: '#ffffff' } }, o.signal)
    return { raw, url, logo }
  })
  const { raw, url, logo } = read
  return { brand: siteBrand(raw, url, logo), words: raw.words, shot, ...(logo ? { logo: logoFile } : {}) }
}

/** 'brand.site': reads a website's brand and keeps its two pictures for the person to look at. */
export async function brandSiteJob(jc: JobContext): Promise<BrandSiteResult> {
  const i = jc.job.input as unknown as BrandSiteInput
  const dir = tmpDir('brand-site')
  try {
    const r = await readPageBrand({ url: i.url, dir, signal: jc.signal, onProgress: (f, m) => jc.progress(f, m), ...(testGuard ? { guard: testGuard } : {}) })
    jc.check()
    await clearOld(i.workspaceId).catch((err: unknown) => log.warn('old website pictures not cleared', { err }))
    await ctx().storage.putFile(sitePictureKey(i.workspaceId, jc.job.id, 'page.jpg'), r.shot, 'image/jpeg')
    if (r.logo) await ctx().storage.putFile(sitePictureKey(i.workspaceId, jc.job.id, 'logo.png'), r.logo, 'image/png')
    if (!i.tone) return r.brand
    jc.progress(0.75, 'Your AI is reading how it talks')
    return { ...r.brand, ...(await siteTone(i.workspaceId, r.words, r.brand.name?.value, jc.signal)) }
  } finally {
    fs.rm(dir, { recursive: true, force: true }, () => undefined)
  }
}
