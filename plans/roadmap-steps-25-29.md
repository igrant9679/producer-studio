# The next roadmap, steps 25 to 29: see the live site, check it every night, finish the edges

*Written 16 December 2026, the day step 24 went live. Status: **approved 16 December with every recommendation; step 25 live 17 December (7537c03); step 26 live 17 December (fe9b6c6); step 27 live 17 December (2515239), asked for before the week of nights was looked at (“go ahead with step 27”); step 28 live 17 December (3d4a7fd), waiting for the owner’s one real-phone check; step 29 live 18 December (b2bac33) after the owner decided the tiers from meyousocial.com: own keys after a 14-day trial with $10 of the server’s AI, and a read-only month before a person deletes an ended space. Roadmap 25–29 complete.**
Steps 20 to 24 are in [roadmap-steps-20-24.md](roadmap-steps-20-24.md).*

## The short version

Twenty-four steps are live. I still can't see whether anybody uses them, or whether they work on the live site from one day
to the next. You are the only check, through a list of 32 things that has only grown. I'd spend this roadmap fixing that
first, then finishing what earlier steps left half done, then making Producer usable from a phone.

| Step | What you get | Size | Cost to run |
|---|---|---|---|
| **25. What happens on the live site** | One Operator page: how many spaces did each main job this week, how many finished, how long exports really take on the server, and where people stop. | small to medium | none |
| **26. A nightly rehearsal** | Every night Producer runs its main jobs on three test recordings on the live site, checks the results, and shows you a line per night. Most of your "try this and tell me" list comes off. | medium | the server's AI, within a monthly limit you set (I suggest $20) |
| **27. Finish the edges** | The loose ends of steps 22 to 24: one names list for website and desktop, agents that know your names and the guides, Publisher's queue on the desktop, image templates instead of "coming soon". | medium | none |
| **28. Producer on a phone** | Record in a phone's browser, upload over a weak connection, and review, approve and send to Publisher from a phone. Editing stays on a computer. | medium | none |
| **29. What each membership gets** | Producer's limits follow the membership: AI, processing minutes, storage. Waits for your decision on the tiers. | medium | none |

## What I found

### In Producer

- **I can't see the live site.** The Operator page lists accounts, single jobs, crashes and the audit log. Nothing adds them
  up, so neither of us knows how many people exported a video this week, or how long it took them.
- **Export times are from this computer only.** Step 21 halved them here (for example 205 → 75 seconds for 30 seconds of
  1080p). The live server has never been timed.
- **Nothing checks the live site between releases.** Each release is checked once, on this computer and by a look at the
  live site's health page. If the AI provider, Gemini or the drawing sandbox starts failing on a Tuesday, we hear about it
  when somebody complains.
- **Your list has 32 things on it.** More than twenty of them are "try this on the live site and tell me". Step 20 meant to
  shorten it, and that part still waits for the AI key.
- **Steps 22 to 24 left loose ends**, each named when it went live:
  - the website and the desktop keep separate names lists
  - agents can't read the names list or the guides
  - the desktop doesn't show Publisher's queue
  - nobody looks at a picture before you do, except the measured checks
- **Two "soon" labels remain.** Templates → Images still says "Image templates are coming soon", although step 24 made the
  quote cards and carousels it promised. "Community gallery soon" is still there; I recommended taking it down last time.
- **Two export formats were never made for real.** WebM and GIF are offered, but only MP4 has been exported end to end.
- **Record now works in a browser, but nobody has tried it on a phone.** The pages were built for a computer screen.
- **Email is built and switched off.** Invitations, password resets and job notices go out once `RESEND_API_KEY` and
  `MAIL_FROM` are set on Railway. Until then the app shows links to copy.

### In the market (since the last roadmap, two days ago)

- **Riverside, 9 to 16 December:**
  - dubbing where you change the transcript and the video follows
  - a brand book set once for studios, webinars and edits
  - view modes for the editor
  - layouts and saved scenes in one panel
  - Riverside in the Mac's Finder
- **Descript, 7 December:**
  - animated text from a line of the script
  - avatars from more makers
  - gradients in the brand kit
  - search inside footage by what it shows
  - recording from a phone or iPad browser
