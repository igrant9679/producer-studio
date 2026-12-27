// Project -> HyperFrames composition (index.html). Media elements are declared statically with HyperFrames timing
// attributes (HyperFrames owns decode/seek/mix); one paused GSAP timeline drives the bundled StageRenderer so every
// frame is produced by the same evaluate() the editor preview uses.
import { projectDuration } from './ops'
import { MAX_GAIN, type SoundSpan, laneParts, soloActive, trackAudible, trackSpans } from './audio'
import { exportVideoTiming } from './runtime'
import { rateLane, smoothSource, sourceOffset } from './speed'
import type { PassPicture } from './passes'
import type { Project } from './types'
import { escapeHtml, round, safeColor } from './util'

export interface CompileOptions {
  /** Path (relative to index.html) of an asset's source file. */
  assetPath: (assetId: string) => string
  /** Path of a pre-extracted still for a freeze-frame item (server extracts it with ffmpeg). */
  freezeFramePath?: (itemId: string) => string | undefined
  /** Path of a server-made reversed copy of a video item's source (exportVideoTiming's `reversed` range). */
  reversedPath?: (itemId: string) => string | undefined
  /** Path of a still of the frame a video item holds before its file starts (exportVideoTiming's `hold`). */
  holdFramePath?: (itemId: string) => string | undefined
  /**
   * Path of a server-made copy of a clip's sound with its pitch following its speed (speed.ts `shiftsPitch`): it
   * covers the clip's sound span (audio.ts) in timeline time, so it plays at 1x from the span's start.
   */
  pitchShiftPath?: (itemId: string) => string | undefined
  /** Relative path of the bundled renderer (packages/core dist/runtime.js). */
  runtimePath: string
  /** Relative path of gsap.min.js. */
  gsapPath: string
  /** @font-face rules for every font the project uses (local files). */
  fontFaceCss: string
  title?: string
  /**
   * Render size. When it differs from the project canvas, the stage keeps canvas coordinates and is scaled up/down
   * inside a composition of this size, so text, shapes and captions are drawn natively at the output resolution
   * (no bitmap upscaling) and source footage keeps its full detail.
   */
  outputWidth?: number
  outputHeight?: number
}

function attr(v: string | number): string {
  return escapeHtml(String(v))
}

/**
 * One clip's sound. Its level over time (clip keyframes and fades, crossfades into transitions, track volume, ducking:
 * see audio.ts) goes in as a volume lane, which HyperFrames plays as the gain itself in place of data-volume, so the
 * export is heard at the levels the preview plays.
 */
function audioTag(p: Project, span: SoundSpan, trackIndex: number, src: string, solo: boolean, shifted?: string): string {
  const it = span.item
  return laneParts(p, span, solo)
    .map((part, k) => {
      const pts = part.points
      const flat = pts.every((x) => Math.abs(x.v - pts[0].v) < 1e-4)
      // a speed ramp plays as a rate lane (speed.ts): the source times the preview plays. A pitch-shifted copy is
      // already at the clip's speed, so it plays at 1× from the span's start.
      const rate = shifted ? null : rateLane(it, part.start)
      const lanes = [...(flat ? [] : [{ target: 'volume', points: pts }]), ...(rate ? [{ target: 'rate', points: rate }] : [])]
      const lane = lanes.length ? ` data-automation='${JSON.stringify({ version: 1, lanes })}'` : ''
      const volume = flat ? (pts[0]?.v ?? 0) : Math.min(MAX_GAIN, Math.max(0, it.volume))
      const mediaStart = shifted ? part.start - span.start : part.mediaStart
      const speed = !shifted && !rate && it.speed !== 1 ? ` data-playback-rate="${clampRate(it.speed)}"` : ''
      // the parts of a long lane overlap at their joins: they alternate tracks too
      return `<audio id="a-${attr(it.id)}${k ? `-p${k + 1}` : ''}" src="${attr(shifted ?? src)}" data-start="${round(part.start, 4)}" data-duration="${round(part.end - part.start, 4)}" data-media-start="${round(mediaStart, 4)}" data-volume="${round(volume, 3)}" data-track-index="${trackIndex + (k % 2 ? 2000 : 0)}"${speed}${lane}></audio>`
    })
    .join('\n')
}

function clampRate(speed: number): number {
  return Math.min(10, Math.max(0.1, speed))
}

/** Part of the timeline drawn somewhere else in a composition: from..to (project seconds) plays from `at`. */
interface Cut {
  from: number
  to: number
  at: number
  fps: number
}

