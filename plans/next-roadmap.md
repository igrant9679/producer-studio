# The next roadmap: from one good edit to many posts

*Written 10 December 2026, after steps 1 to 6 of the first roadmap and the Windows app 0.9.0. Status: **approved by the
owner on 10 December with all recommendations** (order 7 to 12; each short its own project; the space's AI picks the
moments with code checking the edges; punch-in zooms on for shorts, off for Edit my recording; following the speaker
with the cut-out model). Step 7 is live (7a–7d, 10–11 December). Step 8's plan, below step 7, was approved on
11 December with every recommendation; it is being built.*

## Where Producer stands

The first roadmap (6 December) came from four videos about editing with AI. All six steps are live:
- **Edit my recording:** retakes, pauses and fillers cut, the voice polished, a look, captions.
- **Graphics over footage**, beside the speaker or behind them.
- **A finish check** of the export.
- **Rules and a graphics library** learned from corrections.
- **Named shots, glow and the beat** for drawn scenes.
- **Maths, physics, websites as B-roll, and the speaker cut out.**

This round asked a different question: what do the strongest AI video tools sell in late 2026 that Producer doesn't do,
and what do creators complain about? The research covered:
- Descript, CapCut, OpusClip, Captions, Submagic, VEED and Riverside;
- Premiere Pro, DaVinci Resolve and Runway;
- HeyGen and Synthesia.

It used vendor changelogs from 2026, review sites and Trustpilot or G2 excerpts. Each gap was then checked against
Producer's code.

## What the research found

**Producer already has most of the engine.** Competitors headline these, and Producer has its own version of each:
- **Chat editing:** Descript Underlord, CapCut EditPilot, and the AI Assistant in Premiere 27.0.
- **Reusable edits:** Descript's "Underlord Skills", which match Producer's rules and graphics library.
- **Editing by transcript, filler removal, studio-sound cleanup, and word-by-word captions.**
- **AI video in the timeline:** Premiere's Generative Media Tool and CapCut's Seedance.
- **AI sound effects, background removal, stabilising, smooth slow motion, and music ducking.**

Three things nobody in the list does at all:
- the AI checking the finished export;
- drawn code animations in about twenty styles, maths and physics included;
- websites recorded as B-roll.

**The gaps come after the edit.** The tools creators pay for in 2026 turn one recording into many posts. They find the
best moments of a long video, make each a vertical short that follows the speaker, add punch-in zooms and cutaways,
write the title and the thumbnail, and publish. Producer turns one recording into one video. Every gap below is checked
against the code: the file that shows it missing, or the "Coming soon" tile that already promises it.

| Gap | Who does it well (2026) | In Producer today |
|---|---|---|
| Shorts from a long recording (pick the 3–10 best moments) | OpusClip ClipAnything, Riverside Magic Clips, Captions AI Shorts | missing: one recording makes one video |
| A 9:16 crop that follows the speaker | OpusClip ReframeAnything | missing: changing the aspect only rescales; the person box is fixed for the whole recording |
| Punch-in zooms on a talking head | Submagic Magic Zoom (four styles, from the transcript) | missing |
| B-roll cutaways over talking footage | Submagic Magic B-roll, Captions AI Edit, Riverside "Add magic" | partly: graphics over footage, but no stock or AI clips there |
| Title, description, chapters, thumbnails | Submagic per-platform metadata; CapCut covers | missing; "Design studio" and "Thumbnails" show *Coming soon* |
| Publishing and scheduling | Submagic (TikTok, Reels, Shorts), OpusClip, CapCut | missing; a greyed calendar says "Plan and auto-publish…" |
| Recording in the app with a teleprompter | Descript, Riverside, CapCut, Captions | missing (the microphone only, for dictation) |
| Other languages: captions, speech, dubbing, lip sync | HeyGen (175+ languages), Descript, Synthesia | desktop dubbing only; the server transcribes English only (`small.en`) |
| Outside agents driving the editor (MCP) | Descript, OpusClip, Captions, DaVinci Resolve 21.1 | missing (the MCP code is internal to the desktop) |
| Multicam podcasts that cut to whoever speaks | Riverside, DaVinci SmartSwitch | missing |
| Eye-contact correction, AI avatars | Captions, VEED, HeyGen, Synthesia | missing |

**What creators complain about**, and how the plan answers it:
- **Credits they can't predict.** Descript users report running out after three episodes. Premiere's AI assistant
  spends credits with no estimate first, as one review site found. Producer's answer: show the price before anything
  costs money, as drawn scenes and the finish look already do.
- **AI picks that miss the point.** Reviewers say OpusClip picks the wrong moments, and Submagic's B-roll is off-topic.
  Producer's answer: show *why* each moment or cutaway was chosen, and make swapping it one click.
- **Changes made without asking.** Creators were angry when YouTube changed Shorts after upload. Producer's answer:
  nothing changes until the person says yes, as in graphics over footage.
- **Who owns the work.** CapCut's licence clause caused an outcry. Producer's local desktop edition and plain files
  (MP4, SRT, stems) are a selling point worth saying out loud.
- **Effects you can't see working.** One reviewer saw no difference from VEED's eye contact. Producer's answer:
  before-and-after for every face and voice tool, as the new cut-out preview does.

**Licences decide some of this.** Wav2Lip and NLLB, and the weights of several lip-sync models, can't be used
commercially. That pushes lip sync and some translation to paid services on a space's own key, or out of scope.

## The roadmap

In the order I would build it. Each step ships on its own, part by part, like steps 1 to 6.

| Step | What you get | Size | Cost to run |
|---|---|---|---|
| **7. Shorts from one recording** | The best moments of a long recording, each a captioned 9:16 short that follows the speaker, with punch-in zooms. Planned in detail below. | large | cents of text AI per recording; the rest is the server's processor |
| **8. Ready to post** | Title, description, chapters and hashtags from the transcript, and three thumbnails (your cut-out, your brand, a headline) for YouTube's thumbnail test. It replaces the *Coming soon* tiles. | medium | cents of text AI; thumbnails use the cut-out (free) or an AI picture (priced first) |
| **9. Cutaways** | B-roll over talking footage at the moments the beat map picks: stock (the AI looks at each before using it), the media library, or an AI clip (priced first). | small to medium | stock is free; AI clips as today |
| **10. Record in Producer** | Camera and screen recorded in the browser, with a teleprompter reading the script, then straight into Edit my recording. On the desktop app, screen recordings zoom to where the cursor was. | medium | none |
| **11. Other languages** | Captions translated into other languages, the server hearing languages other than English, and dubbing on the website with the space's own voice service. No lip sync (see below). | medium | text AI for translation; dubbing on the space's key |
| **12. Publish** | Send finished videos and shorts to Publisher (MeYouSocial), which already posts to social networks, instead of Producer building its own connection to every platform. | medium to large | none of ours |
| **13. Let an agent drive Producer** *(added 12 December, from Later)* | Connect Claude, ChatGPT or another agent to a space: it reads recordings, edits projects, makes shorts, exports, writes the words to post and sends to Publisher. Planned in detail at the end. | medium | none of ours: the agent is the AI |

