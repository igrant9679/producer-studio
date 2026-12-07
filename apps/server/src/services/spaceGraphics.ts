// "Memory", part 4b: the space's graphics library (migration v24, core/spaceGraphics.ts). Every graphic put on is kept
// once, by its key (the same kind and words, or a picture of the same thing); putting the same one on again counts a
// use. A picture keeps its animation (a media file of the space), its still and its drawing (code and env, copied from
// the job that drew it, since jobs are pruned), so it can be rendered again at another length without the AI.
import { and, asc, count, eq, inArray } from 'drizzle-orm'
import { type KeepGraphic, type KeepResult, SAVED_GRAPHICS_MAX, type SavedGraphic, type SavedGraphicFrom, graphicKey, savedName } from '@producer/core'
import type { PictureResult } from '../ai/graphicPicture'
import { ctx } from '../context'
import { assets, jobs, spaceGraphics, users } from '../db/schema'
import { assetDoc } from '../dto'
import { newId } from '../ids'
import type { DrawingEnv } from '../media/drawing'

type Row = typeof spaceGraphics.$inferSelect

/** ai/graphicPicture.ts PICTURE_JOB (named here: that file reads the library, so it isn't imported). */
const PICTURE_JOB = 'ai.recording.picture'

function toSaved(r: Row, o: { names?: Map<string, string>; assets?: Map<string, ReturnType<typeof assetDoc>> } = {}): SavedGraphic {
  const asset = r.picture ? o.assets?.get(r.picture.assetId) : undefined
  return {
    id: r.id,
    name: r.name,
    graphic: r.graphic,
    ...(r.layout ? { layout: r.layout as SavedGraphic['layout'] } : {}),
    ...(r.picture ? { picture: { ...r.picture, ...(asset ? { asset } : {}), canRender: !!r.drawing } } : {}),
    ...(r.source ? { from: r.source } : {}),
    uses: r.uses,
    lastUsedAt: r.lastUsedAt,
    createdBy: r.createdBy,
    ...(o.names?.has(r.createdBy) ? { createdByName: o.names.get(r.createdBy) } : {}),
    createdAt: r.createdAt,
  }
}

/**
 * The space's saved graphics, oldest first: with who kept each (`names`), and a picture's animation when it is still
 * in the space (`assets`; a picture whose file is gone comes without one, and is not offered).
 */
export async function listGraphics(workspaceId: string, opts: { names?: boolean; assets?: boolean } = {}): Promise<SavedGraphic[]> {
  const db = ctx().db
  const rows = await db.select().from(spaceGraphics).where(eq(spaceGraphics.workspaceId, workspaceId)).orderBy(asc(spaceGraphics.createdAt), asc(spaceGraphics.id))
  if (!rows.length) return []
  let names: Map<string, string> | undefined
  if (opts.names) {
    const ids = [...new Set(rows.map((r) => r.createdBy))]
    names = new Map((await db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, ids))).map((p) => [p.id, p.name]))
  }
  let files: Map<string, ReturnType<typeof assetDoc>> | undefined
  const assetIds = rows.flatMap((r) => (r.picture ? [r.picture.assetId] : []))
  if (opts.assets && assetIds.length) {
    const found = await db.select().from(assets).where(and(eq(assets.workspaceId, workspaceId), inArray(assets.id, assetIds), eq(assets.status, 'ready')))
    files = new Map(found.map((a) => [a.id, assetDoc(a)]))
  }
  return rows.map((r) => toSaved(r, { names, assets: files }))
}

export async function getGraphic(workspaceId: string, id: string): Promise<Row | undefined> {
  const row = (await ctx().db.select().from(spaceGraphics).where(eq(spaceGraphics.id, id)).limit(1))[0]
  return row && row.workspaceId === workspaceId ? row : undefined
}

export async function renameGraphic(id: string, name: string): Promise<void> {
  await ctx().db.update(spaceGraphics).set({ name }).where(eq(spaceGraphics.id, id))
}

export async function deleteGraphic(id: string): Promise<void> {
  await ctx().db.delete(spaceGraphics).where(eq(spaceGraphics.id, id))
}

