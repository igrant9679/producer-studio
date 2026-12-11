// Record now in the desktop app (roadmap step 10, part 10c): Electron has no screen chooser of its own on Windows, so the
// app lists the screens and windows (with a small picture of each) for Record now to show, and hands the chosen one to
// the page's getDisplayMedia. While a whole screen records, the page asks where the mouse is (about ten times a second)
// as a share of that screen, for "Zoom to where I was working". Only the app's own local pages may ask.
import { type DesktopCapturerSource, type Rectangle, type Session, desktopCapturer, ipcMain, screen } from 'electron'
import { cursorShare, sourceKind, sourceList } from './capture-list'
import { isLocal } from './security'

export interface SourceView {
  id: string
  name: string
  kind: 'screen' | 'window'
  /** A small picture of it (a data: URL). */
  thumbnail: string
}

let listed: DesktopCapturerSource[] = []
let chosen: DesktopCapturerSource | null = null
let bounds: Rectangle | null = null

export function setupCapture(s: Session, ownWindowIds: () => string[]) {
  s.setDisplayMediaRequestHandler((req, cb) => {
    const src = chosen
    chosen = null
    // only our own pages, and only what the person chose in Record now
    if (!isLocal(req.frame?.url ?? '') || !src) return cb({})
    cb({ video: src })
  })

  ipcMain.handle('capture:sources', async (e): Promise<SourceView[]> => {
    if (!isLocal(e.senderFrame?.url ?? '')) return []
    listed = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 320, height: 180 }, fetchWindowIcons: false })
    const screens = listed.filter((x) => sourceKind(x.id) === 'screen').length
    return sourceList(listed, ownWindowIds()).map((x) => {
      const full = listed.find((y) => y.id === x.id)!
      return { id: x.id, name: sourceKind(x.id) === 'screen' ? (screens > 1 ? full.name : 'Your whole screen') : full.name, kind: sourceKind(x.id), thumbnail: full.thumbnail.toDataURL() }
    })
  })

  ipcMain.handle('capture:choose', (e, id: unknown): boolean => {
    if (!isLocal(e.senderFrame?.url ?? '') || typeof id !== 'string') return false
    const src = listed.find((x) => x.id === id)
    if (!src) return false
    chosen = src
    // the mouse is followed on a whole screen (a window's place on the desktop isn't known)
    bounds = sourceKind(src.id) === 'screen' ? (screen.getAllDisplays().find((d) => String(d.id) === src.display_id)?.bounds ?? (screen.getAllDisplays().length === 1 ? screen.getPrimaryDisplay().bounds : null)) : null
    return true
  })

  ipcMain.handle('capture:cursor', (e) => {
    if (!isLocal(e.senderFrame?.url ?? '') || !bounds) return null
    return cursorShare(screen.getCursorScreenPoint(), bounds)
  })
}
