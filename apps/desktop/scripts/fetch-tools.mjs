// Fill apps/desktop/build/tools with the offline tools the installer bundles:
//   whisper/        whisper-cli.exe + its DLLs, ggml-small.en.bin, and ggml-small-q5_1.bin (about 100 languages)
//   models/onnx-community/Kokoro-82M-v1.0-ONNX/   config, tokenizer, onnx/model_quantized.onnx
//   chrome/         chrome-headless-shell (this platform's) for HyperFrames rendering
//   look/           SigLIP 2 (vision.onnx, text.onnx, tokenizer): Find it in your footage searches what is seen (step 17)
// Local builds copy from existing installs (env overrides first, then the Producer 0.1 offline bundle and the
// HyperFrames browser cache). CI passes --download to fetch pinned upstream artefacts instead (see docs/desktop.md):
// every download is checked against the sha256 below before it is used, Hugging Face files come from a fixed commit
// (resolve/<sha>, never the movable `main`), and @puppeteer/browsers runs at an exact version.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromeLayout } from './release.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const dest = path.join(root, 'build', 'tools')
const download = process.argv.includes('--download')
const home = os.homedir()
const producerOffline = path.join(home, 'AppData', 'Local', 'Programs', 'Producer', 'resources', 'app', 'resources', 'offline')

// Pinned upstream sources for CI (--download). To move a pin: take the new release's asset digest from the GitHub
// release API, or the new Hugging Face commit (GET https://huggingface.co/api/models/<repo>/revision/main → sha) and
// each file's sha256 (POST https://huggingface.co/api/models/<repo>/paths-info/<sha> {"paths":[…]} → lfs.oid; small
// non-LFS files: sha256 of the file itself) — no need to download the large files to pin them.
const WHISPER_ZIP = {
  url: 'https://github.com/ggml-org/whisper.cpp/releases/download/v1.7.6/whisper-bin-x64.zip',
  sha256: '0d2eca299c248f965bd0341bcb219db4b433c7f0c0ce2200d4df85765e8156a9',
}
const WHISPER_REPO = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1'
const WHISPER_MODEL = { url: `${WHISPER_REPO}/ggml-small.en.bin`, sha256: 'c6138d6d58ecc8322097e0f987c32f1be8bb0a18532a3f88f734d1bbf9c41e5d' }
// the same model for every language, 5-bit (190 MB), as the website has beside the English one (roadmap step 11b)
const WHISPER_MODEL_MULTI = { url: `${WHISPER_REPO}/ggml-small-q5_1.bin`, sha256: 'ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb' }
const KOKORO_REPO = 'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/1939ad2a8e416c0acfeecc08a694d14ef25f2231'
const KOKORO_FILES = {
  'config.json': 'df34b4f930b23447cd4dc410fabfb42eb3f24e803e6c3f97d618fb359380a36f',
  'tokenizer.json': '77a02c8e164413299b4b4c403b14f8e0e1c1b727db4d46a09d6327b861060a34',
  'tokenizer_config.json': 'be1cb066d6ef6b074b3f15e6a6dd21ac88ff3cdaedf325f0aaed686c70f75d20',
  'onnx/model_quantized.onnx': 'fbae9257e1e05ffc727e951ef9b9c98418e6d79f1c9b6b13bd59f5c9028a1478',
}
// the version the repo's lockfile already resolves (via hyperframes / puppeteer-core); Chrome for Testing publishes no
// checksums, so the browser itself is pinned by version and fetched over https from Google's storage
// the picture model the website has had since roadmap step 17 (Apache-2.0): the picture half in 4 bits, the words half
// in 8, at the same commit and pins as the Dockerfile's
const LOOK_REPO = 'https://huggingface.co/onnx-community/siglip2-base-patch16-224-ONNX/resolve/dedd1e35000301332db9d8d769b3c0f9d5af72ad'
const LOOK_FILES = {
  'vision.onnx': ['onnx/vision_model_q4.onnx', '03e61be280fb24114facd87a1e1e6b2b654aad49845686da2f930c72740914aa'],
  'text.onnx': ['onnx/text_model_quantized.onnx', '3a0603d3a00c05a80a6ded4743c16aaac7b1e62cdcc7e362e7ce418659b96400'],
  'tokenizer.json': ['tokenizer.json', 'cb9140fae3ac5122c972d37adf83e1248471a38147ad76f8215c8872c6fd8322'],
  'tokenizer_config.json': ['tokenizer_config.json', '7c3a247599e741bceba1a3fe0285aea88d1044dc1fad2caa1e48cdd9fd25f630'],
}
const PUPPETEER_BROWSERS = '@puppeteer/browsers@3.2.3'
const CHROME_VERSION = process.env.CHROME_HEADLESS_SHELL_VERSION || '152.0.7977.30'

