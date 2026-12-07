# Plan: "A finish check"

*Step 3 of the video-editing roadmap (7 December 2026). Status: waiting for the owner's approval. Nothing is built.*

## What it is

After an export, Producer watches the finished video and lists what is wrong with it, each at its second: a flash of
black between two clips, a click where a cut lands mid-word, a caption that flies past too fast, a title cut off at the
edge, a graphic over the face, a stand-in card left by a clip that failed. Each finding comes with a fix for that
second only, shown as a still before and after. The person ticks the fixes, Producer makes them as one change (one
Undo), and the video is exported again.

Nothing in the project changes until the person says yes.

## Why it is new

- **Nothing checks a finished video today.** An export is rendered, its loudness is set, and it is saved. If a frame
  came out black, or a clip failed and a stand-in card took its place, the person finds out by watching all of it.
- **The edits that steps 1 and 2 make are the kind that leave small faults:** dozens of cuts (retakes, pauses,
  fillers) and graphics laid over footage. A one-frame gap or a cut mid-word is easy to miss in the editor and obvious
  in the export.
- **The research put it in the pipeline.** Duncan Rogoff's sixth job is the AI watching the finished video. The point
  is to fix the faulty second, not to redo the edit.

## What Producer already has (and this step reuses)

| Part | Where it lives today |
|---|---|
| Loudness measured and set on every export | `render/loudness.ts` (ffmpeg loudnorm, two passes) |
| ffmpeg and ffprobe on the server and in the desktop app | `media/proc.ts`, `media/process.ts` |
| A frame of a video at a time | `frameAt` in `ai/produce.ts` |
| Transcription, free (whisper on the server) | the transcribe job, `/api/health` shows `whisper: true` |
| Sending pictures to the space's AI | `ai/provider.ts` (`ScriptImage`), used by the stock-picture check and the "where is the person" check |
| Exporting only part of the timeline (In to out) | `projectRange` in `core/exporting.ts` |
| Where the person is in the frame | `core/framing.ts` (step 2b) |
| Missing letters in a font | `glyphReport` in `core/glyphs.ts` |
| Platform safe zones (TikTok, Reels, Shorts) | drawn in the editor (`editor/CanvasGuides.tsx`); moved into core for this |
| Stills from the editor's own renderer | the stills screens of steps 1 and 2 |

## What the person sees

**Where it starts.** On "Export ready": a "Check this video" button. In the export dialog: a tick box, "Check it when
it's done". On the Exports page: "Check" on any export of a project that still exists.

**The findings.** A list in time order, each with the export's own frame at that second, what is wrong in plain words,
and how sure Producer is:

- "0:42 · A flash of black between two clips (2 frames). Fix: close the gap."
- "1:15 · A click: the cut lands in the middle of 'because'. Fix: move the cut to the pause 0.2 s later."
- "2:03 · This caption is on screen for 0.4 s, too fast to read. Fix: keep it up until the next one."
- "3:30 · 'Retrieval' is cut off at the right edge in TikTok's frame. Fix: move it inside."
- "4:10 · A stand-in card: the AI clip for this scene failed. Fix: draw it again (priced), or remove the card."

Each finding has "Show me" (the editor opens at that second), its fix as a still before and after, and a tick. A
finding with no safe fix only has "Show me". A count at the top: "6 things to look at, 4 with a fix".

**The fix.** "Fix the ticked ones" makes every ticked fix in the project at once, as one Undo. Then "Export again"
(the same settings), and the new export is checked again, only at the seconds that changed.

## What it checks

Three kinds of check, cheapest first. The first two are code: free, and they run without an AI.

### 1. In the project, by code (instant, free)

| Fault | How it is found | The fix |
|---|---|---|
| A flash frame: a clip shorter than 3 frames, or a gap of 1 to 5 frames on the main track | the timeline | remove the sliver, or close the gap |
| A cut that lands mid-word (heard as a click) | cut points against the word timings | move the cut to the nearest pause, or a short audio fade at the cut |
| Captions too fast (more than about 20 letters a second) or up for under 0.7 s | the caption track | keep it up longer, or split it |
| Text outside the frame, or outside the platform's safe zone for this export | each text and shape's box at its times | move it inside, or make it smaller |
| A letter the font can't draw | `glyphReport` | the brand's other font, or the system font |
| A graphic over the face | step 2b's framing | the other side |
| A caption over a graphic | the boxes of both | raise the caption above the graphic for those seconds |
| A stand-in card left by a failed AI clip or drawing | the scene's record | make it again (priced, the existing action), or remove it |
| A sound effect louder than the voice | volumes and the voice's level | lower it |

### 2. In the export file, by code (one pass over the video, free)

