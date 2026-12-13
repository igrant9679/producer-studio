# The next roadmap, steps 14 to 19: edits you can trust, then more done for you

*Written 12 December 2026, the day step 13 went live. Status: **approved the same day, with every
recommendation. Step 15 is live (571f1a1), and step 14 (bc14368).** Steps 7 to 13 are in [next-roadmap.md](next-roadmap.md).*

## The short version

Producer now has the features. What it doesn't have is proof that they work well on real recordings. So the first step
makes the cuts reliable and measures them. The next steps save repeated work, handle conversations, and close the loop
from posting back to picking.

| Step | What you get | Size | Cost to run |
|---|---|---|---|
| **14. Cuts you can trust** | No clipped words: every cut is placed by listening to the sound, then checked afterwards. Measured on real recordings. | medium | none (the server's own speech model) |
| **15. Recipes** | Save how you like a video edited, then run it on one recording or twenty. Replaces the *Batch edit* "Coming soon" tile. | medium | as today, with one price shown for the whole batch |
| **16. Conversations** | Podcasts and interviews: Producer knows who is speaking, shows that person, and can cut between cameras. | large | none (runs on the server) |
| **17. Find it in your footage** | Search your library for what is *in* a shot ("whiteboard", "me outdoors") or what was said. Cutaways use your own footage first. | medium | none (runs on the server) |
| **18. Review and approve** | Someone opens a link, leaves notes at a moment, and presses Approve or Ask for changes. | small to medium | none |
| **19. Learn from results** | How each posted video did, beside the video, and those results used when picking the next shorts. | medium | cents of text AI, as today |

## What I found

### In Producer

- **Most cuts aren't checked against the sound.** Edit my recording, Make shorts and transcript edits cut at the times
  the speech model gives for each word, and those times are known to drift. Pauses get 0.12 seconds of room on each side;
  filler words get none. If a time is off, the word beside the cut loses a letter, and nothing in Producer would notice.
  The editor's **Remove pauses** is the exception: it uses the silence Producer measures in every upload. So the
  measurement is already there, and most cuts don't use it.
- **Nothing has been measured on real speech.** The tests use stand-ins for the speech model and the AI. The write-up's
  list of things waiting on you has grown to more than twenty, most of them "try this and tell me". That is too much to
  ask, and step 14 replaces part of it with measurement.
- **Conversations are treated as one person.** Speaker names exist on a transcript, but someone has to add them.
- **Share links take comments, but nobody can approve.**
- **Publisher already stores the results.** It keeps views, likes, comments, shares and saves for each post. Producer
  never sees them.

### In the market

- **OpusClip 4.0** (2 November) edits raw footage from start to finish, saves settings as Recipes, and works from
  inside Claude and ChatGPT. Producer has the first and the last; it doesn't have Recipes.
- **Descript** (6 November and 7 December) added reusable skills, AI-made brand layouts, an editable "centre the active
  speaker", and search by what is in the picture. That search is for its Enterprise customers only.
- **What goes wrong for creators.** One podcaster who replaced his editor with AI wrote up the results. The pause
  trimmer cut the end off a word, so "Max" played as "Mac". Stitched highlights had no thread. B-roll was too literal.
  The rough cut and the titles worked well. It is one person's account, but the first fault is exactly the one Producer
  is open to.
- **Time is still the complaint.** In a Zoom survey of about 90 small companies, over half said video takes too long to
  record or edit. It is a small sample from a company selling a video tool.

**What I couldn't check:** Riverside's release pages would not open, and I found nothing dated from Submagic or Captions
for November or December. Their rows in the last roadmap still stand, from 10 December.

## Why this order

- **14 first.** Shorts, recipes, conversations and agents all sit on the same cuts. A recipe run on twenty recordings
  repeats a bad cut twenty times.
- **15 next.** It saves the most time for the least work, because the parts already exist.
- **16 is the largest gap left** for podcasts and interviews, and it needs 14's timing.
- **17 and 18** are useful by themselves and can swap places.
- **19 last.** It needs videos posted for a few weeks before there is anything to learn from.

## Step 14 in detail: Cuts you can trust

### What it is

You run Edit my recording, Make shorts, or ask Claude to cut something. No word comes out clipped, and if Producer isn't
sure about a join, it tells you which one.

### How each part works

**14a. Measure it.**
- A set of about ten real recordings: public-domain interviews (NASA and other US government footage), plus two or three
  of yours with stumbles in them.
- Two measures, both made by code. After cutting, the speech model listens to the result, and any word that comes back
  wrong or missing beside a cut counts as clipped. And the sound level at each join shows whether the cut landed in a
  quiet spot.
- The numbers before and after go in the write-up. If today's cuts turn out to be fine, 14b gets smaller.

**14b. Cut where it's quiet.**
- After a recording is transcribed, each word's start and end is moved to where the voice really starts and stops.
- This builds on the silence and loudness Producer already measures for every upload, made finer near each cut.
- A cut goes in the quietest point of the gap. If there is no quiet point, the cut isn't made, and the list says why.
- It applies everywhere cuts are made: pauses, fillers, repeated lines, shorts, transcript edits and agents.
- Projects you already have stay exactly as they are.

**14c. Check the joins.**
- The finish check listens to the finished video and lists any join that sounds clipped, with the word and the time.
- **Fix** gives that join more room. **Play** lets you hear it first.
- Agents get the same list, so Claude can fix a bad join before telling you it is done.

### Cost and risks

- **Cost:** no AI money. Listening to a finished video takes extra server time, so it runs when you press Check, or
  after an agent's edit, not on every export.
- **Noisy recordings** may have no quiet point. Producer then leaves the pause in.
- **The measure isn't a person's ear.** It can miss a join that is complete but sounds abrupt. Your two or three
  recordings matter for that reason.

### Not in this step

- Better transcription of names and jargon.
- Choosing better moments for shorts (step 19).

### As built (12 December 2026)

- **The bench:** twelve public-domain recordings, the first 100 seconds of each, cut the old way and the new way. None from
  the owner yet.

| | Before | Now |
|---|---|---|
| Pauses found, of 123 counted from the sound | 31 | 96 |
| Cut edges that went into a sound | 49 of 92 | 14 of 204 |
| Cuts with a word heard wrong or missing beside them | 11 of 46 | 3 of 112 |

- All three words still damaged are in one radio recording where the same call is repeated, which the speech model tends
  to write once.
- **14b differs from the plan in one way.** Moving each word's edges to the nearest quiet wasn't enough: the speech model's
  times can be more than half a second off. The words are now fitted to the sound of the whole recording, in order.
- **14c differs too.** The plan was to trust what the speech model hears in the finished video. It fills a clipped word in
  from the sentence around it: of 51 words clipped on purpose, it misheard 9. The sound level at the cut gave away 39. So the
  check uses the sound first, and what was heard second.
- **Words run together** have no quiet point. A filler like that is listed but left in.
- **Left out:** most "um"s are never written down by the speech model. A hint to it brought 4 back in one recording of
  three, and changed a real word there, so it isn't used.

## Step 15 in detail: Recipes

### What it is

You edit one recording the way you like it and press **Save as a recipe**. After that, one press does the same edit to
another recording, or to twenty.

### What a recipe keeps

- **The cut:** repeated lines, false starts, pauses and filler words, each on or off, and the zooms at the cuts.
- **The voice polish**, the **look**, and the **captions** with their style and place.
- **Graphics**, and **cutaways** from free stock footage.
- **Shorts:** how many, or none.
- **The words to post**, written when the videos are exported.

You can change any of these when you save it, and later.

### How each part works

**15a. Save and run.**
- Save as a recipe is at the end of Clean up this recording, and in the editor for any edited recording. What you did is
  filled in for you.
- Run it from the library: tick one recording or several, pick the recipe, and see one price for all of them first.
- Each recording is a job on the server, so you can close the tab. Each becomes a new project. The recording itself and
  your other projects are not touched.
- A list shows how each one went, with what was done and what needs a look. Nothing is exported until you press Export.
- If one recording fails, the others go on.

**15b. Agents.** Claude can list your recipes, run one on recordings you name, and tell you what it made. It is told the
price first, and it can't change a recipe.

### Cost and risks

- **Cost:** the same AI calls the edit makes by hand: which take to keep, the graphics, where the person is in the frame, the
  shorts, and about two looks for each cutaway at whether the footage shows the right thing. The price is worked out from
  each recording's length and shown before you start. Pauses, fillers, voice, look and captions use no paid AI. (Corrected on
  13 December: the plan first said at most three calls, and that stock footage used none.)
