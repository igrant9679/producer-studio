// Producer Studio project model. One JSON document describes a whole edit; the browser preview and
// the HyperFrames export both evaluate it through `evaluate()` so what you see is what renders.
// All times are seconds (float). Positions are canvas pixels relative to the canvas centre.
import type { ChromaKey } from './key'
import type { Mask, MaskProp, SmartLayer } from './masks'

export type Id = string

export type AssetKind = 'video' | 'audio' | 'image'

export interface TranscriptWord {
  w: string
  start: number
  end: number
}

export interface TranscriptSegment {
  start: number
  end: number
  text: string
  words: TranscriptWord[]
  speaker?: string
}

export interface Transcript {
  language: string
  engine: string
  segments: TranscriptSegment[]
  /** Sound between the words that is no word (music, a laugh, somebody the transcript missed), in source seconds.
   * Present (even empty) once the word times were matched to the sound: then a gap outside these is quiet. */
  sounds?: Array<{ start: number; end: number }>
  /** Words the person said aren't the name they may have been (core/names.ts notNameKey): not offered again. */
  notNames?: string[]
}

export interface Asset {
  id: Id
  kind: AssetKind
  name: string
  /**
   * Media location. The server fills src/proxySrc/thumbnail/filmstrip.src with `/api/media/<id>/<variant>` URLs;
   * the export compiler maps asset ids to local files instead.
   */
  src: string
  /** Optional low-res proxy used for editing preview. */
  proxySrc?: string
  mime?: string
  duration?: number
  width?: number
  height?: number
  fps?: number
  hasAudio?: boolean
  sizeBytes?: number
  /** Storage key of a filmstrip sprite (horizontal strip of thumbnails) and its frame count. */
  filmstrip?: { src: string; frames: number; frameWidth: number; frameHeight: number }
  thumbnail?: string
  /** Peak amplitudes 0..1, `waveformRate` per second (at most ~4,000 of them for a long clip). */
  waveform?: number[]
  /** Peaks per second of `waveform`; absent means 50. */
  waveformRate?: number
  /** The full waveform (one byte per peak, 0..255, 50 per second) when `waveform` is a shortened copy. */
  waveformSrc?: string
  transcript?: Transcript
  /** Detected pauses (start/end seconds) used by "remove silences". */
  silences?: Array<{ start: number; end: number }>
  /** Music's beat, in the file's own seconds: the composer's grid (music composed on the cuts) and its tempo. Absent:
   * read from the waveform when needed (see assetBeats). */
  beats?: { bpm?: number; times: number[] }
  createdAt?: number
}

/** How a keyframe eases into the next one; `bezier` follows the keyframe's own curve. */
export type EaseName = 'linear' | 'easeIn' | 'easeOut' | 'easeInOut' | 'hold' | 'bezier'

/** CSS-style cubic-bezier control points x1, y1, x2, y2 (x in 0..1; y may overshoot). */
export type Bezier = [number, number, number, number]

export interface Keyframe {
  /** Seconds from the item's start. */
  t: number
  value: number
  ease?: EaseName
  /** The curve to the next keyframe when `ease` is 'bezier'. */
  bezier?: Bezier
}

/** Every keyframe-able numeric property. */
export type AnimProp = 'x' | 'y' | 'scale' | 'rotation' | 'opacity' | 'volume' | MaskProp

export type Keyframes = Partial<Record<AnimProp, Keyframe[]>>

export interface Transform {
  x: number
  y: number
  /** 1 = fit to canvas for media, font-size scale for text. */
  scale: number
  rotation: number
  flipX?: boolean
  flipY?: boolean
}

export type BlendMode =
  | 'normal'
  | 'multiply'
  | 'screen'
  | 'overlay'
  | 'darken'
  | 'lighten'
  | 'color-dodge'
  | 'color-burn'
  | 'hard-light'
  | 'soft-light'
  | 'difference'
  | 'exclusion'

