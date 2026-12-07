# Plan: "Graphics over footage"

*Step 2 of the video-editing roadmap (6 December 2026). Status: waiting for the owner's approval. Nothing is built.*

## What it is

A person has a recording of themselves talking on the timeline, usually straight after "Edit my recording". Producer
finds the moments that deserve a graphic and lays animated graphics over the footage, beside the person, appearing as
the words are said:

1. **a beat map:** the moments worth a graphic, each with what it would show and why;
2. **stills on the real frame:** each graphic drawn over the person's own footage, for a yes or a no;
3. **the graphics on the timeline:** animated in the brand's fonts and colours, each with a soft sound as it appears.

Nothing goes on the timeline before the person says yes, and one undo takes it all off again.

## Why it is new

- **Producer's graphics today fill the whole screen.** Diagrams, animated text and AI-drawn scenes are made for
  videos built from an idea, where there is no footage to keep. Nothing lays a graphic beside a person talking.
- **Nothing decides where graphics go.** The research put this first (Duncan Rogoff's "beat map"): a graphic only for
  a number, a list, a comparison or something you can picture. Graphics everywhere is the amateur look.
- **Nothing shows a graphic before it is made.** Stills first is what keeps the cost and the back-and-forth down.

## What Producer already has (and this step reuses)

| Part | Where it lives today |
|---|---|
| Word-timed transcript of the recording | whisper, kept on the asset |
| Diagrams from editable text and shapes: steps, cycle, hub, bars, compare, timeline, a big number | `ai/scene-layout.ts` (`diagramItems`, `motionItems`), parts revealed as the narration reaches them (`revealTimes`) |
| Entrance animations for text and shapes (fade, slide, pop, zoom…) | `core/presets.ts` (`ANIMATION_PRESETS`) |
| A sound effect "on graphics as they appear" | `ai/soundtrack.ts` (`SfxMoment` `appear`, earshot's kits, free) |
| The brand kit's fonts, colours and logo | brand kits (v14) |
| Sending pictures to the space's AI | `ai/provider.ts` (`ScriptImage`), used by the stock-picture check |
| A frame of a clip at a time | `frameAt` in `ai/produce.ts` (ffmpeg) |
| Transparent video the editor plays and the export reads | VP9 WebM with alpha (`media/bgremove.ts`) |
| AI-drawn animation in 15 styles, in a locked-down headless Chrome | `ai/drawn.ts`, `media/drawing.ts` (encodes an MP4 today, no transparency) |

## What the person sees

**Where it starts.** In the editor: right-click the recording, then "Add graphics…". And at the end of Edit my
recording, a button on the "What was done" list: "Add graphics next".

**Step 1: the beat map.** The transcript, with the moments the AI picked marked in it. Each moment says what the
graphic would be and why: "a number: 3× faster", "a list of 4 steps, said 1:12 to 1:31", "a comparison: before and
after". The person switches any moment off, changes its kind, edits its words, or marks a moment the AI missed by
selecting the words. A note says how many there are ("7 graphics in 6:40, about one every minute").

**Step 2: the stills.** For each moment, one still: the person's own frame at that second with the graphic finished on
it, in the brand's look. Under each: Keep, Drop, or another layout (a side panel, a lower band, or the whole screen for
a moment). The stills come from the editor's own renderer, so what is shown is exactly what will play.

**Step 3: on the timeline.** One button puts every kept graphic on its own track above the footage, each appearing as
its words are said, with a soft sound as it lands. It is ordinary editable text and shapes from then on: change a
word, move it, change its timing by hand.

## How each step works

### The beat map

| Part | Who decides | New or existing |
|---|---|---|
| Candidate moments: numbers, lists ("first… second…", "three things"), comparisons, named things | code finds the candidates from the transcript | **new** (`packages/core/src/beats.ts`) |
| Which moments get a graphic, what kind, and its few words | the space's AI, from text only | **new** |
| Spacing: no two graphics closer than about 15 s, none in the first few seconds | code | **new** |

- **Rule for the AI:** a graphic only where it adds something the words alone don't: a number, a list, a comparison, a
  short sequence, a name or a term worth seeing written. Never decoration. Words on screen are a few, not a sentence.
  It answers in a fixed structure, so the screen can show every decision with its reason.
- **Cost:** text only, one call per roughly ten minutes of speech, like the retake finder: cents. An estimate until it
  runs on real footage.
- **Without an AI** it still works: code's candidates are offered as they are (numbers and spoken lists), and the
  screen says the AI would pick better.

### Where a graphic goes

The graphic must not cover the face. One still of the recording goes to the space's AI once, with one question: where
is the person in the frame, and which side is free. Cents, once per recording, and the answer is kept. Without an AI
the graphic goes on the side opposite the frame's centre of interest from a simple brightness check, and the person
can switch sides on the stills screen.

Three layouts:
- **Side panel** (the default): the graphic in the free third of the frame.
- **Lower band:** across the bottom, for a name, a term or a short quote.
- **Whole screen:** the footage steps aside for a few seconds, for a graphic that needs the room (a chart with many
  bars). Used sparingly; the AI may suggest it only for the biggest moments.

### The graphics

The existing diagram builder, taught to draw inside a box instead of the whole screen, so it serves both full-screen
scenes (as today) and panels over footage. Kinds in the first part:

| Kind | Example |
|---|---|
| A big number | "3×", "40%", "$1,200", with a short label |
| A list or steps | the four steps, each appearing as it is said |
| A comparison | before / after, us / them |
| Bars | a few values, growing in |
| A timeline | three dates or stages |
| A term or name | a lower band: "Retrieval-augmented generation", or the speaker's name and role |

In the brand kit's headline and body fonts and its colours, on a soft panel so text reads over any footage. Each part
appears as its word is said, using the same timing the full-screen diagrams use. No rendering, no AI to draw them, no
cost: they are timeline items the preview and the export already draw.

### The sound

A soft sound effect from the existing kits as each graphic lands (the `appear` moment), quieter than the voice and
ducked under it. A switch on the beat-map screen turns them off.

## The AI-drawn kind (a later part, opt-in)

For "something you can picture" that text and shapes can't show (a product, a process with objects, a character), the
existing AI-drawn animation can be drawn with a transparent background and laid over the footage like the other
graphics. The sandbox already draws its 3D layer on a transparent background, and the editor already plays transparent WebM;
what is new is drawing on a clear canvas and encoding the frames as WebM with alpha instead of MP4.

**Cost is the reason it is separate.** On 14 November one full-screen 3D drawn scene took about 19 minutes and about
$4.35 of AI on the owner's key. Overlays are shorter and 2D styles are cheaper, but that is unmeasured. So: off by
default, offered per moment with its estimated price, the still drawn first (the AI writes the drawing once; the still
is one frame of it) and the animation rendered only after a yes. The server's AI is the owner's to pay for members, so
the same monthly limits apply.

## What gets built

- **Core:** `beats.ts` (candidate moments and spacing; pure code with tests), the beat-map types, and the panel layout
  maths (the free side, the three layouts).
- **Server:** the beat-map call (text, structured answer) and the one-off "where is the person" check, each counted in
  Usage like other AI features; the diagram builder drawing inside a box. No database change: the beat map lives in
  the project, like the cut plan.
- **Web and desktop:** the three-step screen (beat map, stills, apply), "Add graphics…" on the clip menu, and "Add
  graphics next" at the end of Edit my recording. The desktop runs it on the person's own Claude.
- **Docs and Help** in the same change, and a Help tab like "Edit a recording".

## Order and size

Each part can ship on its own.

| Part | Size | What it adds |
|---|---|---|
| 2a. Beat map and text-and-shape graphics in a side panel or lower band, with sound | large | graphics over footage, free to make |
| 2b. Where the person is, the whole-screen layout, and the stills screen's layout choices | medium | graphics that never cover the face |
| 2c. AI-drawn graphics with a transparent background, priced per moment | large | pictures text and shapes can't make |

## How it gets checked

- Tests for the candidate finder on real transcripts (spoken lists, numbers said as words, "first… then… finally").
- Tests that a graphic's parts appear on their words, stay inside their box, and never land within 15 s of another.
- Each rule broken on purpose to confirm a test catches it.
- **Real recordings.** The same two or three recordings asked for in step 1 would serve here; talks with numbers and
  lists in them show it best.
- One run on producerstudio.app at the end, with the owner's yes.

## Decisions for the owner

1. **Where it starts:** the clip menu and the end of Edit my recording (recommended), or also as a fifth step inside
   Edit my recording.
2. **How many graphics:** the AI picks, spaced at least about 15 s apart (recommended), or a fixed number per minute
   the person sets.
3. **Sound on each graphic:** on and soft, with a switch (recommended), or off by default.
4. **AI-drawn graphics (2c):** build after 2a and 2b, off by default and priced per moment (recommended), or leave out
   for now.
5. **Test footage:** recordings with numbers, lists and comparisons in them, yours or a member's.

## Not in this step

- The AI checking the finished video: step 3.
- Saving a graphic or a correction for reuse in the space: step 4 (memory and a graphics library).
- Reveals timed to the music's beat, glow and depth-of-field passes, named shot recipes: step 5.
- Graphics that pass behind the person: needs the speaker cut out, which needs a removal tool installed on the server
  (`BG_REMOVAL_CMD`, wired since E-21 but not set). Later.
- B-roll over the footage, and website capture as B-roll.
