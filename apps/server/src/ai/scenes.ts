// Videos made from an idea (no recordings): the script writer's scene format, and how each scene's visual becomes
// timeline items. Motion text, diagrams and animations are built from the editor's own text, shape and image items
// (editable, on brand, identical in preview and export); AI stills, stock clips and photos, AI clips and the animations'
// illustrations arrive as assets (ai/generate); the person's own clips and images (`media`) are library assets already,
// and clips from the shared media library (`library`) are copied into the space when the video is assembled.
import * as z from 'zod/v4'
import { AI_LOOKS, DRAWING_STYLES, FINISH_IDS, MAX_AI_CLIPS_FULL_MOTION, SHOT_IDS, aiLookOf, drawingStyleOf, is3dDrawingStyle, isBlenderStyle, isLottieStyle, shotOf, shotsFor, videoParts, type AnimationStyle, type DiagramType, type SceneDiagram, type SceneVisual, type ScriptScene, type VisualKind } from '@producer/core'
import { HttpError } from '../http'

export const VISUAL_KINDS: VisualKind[] = ['motion', 'diagram', 'animation', 'drawn', 'library', 'image', 'photo', 'stock', 'aiVideo']
export const ANIMATION_STYLES: AnimationStyle[] = ['row', 'journey', 'orbit', 'grow', 'burst', 'change']
export const DIAGRAM_TYPES: DiagramType[] = ['steps', 'cycle', 'hub', 'bars', 'compare', 'timeline', 'stat']

const short = (max: number) => z.string().trim().max(max)

