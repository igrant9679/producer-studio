# The next roadmap, steps 20 to 24: prove it, speed it up, finish what's started

*Written 14 December 2026, the day step 19 went live. Status: **approved the same day, with every recommendation. 20b is live (14 December); 20a is ready and waits for an AI key; step 21 is live (14 December, 61127c1); step 22 is live (16 December, 0e69d82); step 23 is live (16 December, 0e3b81b); step 24 is live (16 December, a9a7cac, with Publisher fd5a2a2).**
Steps 14 to 19 are in [roadmap-steps-14-19.md](roadmap-steps-14-19.md).*

## The short version

Nineteen steps are live, and the parts that use AI have hardly been measured. I'd spend this roadmap making what exists
dependable, quick and easy to learn, and add only one new thing to make.

| Step | What you get | Size | Cost to run |
|---|---|---|---|
| **20. Proof** | The AI parts run on real recordings and scored, the faults found fixed, and a report when a page crashes for somebody. Your list of 31 things shrinks. | medium | a one-off AI budget you set (I suggest a $25 limit) |
| **21. Faster exports** | Finished videos sooner, and a small change that doesn't mean waiting for the whole video again. | medium to large | none |
| **22. Names spelled right** | Your names, products and jargon right in transcripts, captions and posts, from a list you keep once per space. | small to medium | none, or cents if the AI suggests words |
| **23. Help that answers** | A searchable guide inside Producer, with a short walk-through for each main job. | small to medium | none |
| **24. Pictures to post** | Thumbnails, quote cards and carousels made from your video, in your brand. Replaces the "coming soon" tab. | medium | none for the standard layouts |

## What I found

### In Producer

- **The AI parts are unproven.** Steps 14, 16 and 17 have real numbers because they need no paid AI. Which take to keep,
  which moments make good shorts, which graphics and cutaways fit: those were tested with stand-ins, because this
  computer has no AI key.
- **You are the test.** 31 things wait on you, and about twenty of them are "try this and tell me". That isn't a fair
  thing to ask, and most will never be done.
- **A crash in somebody's browser goes nowhere.** Failed jobs reach the Operator page. A page that breaks is only written
  to that person's own browser, so neither of us hears about it.
- **Exports are slow on this computer.** The three I have timings for took 148, 163 and 208 seconds, for videos of 20, 20
  and 24 seconds: seven to nine times the video's length. This is a four-core computer and other work may have been
  running. I haven't timed the live server.
- **Why, in part:** every frame is drawn in a browser, even where only your recording is on screen. The drawing power is also
  split between two job slots, so an export running alone still gets only half.
- **There is no list of names for the speech model.** The rules for a space reach the AI that writes, not the one that
  listens.
- **Help is two tabs:** keyboard shortcuts and About. Home has a checklist for a new space, and that is all.
- **Three "soon" labels are left:** image templates, a community gallery, and a calendar for scheduling posts. The
  calendar shows made-up marks, although Publisher now does that job.

### In the market

- **Riverside** is moving fastest: more than 30 dated changes from October to 14 December. They include agents, graphics from a
  prompt, smoothed jump cuts, clips with B-roll and graphics added, and file transfer through Claude and ChatGPT.
- **Descript** (7 December) added animated text made from a line of the script.
- **OpusClip:** I found nothing newer than 4.0 (2 November).
- **Producer already has an answer to most of these:** agents, graphics over footage, shorts and zooms at the cuts. What it
  lacks is recording on a phone with an app, and video made up to smooth a cut.
- **Slow exports** come up in reviews of several rival editors. These are scattered user reviews, not a measured survey.
- **Names going wrong** is a real fault elsewhere. The podcaster I quoted last time had "ChatGPT" heard as "tragedy".

**What I couldn't check:** how people use Producer on the live site, or how long their exports take. I only see its public
health page. Submagic and CapCut gave me comparison articles, with no dated releases.

## Why this order

- **20 first.** It tells us whether the later steps are the right ones. If the shorts picks turn out poor, fixing them beats
  anything else here.
- **21 next.** Everybody who finishes a video waits for an export.
- **22 before 23 and 24**, because a misspelt name spreads into captions, posts and pictures.
- **23 and 24** can swap places.

## Step 20 in detail: Proof

### What it is

I do the trying, with real AI on real recordings, and you get a page of numbers with the weak spots fixed or named.

### How each part works