- **No one checks each cut as it is made.** The recipe uses the cuts Producer would tick for you. Anything it is less sure
  of is left in and said in the list.
- **Pictures an AI draws** are left out, because you approve each one's price and still by hand. Ones already in your
  graphics library are used.

### Not in this step

- Sharing recipes between spaces.
- Running a recipe by itself when a file is uploaded.

### As built (13 December 2026)

- **The bench:** one recipe with no AI in it (pauses, fillers, zooms, voice, captions) on the twelve public-domain recordings
  from step 14.

| | |
|---|---|
| Recordings finished | 12 of 12 |
| Footage before and after | 27:11 to 22:51 |
| Cuts made | 136 |
| Cuts that removed a word in the transcript | 0 |
| Time on this computer (4 cores, other work running) | 69 minutes, about 2.5 a minute of recording |

- **Not measured:** the steps that use AI, because this computer has no AI key, and the time on the live server.
- **15b differs from the plan.** An AI app is connected on the promise that it can't spend the space's AI money. So it starts
  only recipes that use no AI. For the others it gives the price and a link, and a person presses Run.
- **Added:** recipes wait behind other jobs and never take the last place on the server, so twenty recordings don't hold up
  an export.
- **Worth knowing:** a pause is found by sound, so silent pictures at the start of a recording are cut as a pause.