// shown as a link in the app: https only (a javascript: URL is a "valid URL" too)
const CreditSchema = z.object({
  author: short(120),
  url: z.string().max(400).regex(/^https:\/\/[^\s"'<>]+$/, 'must be an https link'),
  source: short(40).optional(),
  licence: short(40).optional(),
})

/** A scene visual as the API accepts it (assemble requests, edits in the review step). */
export const VisualSchema: z.ZodType<SceneVisual> = z.union([
  z.object({ kind: z.literal('footage') }),
  z.object({ kind: z.literal('motion'), points: z.array(short(120)).max(5).optional() }),
  z.object({
    kind: z.literal('diagram'),
    diagram: z.union([
      z.object({ type: z.literal('steps'), items: z.array(short(60)).min(2).max(6) }),
      z.object({ type: z.literal('cycle'), items: z.array(short(40)).min(3).max(6) }),
      z.object({ type: z.literal('hub'), center: short(40), items: z.array(short(40)).min(2).max(6) }),
      z.object({ type: z.literal('bars'), items: z.array(z.object({ label: short(40), value: z.number().finite() })).min(2).max(6), unit: short(12).optional() }),
      z.object({
        type: z.literal('compare'),
        left: z.object({ title: short(40), points: z.array(short(80)).max(4) }),
        right: z.object({ title: short(40), points: z.array(short(80)).max(4) }),
      }),
      z.object({ type: z.literal('timeline'), items: z.array(z.object({ label: short(30), detail: short(60).optional() })).min(2).max(6) }),
      z.object({ type: z.literal('stat'), value: short(16), label: short(80) }),
    ]),
  }),
  z.object({ kind: z.literal('image'), prompt: short(1000), assetId: z.string().max(80).optional() }),
  z.object({ kind: z.literal('stock'), query: short(120), assetId: z.string().max(80).optional(), credit: CreditSchema.optional(), passedOver: z.array(short(80)).max(8).optional() }),
  z.object({ kind: z.literal('photo'), query: short(120), assetId: z.string().max(80).optional(), credit: CreditSchema.optional(), passedOver: z.array(short(80)).max(8).optional() }),
  z.object({
    kind: z.literal('animation'),
    style: z.enum(ANIMATION_STYLES as [AnimationStyle, ...AnimationStyle[]]),
    objects: z
      .array(z.object({ name: short(40).min(1), label: short(60).optional(), assetId: z.string().max(80).optional(), icon: z.string().max(80).regex(/^[a-z0-9-]+:[a-z0-9-]+$/).optional() }))
      .min(1)
      .max(5),
  }),
  z.object({ kind: z.literal('aiVideo'), prompt: short(1000), assetId: z.string().max(80).optional() }),
  // `style` is the drawing style the code was written in: without it a re-assembly took every scene of a 3D, Lottie or
  // sketch video for one written in another style, threw its code away and paid to draw it again
  z.object({
    kind: z.literal('drawn'),
    prompt: short(1500),
    code: z.string().max(60_000).optional(),
    assetId: z.string().max(80).optional(),
    style: z.enum(DRAWING_STYLES.map((s) => s.id) as [string, ...string[]]).optional(),
    shot: z.enum(SHOT_IDS).optional(),
    // the 3D finish the person chose (part 5b; absent: the style's own)
    finish: z.enum(FINISH_IDS).optional(),
    // drawn to the music's beat (part 5c): it keeps that timing until drawn again
    beat: z.boolean().optional(),
  }),
  z.object({ kind: z.literal('media'), assetId: z.string().min(1).max(80), start: z.number().finite().min(0).optional(), end: z.number().finite().min(0).optional() }),
  z.object({ kind: z.literal('library'), id: z.string().min(1).max(80), assetId: z.string().max(80).optional() }),
  // part 6c: a public page the person gave, recorded as a scroll (the address is checked when it is recorded)
  z.object({ kind: z.literal('website'), url: z.string().trim().min(1).max(2048), confirmed: z.boolean(), ai: z.boolean().optional(), assetId: z.string().max(80).optional(), title: short(200).optional() }),
]) as z.ZodType<SceneVisual>

// ---------------- the writer's output (idea mode) ----------------
// Flat, every field present: structured output is strictest about unions and optional fields, so the model fills
// unused fields with empty values and normalizeIdeaScript() turns each scene into a SceneVisual.

export const IdeaScriptSchema = z.object({
  message: z.string().describe('The one-sentence message of the video'),
  cast: z
    .array(
      z.object({
        name: z.string().describe('What the scene prompts call this character, word for word, e.g. "the small orange fox"'),
        look: z
          .string()
          .describe('How it looks, in one or two sentences two painters would paint the same way: kind or species and age, build and proportions, colours and markings, eye colour, what it wears or carries. No actions, no setting.'),
        heightCm: z
          .number()
          .describe('How tall it stands in centimetres, head to ground, as a real one of its kind and age would be (a fox cub about 30, a small songbird about 8, a grown woman about 165). It keeps the characters the right size next to each other in every shot, so give a true-to-life figure.'),
      }),
    )
    .describe('The characters (people, animals, creatures, a mascot) seen in more than one generated picture or clip, most important first, at most 4. Empty when no character returns.'),
  scenes: z.array(
    z.object({
      id: z.string().describe('s01, s02, ... in order'),
      title: z.string().describe('Short scene label, e.g. Hook, How it works, Close'),
      headline: z.string().describe('3-6 word on-screen headline (2-4 for vertical)'),
      narration: z.string().describe('Exactly what the narrator says, written as spoken'),
      visual: z.object({
        kind: z.enum(['motion', 'diagram', 'animation', 'drawn', 'image', 'photo', 'stock', 'aiVideo', 'media', 'library']).describe('What fills the screen for this scene'),
        points: z.array(z.string()).describe('motion: 2-4 short on-screen points revealed in order (else empty)'),
        diagramType: z.enum(['none', 'steps', 'cycle', 'hub', 'bars', 'compare', 'timeline', 'stat']).describe('diagram: which diagram (else none)'),
        items: z.array(z.string()).describe('diagram steps/cycle/hub/timeline/bars: the labels in order, 2-6, each 1-4 words (else empty)'),
        details: z.array(z.string()).describe('diagram timeline: a short detail per item, same order (else empty)'),
        values: z.array(z.number()).describe('diagram bars: one number per item (else empty)'),
        unit: z.string().describe('diagram bars: unit such as %, $, hrs (else empty)'),
        center: z.string().describe('diagram hub: the centre label; stat: the big number or figure, e.g. 3x or 42% (else empty)'),
        leftTitle: z.string().describe('diagram compare: left column title; stat: the label under the figure (else empty)'),
        leftPoints: z.array(z.string()).describe('diagram compare: left column points, 1-4 (else empty)'),
        rightTitle: z.string().describe('diagram compare: right column title (else empty)'),
        rightPoints: z.array(z.string()).describe('diagram compare: right column points, 1-4 (else empty)'),
        prompt: z.string().describe('image / aiVideo: a vivid visual description of the shot, no text or logos in it; drawn: the animation beat by beat, what is drawn and how it moves on which words (else empty)'),
        query: z.string().describe('stock / photo: 2-5 word search, concrete and visual (else empty)'),
        animStyle: z.enum(['none', 'row', 'journey', 'orbit', 'grow', 'burst', 'change']).describe('animation: how the illustrations move (else none)'),
        objects: z.array(z.string()).describe('animation: 1-5 things to illustrate, each 1-2 plain words naming an everyday object, animal, person or symbol, e.g. rocket, money bag, laptop, globe (else empty)'),
        labels: z.array(z.string()).describe('animation: a 1-3 word caption per object, same order, or empty strings (else empty)'),
        mediaId: z.string().describe('media: which of YOUR MEDIA to show, e.g. m2 (else empty)'),
        libraryId: z.string().describe('library: which of the LIBRARY CLIPS to show, by its id, e.g. coffee-pour (else empty)'),
        // (caught: a reply written without it still reads, with the shot left to the drawing AI)
        shot: z.enum(['auto', ...SHOT_IDS]).catch('auto').describe('drawn: the named shot that tells it, from SHOTS (else auto)'),
      }),
    }),
  ),
})
export type IdeaScriptOutput = z.infer<typeof IdeaScriptSchema>

export const IDEA_SYSTEM =
  'You are the script writer and director for Producer, which turns an idea into a short narrated, branded video. You write warm, plain, spoken narration with one idea per scene, and for each scene you choose the visual that explains it best: the person’s own clips and images when they added some, animated text, a clear diagram, an animation of illustrations, a stock photo or clip, a generated image or a generated video clip.'

const KIND_GUIDE: Record<VisualKind, string> = {
  footage: '',
  // a website is only ever the person's (they give the address and say it is theirs to show)
  website: '',
  motion: '- motion: the headline animates in and 2-4 short points appear one by one as they are said. Good for lists, takeaways, the hook and the close.',
  diagram:
    '- diagram: an animated diagram whose parts appear as the narration names them. Types: steps (a process, 2-6 steps), cycle (a repeating loop, 3-6), hub (one idea and its 2-6 parts), bars (2-6 values to compare, real numbers only), compare (two columns: before/after, us/them), timeline (2-6 dated or ordered events), stat (one big number and what it means). Use the exact labels the narration says.',
  image: '- image: a generated still image with a slow pan and zoom. Write a vivid, specific shot description (subject, setting, light, style). No words, logos or UI in the image.',
  animation:
    '- animation: colourful illustrations (emoji-style art of everyday things) that move as the narration names them. Name 1-5 objects in plain words (rocket, money bag, laptop, house, globe, clock, person, light bulb) and pick a style: row (they pop in one by one: a list of things), journey (the first travels past the others: a process, a delivery, a customer journey), orbit (the rest circle the first: one thing and what surrounds it), grow (each bigger than the last: growth, scale), burst (copies of the rest fly out of the first: one cause, many results), change (the first turns into the second: before and after). Great for explaining ideas with no footage; use it often.',
  drawn:
    '- drawn: a custom animated illustration drawn in code for this scene (hand-drawn or flat style: simple characters acting, objects that move, a process unfolding, a map, a chart that builds, a metaphor in motion). Write the director’s note in prompt: what is drawn, what moves, and on which words of the narration. Best for the scenes that most need showing rather than telling; use it for up to 6 scenes.',
  photo: '- photo: a real stock photograph with a slow pan and zoom. Give a short, concrete search such as "farmer in wheat field" or "doctor with patient".',
  stock: '- stock: real stock video footage. Give a short, concrete search such as "team meeting whiteboard" or "city traffic night"; keep it to common, filmable subjects.',
  aiVideo: '- aiVideo: a generated video clip (expensive, use for at most 2 scenes where real motion matters). Describe one continuous shot: subject, action, camera move, setting, light. No words or logos.',
  media: '- media: one of the clips or images under YOUR MEDIA, filling the screen (images get a slow pan and zoom). Set mediaId to its m-number.',
  library:
    '- library: one of the ready-made LIBRARY CLIPS listed below, filling the screen (free and instant: no picture or clip to make). Use one only where it shows exactly what that scene says, never as decoration; each clip at most once. Set libraryId to its id.',
}

/** One of the person's own clips or images, as the writer sees it (m1, m2, … in the order they were added). */
export interface IdeaMedia {
  ref: string
  assetId: string
  kind: 'video' | 'image'
  name: string
  duration?: number
  /** What a clip says, when it has been transcribed. */
  speech?: string
}

/** A clip of the shared media library, as the writer sees it: what it shows, in words (no pictures are sent). */
export interface IdeaLibraryClip {
  id: string
  title: string
  kind: 'animation' | 'motion'
  /** The drawing style an animation is drawn in (its label, e.g. Watercolour). */
  style?: string
  /** What it shows. */
  about: string
  seconds: number
}

export function libraryLine(c: IdeaLibraryClip): string {
  const what = c.kind === 'motion' ? 'filmed-looking video' : `animation${c.style ? `, ${c.style}` : ''}`
  return `- ${c.id} · ${what}, ${Math.max(1, Math.round(c.seconds))} s · ${c.title}: ${c.about.replace(/\s+/g, ' ').slice(0, 220)}`
}

function mediaLine(m: IdeaMedia): string {
  const what = m.kind === 'image' ? 'image' : `video clip, ${Math.max(1, Math.round(m.duration ?? 0))} s`
  return `- ${m.ref} · ${what} · "${m.name.replace(/"/g, "'").slice(0, 80)}"${m.speech ? ` · says: "${m.speech.replace(/\s+/g, ' ').replace(/"/g, "'").slice(0, 240)}"` : ''}`
}

