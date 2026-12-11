// Cutaways (roadmap step 9, part 9a): footage of what is said, laid over the recording for a few seconds while the voice
// goes on. This job finds one cutaway's footage in the free stock libraries (ai/generate/stock.ts), the space's AI
// looking at each result before it is used (ai/stock-check.ts, as Producer's scenes do), and keeps it in the project's
// media. A clip first; when no clip shows it, a photo (the editor pushes in on it slowly). "Another" sends the results
// already used, so the next one is found.
import fs from 'node:fs'
import type { Asset, MediaCredit } from '@producer/core'
import { assetDoc } from '../dto'
import { HttpError } from '../http'
import type { JobContext } from '../jobs/worker'
import { findStock } from '../ai/stock-check'
import { createAssetFromFile, tmpDir } from '../services/assets'
import { processAsset } from './process'

export const CUTAWAY_JOB = 'media.cutaway' as const

export interface CutawayInput {
  workspaceId: string
  projectId: string
  /** What the footage should show, in a few words. */
  search: string
  /** What is said over it (the AI checks the footage fits it). */
  said?: string
  /** How long it is on screen (seconds). */
  seconds: number
  /** The project's shape. */
  aspect: '16:9' | '9:16' | '1:1'
  /** Results already used here (their addresses). */
  avoid?: string[]
}

export interface CutawayResult {
  asset: Asset
  credit: MediaCredit
  passedOver: string[]
  /** The result's address (sent back as `avoid` for Another). */
  url: string
  /** A photo, because no clip showed it. */
  photo?: boolean
}

/** The project's shape as the stock libraries know it. */
export function cutawayAspect(width: number, height: number): CutawayInput['aspect'] {
  const r = width / height
  return r > 1.15 ? '16:9' : r < 0.87 ? '9:16' : '1:1'
}

export async function cutawayJob(jc: JobContext): Promise<CutawayResult> {
  const i = jc.job.input as unknown as CutawayInput
  const work = tmpDir('cutaway')
  try {
    const scene = { headline: i.search, narration: i.said ?? '' }
    let found: Awaited<ReturnType<typeof findStock>>
    let photo = false
    try {
      found = await findStock(jc, { workspaceId: i.workspaceId, photo: false, query: i.search, aspect: i.aspect, seconds: i.seconds, scene, work, avoid: i.avoid })
    } catch (clipErr) {
      if (jc.signal.aborted) throw clipErr
      // no clip showed it: a photo, said as such
      try {
        found = await findStock(jc, { workspaceId: i.workspaceId, photo: true, query: i.search, aspect: i.aspect, seconds: i.seconds, scene, work, avoid: i.avoid })
        photo = true
      } catch {
        throw clipErr instanceof HttpError ? clipErr : new HttpError(404, 'not_found', `No stock footage showed “${i.search}”. Try other search words.`)
      }
    }
    jc.check()
    const row = await createAssetFromFile({
      workspaceId: i.workspaceId,
      userId: jc.job.userId,
      projectId: i.projectId,
      filePath: found.file.file,
      name: `Cutaway · ${i.search}`.slice(0, 200),
      mime: found.file.mime,
      kind: photo ? 'image' : 'video',
      origin: 'stock',
      meta: { generated: { kind: photo ? 'photo' : 'stock', prompt: i.search, provider: found.file.provider, model: found.file.model, credit: found.credit, ...(found.passedOver.length ? { passedOver: found.passedOver } : {}) }, jobId: jc.job.id },
    })
    jc.progress(0.85, 'Preparing it for the editor')
    const ready = await processAsset(row.id, jc)
    jc.progress(1, photo ? 'Found a photo' : 'Found footage')
    return { asset: assetDoc(ready), credit: found.credit, passedOver: found.passedOver, url: found.url, ...(photo ? { photo: true } : {}) }
  } finally {
    fs.rm(work, { recursive: true, force: true }, () => undefined)
  }
}
