// What each rehearsal turn checks, as code (roadmap step 36b): the files a turn's feature lives in, and a fingerprint of
// them as this server has them. A night keeps the fingerprint with each step it ran; a turn whose files are the same as
// when it last passed comes round less often, and one whose files changed in a deploy comes the next night. The files
// are read once per process (a deploy is a new process), relative to the repository's root, tests left out.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { REHEARSAL_TURNS, type RehearsalTurnId } from '@producer/core'
import { SERVER_ROOT } from '../config'

const S = 'apps/server/src'
const C = 'packages/core/src'
/** A video from an idea: the writer, the scenes and their layout. */
const IDEA = [`${S}/ai/produce.ts`, `${S}/ai/scenes.ts`, `${S}/ai/scene-layout.ts`, `${C}/sceneLayout.ts`, `${C}/sceneStyle.ts`]
/** A drawn scene: the drawing, its sandbox and its styles. */
const DRAWN = [...IDEA, `${S}/ai/drawn.ts`, `${S}/media/drawing.ts`, `${C}/drawingStyles.ts`, 'apps/server/sandbox', 'apps/server/vendor/anidoodle']

export const TURN_FILES: Record<RehearsalTurnId, readonly string[]> = {
  recording: [`${C}/retakes.ts`, `${S}/ai/recording.ts`, `${C}/postWords.ts`, `${S}/ai/postWords.ts`, `${C}/postPictures.ts`, `${S}/ai/postPictures.ts`, `${S}/render/postPictures.ts`],
  shorts: [`${C}/shorts.ts`, `${S}/ai/shorts.ts`],
  graphics: [`${C}/beats.ts`, `${C}/overlays.ts`, `${C}/spaceGraphics.ts`, `${S}/ai/graphics.ts`, `${S}/ai/graphicPicture.ts`],
  idea: [...DRAWN],
  neon: [...DRAWN, `${C}/onBeat.ts`, `${S}/ai/soundtrack.ts`, 'apps/server/scripts/music'],
  papercut: [...DRAWN],
  pixelart: [...DRAWN],
  chart3d: [...DRAWN, 'apps/server/vendor/three'],
  mathboard: [...DRAWN, 'apps/server/vendor/mathjax'],
  physics: [...DRAWN, 'apps/server/vendor/physics'],
  studio3d: [...DRAWN, 'apps/server/vendor/three', `${C}/shots.ts`, `${C}/finish.ts`, `${S}/media/shotCamera.ts`],
  website: [...IDEA, `${S}/media/webCapture.ts`, `${S}/media/webGuard.ts`, `${S}/media/website.ts`],
  rules: [`${C}/spaceRules.ts`, `${C}/spaceCorrections.ts`, `${S}/ai/rules.ts`, `${S}/routes/rules.ts`],
  look: [`${C}/finishCheck.ts`, `${S}/render/finishLook.ts`],
}

const isTest = (f: string) => /\.test\.[cm]?[jt]sx?$/.test(f) || f.split(/[\\/]/).includes('__tests__')

/** Every file under `p` (a file or a folder), sorted, tests left out; nothing for a path that isn't there. */
function filesUnder(p: string): string[] {
  let st: fs.Stats
  try {
    st = fs.statSync(p)
  } catch {
    return []
  }
  if (st.isFile()) return isTest(p) ? [] : [p]
  if (!st.isDirectory()) return []
  return fs
    .readdirSync(p)
    .sort()
    .flatMap((f) => (f === 'node_modules' ? [] : filesUnder(path.join(p, f))))
}

/** A short fingerprint of the files (their paths from `root` and their bytes, line endings made the same). */
export function fingerprint(root: string, paths: readonly string[]): string {
  const h = crypto.createHash('sha256')
  for (const rel of [...new Set(paths)].sort()) {
    h.update(`${rel}\0`)
    for (const f of filesUnder(path.join(root, rel))) {
      h.update(`${path.relative(root, f).split(path.sep).join('/')}\0`)
      h.update(fs.readFileSync(f).toString('latin1').replace(/\r\n/g, '\n'))
      h.update('\0')
    }
  }
  return h.digest('hex').slice(0, 12)
}

let cached: Record<RehearsalTurnId, string> | undefined
/** Each turn's fingerprint on this server (the files don't change while it runs). */
export function turnCodes(root = path.resolve(SERVER_ROOT, '..', '..')): Record<RehearsalTurnId, string> {
  if (cached) return cached
  cached = Object.fromEntries(REHEARSAL_TURNS.map((t) => [t.id, fingerprint(root, TURN_FILES[t.id])])) as Record<RehearsalTurnId, string>
  return cached
}

/** The turn a step belongs to (undefined: it runs every night). */
export const turnOfStep = (step: string) => REHEARSAL_TURNS.find((t) => (t.steps as readonly string[]).includes(step))?.id