/** What a good mix looks like with the kinds on offer (a writer left alone leans on text and diagrams). */
function mix(kinds: VisualKind[]): string {
  const want: string[] = []
  if (kinds.includes('drawn'))
    want.push(
      'draw (drawn) the scenes that most need showing: a process, a change, a cause and effect, a character doing something. A story, or anything that follows the same characters from scene to scene, is drawn in every one of its scenes (up to 6), described with the same words for the same character each time, so it looks like one film: never put an emoji animation or a stock picture between the drawn scenes of a story',
    )
  if (kinds.includes('photo') || kinds.includes('stock')) want.push(`show real people, places and things with ${kinds.includes('photo') && kinds.includes('stock') ? 'a stock photo or clip' : kinds.includes('photo') ? 'a stock photo' : 'a stock clip'} at least once`)
  if (kinds.includes('animation')) want.push('use animation for lists of things and simple journeys')
  const words = kinds.includes('motion') || kinds.includes('diagram') ? '; keep text and diagrams for the points that are words or numbers' : ''
  return want.length ? ` In a video of four or more scenes: ${want.join('; ')}${words}.` : ''
}

/**
 * What a drawn scene is in the video's drawing style: the writer describes what that style can show (a 3D scene has
 * jointed 3D figures and a camera, motion graphics have no people) and never names a style of its own.
 */
