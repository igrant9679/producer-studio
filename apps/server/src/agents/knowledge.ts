// What an agent knows about the space beyond its projects (roadmap step 27): Producer's own guides (step 23), so "how
// do I…" is answered from what the screens say, and the space's names list (step 22), so a name it writes is spelled
// the space's way. It may add a name, as "Add to the space's names" does; changing or deleting one stays in Producer.
import * as z from 'zod/v4'
import { guidesAnswer } from '@producer/core'
import { addName, NewName } from '../routes/names'
import { listNames } from '../services/spaceNames'
import { json, parse } from './common'
import type { Agent } from './keys'

export const KNOWLEDGE_READ = {
  find_guide: z
    .object({ query: z.string().trim().min(1).max(200).describe('The job in the person’s words, e.g. "add captions" or "send to Publisher"') })
    .describe('Producer’s own guides: how a person does a job in Producer’s website, step by step, with buttons and menus named as they are on screen (in **bold**). Use it when the person asks how to do something in Producer, and answer from it. With no guide for it, it lists the guides there are.'),
  get_names: z
    .object({})
    .describe('The space’s names list: names, products and words of its own, each spelled the way the space wants, with what speech recognition tends to hear instead. Write every one of them as listed.'),
} as const

export const KNOWLEDGE_EDIT = {
  add_name: z
    .object({
      right: z.string().trim().min(2).max(60).describe('The name as it should be written'),
      heardAs: z.array(z.string().trim().min(1).max(60)).max(12).optional().describe('How a transcript wrote it wrongly, if you saw it ("coke roll" for Kokoro)'),
    })
    .describe('Add a name to the space’s names list, or add what it was heard as to the one with the same letters. Producer then offers to correct it in transcripts. Use it only when the person asks, or agrees.'),
} as const

export const KNOWLEDGE_TITLES: Record<string, string> = { find_guide: 'Find a guide', get_names: 'Read the space’s names', add_name: 'Add to the space’s names' }

export async function knowledgeRead(a: Agent, name: keyof typeof KNOWLEDGE_READ, raw: unknown, base?: string): Promise<string> {
  if (name === 'find_guide') {
    const i = parse(name, KNOWLEDGE_READ.find_guide, raw)
    const found = guidesAnswer(i.query, false)
    if (!('guides' in found)) return json({ ...found, note: 'No guide covers that. Say so rather than guessing at Producer’s screens.' })
    return json({ guides: found.guides.map((g) => (g.startsAt ? { ...g, startsAt: `${base ?? ''}${g.startsAt}` } : g)) })
  }
  parse(name, KNOWLEDGE_READ.get_names, raw)
  const names = await listNames(a.workspaceId)
  return json({
    names: names.map((n) => ({ name: n.right, ...(n.heardAs.length ? { heardAs: n.heardAs } : {}) })),
    ...(names.length ? {} : { note: 'The space has no names listed. A person adds them in Producer: Settings → Names.' }),
  })
}

export async function knowledgeEdit(a: Agent, raw: unknown): Promise<string> {
  const i = parse('add_name', KNOWLEDGE_EDIT.add_name, raw)
  const r = await addName(a.workspaceId, { id: a.user.id, name: a.user.name }, NewName.parse({ right: i.right, heardAs: i.heardAs ?? [] }))
  return json({ ok: true, added: r.added, name: r.name.right, heardAs: r.name.heardAs, note: r.added ? 'Added to the space’s names.' : 'It was on the list already: what it is heard as was added to it.' })
}
