# Plan: "Memory"

*Step 4 of the video-editing roadmap (7 December 2026). Status: approved 7 Dec with all five recommendations; part 4a (rules for the space) live 7 Dec (23e65f7); part 4b (the graphics library) live 7 Dec (40211b7); part 4c (rules suggested from corrections) live 7 Dec (c4731ac). Complete.*

## What it is

Producer remembers what a space has taught it, in two ways:

1. **Rules for the space.** When a person corrects the AI ("no jargon", "our product is always written Data 360",
   "never put a graphic over the logo in the corner", "cut every 'basically'"), they can save it as a rule. From then on
   every AI in that space follows it: the script writer, the rewrite box, the assistant, the cut of a recording, the
   graphics plan, the drawings and the finish check. A Settings page lists the rules, who saved each one and where,
   and lets them be edited, switched off or deleted.
2. **A graphics library for the space.** Every graphic a person puts over their footage is kept: a stat card, a list,
   a comparison, a term, an AI-drawn picture. The next time a video needs one like it, Producer offers the saved one
   first. A saved picture is reused for free instead of drawn again, and the cards are redrawn in the brand's current
   colours.

Nothing is remembered without the person saying so (a rule is saved on a click; a graphic is saved by putting it on
the timeline), and everything remembered can be seen and taken back.

## Why it is new

- **Nothing a person teaches the AI is kept today.** The assistant's chat lives only in the browser tab and is gone
  on reload. The rewrite box's "Or tell it what to change…" is used once and thrown away. Turning a graphic off,
  changing its kind or drawing it again never reaches the server. The next video starts from zero.
- **Only one correction is remembered anywhere:** the pronunciation dictionary in Voice Studio (saved per space,
  applied every time a voice speaks). It is the pattern this step follows for everything else.
- **No AI prompt knows anything about the space** except its brand colours and fonts, which only the drawings get.
  The same rule has to be typed again into every brief's "Notes for the writer".
- **The research named it.** Jason Cooperson's polished look took many rounds of the same corrections; Duncan
  Rogoff keeps his corrections as instructions the AI reads every time. Approved graphics redrawn from scratch cost
  money twice (a picture is about $1.20 on Claude Opus 5.5).

## What Producer already has (and this step reuses)

| Part | Where it lives today |
|---|---|
| Settings kept per space | `space_settings` (migration v14), `services/settings.ts`; holds the recording look and the pronunciations |
| A correction kept and applied every time | the pronunciation dictionary: `routes/voiceStudio.ts`, applied in `ai/voiceScript.ts` |
| Every AI call goes through one door, metered per space | `getProvider` / `requireProvider` (`ai/provider.ts`), `meterAi` (`services/metering.ts`) |
| The prompts, one builder each | writer `writePrompt` (`ai/claude.ts`), assistant `ASSISTANT_SYSTEM` (`ai/assistant.ts`), scripts `buildScriptPrompt` / `buildIdeaPrompt`, graphics `graphicsPrompt`, the cut `recordingPrompt`, drawings `buildDrawingPrompt`, the finish check's `lookPrompt` |
| Graphics as data | `Beat`, `BeatGraphic` (`core/beats.ts`), placed by `placeBeats` / `graphicItems` / `applyGraphics` (`core/overlays.ts`) |
| AI pictures kept as the space's media, with their drawing | `ai/graphicPicture.ts` (`meta.generated`) |
| Reuse by matching what was asked | `knownIllustration` (any project of the space), `addLibraryItem` (the space's copy of a library item) |
| The brand palette on graphics | `brandPalette` (`core/sceneStyle.ts`) |
| A Library page per space | `shell/pages/LibraryPage.tsx` (media, projects, templates) |

## What the person sees

### Rules

**Saving one.** Wherever a person tells the AI what to do in their own words, a small "Save as a rule" sits beside it:

- the rewrite box in Producer ("Or tell it what to change…"), after the rewrite comes back;
- each message to the assistant in the editor;
- the brief's "Notes for the writer";
- Voice Studio's writer.

The box that opens holds the words as typed, a "Word it as a rule" button (the AI turns "make it punchier, no jargon"
into "Write short sentences without jargon"; about a tenth of a cent), and **where it applies**: everywhere (the
default), or only writing, graphics, cutting recordings, drawings or the finish check. Save, and a note says "Saved.
Every AI in this space follows it from now on."

The assistant can also offer one: when a person says "remember that" or repeats a correction, the assistant answers
with a card ("Save as a rule: Always write the product as Data 360?") and nothing is saved until they press it.

**The rules page** (Settings → Rules for the AI): each rule in plain words, where it applies, who saved it, when and
from where ("from the rewrite box, in Launch video"), a switch to turn it off, edit and delete. Up to 30 rules a space;
the page warns when a new one looks like one already there.

**Seeing it work.** When a result came from an AI that had rules to follow, it says so in one line ("Followed this
space's 4 rules"), opening the list. The person's own words in a request win over a rule (asking for one long
sentence this time is not refused), and the AI is told so.

### The graphics library

**Kept by putting on.** "Put the graphics on" in Add graphics saves each graphic to the space's library: its kind and
words (or picture), how it was laid out, and the video it came from. Nothing else is needed.

**Offered first.** When Add graphics plans a new video, a moment that matches a saved graphic (the same kind and the
same words, or a picture of the same thing) is offered as "From your library: drawn on 3 Dec", already on its still.
A picture from the library costs nothing; a card is redrawn in the brand's current colours, so a new brand changes
old cards too. The person can still choose "Make a new one".

**Browsing and adding.** A Graphics tab in the editor's media panel lists the space's saved graphics (newest and most
used first, searchable); one press puts it at the playhead, beside the speaker like the others. The Library page gets
the same tab, to rename or remove a graphic.

## How the rules reach the AI

One function, `spaceRules(workspace, area)`, reads the space's rules that are on and apply to that area (or
everywhere) and makes a short block for the prompt:

> Rules this space has set. Follow them, unless the person's request here says otherwise:
> 1. Write short sentences without jargon.
> 2. Always write the product as "Data 360" on screen.

Every prompt builder in the table above adds it, so no AI in the space misses it. The block is capped (30 rules, about
2,000 characters), so a rule never crowds out the work: at most some 600 tokens a call, about a quarter of a cent on
Claude Opus 5.5. A rule switched off is not sent. One space's rules never reach another's prompts. On the desktop the
rules live in the local database and work the same way.

## How a saved graphic is matched

By code first, free: the same kind and the same words once case and punctuation are set aside (a term card for
"RAG"; a stat of "40%" with the same label), or for a picture, the same description. Then the graphics plan, which
already asks the AI which moments deserve a graphic, is shown the labels of the space's 40 most used saved graphics
and may pick one by its id instead of describing a new one. A pick that doesn't fit the moment (a stat with another
number) is not reused.