export function drawnGuide(style: unknown): string {
  const id = drawingStyleOf(style)
  const st = DRAWING_STYLES.find((s) => s.id === id)
  const named = st ? `“${st.label}” (${st.about.replace(/\.$/, '')})` : 'the video’s own'
  const what = isBlenderStyle(id)
    ? `a custom 3D scene built, lit and animated in Blender for this scene, in this video’s drawing style, ${named}: objects and simple characters built from shapes, real materials and light, a moving camera`
    : is3dDrawingStyle(id)
      ? `a custom 3D animated scene built in code for this scene, in this video’s drawing style, ${named}: simple jointed 3D characters that walk, wave, point, jump and react, 3D objects that move, turn and come together, a camera that moves`
      : isLottieStyle(id)
        ? `a custom motion-graphics animation made for this scene, in this video’s drawing style, ${named}: flat shapes, icons, charts, arrows and lines that draw themselves, and words that slide and pop. It has no characters: show people as simple icons, and ideas with shapes`
        : `a custom animated illustration drawn in code for this scene, in this video’s drawing style, ${named}: illustrated people who act (stand, sit, walk in, point, talk, react), objects that move, a process unfolding, a map, a chart that builds, a metaphor in motion`
  const shots = shotsFor(id)
  return `- drawn: ${what}. Write the director’s note in prompt: what is seen, what moves, and on which words of the narration. Describe what happens, not how it looks: don’t name an art style, a medium or 2D/3D (the drawing style is set). Best for the scenes that most need showing rather than telling; use it for up to 6 scenes.${isBlenderStyle(id) ? '' : ' When the narration states a formula, a graph or a quantity that changes, the drawing can write the formula properly and draw the graph: say which formula (in words or TeX) and what is traced, on which words. When things fall, bounce, roll, topple, stack or swing, the drawing can move them with real physics: say what falls or moves and on which words.'}
  Give each drawn scene a shot (the camera's way of telling it), the one that fits what the narration shows, and never the same shot in two scenes in a row; auto when none fits. SHOTS: ${shots.map((s) => `${s.id} (${s.about.charAt(0).toLowerCase()}${s.about.slice(1)})`).join('; ')}.`
}