/** Colour adjustments, each -100..100 (0 = neutral). */
export interface ColorAdjust {
  brightness: number
  contrast: number
  saturation: number
  exposure: number
  temperature: number
  tint: number
  hue: number
  sharpen: number
  vignette: number
}

/** The eight hue ranges an HSL adjustment works on (as in Lightroom). */
export type HueRange = 'red' | 'orange' | 'yellow' | 'green' | 'aqua' | 'blue' | 'purple' | 'magenta'

/** Hue shift, saturation and lightness for one hue range, each -100..100 (0 = neutral; hue ±100 = ±30°). */
export interface HslShift {
  h: number
  s: number
  l: number
}

/** A tone curve: points (input, output) in 0..1, sorted by input; absent or fewer than two points = straight. */
export type CurvePoints = Array<[number, number]>

/** Curves applied after the master curve: each channel's curve takes the master's output. */
export interface Curves {
  master?: CurvePoints
  r?: CurvePoints
  g?: CurvePoints
  b?: CurvePoints
}

/** Pixel colour grading (curves, then HSL, then a LUT), drawn the same in the preview and the export. */
export interface Grade {
  curves?: Curves
  hsl?: Partial<Record<HueRange, HslShift>>
  /** A LUT from `project.luts`, mixed in at `intensity` 0..100. */
  lut?: { id: Id; intensity: number }
}

/** A 3D LUT loaded from a .cube file: `size`³ RGB entries, red fastest, as bytes in base64. */
export interface Lut {
  id: Id
  name: string
  size: number
  data: string
}

export interface Crop {
  /** Fractions 0..1 of the source frame. */
  left: number
  top: number
  right: number
  bottom: number
}

export type AnimationPreset =
  | 'none'
  | 'fade'
  | 'slideLeft'
  | 'slideRight'
  | 'slideUp'
  | 'slideDown'
  | 'zoomIn'
  | 'zoomOut'
  | 'pop'
  | 'spin'
  | 'blur'
  | 'wipeLeft'
  | 'wipeRight'
  | 'typewriter'
  | 'rise'

export interface AnimationSpec {
  preset: AnimationPreset
  duration: number
}

export interface ItemAnimations {
  in?: AnimationSpec
  out?: AnimationSpec
  /** Looping emphasis for the whole item (pulse, float, shake). */
  combo?: { preset: 'pulse' | 'float' | 'shake' | 'swing' | 'none'; period: number }
}

export type EffectType =
  | 'blur'
  | 'shake'
  | 'zoomPulse'
  | 'flash'
  | 'vignette'
  | 'grain'
  | 'rgbSplit'
  | 'blackWhite'
  | 'vhs'
  | 'glow'
  | 'kenBurns'

export interface Effect {
  id: Id
  type: EffectType
  /** 0..100 */
  intensity: number
}

export type TransitionType =
  | 'crossfade'
  | 'dipBlack'
  | 'dipWhite'
  | 'slideLeft'
  | 'slideRight'
  | 'slideUp'
  | 'slideDown'
  | 'zoomIn'
  | 'zoomOut'
  | 'wipeLeft'
  | 'wipeRight'
  | 'blur'
  | 'spin'

/** A transition that plays across the cut between this item and the next adjacent item on its track. */
export interface Transition {
  type: TransitionType
  duration: number
}

export type BackgroundFill =
  | { type: 'color'; color: string }
  | { type: 'blur'; amount: number }
  | { type: 'image'; assetId: Id }

interface ItemBase {
  id: Id
  /** Timeline start in seconds. */
  start: number
  /** Timeline duration in seconds (already accounts for speed). */
  duration: number
  name?: string
  locked?: boolean
  /** Group id for items that move together (e.g. video + its separated audio). */
  linkId?: Id
  /** A part of a scene or graphic Producer revealed as a word is said: where that came from, so "Retime to the music"
   * can move it again (only while it is still where Producer put it). See onBeat.ts. */
  reveal?: import('./onBeat').RevealMark
}

