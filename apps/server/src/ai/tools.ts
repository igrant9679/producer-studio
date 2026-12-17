// Editor-assistant tools: zod-validated inputs mapped onto pure core ops. Each handler mutates `state.project`
// (replacing it with the op's result) and records a human-readable change.
import * as z from 'zod/v4'
import {
  ANIMATION_PRESETS,
  ASPECT_RATIOS,
  CAPTION_PRESETS,
  EFFECTS,
  FILTERS,
  FONTS,
  RAMP_PRESETS,
  TEXT_TEMPLATES,
  TRANSITIONS,
  VOICES,
  addAsset,
  addItem,
  applyRampPreset,
  captionStyleFromPreset,
  captionTrack,
  captionTracks,
  createAudioItem,
  createTextItem,
  cutSourceRanges,
  deleteItems,
  fillerWordRanges,
  findItem,
  freezeAtEnd,
  freezeFrame,
  generateCaptions,
  itemEnd,
  itemWords,
  linkItems,
  moveLinked,
  projectDuration,
  removeSilences,
  round,
  separateAudio,
  setAspect,
  setItemSpeed,
  rampPresetOf,
  setKeyframe,
  setSpeedRamp,
  showOnlyCaptionTrack,
  speechTrack,
  splitAt,
  trimLinked,
  uid,
  unlinkItems,
  withLinked,
  updateItem,
  updateTrack,
  type Asset,
  type AudioItem,
  type Item,
  type Project,
  type TextItem,
  type Track,
  type Transcript,
  type VideoItem,
} from '@producer/core'
import { RULE_TEXT_MAX, type RuleWhere, guidesAnswer, sourceOffset, wordsNeedTiming } from '@producer/core'

export interface ToolState {
  project: Project
  playhead: number
  selection: string[]
  changes: string[]
  /** Rules offered to the person (offer_rule): shown as cards, saved only when they press one. */
  offers?: Array<{ text: string; where: RuleWhere }>
}

/** Server services a tool may need (injected so handlers can be unit-tested without I/O). */
export interface ToolEnv {
  transcribe(assetId: string): Promise<Transcript>
  tts(text: string, voice: string, speed: number): Promise<{ asset: Asset; duration: number }>
  /** The desktop app (find_guide leaves out the website's own guides). */
  desktop?: boolean
}

export class ToolError extends Error {}

const ids = <T extends readonly { id: string }[]>(list: T) => list.map((x) => x.id) as unknown as [T[number]['id'], ...T[number]['id'][]]

const Time = z.number().min(0).max(36000)
const ItemId = z.string().min(1).describe('Item id from get_timeline')
const CaptionTrackId = z.string().min(1).describe('Caption track id from get_timeline (default: the shown caption track)')
const CaptionLanguage = z.string().min(2).max(20).describe('Pick the caption track by its language code (e.g. "es"), instead of trackId')
const RAMP_IDS = RAMP_PRESETS.map((r) => r.id) as [string, ...string[]]

