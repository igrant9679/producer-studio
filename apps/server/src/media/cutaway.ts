// Cutaways (roadmap step 9, part 9a): footage of what is said, laid over the recording for a few seconds while the voice
// goes on. This job finds one cutaway's footage in the free stock libraries (ai/generate/stock.ts), the space's AI
// looking at each result before it is used (ai/stock-check.ts, as Producer's scenes do), and keeps it in the project's
// media. A clip first; when no clip shows it, a photo (the editor pushes in on it slowly). "Another" sends the results
// already used, so the next one is found. Part 9b: or the media library's clip that best matches the words
// (`libraryClipsFor`), or an AI clip made from them by the space's own video model (priced in the window first).
// Step 17: or a moment of the space's own uploads whose picture shows it (services/footage-index.ts), which `auto` tries
// before stock. Their clip itself is used, starting at that moment: nothing is copied, and nothing of theirs is deleted.
import fs from 'node:fs'
import { type Asset, type FootageAsk, type FootageSource, type MediaCredit, libraryClipsFor, ownFootageUrl, parseOwnFootage } from '@producer/core'
import { assetDoc } from '../dto'
import { HttpError } from '../http'
import type { JobContext } from '../jobs/worker'
import { findStock, ownShows } from '../ai/stock-check'
import { makeAiClip } from '../ai/produce'
import { addLibraryItem, listClips, requireItem } from '../services/media-library'
import { createAssetFromFile, localSource, tmpDir } from '../services/assets'
import { type OwnFootage, ownFootageFor } from '../services/footage-index'
import { log } from '../log'
import { processAsset, renderMediaKey } from './process'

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
  /** Results already used here (their addresses; `library:<id>` for the library's clips, `own:<id>@<s>` for their own). */
  avoid?: string[]
  /** Where the footage comes from (absent: stock). `auto`: their own footage if some of it shows this, else stock. */
  source?: FootageAsk
  /** Their own clips not to use (the recording being edited), and the stretches of others already on screen. */
  skip?: string[]
  used?: Array<{ assetId: string; from: number; to: number }>
}

export interface CutawayResult {
  asset: Asset
  credit?: MediaCredit
  passedOver: string[]
  /** The result's address (sent back as `avoid` for Another). */
  url: string
  /** A photo, because no clip showed it. */
  photo?: boolean
  source: FootageSource
  /** Where in the clip it starts (their own footage). */
  at?: number
  /** The library clip it is (source 'library'), and its title. */
  clipId?: string
  title?: string
}

/** What an AI clip of a cutaway is asked to show: the search words as a shot, nothing that fights the voice over it. */
export function cutawayPrompt(search: string): string {
  return `A short cutaway shot for a video, showing ${search.trim().replace(/[.\s]+$/, '')}. Realistic and natural, the camera moving gently. No words, captions, letters or logos anywhere in the picture, and nobody talking to the camera.`
}

/** The library's made clips that match the search, best first, without the ones already used. */
export async function libraryCutaways(search: string, avoid: string[] = []): Promise<string[]> {
  const made = (await listClips()).filter((c) => c.ready)
  const used = new Set(avoid)
  return libraryClipsFor(search, made)
    .map((c) => c.id)
    .filter((id) => !used.has(`library:${id}`))
}

/** The project's shape as the stock libraries know it. */
export function cutawayAspect(width: number, height: number): CutawayInput['aspect'] {
  const r = width / height
  return r > 1.15 ? '16:9' : r < 0.87 ? '9:16' : '1:1'
}

export async function cutawayJob(jc: JobContext): Promise<CutawayResult> {
  const i = jc.job.input as unknown as CutawayInput
  if (i.source === 'library') return libraryCutawayJob(jc, i)
  const work = tmpDir('cutaway')
  try {
    if (i.source === 'own' || i.source === 'auto') {
      const own = await ownCutaway(jc, i, work)
      if (own) return own
      if (i.source === 'own')
        throw new HttpError(404, 'not_found', i.avoid?.some((u) => u.startsWith('own:')) ? `Nothing else in your own footage shows “${i.search}” for long enough. Try stock.` : `Nothing in your own footage shows “${i.search}” for long enough. Try other words, or stock.`)
    }
    if (i.source === 'ai') return await aiCutawayJob(jc, i, work)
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
    return { asset: assetDoc(ready), credit: found.credit, passedOver: found.passedOver, url: found.url, ...(photo ? { photo: true } : {}), source: 'stock' }
  } finally {
    fs.rm(work, { recursive: true, force: true }, () => undefined)
  }
}