## What gets built

- **Core:** the rule and saved-graphic types; the areas a rule can apply to; the rules block (`rulesBlock`, pure, with
  the cap); matching a beat with a saved graphic (`matchSaved`, pure, with tests); a saved graphic made back into
  timeline items in the current palette (through the existing `graphicItems`).
- **Server:** migration v23 with two tables, `space_rules` (the words, where, on, who, from where, when) and
  `space_graphics` (kind, the graphic, layout, its picture's media when it has one, the project it came from, uses,
  when last used). Routes to list, add, edit and delete both (editors add and use; owners and the rule's author edit and
  delete). `spaceRules` added to every prompt builder; "Word it as a rule" as a short writer call; the graphics plan
  given the library; graphics saved when put on.
- **Web and desktop:** "Save as a rule" in the four places, the assistant's rule card, Settings → Rules for the AI,
  "Followed this space's N rules", "From your library" in Add graphics, the Graphics tab in the editor and the Library
  page.
- **Docs and Help** in the same change: a Help section "What Producer remembers".

## Order and size

Each part can ship on its own.

| Part | Size | What it adds |
|---|---|---|
| 4a. Rules for the space: saving, the page, every AI following them | medium | corrections typed once, followed everywhere |
| 4b. The graphics library: kept by putting on, offered first, a Graphics tab | medium | approved graphics reused, pictures for free |
| 4c. Rules suggested from corrections | small | the AI notices a repeated correction (the same kind of graphic turned off three times, "shorter" asked for again) and offers it as a rule |

## How it gets checked

- Tests that every prompt builder carries the space's rules for its area and nothing else: a graphics rule reaches the
  graphics plan and not the script writer; "everywhere" reaches all of them; a rule switched off reaches none; another
  space's rules never appear.
- Tests of the cap, of a person's request winning over a rule (said in the prompt), and that the assistant's offer
  saves nothing until pressed.
- Tests that putting graphics on saves them once (putting the same one on again counts a use, not a copy), that a
  matching moment is offered the saved graphic, that a saved picture is reused without a drawing job, and that a card
  is redrawn in a changed brand.
- Each rule broken on purpose to confirm a test catches it.
- **On the live site**, with the owner's yes: a rule saved from the rewrite box, then followed by the next script and
  the next graphics plan; a graphic put on in one video and offered in the next.

## Decisions for the owner

1. **Who can save a rule:** any editor of the space (recommended; the page shows who saved it and owners can remove
   any), or only owners.
2. **Where a rule applies:** the person chooses, everywhere by default (recommended), or always everywhere.
3. **"Word it as a rule":** offered, the AI tidying the words for a fraction of a cent (recommended), or the person's
   words only.
4. **The graphics library:** every graphic put on is kept (recommended; removable), or only those the person stars.
5. **Rules suggested from corrections (4c):** after 4a and 4b have been used for a while (recommended), or with 4a.

## Not in this step

- Rules for one person rather than the whole space: later, if asked.
- Keeping the assistant's whole conversation: it stays in the tab; what matters is saved as a rule.
- A brand "tone of voice" field: a rule covers it ("Write in a warm, plain voice").
- Sharing rules or graphics between spaces, or a library shared by everyone: the shared media library stays as it is.
- Learning a style from someone else's video: the research flagged the copyright risk.