export const TOOL_SCHEMAS = {
  get_timeline: z.object({}).describe('Compact summary of the edit: canvas, duration, playhead, selection, tracks and items (ids, types, times, text), assets.'),
  get_transcript: z.object({ itemId: ItemId }).describe('Words spoken inside a video/audio item, with TIMELINE times in seconds (use for transcript cuts).'),
  split_at: z.object({ time: Time.describe('Timeline seconds'), itemIds: z.array(ItemId).optional().describe('Items to split; default every item under the time') }).describe('Split items at a timeline time.'),
  trim_item: z.object({ itemId: ItemId, edge: z.enum(['start', 'end']), time: Time.describe('New timeline time for that edge') }).describe('Trim the start or end edge of an item to a timeline time (main track ripples). Linked items sharing that edge are trimmed with it.'),
  move_item: z.object({ itemId: ItemId, start: Time, trackId: z.string().optional() }).describe('Move an item to a new start time (and optionally another track). Linked items move with it.'),
  delete_items: z.object({ itemIds: z.array(ItemId).min(1), ripple: z.boolean().optional().describe('Close the gaps on non-main tracks') }).describe('Delete items, with the items linked to them. The main track always closes gaps.'),
  link_items: z.object({ itemIds: z.array(ItemId).min(2) }).describe('Link items (e.g. a video and audio recorded apart) so they split, trim, move and delete together.'),
  unlink_items: z.object({ itemIds: z.array(ItemId).min(1) }).describe('Unlink items (and the rest of their group) so each can be edited on its own.'),
  add_text: z
    .object({
      text: z.string().min(1).max(500),
      start: Time,
      duration: z.number().min(0.1).max(3600),
      template: z.enum(ids(TEXT_TEMPLATES)).optional(),
      position: z.enum(['top', 'center', 'bottom', 'lower-third']).optional(),
      x: z.number().optional().describe('Canvas px from centre (overrides position)'),
      y: z.number().optional().describe('Canvas px from centre, positive is down (overrides position)'),
    })
    .describe('Add a text item.'),
  update_text_style: z
    .object({
      itemId: ItemId,
      text: z.string().max(500).optional(),
      fontFamily: z.enum(FONTS).optional(),
      fontSize: z.number().min(8).max(600).optional(),
      fontWeight: z.number().int().min(100).max(900).optional(),
      color: z.string().optional(),
      align: z.enum(['left', 'center', 'right']).optional(),
      italic: z.boolean().optional(),
      uppercase: z.boolean().optional(),
      letterSpacing: z.number().optional(),
      background: z.object({ color: z.string(), opacity: z.number().min(0).max(1).optional(), radius: z.number().optional(), padding: z.number().optional() }).nullable().optional(),
      stroke: z.object({ color: z.string(), width: z.number().min(0).max(40) }).nullable().optional(),
      shadow: z.object({ color: z.string(), blur: z.number(), x: z.number().optional(), y: z.number().optional() }).nullable().optional(),
    })
    .describe('Change a text item’s text and/or style.'),
  set_item_properties: z
    .object({
      itemId: ItemId,
      x: z.number().optional(),
      y: z.number().optional(),
      scale: z.number().min(0.01).max(20).optional(),
      rotation: z.number().optional(),
      opacity: z.number().min(0).max(1).optional(),
      volume: z.number().min(0).max(4).optional(),
      muted: z.boolean().optional(),
      speed: z.number().min(0.1).max(10).optional(),
      ramp: z
        .enum([...RAMP_IDS, 'none'])
        .optional()
        .describe(`Speed ramp preset for a video/audio item (${RAMP_PRESETS.map((r) => `${r.id}: ${r.hint.toLowerCase()}`).join('; ')}); none removes a ramp. Ignored when speed is given.`),
      filter: z.object({ id: z.enum(ids(FILTERS)), intensity: z.number().min(0).max(100) }).nullable().optional(),
      adjust: z.object({ brightness: z.number(), contrast: z.number(), saturation: z.number(), exposure: z.number(), temperature: z.number(), tint: z.number(), hue: z.number(), sharpen: z.number(), vignette: z.number() }).partial().optional(),
      fit: z.enum(['contain', 'cover']).optional(),
    })
    .describe('Set transform/opacity/volume/speed (or a speed ramp preset)/filter/colour adjust on an item.'),
  add_transition: z.object({ itemId: ItemId.describe('Item BEFORE the cut'), type: z.enum(ids(TRANSITIONS)), duration: z.number().min(0.1).max(3).default(0.5) }).describe('Add a transition across the cut after an item (to the next adjacent item on its track).'),
  add_animation: z.object({ itemId: ItemId, which: z.enum(['in', 'out', 'combo']), preset: z.string(), duration: z.number().min(0.1).max(10).optional() }).describe(`Set an in/out animation (${ANIMATION_PRESETS.map((a) => a.id).join(', ')}) or a looping combo (pulse, float, shake, swing, none).`),
  add_effect: z.object({ itemId: ItemId, type: z.enum(ids(EFFECTS)), intensity: z.number().min(0).max(100).default(60) }).describe('Add a visual effect to an item.'),
  set_keyframe: z
    .object({ itemId: ItemId, prop: z.enum(['x', 'y', 'scale', 'rotation', 'opacity', 'volume']), time: Time.describe('TIMELINE seconds'), value: z.number(), ease: z.enum(['linear', 'easeIn', 'easeOut', 'easeInOut', 'hold']).optional() })
    .describe('Set a keyframe on an item property at a timeline time.'),
  generate_captions: z
    .object({ itemIds: z.array(ItemId).optional(), preset: z.enum(ids(CAPTION_PRESETS)).optional(), trackId: CaptionTrackId.optional(), language: CaptionLanguage.optional() })
    .describe('Generate captions from speech (transcribes media first if needed) onto a caption track: the one named by trackId or language, else the speech track. Replaces that track’s captions; other language tracks are kept.'),
  set_caption_style: z
    .object({
      trackId: CaptionTrackId.optional(),
      language: CaptionLanguage.optional(),
      show: z.boolean().optional().describe('Make this the caption track shown (the others are hidden)'),
      preset: z.enum(ids(CAPTION_PRESETS)).optional(),
      position: z.number().min(0).max(1).optional().describe('Vertical position, 0 top .. 1 bottom'),
      mode: z.enum(['line', 'word', 'karaoke']).optional(),
      maxWordsPerLine: z.number().int().min(1).max(20).optional(),
      fontFamily: z.enum(FONTS).optional(),
      fontSize: z.number().min(8).max(300).optional(),
      color: z.string().optional(),
      highlightColor: z.string().optional(),
    })
    .describe('Restyle a caption track (pick it by trackId or language; default the shown one), and optionally make it the one shown.'),
  remove_silences: z.object({ itemId: ItemId, minGap: z.number().min(0.2).max(10).optional() }).describe('Cut pauses longer than minGap seconds out of a video/audio item.'),
  remove_filler_words: z.object({ itemId: ItemId }).describe('Cut filler words (um, uh, …) out of a video/audio item using its transcript.'),
  cut_transcript_ranges: z.object({ itemId: ItemId, ranges: z.array(z.object({ start: Time, end: Time })).min(1).describe('TIMELINE time ranges to remove') }).describe('Remove time ranges (e.g. words from get_transcript) from a media item; the edit ripples.'),
  set_aspect_ratio: z.object({ ratio: z.enum(ids(ASPECT_RATIOS)) }).describe('Change the canvas aspect ratio.'),
  add_voiceover: z.object({ text: z.string().min(1).max(4000), voice: z.string().max(80).optional().describe(`Voice id: a built-in voice (${ids(VOICES).join(', ')}) or a cloned/designed voice of this space (vs:<id>, see the brief or get_project). Default: the brand kit voice.`), start: Time.optional(), speed: z.number().min(0.5).max(2).optional() }).describe('Generate a TTS voiceover and place it on an audio track.'),
  separate_audio: z.object({ itemId: ItemId }).describe('Detach a video’s audio onto its own linked audio item.'),
  freeze_frame: z.object({ itemId: ItemId, time: Time.optional().describe('Timeline seconds (not needed with atEnd)'), atEnd: z.boolean().optional().describe("Hold the clip's last frame, right after it"), hold: z.number().min(0.2).max(30).optional() }).describe('Insert a freeze frame into a video item at a timeline time, or after it holding its last frame.'),
  offer_rule: z
    .object({
      text: z.string().trim().min(3).max(RULE_TEXT_MAX).describe('The rule as one short instruction, e.g. "Always write the product as Data 360."'),
      where: z.enum(['everywhere', 'writing', 'graphics', 'cutting', 'drawings', 'check']).optional().describe('Where it applies: everywhere (default), writing, graphics, cutting (recordings), drawings or check (the finish check)'),
    })
    .describe('Offer to save a rule every AI in this space follows from now on. Use it when the person says "remember that", "always…" or "from now on…", or repeats a correction. It saves nothing: the person sees a card and saves it themselves.'),
  find_guide: z
    .object({ query: z.string().trim().min(1).max(200).describe('The job in the person’s words, e.g. "add captions" or "send to Publisher"') })
    .describe('Producer’s own guides: how to do a job in Producer, step by step, with the buttons and menus named as they are on screen (in **bold**). Call it whenever the person asks how to do something in Producer, and answer from it. With no guide for it, it lists the guides there are.'),
} as const

