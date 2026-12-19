// First-run onboarding: the checklist's steps read from the space's real state (A-6; since step 31: first video, ready
// to post, brand kit, invite), the sample project a new space starts with, and the one-minute sample recording a new
// member can start from when they have nothing to hand (step 31a).
import fs from 'node:fs'
import path from 'node:path'
import { and, count, eq, gt, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm'
import { SAMPLE_RECORDING_NAME, uid, type OnboardingState } from '@producer/core'
import { SERVER_ROOT } from '../config'
import { ctx } from '../context'
import { assets, brandKits, exportsTable, extraBrandKits, invites, jobs, memberships, projects, shareLinks, usageDaily } from '../db/schema'
import { log } from '../log'
import { enqueue } from '../jobs/queue'
import { assertStorageRoom } from '../limits'
import { type AssetRow, createAssetFromFile } from './assets'
import { getLook, starterProject } from './looks'
import { insertProject } from './projects'
import { getMemberSettings, getSpaceSettings, patchSpaceSettings } from './settings'

const any = async (q: Promise<Array<{ n: number }>>) => Number((await q)[0]?.n ?? 0) > 0

/**
 * Whether a video from this space has been made ready to post: an export downloaded, shared by link (for comments or
 * approval) or sent to Publisher (the video, or pictures from it).
 */
export async function readyToPost(workspaceId: string): Promise<boolean> {
  const db = ctx().db
  const [sent, shared, pictures, downloaded] = await Promise.all([
    any(db.select({ n: count() }).from(exportsTable).where(and(eq(exportsTable.workspaceId, workspaceId), isNotNull(exportsTable.published)))),
    any(db.select({ n: count() }).from(shareLinks).innerJoin(projects, eq(projects.id, shareLinks.projectId)).where(eq(projects.workspaceId, workspaceId))),
    any(db.select({ n: count() }).from(jobs).where(and(eq(jobs.workspaceId, workspaceId), eq(jobs.kind, 'publisher.pictures'), eq(jobs.status, 'done')))),
    any(db.select({ n: count() }).from(usageDaily).where(and(eq(usageDaily.workspaceId, workspaceId), eq(usageDaily.metric, 'export.downloads')))),
  ])
  return sent || shared || pictures || downloaded
}

export async function onboardingState(userId: string, workspaceId: string): Promise<OnboardingState> {
  const db = ctx().db
  const [video, post, brand, extra, members, invited, space, mine] = await Promise.all([
    any(db.select({ n: count() }).from(exportsTable).where(eq(exportsTable.workspaceId, workspaceId))),
    readyToPost(workspaceId),
    any(db.select({ n: count() }).from(brandKits).where(eq(brandKits.workspaceId, workspaceId))),
    any(db.select({ n: count() }).from(extraBrandKits).where(eq(extraBrandKits.workspaceId, workspaceId))),
    db.select({ n: count() }).from(memberships).where(eq(memberships.workspaceId, workspaceId)),
    any(
      db
        .select({ n: count() })
        .from(invites)
        .where(and(eq(invites.workspaceId, workspaceId), isNull(invites.acceptedAt), isNull(invites.revokedAt), or(isNull(invites.expiresAt), gt(invites.expiresAt, Date.now())))),
    ),
    getSpaceSettings(workspaceId),
    getMemberSettings(userId, workspaceId),
  ])
  const sampleId = typeof space.sampleProjectId === 'string' ? space.sampleProjectId : undefined
  const sample = sampleId ? (await db.select({ id: projects.id }).from(projects).where(and(eq(projects.id, sampleId), isNull(projects.trashedAt))).limit(1))[0] : undefined
  const onboarding = (mine.onboarding ?? {}) as { dismissed?: boolean }
  const recording = sampleRecordingOn() ? await sampleRecordingIn(workspaceId, space.sampleRecordingId) : undefined
  return {
    steps: { video, post, brand: brand || extra, invite: Number(members[0]?.n ?? 0) > 1 || invited },
    dismissed: !!onboarding.dismissed,
    ...(sample ? { sampleProjectId: sample.id } : {}),
    ...(sampleRecordingOn() ? { sampleRecording: true } : {}),
    ...(recording ? { sampleRecordingId: recording.id } : {}),
  }
}

// ---------------- the sample recording (step 31a) ----------------

/** One minute of a public-domain NASA interview (cut from the nightly rehearsal's a.mp4), beside the server's src. */
export const SAMPLE_RECORDING_FILE = path.join(SERVER_ROOT, 'samples', 'sample.mp4')

/** Offered on the hosted site: a desktop doesn't carry the file (and its spaces sync from the website). */
export function sampleRecordingOn(): boolean {
  return ctx().config.mode !== 'desktop' && fs.existsSync(SAMPLE_RECORDING_FILE)
}

async function sampleRecordingIn(workspaceId: string, id: unknown) {
  if (typeof id !== 'string') return undefined
  const [row] = await ctx()
    .db.select()
    .from(assets)
    .where(and(eq(assets.id, id), eq(assets.workspaceId, workspaceId), isNull(assets.trashedAt), inArray(assets.status, ['processing', 'ready'])))
    .limit(1)
  return row
}

const adding = new Map<string, Promise<AssetRow>>()

/**
 * The sample recording in this space's Library, added the first time and processed like an upload (the same row
 * after that, while it is still there): a new member with nothing to hand can try any of the four ways in at once.
 */
export function addSampleRecording(workspaceId: string, userId: string): Promise<AssetRow> {
  const going = adding.get(workspaceId)
  if (going) return going
  const p = (async () => {
    const had = await sampleRecordingIn(workspaceId, (await getSpaceSettings(workspaceId)).sampleRecordingId)
    if (had) return had
    await assertStorageRoom(workspaceId, fs.statSync(SAMPLE_RECORDING_FILE).size)
    const row = await createAssetFromFile({ workspaceId, userId, filePath: SAMPLE_RECORDING_FILE, name: SAMPLE_RECORDING_NAME, mime: 'video/mp4', kind: 'video', origin: 'upload' })
    await patchSpaceSettings(workspaceId, { sampleRecordingId: row.id })
    await enqueue('asset.process', { assetId: row.id }, { workspaceId, userId, projectId: null, message: 'Processing the sample recording' })
    return row
  })().finally(() => adding.delete(workspaceId))
  adding.set(workspaceId, p)
  return p
}

/** Whether new spaces get a sample project (SAMPLE_PROJECT=0 turns it off; never on a desktop, whose spaces sync). */
export function sampleProjectsOn(): boolean {
  return ctx().config.mode !== 'desktop' && process.env.SAMPLE_PROJECT !== '0'
}

/**
 * A new space's sample project: a Producer look's starter (title card, lower third, close card) in the space's brand,
 * to open and change. Never fails the space it comes with.
 */
export async function addSampleProject(workspaceId: string, userId: string): Promise<string | null> {
  if (!sampleProjectsOn()) return null
  try {
    const doc = starterProject(getLook('studio-dark'), { name: 'Sample project' })
    doc.id = uid('p')
    const row = await insertProject({ workspaceId, userId, doc })
    await patchSpaceSettings(workspaceId, { sampleProjectId: row.id })
    return row.id
  } catch (err) {
    log.warn('could not add the sample project to a new space', { workspaceId, err })
    return null
  }
}