/** How the generated kinds are described when the brief sets a look, or asks for full motion. */
export function guideFor(k: VisualKind, o: { look: boolean; full: boolean; lookLabel?: string; drawingStyle?: unknown }): string {
  if (k === 'drawn') return drawnGuide(o.drawingStyle)
  const noStyle = o.look ? ` Don’t name an art style, medium or film look: the video’s look (${o.lookLabel}) is added to every picture and clip.` : ''
  if (k === 'image') return (o.look ? '- image: a generated still image with a slow pan and zoom. Write a vivid, specific shot description (subject, setting, light, framing). No words, logos or UI in the image.' : KIND_GUIDE.image) + noStyle
  if (k === 'aiVideo')
    return (
      (o.full
        ? '- aiVideo: a generated, fully animated video clip of one continuous shot, about 5-10 seconds. Describe the subject, what happens (the action, start to finish), the camera move, the setting and the light. No words or logos.'
        : KIND_GUIDE.aiVideo) + noStyle
    )
  return KIND_GUIDE[k]
}

export function buildIdeaPrompt(opts: { brief: NonNullable<import('@producer/core').ProducerMeta['brief']>; kinds: VisualKind[]; rules: string; example: string; media?: IdeaMedia[]; library?: IdeaLibraryClip[] }): string {
  const b = opts.brief
  const parts = videoParts(b)
  const vertical = b.aspect === '9:16'
  const seconds = Math.max(15, Math.min(600, b.lengthSec ?? 60))
  const media = opts.media ?? []
  const library = opts.library ?? []
  const kinds = opts.kinds.filter((k) => k !== 'footage' && (k !== 'media' || media.length > 0) && (k !== 'library' || library.length > 0))
  // full motion: every scene a clip, so scenes are as long as a clip can be (about 8 s) and there are more of them
  const full = b.motion === 'full' && kinds.includes('aiVideo')
  const scenes = full ? Math.max(3, Math.min(MAX_AI_CLIPS_FULL_MOTION, Math.round(seconds / 8))) : Math.max(3, Math.min(14, Math.round(seconds / 9)))
  // a video is longer than its words: every scene breathes before and after (about 1.9 s), and the title and close
  // cards take 6.5 s. The words are counted for what is left, so "30 seconds" comes out near 30, not 45.
  const words = Math.round(Math.max(seconds * 0.5, seconds - scenes * 1.9 - (parts.cards ? 6.5 : 0)) * 2.6)
  // each scene's share of them, with room either way (a short film's scenes are a sentence, not a paragraph)
  const perScene = [Math.max(8, Math.round((words / scenes) * 0.6)), Math.max(14, Math.round((words / scenes) * 1.3))]
  const look = aiLookOf(b.aiLook)
  const lookLabel = AI_LOOKS.find((l) => l.id === look)?.label
  const generated = kinds.includes('image') || kinds.includes('aiVideo')
  const yours = media.length
    ? `
YOUR MEDIA (the person's own clips and images, added for this video; their pictures follow the prompt, labelled with these m-numbers)
${media.map(mediaLine).join('\n')}
Build the video around these: show each where it fits what the narration says (kind "media"), use most of them, and the same one at most twice. Describe only what you can see in them. Fill the other scenes with the other kinds.
`
    : ''
  return `Write the production script for a narrated video made from the idea below. ${media.length ? 'The person added their own clips and images (YOUR MEDIA); the other' : 'There are no recordings: every'} scene's visual is one of the kinds listed.

BRIEF
- Title: ${b.title}
- Audience: ${b.audience || 'a general business audience'}
- Goal / message: ${b.goal || 'infer from the idea'}
- Tone: ${b.tone || 'warm, plain, confident'}
- Length: about ${seconds} seconds
- Aspect: ${b.aspect}${vertical ? ' (vertical: headlines 2-4 words, diagram labels 1-3 words)' : ''}
- Visual template: ${b.template}${b.notes ? `\n- Producer notes: ${b.notes}` : ''}

THE IDEA (a topic, an outline, or a full script — if it's a script, keep its words and split it into scenes)
${(b.idea ?? '').trim() || b.title}
${yours}
VISUALS YOU MAY USE (only these kinds)
${kinds.map((k) => guideFor(k, { look: look !== 'auto', full, lookLabel, drawingStyle: b.drawingStyle })).join('\n')}${
    kinds.includes('library')
      ? `\n\nLIBRARY CLIPS (ready-made, with no words in them; a scene longer than its clip holds the clip's last frame)\n${library.map(libraryLine).join('\n')}`
      : ''
  }${
    full
      ? `\nFULL MOTION: this is an animated film. Make EVERY scene an aiVideo${media.length ? ', except the scenes that show YOUR MEDIA' : ''}; at most one scene may be text or a diagram, and only where exact words or numbers must be read.`
      : ''
  }

HOUSE RULES
${opts.rules}

APPROVED EXAMPLE SCRIPT (match its register, rhythm and density; not its content)
${opts.example}

REQUIREMENTS
- Value-first story: the hook speaks the viewer's language, the message lands by scene 2, every later scene earns its place. Do not open with a rhetorical question.
- About ${scenes} scenes, ids s01..sNN in order; the last scene is the close. ${
    parts.narration
      ? `Narration ${perScene[0]}-${perScene[1]} words per scene at ~2.6 words/second, and no more than ${words} words in total: the length was asked for, so count your words and cut until they fit.`
      : `NOBODY SPEAKS IN THIS VIDEO: it is pictures${b.music && b.music !== 'off' ? ' and music' : ''} only. Write each scene's narration field as a plain description of what the viewer sees happen. It is never heard; its length sets how long the scene lasts, ~2.6 words/second: ${perScene[0]}-${perScene[1]} words per scene and no more than ${words} words in total (the length was asked for, so count your words and cut until they fit). The pictures have to tell the story alone.`
  }${parts.onScreenText ? '' : '\n- NO WORDS ON SCREEN: the viewer reads nothing, so headlines are only your working titles and animations get no labels. Show everything through what is drawn or moves.'}
${full ? `- Each scene is one clip of at most ~10 seconds: ${parts.narration ? 'narration 12-24 words per scene' : 'a description of 12-24 words per scene'}, so the clip lasts as long as the scene; use more scenes rather than longer ones.\n` : ''}${generated ? '- Continuity: each generated picture and clip is made on its own, from its own prompt alone, so a character described twice comes out as two different characters. List every character that is seen in more than one generated picture or clip under "cast", with a name and a precise look; in the scene prompts call it by exactly that name each time and do not describe its look again (the look in the cast is added to every prompt for you). A place or an object that returns is described in exactly the same words every time (its look and light), so the scenes look like one film.\n' : ''}- Vary the visuals; pick the one that makes each line easiest to understand.${full ? '' : mix(kinds)} Never put a number on screen that the narration doesn't say, and don't invent statistics: use bars or stat only with figures from the idea, otherwise use another visual.
${parts.narration ? '- Headlines are what the viewer reads (official spelling); narration is what the voice says (spoken spelling).\n' : ''}- Fill every visual field; use empty strings, empty lists and diagramType "none" for fields that don't apply to the chosen kind.`
}