export type ToolName = keyof typeof TOOL_SCHEMAS

function need(p: Project, id: string): Item {
  const f = findItem(p, id)
  if (!f) throw new ToolError(`No item with id ${id}`)
  return f.item
}

function label(it: Item): string {
  if (it.type === 'text' || it.type === 'caption') return `${it.type} "${it.text.slice(0, 30)}"`
  return `${it.type} "${it.name ?? it.id}"`
}

const r2 = (n: number) => round(n, 2)

export function timelineSummary(s: ToolState) {
  const p = s.project
  return {
    canvas: { width: p.width, height: p.height, fps: p.fps, background: p.background },
    duration: projectDuration(p),
    playhead: r2(s.playhead),
    selection: s.selection,
    tracks: p.tracks.map((t) => ({
      id: t.id,
      kind: t.kind,
      name: t.name,
      ...(t.main ? { main: true } : {}),
      ...(t.muted ? { muted: true } : {}),
      ...(t.captionStyle ? { captionPreset: t.captionStyle.preset } : {}),
      ...(t.kind === 'caption' && t.language ? { language: t.language } : {}),
      ...(t.kind === 'caption' && t.hidden ? { hidden: true } : {}),
      items: t.items.map((it) => ({
        id: it.id,
        type: it.type,
        start: r2(it.start),
        end: r2(itemEnd(it)),
        ...(it.name ? { name: it.name } : {}),
        ...(it.type === 'text' || it.type === 'caption' ? { text: it.text.slice(0, 120) } : {}),
        ...(it.type === 'video' || it.type === 'audio' ? { assetId: it.assetId, in: r2(it.in), speed: it.speed, ...(it.speedRamp ? { ramp: rampPresetOf(it) ?? 'custom' } : {}), ...(it.muted ? { muted: true } : {}) } : {}),
        ...(it.type === 'image' ? { assetId: it.assetId } : {}),
        ...(it.type === 'video' && it.freezeAt !== undefined ? { freezeAt: it.freezeAt } : {}),
        ...(it.linkId ? { linkId: it.linkId } : {}),
        ...('transitionOut' in it && it.transitionOut ? { transitionOut: it.transitionOut.type } : {}),
        ...('transform' in it && (it.transform.x || it.transform.y || it.transform.scale !== 1) ? { x: r2(it.transform.x), y: r2(it.transform.y), scale: r2(it.transform.scale) } : {}),
      })),
    })),
    assets: Object.values(p.assets).map((a) => ({ id: a.id, kind: a.kind, name: a.name, duration: a.duration, hasTranscript: Boolean(a.transcript), silences: a.silences?.length ?? 0 })),
  }
}