/** The elements of a project's clips, and of the sound the clips carry. `cut`: only what shows in that part. */
function clipElements(p: Project, opts: CompileOptions, cut?: Cut): { body: string[]; audio: string[] } {
  const body: string[] = []
  const audio: string[] = []
  let trackIndex = 0
  const solo = soloActive(p)
  for (let ti = 0; ti < p.tracks.length; ti++) {
    const track = p.tracks[ti]
    if (track.kind === 'audio' || track.kind === 'caption') continue
    trackIndex++
    const spans = new Map(trackAudible(p, track, solo) ? trackSpans(p, track).map((x) => [x.item.id, x]) : [])
    for (let ii = 0; ii < track.items.length; ii++) {
      const it = track.items[ii]
      if (it.type === 'video') {
        const freeze = it.freezeAt !== undefined ? opts.freezeFramePath?.(it.id) : undefined
        const reversed = it.reverse ? opts.reversedPath?.(it.id) : undefined
        if (freeze) {
          body.push(`<div data-ps-layer="${attr(it.id)}" style="position:absolute;display:none"><img data-ps-content src="${attr(freeze)}" alt=""></div>`)
        } else {
          // smooth slow motion: the copy with frames made in between, whose time 0 is source `from`
          const smooth = reversed ? null : smoothSource(p, it)
          const src = reversed ?? opts.assetPath(smooth?.assetId ?? it.assetId)
          // the file starts at the clip's true offset and pre-rolls into an incoming transition only the footage that
          // exists before its first frame (a reversed copy is padded with it); before that the held frame shows, as
          // in the preview. A reversed clip without its copy just plays the source from its in-point.
          const tm = exportVideoTiming(p, ti, ii)
          let from = it.reverse && !reversed ? it.start : tm.from
          let mediaStart = it.reverse && !reversed ? it.in : tm.mediaStart - (smooth?.from ?? 0)
          let end = tm.end
          // A part shows the frames the whole export would. HyperFrames reads the numbers written here (to the
          // ten-thousandth of a second), takes the clip's frames every 1/fps from its media start, and shows frame
          // floor((t - start) × fps): a part starts from those same numbers, moves a clip's start only by whole frames,
          // and writes them in full.
          const exact = !!cut
          if (cut) {
            from = round(from, 4)
            mediaStart = round(mediaStart, 4)
            // the clip goes on from before the part: start it a frame before its last frame before the part, so the
            // part's first frame isn't the clip's first (which ffmpeg can show twice: core/passes.ts, PassPiece.before)
            if (from < cut.from) {
              const straight = it.speed === 1 && !it.speedRamp?.length && !(it.reverse && !reversed)
              if (straight) {
                const frames = Math.max(0, Math.floor((cut.from - from) * cut.fps + 1e-9) - 1) / cut.fps
                mediaStart += frames
                from += frames
              } else {
                mediaStart += sourceOffset(it, cut.from - it.start) - sourceOffset(it, from - it.start)
                from = cut.from
              }
            }
            end = Math.min(end, cut.to)
            if (end - from < 1e-4) continue
          }
          const place = cut ? cut.at - cut.from : 0
          const num = (v: number) => (exact ? String(v) : String(round(v, 4)))
          // a speed ramp is a rate lane from the element's start (speed.ts)
          const rate = rateLane(it, from)
          const holdSrc = tm.hold && !(cut && tm.hold.until <= cut.from) && (reversed || !it.reverse) ? opts.holdFramePath?.(it.id) : undefined
          const hold = holdSrc ? `<img data-ps-hold="${round(tm.hold!.until, 4)}" src="${attr(holdSrc)}" alt="">` : ''
          const timing = `data-start="${num(from + place)}" data-duration="${num(end - from)}" data-media-start="${num(mediaStart)}" data-track-index="${trackIndex}"${rate ? ` data-automation='${JSON.stringify({ version: 1, lanes: [{ target: 'rate', points: rate }] })}'` : it.speed !== 1 ? ` data-playback-rate="${clampRate(it.speed)}"` : ''}`
          // a blurred fill comes first: it shares the clip's depth, so the page's order puts it behind (as the preview does)
          if (it.background?.type === 'blur' && track.main) {
            body.push(`<div data-ps-bg="${attr(it.id)}" style="position:absolute;inset:0;display:none;overflow:hidden"><video id="vb-${attr(it.id)}" src="${attr(src)}" ${timing} muted playsinline></video>${hold}</div>`)
          }
          body.push(`<div data-ps-layer="${attr(it.id)}" style="position:absolute;display:none"><video id="v-${attr(it.id)}" data-ps-content src="${attr(src)}" ${timing} muted playsinline></video>${hold}</div>`)
          // its sound (none for a reversed clip, as in the preview), widened into the transitions either side;
          // neighbours overlap there, so they alternate tracks
          const span = spans.get(it.id)
          if (span) audio.push(audioTag(p, span, 100 + trackIndex + (ii % 2 ? 1000 : 0), opts.assetPath(it.assetId), solo, opts.pitchShiftPath?.(it.id)))
        }
      } else if (it.type === 'image') {
        if (it.background?.type === 'blur' && track.main)
          body.push(`<div data-ps-bg="${attr(it.id)}" style="position:absolute;inset:0;display:none;overflow:hidden"><img src="${attr(opts.assetPath(it.assetId))}" alt=""></div>`)
        body.push(`<div data-ps-layer="${attr(it.id)}" style="position:absolute;display:none"><img data-ps-content src="${attr(opts.assetPath(it.assetId))}" alt=""></div>`)
      } else if (it.type === 'text' || it.type === 'shape' || it.type === 'adjustment') {
        body.push(`<div data-ps-layer="${attr(it.id)}" style="position:absolute;display:none"><div data-ps-content></div></div>`)
      }
    }
  }
  return { body, audio }
}