/** A saved picture's drawing (its code and the env it was drawn in), to render it again; null when none was kept. */
export async function savedDrawing(workspaceId: string, id: string): Promise<{ code: string; env: DrawingEnv; description: string } | null> {
  const row = await getGraphic(workspaceId, id)
  if (!row?.drawing?.code || row.graphic.kind !== 'picture') return null
  return { code: row.drawing.code, env: row.drawing.env as unknown as DrawingEnv, description: row.graphic.description }
}

/** A picture's drawing from the job that drew its still (this space's, finished), or null. */
async function drawingOfJob(workspaceId: string, jobId: string | undefined): Promise<Row['drawing']> {
  if (!jobId) return null
  const job = (await ctx().db.select().from(jobs).where(and(eq(jobs.id, jobId), eq(jobs.workspaceId, workspaceId), eq(jobs.kind, PICTURE_JOB))).limit(1))[0]
  const r = job?.status === 'done' ? (job.result as PictureResult | null) : null
  return r?.code && r.env ? { code: r.code, env: r.env as unknown as Record<string, unknown> } : null
}

/** Whether a media file is this space's (a picture's animation must be). */
async function ownAsset(workspaceId: string, assetId: string): Promise<boolean> {
  return !!(await ctx().db.select({ id: assets.id }).from(assets).where(and(eq(assets.id, assetId), eq(assets.workspaceId, workspaceId))).limit(1))[0]
}

/**
 * The graphics just put on, kept: one already in the library (by its id, or the same key) counts a use; a new one is
 * added, until the library is full (then counted as not kept, never dropped in silence). A picture is kept only with
 * its animation; its drawing comes from the job that drew it when that job is still there.
 */
export async function keepGraphics(workspaceId: string, userId: string, from: SavedGraphicFrom | undefined, items: KeepGraphic[]): Promise<KeepResult> {
  const db = ctx().db
  const out: KeepResult = { added: 0, used: 0, full: 0 }
  let total = (await db.select({ n: count() }).from(spaceGraphics).where(eq(spaceGraphics.workspaceId, workspaceId)))[0]?.n ?? 0
  for (const item of items) {
    const now = Date.now()
    const picture = item.graphic.kind === 'picture' && item.picture && (await ownAsset(workspaceId, item.picture.assetId)) ? item.picture : undefined
    const key = graphicKey(item.graphic)
    let row = item.library ? await getGraphic(workspaceId, item.library) : undefined
    if (!row) row = (await db.select().from(spaceGraphics).where(and(eq(spaceGraphics.workspaceId, workspaceId), eq(spaceGraphics.key, key))).limit(1))[0]
    if (row) {
      const set: Partial<Row> = { uses: row.uses + 1, lastUsedAt: now }
      // a picture kept without its animation (or whose file is gone) takes the one just made
      if (picture && !item.library && (!row.picture || !(await ownAsset(workspaceId, row.picture.assetId)))) {
        set.picture = { assetId: picture.assetId, still: picture.still, rendered: picture.rendered }
        set.drawing = (await drawingOfJob(workspaceId, picture.stillJobId)) ?? row.drawing
      }
      await db.update(spaceGraphics).set(set).where(eq(spaceGraphics.id, row.id))
      out.used++
      continue
    }
    if (item.graphic.kind === 'picture' && !picture) continue
    if (total >= SAVED_GRAPHICS_MAX) {
      out.full++
      continue
    }
    const added = await db
      .insert(spaceGraphics)
      .values({
        id: newId('gr'),
        workspaceId,
        key,
        name: savedName(item.graphic),
        graphic: item.graphic,
        layout: item.layout ?? null,
        picture: picture ? { assetId: picture.assetId, still: picture.still, rendered: picture.rendered } : null,
        drawing: picture ? await drawingOfJob(workspaceId, picture.stillJobId) : null,
        source: from?.projectId || from?.projectName ? from : null,
        uses: 1,
        lastUsedAt: now,
        createdBy: userId,
        createdAt: now,
      })
      .onConflictDoNothing()
      .returning({ id: spaceGraphics.id })
    if (added.length) {
      out.added++
      total++
    } else out.used++
  }
  return out
}