**20a. Score the AI parts.**
- It runs on this computer against public-domain recordings, plus any of yours. The live site isn't touched. Step 14 used
  only the first 100 seconds of twelve; shorts need longer ones, so I'll use more of a few.
- Each part gets a measure decided before it is run:

| Part | What is measured |
|---|---|
| Which take to keep | Right take kept, on recordings with repeats put in on purpose |
| Shorts | Does each one start and end on a whole thought, and stand on its own; how often two runs agree |
| Graphics and cutaways | Does the picture fit what is said; facts or figures that weren't said |
| Drawn scenes | Finished, readable, and nothing running off the picture |
| Words to post | Claims that aren't in the recording |
| Price | What Producer said it would cost, against what it did |

- Code does the checking where it can. The rest I judge against written rules, and I'll say which is which.
- **What scores badly is fixed and scored again,** within this step if it is small. Anything larger comes back to you as a
  choice.

**20b. Hear about crashes.**
- When a page breaks, Producer sends itself a short report: which page, which version, which browser, and the error.
- It leaves out your text, file names and web addresses with private links in them.
- The Operator page lists them, the same fault grouped together, with how many people met it.

**20c. Shorten your list.**
- Every "try this and tell me" that 20a answers comes off.
- What stays is what only you can do: accounts, keys, decisions, and your opinion on one or two finished videos I send.

### Cost and risks

- **AI money:** one key with its own spending limit, used for nothing else. I suggest $25. That is a ceiling I chose, not an
  estimate: I'll run one recording first, tell you what it cost, and stop if the rest won't fit.
- **My judgement isn't your audience's.** The scores show what is wrong or clumsy, not what will do well.
- **Public-domain interviews aren't your videos.** Two or three of yours would make the result worth much more.

### Not in this step

- Testing with real customers.
- The Windows app on this computer, as you asked.

## Steps 21 to 24 in short

Each gets its own detailed plan when its turn comes.

**21. Faster exports.**
- Measure first: the same five videos, timed part by part.
- Then, in the order the timings suggest: give an export running alone the whole server; copy stretches with nothing drawn over
  them straight from the recording; and after a small edit, redo only the part that changed.
- Joins between copied and drawn stretches must not show. If they do, that idea is dropped.
- I won't promise a figure before measuring. If the server itself is the limit, I'll tell you what a bigger one would do.
- *Done 14 December (61127c1).* Measured on this computer (4 cores, 30 s of 1080p, the export job end to end, whole → in
  parts): one clip 205 → 75 s, cuts 211 → 59 s, captions 180 → 72 s, punch-ins and a title 166 → 90 s, a 4K recording
  254 → 100 s, crossfade + picture in picture + a grade on every clip 177 → 150 s. The same video again: 20 s; one
  caption word changed: 29 s. All three ideas kept: the joins don't show (worst frame 0.84 of 255 levels from the whole
  export, in Debian 0.82). A bigger server: extra browser workers gained nothing on 4 cores, but the copied stretches
  run two to a core-pair at once, so 8 cores should roughly halve what is left of a plain export; the browser-only
  parts (transitions, picture in picture) gain little.

**22. Names spelled right.**
- A list per space: the right spelling, and what it tends to be heard as. Correcting a word in a transcript offers to add it.
- Corrections are made after listening, by sound, and shown before they are applied. Giving the speech model hints changed a
  real word in step 14, so I won't rely on that.
- Captions, shorts, posts and dubbing all read the corrected transcript.
- *Done 16 December (0e69d82).* Settings → Names keeps the list; in a transcript, Names lists what may be one of them with
  the words around it, a play button and a tick, and nothing changes until Change. Correct fixes a word and offers to add
  it. The speech model is told nothing; the AI that writes is given the spellings. Measured with 50 names said twice in
  two voices (Kokoro) and heard by Producer's own Whisper: it wrote 85 of 200 wrong, and 73 of those are found. On the
  half kept out of tuning, 24 of 36 before two fixes it showed ("Superbase", "11 labs"), 32 after. Once a name has been
  corrected, 48 of its 53 later mishearings are found. On 14 real recordings (about 45 minutes) with all 50 names
  listed: 2 false offers, both left unticked. Not done: agents can't read the list yet; website and desktop keep
  separate lists.