const clean = (s: string | undefined, max: number) => (s ?? '').replace(/\s+/g, ' ').trim().slice(0, max)
const list = (a: string[] | undefined, max: number, len: number) => (a ?? []).map((s) => clean(s, len)).filter(Boolean).slice(0, max)

/** The model's flat visual → a SceneVisual, or a motion scene when what it gave can't be drawn. */
export function toSceneVisual(v: IdeaScriptOutput['scenes'][number]['visual'], allowed: VisualKind[], fallbackPoints: string[] = [], media: IdeaMedia[] = [], library: IdeaLibraryClip[] = []): SceneVisual {
  const motion = (): SceneVisual => ({ kind: 'motion', points: list(v.points?.length ? v.points : fallbackPoints, 4, 120) })
  if (!allowed.includes(v.kind)) return motion()
  switch (v.kind) {
    case 'motion':
      return motion()
    case 'image':
      return clean(v.prompt, 1000) ? { kind: 'image', prompt: clean(v.prompt, 1000) } : motion()
    case 'drawn':
      return clean(v.prompt, 1500) ? { kind: 'drawn', prompt: clean(v.prompt, 1500), ...(shotOf(v.shot) ? { shot: shotOf(v.shot) } : {}) } : motion()
    case 'aiVideo':
      return clean(v.prompt, 1000) ? { kind: 'aiVideo', prompt: clean(v.prompt, 1000) } : motion()
    case 'stock':
    case 'photo':
      return clean(v.query, 120) ? { kind: v.kind, query: clean(v.query, 120) } : motion()
    case 'animation': {
      const names = list(v.objects, 5, 40)
      if (!names.length) return motion()
      const labels = v.labels ?? []
      const style = v.animStyle && v.animStyle !== 'none' ? v.animStyle : 'row'
      return { kind: 'animation', style, objects: names.map((name, i) => ({ name, ...(clean(labels[i], 60) ? { label: clean(labels[i], 60) } : {}) })) }
    }
    case 'media': {
      const ref = clean(v.mediaId, 12).toLowerCase()
      const m = media.find((x) => x.ref === ref || x.assetId === clean(v.mediaId, 80))
      return m ? { kind: 'media', assetId: m.assetId } : motion()
    }
    case 'library': {
      const id = clean(v.libraryId, 80).toLowerCase()
      return library.some((c) => c.id === id) ? { kind: 'library', id } : motion()
    }
    case 'diagram': {
      const d = toDiagram(v)
      return d ? { kind: 'diagram', diagram: d } : motion()
    }
  }
  return motion()
}

