# The next roadmap, steps 30 to 34: ready for the first members

*Written 18 December 2026, the day step 29 went live. Status: **approved 18 December with every recommendation** ("approved with every recommendation, go ahead with step 30"); email went live the same day (Resend, notifications@producerstudio.app); **step 30 live 18 December (04a0a2d), desktop 0.10.0 released; step 31 live 19 December (f9942a0).** Stopped here, as agreed, to look at the first fortnight of nights before step 32; **step 32 live 20 December (a6e93c9), its fixes 21 December (a3bf201)**, at your word before the fortnight was up; **step 33 live 21 December (b4a4973); step 34 pushed live 21 December (7fae2cb).**
Steps 25 to 29 are in [roadmap-steps-25-29.md](roadmap-steps-25-29.md).*

## The short version

Twenty-nine steps are live, and Producer now knows what a trial, a paid and an ended membership get. What it doesn't have
yet is members: sign-up is through meyousocial.com only, and the website doesn't send anybody to Producer yet. I'd spend
this roadmap getting ready for the first ones: the Windows app up to date, a first ten minutes that shows a trial member
what Producer is for, and fewer things that only you can check. Then two steps the market moved towards this month.

| Step | What you get | Size | Cost to run |
|---|---|---|---|
| **30. The Windows app catches up** | Steps 17 to 29 in the Windows app (it is three weeks behind), built and install-tested by GitHub's runner. | small | none |
| **31. A trial member's first ten minutes** | From the website's sign-in link to a finished video they can post, with days and AI left in view and the notices a membership needs. | medium | none (the trial's own $10) |
| **32. The rehearsal takes over your list** | The nights check, in turn, the drawing styles, maths, physics, websites, shots and rules, so about twenty "try this" items come off your list. | medium | the server's AI, within the monthly limit you choose |
| **33. Producer in your AI chat** | Bring a video by link from Claude or ChatGPT, ask for shorts, get them back finished in the chat; then a listing in their directories. | medium | none |
| **34. A brand kit from your website** | Give your website's address and Producer fills in the colours, logo, fonts and tone, for you to check. | small to medium | a little of the space's AI |

## What I found

### In Producer

- **Nobody can arrive yet.** Sign-up is through meyousocial.com only (since 28 November). The website's Accounts plugin,
  which makes the Producer account, is installed with every app switched off, and the version that sends "trialing" for a
  free trial isn't installed. That is website work; this roadmap gets Producer ready for when it is done.
- **The Windows app is three weeks behind.** 0.9.2 came out on 12 December. Twenty-three releases have gone to the
  website since, steps 17 to 29: footage search, review and approve, results, faster exports, names, guides, pictures to
  post, the Publisher queue, the phone, memberships. None of it is in the app.
- **A new space's first screen predates most of Producer.** Home's checklist for a new space was written in October:
  upload, brand kit, a Producer video, invite. It doesn't mention Edit my recording, Make shorts or Ready to post, which
  are what a trial member is most likely to have come for, and it doesn't show the trial's days or AI left.
- **A trial doesn't count its days.** Producer knows when a trial began and stops the AI at $10, but it doesn't say
  "9 days left", and it relies on the website to end the trial on day 14.
- **Email is built and switched off.** Invitations, password resets, review notices and a failed night all go out once
  `RESEND_API_KEY` and `MAIL_FROM` are set on Railway. The FAQ's deletion promise and a fair trial (a warning before
  the AI runs out, before a space is deleted) need it.
- **The rehearsal checks the main jobs only.** It runs every night (the first night failed and was fixed; the second,
  18 December, passed), at $3.52 a night. Your list still has about thirty items, and about twenty of them are "make a
  video with this feature on the live site and tell me": drawing styles, maths, physics, a website, shots, 3D finish,
  rules, the graphics library, the AI's look.
- **Agents can do almost everything a person can**, including Make shorts, export, check and share. But a video has to be
  in Producer already: nothing brings one in from the chat.
- **Brand kits are filled in by hand.**

### In the market (since the last roadmap, two days ago)

- **The edit is moving into the member's own AI chat:**
  - Submagic's editor works inside Claude (16 December): send a raw video, get a finished short back;
  - OpusClip has plugins for ChatGPT and Claude (4.0);
  - Kapwing has an MCP server.
  Producer has had one since step 13, but nobody has connected it yet, and it can't take a video from the chat.
