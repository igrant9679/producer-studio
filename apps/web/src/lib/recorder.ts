// Recording in Producer (roadmap step 10; plans/next-roadmap.md on the reports branch): the parts of the recorder that
// aren't the window. Which format the browser records in, the file's name, the clock, the camera bubble's place in a
// screen recording, the teleprompter's pace, and where the pieces of a recording are kept while it is made (the
// browser's own storage, so a closed tab or a crash doesn't lose it). Step 28: on a phone or tablet, the front or back
// camera, upright 9:16 or sideways 16:9, and the screen kept awake while recording.

/** What is recorded: the camera, the screen, or the screen with the camera in a corner bubble. */
export type RecordKind = 'camera' | 'screen' | 'both'

/** Which camera on a phone or tablet: the one facing you, or the one on the back. */
export type Facing = 'user' | 'environment'
/** The picture's shape on a phone or tablet: upright 9:16 or sideways 16:9. */
export type Shape = 'upright' | 'sideways'

/**
 * What to ask the camera for. A chosen camera (by id) wins; on a phone or tablet the facing and the shape are asked for
 * as ideals (a phone held upright gives an upright picture by itself; the shape makes it so when it is held sideways
 * too, as far as the camera allows). On a computer, the camera's own 16:9.
 */
export function cameraConstraints(o: { camId?: string; handheld: boolean; facing: Facing; shape: Shape }): MediaTrackConstraints {
  if (o.camId) return { deviceId: { exact: o.camId }, width: { ideal: 1920 }, height: { ideal: 1080 } }
  if (!o.handheld) return { width: { ideal: 1920 }, height: { ideal: 1080 } }
  const upright = o.shape === 'upright'
  return { facingMode: { ideal: o.facing }, width: { ideal: upright ? 1080 : 1920 }, height: { ideal: upright ? 1920 : 1080 }, aspectRatio: { ideal: upright ? 9 / 16 : 16 / 9 } }
}

/** The longest recording (minutes). */
export const MAX_RECORD_MINUTES = 60

/** The formats tried, best first: Chrome and Edge record WebM, Safari MP4. The server converts either. */
export const RECORD_MIMES = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4;codecs=avc1,mp4a', 'video/mp4'] as const

/** The first format this browser can record, or undefined when it can't record at all. */
export function pickMime(supported: (mime: string) => boolean = (m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m)): string | undefined {
  return RECORD_MIMES.find((m) => supported(m))
}

/** The file ending for a recorded format. */
export const extFor = (mime: string) => (mime.startsWith('video/mp4') ? 'mp4' : 'webm')

/** A recording's file name, from when it was made: "Recording 11 Dec 2026 13.25.webm". */
export function recordingName(at: Date, mime: string): string {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
  const two = (n: number) => String(n).padStart(2, '0')
  return `Recording ${at.getDate()} ${months[at.getMonth()]} ${at.getFullYear()} ${two(at.getHours())}.${two(at.getMinutes())}.${extFor(mime)}`
}