**23. Help that answers.**
- Around fifteen short pages, one per job, written from what the screens really say, with a search box.
- The page you are on offers its own help first. There is no floating help button.
- A test fails when a page names a button that no longer exists, so the guide can't quietly go out of date.
- *Done 16 December (0e3b81b).* Help (and the editor's Help) opens on Guides: 21 short guides, one per job, the page's
  own first, with a search box that takes everyday words ("how do I get subtitles"); Ctrl K finds them too. Every
  button a guide names is checked against the screen's own code: renaming 16 of them one at a time made the test fail
  each time. Not done: the guides aren't given to agents or the space's AI, and the test can't tell a button that
  moved to another screen in the same file.

**24. Pictures to post.**
- Pick a frame or a line from your video and get a thumbnail, a quote card or a carousel, in your brand's colours and fonts and
  in each network's size.
- They go to Ready to post beside the video, and to Publisher if it can take them. I need to check that first.
- The made-up scheduling calendar is replaced with what is really queued in Publisher, or removed.
- **Done (16 December, a9a7cac; Publisher fd5a2a2).** Exports, Ready to post and the export window have Pictures to post: the
  space's AI picks lines that stand alone (without an AI, lines from the transcript spread through the video, and it says so),
  or any line you type; a quote card or a carousel (cover, points, end), behind the words a frame of the video or the brand's
  colours, in the brand's colours, fonts, logo and name. Sizes: portrait 4:5 (Instagram, Facebook, Threads), square
  (LinkedIn), wide 16:9 (X, Bluesky), story 9:16. Each picture is checked at the size it is seen in a feed: words big enough,
  4.5:1 against what is behind them (3:1 for large words), clear of the edges. They download, go in the post kit, and Send to
  Publisher makes one held post, each network its own size; Publisher names any network it left out and why. Publisher
  checked first: it took only videos, so it now takes pictures and shares its queue (`GET /api/v1/social-posts/queue`). The
  made-up calendar on Exports is gone; Coming up in Publisher shows the next 14 days that are really scheduled and what
  waits for approval. Thumbnails already existed. Not done: the space's AI isn't used to judge a picture, and the desktop
  app doesn't show Publisher's queue.

## Not in this roadmap

- **Listing Producer in Claude's and ChatGPT's directories.** Still worth doing after you have used the connection for real,
  and after step 23, because Claude's asks for a documentation page.
- **A phone app for recording.** Riverside has one. It would be a separate product to build and keep up.
- **Video made up to smooth a cut.** It invents frames of a real person's face. Zooms and cutaways cover the same joins.
- **Lip-synced dubbing, eye-contact correction, AI avatars and remote guests**, for the same reasons as before.
- **More drawing styles and the community gallery.** Nobody has asked for either. I'd take the gallery's "soon" label down.

## Your decisions

1. **The order.** I recommend 20 to 24 as listed.
2. **An AI key for step 20**, with its own limit. I recommend $25. You would make it and paste it into a file on this computer
   yourself; I'll give you the exact place. Without it, 20a can't be done, and I'd do 20b and then 21.
3. **Two or three of your own recordings.** Optional, and the most useful thing on this list.
4. **Crash reports from members' browsers,** holding only what 20b lists. I recommend yes, with a line about it in Settings.
5. **Whether to stop between steps.** I recommend stopping once, after step 20, to look at the numbers. They may change what
   comes next.

There is also one thing to check now, whatever you decide. A membership includes the server's AI, and Producer's monthly AI limit
for a space is **off unless it is set**. What is always there is a daily limit per person (200 requests unless changed). I
can't see your server's settings, but you can: open **Usage** in any space on the live site and look at "This space's AI tokens
this month". If it shows no limit, set `AI_TOKENS_PER_MONTH_PER_WORKSPACE` on Railway.

## Sources

- [Riverside, what's new](https://riverside.com/university/product-updates) (entries to 14 December 2026; first page only)
- [Descript changelog](https://feedback.descript.com/changelog) (7 December 2026)
- [BIGVU on OpusClip 4.0](https://bigvu.tv/blog/opus-clip-tested-2026-where-ai-wins-40-percent-discard/) (5 November 2026; BIGVU
  sells a rival product)
- [Ryan Doser, "I Tried Replacing My Editor"](https://ryandoser.com/ai-video-editing/) (updated 4 December 2026)
- Slow exports: [Vmaker AI reviews](https://www.g2.com/products/vmaker-ai/reviews),
  [a review of Captions](https://www.eesel.ai/blog/captions-ai-review),
  [App Store reviews of Detail](https://apps.apple.com/us/app/detail-ai-video-editor/id1673518618) (read as search summaries)
- Producer's own code at 14b08aa, and the export times on this computer
