// Ours (not MathJax's): what scripts/build-mathjax.mjs bundles into mathjax.js for the AI-drawing sandbox
// ("Cut-outs, websites, physics and maths", part 6a). MathJax (Apache-2.0, `mathjax-full`) turns TeX into SVG with its
// own glyph outlines (no font files); `shapes` walks that SVG and returns its paths, rectangles and lines with their
// transforms, so the page can draw a formula on its 2D canvas synchronously, glyph by glyph, in any frame order.
import { mathjax } from 'mathjax-full/js/mathjax.js'
import { TeX } from 'mathjax-full/js/input/tex.js'
import { SVG } from 'mathjax-full/js/output/svg.js'
import { liteAdaptor } from 'mathjax-full/js/adaptors/liteAdaptor.js'
import { RegisterHTMLHandler } from 'mathjax-full/js/handlers/html.js'
import 'mathjax-full/js/input/tex/base/BaseConfiguration.js'
import 'mathjax-full/js/input/tex/ams/AmsConfiguration.js'
import 'mathjax-full/js/input/tex/newcommand/NewcommandConfiguration.js'
import 'mathjax-full/js/input/tex/boldsymbol/BoldsymbolConfiguration.js'
import 'mathjax-full/js/input/tex/color/ColorConfiguration.js'
import 'mathjax-full/js/input/tex/cancel/CancelConfiguration.js'
import 'mathjax-full/js/input/tex/braket/BraketConfiguration.js'
import 'mathjax-full/js/input/tex/mhchem/MhchemConfiguration.js'
import 'mathjax-full/js/input/tex/bbox/BboxConfiguration.js'
import 'mathjax-full/js/input/tex/enclose/EncloseConfiguration.js'

const PACKAGES = ['base', 'ams', 'newcommand', 'boldsymbol', 'color', 'cancel', 'braket', 'mhchem', 'bbox', 'enclose']

const adaptor = liteAdaptor()
RegisterHTMLHandler(adaptor)
const doc = mathjax.document('', { InputJax: new TeX({ packages: PACKAGES }), OutputJax: new SVG({ fontCache: 'none' }) })

const num = (v, d = 0) => {
  const n = parseFloat(v)
  return Number.isFinite(n) ? n : d
}
const mul = (a, b) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]]

/** An SVG transform list as one matrix [a, b, c, d, e, f]. */
export function parseTransform(s) {
  let m = [1, 0, 0, 1, 0, 0]
  const re = /(matrix|translate|scale|rotate)\s*\(([^)]*)\)/g
  let x
  while ((x = re.exec(String(s || '')))) {
    const v = x[2].split(/[\s,]+/).filter(Boolean).map(Number)
    let t = [1, 0, 0, 1, 0, 0]
    if (x[1] === 'matrix' && v.length === 6) t = v
    else if (x[1] === 'translate') t = [1, 0, 0, 1, v[0] || 0, v[1] || 0]
    else if (x[1] === 'scale') t = [v[0] ?? 1, 0, 0, v[1] ?? v[0] ?? 1, 0, 0]
    else if (x[1] === 'rotate') {
      const r = ((v[0] || 0) * Math.PI) / 180
      t = [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0]
    }
    m = mul(m, t)
  }
  return m
}

/**
 * A formula as shapes: { box: [minX, minY, width, height] (MathJax units, 1000 to the em, y down, the baseline at 0),
 * items: [{ m, fill, path | rect | line | text }] } in the order MathJax draws them (left to right, mostly).
 */
export function shapes(tex, display = true) {
  const node = doc.convert(String(tex), { display: display !== false, em: 16, ex: 8, containerWidth: 1280 })
  const items = []
  let box = [0, -1000, 1000, 1000]
  const walk = (n, m, fill, stroke, depth) => {
    const kind = adaptor.kind(n)
    if (kind === '#text' || kind === '#comment') return
    const at = (k) => adaptor.getAttribute(n, k)
    let mm = m
    if (kind === 'svg') {
      const vb = String(at('viewBox') || '').split(/[\s,]+/).map(Number)
      if (depth === 0 && vb.length === 4) box = vb
      else if (vb.length === 4 && vb[2] > 0 && vb[3] > 0) {
        const w = num(at('width'), vb[2]), h = num(at('height'), vb[3])
        mm = mul(mul(m, [1, 0, 0, 1, num(at('x')), num(at('y'))]), [w / vb[2], 0, 0, h / vb[3], -vb[0] * (w / vb[2]), -vb[1] * (h / vb[3])])
      } else if (depth > 0) mm = mul(m, [1, 0, 0, 1, num(at('x')), num(at('y'))])
    }
    if (at('transform')) mm = mul(mm, parseTransform(at('transform')))
    const f = at('fill') && at('fill') !== 'currentColor' ? at('fill') : fill
    const s = at('stroke') && at('stroke') !== 'currentColor' ? at('stroke') : stroke
    if (kind === 'path' && at('d')) items.push({ m: mm, fill: f, path: at('d') })
    else if (kind === 'rect') items.push({ m: mm, fill: f, rect: [num(at('x')), num(at('y')), num(at('width')), num(at('height'))] })
    else if (kind === 'line') items.push({ m: mm, fill: s ?? f, line: [num(at('x1')), num(at('y1')), num(at('x2')), num(at('y2')), num(at('stroke-width'), 40)] })
    else if (kind === 'text') items.push({ m: mm, fill: f, text: adaptor.textContent(n), size: num(at('font-size'), 1000), font: at('font-family') || 'serif', style: at('font-style') || '', weight: at('font-weight') || '' })
    if (kind !== 'text') for (const c of adaptor.childNodes(n)) walk(c, mm, f, s, depth + 1)
  }
  const svg = adaptor.childNodes(node).find((c) => adaptor.kind(c) === 'svg')
  if (!svg) throw new Error('MathJax gave no picture for ' + tex)
  walk(svg, [1, 0, 0, 1, 0, 0], undefined, undefined, 0)
  // written left to right, as a hand would (MathJax draws a root's contents before its sign, a fraction's bar last)
  const left = (it) => it.m[4] + it.m[0] * (it.rect ? it.rect[0] : it.line ? Math.min(it.line[0], it.line[2]) : 0)
  items.forEach((it, i) => { it.i = i })
  items.sort((a, b) => left(a) - left(b) || a.i - b.i)
  for (const it of items) delete it.i
  // a TeX mistake (a missing brace, an unknown command) is an error, so the drawing is fixed rather than shown in red
  const bad = /data-mjx-error="([^"]*)"/.exec(adaptor.outerHTML(node))
  return { box, items, error: bad ? `TeX could not be read (${bad[1]}): ${tex}` : undefined }
}