// this platform's chrome-headless-shell (win64, linux64, mac-x64 / mac-arm64)
const CHROME = chromeLayout(process.platform, process.arch)
const exists = (p) => p && fs.existsSync(p)
const firstDir = (...ps) => ps.find((p) => exists(p))

async function sha256File(file) {
  const h = createHash('sha256')
  for await (const chunk of fs.createReadStream(file)) h.update(chunk)
  return h.digest('hex')
}

/** Download to `file`, streaming through sha256; the file only appears under its name if the hash matches. */
async function fetchVerified({ url, sha256 }, file) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const res = await fetch(url, { redirect: 'follow' })
  if (!res.ok || !res.body) throw new Error(`${url} → HTTP ${res.status}`)
  const tmp = `${file}.part`
  const h = createHash('sha256')
  const out = fs.createWriteStream(tmp)
  try {
    for await (const chunk of res.body) {
      h.update(chunk)
      if (!out.write(chunk)) await new Promise((r) => out.once('drain', r))
    }
  } finally {
    await new Promise((r) => out.end(r))
  }
  const got = h.digest('hex')
  if (got !== sha256) {
    fs.rmSync(tmp, { force: true })
    throw new Error(`${url}: sha256 ${got} does not match the pinned ${sha256}`)
  }
  fs.renameSync(tmp, file)
}

/** In --download mode a cached file must still match its pin (a stale or tampered CI cache is fetched again). */
async function cachedOk(file, sha256) {
  if (!exists(file)) return false
  if (!download) return true
  if ((await sha256File(file)) === sha256) return true
  console.warn(`${path.relative(dest, file)}: cached copy doesn't match its pinned sha256; fetching it again`)
  fs.rmSync(file, { force: true })
  return false
}

/** Both speech models, each fetched unless a copy matching its pin is already there. */
async function whisperModels(model, multi) {
  let fetched = 0
  for (const [pin, file] of [
    [WHISPER_MODEL, model],
    [WHISPER_MODEL_MULTI, multi],
  ]) {
    if (await cachedOk(file, pin.sha256)) continue
    await fetchVerified(pin, file)
    fetched++
  }
  return fetched
}

async function whisper() {
  const out = path.join(dest, 'whisper')
  const model = path.join(out, 'ggml-small.en.bin')
  const multi = path.join(out, 'ggml-small-q5_1.bin')
  fs.mkdirSync(out, { recursive: true })
  const windows = process.platform === 'win32'
  const exe = windows ? 'whisper-cli.exe' : 'whisper-cli'
  if (download && windows) {
    // the CLI zip is small: fetched and checked every run, so the binaries always come out of the pinned release
    const zip = path.join(os.tmpdir(), 'whisper-bin-x64.zip')
    await fetchVerified(WHISPER_ZIP, zip)
    // the zip also holds the release's demos and tests (bench, stream, talk-llama, wchess…): keep the CLI and its
    // libraries only, next to the model, as a local build does
    const unzipped = path.join(os.tmpdir(), 'whisper-bin-x64')
    fs.rmSync(unzipped, { recursive: true, force: true })
    // Windows' own tar reads zips. (Expand-Archive broke on the build runners in Nov 2026: Windows PowerShell started
    // from a PowerShell 7 step loads PowerShell 7's Archive module, which fails, and v0.7.2's first build shipped
    // without the CLI while this step said "ok".)
    fs.mkdirSync(unzipped, { recursive: true })
    execFileSync(path.join(process.env.SystemRoot || 'C:/Windows', 'System32', 'tar.exe'), ['-xf', zip, '-C', unzipped])
    const bin = exists(path.join(unzipped, 'Release', exe)) ? path.join(unzipped, 'Release') : unzipped
    fs.rmSync(path.join(out, 'Release'), { recursive: true, force: true })
    for (const f of fs.readdirSync(bin)) if (f === exe || /\.dll$/i.test(f)) fs.copyFileSync(path.join(bin, f), path.join(out, f))
    fs.rmSync(unzipped, { recursive: true, force: true })
    if (!exists(path.join(out, exe))) throw new Error(`whisper: ${exe} was not in the release zip after unzipping it`)
    return (await whisperModels(model, multi)) ? 'ok' : 'ok (models cached)'
  }
  // Linux / macOS: whisper.cpp publishes no prebuilt CLI there, so the models are fetched and the CLI comes from a local
  // build (WHISPER_DIR); without one the app ships without transcription and its tool check says so
  if (download) await whisperModels(model, multi)
  if (exists(path.join(out, exe)) && exists(model)) return 'cached'
  const src = firstDir(process.env.WHISPER_DIR, windows ? path.join(producerOffline, 'tools', 'whisper') : undefined)
  if (!src) {
    if (windows) throw new Error('whisper not found: set WHISPER_DIR or run with --download')
    console.warn('whisper: no whisper-cli for this platform (build whisper.cpp and set WHISPER_DIR): the app will ship without transcription')
    return 'skipped'
  }
  const bin = exists(path.join(src, 'Release', exe)) ? path.join(src, 'Release') : exists(path.join(src, 'build', 'bin', exe)) ? path.join(src, 'build', 'bin') : src
  // the CLI and its libraries only (no tests, demos or other tools)
  for (const f of fs.readdirSync(bin)) if (f === exe || /\.(dll|dylib|so(\.\d+)*)$/i.test(f)) fs.copyFileSync(path.join(bin, f), path.join(out, f))
  if (!windows) fs.chmodSync(path.join(out, exe), 0o755)
  if (exists(path.join(src, 'ggml-small.en.bin'))) fs.copyFileSync(path.join(src, 'ggml-small.en.bin'), model)
  if (!exists(model)) throw new Error(`whisper model not found: put ggml-small.en.bin in ${src} or run with --download`)
  if (exists(path.join(src, 'ggml-small-q5_1.bin'))) fs.copyFileSync(path.join(src, 'ggml-small-q5_1.bin'), multi)
  else console.warn(`whisper: no ggml-small-q5_1.bin in ${src}: the app will hear English only`)
  return 'ok'
}

