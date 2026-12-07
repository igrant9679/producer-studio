// "Memory", part 4b: the space's graphics library (server routes/spaceGraphics.ts, core/spaceGraphics.ts).
import type { KeepGraphic, KeepResult, SpaceGraphicsList } from '@producer/core'
import { req, reqOnce } from './api'

const base = (ws: string) => `/workspaces/${encodeURIComponent(ws)}/graphics`

export const graphicsApi = {
  list: (ws: string) => req<SpaceGraphicsList>('GET', base(ws)),
  /** The graphics just put on, kept (one already there counts a use). */
  keep: (ws: string, body: { projectId?: string; projectName?: string; graphics: KeepGraphic[] }) => reqOnce<KeepResult>('POST', `${base(ws)}/keep`, body),
  rename: (ws: string, id: string, name: string) => req<{ ok: true; name: string }>('PATCH', `${base(ws)}/${encodeURIComponent(id)}`, { name }),
  remove: (ws: string, id: string) => req<{ ok: true }>('DELETE', `${base(ws)}/${encodeURIComponent(id)}`),
}