interface VisualProps {
  transform: Transform
  opacity: number
  blend: BlendMode
  keyframes: Keyframes
  animations: ItemAnimations
  effects: Effect[]
  transitionOut?: Transition
  /**
   * Where this piece sits in the clip it was split from (seconds): `offset` from that clip's start, `length` its whole
   * duration. Ken Burns, loops, flashes and zoom pulses carry on across a cut instead of restarting. Absent: whole.
   */
  phase?: { offset: number; length: number }
}

/** Smart tools on a picture (masks.ts, key.ts): a shape mask and a chroma key, drawn alike in the preview and the export. */
interface SmartProps {
  mask?: Mask
  chromaKey?: ChromaKey
}

export interface VideoItem extends ItemBase, VisualProps, SmartProps {
  type: 'video'
  assetId: Id
  /** Source offset (seconds into the asset) at the item's start. */
  in: number
  speed: number
  volume: number
  muted?: boolean
  fadeIn: number
  fadeOut: number
  adjust: ColorAdjust
  filter?: { id: string; intensity: number }
  crop?: Crop
  fit: 'contain' | 'cover'
  background?: BackgroundFill
  /** If set, holds this source time for the whole item (freeze frame). */
  freezeAt?: number
  reverse?: boolean
  grade?: Grade
  /** Speed ramp (E-17): see `SpeedPoint`; `speed` then holds the clip's average speed. */
  speedRamp?: SpeedPoint[]
  /** Let the pitch follow the speed (faster sounds higher); absent: the voice keeps its pitch at any speed. */
  pitchShift?: boolean
  /** Smooth slow motion (E-17): a copy of the picture with frames made in between, played in place of the source. */
  smooth?: SmoothCopy
  /** What this piece shows of a conversation (roadmap step 16): who is framed, and how it was before. */
  shot?: import('./conversation').ShotMark
}

/**
 * One point of a speed ramp: the speed `v` (0.1–10×) at `t` seconds from the clip's start (timeline time). Between
 * points the speed changes evenly in steps of ratio (log scale), as HyperFrames' rate lane plays it; before the first
 * and after the last it holds. Points can lie outside the clip after a trim or a split, so the speed inside stays.
 */
export interface SpeedPoint {
  t: number
  v: number
}

/**
 * A smooth slow-motion copy of source `from`..`to` (seconds), made by the server (media.smooth) at `fps` with
 * in-between frames: the copy's time 0 is source `from`. While it is being made it has a `jobId` and no `assetId`.
 */
export interface SmoothCopy {
  from: number
  to: number
  fps: number
  assetId?: Id
  jobId?: string
}

export interface ImageItem extends ItemBase, VisualProps, SmartProps {
  type: 'image'
  assetId: Id
  adjust: ColorAdjust
  filter?: { id: string; intensity: number }
  crop?: Crop
  fit: 'contain' | 'cover'
  background?: BackgroundFill
  grade?: Grade
}

/**
 * An adjustment layer on an overlay track: its colour, filter and colour effects apply to everything beneath it for
 * its duration (its curves, HSL and LUT to the clips and images beneath); `opacity` (keyframable) is how strongly.
 */
export interface AdjustmentItem extends ItemBase {
  type: 'adjustment'
  opacity: number
  keyframes: Keyframes
  adjust: ColorAdjust
  filter?: { id: string; intensity: number }
  grade?: Grade
  effects: Effect[]
}

export interface AudioItem extends ItemBase {
  type: 'audio'
  assetId: Id
  in: number
  speed: number
  volume: number
  muted?: boolean
  fadeIn: number
  fadeOut: number
  keyframes: Keyframes
  /** Speed ramp (E-17), as on a video clip; `speed` then holds the clip's average speed. */
  speedRamp?: SpeedPoint[]
  /** Let the pitch follow the speed; absent: the pitch stays. */
  pitchShift?: boolean
  /** Voiceover generated by TTS keeps its script so it can be regenerated. */
  tts?: { text: string; voice: string; speed: number; /** How it was said (a VoiceStudio voice's direction). */ emotion?: string }
}

