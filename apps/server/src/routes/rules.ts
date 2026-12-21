// "Memory", part 4a: the rules a space has set for its AI, mounted at /api/workspaces.
//   GET    /:id/rules            the rules, who saved each (any member)
//   POST   /:id/rules            save one (an editor or owner)
//   PATCH  /:id/rules/:ruleId    change its words, where it applies, on or off (an owner, or whoever saved it)
//   DELETE /:id/rules/:ruleId    delete it (an owner, or whoever saved it)
//   POST   /:id/rules/word       "Word it as a rule": the space's writer AI tidies the words (an editor or owner)
//   POST   /:id/rules/corrections           part 4c: a correction made (a note typed, a kind of graphic turned off);
//                                           answers with the rule it now suggests, if one (an editor or owner)
//   GET    /:id/rules/suggestions           the rules suggested from the space's corrections (none for a viewer)
//   POST   /:id/rules/suggestions/dismiss   "Not now": that suggestion is never made again (an editor or owner)
// A space keeps up to 30 rules, and the ones that are on stay within 2,000 characters together (core rulesProblem).
import { Hono } from 'hono'
import * as z from 'zod/v4'
import { CORRECTION_TEXT_MAX, type Correction, RULE_TEXT_MAX, type RuleSuggestion, type RuleWhere, type SpaceRule, type SpaceRulesList, rulesProblem } from '@producer/core'
import { requireProvider } from '../ai/provider'
import { type AppEnv, requireUser } from '../auth'
import { HttpError, body, forbidden, notFound, requireRole, roleAtLeast } from '../http'
import { newId } from '../ids'
import { limitAi } from '../limits'
import { addCorrection, dismissCorrections, ruleSuggestions } from '../services/spaceCorrections'
import { deleteRule, getRule, insertRule, listRules, saveRule } from '../services/spaceRules'

export const ruleRoutes = new Hono<AppEnv>()

const Where = z.enum(['everywhere', 'writing', 'graphics', 'cutting', 'drawings', 'check', 'posts'])
const Text = z.string().trim().min(2).max(RULE_TEXT_MAX)
const From = z.object({
  source: z.enum(['rewrite', 'assistant', 'brief', 'voice-studio', 'settings', 'suggestion', 'ready-to-post', 'website']),
  projectId: z.string().max(100).optional(),
  projectName: z.string().max(200).optional(),
})

const tidy = (s: string) => s.trim().replace(/\s+/g, ' ')

function check(rules: SpaceRule[]) {
  const problem = rulesProblem(rules)
  if (problem) throw new HttpError(409, 'conflict', problem)
}

ruleRoutes.get('/:id/rules', async (c) => {
  const u = requireUser(c)
  const id = c.req.param('id')
  const role = await requireRole(u.id, id, 'viewer')
  return c.json({ rules: await listRules(id, { names: true }), canAdd: roleAtLeast(role, 'editor') } satisfies SpaceRulesList)
})

ruleRoutes.post('/:id/rules', async (c) => {
  const u = requireUser(c)
  const id = c.req.param('id')
  await requireRole(u.id, id, 'editor')
  // corrections: the suggestion it was saved from (part 4c), put aside so it isn't offered again
  const b = await body(c, z.object({ text: Text, where: Where.default('everywhere'), from: From.optional(), corrections: z.array(z.string().max(80)).max(400).optional() }))
  const now = Date.now()
  const rule: SpaceRule = { id: newId('rl'), text: tidy(b.text), where: b.where, on: true, ...(b.from ? { from: b.from } : {}), createdBy: u.id, createdAt: now, updatedAt: now }
  check([...(await listRules(id)), rule])
  await insertRule(id, rule)
  if (b.corrections?.length) await dismissCorrections(id, b.corrections)
  return c.json({ rule: { ...rule, createdByName: u.name } })
})

/** The rule, when the person may change it: an owner of the space, or whoever saved it (and is still an editor). */
async function ownRule(userId: string, workspaceId: string, ruleId: string): Promise<SpaceRule> {
  const role = await requireRole(userId, workspaceId, 'editor')
  const rule = await getRule(workspaceId, ruleId)
  if (!rule) throw notFound('That rule is gone')
  if (role !== 'owner' && rule.createdBy !== userId) throw forbidden('Only an owner of the space, or whoever saved the rule, can change it')
  return rule
}