- **OpusClip:** nothing newer than 4.0 (2 November).
- **Submagic:** its changelog page is gone.
- **What this means for Producer:** it already has brand kits, footage search, dubbing and animated graphics. Recording from a
  phone's browser is what both leaders added, and Producer could do it without an app.

**What I couldn't check:** how people use the live site, which is what step 25 fixes. It also wasn't possible to try
Producer on a real phone.

## Why this order

- **25 first.** It costs nothing and tells us which of the later steps matter. If nobody exports, faster exports were the
  wrong bet, and I'd want to know.
- **26 next.** After it, a fault on the live site shows the next morning, and your list gets short.
- **27 before 28**, because it finishes work already paid for.
- **29 when you decide the tiers.** It can move up the moment you do.

## Step 25 in detail: What happens on the live site

### What it is

A section on the Operator page that adds up what the server already records, a week at a time.

### How each part works

**25a. What people did.** Each main job, for this week and the three before:

| Job | Counted |
|---|---|
| Uploads and recordings | spaces, files, hours of video |
| Edit my recording, Make shorts, Add graphics | started, finished, failed, stopped |
| Videos from an idea | the same, with drawn scenes and AI clips |
| Exports | finished, failed, minutes of video |
| Ready to post, Pictures to post, Send to Publisher | made, sent |
| Agents | spaces connected, calls |

Each row opens its failures. Each failure shows its plain reason, the same one the person saw.

**25b. How long things take on the server.** For exports, by length of video: the middle time and the slowest time, against
the length of the video. Also how long jobs waited before they started, which shows whether the server is too small.

**25c. Where people stop.** For spaces made in the last four weeks:
- uploaded something
- made an edit
- exported
- sent or downloaded the export

It shows how many reached each step, with no names.

### What it leaves out

- No new tracking in anybody's browser. It reads the jobs, projects and exports the server keeps anyway.
- No titles, file names, words or pictures. Spaces are counted, not listed, unless you open one from the accounts list as
  you can today.

### Cost and risks

- Nothing to run.
- **Counts can mislead with few people.** With three active spaces, one person's habits are the whole chart. The page says
  how many spaces each figure comes from.

## Step 26 in detail: A nightly rehearsal

### What it is

A test space on the live site, owned by the operator. It holds three short public-domain recordings, and once a night it runs
Producer's main jobs on them, start to finish, the way a person would.

### How each part works

**26a. The run.** At a quiet hour, and only while no member's job is running:
- Clean up a recording.
- Make shorts.
- Add graphics, with one drawn picture.
- One video from an idea with a drawn scene.
- Export it.
- A quote card.
- The finish check.

Each one is the same job a member gets, through the same server, AI provider and sandbox.

**26b. The checks.** Code checks each result:
- it finished
- it is the length expected
- the shorts start and end on whole sentences
- the words to post contain nothing that wasn't said
- the picture passes its readability check
- the export plays from start to end

Each night records the time and the AI cost of every job.

**26c. What you see.** A line per night on the Operator page: all passed, or which job failed and why. A failure is the first
thing on the page. Once email is switched on, a failure also comes by email to the operator.

**26d. The scoring.** These runs can also do step 20a's scoring: the same jobs, scored on the same measures written for it.
That would replace the separate $25 key you haven't had time to make. It is your choice (decision 2).

**26e. Your list.** Every "try this and tell me" that a night's run answers comes off. What stays is what only you can do:
accounts, keys, decisions, and your opinion of a finished video now and then.

### Cost and risks

- **AI money,** from the server's key, at your cost. I'll run it once, tell you what one night cost, and set the limit you
  choose. The run stops for the month when the limit is reached. I suggest $20 a month; that is a ceiling, not an estimate.
- **It uses the live server.** It runs only when nobody else's job is running, and stops if one starts. It keeps a week of
  results and deletes the rest.
- **Deploys.** A release waits while any job runs, these included. A rehearsal can be stopped for a release, and then it says
  so on its line.
- **Code checks what can be checked.** Whether a short is good is still your call; the rehearsal finds what is broken.

## Steps 27 to 29 in short

Each gets its own detailed plan when its turn comes.

**27. Finish the edges.**
- **One names list.** A desktop linked to the website gets the space's names list, and corrections made in either reach
  both.
