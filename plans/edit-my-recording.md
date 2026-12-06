# Plan: "Edit my recording"

*Step 1 of the video-editing roadmap (6 December 2026). Status: waiting for the owner's approval. Nothing is built.*

## What it is

A person gives Producer a recording of themselves talking. Producer gives back a clean edit on the timeline, with
their own voice and face:

1. mistakes, repeated takes and dead air cut out;
2. the voice cleaned and set to a steady level;
3. one look applied to the picture;
4. captions in the brand's style.

Each step stops for a yes before it changes anything, and each can be undone from Versions.

## Why it is new

- **Producer's "from recordings" path does something else.** It writes a new script and narrates screen recordings
  with an AI voice. It does not keep the person's own delivery.
- **The editor already has the cutting tools**, but only by hand or by asking the assistant one edit at a time:
  remove silences, remove filler words, cut by transcript.
- **Nothing finds retakes.** That is the part every video in the research put first, and the part that saves the most
  time.

## What the person sees

**Where it starts.** A third choice under New video, "Edit my recording", next to "From recordings" and "From an
idea". Also in the editor: right-click a clip, then "Clean up this recording".

**Step 1: the cut.** A transcript of the recording with the proposed cuts struck through. Each cut says why:
"said again at 0:14", "pause, 1.8 s", "um". The person can play any cut before and after, switch any cut off, and
sees the total ("cuts 2:10 of 12:04"). One button applies it.

**Step 2: the sound.** Before and after, a few seconds each, at the same loudness so the comparison is fair. Keep it
or skip it.

**Step 3: the look.** Three stills of the person's own frame in three looks, one of them the space's last choice.
Pick one or none.

**Step 4: captions.** On or off, in the brand kit's caption style.

**The end.** An ordinary project in the editor, with a short note of what was done. Everything can still be changed
by hand.

## How each step works

### The cut

| Part | Who decides | New or existing |
|---|---|---|
| Word-timed transcript | code (whisper) | exists |
| Pauses over half a second | code | exists (`removeSilences`) |
| Filler words | code | exists (`fillerWordRanges`) |
| Lines said more than once, false starts | code finds the candidates | **new** (`packages/core/src/retakes.ts`) |
| Which take to keep | the space's AI, from text only | **new** |
| Making the cuts | code | exists (`cutSourceRanges`, ripples the timeline) |

- **Rule for the AI:** keep the last complete take of each line; never cut inside a word; give one short reason per
  cut. It answers in a fixed structure, so the review screen can show every decision.
- **The AI reads text, not video.** One call covers about ten minutes of speech. For a 12-minute recording that is
  roughly 10,000 words of input and output together: cents, not dollars. This is an estimate until it runs on real
  footage.
- **Jump cuts.** An option, off to start with: a slight zoom-in on alternate cuts, so cuts in the same shot read as
  intended.

### The sound

A cleaned copy of the clip's sound, made by a job the way noise removal already works (`media.denoise`). The
original is kept and the copy lines up with it exactly.

1. Measure the noise in the pauses the transcript already found. Remove hum and hiss only when there is some.
2. Even out loud and quiet words gently.
3. Set the level to the online standard (-16 LUFS, peaks under -1.5 dB), measured the way exports already are.

### The look

One adjustment layer over the whole recording (adjustment layers, LUTs and the 16 filters exist). The space's choice
is remembered for next time.

### Captions

`generateCaptions`, which exists, in the brand kit's caption style.

## What gets built

- **Core:** `retakes.ts` (finds repeated lines and false starts; pure code with tests) and the cut-plan types.
- **Server:** a job that makes the cut plan, a job that polishes the voice, and routes to plan and to apply. Usage is
  counted like other AI features. No database change: the plan lives in the project.
- **Web and desktop:** the four-step screen and the transcript review. On the desktop it runs on the computer's own
  speech-to-text and the person's Claude.
- **Docs and Help** in the same change.

## Order and size

Each part can ship on its own.

| Part | Size | What it adds |
|---|---|---|
| 1a. The cut, with its review screen | large | retakes, pauses and fillers out |
| 1b. The sound | medium | voice cleaned and levelled |
| 1c. Look, captions and the four-step screen | medium | the whole flow from New video |

## How it gets checked

- Tests for the retake finder on real transcripts, including the case from the research ("so by this point, so by
  this point in time").
- Each rule broken on purpose to confirm a test catches it.
- **Real recordings.** Tidy test data hides the mistakes real speech makes, so this needs two or three real
  recordings with stumbles and retakes.
- One run on producerstudio.app at the end, with the owner's yes.

## Decisions for the owner

1. **Where it starts:** New video and the editor's right-click menu (recommended), or one of them.
2. **Approval:** stop for a yes at each step (recommended), or run all four and review at the end.
3. **Zoom on jump cuts:** offered but off to start with (recommended), or on.
4. **Test footage:** two or three real recordings with mistakes in them, yours or a member's.

## Not in this step

- Graphics over the footage, a plan of where graphics go, and approval stills: step 2.
- The AI checking the finished video: step 3.
- B-roll, more than one camera, and fixing sound that runs ahead of the picture.