ruleRoutes.patch('/:id/rules/:ruleId', async (c) => {
  const u = requireUser(c)
  const id = c.req.param('id')
  const rule = await ownRule(u.id, id, c.req.param('ruleId'))
  const b = await body(c, z.object({ text: Text.optional(), where: Where.optional(), on: z.boolean().optional() }))
  const next: SpaceRule = { ...rule, ...(b.text !== undefined ? { text: tidy(b.text) } : {}), ...(b.where ? { where: b.where } : {}), ...(b.on !== undefined ? { on: b.on } : {}), updatedAt: Date.now() }
  check((await listRules(id)).map((r) => (r.id === next.id ? next : r)))
  await saveRule(next)
  return c.json({ rule: next })
})

ruleRoutes.delete('/:id/rules/:ruleId', async (c) => {
  const u = requireUser(c)
  const id = c.req.param('id')
  const rule = await ownRule(u.id, id, c.req.param('ruleId'))
  await deleteRule(rule.id)
  return c.json({ ok: true })
})

export const WORD_PROMPT =
  'Turn this note to an AI video producer into one rule it should follow from now on: one short instruction in plain words, in the imperative ("Write…", "Never…", "Always…"), keeping every name, word and number exactly as given. Output only the rule.'

ruleRoutes.post('/:id/rules/word', async (c) => {
  const u = requireUser(c)
  const id = c.req.param('id')
  await requireRole(u.id, id, 'editor')
  const b = await body(c, z.object({ text: z.string().trim().min(2).max(2000) }))
  // no rules on this call: it words a new one
  const provider = await requireProvider(id, 'writer')
  await limitAi(u.id, id)
  const out = await provider.write({ kind: 'rewrite', workspaceId: id, prompt: `${WORD_PROMPT}\n\nThe note: ${b.text}`, maxWords: 40 }, () => undefined)
  const text = tidy(out.replace(/^["“'‘]+|["”'’]+$/g, '')).slice(0, RULE_TEXT_MAX)
  if (!text) throw new HttpError(502, 'server', 'The AI gave no wording back. Try again, or save your own words.')
  return c.json({ text })
})

// Part 4c. A note typed (the rewrite box, Voice Studio's writer, a brief's notes) or a kind of graphic turned off in Add
// graphics. `occasion`: what was corrected (a video, a scene of it), so trying again on the same thing counts once.
const Correct = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('note'), text: z.string().trim().min(2).max(4000), where: Where.default('writing'), occasion: z.string().max(300).optional(), from: From.optional() }),
  z.object({ kind: z.literal('graphic-off'), graphics: z.array(z.enum(['stat', 'list', 'compare', 'bars', 'timeline', 'term', 'picture'])).min(1).max(7), occasion: z.string().max(300).optional(), from: From.omit({ source: true }).optional() }),
])

ruleRoutes.post('/:id/rules/corrections', async (c) => {
  const u = requireUser(c)
  const id = c.req.param('id')
  await requireRole(u.id, id, 'editor')
  const b = await body(c, Correct)
  const now = Date.now()
  const base = { occasion: (b.occasion ?? '').trim(), dismissed: false, createdBy: u.id, createdAt: now }
  const made: Correction[] =
    b.kind === 'note'
      ? [{ id: newId('cr'), kind: 'note', text: tidy(b.text).slice(0, CORRECTION_TEXT_MAX), where: b.where as RuleWhere, ...(b.from ? { from: b.from } : {}), ...base }]
      : [...new Set(b.graphics)].map((g) => ({ id: newId('cr'), kind: 'graphic-off' as const, text: g, where: 'graphics' as const, ...(b.from ? { from: { source: 'suggestion' as const, ...b.from } } : {}), ...base }))
  for (const m of made) await addCorrection(id, m)
  const mine = new Set(made.map((m) => m.id))
  // the suggestion this correction tipped over (or added to), to offer where it was made
  const suggestion: RuleSuggestion | undefined = (await ruleSuggestions(id, now)).find((s) => s.ids.some((i) => mine.has(i)))
  return c.json({ kept: made.length, ...(suggestion ? { suggestion } : {}) })
})

ruleRoutes.get('/:id/rules/suggestions', async (c) => {
  const u = requireUser(c)
  const id = c.req.param('id')
  const role = await requireRole(u.id, id, 'viewer')
  // a viewer can't save rules, so is offered none
  return c.json({ suggestions: roleAtLeast(role, 'editor') ? await ruleSuggestions(id) : [] })
})

ruleRoutes.post('/:id/rules/suggestions/dismiss', async (c) => {
  const u = requireUser(c)
  const id = c.req.param('id')
  await requireRole(u.id, id, 'editor')
  const b = await body(c, z.object({ ids: z.array(z.string().max(80)).min(1).max(400) }))
  await dismissCorrections(id, b.ids)
  return c.json({ ok: true })
})