/** How many moments of their own footage the AI looks at before stock is tried. */
export const OWN_LOOKS = 3

/** The moment of their own uploads that best shows it, or null when none does (the space's AI has the last word, if it has one). */
async function ownCutaway(jc: JobContext, i: CutawayInput, work: string): Promise<CutawayResult | null> {
  jc.progress(0.02, 'Looking through your footage')
  const tried = (i.avoid ?? []).flatMap((u) => parseOwnFootage(u) ?? [])
  let found: OwnFootage[]
  try {
    found = await ownFootageFor({
      workspaceId: i.workspaceId,
      q: i.search,
      seconds: i.seconds,
      skip: i.skip ?? [],
      // a moment tried already, and what is right beside it, isn't "another"
      used: [...(i.used ?? []), ...tried.map((t) => ({ assetId: t.assetId, from: t.at, to: t.at + i.seconds }))],
      signal: jc.signal,
    })
  } catch (err) {
    if (jc.signal.aborted) throw err
    log.warn('cutaway: their own footage could not be searched', { err })
    return null
  }
  const passedOver: string[] = []
  for (const f of found.slice(0, OWN_LOOKS)) {
    jc.check()
    const file = await localSource(f.asset, work, renderMediaKey(f.asset, true)).catch(() => null)
    if (!file) continue
    const verdict = await ownShows({ workspaceId: i.workspaceId, file, at: f.asset.kind === 'image' ? undefined : (f.at + f.end) / 2, query: i.search, said: i.said ?? '', work, signal: jc.signal })
    if (verdict && !verdict.shows) {
      passedOver.push(verdict.reason)
      continue
    }
    jc.progress(1, 'Found it in your footage')
    return { asset: assetDoc(f.asset), passedOver, url: ownFootageUrl(f.asset.id, f.at), source: 'own', at: f.at, title: f.asset.name, ...(f.asset.kind === 'image' ? { photo: true } : {}) }
  }
  return null
}

/** The media library's clip that best matches the words: the space's copy of it (added once, then reused). */
async function libraryCutawayJob(jc: JobContext, i: CutawayInput): Promise<CutawayResult> {
  jc.progress(0.1, 'Looking through the media library')
  const [id] = await libraryCutaways(i.search, i.avoid)
  if (!id)
    throw new HttpError(404, 'not_found', i.avoid?.length ? `No other clip in the media library is about “${i.search}”. Try stock or an AI clip.` : `No clip in the media library is about “${i.search}”. Try stock or an AI clip.`)
  const it = requireItem(id, 'clip')
  const row = await addLibraryItem({ it, workspaceId: i.workspaceId, userId: jc.job.userId, projectId: i.projectId, signal: jc.signal })
  jc.progress(1, 'Found a library clip')
  return { asset: assetDoc(row), passedOver: [], url: `library:${id}`, source: 'library', clipId: id, title: it.title }
}

/** An AI clip made from the words by the space's own video model (counted on Usage like every AI clip). */
async function aiCutawayJob(jc: JobContext, i: CutawayInput, work: string): Promise<CutawayResult> {
  jc.progress(0.05, 'Making an AI clip')
  const prompt = cutawayPrompt(i.search)
  const made = await makeAiClip({ workspaceId: i.workspaceId, prompt, aspect: i.aspect, seconds: Math.max(1, Math.ceil(i.seconds)), outDir: work, signal: jc.signal, progress: (f, m) => jc.progress(0.05 + f * 0.75, m) })
  jc.check()
  const row = await createAssetFromFile({
    workspaceId: i.workspaceId,
    userId: jc.job.userId,
    projectId: i.projectId,
    filePath: made.file,
    name: `Cutaway · ${i.search}`.slice(0, 200),
    mime: made.mime,
    kind: 'video',
    origin: 'ai',
    meta: { generated: { kind: 'aiVideo', prompt, provider: made.provider, model: made.model }, jobId: jc.job.id },
  })
  jc.progress(0.85, 'Preparing it for the editor')
  const ready = await processAsset(row.id, jc)
  jc.progress(1, 'Made an AI clip')
  return { asset: assetDoc(ready), passedOver: [], url: `ai:${jc.job.id}`, source: 'ai' }
}