- **Agents know more.** Agents (Claude, ChatGPT) can read the names list and the guides, and the space's AI answers "how do
  I…" from the guides rather than from memory.
- **The desktop shows Coming up in Publisher**, like the website.
- **Image templates.** Templates → Images shows the quote card and carousel layouts from step 24, made from your brand, as
  places to start; the "coming soon" goes. "Community gallery soon" comes down.
- **WebM and GIF.** Each is exported end to end and tested, or taken out of the list if it can't be made to work.
- **Optional: the AI looks at a picture.** The finish check's AI look, which already exists for videos, for pictures too,
  priced before it runs.

**28. Producer on a phone.**
- **Record now in a phone's browser:** front or back camera, upright 9:16 or sideways, the teleprompter readable at phone
  size, the screen kept awake while recording.
- **Uploads that survive a weak connection:** sent in pieces, carrying on where they stopped.
- **The screens you need away from a desk, at phone width:** Home, a share link's Approve and Ask for changes, Ready to post,
  Send to Publisher, Results.
- **Not in it:** editing on a phone, and an app in the app stores.
- **Checked** with real projects at 375 pixels wide, the narrowest common phone; tidy test data hid problems on Publisher's
  phone pages. Then once on a real phone, which only you can do (decision 4).

**29. What each membership gets.**
- **Producer reads the plan** that meyousocial.com sends with each membership (it already keeps it) and applies that plan's
  limits:
  - the server's AI tokens a month
  - processing minutes
  - AI clip seconds
  - storage
  - seats
- **Usage shows the plan's limits.** When one is reached, Producer says which, and links to upgrading on meyousocial.com.
- **Not before you decide** what each tier gets (decision 5). The tiers on the website today say which tools a member gets,
  not how much of each.

## Not in this roadmap

- **Topaz-style enhancement** (sharpening and upscaling old footage). On hold, as you asked. It can join any roadmap when
  you say.
- **Changing your words by typing, in your voice and face** (Riverside's new dubbing mode). It makes up a real person's
  voice and mouth; cuts, retakes and cutaways cover most of what it's used for.
- **A phone app.** Step 28 gets most of the use from a browser, with nothing to install or keep up in two app stores.
- **Avatars, lip-synced dubbing, eye-contact correction and remote guests**, for the same reasons as before.
- **Listing Producer in Claude's and ChatGPT's directories.** Still worth it once you have connected one for real. Step 23's
  guides could become the public documentation page Claude's listing asks for.
- **More drawing styles.** There are about twenty, and none has been judged on the live site. Step 26 judges a few of them.

## Your decisions

1. **The order.** I recommend 25 to 29 as listed, with 29 moving up when you decide the tiers.
2. **The nightly rehearsal on the server's AI key,** with a monthly limit. I recommend yes, at $20 a month. I also recommend
   letting it do step 20a's scoring, so you needn't make the separate $25 key.
3. **Counts on the Operator page.** I recommend totals and counts per space, with no content, and a line about it in
   Settings, as with crash reports.
4. **One real phone check** when step 28 is ready: open producerstudio.app on your phone and record 30 seconds. Optional;
   it is the only way to know the camera and the upload work on a real phone.
5. **What each tier gets in Producer.** Until you decide, step 29 waits.
6. **Whether to stop between steps.** I recommend stopping once, after step 26, to look at the first week of numbers and
   nights. They may change what comes next.

Two things on your list would make several of these better at once:
- **Email.** Set `RESEND_API_KEY` and `MAIL_FROM` on Railway. Producer then sends invitations, password resets and job
  notices, and step 26's failures can reach you.
- **The monthly AI limit for a space.** It is still off unless set (`AI_TOKENS_PER_MONTH_PER_WORKSPACE`). Step 29 replaces it
  with the plan's own limit, but until then it is the only cap on a space's use of the server's AI.

## Sources

- [Riverside, what's new](https://riverside.com/university/product-updates) (entries 2 to 16 December 2026)
- [Descript changelog](https://feedback.descript.com/changelog) (7 December 2026)
- [OpusClip blog](https://www.opus.pro/blog) and [OpusClip 4.0](https://www.opus.pro/blog/opusclip-4-0) (2 November 2026;
  nothing newer)
- Producer's own code at a9a7cac, its `docs/server-status.md`, and the list in the weekly write-up
