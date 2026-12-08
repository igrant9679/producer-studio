// "Memory", part 4a: the rules a space has set for its AI (server routes/rules.ts, core/spaceRules.ts).
import type { GraphicKind, RuleFrom, RuleSuggestion, RuleWhere, SpaceRule, SpaceRulesList } from '@producer/core'
import { req, reqOnce } from './api'

const base = (ws: string) => `/workspaces/${encodeURIComponent(ws)}/rules`

export const rulesApi = {
  list: (ws: string) => req<SpaceRulesList>('GET', base(ws)),
  add: (ws: string, body: { text: string; where: RuleWhere; from?: RuleFrom; corrections?: string[] }) => reqOnce<{ rule: SpaceRule }>('POST', base(ws), body),
  update: (ws: string, id: string, body: { text?: string; where?: RuleWhere; on?: boolean }) => req<{ rule: SpaceRule }>('PATCH', `${base(ws)}/${encodeURIComponent(id)}`, body),
  remove: (ws: string, id: string) => req<{ ok: true }>('DELETE', `${base(ws)}/${encodeURIComponent(id)}`),
  /** "Word it as a rule": the space's writer AI tidies the words (nothing is saved; a 503 "no AI" is not retried). */
  word: (ws: string, text: string) => req<{ text: string }>('POST', `${base(ws)}/word`, { text }),
  /** Part 4c: a correction made; answers with the rule it now suggests, if one. */
  correct: (
    ws: string,
    body:
      | { kind: 'note'; text: string; where?: RuleWhere; occasion?: string; from?: RuleFrom }
      | { kind: 'graphic-off'; graphics: GraphicKind[]; occasion?: string; from?: { projectId?: string; projectName?: string } },
  ) => reqOnce<{ kept: number; suggestion?: RuleSuggestion }>('POST', `${base(ws)}/corrections`, body),
  suggestions: (ws: string) => req<{ suggestions: RuleSuggestion[] }>('GET', `${base(ws)}/suggestions`),
  dismiss: (ws: string, ids: string[]) => req<{ ok: true }>('POST', `${base(ws)}/suggestions/dismiss`, { ids }),
}

/**
 * Part 4c: a correction kept in the space; the rule it now suggests, if one. Never fails the work it sits beside: with
 * no space (the demo), for a viewer, or when it can't be kept, nothing is suggested.
 */
export async function noteCorrection(workspaceId: string | null | undefined, body: Parameters<typeof rulesApi.correct>[1]): Promise<RuleSuggestion | undefined> {
  if (!workspaceId) return undefined
  if (body.kind === 'note' && body.text.trim().length < 2) return undefined
  try {
    return (await rulesApi.correct(workspaceId, body)).suggestion
  } catch {
    return undefined
  }
}