/** The sound of the audio tracks. */
function trackSound(p: Project, opts: CompileOptions): string[] {
  const audio: string[] = []
  const solo = soloActive(p)
  let audioTrack = 200
  for (const track of p.tracks) {
    if (track.kind !== 'audio' || !trackAudible(p, track, solo)) continue
    audioTrack++
    for (const span of trackSpans(p, track)) audio.push(audioTag(p, span, audioTrack + (track.items.indexOf(span.item) % 2 ? 1000 : 0), opts.assetPath(span.item.assetId), solo, opts.pitchShiftPath?.(span.item.id)))
  }
  return audio
}

/** The page's top: its size, its scripts and its type. `clear`: nothing is painted behind the stage. `silent`: no words (HyperFrames fetches a typeface a page names and doesn't bring). */
function pageHead(p: Project, opts: CompileOptions, o: { clear?: boolean; silent?: boolean } = {}): string {
  const outW = Math.round(opts.outputWidth ?? p.width)
  const outH = Math.round(opts.outputHeight ?? p.height)
  const scaled = outW !== p.width || outH !== p.height
  // goes into a <style> block: only a checked colour, never the raw document string
  const background = o.clear ? 'transparent' : safeColor(p.background, '#000000')
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=${outW}, height=${outH}">
<title>${escapeHtml(opts.title ?? p.name)}</title>
<script src="${attr(opts.gsapPath)}"></script>
<script src="${attr(opts.runtimePath)}"></script>
<style>
${opts.fontFaceCss}
html, body { margin: 0; padding: 0; background: ${background}; }
#root { position: relative; width: 100%; height: 100%; overflow: hidden; background: ${background};${o.silent ? '' : " font-family: 'Inter', sans-serif;"} }
#stage { position: absolute; left: 0; top: 0; width: ${p.width}px; height: ${p.height}px; overflow: hidden; background: ${background};${scaled ? ` transform: scale(${(outW / p.width).toFixed(6)}, ${(outH / p.height).toFixed(6)}); transform-origin: 0 0;` : ''} }
</style>
</head>
`
}

const scriptJson = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c')

const assetPaths = (p: Project, opts: CompileOptions) => Object.fromEntries(Object.keys(p.assets).map((id) => [id, opts.assetPath(id)]))

export function compileToHyperFrames(p: Project, opts: CompileOptions): string {
  const duration = Math.max(0.1, projectDuration(p))
  const outW = Math.round(opts.outputWidth ?? p.width)
  const outH = Math.round(opts.outputHeight ?? p.height)
  const clips = clipElements(p, opts)
  const body = clips.body
  const audio = [...clips.audio, ...trackSound(p, opts)]
  // captions and text layers are created by the renderer at runtime (no media)
  // The page gets what it renders, not the video's making-of: `ai` (the brief, the idea, the script and every AI-drawn
  // scene's drawing code) stays out. It is large, it isn't the viewer's, and a 3D scene's code naming THREE made the
  // composition lint refuse the whole export ("uses Three.js but no Three.js script is loaded").
  const projectJson = JSON.stringify({ ...p, ai: undefined }).replace(/</g, '\\u003c')
  const assetMap = assetPaths(p, opts)
  return `${pageHead(p, opts)}<body>
<div id="root" data-composition-id="main" data-start="0" data-width="${outW}" data-height="${outH}" data-duration="${round(duration, 4)}">
<div id="stage">
${body.join('\n')}
</div>
${audio.join('\n')}
</div>
<script>
(function () {
  var project = ${projectJson};
  var assets = ${JSON.stringify(assetMap)};
  var root = document.getElementById('stage');
  var renderer = new ProducerRuntime.StageRenderer(root, project, {
    mode: 'export',
    resolveUrl: function (id) { return assets[id] || ''; }
  });
  var proxy = { t: 0 };
  var tl = gsap.timeline({ paused: true });
  tl.to(proxy, { t: ${round(duration, 4)}, duration: ${round(duration, 4)}, ease: 'none', onUpdate: function () { renderer.render(proxy.t); } });
  renderer.render(0);
  window.__timelines['main'] = tl;
})();
</script>
</body>
</html>
`
}

// ---------- an export in parts (passes.ts) ----------

/**
 * How long a page of exactly `frames` frames says it is. HyperFrames draws every frame a length reaches into, so a length
 * rounded up by a hair is a frame too many: 239 frames at 30 a second, written as 7.9667 s, came out as 240 (14 exports
 * in a week of Dec 2026 were made whole because of it). So it is written a hundredth of a frame short.
 */
export const framesLength = (frames: number, fps: number) => round((frames - 0.01) / fps, 4)

/** The pictures the browser draws once each, one a frame: `fps` frames a second, transparent where nothing is drawn. */
export function compilePictures(p: Project, pictures: PassPicture[], fps: number, opts: CompileOptions): string {
  const outW = Math.round(opts.outputWidth ?? p.width)
  const outH = Math.round(opts.outputHeight ?? p.height)
  const duration = framesLength(pictures.length, fps)
  // pictures load with the page; everything else is drawn from the layers
  const images = p.tracks.flatMap((t) => t.items).filter((i) => i.type === 'image' && pictures.some((x) => x.layers.some((l) => l.itemId === i.id)))
  const body = images.flatMap((i) => {
    if (i.type !== 'image') return []
    const src = attr(opts.assetPath(i.assetId))
    return [
      ...(i.background?.type === 'blur' ? [`<div data-ps-bg="${attr(i.id)}" style="position:absolute;inset:0;display:none;overflow:hidden"><img src="${src}" alt=""></div>`] : []),
      `<div data-ps-layer="${attr(i.id)}" style="position:absolute;display:none"><img data-ps-content src="${src}" alt=""></div>`,
    ]
  })
  return `${pageHead(p, opts, { clear: true })}<body>
<div id="root" data-composition-id="main" data-start="0" data-width="${outW}" data-height="${outH}" data-duration="${duration}">
<div id="stage">
${body.join('\n')}
</div>
</div>
<script>
(function () {
  var project = ${scriptJson({ ...p, ai: undefined, tracks: [] })};
  var assets = ${scriptJson(assetPaths(p, opts))};
  var pictures = ${scriptJson(pictures)};
  var renderer = new ProducerRuntime.StageRenderer(document.getElementById('stage'), project, {
    mode: 'export',
    resolveUrl: function (id) { return assets[id] || ''; }
  });
  function draw(t) {
    var x = pictures[Math.max(0, Math.min(pictures.length - 1, Math.floor(t * ${fps} + 0.01)))];
    renderer.renderLayers(x.layers, x.opaque);
  }
  var proxy = { t: 0 };
  var tl = gsap.timeline({ paused: true });
  tl.to(proxy, { t: ${duration}, duration: ${duration}, ease: 'none', onUpdate: function () { draw(proxy.t); } });
  draw(0);
  window.__timelines['main'] = tl;
})();
</script>
</body>
</html>
`
}

/** A stretch of the project's frames: `count` frames from frame `from`. */
export interface Stretch {
  from: number
  count: number
}

/**
 * Only these stretches of the project, one after the other, without sound: the frames the browser must draw whole.
 * Each stretch has a stage of its own with the clips that show in it, drawn at the project's own times.
 */
/** Frames before the first part on a page of parts: the video it makes starts with them (render/passes.ts). */
export const STRETCH_LEAD = 2

export function compileStretches(p: Project, stretches: Stretch[], fps: number, opts: CompileOptions): string {
  const outW = Math.round(opts.outputWidth ?? p.width)
  const outH = Math.round(opts.outputHeight ?? p.height)
  // frames before the first part, so a clip started up to two frames before a part never starts before 0
  const total = stretches.reduce((s, x) => s + x.count, 0) + STRETCH_LEAD
  const duration = total / fps
  let at = STRETCH_LEAD
  const parts = stretches.map((s, k) => {
    const from = s.from / fps
    const to = (s.from + s.count) / fps
    // a clip can be in several stretches: each has its own copy, under its own name
    const name = (id: string) => `${id}_s${k}`
    const real = new Map<string, string>()
    const shown = stretchProject(p, from, to)
    const project = { ...shown, tracks: shown.tracks.map((t) => ({ ...t, items: t.items.map((i) => (real.set(name(i.id), i.id), { ...i, id: name(i.id) })) })) } as Project
    const of = (f?: (id: string) => string | undefined) => (id: string) => f?.(real.get(id) ?? id)
    const el = clipElements(project, { ...opts, freezeFramePath: of(opts.freezeFramePath), reversedPath: of(opts.reversedPath), holdFramePath: of(opts.holdFramePath) }, { from, to, at: at / fps, fps })
    const first = at
    at += s.count
    return { first, from: s.from, project, body: el.body }
  })
  // the stage's own style is #stage's: here there is one for each stretch
  const head = pageHead(p, opts).replace('#stage {', '.stage {')
  return `${head}<body>
<div id="root" data-composition-id="main" data-start="0" data-width="${outW}" data-height="${outH}" data-duration="${round(duration, 4)}">
${parts.map((x, k) => `<div class="stage" id="stage-${k}">\n${x.body.join('\n')}\n</div>`).join('\n')}
</div>
<script>
(function () {
  var parts = ${scriptJson(parts.map(({ first, from, project }) => ({ first, from, project: { ...project, ai: undefined } })))};
  var assets = ${scriptJson(assetPaths(p, opts))};
  parts.forEach(function (x, k) {
    x.root = document.getElementById('stage-' + k);
    x.renderer = new ProducerRuntime.StageRenderer(x.root, x.project, {
      mode: 'export',
      resolveUrl: function (id) { return assets[id] || ''; }
    });
    // the renderer makes its root relative, which would stack the stages one under another
    x.root.style.position = 'absolute';
  });
  function draw(t) {
    var n = Math.max(0, Math.min(${total - 1}, Math.floor(t * ${fps} + 0.01)));
    var on = 0;
    for (var k = 0; k < parts.length; k++) if (parts[k].first <= n) on = k;
    for (var j = 0; j < parts.length; j++) parts[j].root.style.visibility = j === on ? 'visible' : 'hidden';
    for (var h = 0; h < parts.length; h++) parts[h].root.style.zIndex = h === on ? '1' : '0';
    var x = parts[on];
    x.renderer.render((x.from + n - x.first) / ${fps} + 1e-6);
  }
  var proxy = { t: 0 };
  var tl = gsap.timeline({ paused: true });
  tl.to(proxy, { t: ${round(duration, 4)}, duration: ${round(duration, 4)}, ease: 'none', onUpdate: function () { draw(proxy.t); } });
  draw(0);
  window.__timelines['main'] = tl;
})();
</script>
</body>
</html>
`
}

/** The clips that show between two times (and those their transitions need), with their places kept. */
export function stretchProject(p: Project, from: number, to: number): Project {
  // a transition reaches into the clips either side of a cut
  const reach = 3
  return { ...p, tracks: p.tracks.filter((t) => t.kind !== 'audio').map((t) => ({ ...t, items: t.items.filter((i) => i.start < to + reach && i.start + i.duration > from - reach) })) } as Project
}

/** Only the project's sound, on a small blank page `seconds` long (a whole number, so a slow frame rate cuts nothing off). */
export function compileSound(p: Project, opts: CompileOptions): { html: string; seconds: number } | undefined {
  const audio = [...clipElements(p, opts).audio, ...trackSound(p, opts)]
  if (!audio.length) return undefined
  const seconds = Math.ceil(projectDuration(p) + 0.001)
  const page = { ...p, width: SOUND_PAGE, height: SOUND_PAGE }
  return {
    seconds,
    html: `${pageHead(page, { ...opts, outputWidth: SOUND_PAGE, outputHeight: SOUND_PAGE, fontFaceCss: '' }, { silent: true })}<body>
<div id="root" data-composition-id="main" data-start="0" data-width="${SOUND_PAGE}" data-height="${SOUND_PAGE}" data-duration="${seconds}">
<div id="stage"></div>
${audio.join('\n')}
</div>
<script>
(function () {
  var tl = gsap.timeline({ paused: true });
  tl.to({ t: 0 }, { t: 1, duration: ${seconds} });
  window.__timelines['main'] = tl;
})();
</script>
</body>
</html>
`,
  }
}

const SOUND_PAGE = 64
