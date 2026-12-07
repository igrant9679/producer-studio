// "Memory", part 4a: the rules a space has set for its AI (server routes/rules.ts, core/spaceRules.ts).
import type { RuleFrom, RuleWhere, SpaceRule, SpaceRulesList } from '@producer/core'
import { req, reqOnce } from './api'

const base = (ws: string) => `/workspaces/${encodeURIComponent(ws)}/rules`

export const rulesApi = {
  list: (ws: string) => req<SpaceRulesList>('GET', base(ws)),
  add: (ws: string, body: { text: string; where: RuleWhere; from?: RuleFrom }) => reqOnce<{ rule: SpaceRule }>('POST', base(ws), body),
  update: (ws: string, id: string, body: { text?: string; where?: RuleWhere; on?: boolean }) => req<{ rule: SpaceRule }>('PATCH', `${base(ws)}/${encodeURIComponent(id)}`, body),
  remove: (ws: string, id: string) => req<{ ok: true }>('DELETE', `${base(ws)}/${encodeURIComponent(id)}`),
  /** "Word it as a rule": the space's writer AI tidies the words (nothing is saved; a 503 "no AI" is not retried). */
  word: (ws: string, text: string) => req<{ text: string }>('POST', `${base(ws)}/word`, { text }),
}
