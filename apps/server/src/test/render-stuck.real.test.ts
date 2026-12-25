// The guard on a renderer that stands still, with the real one: a page that never comes back from a frame. HyperFrames
// goes on saying "stage still running" meanwhile, which once passed for being alive (25 Dec 2026).
// Runs only with REAL_RENDER=1 (needs the export's Chrome).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { renderComposition } from '../render/export'
import { setup } from './helpers'

const REAL = process.env.REAL_RENDER === '1'

beforeAll(async () => {
  if (REAL) await setup()
}, 120_000)

/** Four seconds of a moving square. `hangs`: the page never comes back from the second half the nth time it is asked for one
 *  of its frames: the first is while the renderer gets ready, the sixth while it draws (about frame 56 of 120). */
function page(hangs: number): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-hang-'))
  fs.writeFileSync(
    path.join(dir, 'index.html'),
    `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;background:#123}#b{position:absolute;width:80px;height:80px;background:#fa0;top:100px}</style></head><body><div id="root" data-composition-id="main" data-start="0" data-duration="4" data-width="640" data-height="360"><div id="b" class="clip" data-start="0" data-duration="4" data-track-index="1"></div></div><script>window.__timelines={main:{duration:()=>4,seek(t){${hangs ? `const k=Math.round(t*30),v=window.__asked??={};v[k]=(v[k]||0)+1;if(k>=60&&v[k]>=${hangs})for(;;);` : ''}document.getElementById('b').style.left=(t*100)+'px'},time(){return 0},pause(){},play(){},totalTime(t){this.seek(t)},progress(){},paused(){return true}}}</script></body></html>`,
  )
  return dir
}

describe.skipIf(!REAL)('the real renderer', () => {
  it.each([
    ['getting ready to draw', 1, 0.25],
    ['drawing', 6, 0.5],
  ])('is stopped when it stands still %s, though it says it is still running', async (_when, hangs, reached) => {
    const dir = page(hangs)
    const t0 = Date.now()
    let at = 0
    // its first heartbeat comes after 30 s
    const err = await renderComposition(dir, path.join(dir, 'out.mp4'), { fps: 30, quality: 'draft', format: 'mp4', workers: 1, quietMs: 35_000, progress: (f) => (at = Math.max(at, f)) }).catch((e: unknown) => e)
    console.log(`stopped after ${Math.round((Date.now() - t0) / 1000)} s, at ${at}`)
    expect(String(err)).toContain('stopped partway, twice')
    expect(at).toBeGreaterThanOrEqual(reached)
  }, 400_000)

  it('is left alone when it draws', async () => {
    const dir = page(0)
    await renderComposition(dir, path.join(dir, 'out.mp4'), { fps: 30, quality: 'draft', format: 'mp4', workers: 1, quietMs: 40_000 })
    expect(fs.statSync(path.join(dir, 'out.mp4')).size).toBeGreaterThan(1000)
  }, 200_000)
})
