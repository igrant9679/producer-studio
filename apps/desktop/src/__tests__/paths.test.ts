// What the packaged app tells its engine about the bundled tools (paths.ts).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { isPackaged: true } }))

let root: string
const proc = process as unknown as { resourcesPath?: string }
const before = proc.resourcesPath

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-paths-'))
  proc.resourcesPath = root
  fs.mkdirSync(path.join(root, 'tools', 'whisper'), { recursive: true })
})
afterEach(() => {
  proc.resourcesPath = before
  fs.rmSync(root, { recursive: true, force: true })
})
const put = (name: string) => fs.writeFileSync(path.join(root, 'tools', 'whisper', name), '')

describe('the bundled speech models', () => {
  it('hands the engine the English model and the one for other languages', async () => {
    for (const f of ['whisper-cli.exe', 'ggml-small.en.bin', 'ggml-small-q5_1.bin']) put(f)
    const { layout } = await import('../paths')
    const env = layout().serverEnv
    expect(env.WHISPER_MODEL).toBe(path.join(root, 'tools', 'whisper', 'ggml-small.en.bin'))
    expect(env.WHISPER_MODEL_MULTI).toBe(path.join(root, 'tools', 'whisper', 'ggml-small-q5_1.bin'))
  })

  it('names no second model when it isn’t there', async () => {
    for (const f of ['whisper-cli.exe', 'ggml-small.en.bin']) put(f)
    const { layout } = await import('../paths')
    const env = layout().serverEnv
    expect(env.WHISPER_MODEL).toContain('ggml-small.en.bin')
    expect('WHISPER_MODEL_MULTI' in env).toBe(false)
  })
})

describe('the bundled picture model (Find it in your footage, step 17)', () => {
  it('hands the engine its folder when the model is there, and nothing when it isn’t', async () => {
    const { layout } = await import('../paths')
    expect('LOOK_MODEL_DIR' in layout().serverEnv).toBe(false)
    fs.mkdirSync(path.join(root, 'tools', 'look'), { recursive: true })
    fs.writeFileSync(path.join(root, 'tools', 'look', 'vision.onnx'), '')
    expect(layout().serverEnv.LOOK_MODEL_DIR).toBe(path.join(root, 'tools', 'look'))
  })
})