export interface TextStyle {
  fontFamily: string
  fontSize: number
  fontWeight: number
  italic: boolean
  underline: boolean
  align: 'left' | 'center' | 'right'
  letterSpacing: number
  lineHeight: number
  uppercase: boolean
  color: string
  stroke?: { color: string; width: number }
  background?: { color: string; radius: number; padding: number; opacity: number }
  shadow?: { color: string; blur: number; x: number; y: number }
  glow?: { color: string; blur: number }
  /** A colour gradient filling the letters (in place of `color`), `angle` in degrees as in CSS. */
  gradient?: { from: string; to: string; angle: number }
  /** Box width in canvas px; text wraps inside it. */
  boxWidth: number
  /** Shrink to fit: the text is drawn as large as it can be, up to its size, inside boxWidth × height. */
  fit?: { height: number }
}

/** Styling for a range of a text's characters (offsets into `text`, end exclusive). */
export interface TextSpan {
  start: number
  end: number
  color?: string
  fontWeight?: number
  italic?: boolean
  underline?: boolean
}

export interface TextItem extends ItemBase, VisualProps {
  type: 'text'
  text: string
  style: TextStyle
  /** Per-word styling: ranges of `text` drawn in another colour or weight, sorted and not overlapping. */
  spans?: TextSpan[]
  /** Template id this text was created from (for re-styling). */
  template?: string
  /** The text effect (TEXT_EFFECTS) last applied. */
  effect?: string
}

export interface CaptionItem extends ItemBase {
  type: 'caption'
  text: string
  /** Word timings relative to the item start, for karaoke highlight. */
  words?: TranscriptWord[]
}

export interface ShapeItem extends ItemBase, VisualProps {
  type: 'shape'
  shape: 'rect' | 'ellipse' | 'line' | 'triangle' | 'polygon' | 'star' | 'arrow' | 'bubble'
  width: number
  height: number
  fill: string
  radius: number
  /** A polygon's sides, a star's points (3-12; default 6 and 5). */
  points?: number
  stroke?: { color: string; width: number }
}

export type VisualItem = VideoItem | ImageItem | TextItem | ShapeItem
export type Item = VideoItem | ImageItem | AudioItem | TextItem | CaptionItem | ShapeItem | AdjustmentItem
export type ItemType = Item['type']

export type TrackKind = 'video' | 'overlay' | 'text' | 'audio' | 'caption'

export interface CaptionStyle {
  preset: string
  style: TextStyle
  /** Vertical position as fraction of canvas height (0 top .. 1 bottom). */
  position: number
  highlightColor: string
  mode: 'line' | 'word' | 'karaoke'
  maxWordsPerLine: number
}

export interface Track {
  id: Id
  kind: TrackKind
  name: string
  items: Item[]
  muted?: boolean
  hidden?: boolean
  locked?: boolean
  /** The main track is magnetic: items stay packed edge to edge with no gaps. */
  main?: boolean
  /** Caption tracks carry their style. */
  captionStyle?: CaptionStyle
  /** Sound tracks (audio, video, overlay): level of the whole track (1 = as mixed, up to +12 dB). */
  volume?: number
  /** Only soloed tracks are heard while any track is soloed. */
  solo?: boolean
  /** Duck under voice: dB this track drops while a voiceover or a clip with a transcript is speaking (0/absent = off). */
  duck?: number
  /** A caption track's language (BCP 47, e.g. "en", "es-MX"); a project can hold one track per language. */
  language?: string
}

export interface BrandKit {
  name: string
  colors: string[]
  fonts: { headline: string; body: string; mono?: string }
  logoAssetId?: Id
}

/** A named point on the timeline (M adds one at the playhead); `beat` ones come from beat detection on a music clip. */
export interface Marker {
  id: Id
  /** Timeline seconds. */
  t: number
  name?: string
  beat?: boolean
}