| Fault | How it is found | The fix |
|---|---|---|
| Black frames the project doesn't explain | ffmpeg `blackdetect` | render that range again |
| A frozen picture the project doesn't explain | ffmpeg `freezedetect` | render that range again |
| Sound missing where a clip has sound | `silencedetect` against the clips with sound | render that range again |
| Clipping, or loudness off its target | `astats` and the loudness measure | export again (loudness is set on export) |
| A word the captions have wrong | the export transcribed (whisper, free) and compared with the captions | correct the caption's word |

"The project doesn't explain" matters: a fade to black at the end, or a freeze frame put there on purpose, is not a
fault. Each file finding is checked against what is on the timeline at that second.

### 3. By looking, the space's AI (priced, opt-in per check)

Frames of the export laid out on contact sheets (nine frames a sheet, one frame every two seconds) with the
transcript and what the code checks already found, sent to the space's AI with one question: what looks wrong? It
looks for what code can't judge: text that can't be read over a busy picture, a word misspelt on screen, a picture that
looks broken (stretched, wrong way up, black bars), a jarring jump in colour between two clips. It answers in a fixed
structure (second, what, how sure); a finding it isn't sure of is shown as "worth a look", not as a fault.

- **Cost:** about $0.30 for a ten-minute video on Claude Opus 5.5 (some 34 sheets in, a short answer out), so roughly
  3 cents a minute. An estimate until it runs on real exports. The button shows the price.
- Without an AI, checks 1 and 2 still run, and the screen says the AI's look is not included.

## How a fix touches only its second

Every fix is an ordinary edit of the timeline at that second: a clip trimmed, a cut moved, a caption lengthened, a
graphic moved to the other side. Nothing else in the project moves (closing a gap uses the existing ripple only on
that track, and the list says so). The fixes are made through the same operations the editor uses, so they appear in
the version history and one Undo takes them all off.

**Exporting again.** The simple way is to export the whole video again with the same settings. The faster way is to
render only the seconds that changed and splice them into the export already made: the picture is cut at keyframes and
joined without re-encoding the rest, and the sound is remade for the whole video (a small, fast pass) so the loudness
stays even. It is faster for long videos but has more ways to go wrong, so it is a separate part (3c) and the whole
export stays the fallback.

## What gets built

- **Core:** `finishCheck.ts`: the project checks (pure code with tests), the finding and fix types, and each fix as a
  timeline operation. The safe zones move from the editor into core so the check and the editor share them.
- **Server:** an `export.check` job: the file checks with ffmpeg, the export transcribed and compared with the
  captions, the contact sheets and the AI's look (counted in Usage like other AI features). No database change: the
  findings are the job's result, found by the export they belong to.
- **Web and desktop:** the findings screen, "Check this video" on Export ready and the Exports page, the tick box in
  the export dialog, "Show me", and the fix stills from the editor's renderer. The desktop runs it on the person's own
  Claude, with its bundled ffmpeg.
- **Docs and Help** in the same change, and a Help section beside "Edit a recording" and "Add graphics".

## Order and size

Each part can ship on its own.

| Part | Size | What it adds |
|---|---|---|
| 3a. The checks by code (project and export file), the findings screen, the fixes, export again | large | most faults found and fixed, free |
| 3b. The AI's look, priced and shown before it runs | medium | what code can't judge: readability, spelling on screen, broken pictures |
| 3c. Render only the changed seconds and splice them in | medium | a fix on a long video without a full export |

## How it gets checked

- Tests that each project check finds its fault and nothing on a clean project: a 2-frame gap, a cut inside a word,
  a 0.4 s caption, a title past the edge, a stand-in card.
- Tests that each fix changes only its second and that one Undo takes the fixes off.
- File checks on made-up exports with a black second, a frozen second and a silent second put in on purpose, and an
  intended fade to black that must not be reported.
- Each rule broken on purpose to confirm a test catches it.
- **Real recordings.** The same recordings asked for in steps 1 and 2, cleaned up and with graphics, then exported
  and checked.
- One run on producerstudio.app at the end, with the owner's yes.

## Decisions for the owner

1. **Where it starts:** a "Check this video" button after export, a tick box in the export dialog, and the Exports
   page (recommended); or also automatically after every export.
2. **The AI's look (3b):** priced and offered per check (recommended), or on by default for every check.
3. **The fixes:** the person ticks each one (recommended, like steps 1 and 2), or the safe code fixes (gaps, captions
   too fast) are ticked already.
4. **Exporting again faster (3c):** build after 3a and 3b only if whole exports prove slow (recommended), or build it
   with 3a.
5. **Videos made from an idea:** also offer the check at the end of Producer's "make a video" (recommended, since that
   is where AI clips fail), or only for exports.

## Not in this step

- Remembering a correction as a rule for the space, and a graphics library: step 4 (memory).
- Judging the edit itself (pacing, whether a cut should be there, the story): the check finds faults, it doesn't
  re-edit.
- Listening for sound quality beyond levels (a voice that sounds thin, music that clashes): the voice polish of step
  1 covers the voice.
- Checking against a platform's rules (copyright music, length limits): later, if asked.