function toDiagram(v: IdeaScriptOutput['scenes'][number]['visual']): SceneDiagram | null {
  const items = list(v.items, 6, 60)
  switch (v.diagramType) {
    case 'steps':
      return items.length >= 2 ? { type: 'steps', items } : null
    case 'cycle':
      return items.length >= 3 ? { type: 'cycle', items: items.map((s) => s.slice(0, 40)) } : null
    case 'hub':
      return items.length >= 2 && clean(v.center, 40) ? { type: 'hub', center: clean(v.center, 40), items: items.map((s) => s.slice(0, 40)) } : null
    case 'bars': {
      const vals = (v.values ?? []).filter((n) => Number.isFinite(n))
      const n = Math.min(items.length, vals.length)
      return n >= 2 ? { type: 'bars', items: items.slice(0, n).map((label, i) => ({ label: label.slice(0, 40), value: vals[i] })), ...(clean(v.unit, 12) ? { unit: clean(v.unit, 12) } : {}) } : null
    }
    case 'compare': {
      const left = { title: clean(v.leftTitle, 40), points: list(v.leftPoints, 4, 80) }
      const right = { title: clean(v.rightTitle, 40), points: list(v.rightPoints, 4, 80) }
      return left.title && right.title ? { type: 'compare', left, right } : null
    }
    case 'timeline': {
      if (items.length < 2) return null
      const details = v.details ?? []
      return { type: 'timeline', items: items.map((label, i) => ({ label: label.slice(0, 30), ...(clean(details[i], 60) ? { detail: clean(details[i], 60) } : {}) })) }
    }
    case 'stat':
      return clean(v.center, 16) ? { type: 'stat', value: clean(v.center, 16), label: clean(v.leftTitle, 80) } : null
  }
  return null
}

/** Idea-mode output → scenes (no footage windows). */
export function normalizeIdeaScript(out: IdeaScriptOutput, allowed: VisualKind[], media: IdeaMedia[] = [], library: IdeaLibraryClip[] = []): ScriptScene[] {
  const scenes: ScriptScene[] = []
  out.scenes.forEach((s, i) => {
    const narration = s.narration.trim()
    if (!narration) return
    scenes.push({
      id: `s${String(i + 1).padStart(2, '0')}`,
      title: s.title.trim() || `Scene ${i + 1}`,
      headline: s.headline.trim(),
      narration,
      footage: [],
      visual: toSceneVisual(s.visual, allowed, [s.headline], media, library),
    })
  })
  if (!scenes.length) throw new HttpError(502, 'server', 'The AI returned an empty script')
  return scenes
}