**Later, if asked:**
- Multicam podcasts that cut to whoever is speaking.
- An MCP server so outside agents such as Claude can drive the editor.
- Batch edits across many videos (also a *Coming soon* tile).

**Not planned:**
- Lip-synced dubbing (needs a graphics card, and the open models' licences forbid commercial use).
- Eye-contact correction (no clean model; step 10's teleprompter fixes the cause).
- AI avatars.

Why this order:
- **7 first:** the most-sold AI editing feature for solo creators, and Producer already has its parts (word timings,
  retakes, the beat map, captions, safe zones, export ranges, and since yesterday a model that finds the person).
- **8 next:** it is what a short needs to be posted.
- **9 and 10 are smaller:** they make every video better, not only shorts.
- **11 and 12 last:** they reach outside Producer (other languages, other apps).

## Step 7 in detail: Shorts from one recording

### What it is

You give Producer a long recording (a talk, a webinar, a podcast episode, a long video you already edited) and ask for
shorts. Producer reads the transcript and proposes the strongest moments, each 20 to 60 seconds. Each one comes with:
- a hook line for the first second;
- why it was picked ("a clear claim with a number", "a story with a turn", "answers a common question");
- where it starts and ends, on the transcript.

You tick the ones you want, nudge any start or end word, and Producer makes each a vertical short:
- the speaker kept in frame as they move;
- the cuts of Edit my recording;
- captions in your brand's style, placed clear of the platform's buttons;
- a punch-in zoom where the speaker makes a point.

Each short is its own project, so it can be edited like any video. **Export all** makes every one in one go.

### How each part works

**7a. Pick the moments.**
- **How they are found:** the space's AI reads the transcript (text only, so cents for an hour) and proposes moments
  with a reason and a hook. Code then checks each one: it starts and ends on a sentence, it isn't inside a retake that
  Edit my recording would cut, it is 15–75 seconds, and it doesn't overlap another.
- **The screen:** the transcript with each moment marked, its reason beside it, a play button, and start and end words
  you can drag.
- **What it makes:** for each ticked moment, a new 9:16 project with that part of the recording, its cuts, and
  captions. Your space's rules for shorts reach the AI as they do today.
- **Where it starts:** New video → **Make shorts from a recording**, and **Make shorts…** on a recording's right-click
  menu in the editor.

- **As built (live 10 December, 82305b2):** as planned, with these differences. The moments are whole lines of the
  transcript (sentences, split at pauses) rather than draggable words: each moment's start and end move a line at a
  time, and a moment can be played from the recording beside the list. A moment isn't checked against retakes; instead
  each short gets Edit my recording's cuts, which remove the retakes inside it. The AI gets the space's rules for
  cutting. Each short also gets its hook as a title for its first 2.5 seconds, and captions, cuts and hook can each be
  switched off before the shorts are made. The AI reads at most 24,000 words (about two and a half hours); a longer
  recording's first part is read and the window says so. Tested: 23 tests over the three layers and 39 deliberate
  faults, all caught (one survivor found a real bug, fixed before release: a pick past the end of what the AI read was
  pulled onto its last lines). Looked at on a local copy: the window, the real job without an AI (it says why), and,
  with the AI's answer stood in, the moments list, playback and three shorts made and opened.

**7b. Follow the speaker.**
- **Finding the person:** the cut-out model that shipped yesterday also says where the person is in each frame. A new
  job runs it about twice a second at its small size and keeps the person's box over time. That is about 40 seconds of
  processor time for a one-minute short, and no new model or licence.
- **Moving the crop:** code turns the boxes into a crop that moves like a camera operator would. It holds still while
  the person stays inside a middle zone, eases across when they leave it, and never jumps faster than a set speed. The
  crop is written as ordinary position keyframes on the clip, so you can see and change them on the timeline.
- **More than one person:** the model keeps the main one. Following whoever is talking is in *Later*.
- **Not only shorts:** the same tracking replaces the fixed person box of graphics over footage, so side panels move
  aside when the speaker moves.
- **As built (live 10 December, f31595c):** as planned for shorts, with these differences. The model's mask gives the
  head, not a box: the person's top edge and the middle of the head below it, and only the one head around the highest
  point, because on the real interview clip a second person leaning in pulled the middle between them. The camera holds
  while the head stays in the middle 40% of what is shown, waits 0.75 s once it leaves, then pans eased over 0.5 to
  1.2 s to where the head settles over the next second; it stops at the recording's edge. It is one option in Make
  shorts, on by default, off with a reason when the server has no cut-out model; a failed tracking job still makes the
  shorts, from the middle, and says why. Graphics over footage still uses its fixed box: not done yet. Tested: 33 new
  tests over the three layers (one with the real model on the interview clip) and 42 deliberate faults, all caught
  (eight needed new tests first). Looked at on a local copy: a 40-second recording with the person stepping across the
  room at 20 s; the real job with the real model took about 40 seconds and the short holds on him, pans after him at
  21.2 s, and holds again.

**7c. Punch-in zooms.**
- **Where they go:** at the beat map's moments (a number, a claim, a list) and on jump cuts.
- **How they look:** the frame pushes in 8–15% around the person's face, then eases back. Four styles: smooth, quick,
  slow push, none.
- **How to change them:** they are ordinary scale keyframes, and one control per short turns them off.
- This also lands in Edit my recording, where the first plan left "zoom on jump cuts" off to start.
- **As built (live 10 December, f8b9137):** as planned. Smooth: every other shot 8% closer after a jump cut, a key
  moment (a number, a list or a comparison found by the beat map's code, held at most 3 seconds, one every 6 seconds)
  eased in to 12% and back. Quick: 10% and 15%, snapped. Slow push: each shot creeps in 1.2% a second, at most 10%.
  The zoom keeps the face where it is on screen (the tracked head's height, or 38% down when nobody was tracked) and
  the picture filling the frame. Shorts get Smooth unless another is picked, before following; Edit my recording's cut
  step has the same choice, None to start; a video clip's right-click menu → Punch-in zooms… changes the style or
  takes them off for the whole recording in one undo step, and shows the current one. Tested: 23 new tests, 31
  deliberate faults (30 caught, five after new tests; the last only skips wasted work); two bits of code no test could
  tell apart were removed. Looked at on a local copy: a short with five jump cuts and "40 percent" said; the shots
  alternate, the number's shot eases in to 12% and back, and the right-click dialog showed the style and took the
  zooms off (that check found the dialog calling a just-made short's zooms "your own": a saved project's fields come
  back in another order; fixed and tested before release).

**7d. Export all.**
- Every short exports in one go through the export queue. Your plan's limits apply, and Producer says how many fit
  before it starts.
- The finish check runs on each export if you ask.
- **As built (live 11 December, cdde0e0):** as planned, on the "shorts are ready" step of Make shorts. Before anything
  starts it says how many fit (`GET /api/usage/export-room`: what is waiting against the plan's queue limit, and the
  month's processing minutes): "Your plan lets this space have 10 … waiting at once, and 2 are waiting now: 8 start now
  and the other 4 as those finish. Keep Producer open until the last one has started." Each short exports with the
  Shorts preset; one refused for room waits in the tab until one of its own finishes; once the month's minutes are used
  the rest are refused by name. With the finish check ticked each export is checked as it finishes, and each short shows
  what was found and a Download button. Building it found a 7a bug: shorts were made with their captions (and a long
  hook's background) under the right-hand button column, because the platforms' clear part of the frame isn't centred;
  and the finish check's only fix moved the captions to where they already were. Both fixed: shorts now fit, and the
  check offers "Make the captions narrower". Tested: 22 new tests, 28 deliberate faults, all caught; looked at on a
  local copy, two shorts exported and checked end to end ("Checked: fine", the files downloaded).

### What Producer already has (and this step reuses)

| Part | Where it lives today |
|---|---|
| Word timings, retakes, pauses and fillers | the transcript, `core/retakes.ts` (step 1) |
| The beat map: numbers, lists, claims | `core/beats.ts` (step 2) |
| Where the person is (one box per recording) | `core/framing.ts` (step 2) |
| A model that finds the person in a frame | `media/matting.ts` (step 6) |
| Captions in the brand's style, platform safe zones | `core/captions.ts`, `core/safeZones.ts` |
| Exporting a range, and at another aspect | `projectForExport` in `core/exporting.ts`, `setAspect` |
| Rules for the space, reaching every AI | `core/spaceRules.ts` (step 4) |

### Cost

- **Picking moments:** text AI. An hour of talk is about 10,000 words, a few cents on the server's AI or the space's
  own key. The price shows before it runs.
- **Following the speaker:** no AI, no fees. About 40 seconds of processor time per minute of short.
- **Zooms, captions, export:** as today.

### Risks

- **The AI picks the wrong moments.** This is the most common complaint about clip tools. Producer shows the reason
  for each pick, lets you change any start or end word, and learns from what you untick through the existing
  corrections-to-rules path.
- **The crop jitters or lags.** The camera rules (a still middle zone, a top speed, easing) are tested with moving test
  clips before any real footage, the way the cut-out was.
- **Wide shots and two people.** A small figure in a wide shot can be missed, as the cut-out's Help already says, and
  with two people the model keeps one. The app says so and offers a fixed centre crop instead.
- **Processor time on a long recording.** Tracking runs only on the moments you ticked, never the whole recording.

### Your decisions

1. **The order of steps 7 to 12:**
   - **Recommended:** as above.
   - **Or:** move 8 (ready to post) first, since it is smaller and fills the *Coming soon* tiles.
2. **Each short as its own project:**
   - **Recommended:** edit each like any video.
   - **Or:** all of them in one project, as named ranges.
3. **Who picks the moments:**
   - **Recommended:** the space's AI, with code checking the edges.
   - **Or:** code only (free, but it can only find sentences with numbers and questions).
4. **Punch-in zooms:**
   - **Recommended:** on by default for shorts, off for Edit my recording.
   - **Or:** off everywhere until turned on.
5. **Following the speaker:**
   - **Recommended:** with the cut-out model already shipped (no new licence).
   - **Or:** a separate face detector, faster but one more model to check and vendor.

### Not in this step

- Following whoever is talking when several people are on screen (needs an active-speaker model; in *Later*).
- Posting the shorts anywhere (step 12) and their titles and thumbnails (step 8).
- Cutaways over the shorts (step 9 adds them to any video, shorts included).
- Shorts from someone else's video (copyright): only the space's own recordings.

## Step 8 in detail: Ready to post

*Written 11 December 2026, after step 7 went live. **Approved by the owner on 11 December with every recommendation**
(“go with your recommendations, without needing intervention from me”).*

### What it is

A finished video, or a short, needs more than the file before it can be posted. For any export, Producer writes what
goes with it and draws its thumbnails:
- **three titles**, because YouTube's A/B test takes up to three titles and thumbnails and keeps the one with the most
  watch time;
- **a description**, with **chapters** for a longer video;
- **hashtags**, and **a caption for each platform**: YouTube, TikTok, Instagram Reels and LinkedIn;
- **three thumbnails** in different designs: you cut out, your brand, and a big headline.

Code checks everything before you see it. Nothing is posted: Producer gives you the words to copy and the files to
download (posting is step 12). It replaces the *Design studio* tile that says *Coming soon*.

### How each part works

**8a. The words to post.**
- **Where:** *Ready to post…* on a finished export (in the export window and on the Exports page) and in the editor's
  Export menu.
- **One question to the space's AI** about the transcript, as Make shorts asks. Its price shows before it runs, and the
  space's rules reach it through a new *Posts* area on the rules page.
- **What comes back:**
  - three titles, each with the line of the video it is built on, so you can see it isn't invented;
  - a description whose first two lines stand on their own, as they show above *more*;
  - chapters, for a video over about three minutes;
  - hashtags;
  - a caption for each platform.
- **Chapters follow YouTube's rules.** The AI names them by line; code puts each at the start of a sentence. The first
  is at 0:00, there are at least three, each is at least 10 seconds long, and they run in order. If they can't meet
  these rules, there are no chapters and Producer says why.
- **Code checks every number.** A number in a title or caption that the video never says is flagged beside it: the
  research found AI picks that miss the point are creators' top complaint. Each platform's limits come from one table:
  - YouTube: a 100-character title and a 5,000-character description;
  - Instagram: a 2,200-character caption and **at most five hashtags** (down from 30 since December 2025);
  - TikTok: its caption length.
- **Kept on the project** with the export it was written for, and editable, with a copy button beside each part.
  Publisher reads it from there in step 12.
- **Your edits teach it.** An edited title counts as a correction (step 4c), so "no emojis in titles" or "never start
  with a question" can become a rule.
- **As built (live 11 December, bc89d3c):** as planned, from the export window (and its list of earlier exports) and
  the Exports page. The words are kept on the export (`exports.post`), not in the project file, so the project stays
  light and Publisher can read them by export. The edit that teaches is "Write them again…" with what should change
  (said twice, it is offered as a rule for the new *Posts* area), rather than every typed edit, which says what changed
  but not why. TikTok is held to 2,200 characters, the limit for posting through other apps such as Publisher (its
  own app takes 4,000); YouTube gets three hashtags (the ones shown above the title). The number check reads numbers
  said in words too ("forty percent", "twenty twenty-six"). Tested: 47 new tests and 38 deliberate faults, all caught;
  looked at on a local copy (the screen, a flag appearing as a title is changed, Instagram's five hashtags, Save). The
  local look found one bug the tests had missed (in the app's development mode the window ignored every answer); fixed,
  with a test.

**8b. Three thumbnails.**
- **The size:** 1280×720 JPG under 2 MB, YouTube's limit. A short gets a 1080×1920 cover too, because Reels and
  TikTok take a cover. YouTube's A/B test doesn't work on Shorts.
- **The frame:** Producer offers six frames from the key moments the beat map found. You pick one, or any frame from
  the player.
- **The thumbnail text:** two to five words from the AI that add to the title instead of repeating it. You can change
  them.
- **Three designs, drawn by fixed code** in the sandboxed browser, as today's branded cover is:
  1. **You, cut out:** you, cut out by the model from step 6 (free), large on one side with an outline, over your brand
     colour, with the thumbnail text beside you.
  2. **Brand:** the frame itself, with your brand's fade, the words and your logo. This is today's branded cover,
     improved.
  3. **Headline:** the words huge over a bold colour, with the cut-out small at the edge.
  - **Optional:** an AI picture behind the cut-out, on the space's own picture key, with its price shown first.
- **Checked at the size people see them.** A thumbnail is often about 170 pixels wide in a list, so code shrinks each
  one to that size and checks four things before showing it:
  - the words are tall enough to read;
  - they stand out from what's behind them (at least the contrast web pages are required to have);
  - they don't cover your face;
  - nothing sits in the bottom-right corner, where YouTube prints the video's length.
  (A lesson from Publisher: "inside the box" checks pass on layouts nobody can read; measure at the real size.)
- **The thumbnail you choose** becomes the export's thumbnail and the share page's poster.
- **As built (live 11 December, 401e789):** as planned, from the export window, its list of earlier exports, the
  Exports page and Ready to post. The thumbnails are kept on the export (`exports.thumbs`), the six frames made once
  per export. The six frames are offered in the window, with a box for any other moment (m:ss) instead of the player.
  The words come from the AI's options in order, skipping any that only repeat the title or say a number the video
  never says; they fall back to the title's words when there is no AI, and the window says so. Each design is drawn as
  four layers (the thumbnail, its words, the person, everything over the picture) so the checks measure each thing
  alone rather than guess it from the colours. A short's 9:16 cover is checked for Instagram's grid instead of
  YouTube's corner: its words inside the middle 3:4, nothing along the bottom where the apps print the view count. The
  model's stray specks are dropped from the cut-out before it is outlined (found on a real recording).

**8c. Shorts, the post kit and the tiles.**
- **Make shorts' last step** offers *Write their posts*: the words and a cover for every short. Its total price shows,
  and it starts unticked.
- **A post kit download:** the video, its thumbnails, its caption file and a text file with the words, in one zip. The
  zip is made in the browser, with no new library: the files are already compressed.
- **The tiles:** Tools → *Design studio* goes live as *Thumbnails*. The scheduling calendar on the Exports page keeps
  *Coming soon* until step 12.
- **As built (live 11 December, 7bb6d20):** as planned, with one change: the post kit is made by the server as it
  downloads (`GET /api/exports/:id/kit`, a small zip writer in `core/zip.ts`), not in the browser. In production the
  video is in cloud storage the browser can't read from another site, and a long video would have to fit in the tab's
  memory. Still no new library. The posts for every short run one short at a time.

### What Producer already has (and this step reuses)

| Part | Where it lives today |
|---|---|
| The transcript in sentences, and the AI picking by line with code checking | `core/shorts.ts` (step 7) |
| The key moments: numbers, lists, comparisons | `core/beats.ts` (step 2) |
| The speaker cut out, free, on the server | `media/matting.ts` (step 6) |
| A cover drawn by code in the brand's fonts, logo and colours | `render/cover.ts`, `media/drawing.ts` |
| An export's thumbnail and the share page's poster | `render/export.ts`, `routes/share.ts` |
| Measuring text and the platforms' safe zones | `core/finishCheck.ts`, `core/safeZones.ts` |
| Rules per area, and corrections that become rules | `core/spaceRules.ts`, `core/spaceCorrections.ts` (step 4) |
| AI pictures on the space's own key | `ai/generate/images.ts` |

### Cost

- **The words:** text AI. A 10-minute video is about 1,500 words: a cent or two on the server's AI or the space's own
  key. The price shows before it runs.
- **Thumbnails:** free. The cut-out takes a few seconds of the server's processor per frame.
- **The optional AI picture:** the space's picture key, priced first.

### Risks

- **Titles that promise what the video doesn't say.** Each title shows the line it is built on, and code flags any
  number that isn't said. Nothing is used until you pick it.
- **Thumbnails that all look alike.** There are three different designs in the brand's own fonts and colours, with
  editable words. Picking the same design every time can become a rule.
- **Ragged cut-out edges on a busy background.** The outline hides small errors, and you see the thumbnail before
  using it. The brand design needs no cut-out.
- **Platforms change their rules.** Instagram cut hashtags from 30 to 5 in December 2025. The limits live in one table,
  so a change is one line.
- **Search traffic.** YouTube says a *title* test can get a video looked at again for search. Help says so, and
  suggests testing thumbnails only on a video that gets much of its traffic from search.

### Your decisions

1. **Where it lives:**
   - **Recommended:** on each export, kept on the project, because the words belong to what was exported.
   - **Or:** a separate *Design studio* page.
2. **Captions for which platforms:**
   - **Recommended:** YouTube, TikTok, Instagram Reels and LinkedIn.
   - **Or:** also X and Facebook.
3. **Thumbnails:**
   - **Recommended:** three designs drawn by code, plus an optional AI background priced first.
   - **Or:** AI-drawn thumbnails only. Each picture costs money, and the AI controls the text less reliably.
4. **Chapters:**
   - **Recommended:** the AI names them, and code places them at sentence starts and keeps YouTube's rules.
   - **Or:** code only, from changes of topic. It's free, but the names are rougher.
5. **Posts for shorts:**
   - **Recommended:** offered at the end of Make shorts with its price, unticked.
   - **Or:** ticked, so each short is ready to post as soon as it's made.

### Not in this step

- Posting, scheduling and uploading thumbnails to YouTube (step 12, through Publisher).
- The words in other languages (step 11).
- Reading the A/B test's results back from YouTube.
- AI-made pictures of a real person's face: the cut-out is always the person's own footage.

## Step 9 in detail: Cutaways

Planned on 11 December, after step 8; built with my recommendations, as you asked ("proceed through step 12 without
needing intervention from me").

### What it is

While you keep talking, the picture cuts away for a few seconds to footage of what you are talking about, then back to
you: a cutaway, or B-roll. Producer picks the moments, finds the footage, shows you why it chose each one and what it
passed over, and lets you swap any of them in one click.

### How each part works

**9a. Cutaways from free stock.** Graphics over footage (step 2) already reads the transcript and picks the moments for
a graphic. It will also pick moments that are better *shown* than said: a place, an object, an action ("the harbour at
dawn", "typing on a laptop"), never a number or a list (those stay graphics). The same one question to your space's AI
picks both, so a cutaway and a graphic never land on top of each other, and cutaways are kept apart (at most one in
about 30 seconds, none in the first 5 seconds, 3 to 6 seconds each).
- Each cutaway is a new kind of moment in the same list, with its search words and why it was chosen. It is offered
  switched on; you can switch it off, change the search words, or turn it into a graphic.
- Step 2 of the window finds the footage: Producer's free stock search (Pexels and Pixabay when the server has their
  keys, Openverse and Wikimedia Commons always), and your AI looks at each result before it is used, as it does for
  Producer's scenes today. Each cutaway shows the clip it chose, its credit, and what it passed over and why; **Another**
  tries the next result, **Search for…** takes your own words.
- Applied, a cutaway is a silent full-screen clip on its own track over the footage, your voice going on underneath
  (the way a website already goes over the footage), trimmed to the moment, with a short fade at each end. Captions stay
  on top.
- Price: finding footage asks your AI to look at up to six small pictures for each cutaway, said before it starts.

*As built (live 11 December, 5981da5):* a moment's Edit has **A cutaway (footage)** with its search words, and the
graphics AI suggests cutaways in the same answer as the graphics (none in the first 5 s, 30 s apart, two to six plain
words of what is literally in the shot). On the stills, **Find it now** searches the free stock libraries, the space's AI
looking at each result, and shows the clip it chose, who made it and its licence, and what it passed over; **Another**
skips the ones already used (the one it replaces goes to the trash). When no clip shows it, a photo, pushed in on
slowly. Cutaways not looked at are found when the graphics go on; one nothing shows stops with the reason. The footage
lies over the whole screen, filling it, silent, fading in and out, 3–6 s; it is never kept in the graphics library.
Found on the local look and fixed before release: a Commons credit carried the author's web address in brackets, and the
Done message called footage "shapes and text".

**9b. Your library and AI clips.** Each cutaway gets a choice of where its footage comes from:
- **Stock** (free, the default).
- **Your library**: the media library's clips, the ones whose descriptions best match the search words first.
- **An AI clip**: made from the search words by your space's video model (Gemini or Wan on fal.ai), in the video's
  shape, the price shown before it is made (fal's price per second; for Gemini, that it is on your space's Google key).

*How 9b is built (decided 11 December, no question for the owner):* the cutaway graphic keeps the source the person
chose (`source`, stock when absent), and footage is used only while its search words and source are the graphic's. The
same job (`media.cutaway`) takes the source. **Your library** ranks the media library's made clips by the plain words
their titles and prompts share with the search, best first, skipping the ones already used (Another); with no clip
sharing a word it says so and suggests stock or an AI clip, rather than putting an unrelated clip on. **An AI clip** is
made from the search words (a shot of them, no words on screen, nobody talking to the camera) at the cutaway's length
and the video's shape, by the space's own video model; the source choice shows its price before anything is made (fal's
price a second times the seconds; for Gemini, that it is billed to the space's Google key), and it is counted on Usage
like every AI clip. The choice is offered only for what the space has: the library when it has made clips, an AI clip
when the space has a video model.

*As built (live 11 December, 7e8c735):* on the stills, beside a cutaway, **Where the footage comes from**: Stock (free),
Your media library, An AI clip, each offered only when the space has it (the library once it has made clips; an AI clip
when the space has a video model). Choosing An AI clip says its price before anything is made (about $0.40 for 5 s on a
fal.ai Wan at $0.08 a second; on Gemini, billed to the space's Google key) and Make it now makes it; otherwise it is made
when the graphics go on. The library clip is the made one whose title and description share the most plain words with
the search; with none sharing a word, the window says so and suggests stock or an AI clip. Footage found for another
source no longer counts once the source changes.

**9c. Everywhere it makes sense.** Edit my recording's last step and the shorts window offer cutaways (off by default
in Edit my recording; a short gets the cutaways that fall inside it when it is made from an edited recording). What's
new, help text and the server-status doc.

*As built (live 11 December, 4a9e620; step 9 complete):* Edit my recording's last step has **With cutaways** beside Add
graphics next, unticked to start; unticked, the AI's cutaways are listed switched off in the graphics window (one click
each to turn on), ticked they are on as the AI suggested. **Make shorts from this recording…** on a clip's menu takes
the edit's cutaways over that recording with it, and each short keeps the ones inside its moment, over the same words
(also after the pauses are cut), silent, under the captions and the hook, cut at the short's end and left out when less
than 1.5 seconds would be left; a tick in the window (on to start, shown only when there are cutaways) leaves them out.

### What Producer already has (and this step reuses)

The beat map and its one AI call (step 2), spacing and placing (`placeBeats`), silent full-screen clips over footage
(the website graphic), the stock search with the AI's look and the record of what it passed over (Producer's scenes),
the media library's clips, and AI clips with their prices.

### Cost

Stock is free. The AI's look at the results is a handful of small questions with a picture per cutaway. Library clips
are free. AI clips cost what they cost today, shown first.

### Risks

- **Off-topic footage** (the main complaint about other apps' B-roll): the AI's look at each result, the reason shown
  beside each, and one-click swapping.
- **Stock licences**: only the libraries Producer already uses, each clip's credit kept on it.
- **Too many cutaways**: the spacing rule, and each one can be switched off before anything is fetched.

### My decisions (as recommended)

- Cutaways live in the same window as graphics, not a separate one, so the two never collide.
- Stock first and free; AI clips only when picked, priced first.
- Offered on in the graphics window, off by default in Edit my recording.

### Not in this step

- Cutaways that replace the sound as well (a music bed under B-roll is already possible by hand).
- Searching your own uploads by what is in them (they have no descriptions yet).

## Step 10 in detail: Record in Producer

Planned on 11 December, after step 9; built with my recommendations, as you asked ("proceed through step 12 without
needing intervention from me").

### What it is

Record yourself without leaving Producer: your camera, your screen, or your screen with your camera in a corner, with a
teleprompter reading your script just under the camera, so you look at the lens while you read. Stop, watch it back,
and either record again or go straight into Edit my recording (the cut, the sound, the look, captions), as if you had
uploaded the file.

### How each part works

**10a. The recorder.** New video → Edit my recording gets a third choice beside Choose a video and From library:
**Record now**. It asks the browser for the camera and microphone (or the screen), shows the picture and a sound meter,
and lets you pick the camera and microphone. Three kinds: camera; screen (with the microphone); screen with your camera in
a round corner bubble (drawn together into one picture as it records, so the file is one video). A 3-2-1 count, then
Record; Pause and Stop; a clock with the time recorded. After Stop: play it back, **Record again**, or **Use this
recording**, which uploads it as an ordinary file and opens Edit my recording on it. Recordings are kept in the browser
in pieces as they are made (IndexedDB), so a closed tab or a crash doesn't lose them: the next Record now offers what
was left. At most 60 minutes.

**10b. The teleprompter.** Your script in large type at the top of the window, under the camera, scrolling at a pace you
set (words a minute, 140 to start; faster and slower while recording), Space to pause it, a mirror switch for
prompter glass, and the text size. The script is typed or pasted, or **Write it for me**: a topic and a length and the
space's AI writes something to say in your words (its price shown first, the space's rules for scripts followed). The
script stays with the recording, so the cut can prefer the take that follows it.

**10c. The desktop app: screen recordings that zoom to where you were.** On the desktop app the screen choice lists your
screens and windows (the browser picks for itself on the website), and while recording the app notes where your mouse is
and where you click. After Stop, **Zoom to where I was working** (ticked for screen recordings) adds smooth zooms to the
spots you clicked and pointed at, held while you work there and easing out between, made as ordinary keyframes you can
change. Released as desktop 0.9.1 by the release workflow, which installs and starts it on CI (never on this machine).

*As built, 10a and 10b (live 11 December, a8dc801):* New video → Edit my recording → **Record now**. Camera, Screen (with the
microphone) or Screen and camera (the camera cropped square into a ringed circle in the bottom-right corner, drawn into
the same picture by a timer in a worker so it keeps drawing while Producer is behind other windows). The camera turns on
by itself; the screen needs a click, as browsers require. Camera and microphone choices, a sound meter, 3-2-1, Pause and
Stop, a clock; at 60 minutes it stops by itself. A piece a second goes into the browser's storage, so after a closed
tab or a crash the next Record now offers "A recording from … wasn't finished", Use it or Throw it away. Record again
throws the take away; Use this recording uploads it like a file (WebM from Chrome and Edge, MP4 from Safari; the server
reads both) and Edit my recording starts. The teleprompter shows the script at the top of the picture, the word being
read in yellow, scrolling at a set pace (140 words a minute to start, 80 to 220; − and +, or ↑ and ↓ while recording;
Space holds it; text size; Mirror for prompter glass). The script stays in the browser for next time. **Write it for me**:
a topic, a length (30 seconds to 10 minutes) and an optional note; the price is on the button ("Write it (roughly
$0.01)"); one answer from the space's AI following its writing rules, tidied to only the words to say. Not done from the
plan: the script is not yet kept with the recording for the cut to prefer the take that follows it (the cut still picks
the best take by itself); left for later.

*As built, 10c (website part live 11 December, 41e15ba; desktop 0.9.1 released at 3:50 pm):* In the desktop app, Choose what to
share opens Producer's own chooser: a small picture of each screen and window (Producer's own windows left out), the
screens first. The chosen one is what the page records; nothing else can be picked by a page. For a whole **Screen**,
Producer asks the app where the mouse is ten times a second while recording (by the recording's own seconds, not while
paused). After Stop, **Zoom to where I was working** (ticked, with the number of places) passes them on; when Edit my
recording opens on the recording, the zooms go on as one edit named for it: 1.8× zoom, eased in 0.6 s before, held,
eased out 0.8 s after, a pan instead of out-and-in between places less than 2.5 s apart, a place only where the mouse
stayed within a small circle for 0.8 s and the place (with close rests joined) lasted 1.2 s. Keyframes by the
recording's own time, so the cut keeps them on the right moments. Not as planned: zooms follow where the mouse rests,
not clicks (Electron can't see clicks outside its window without a native module); a window or Screen and camera (a zoom
would cut the camera bubble off) records without them. The camera is now allowed in the desktop app, with the Mac
camera entitlement and wording. 0.9.1's release notes are in docs/releases/v0.9.1.md.

### What Producer already has (and this step reuses)

Uploads and Edit my recording (step 1), the microphone permission flow (dictation), the script writer and the space's
rules, punch-in zooms (step 7c, the same easing), and the desktop release workflow.

### Cost

Recording is free. Write it for me is one AI answer, priced before it runs.

### Risks

- **Browsers differ**: Chrome and Edge record WebM; Safari records MP4. The server already converts both. A browser with no
  recorder says so and offers an upload.
- **Long recordings in memory**: kept in pieces in the browser's storage, and the upload is the existing resumable one.
- **The screen picker on the desktop** needs the app's own chooser (Windows has no system one for Electron).

### My decisions (as recommended)

- One window for all three kinds, not three tools.
- The teleprompter scrolls at a set pace (it doesn't follow your voice: voice-following is unreliable across browsers).
- The camera bubble is drawn into the picture as it records (one file to edit), not recorded as a second file.
- Zoom to where I was working only on the desktop app, where the app can see the mouse.

### Not in this step

- Remote guests (recording two people in different places).
- Recording sound only (Voice Studio already records the voice).
- Eye-contact correction (the teleprompter under the camera is the fix for its cause).

## Step 11 in detail: Other languages

Planned on 11 December, after step 10; built with my recommendations, as you asked ("proceed through step 12 without
needing intervention from me").

### What it is

One video, several languages: captions translated into the languages you pick, recordings in languages other than
English transcribed and edited like English ones, and the video dubbed: your words spoken in another language over the
picture, with that language's captions.

### How each part works

**11a. Captions in other languages.** On the Captions tab, **Add a language…**: tick up to five languages and the
space's AI translates the caption lines, a batch at a time, keeping each line's timing. Code checks every line came back
(none dropped or merged) and that it fits the caption's width, splitting a long one across the same time. Each language
is its own caption track (caption tracks with a language each already exist), shown instead of the first when picked;
the export burns in the one showing, and each language downloads as its own SRT or VTT. The post kit (step 8) includes
every language's captions. The price is shown first.

*As built, 11a (live 11 December, c42a8c9):* the button is **Translate…** beside Manual, Import and Track on the Captions
tab (for the track being looked at). Up to five languages from a list of 34 (the ones the project already has left
out); the price on the button. One `ai.captions.translate` job per language, one after the other: 40 lines a question,
each with its id; code keeps only the lines asked for, once each, with words, and asks once more for the ones missing;
a line still missing keeps its own words and the message says how many. The new track is named "Captions · Spanish",
styled like the source, the same times, a long line split into pieces of about two caption lines over its own time
(by length; scripts with no spaces split evenly). Each language is one Undo; the last one made is shown. If one
language fails it stops there and says why; the ones done stay. Every export (unless captions are left out) keeps a
caption file per language, and the post kit adds them as "My video.es.srt". The space's writing rules apply.

**11b. The server hears other languages.** Production transcribes with Whisper's English-only model, which hears every
language as English. The server gets the multilingual model as well: a recording is first checked for its language
(Whisper's own detection, a few seconds), English goes on to the English model (the best for English), anything else to
the multilingual one. The person can also say the language when they start. The cut, captions, shorts, graphics and post
words then work from that language's transcript, and the AI's questions say which language it is.

*As built, 11b (live 11 December, a7faf56):* the server image has a second Whisper model, `ggml-small-q5_1.bin`
(multilingual, 190 MB, 5-bit), beside the English `ggml-small.en.bin`. A language asked for that isn't English goes
to it; none asked for, whisper.cpp's own language check runs on the first 30 seconds, English then goes to the English
model and anything else to the multilingual one (a language it can't tell is worked out by the multilingual model as
it goes). The language picker now offers about 100 languages and names both models. Shorts and Ready to post tell the
AI the recording's language and to write in it; the cut and graphics follow the transcript's own words. Not checked
against a real recording in another language before release (this computer has no Whisper); the release is checked
on the live site.

**11c. Dubbing.** From a translated caption track, **Dub into …**: each caption line spoken by a voice from the space's
own Gemini key (Gemini's speech voices speak many languages), fitted into the line's time (sped up a little when it runs
long), on its own audio track named for the language, with the recording's own voice turned down under it. The music and
sound effects stay. The price is shown first; a space with no Gemini key is told so, and the desktop app's Voice Studio
dubbing (with cloned voices) stays for those who want their own voice.

*As built, 11c (live 11 December, ed77592):* **Dub…** sits beside Translate… on the Captions tab, offered on a caption
track in a language the recordings don't speak. Twelve of Gemini's 30 prebuilt voices are offered, each with Google's
one-word description. Each line is spoken by `gemini-3.8-flash-tts` (then Flash-Lite, if a key can't use it) on the
space's Gemini key. A line longer than its caption is sped up at most 15%, then runs on, and the result says how many did.
Every line is mixed into one sound file at its caption's time and put on a "Dub · <Language>" track. Tracks with
someone speaking duck 20 dB under it, an earlier dub is muted (one language heard at a time), and the language's
captions show, all in one edit. The price on the button is words → seconds → Google's audio tokens, at $9 a million
until 31 December and $18 from 1 January (built in). Not on the Usage page yet. Not checked against a real Gemini key
before release (the request shape is from Google's speech guide, read 11 December).

### What Producer already has (and this step reuses)

Caption tracks with a language each, SRT/VTT import and export, the transcription job and its language setting, the
space's AI and its rules, the space's Gemini key (clips, music), mixing and ducking, the post kit.

### Cost

Translation is one small AI answer per language per few minutes of captions. Dubbing costs what Gemini charges for the
spoken words, shown first. The multilingual model makes the server's image about 200 MB larger; English recordings
are not slower.

### Risks

- **Translations that read long**: checked by code against the caption width, and split across the line's time.
- **Speech that runs past its line** (other languages often take more words): sped up to 1.15× at most, then allowed to
  run into the pause after; the dub's track shows where it overlaps.
- **Wrong language detected** on a short or noisy recording: the person can say the language, and the transcript names
  the language it heard.

### My decisions (as recommended)

- Two Whisper models on the server (English stays on the English one), not one multilingual model for everything.
- Dubbing with Gemini voices on the space's own key on the website; cloned-voice dubbing stays on the desktop.
- No lip sync: no model good enough runs on our servers or the space's keys today, and a dub with captions is the
  common way.

### Not in this step

- Lip sync.
- Translating the words on screen in graphics and drawings (the captions and the voice only).

## Step 12 in detail: Publish through Publisher

Planned on 11 December, after step 11's plan; built with my recommendations, as you asked.

### What it is

A finished video or short goes from Producer to Publisher with its words, and Publisher posts it to the social networks
it is already connected to, at the times it already uses. Producer doesn't build its own connection to each platform.

### How each part works

**12a. Publisher takes a video in.** A new endpoint on Publisher's API, `POST /api/v1/social-posts` (a workspace API
token with write scope, the same tokens Publisher already has under Settings → API tokens): the text, a caption for each
platform, and a download link for the video and its thumbnail. Publisher fetches the video itself, only from Producer's
own address (no other address is fetched), up to Publisher's video size limit, keeps it in its storage, and makes a
social post that **waits for a person's approval in Publisher**, whatever the workspace's approval setting is. It
answers with the post's link. A repeat send of the same export makes no second post.

**12b. Producer sends it.** Settings → **Publisher**: Publisher's address (myspublisher.app to start) and a workspace API
token, kept encrypted like AI keys, with **Check** to see it works. Then **Send to Publisher** on a finished export, in
Ready to post (its words go with it: the text and each platform's caption) and on shorts (**Send all**). Producer makes a
download link that lasts an hour for Publisher to fetch, runs the send as a job, and shows the result with **Open in
Publisher**. Each send is written on the export, so it's shown as sent and isn't sent twice by mistake.

### What already exists

Publisher: social posts with video from its storage, approvals, posting slots, 15 networks through Zernio, workspace
API tokens. Producer: exports, Ready to post's words for each platform (step 8), the post kit, shorts (step 7),
encrypted keys, jobs, and signed media links.

### Cost

None of ours: no AI. Publisher's posting is what it already is.

### Risks

- **A large video and a slow fetch**: Publisher fetches in the background and the post shows its media as it arrives;
  a fetch that fails says so on both sides.
- **A token in the wrong hands**: write scope only makes drafts that wait for approval; nothing is posted without a
  person in Publisher.

### My decisions (as recommended)

- Posts wait for approval in Publisher every time; Producer never posts by itself.
- Publisher fetches the video from Producer, only from Producer's address, not sent through the browser.
- The connection is per space, with the space's own Publisher token; no shared account.

### Not in this step

- Posting from Producer straight to each network.
- Reading the posts' results back into Producer (Publisher's Measure has them).

*As built, 12a (Publisher, live 11 December, MeYouSocial 53c6893):* `POST /api/v1/social-posts` with a write token.
Publisher fetches the video itself, only from Producer's address (https; `PRODUCER_ORIGINS` adds another), with no
redirects, a 4-minute limit and the 60 MB every other video upload in Publisher has. It keeps the video in Media and makes
a post to every connected account, with Producer's caption for each network (Instagram's also serves Facebook and
Threads). The post always waits on Approvals, whatever the workspace's approval setting, marked "Producer Studio".
`SocialPost.externalId` (unique per workspace) makes a second send of the same export answer with the post already made.
`GET` with a write token is Producer's Check: the workspace's name and its connected accounts.

*As built, 12b (Producer, live 11 December, 1bc6b9c):* Settings → **Publisher** (owners; web edition only): Publisher's
address and a write token, sealed like AI keys and never shown again, with **Check**. **Send to Publisher** in Ready to
post sends the export's first title, its description with the hashtags it lacks, and each platform's caption, as a job;
the button then reads **Open in Publisher**. **Send all to Publisher** at the end of Make shorts (after Export all with
Write their posts) sends each short that has its words, one after another. Publisher fetches the video through a link
this server signs for an hour, served here rather than redirected to storage, 30 fetches an hour. Changes from the plan:
no thumbnail goes with the post (Publisher's post has the video only); the limit is Publisher's 60 MB, and a larger
export says to export it smaller; the desktop edition can't send, since Publisher can't reach a video on someone's
computer. Connecting and disconnecting are on the space's Audit tab. The contract is in
`docs/integrations/publisher.md`. Not tried end to end between the two live apps before release: that needs a write
token, which only you can make.

## Step 13 in detail: Let an agent drive Producer

*Approved on 12 December ("go with your recommendations, without needing intervention from me"). It was first on the
"Later, if asked" list.*

### What it is

You connect Claude, ChatGPT or any other AI app that speaks MCP (the Model Context Protocol) to one of your Producer
spaces. Then you can ask it things like "find the three best moments in Tuesday's recording, make them shorts, export
them and write the posts". It does the work in Producer, and you see every change in the editor as it is saved.

Descript, OpusClip (27 tools) and DaVinci Resolve 21.1 all shipped this in 2026.

### How each part works

**13a. The connection, reading and editing.**
- **The address:** `https://producerstudio.app/api/mcp`. One endpoint, for both the MCP version of 28 July 2026 (no
  handshake, no session) and the older ones that apps still use.
- **The key:** Settings → Agents makes a key for one space. It acts as the person who made it, and stops working when
  they leave the space, lose the role it needs or are disabled. A key is **read only** or **read and edit**. It is shown
  once, kept only as a hash, and listed with its last use and a Remove button. Owners see every key in the space.
- **Reading:** the space's projects, a project's timeline, the recordings in the library, and what is said in one, as
  numbered lines.
- **Editing:** the 24 editing tools the editor's own assistant uses (split, trim, move, text, captions, silences, filler
  words, cutting by transcript, effects, keyframes, voiceover), each now naming its project. Each change is one saved
  version, named after the key, so version history can undo it. If you are editing at the same moment, the change is
  made again on your latest version, never over it.

**13a as built** (live 12 December, f619b4a): as planned. The editing tools are the editor assistant's own, so a tool
added there is offered to agents too; with the reading ones, making a project, adding media and transcribing there are
32. A transcript or voiceover that takes longer than 25 seconds answers with a job to ask about. Changes by an agent are
named after its key, and the version before its first one is kept. Claude Code connected with the 2026-07-28 protocol.
`docs/integrations/agents.md` in the code has the details.

**13b. Shorts, exports and posts.**
- **Shorts:** the agent picks moments from the numbered lines; Producer's own code checks them (whole sentences, 15 to
  75 seconds, no overlaps) and makes each a 9:16 project, as Make shorts does.
- **Exports:** start one, see how it is going, get a share link.
- **Words to post:** the agent writes titles, a description, chapters and captions; the same checks as Ready to post
  apply (chapter times come from the transcript, the platforms' limits hold).
- **Send to Publisher:** if the space is connected. It still waits for approval there.

**13b as built** (live 12 December, b5c215a): as planned, with two additions. Words a person has edited are not written
over unless the agent is told to, and the tools that reach outside Producer (a share link, Send to Publisher) are marked
so an AI app can ask first. A share link is the export's one link: asking twice gives the same one.

**13c. Signing in instead of pasting a key.** ChatGPT connects only by signing in, and it is easier in Claude too. Producer gets
a sign-in page for apps ("Claude wants to read and edit the space LSI Media"), following the MCP authorization rules:
OAuth 2.1 with PKCE, tokens bound to this server, short-lived and renewed. The connection appears in Settings → Agents
beside the keys and is removed the same way.

**13c as built** (live 12 December, c481270): as planned, for Claude, ChatGPT, Claude Code and any app that registers
itself. The person picks the space and the access on Producer's page, not the app. Tokens last an hour; a renewal used
twice ends the connection; 90 days unused signs it out. Claude Code signed in to a local copy; Claude and ChatGPT against
the live site are for the owner to try. **Step 13 is complete.**

### What Producer already has (and this step reuses)

- The editing tools, with their checked inputs, written so that any AI can call them.
- Version history, live updates to an open editor, and every save checked against the latest version.
- The checks on shorts and on words to post; exports; share links; Send to Publisher.

### Cost

None of ours, and none on the space's AI key: **no tool calls the space's AI.** The agent is the AI, paid for by the
person's own Claude or ChatGPT plan. Transcribing, voiceovers in Producer's built-in voices and exporting use the server
and count towards the space's limits as they do today.

### Risks

- **A leaked key.** It reaches one space, with one person's rights, and never the account, its people, its AI keys or
  its billing. It can be removed at once, is kept only as a hash, and is never accepted in an address.
- **An agent following instructions hidden in a transcript or a project name.** There is no delete-project,
  delete-media, invite or settings tool to misuse. Edits can be undone from version history, and posts wait for approval.
- **Too many calls.** Each key has a limit per minute.

### My decisions (as recommended)

1. A key is for one space, not for everything the person can reach.
2. Nothing an agent does can spend the space's AI money.
3. Nothing an agent does deletes a project or media.
4. Keys first, sign-in second: a key already works in every Claude app.
5. Website only. The desktop app has Claude Code built in for this.

### Not in this step

- Uploading a recording through the agent (the files are too big for a chat; use the library).
- AI clips, drawn scenes and AI pictures, because they cost money.
- Listing Producer in Claude's or ChatGPT's directories.