function set(s: ToolState, p: Project, change: string) {
  if (p === s.project) throw new ToolError(`Nothing changed (${change}) — check the ids and times`)
  s.project = p
  s.changes.push(change)
  return change
}

/** The caption track a tool means: by id, else by language code (the base language matches: "es" finds "es-MX"). */
function pickCaptionTrack(p: Project, trackId?: string, language?: string): Track | undefined {
  if (trackId) {
    const t = captionTrack(p, trackId)
    if (!t) throw new ToolError(`No caption track with id ${trackId}`)
    return t
  }
  if (!language) return undefined
  const base = (l: string) => l.toLowerCase().split('-')[0]
  const all = captionTracks(p)
  const t = all.find((x) => x.language?.toLowerCase() === language.toLowerCase()) ?? all.find((x) => x.language && base(x.language) === base(language))
  if (!t) throw new ToolError(`No caption track in ${language} (tracks: ${all.map((x) => x.language ?? 'no language').join(', ') || 'none'})`)
  return t
}

function positionY(p: Project, pos: string | undefined): number {
  switch (pos) {
    case 'top':
      return -p.height * 0.36
    case 'bottom':
      return p.height * 0.34
    case 'lower-third':
      return p.height * 0.28
    default:
      return 0
  }
}

/** Run one tool against the state; returns the tool_result text. Throws ToolError for model-fixable problems. */
export async function runTool(s: ToolState, name: string, rawInput: unknown, env: ToolEnv): Promise<{ result: string; summary: string }> {
  const schema = (TOOL_SCHEMAS as Record<string, z.ZodType>)[name]
  if (!schema) throw new ToolError(`Unknown tool ${name}`)
  const parsed = schema.safeParse(rawInput ?? {})
  if (!parsed.success) throw new ToolError(`Invalid input for ${name}: ${parsed.error.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; ')}`)
  const i = parsed.data as Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
  const p = s.project
  const done = (summary: string) => ({ result: JSON.stringify({ ok: true, change: summary, duration: projectDuration(s.project) }), summary })

  switch (name as ToolName) {
    case 'get_timeline':
      return { result: JSON.stringify(timelineSummary(s)), summary: 'Read the timeline' }
    case 'get_transcript': {
      const it = need(p, i.itemId)
      if (it.type !== 'video' && it.type !== 'audio') throw new ToolError('Only video/audio items have transcripts')
      if (!p.assets[it.assetId]?.transcript) {
        const tr = await env.transcribe(it.assetId)
        s.project = addAsset(p, { ...p.assets[it.assetId], transcript: tr })
      }
      const words = itemWords(s.project, it.id).map((w) => ({ w: w.w, start: r2(w.start), end: r2(w.end) }))
      return { result: JSON.stringify({ itemId: it.id, words: words.slice(0, 3000) }), summary: `Read the transcript of ${label(it)}` }
    }
    case 'split_at': {
      const next = splitAt(p, i.time, i.itemIds)
      return done(set(s, next, `Split at ${r2(i.time)}s`))
    }
    case 'trim_item': {
      const it = need(p, i.itemId)
      return done(set(s, trimLinked(p, it.id, i.edge, i.time), `Trimmed the ${i.edge} of ${label(it)} to ${r2(i.time)}s`))
    }
    case 'move_item': {
      const it = need(p, i.itemId)
      return done(set(s, moveLinked(p, it.id, { start: i.start, trackId: i.trackId }), `Moved ${label(it)} to ${r2(i.start)}s`))
    }
    case 'delete_items': {
      const items = withLinked(p, (i.itemIds as string[]).map((id) => need(p, id).id)).map((id) => need(p, id))
      return done(set(s, deleteItems(p, items.map((x) => x.id), { ripple: i.ripple }), `Deleted ${items.map(label).join(', ')}`))
    }
    case 'link_items': {
      const items = (i.itemIds as string[]).map((id) => need(p, id))
      return done(set(s, linkItems(p, items.map((x) => x.id)), `Linked ${items.map(label).join(', ')}`))
    }
    case 'unlink_items': {
      const items = (i.itemIds as string[]).map((id) => need(p, id))
      return done(set(s, unlinkItems(p, withLinked(p, items.map((x) => x.id))), `Unlinked ${items.map(label).join(', ')}`))
    }
    case 'add_text': {
      const tpl = i.template ?? 'heading'
      const item = createTextItem(i.start, tpl, { text: i.text, name: i.text.slice(0, 40), duration: i.duration }, p)
      item.transform = { ...item.transform, x: i.x ?? 0, y: i.y ?? positionY(p, i.position) }
      if (i.position === 'lower-third' && i.x === undefined) item.transform.x = p.width > p.height ? -p.width * 0.22 : 0
      const textTrack = p.tracks.find((t) => t.kind === 'text' && !t.items.some((x) => x.start < i.start + i.duration && itemEnd(x) > i.start))
      const next = addItem(p, item, textTrack?.id)
      set(s, next, `Added text "${i.text.slice(0, 40)}" at ${r2(i.start)}s`)
      return { result: JSON.stringify({ ok: true, itemId: item.id }), summary: s.changes[s.changes.length - 1] }
    }
    case 'update_text_style': {
      const it = need(p, i.itemId)
      if (it.type !== 'text') throw new ToolError('update_text_style only works on text items')
      const style = { ...it.style }
      for (const k of ['fontFamily', 'fontSize', 'fontWeight', 'color', 'align', 'italic', 'uppercase', 'letterSpacing'] as const) if (i[k] !== undefined) (style as Record<string, unknown>)[k] = i[k]
      if (i.background === null) delete style.background
      else if (i.background) style.background = { color: i.background.color, opacity: i.background.opacity ?? 1, radius: i.background.radius ?? 10, padding: i.background.padding ?? 16 }
      if (i.stroke === null) delete style.stroke
      else if (i.stroke) style.stroke = i.stroke
      if (i.shadow === null) delete style.shadow
      else if (i.shadow) style.shadow = { color: i.shadow.color, blur: i.shadow.blur, x: i.shadow.x ?? 0, y: i.shadow.y ?? 2 }
      const patch: Partial<TextItem> = { style }
      if (i.text !== undefined) patch.text = i.text
      return done(set(s, updateItem<TextItem>(p, it.id, patch), `Restyled ${label(it)}`))
    }
    case 'set_item_properties': {
      const it = need(p, i.itemId)
      const patch: Record<string, unknown> = {}
      const bits: string[] = []
      if ('transform' in it && (i.x !== undefined || i.y !== undefined || i.scale !== undefined || i.rotation !== undefined)) {
        patch.transform = { ...it.transform, ...(i.x !== undefined ? { x: i.x } : {}), ...(i.y !== undefined ? { y: i.y } : {}), ...(i.scale !== undefined ? { scale: i.scale } : {}), ...(i.rotation !== undefined ? { rotation: i.rotation } : {}) }
        bits.push('transform')
      }
      if (i.opacity !== undefined && 'opacity' in it) (patch.opacity = i.opacity), bits.push(`opacity ${i.opacity}`)
      if ((it.type === 'video' || it.type === 'audio') && i.volume !== undefined) (patch.volume = i.volume), bits.push(`volume ${i.volume}`)
      if ((it.type === 'video' || it.type === 'audio') && i.muted !== undefined) (patch.muted = i.muted), bits.push(i.muted ? 'muted' : 'unmuted')
      // speed goes through its own op, which rescales keyframes, fades and animations with it
      const speed = (it.type === 'video' || it.type === 'audio') && i.speed !== undefined ? (i.speed as number) : undefined
      if (speed !== undefined) bits.push(`speed ${speed}×`)
      const ramp = (it.type === 'video' || it.type === 'audio') && speed === undefined && i.ramp !== undefined ? (i.ramp as string) : undefined
      if (ramp !== undefined) bits.push(ramp === 'none' ? 'no speed ramp' : `${RAMP_PRESETS.find((r) => r.id === ramp)!.name.toLowerCase()} speed ramp`)
      if ((it.type === 'video' || it.type === 'image') && i.filter !== undefined) (patch.filter = i.filter ?? undefined), bits.push(i.filter ? `filter ${i.filter.id}` : 'no filter')
      if ((it.type === 'video' || it.type === 'image') && i.adjust) (patch.adjust = { ...it.adjust, ...i.adjust }), bits.push('colour adjust')
      if ((it.type === 'video' || it.type === 'image') && i.fit) (patch.fit = i.fit), bits.push(`fit ${i.fit}`)
      if (!bits.length) throw new ToolError('None of those properties apply to this item type')
      let next = Object.keys(patch).length ? updateItem(p, it.id, patch as Partial<Item>) : p
      if (speed !== undefined) next = setItemSpeed(next, it.id, speed)
      if (ramp !== undefined) {
        if (it.type === 'video' && it.freezeAt !== undefined) throw new ToolError('A freeze frame can’t take a speed ramp')
        const ramped = ramp === 'none' ? setSpeedRamp(next, it.id, null) : applyRampPreset(next, it.id, ramp as (typeof RAMP_PRESETS)[number]['id'])
        if (ramp === 'none' && ramped === next && bits.length === 1) throw new ToolError('That item has no speed ramp')
        next = ramped
      }
      return done(set(s, next, `Set ${bits.join(', ')} on ${label(it)}`))
    }
    case 'add_transition': {
      const it = need(p, i.itemId)
      if (!('transitionOut' in it) && it.type !== 'video' && it.type !== 'image' && it.type !== 'text' && it.type !== 'shape') throw new ToolError('Transitions apply to visual items')
      return done(set(s, updateItem(p, it.id, { transitionOut: { type: i.type, duration: i.duration } } as Partial<Item>), `Added a ${i.type} transition after ${label(it)}`))
    }
    case 'add_animation': {
      const it = need(p, i.itemId)
      if (!('animations' in it)) throw new ToolError('Animations apply to visual items')
      const anims = { ...it.animations }
      if (i.which === 'combo') {
        if (!['pulse', 'float', 'shake', 'swing', 'none'].includes(i.preset)) throw new ToolError('combo preset must be pulse, float, shake, swing or none')
        anims.combo = { preset: i.preset, period: i.duration ?? 1.2 }
      } else {
        if (i.preset !== 'none' && !ANIMATION_PRESETS.some((a) => a.id === i.preset)) throw new ToolError(`Unknown animation ${i.preset}`)
        anims[i.which as 'in' | 'out'] = { preset: i.preset, duration: i.duration ?? 0.5 }
      }
      return done(set(s, updateItem(p, it.id, { animations: anims } as Partial<Item>), `Set ${i.which} animation ${i.preset} on ${label(it)}`))
    }
    case 'add_effect': {
      const it = need(p, i.itemId)
      if (!('effects' in it)) throw new ToolError('Effects apply to visual items')
      const effects = [...it.effects.filter((e) => e.type !== i.type), { id: uid('e'), type: i.type, intensity: i.intensity }]
      return done(set(s, updateItem(p, it.id, { effects } as Partial<Item>), `Added ${i.type} effect to ${label(it)}`))
    }
    case 'set_keyframe': {
      const it = need(p, i.itemId)
      return done(set(s, setKeyframe(p, it.id, i.prop, i.time - it.start, i.value, i.ease), `Keyframed ${i.prop}=${i.value} on ${label(it)} at ${r2(i.time)}s`))
    }
    case 'generate_captions': {
      let cur = p
      const sources = cur.tracks.flatMap((t) => t.items).filter((it): it is VideoItem | AudioItem => (it.type === 'video' || it.type === 'audio') && (!i.itemIds || i.itemIds.includes(it.id)) && !it.muted)
      if (!sources.length) throw new ToolError('No unmuted video/audio items to caption')
      for (const aid of [...new Set(sources.map((x) => x.assetId))]) {
        if (!cur.assets[aid]?.transcript && cur.assets[aid]) cur = addAsset(cur, { ...cur.assets[aid], transcript: await env.transcribe(aid) })
      }
      const target = pickCaptionTrack(cur, i.trackId, i.language)
      const style = i.preset ? captionStyleFromPreset(i.preset, cur) : (target ?? speechTrack(cur))?.captionStyle
      const next = generateCaptions(cur, { itemIds: i.itemIds, style, trackId: target?.id })
      // other languages' tracks are kept: count the one captioned
      const n = (target ? captionTrack(next, target.id) : speechTrack(next))?.items.length ?? 0
      if (!n) throw new ToolError('No speech found to caption')
      s.project = next
      s.changes.push(`Generated ${n} captions${target?.language ? ` on the ${target.language} track` : ''}`)
      return done(s.changes[s.changes.length - 1])
    }
    case 'set_caption_style': {
      const track = pickCaptionTrack(p, i.trackId, i.language) ?? captionTrack(p)
      if (!track) throw new ToolError('There is no caption track — call generate_captions first')
      const base = i.preset ? captionStyleFromPreset(i.preset, p) : structuredClone(track.captionStyle ?? captionStyleFromPreset('clean', p))
      if (i.position !== undefined) base.position = i.position
      if (i.mode) base.mode = i.mode
      if (i.maxWordsPerLine) base.maxWordsPerLine = i.maxWordsPerLine
      if (i.highlightColor) base.highlightColor = i.highlightColor
      if (i.fontFamily) base.style.fontFamily = i.fontFamily
      if (i.fontSize) base.style.fontSize = i.fontSize
      if (i.color) base.style.color = i.color
      const restyle = Object.keys(i).some((k) => !['trackId', 'language', 'show'].includes(k) && i[k] !== undefined)
      let next = restyle ? updateTrack(p, track.id, { captionStyle: base }) : p
      if (i.show) next = showOnlyCaptionTrack(next, track.id)
      const what = [restyle ? `Restyled captions${i.preset ? ` (${i.preset})` : ''}` : '', i.show ? 'showing this caption track' : ''].filter(Boolean).join(', ')
      return done(set(s, next, `${what || 'Captions unchanged'}${track.language ? ` (${track.language} track)` : ''}`))
    }
    case 'remove_silences': {
      const it = need(p, i.itemId)
      if (it.type !== 'video' && it.type !== 'audio') throw new ToolError('remove_silences needs a video/audio item')
      const asset = p.assets[it.assetId]
      // the pauses are found from what is said; a recording nobody speaks in has only its silences
      if (asset && (wordsNeedTiming(asset.transcript) || (!asset.transcript && !asset.silences?.length))) {
        s.project = addAsset(p, { ...asset, transcript: await env.transcribe(it.assetId) })
      }
      const before = projectDuration(s.project)
      const next = removeSilences(s.project, it.id, i.minGap ?? 0.6)
      if (next === s.project) throw new ToolError('No pauses long enough to remove')
      const cut = r2(before - projectDuration(next))
      return done(set(s, next, `Removed silences from ${label(it)} (${cut}s shorter)`))
    }
    case 'remove_filler_words': {
      const it = need(p, i.itemId)
      if (it.type !== 'video' && it.type !== 'audio') throw new ToolError('remove_filler_words needs a video/audio item')
      let cur = p
      let tr = cur.assets[it.assetId]?.transcript
      if (!tr || wordsNeedTiming(tr)) {
        tr = await env.transcribe(it.assetId)
        cur = addAsset(cur, { ...cur.assets[it.assetId], transcript: tr })
      }
      // the project's own filler list when it has one (Transcript panel), else the usual sounds
      const ranges = fillerWordRanges(tr, cur.fillerWords?.filter((f) => f.on).map((f) => f.w))
      if (!ranges.length) throw new ToolError('No filler words found')
      const next = cutSourceRanges(cur, it.id, ranges)
      s.project = cur
      return done(set(s, next, `Removed ${ranges.length} filler words from ${label(it)}`))
    }
    case 'cut_transcript_ranges': {
      const it = need(p, i.itemId)
      if (it.type !== 'video' && it.type !== 'audio') throw new ToolError('cut_transcript_ranges needs a video/audio item')
      const m = it as VideoItem | AudioItem
      // timeline to source time along the clip's speed (a ramp too)
      const at = (t: number) => m.in + sourceOffset(m, t - m.start)
      const src = (i.ranges as Array<{ start: number; end: number }>).map((r) => ({ start: at(Math.min(r.start, r.end)), end: at(Math.max(r.start, r.end)) }))
      return done(set(s, cutSourceRanges(p, it.id, src), `Cut ${src.length} range(s) from ${label(it)}`))
    }
    case 'set_aspect_ratio': {
      const a = ASPECT_RATIOS.find((x) => x.id === i.ratio)!
      return done(set(s, setAspect(p, a.width, a.height), `Changed the canvas to ${a.id} (${a.width}×${a.height})`))
    }
    case 'add_voiceover': {
      const voice = i.voice ?? 'af_heart'
      const speed = i.speed ?? 1
      const v = await env.tts(i.text, voice, speed)
      const start = i.start ?? s.playhead
      const audio = createAudioItem(v.asset, start, { duration: round(v.duration, 3), name: `Voiceover · ${i.text.slice(0, 30)}`, tts: { text: i.text, voice, speed } })
      let next = addAsset(p, v.asset)
      const free = next.tracks.find((t) => t.kind === 'audio' && !t.items.some((x) => x.start < start + v.duration && itemEnd(x) > start))
      next = addItem(next, audio, free?.id)
      set(s, next, `Added a ${r2(v.duration)}s voiceover at ${r2(start)}s`)
      return { result: JSON.stringify({ ok: true, itemId: audio.id, duration: r2(v.duration) }), summary: s.changes[s.changes.length - 1] }
    }
    case 'separate_audio': {
      const it = need(p, i.itemId)
      return done(set(s, separateAudio(p, it.id), `Separated the audio of ${label(it)}`))
    }
    case 'freeze_frame': {
      const it = need(p, i.itemId)
      if (i.atEnd) return done(set(s, freezeAtEnd(p, it.id, i.hold ?? 2), `Held the last frame of ${label(it)} for ${i.hold ?? 2}s`))
      if (i.time === undefined) throw new ToolError('freeze_frame needs a time, or atEnd: true')
      return done(set(s, freezeFrame(p, it.id, i.time, i.hold ?? 2), `Inserted a ${i.hold ?? 2}s freeze frame at ${r2(i.time)}s`))
    }
    case 'find_guide': {
      const found = guidesAnswer(String(i.query), env.desktop === true)
      return { result: JSON.stringify(found), summary: 'guides' in found ? `Looked up the guide “${found.guides[0].title}”` : 'Looked for a guide; there isn’t one for that' }
    }
    case 'offer_rule': {
      const offer = { text: String(i.text).replace(/\s+/g, ' '), where: (i.where ?? 'everywhere') as RuleWhere }
      s.offers = [...(s.offers ?? []).filter((o) => o.text !== offer.text), offer].slice(-3)
      return { result: JSON.stringify({ ok: true, offered: offer.text, saved: false, note: 'Shown to the person as a card; nothing is saved until they press it. Say so in your reply.' }), summary: `Offered a rule: ${offer.text}` }
    }
  }
  throw new ToolError(`Unhandled tool ${name}`)
}