## Steps 16 to 19 in brief

Each gets its own detailed plan when its turn comes.

**16. Conversations.** Producer works out who speaks when and asks you to name each person once. Then it frames whoever is
talking, with a split view for quick exchanges. If you recorded each person on their own camera, it lines the files up by
their sound and cuts between them. The models I would use allow commercial use. The published speeds suggest very
roughly 7 to 20 minutes of server time for an hour's recording; I would measure that first.

**17. Find it in your footage.** Every upload gets a light index of what its shots show, beside what is said. The library's
search uses both, cutaways look in your own footage before stock, and agents can search it. The model I would use
(SigLIP 2, from Google) allows commercial use. Its speed on our server isn't known, so measuring it is part one.

**18. Review and approve.** A share link can ask for a decision: **Approve** or **Ask for changes**, with notes pinned to
moments. The notes become a list in the editor, and an agent can work through them. Email notices need the email service
that is still on your list; without it, they appear in Producer only.

**19. Learn from results.** Publisher sends back how each video did. Producer shows it beside the video, and says what
your best ones have in common only once there are enough to mean something. The shorts picker is told which of your past
moments did well. It needs a small change in Publisher as well.

## Not in this roadmap

- **Listing Producer in Claude's and ChatGPT's directories.** Worth doing once you have used the connection for real. Both
  need paperwork from you (ChatGPT's asks for identity verification; Claude's asks for a paid plan, a documentation page
  and a privacy policy).
- **Recording with remote guests.** Riverside does it well, and its files work with step 16.
- **Lip-synced dubbing, eye-contact correction and AI avatars**, for the same reasons as last time.
- **More drawing styles.** There are about twenty, and none has been judged on the live site yet.

## Your decisions

1. **The order.** I recommend 14 to 19 as listed.
2. **Two or three real recordings from you** for step 14, with mistakes left in. Without them I use public-domain ones
   only, and the result says less about your own voice and room.
3. **Downloading the speech model to this computer** (about half a gigabyte, the same one the server uses), so I can
   measure here instead of on the live site. I recommend yes.
4. **Whether to stop for your approval between steps**, or go through 14 to 19 the way we did 7 to 13. I recommend going
   straight through 14 and 15, then stopping to look at the numbers before 16, the big one.

## Sources

- [Descript changelog](https://feedback.descript.com/changelog) (6 November and 7 December 2026)
- [OpusClip 4.0](https://www.opus.pro/blog/opusclip-4-0) (2 November 2026)
- [Ryan Doser, "I Tried Replacing My Editor"](https://ryandoser.com/ai-video-editing/) (updated 4 December 2026)
- [Zoom's survey of small businesses](https://www.zoom.com/en/blog/ai-generated-video-survey-insights) (March 2026)
- [WhisperX, on drifting word times](https://arxiv.org/abs/2303.00747)
- [pyannote segmentation 3.0](https://huggingface.co/pyannote/segmentation-3.0) (MIT) and
  [published speeds](https://k2-fsa.github.io/sherpa/onnx/speaker-diarization/models.html)
- [SigLIP 2](https://huggingface.co/google/siglip2-base-patch16-224) (Apache 2.0)
- [Claude's directory](https://claude.com/docs/connectors/building/submission) and
  [ChatGPT's](https://developers.openai.com/plugins/plugin-guidelines)
