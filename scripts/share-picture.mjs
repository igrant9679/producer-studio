// Makes the picture a shared link shows (apps/web/public/share.png, named in apps/web/index.html): the mark, one line, and
// the real editor beside it. Give it a photograph of the editor, taken at twice its size with only our own material in it:
//   node scripts/share-picture.mjs editor.png [left top width height]   (the part of it to show, in its own pixels)
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import sharp from 'sharp'

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(path.join(repo, 'apps', 'server', 'package.json'))
const puppeteer = require('puppeteer-core')
const [shot, ...part] = process.argv.slice(2)
if (!shot) throw new Error('Give the photograph of the editor: node scripts/share-picture.mjs editor.png [left top width height]')

const W = 1200
const H = 630
const box = { left: 520, top: 78, width: 740, radius: 16 }
const [left, top, width, height] = part.map(Number)
const cut = part.length === 4 ? sharp(shot).extract({ left, top, width, height }) : sharp(shot)
const editor = await cut.resize({ width: box.width * 2 }).png().toBuffer()
const mark = fs.readFileSync(path.join(repo, 'apps', 'web', 'public', 'favicon.svg'), 'utf8')
const font = (pkg, file) => `data:font/woff2;base64,${fs.readFileSync(path.join(repo, 'node_modules', '@fontsource', pkg, 'files', file)).toString('base64')}`

const page = `<!doctype html><meta charset="utf-8"><style>
@font-face{font-family:Head;src:url(${font('space-grotesk', 'space-grotesk-latin-700-normal.woff2')});font-weight:700}
@font-face{font-family:Body;src:url(${font('inter', 'inter-latin-400-normal.woff2')})}
*{margin:0;box-sizing:border-box}
body{width:${W}px;height:${H}px;overflow:hidden;position:relative;background:#0c0e14;color:#eef1f8;font-family:Body}
.glow{position:absolute;inset:0;background:radial-gradient(700px 520px at 78% 40%,rgba(124,92,255,.34),transparent 70%),radial-gradient(520px 420px at 8% 100%,rgba(255,90,95,.2),transparent 70%)}
.text{position:absolute;left:60px;top:0;height:100%;width:420px;display:flex;flex-direction:column;justify-content:center}
.mark{display:flex;align-items:center;gap:14px;font:700 27px Head;margin-bottom:34px}
.mark svg{width:50px;height:50px;border:1px solid #343d56;border-radius:12px}
h1{font:700 55px/1.06 Head;letter-spacing:-1.4px}
p{font-size:25px;line-height:1.4;color:#b4bbcd;margin-top:24px}
.shot{position:absolute;left:${box.left}px;top:${box.top}px;width:${box.width}px;border-radius:${box.radius}px;box-shadow:0 24px 70px rgba(0,0,0,.6),0 0 0 1px rgba(255,255,255,.14)}
</style><div class="glow"></div>
<img class="shot" src="data:image/png;base64,${editor.toString('base64')}">
<div class="text"><div class="mark">${mark}Producer Studio</div><h1>From a recording to a finished video.</h1><p>Cleaned up, captioned and narrated, with a full editor in your browser.</p></div>`

const chrome = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe'
const browser = await puppeteer.launch({ executablePath: chrome, headless: true })
try {
  const tab = await browser.newPage()
  await tab.setViewport({ width: W, height: H })
  await tab.setContent(page, { waitUntil: 'load' })
  await tab.evaluate(() => document.fonts.ready)
  const png = await sharp(await tab.screenshot()).png({ palette: true, quality: 92, compressionLevel: 9 }).toBuffer()
  const out = path.join(repo, 'apps', 'web', 'public', 'share.png')
  fs.writeFileSync(out, png)
  console.log(`${path.relative(repo, out)} (${Math.round(png.length / 1024)} KB)`)
} finally {
  await browser.close()
}