- **Riverside, 9 to 16 December:**
  - **A brand book** made once, or imported from a brand guide or a website, that every new edit starts with;
  - **one click adds b-roll and motion graphics to auto-made clips**, which Producer's recipes already do;
  - **changing a line of the transcript changes the video**, in your own voice and face (not recommended again; see
    below).
- **New models worth knowing about:**
  - ElevenLabs Dubbing v2.5 (15 December): 90+ languages, fewer gaps. A possible upgrade for Producer's dubbing.
  - FLUX 3.1 Video and PixVerse V7: cheaper clips, up to 60 seconds, through an API.
  - Google's Flow agent: multi-shot videos from one chat, early access only.
- **VEED retired four AI features on 17 December.** Thin AI features don't last; finishing what's there matters more.

**What I couldn't check:** Operator → Live site on the live site, because I don't sign in as you. If you look at it,
tell me what it shows; it may change the order.

## Why this order

- **30 first.** It is small and it puts three weeks of work in the hands of anybody using the Windows app.
- **31 next.** The first members will try Producer once, for ten minutes, on $10 of AI. That ten minutes decides whether
  they pay. It should be ready before the website sends anybody.
- **32 before 33 and 34.** It takes work off you, and it finds what is broken in features nobody has used yet before a
  member does.
- **33 and 34** follow the market. 33 needs you to connect Claude or ChatGPT once (it's on your list).

## Step 30 in detail: The Windows app catches up

### What it is

Desktop 0.10.0, with everything since 0.9.2.

### How each part works

- **30a. What the app gets.** Steps 17 to 29, as far as each works on a computer. Some need a space linked to the
  website, as review links and Send to Publisher do today; the step's plan lists which, and the app says so where it
  matters rather than showing a button that can't work.
- **30b. Memberships in the app.** A space linked to a website space whose membership ended becomes read-only in the app
  too, with the same note. A space only on the computer has no membership and changes nothing.
- **30c. Release.** GitHub's runner builds the installer, installs it on a clean Windows machine and runs the app's
  checks, as for 0.9.2. Nothing is run on this computer. What's new lists what the app gained.

### Cost and risks

- Nothing to run.
- **Windows warns about an unsigned app**, as before. Code signing is still yours to decide.

## Step 31 in detail: A trial member's first ten minutes

### What it is

What a new member sees from the website's sign-in link to the first video they can post, and the notices a membership
needs.

### How each part works

**31a. The first screen.** A new space's Home asks what they came to do, with one choice each:
- **Clean up a recording** (Edit my recording);
- **Make shorts from a long one** (Make shorts);
- **Record yourself now** (on a computer or a phone);
- **A video from an idea**.

Each starts with what Producer would choose, nothing to set. For somebody with nothing to hand, a one-minute sample
recording is offered, so the first run is never blocked on an upload. The October checklist is replaced by one that
follows: first video, ready to post, brand kit, invite.

**31b. The trial in view.** A small line on Home and Usage: "Free trial: 9 days and $6.40 of AI left". Near the end of
either, it says what happens next, with the link to the membership on meyousocial.com. On day 14, if the website hasn't
said, Producer keeps the space but stops the server's AI, as for a paid member, until the website sends "active" or
"cancelled".

**31c. The notices.** Each one shows in the app; once email is on, it also comes by email:
- the trial has used most of its AI, or has three days left;
- a membership ended: what read-only means and until when;
- seven days before an ended space is listed for deletion, and when it has been deleted, which keeps the FAQ's promise.

**31d. Measured.** Operator → Live site counts trial spaces apart: how many reached a first video, a download or a send,
and how long it took.

**31e. Rehearsed.** The nightly rehearsal walks the same path as a new trial member (a test member made through the same
signed sign-up the website uses, kept and reused), so a break in it shows the next morning.

### Cost and risks

- Nothing to run beyond the trial's own $10.
- **The sample recording** must be ours to use: a public-domain one, as the rehearsal uses.
- **Email** stays off until you set it (decision 3). The notices still show in the app.

## Step 32 in detail: The rehearsal takes over your list

*Written 19 December 2026, when you said "Start step 32" (going ahead before the fortnight of nights we had agreed to
look at first). Built on the `step-32` branch; not deployed.*

### One change from the outline

The outline said the main jobs need little AI and could run every night for about $1. They don't: cleaning up a
recording, shorts, graphics, a video from an idea, the words to post and the quote card all use the AI, and together
they are most of a night's $3.52. At $30 a month that is eight nights, not thirty. So the main jobs that use the AI
take turns too, more often than the features.

### What it is

- **Every night, no AI:** upload the three recordings, hear what is said, a short cut and captioned by code, export
  everything made that night (with the WebM and GIF), the finish check, a trial member's first minutes, and a sheet of
  frames.
- **In turns, with the AI:** fourteen turns, the most overdue first, within the night's share of what is left of the
  month's limit (what is left, over the nights left). The four main jobs come round about every four days, the ten
  features about every ten. Once the month's limit is spent, the nights carry on without turns.

| Turn | What code checks |
|---|---|
| Clean up a recording, its words and quote card | as before (takes picked, retakes scored, nothing unsaid, readable card) |
| Make shorts | as before (15 to 75 s, whole sentences, how alike two pickings are) |
| Graphics over footage | as before, plus: kept in the graphics library, and once it holds some, offered from it again |
| A video from an idea | as before |
| Neon, Papercut, Pixel art, 3D chart | every drawn scene drawn in that style, none stood in for; Neon also has music with a beat and a scene drawn to it |
| Maths | as above, and a formula or graph is used (a formula MathJax can't read fails the drawing) |
| Physics | as above, and the physics engine is used |
| Named shots and 3D finishes | 3D studio scenes keep the shot they were given; a new finish on one scene renders only that scene again, with no AI |
| A website as B-roll | a public page (Wikipedia's page on the Moon's phases) recorded as a scene, with its title |
| Rules and suggested rules | a rule ("write every number as digits") is given to the writer and followed; a correction made in two scenes is offered as a rule and saves |
| The AI's look at the frames | it looked, and cost about its price |

- **Every export is also checked** for anything broken (stand-ins, black, freezes, silence, missing letters, words off
  the edge), as before.
- **The sheet of frames:** six frames of each video, a row each, on Operator → Nightly rehearsal under the night. Whether
  a style looks good stays your call; the sheet is there for when you want to glance.
- **Run now** can run a chosen turn straight away, due or not.

### Cost

Nothing new to pay for: it stays within the monthly limit. With $30 every night has a turn or two; with the default
$20 the last nights of a month run without AI.

### What comes off your list, and when

Eleven "try this on the live site" items, once each has passed a night: a website, physics, maths, a new style, music
on the beat, a 3D finish, a named shot, a suggested rule, the graphics library, a rule, and the AI's look. Because the
features come round every ten days or so, that is about two weeks after the deploy. The outline guessed thirty items
down to ten; it is closer to thirty-six down to twenty-five, because most of what remains needs your own recordings,
your phone, your accounts or your opinion.

## Step 33 in detail: Producer in your AI chat

*Written 21 December 2026, when you said "Start step 33". Pushed to the live site the same day as b4a4973.*

### What it is

- **"Bring this video in: <link>."** Claude or ChatGPT gives Producer a link; the video becomes a recording in your space.
- **"Make three shorts from it."** The chat picks the moments, Producer cuts them, exports them, watches and listens to
  the finished files, and gives back a review link and a picture of each.
- **The listings.** A public page about the connection, and everything the two directories ask for, written out ready to
  paste. You send it.

### How each part works

**A video by link** (a new tool, `import_video`).
- A direct address of a file, a Google Drive share link, or a Dropbox share link. A Drive or Dropbox link has to be open
  to "anyone with the link"; when it isn't, the answer says so and what to change.
- Not YouTube, TikTok and the like: their terms don't allow downloading. The answer says to use the original file.
- The same guard as the website recorder: only public addresses, every redirect checked again, and the connection made to
  the very address that was checked.
- The same limits as an upload: the largest file, the space's storage, videos and sound only. What arrives is checked to be
  one, whatever it is called.

**Finished shorts** (a new tool, `finish_videos`).
- For up to ten videos at once: export, finish check, review link, picture. It answers within half a minute; if work is
  still going, the chat calls it again and it carries on where it was. Nothing is exported twice.
- When the check finds a fault that Producer can fix (a word clipped at a cut, say), there is no link yet: the chat fixes
  it and calls again, or says to finish it as it is.
- The link is a review link: whoever has it can watch, approve or leave notes. Making one can be turned off.
- No AI of the space's is used: the chat's own AI does the picking.

**The listings.**
- A public page, `producerstudio.app/ai-apps`: what it does, how to connect, things to ask, what the app can see, what it
  can't do, how to disconnect, and where to get help.
- `docs/integrations/listings.md`: the text for every box, five things to test and three it should refuse, how to set up
  the test account, and what is still yours.
- ChatGPT asks for a file on the site to prove it is yours. The site serves it once its token is set on Railway.

### Found while reading the directories' rules

- **Claude's directory doesn't list apps that make voices with AI.** Producer offers agents a voiceover tool. Either leave
  it out for a listed connection, or ask Anthropic for written permission. My recommendation: leave it out when you are
  ready to submit; making a voiceover in Producer itself stays. Your decision, and only needed before you submit to Claude.
- **Your privacy policy needs a paragraph** about connecting an AI app (what the app is sent, and that its maker's own policy
  applies). It is written out in the listings doc, for you to add on meyousocial.com.

### Cost and risks

- Nothing to run: no AI of the space's. Downloads and exports count towards the space's processing and storage as they do now.
- **Drive can refuse** a file that many people have downloaded that day; the answer says so.
- **What I can't check here:** a real chat. That needs you to connect Claude or ChatGPT once (decision 4).

## Step 34 in detail: A brand kit from your website

*Written 21 December 2026, when you said "Start step 34". Pushed to the live site the same day as 7fae2cb.*

### What it is

On the Brand kit page, **Fill in from your website**: type the address, and about fifteen seconds later Producer shows
what it found, each with where it came from. Untick what you don't want, press **Fill in the kit**, look it over, and
press **Save changes**. Until then the kit is as it was.

### How each part works

- **Opening the page.** The same guarded browser as "A website as B-roll": public addresses only, every request checked, no
  downloads, consent banners declined. A page behind a sign-in or a "are you human" check isn't got past; the answer says so.
- **Colours.** Read by code from what is on the page: buttons first, then the logo, links, the page's own theme colour and
  the backgrounds. They are put in the order the kit uses them: the first is a scene's background, the second its labels, the
  third its words, so the third is always one that can be read on the first. Each says where it was found. Press another
  colour to make it the first; the rest are arranged again for it.
- **Fonts.** The headline and body fonts the page uses. If Producer has the same one, it is picked. If not, the nearest one it
  has, and it says so: a website's font files are licensed to that website, so Producer doesn't copy them. You can
  upload the file yourself if you have a licence, as now.
- **Logo.** The one in the page's header, as a picture with a clear background; the site's icon if there is none.
- **Name.** What the site calls itself.
- **How it talks.** Your AI reads the page's headings and paragraphs and writes one rule ("Write in short, warm sentences;
  speak to the reader as you"), with a line from the page that shows it. You can change it, and **Save as a rule** adds it to
  the space's rules, which every AI that writes already follows. Nothing changes in the brand kit itself for this.
- **What is kept:** nothing but a small picture of the page and of the logo while you decide, cleared within days.

### Cost and risks

- A cent or two of the space's AI for how it talks, and only when that box is ticked. The rest needs no AI.
- Some sites refuse automated browsers. The answer says so, and the kit is filled in by hand as now.
- A page can be read wrongly (an advert's colour, a partner's logo). That is why it is a suggestion, with a picture of the page
  beside it.
- No database change.

## Steps 32 to 34 in short

Each gets its own detailed plan when its turn comes.

**32. The rehearsal takes over your list.**
- **In turn, not all at once.** Each night runs the main jobs (most of them need no AI), plus one or two features from
  the list:
  - drawing styles (Neon, Papercut, Pixel art, 3D chart, 3D studio, Blackboard maths);
  - physics, a website as B-roll, named shots, 3D finishes;
  - rules and the graphics library;
  - the AI's look at the frames.
  Every feature comes round about once a fortnight.
- **Checks code can make:** it finished, it plays, nothing is cut off at the frame's edge, text is readable, a formula
  renders, things appear on the beat, a rule was followed.
- **A sheet of frames per night** on Operator → Nightly rehearsal, for you to glance at when you want. Whether a style
  looks good stays your call.
- **Your list** keeps what only you can do: accounts, keys, decisions, a real phone, your own recordings, your opinion.
  I expect it to drop from about thirty items to about ten.

**33. Producer in your AI chat.**
- **Bring a video by link:** a public address, or a Google Drive or Dropbox share link, through the same address guard
  the website recorder uses. It becomes a recording in the space.
- **One ask, finished shorts:** "make three shorts from this" runs Make shorts, the finish check and the export, and
  answers with the review link and a picture of each short. The tools exist; this joins them up.
- **The listings:** Claude's and ChatGPT's directories ask for a public page, a privacy statement and test steps. Step
  23's guides become the public page; I prepare the rest. You send it, because the account is yours.
- **Needs** you to connect Claude or ChatGPT once first (decision 4).

**34. A brand kit from your website.**
- **Give the address:** Producer opens the page in the same guarded browser and reads its colours, logo, fonts and the
  way it talks.
- **You check it:** it fills in the brand kit as a suggestion, with each value shown beside where it came from. Nothing is
  saved until you press Save.
- **Costs** a little of the space's AI, for the tone of voice; the rest is read by code.

## Not in this roadmap

- **Changing a line of the transcript and the video follows, in your voice and face** (Riverside). It still makes up a
  real person's voice and mouth. Cuts, retakes and cutaways cover most of what it's used for.
- **Dubbing on ElevenLabs v2.5.** Worth a look when somebody uses dubbing; nobody has yet.
- **AI clips on FLUX 3.1 Video or PixVerse V7.** Producer's clips run on Wan and Gemini. A cheaper maker is worth adding
  when the clips are used and their cost matters.
- **Topaz-style enhancement.** Still on hold, as you asked.
- **A phone app, avatars, eye-contact correction, remote guests.** For the same reasons as before.

## Your decisions

1. **The order.** I recommend 30 to 34 as listed.
2. **The rehearsal's monthly limit.** One night of today's checks costs $3.52, so $20 a month runs about six nights. With
   step 32 the main jobs run every night and the AI ones in turn, about $1 a night. I recommend **$30 a month**, so every
   night runs.
3. **Email.** Make a Resend account, verify a sending address on producerstudio.app, and set `RESEND_API_KEY` and
   `MAIL_FROM` on Railway. I recommend yes before the first members: without it, nobody is warned before their AI runs
   out or their space is deleted.
4. **Connect Claude or ChatGPT to a space once,** before step 33. It's on your list already, about five minutes.
5. **Whether to stop between steps.** I recommend stopping once, after step 31, to look at the first fortnight of nights
   and Operator → Live site together, as we agreed for the rehearsal.

The website work that lets members in is not in this roadmap and not mine to start: installing the Accounts plugin with
Producer switched on, sending "trialing", and publishing the new wording (drafted in the MeYouSocial Website session,
waiting for your yes there).

## Sources

- [Riverside, what's new](https://riverside.com/university/product-updates) (9 to 16 December 2026)
- [Submagic changelog](https://submagic.canny.io/changelog) (16 December 2026)
- [OpusClip 4.0](https://www.opus.pro/blog/opusclip-4-0) (2 November 2026)
- [VEED changelog](https://changelog.veed.io) (17 December 2026)
- [ElevenLabs Dubbing v2.5](https://elevenlabs.io/blog/eleven-dubbing-v2-5) (15 December 2026)
- [Black Forest Labs release notes](https://docs.bfl.ml/release-notes) (FLUX 3.1 Video, 9 December 2026)
- [Google Flow agent, early access](https://www.unite.ai/google-flow-agent-enters-early-access-for-multi-step-video-production/)
  (15 December 2026)
- Descript, Kapwing and CapCut: nothing dated in the window.
- Producer's own code at b2bac33, its `docs/server-status.md` and `docs/integrations/agents.md`, and the list in the
  weekly write-up
