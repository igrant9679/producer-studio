// Names spelled right (roadmap step 22), mounted at /api/workspaces. A space's names, products and words of its own, and
// what each tends to be heard as; the editor offers them where a transcript may have them wrong (core/names.ts).
//   GET    /:id/names           the list, who added each (any member)
//   POST   /:id/names           add one, or add to the one with the same letters ("Add to the space's names" after a
//                               correction): { right, heardAs? } (an editor or owner)
//   PATCH  /:id/names/:nameId   change its spelling or what it is heard as (an editor or owner)
//   DELETE /:id/names/:nameId   delete it (an editor or owner)
// The list is the space's, kept together: any editor may change any of it.
import { Hono } from 'hono'
import * as z from 'zod/v4'
import { HEARD_MAX, NAMES_MAX, SPACE_NAME_MAX, type SpaceName, type SpaceNamesList, nameLetters, nameProblem } from '@producer/core'
import { type AppEnv, requireUser } from '../auth'
import { HttpError, body, notFound, requireRole, roleAtLeast } from '../http'
import { newId } from '../ids'
import { deleteName, getName, insertName, listNames, nameBySpelling, saveName } from '../services/spaceNames'

export const nameRoutes = new Hono<AppEnv>()

const tidy = (s: string) => s.trim().replace(/\s+/g, ' ')
const Spelling = z.string().trim().min(2).max(SPACE_NAME_MAX)

/** What it is heard as: tidied, one of each (by letters), never the name itself. */
function heardList(right: string, heard: readonly string[]): string[] {
  const own = nameLetters(right)
  const seen = new Set<string>()
  const out: string[] = []
  for (const h of heard.map(tidy)) {
    const k = nameLetters(h)
    if (k.length < 2 || k === own || seen.has(k)) continue
    seen.add(k)
    out.push(h)
  }
  return out
}

function check(right: string, heardAs: string[]) {
  const problem = nameProblem(right, heardAs)
  if (problem) throw new HttpError(400, 'invalid', problem)
}

nameRoutes.get('/:id/names', async (c) => {
  const u = requireUser(c)
  const id = c.req.param('id')
  const role = await requireRole(u.id, id, 'viewer')
  return c.json({ names: await listNames(id, { people: true }), canEdit: roleAtLeast(role, 'editor') } satisfies SpaceNamesList)
})

export const NewName = z.object({ right: Spelling, heardAs: z.array(z.string().trim().max(SPACE_NAME_MAX)).max(HEARD_MAX).default([]) })

/**
 * Add a name to the space's list, or, when one with the same letters is there, add what it is heard as to that one
 * (keeping the spelling given now). Also what an agent's add_name does (step 27). The caller has checked the role.
 */
export async function addName(workspaceId: string, by: { id: string; name: string }, b: z.infer<typeof NewName>): Promise<{ name: SpaceName; added: boolean }> {
  const right = tidy(b.right)
  const now = Date.now()
  const same = await nameBySpelling(workspaceId, right)
  if (same) {
    // the same name: what it is heard as is added to it, and the spelling given now is kept
    const next: SpaceName = { ...same, right, heardAs: heardList(right, [...same.heardAs, ...b.heardAs]).slice(-HEARD_MAX), updatedAt: now }
    check(next.right, next.heardAs)
    await saveName(next)
    return { name: next, added: false }
  }
  if ((await listNames(workspaceId)).length >= NAMES_MAX) throw new HttpError(409, 'conflict', `A space can keep ${NAMES_MAX} names. Delete one you no longer need first.`)
  const name: SpaceName = { id: newId('nm'), right, heardAs: heardList(right, b.heardAs), createdBy: by.id, createdAt: now, updatedAt: now }
  check(name.right, name.heardAs)
  await insertName(workspaceId, name)
  return { name: { ...name, createdByName: by.name }, added: true }
}

nameRoutes.post('/:id/names', async (c) => {
  const u = requireUser(c)
  const id = c.req.param('id')
  await requireRole(u.id, id, 'editor')
  return c.json(await addName(id, u, await body(c, NewName)))
})

nameRoutes.patch('/:id/names/:nameId', async (c) => {
  const u = requireUser(c)
  const id = c.req.param('id')
  await requireRole(u.id, id, 'editor')
  const name = await getName(id, c.req.param('nameId'))
  if (!name) throw notFound('That name is gone')
  const b = await body(c, z.object({ right: Spelling.optional(), heardAs: z.array(z.string().trim().max(SPACE_NAME_MAX)).max(HEARD_MAX).optional() }))
  const right = b.right !== undefined ? tidy(b.right) : name.right
  const other = await nameBySpelling(id, right)
  if (other && other.id !== name.id) throw new HttpError(409, 'conflict', `“${other.right}” is already on the list`)
  const next: SpaceName = { ...name, right, heardAs: heardList(right, b.heardAs ?? name.heardAs), updatedAt: Date.now() }
  check(next.right, next.heardAs)
  await saveName(next)
  return c.json({ name: next })
})

nameRoutes.delete('/:id/names/:nameId', async (c) => {
  const u = requireUser(c)
  const id = c.req.param('id')
  await requireRole(u.id, id, 'editor')
  const name = await getName(id, c.req.param('nameId'))
  if (!name) throw notFound('That name is gone')
  await deleteName(name.id)
  return c.json({ ok: true })
})