/** The recording clock: 0:07, 12:30, 1:02:03. */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const two = (n: number) => String(n).padStart(2, '0')
  return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`
}

/** Where the camera bubble goes in a screen recording: a circle in the bottom-right corner, a fifth of the short side. */
export function bubbleRect(width: number, height: number): { x: number; y: number; size: number } {
  const size = Math.round(Math.min(width, height) * 0.2)
  const margin = Math.round(Math.min(width, height) * 0.03)
  return { x: width - size - margin, y: height - size - margin, size }
}

/** The square of a camera picture that fills the bubble (the middle of it, cropped to a square). */
export function bubbleCrop(width: number, height: number): { sx: number; sy: number; side: number } {
  const side = Math.min(width, height)
  return { sx: Math.round((width - side) / 2), sy: Math.round((height - side) / 2), side }
}

// ---------------- the teleprompter ----------------

/** Words a minute: where the prompter starts, and how far it goes. */
export const PROMPTER_WPM = { start: 140, min: 80, max: 220, step: 10 }

/** The words of a script, as the prompter shows them. */
export const scriptWords = (script: string) => script.split(/\s+/).filter(Boolean)

/** How long a script takes to say at a pace (seconds). */
export const scriptSeconds = (script: string, wpm: number) => Math.round((scriptWords(script).length / Math.max(1, wpm)) * 60)

/**
 * The prompter's place, in words, after `seconds` of reading: the pace changes as the person changes it, so the place
 * moves on from where it was at each change (`from` words at `since` seconds). Never past the end.
 */
export function prompterWord(o: { seconds: number; wpm: number; from?: number; since?: number; total: number }): number {
  const read = ((o.seconds - (o.since ?? 0)) * o.wpm) / 60
  return Math.min(o.total, Math.max(0, (o.from ?? 0) + read))
}

// ---------------- the pieces of a recording, kept as it is made ----------------

/** A recording's pieces, kept in order, with when it started and its format. */
export interface ChunkStore {
  put(session: string, index: number, chunk: Blob): Promise<void>
  /** Recordings left from before (a closed tab, a crash), newest first. */
  sessions(): Promise<Array<{ session: string; startedAt: number; mime: string; pieces: number; bytes: number }>>
  begin(session: string, mime: string, startedAt: number): Promise<void>
  /** The whole recording, its pieces in order. */
  whole(session: string): Promise<Blob | null>
  remove(session: string): Promise<void>
}

/** A store in memory: for tests, and for a browser with no storage (a private window), where nothing survives a crash. */
export function memoryStore(): ChunkStore {
  const heads = new Map<string, { startedAt: number; mime: string }>()
  const pieces = new Map<string, Blob[]>()
  return {
    async begin(session, mime, startedAt) {
      heads.set(session, { mime, startedAt })
      pieces.set(session, [])
    },
    async put(session, index, chunk) {
      const list = pieces.get(session) ?? []
      list[index] = chunk
      pieces.set(session, list)
    },
    async sessions() {
      return [...heads.entries()]
        .map(([session, h]) => {
          const list = (pieces.get(session) ?? []).filter(Boolean)
          return { session, startedAt: h.startedAt, mime: h.mime, pieces: list.length, bytes: list.reduce((n, b) => n + b.size, 0) }
        })
        .sort((a, b) => b.startedAt - a.startedAt)
    },
    async whole(session) {
      const h = heads.get(session)
      const list = (pieces.get(session) ?? []).filter(Boolean)
      return h && list.length ? new Blob(list, { type: h.mime }) : null
    },
    async remove(session) {
      heads.delete(session)
      pieces.delete(session)
    },
  }
}

const DB = 'producer-recordings'
/** The browser's own storage (IndexedDB): one store of recordings, one of their pieces keyed [session, index]. */
export function browserStore(): ChunkStore {
  if (typeof indexedDB === 'undefined') return memoryStore()
  let opened: Promise<IDBDatabase> | undefined
  const db = () =>
    (opened ??= new Promise<IDBDatabase>((resolve, reject) => {
      const r = indexedDB.open(DB, 1)
      r.onupgradeneeded = () => {
        r.result.createObjectStore('heads', { keyPath: 'session' })
        r.result.createObjectStore('pieces')
      }
      r.onsuccess = () => resolve(r.result)
      r.onerror = () => reject(r.error)
    }))
  const done = (t: IDBTransaction) =>
    new Promise<void>((resolve, reject) => {
      t.oncomplete = () => resolve()
      t.onerror = () => reject(t.error)
      t.onabort = () => reject(t.error)
    })
  const all = <T,>(req: IDBRequest<T>) =>
    new Promise<T>((resolve, reject) => {
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
  const range = (session: string) => IDBKeyRange.bound([session, 0], [session, Number.MAX_SAFE_INTEGER])
  return {
    async begin(session, mime, startedAt) {
      const t = (await db()).transaction('heads', 'readwrite')
      t.objectStore('heads').put({ session, mime, startedAt })
      await done(t)
    },
    async put(session, index, chunk) {
      const t = (await db()).transaction('pieces', 'readwrite')
      t.objectStore('pieces').put(chunk, [session, index])
      await done(t)
    },
    async sessions() {
      const d = await db()
      const heads = await all(d.transaction('heads').objectStore('heads').getAll() as IDBRequest<Array<{ session: string; mime: string; startedAt: number }>>)
      const out = []
      for (const h of heads) {
        const list = await all(d.transaction('pieces').objectStore('pieces').getAll(range(h.session)) as IDBRequest<Blob[]>)
        out.push({ ...h, pieces: list.length, bytes: list.reduce((n, b) => n + b.size, 0) })
      }
      return out.sort((a, b) => b.startedAt - a.startedAt)
    },
    async whole(session) {
      const d = await db()
      const h = await all(d.transaction('heads').objectStore('heads').get(session) as IDBRequest<{ mime: string } | undefined>)
      const list = await all(d.transaction('pieces').objectStore('pieces').getAll(range(session)) as IDBRequest<Blob[]>)
      return h && list.length ? new Blob(list, { type: h.mime }) : null
    },
    async remove(session) {
      const t = (await db()).transaction(['heads', 'pieces'], 'readwrite')
      t.objectStore('heads').delete(session)
      t.objectStore('pieces').delete(range(session))
      await done(t)
    },
  }
}

// ---------------- the browser's camera, screen and recorder (one object, so tests can stand in for them) ----------------

/** The part of MediaRecorder the window uses. */
export interface MiniRecorder {
  state: string
  ondataavailable: ((e: { data: Blob }) => void) | null
  onstop: (() => void) | null
  start(timeslice: number): void
  pause(): void
  resume(): void
  stop(): void
}

/** Ticks that keep coming when the tab is behind another window (a worker's timer isn't slowed like the page's). */
export function ticker(ms: number, tick: () => void): () => void {
  try {
    const url = URL.createObjectURL(new Blob([`setInterval(() => postMessage(0), ${ms})`], { type: 'text/javascript' }))
    const w = new Worker(url)
    w.onmessage = tick
    return () => {
      w.terminate()
      URL.revokeObjectURL(url)
    }
  } catch {
    const id = setInterval(tick, ms)
    return () => clearInterval(id)
  }
}

/** A screen or window the desktop app can record (10c). */
export interface CaptureSource {
  id: string
  name: string
  kind: 'screen' | 'window'
  thumbnail: string
}

/** The desktop app's capture bridge (preload `producerDesktop.capture`). */
export interface DesktopCapture {
  sources(): Promise<CaptureSource[]>
  choose(id: string): Promise<boolean>
  /** Where the mouse is on the chosen screen (0..1), null off it or for a window. */
  cursor(): Promise<{ x: number; y: number } | null>
}

export interface RecorderDeps {
  /** The desktop app's own screen chooser and mouse position; undefined on the website. */
  desktop(): DesktopCapture | undefined
  /** Whether this browser can record at all (a recorder and a camera). */
  available(): boolean
  /** Whether it can share the screen. */
  canShareScreen(): boolean
  /** The camera and/or microphone. */
  userMedia(c: MediaStreamConstraints): Promise<MediaStream>
  /** The screen (the browser asks which). */
  screen(): Promise<MediaStream>
  devices(): Promise<MediaDeviceInfo[]>
  mime(): string | undefined
  recorder(stream: MediaStream, mime: string): MiniRecorder
  store(): ChunkStore
  /**
   * The screen with the camera in a round corner bubble, drawn together into one picture as it records. Returns the
   * drawn picture's stream and a stop.
   */
  compose(screen: MediaStream, camera: MediaStream): { stream: MediaStream; stop: () => void } | null
  /** One stream of a picture and a sound. */
  combine(picture: MediaStream, sound: MediaStream): MediaStream
  /** A phone or tablet: touch only, no mouse (front/back camera and the picture's shape are offered). */
  handheld(): boolean
  /** Keep the screen on (a phone dims and locks while you talk); resolves with the release, null when it can't. */
  keepAwake(): Promise<(() => void) | null>
}

let shared: ChunkStore | undefined

function composeStreams(screen: MediaStream, camera: MediaStream): { stream: MediaStream; stop: () => void } | null {
  const canvas = document.createElement('canvas')
  const g = canvas.getContext('2d')
  if (!g || typeof canvas.captureStream !== 'function') return null
  const vid = (s: MediaStream) => {
    const v = document.createElement('video')
    v.muted = true
    v.playsInline = true
    v.srcObject = s
    void v.play().catch(() => undefined)
    return v
  }
  const sv = vid(screen)
  const cv = vid(camera)
  const set = screen.getVideoTracks()[0]?.getSettings?.() ?? {}
  canvas.width = Math.round((set.width ?? 1920) / 2) * 2
  canvas.height = Math.round((set.height ?? 1080) / 2) * 2
  const draw = () => {
    if (sv.videoWidth && (sv.videoWidth !== canvas.width || sv.videoHeight !== canvas.height)) {
      canvas.width = Math.round(sv.videoWidth / 2) * 2
      canvas.height = Math.round(sv.videoHeight / 2) * 2
    }
    g.drawImage(sv, 0, 0, canvas.width, canvas.height)
    if (cv.videoWidth) {
      const b = bubbleRect(canvas.width, canvas.height)
      const c = bubbleCrop(cv.videoWidth, cv.videoHeight)
      g.save()
      g.beginPath()
      g.arc(b.x + b.size / 2, b.y + b.size / 2, b.size / 2, 0, Math.PI * 2)
      g.clip()
      g.drawImage(cv, c.sx, c.sy, c.side, c.side, b.x, b.y, b.size, b.size)
      g.restore()
      g.lineWidth = Math.max(2, b.size / 60)
      g.strokeStyle = 'rgba(255,255,255,0.9)'
      g.beginPath()
      g.arc(b.x + b.size / 2, b.y + b.size / 2, b.size / 2, 0, Math.PI * 2)
      g.stroke()
    }
  }
  const stopTick = ticker(1000 / 30, draw)
  const stream = canvas.captureStream(30)
  return {
    stream,
    stop: () => {
      stopTick()
      stream.getTracks().forEach((t) => t.stop())
      sv.srcObject = null
      cv.srcObject = null
    },
  }
}

/** The real browser. Replace its members in tests. */
export const recorderDeps: RecorderDeps = {
  desktop: () => (globalThis as { producerDesktop?: { capture?: DesktopCapture } }).producerDesktop?.capture,
  available: () => typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && !!pickMime(),
  canShareScreen: () => typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getDisplayMedia,
  userMedia: (c) => navigator.mediaDevices.getUserMedia(c),
  screen: () => navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: false }),
  devices: () => (navigator.mediaDevices?.enumerateDevices ? navigator.mediaDevices.enumerateDevices() : Promise.resolve([])),
  mime: () => pickMime(),
  recorder: (stream, mime) => new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 5_000_000 }) as unknown as MiniRecorder,
  store: () => (shared ??= browserStore()),
  compose: composeStreams,
  combine: (picture, sound) => new MediaStream([...picture.getVideoTracks(), ...sound.getAudioTracks()]),
  handheld: () => {
    try {
      return typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches && !matchMedia('(any-pointer: fine)').matches
    } catch {
      return false
    }
  },
  keepAwake: async () => {
    const wl = (navigator as Navigator & { wakeLock?: { request(type: 'screen'): Promise<{ release(): Promise<void> }> } }).wakeLock
    if (!wl) return null
    try {
      const lock = await wl.request('screen')
      return () => void lock.release().catch(() => undefined)
    } catch {
      // the page isn't visible, or the battery saver said no
      return null
    }
  },
}