async function kokoro() {
  const rel = path.join('models', 'onnx-community', 'Kokoro-82M-v1.0-ONNX')
  const out = path.join(dest, rel)
  if (download) {
    let fetched = 0
    for (const [f, sha256] of Object.entries(KOKORO_FILES)) {
      const file = path.join(out, f)
      if (await cachedOk(file, sha256)) continue
      await fetchVerified({ url: `${KOKORO_REPO}/${f}`, sha256 }, file)
      fetched++
    }
    return fetched ? 'ok' : 'cached'
  }
  if (exists(path.join(out, 'onnx', 'model_quantized.onnx'))) return 'cached'
  const src = firstDir(process.env.KOKORO_DIR, path.join(producerOffline, rel))
  if (!src) throw new Error('Kokoro model not found: set KOKORO_DIR or run with --download')
  fs.cpSync(src, out, { recursive: true })
  return 'ok'
}

/** The picture model: fetched and checked (--download), else copied from LOOK_DIR, else left out (a warning). */
async function look() {
  const out = path.join(dest, 'look')
  if (download) {
    let fetched = 0
    for (const [f, [from, sha256]] of Object.entries(LOOK_FILES)) {
      const file = path.join(out, f)
      if (await cachedOk(file, sha256)) continue
      await fetchVerified({ url: `${LOOK_REPO}/${from}`, sha256 }, file)
      fetched++
    }
    return fetched ? 'ok' : 'cached'
  }
  if (Object.keys(LOOK_FILES).every((f) => exists(path.join(out, f)))) return 'cached'
  const src = firstDir(process.env.LOOK_DIR)
  if (!src) {
    console.warn('look: no picture model (set LOOK_DIR or run with --download): Find it in your footage will search names and words only')
    return 'skipped'
  }
  fs.mkdirSync(out, { recursive: true })
  for (const f of Object.keys(LOOK_FILES)) fs.copyFileSync(path.join(src, f), path.join(out, f))
  return 'ok'
}

function newestChrome(base) {
  if (!exists(base)) return undefined
  const dirs = fs.readdirSync(base).filter((d) => d.startsWith(CHROME.cachePrefix)).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
  for (const d of dirs) {
    const p = path.join(base, d, CHROME.folder)
    if (exists(path.join(p, CHROME.exe))) return p
  }
  return undefined
}

async function chrome() {
  const out = path.join(dest, 'chrome')
  if (exists(path.join(out, CHROME.exe))) return 'cached'
  let src = process.env.CHROME_DIR || newestChrome(path.join(home, '.cache', 'hyperframes', 'chrome', 'chrome-headless-shell'))
  if (!src && download) {
    const cache = path.join(os.tmpdir(), 'ps-chrome')
    execFileSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['--yes', PUPPETEER_BROWSERS, 'install', `chrome-headless-shell@${CHROME_VERSION}`, '--path', cache], { stdio: 'inherit', shell: process.platform === 'win32' })
    src = newestChrome(path.join(cache, 'chrome-headless-shell'))
  }
  if (!src) throw new Error('chrome-headless-shell not found: set CHROME_DIR or run with --download')
  fs.cpSync(src, out, { recursive: true })
  return 'ok'
}

fs.mkdirSync(dest, { recursive: true })
for (const [name, fn] of [
  ['whisper', whisper],
  ['kokoro', kokoro],
  ['chrome', chrome],
  ['look', look],
]) {
  const r = await fn()
  console.log(`${name}: ${r}`)
}