export interface Project {
  id: Id
  schema: 1
  name: string
  width: number
  height: number
  fps: number
  background: string
  /**
   * Tracks in visual stacking order: index 0 is drawn at the bottom. Audio/caption tracks can be anywhere;
   * caption tracks always draw on top of every visual track.
   */
  tracks: Track[]
  assets: Record<Id, Asset>
  brand?: BrandKit
  /** Timeline markers, by time. */
  markers?: Marker[]
  /** Producer AI metadata (brief, script) for projects built by the AI pipeline. */
  ai?: ProducerMeta
  /** Reveals land on the music's beat (the music clip's switch; false: on the words alone; absent: on the beat). */
  onBeat?: boolean
  /** The transcript's filler words and phrases ("um", "you know"); `on` ones are marked and removed. Absent: the defaults. */
  fillerWords?: Array<{ w: string; on: boolean }>
  /** LUTs loaded into this project (.cube files), by id. */
  luts?: Record<Id, Lut>
  /** Library tags (A-12): a big space's projects grouped by the words people give them. */
  tags?: string[]
  createdAt: number
  updatedAt: number
}

/** A diagram drawn from editable shapes and text, its parts appearing as the narration reaches them. */
export type SceneDiagram =
  | { type: 'steps'; items: string[] }
  | { type: 'cycle'; items: string[] }
  | { type: 'hub'; center: string; items: string[] }
  | { type: 'bars'; items: Array<{ label: string; value: number }>; unit?: string }
  | { type: 'compare'; left: { title: string; points: string[] }; right: { title: string; points: string[] } }
  | { type: 'timeline'; items: Array<{ label: string; detail?: string }> }
  | { type: 'stat'; value: string; label: string }

export type DiagramType = SceneDiagram['type']

/**
 * What fills the screen during a scene. Absent or `footage`: windows from the uploaded recordings (a title card when
 * there are none). The rest need no recording: animated text, a diagram, an AI still with slow motion, a stock clip
 * or photo, an AI-generated clip, or an animation of illustrations (`assetId` once generated or downloaded, so
 * re-assembling reuses it). `media` is one of the person's own clips or images from the library (a clip from `start`
 * to `end` seconds, or all of it).
 */
export type SceneVisual =
  | { kind: 'footage' }
  | { kind: 'motion'; points?: string[] }
  | { kind: 'diagram'; diagram: SceneDiagram }
  | { kind: 'image'; prompt: string; assetId?: Id }
  | { kind: 'stock'; query: string; assetId?: Id; credit?: MediaCredit; passedOver?: string[] }
  | { kind: 'photo'; query: string; assetId?: Id; credit?: MediaCredit; passedOver?: string[] }
  | { kind: 'aiVideo'; prompt: string; assetId?: Id }
  | { kind: 'media'; assetId: Id; start?: number; end?: number }
  /** A clip from the shared media library (mediaLibrary.ts CLIP_LIBRARY, by `id`); `assetId` is the space's copy once
   * added, so re-assembling reuses it. */
  | { kind: 'library'; id: string; assetId?: Id }
  | { kind: 'animation'; style: AnimationStyle; objects: SceneObject[] }
  /** Drawn in code by the space's AI from `prompt` (canvas, Rough.js and anidoodle's media), kept as `code` and rendered
   * to a clip; `style` is the drawing style the code was written for (absent: 'clean'); `shot` the named shot it is
   * drawn with (shots.ts SHOTS; absent: the drawing AI chooses); `finish` the person's finish for a 3D or Blender scene
   * (finish.ts FINISHES; absent: the style's own). */
  | { kind: 'drawn'; prompt: string; code?: string; assetId?: Id; style?: string; shot?: string; finish?: string; /** Drawn to the music's beat (part 5c): it keeps that timing until it is drawn again. */ beat?: boolean }
  /** A public web page recorded as a scroll (part 6c, server media/webCapture.ts): it holds on the headings and pictures the narration
   * names as it names them. `confirmed`: the person said the page is theirs or one they have the right to show (it is
   * not recorded without). `assetId` is the recording once made; `title` the page's own title. */
  | { kind: 'website'; url: string; confirmed: boolean; /** The space's AI chooses where it stops (a few cents). */ ai?: boolean; assetId?: Id; title?: string }

