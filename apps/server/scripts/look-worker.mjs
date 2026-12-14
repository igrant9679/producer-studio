// Looks at pictures, and reads searches, for "find it in your footage" (roadmap step 17): SigLIP 2, a model that puts
// a picture and the words for it close together. Its own low-priority process: a picture takes a good part of a second
// of CPU, which would hold up every request if it ran in the server, and its memory goes back when it is let go.
//   request:  {"id":"1","type":"text","texts":["a whiteboard"]}
//             {"id":"2","type":"pictures","file":"/abs/frames.rgb","count":12}   (raw 24-bit RGB, SIDE×SIDE each)
//             {"type":"cancel","id":"2"}
//   reply:    {"id":"1","ok":true,"vectors":["<base64 float32, length 1>", ...]} | {"id":"1","ok":false,"error":"..."}
// A search goes ahead of waiting pictures: someone is watching it. Each half loads when first needed.
// Env: LOOK_MODEL_DIR (vision.onnx, text.onnx, tokenizer.json, tokenizer_config.json), LOOK_THREADS.
import { closeSync, openSync, readFileSync, readSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { createInterface } from 'node:readline'

const ort = createRequire(import.meta.url)('onnxruntime-node')
const DIR = process.env.LOOK_MODEL_DIR || ''
const THREADS = Math.max(1, Number(process.env.LOOK_THREADS) || 1)
const SIDE = 224
const MAX_TOKENS = 64

const send = (o) => process.stdout.write(JSON.stringify(o) + '\n')
const session = (file) => ort.InferenceSession.create(path.join(DIR, file), { intraOpNumThreads: THREADS, interOpNumThreads: 1 })

const once = (make) => {
  let p
  return () => (p ??= make().catch((e) => ((p = undefined), Promise.reject(e))))
}
const vision = once(() => session('vision.onnx'))
const text = once(async () => {
  const { PreTrainedTokenizer } = await import('@huggingface/transformers')
  const json = (f) => JSON.parse(readFileSync(path.join(DIR, f), 'utf8'))
  const tokenizer = new PreTrainedTokenizer(json('tokenizer.json'), json('tokenizer_config.json'))
  return { tokenizer, model: await session('text.onnx') }
})

/** A vector of length 1, as base64 of its 32-bit floats. */
function packed(data) {
  let s = 0
  for (const x of data) s += x * x
  const n = Math.sqrt(s) || 1
  const out = new Float32Array(data.length)
  for (let i = 0; i < out.length; i++) out[i] = data[i] / n
  return Buffer.from(out.buffer).toString('base64')
}

async function readTexts(texts) {
  const { tokenizer, model } = await text()
  const vectors = []
  for (const t of texts) {
    const { input_ids } = tokenizer([String(t).toLowerCase()], { padding: 'max_length', max_length: MAX_TOKENS, truncation: true })
    const out = await model.run({ input_ids: new ort.Tensor('int64', input_ids.data, input_ids.dims) })
    vectors.push(packed(out.pooler_output.data))
  }
  return vectors
}

async function lookAt(model, rgb) {
  const n = SIDE * SIDE
  const f = new Float32Array(3 * n)
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) f[c * n + i] = rgb[i * 3 + c] / 127.5 - 1
  const out = await model.run({ pixel_values: new ort.Tensor('float32', f, [1, 3, SIDE, SIDE]) })
  return packed(out.pooler_output.data)
}

const texts = []
const pictures = []
const cancelled = new Set()
const failed = (id, e) => send({ id, ok: false, error: String(e?.message || e) })

async function nextText() {
  const r = texts.shift()
  if (!r) return
  try {
    send({ id: r.id, ok: true, vectors: await readTexts(r.texts) })
  } catch (e) {
    failed(r.id, e)
  }
}

async function lookThrough(r) {
  const bytes = SIDE * SIDE * 3
  const vectors = []
  const fd = openSync(r.file, 'r')
  try {
    const model = await vision()
    const rgb = Buffer.alloc(bytes)
    for (let i = 0; i < r.count; i++) {
      while (texts.length) await nextText()
      if (cancelled.has(r.id)) throw new Error('Cancelled')
      if (readSync(fd, rgb, 0, bytes, i * bytes) !== bytes) throw new Error(`the pictures end at ${i} of ${r.count}`)
      vectors.push(await lookAt(model, rgb))
      // let a search (or a cancel) that came in meanwhile be read
      await new Promise((done) => setImmediate(done))
    }
  } finally {
    closeSync(fd)
  }
  return vectors
}

let busy = false
let closing = false
async function pump() {
  if (busy) return
  busy = true
  while (texts.length || pictures.length) {
    if (texts.length) {
      await nextText()
      continue
    }
    const r = pictures.shift()
    try {
      if (cancelled.has(r.id)) throw new Error('Cancelled')
      send({ id: r.id, ok: true, vectors: await lookThrough(r) })
    } catch (e) {
      failed(r.id, e)
    } finally {
      cancelled.delete(r.id)
    }
  }
  busy = false
  if (closing) process.exit(0)
}

const rl = createInterface({ input: process.stdin })
rl.on('line', (line) => {
  if (!line.trim()) return
  let r
  try {
    r = JSON.parse(line)
  } catch {
    return send({ ok: false, error: 'bad json' })
  }
  if (r.type === 'cancel') return void cancelled.add(r.id)
  if (r.type === 'text') texts.push(r)
  else if (r.type === 'pictures') pictures.push(r)
  else return failed(r.id, new Error(`unknown request ${r.type}`))
  void pump()
})
rl.on('close', () => {
  closing = true
  if (!busy) process.exit(0)
})
send({ type: 'hello', pid: process.pid })