/**
 * Who made a stock clip or photo, and where it came from. `licence` is set when the licence asks for credit in the
 * video (CC BY, CC BY-SA): the scene then shows a small credit line.
 */
export interface MediaCredit {
  author: string
  url: string
  /** Pexels, Pixabay, Wikimedia Commons, Openverse. */
  source?: string
  licence?: string
}

/**
 * How an animation scene moves its illustrations. row: they pop in one by one as they are named · journey: the first
 * travels past the others · orbit: the rest circle the first · grow: each grows bigger than the last · burst: copies
 * of the rest fly out of the first · change: the first turns into the second (before → after).
 */
export type AnimationStyle = 'row' | 'journey' | 'orbit' | 'grow' | 'burst' | 'change'

/**
 * One illustration in an animation scene: `name` is what it shows (searched in open-source illustration sets),
 * `label` an optional caption. `assetId` / `icon` once found, so re-assembling reuses it.
 */
export interface SceneObject {
  name: string
  label?: string
  assetId?: Id
  /** The illustration found, e.g. fluent-emoji-flat:rocket. */
  icon?: string
}

export type VisualKind = SceneVisual['kind']

export interface ScriptScene {
  id: string
  title: string
  headline: string
  narration: string
  /** Source footage windows in seconds. */
  footage: Array<{ assetId: Id; start: number; end: number }>
  visuals?: string
  /** What fills the screen (videos made from an idea); absent = footage windows as before. */
  visual?: SceneVisual
  voice?: { assetId: Id; duration: number }
  /** This scene narrated in another voice or at another speed than the brief's (re-narrating one scene, A-7). */
  narrator?: { voice?: string; speed?: number }
}

/**
 * A character seen in more than one scene of a video made from an idea. Its look is said once, here, and given word
 * for word to every generated picture and clip that shows it, so it is the same character each time.
 */
export interface ScriptCharacter {
  /** What the scenes call it, e.g. "the small orange fox". */
  name: string
  /** How it looks, in a sentence or two a painter could follow: kind, build, colours and markings, eyes, clothes. */
  look: string
  /** How tall it stands, in centimetres, true to life: what keeps the characters the right size next to each other
   * in every clip (absent on casts written before sizes were asked for). */
  heightCm?: number
}

export interface ProducerMeta {
  brief?: {
    title: string
    audience: string
    goal: string
    tone: string
    template: string
    voice: string
    aspect: '16:9' | '9:16' | '1:1'
    notes?: string
    /** Where the video comes from: uploaded recordings (default), or an idea / pasted script with no recordings. */
    source?: 'recordings' | 'idea'
    /** The topic, outline or full script to make the video from (source = idea). */
    idea?: string
    /** Target length in seconds (source = idea). */
    lengthSec?: number
    /** How AI-drawn scenes are drawn (DRAWING_STYLES; absent: 'clean'). */
    drawingStyle?: string
    /** The look of the video's AI pictures and clips (AI_LOOKS; absent or 'auto': each prompt's own). */
    aiLook?: string
    /** 'full': every scene is an AI video clip (source = idea; needs a key that makes clips). Absent: AI clips only
     * where they matter most. */
    motion?: 'full'
    /** Flowing scenes: an AI clip that follows another starts from that clip's last frame, so the film runs on from
     * shot to shot instead of cutting (absent: each clip starts on its own). */
    flow?: boolean
    /** Long shots: a scene longer than one AI clip gets one shot extended to its length, up to the model's extendTo
     * (Gemini Omni, 30 s), instead of its clip repeated (absent: repeated). Billed per second generated. */
    longShots?: boolean
    /** Scene visuals the writer may use (source = idea); AI images and clips also need a key that can make them. Your
     * own clips and images (`media`) come with the script request's asset ids, not this list. */
    visualKinds?: VisualKind[]
    /** The space's brand kit the video uses (absent: the default kit). */
    brandKitId?: string
    /** Background music: a song from the media library ('library:<id>', or 'library' for the one that suits the tone,
     * see musicChoice), or music composed for the video on its scene cuts (a style from MUSIC_STYLES, or 'auto': the
     * one that suits the tone). Absent or 'off': none. */
    music?: string
    /** The brand kit's logo (its name, while it has none) small in a corner through the scenes (absent: none). */
    logoStamp?: boolean
    /** Sound effects on the cuts, on graphics as they appear and on the title and close cards (absent: none). */
    soundEffects?: boolean
    /** Time reveals to the music: each part of a scene appears on the beat near its word (false: on the word alone;
     * absent: on the beat whenever there is music). */
    onBeat?: boolean
    /** Parts a video can go without (false: left out; absent: included; see videoParts). */
    narration?: boolean
    captions?: boolean
    onScreenText?: boolean
    cards?: boolean
    /** How the captions look (see captionStyleForBrief): a CAPTION_PRESETS look, a FONTS font, a size and a place.
     * Absent: the brand kit's look in its body font, at the look's own size and place. */
    captionPreset?: string
    captionFont?: string
    captionSize?: 'small' | 'medium' | 'large'
    captionPosition?: 'top' | 'middle' | 'bottom'
  }
  script?: {
    scenes: ScriptScene[]
    /** The characters that return from scene to scene (videos made from an idea; absent: none were named). */
    cast?: ScriptCharacter[]
    message?: string
    /** The brief this script was written from (a brief changed since can leave the narration out of date). */
    brief?: ProducerMeta['brief']
  }
  status?: 'draft' | 'transcribed' | 'scripted' | 'voiced' | 'assembled'
  /** The timeline as the last assembly left it: assembling again over edits made since asks first. */
  assembled?: { fingerprint: string; at: number }
  /** The rough cut watched before the video is made (step 39, roughCut.ts); gone once it is. */
  rough?: import('./roughCut').RoughCut
}

/** Evaluated state of the project at one instant — consumed by renderers. */
export interface FrameLayer {
  itemId: Id
  trackId: Id
  type: 'video' | 'image' | 'text' | 'shape' | 'caption' | 'adjustment'
  assetId?: Id
  /** Source time to display (video only). */
  mediaTime?: number
  /** CSS for the layer's positioned wrapper: left/top are the centre point in canvas px. */
  box: { cx: number; cy: number; width: number; height: number }
  transform: string
  opacity: number
  filter: string
  blend: BlendMode
  clipPath?: string
  /** Overlay decorations drawn above the layer (vignette/grain) as CSS backgrounds. */
  overlay?: string
  objectFit?: 'contain' | 'cover' | 'fill'
  crop?: Crop
  background?: BackgroundFill
  /** The clip's colour (adjust and look, without its animation's brightness or blur): a blurred fill shows it too. */
  colourFilter?: string
  /** `full`: the whole text's markup when `html` shows part of it (typewriter); a fit is measured on it. */
  text?: { html: string; style: TextStyle; full?: string }
  shape?: ShapeItem
  /** Pixel grades drawn over the picture in order (the clip's own, then adjustment layers above it), each mixed in at `mix`. */
  grades?: Array<{ grade: Grade; mix: number }>
  /** Adjustment layer: the CSS filter applied to everything beneath it. */
  backdrop?: string
  /** Mask and chroma key (masks.ts). */
  smart?: SmartLayer
  z: number
}

export interface FrameAudio {
  itemId: Id
  assetId: Id
  mediaTime: number
  volume: number
  /** The clip's speed at this moment (a ramp's changes over time). */
  speed: number
  /** The pitch follows the speed (see `pitchShift`). */
  pitchShift?: boolean
}

export interface FrameState {
  time: number
  layers: FrameLayer[]
  audio: FrameAudio[]
}
