# The next roadmap, steps 35 to 39: before the first members, and after them

*Written 21 December 2026, the day step 34 went live. Status: **approved 21 December with every recommendation** ("Approved with every recommendation, start step 35 and keep going without intervention from me"): steps 35 to 37 straight through, then a stop before 38. Step 35 is live as `f4144bd` with desktop 0.11.0 released; step 36 as `c67f723`; step 37 as `edc09b3` (pushed 21 Dec, 21:57 UTC). Stopped before step 38, as agreed.
Steps 30 to 34 are in [roadmap-steps-30-34.md](roadmap-steps-30-34.md).*

## The short version

Thirty-four steps are live. The live site's own numbers show that you are still the only person using Producer: in four
weeks no space was made, no free trial began and no AI app was connected. What lets people in is website work and your
decisions, not Producer's code. So this roadmap is smaller than the last ones. It fixes the things a first member would run
into, it keeps the costs inside their limits, and it shows people what Producer is for. Then one step the market moved
towards this week.

| Step | What you get | Size | Cost to run |
|---|---|---|---|
| **35. The Windows app catches up** | Steps 31 to 34 in the Windows app (desktop 0.11.0): the first screen, the trial line, videos by link from your AI chat and a brand kit from your website. | small | none |
| **36. A rehearsal that lasts the month** | The same checks for about half the money, so the nights still have turns at the end of a month. | small | saves about $1.50 a night |
| **37. Backups you have seen work** | A copy of the database and the files every night, kept somewhere else, and restored into a test copy once a week to prove it works. | small to medium | a few dollars a month for storage |
| **38. Producer shows itself** | Short demo videos of the main jobs, made by Producer from public-domain recordings, for meyousocial.com's Producer page and the directory listings. Remade when a feature changes. | medium | a few dollars of the server's AI, once |
| **39. A rough cut before the money is spent** | A video from an idea shows a rough cut first: the voice, the music and a quick picture of each scene, in about a minute for cents. You change what's wrong, and only then are the drawings and AI clips made. | medium | cents for the rough cut; saves whatever a wrong scene would have cost |

## What I found

### On the live site (Operator → Live site and Nightly rehearsal, read today)

- **One space did anything in four weeks: yours.** No space was made and no free trial began. Over four weeks it
  uploaded 11 minutes of video, picked shorts once, wrote eight scripts, assembled 12 videos, made 53 AI clips and
  rendered 22 exports. Exports took about 1.5 times the video's length, and nothing waited to start in the last three weeks.
- **No AI app is connected** (counted since 16 December), so steps 13 and 33 haven't been used yet.
- **Nobody can arrive yet.** As before: the website's Accounts plugin isn't installed, it doesn't send "trialing", and the
  new wording is waiting for your yes in the MeYouSocial Website session.
- **The rehearsal will run out of money for December this week.** By the 21st it had spent $18.86 of the $30. One Neon
  turn cost $4.73 by itself, because a drawn scene costs the most. With $11.14 left for ten nights, the nights after
  about the 24th run without the AI turns.
- **The night of 20 December failed on the website turn.** It was a mistake in the brief that the turn built (a scene
  kind the brief doesn't allow). It was fixed on the 21st (a3bf201), and the 22 December night should show it passing.
  The 21 December night passed (Papercut, Rules and suggested rules, $3.30).

### In Producer's code and docs

- **The Windows app is four steps behind.** 0.10.0 came out on 18 December. Steps 31 to 34 have gone to the website
  since then. The app already carries the browser that reading a website needs, so all four can work there.
- **No backup has been seen restored.** The database is Railway's Postgres and the files are in S3. Nothing in the repo
  makes a copy, and I can't see what Railway's plan keeps. Before the first members' work is on it, a backup should be
  restored once, on purpose.
- **Unchanged and still yours:** code signing (without it the app can't update itself and Windows warns), the S3 CORS
  setting, and VoiceStudio's port. VoiceStudio 0.5.8 still trusts every program on the computer, and closing that needs a
  change from VoiceStudio's makers.

### In the market (since 18 December)

- **More AI video tools work inside the chat:**
  - CapCut's plugin in ChatGPT (live 30 November) makes drafts, captions, trims and reformats from a description, then
    opens the project in CapCut.
  - Synthesia's videos can be pinned in ChatGPT's sidebar (17 December), and it has had a Claude connector since 18 November.
  - HeyGen's MCP got a new video model (18 December; reported only by a third party).
  - Runway's MCP swaps a person in a video for someone in a reference picture (15 December).
  - Riverside's MCP moves files in and out (24 November).

  Producer already does what these do for its own jobs, since steps 13 and 33. Nobody has connected one yet, so I'd add
  nothing here until someone does.
- **Re-speaking whole paragraphs is now normal.** Descript's Regenerate rewrites up to 1,200 characters at once, where it
  was 50 (18 December). Riverside's VideoDub Generate Mode does the same from the transcript (9 December). I still don't
  recommend it (see "Not in this roadmap"), but Edit my recording will be compared with it.
- **Check it before it's made.** Synthesia's Syren lets you review the brief, script and avatar before the first draft and
  comment at a moment (8 to 15 December). Kling 4.5 Preview makes a cheap 480p draft before the 1080p final (14 December),
  and Canva's Dream Lab came back with 15 or more models (15 December). Producer shows a cost estimate before it draws, but
  not what the video will look like. That is step 39.
- **Kling 4.5 Preview** makes clips of up to 45 seconds in one go, with dialogue in 26 languages. For now its API is for
  enterprise customers and developers only.
- **Also:** Runway added cheaper Wan clips, sound effects and music models (7 to 16 December). Descript's November work
  included script lines as animated text and gradients in brand kits.
- **Nothing dated this month** from OpusClip, Kapwing, Adobe, Luma or Captions/Mirage.

## Why this order

- **35 first.** It is small, it needs nothing from you, and it gets the trial's first screen to people using the app.
- **36 next**, because the money runs out this week. After it, the January nights have turns all month.
- **37 before members.** Losing a member's work is the one mistake a new product can't take back.
- **38 when the website is nearly ready.** The videos go on the pages that will send people to Producer, so they are worth
  most just before those pages go live. It also gives the directory listings the screenshots and video they ask for.
- **39 last.** It follows the market, and it is the only step that adds a new feature.

## Step 35 in detail: The Windows app catches up

### What it is

Desktop 0.11.0, with everything since 0.10.0.

### How each part works

- **35a. What the app gets.**
  - The first screen for a new space and its four choices (step 31). The sample recording comes with the app, so it works
    offline.
  - The trial line ("Free trial: 9 days and $6.40 of AI left"), shown only for a space linked to a website space on a trial.
  - Videos by link and finished shorts for an AI chat (step 33). These are on the website's connection, because an AI app
    connects to producerstudio.app, not to a computer. The app's Settings → Agents points there.
  - **Fill in from your website** on the Brand kit page (step 34), with the app's own browser and the same address guard.
- **35b. Release.** GitHub's runner builds the installer, installs it on a clean Windows machine and runs the app's checks,
  as for 0.10.0. Nothing is run on this computer, where Smart App Control blocks unsigned builds. What's new lists what the
  app gained.

### Cost and risks

- Nothing to run.
- **Windows warns about an unsigned app**, as before, and the app still doesn't update itself.

## Step 36 in detail: A rehearsal that lasts the month

### What it is

The same checks, run more cheaply, so that $30 covers a whole month of nights with turns.

### How each part works

- **36a. Smaller drawn turns.** A drawing-style turn asks for two scenes of about 12 seconds, not three of about 20. Code
  checks the same things: every scene drawn, none stood in for, the style kept and the music's beat used. I estimate a drawn
  turn at about $2.50 rather than $4.73.
- **36b. Turns follow the code.** Each turn remembers the commit it last passed on. A feature whose code hasn't changed
  since then waits twice as long before its next turn. A feature whose code changed in a deploy moves to the front, so a
  change is checked the next night.
- **36c. The month's money spread evenly.** Each night's share is what is left over the nights left, as now. A night
  that can't afford its most overdue turn takes the next one it can afford, rather than none.
- **36d. Shown on Operator.** Nightly rehearsal says what each turn cost last time, and when the month's money is expected
  to run out at the current rate.

### Cost and risks

- It saves money: I estimate about $2 a night, against $3.30 to $4.77 now. It stays within the limit you set.
- **A smaller drawing checks a little less.** Two scenes still show whether a style draws, keeps to the beat and isn't
  stood in for. A three-scene video is still made whenever a feature's code changes.

## Steps 37 to 39 in short

Each gets its own detailed plan when its turn comes.

**37. Backups you have seen work.**
- **Every night**, after the rehearsal, a copy of the database (`pg_dump`) and a list of every file in storage, kept in a
  second place for 30 days: a second S3 bucket, or another storage provider if you prefer.
- **Every week**, the rehearsal restores the newest copy into a throwaway database, opens it with Producer's own code,
  checks that the spaces, projects and files are all there, and then deletes it.
- **On Operator** a line says when the last copy was made and when one was last restored and checked. A failed one is the
  first thing on the Operator page, like a failed night.
- **Needs from you:** the second bucket (or an account elsewhere) and its keys on Railway. I'll also ask you to tell me
  what Railway's plan keeps, which I can't see.

**38. Producer shows itself.**
- **Five short videos, 30 to 60 seconds each:** Clean up a recording, Make shorts, Graphics over footage, a video from an
  idea, and a brand kit from your website. Each is the job done on the rehearsal's public-domain recordings, with Producer's
  own screens shown, captioned, in the MeYouSocial brand kit.
- **Made by Producer itself**, as a project in an operator space, so they can be remade with one press when a feature
  changes. The rehearsal's sheet of frames already checks the same jobs.
- **Where they go:** files and a poster frame for each, for the MeYouSocial Website session to put on the Producer page.
  The directory listings get the pictures and video they ask for. Producer's own first screen links to them.
- **You choose** which ones go on the website. Nothing is published from here.

**39. A rough cut before the money is spent.**
- **Why:** a trial member has $10 of AI, and one drawn scene can cost more than a dollar. Today a wrong scene is found only
  after it has been drawn.
- **After the script step, a rough cut comes first.** It has the voice (or the narration's timing, if the voice is still to
  come), the music on its beat and the captions. Each scene is a quick picture of what it will show: the stock photo or
  library clip it would use, the layout with its words, or, for a drawn or AI scene, a sketch frame and a line saying what
  will be drawn. It takes about a minute and costs cents.
- **You change what is wrong in place:** comment on a moment, change a scene's words, its picture, its shot or its style, or
  drop it. Only the scenes you changed are sketched again.
- **Make it** draws and makes the clips for the scenes as they now stand, with the cost estimate beside the button, as
  today. A scene that hasn't changed since the rough cut isn't asked about again.
- **Agents get it too:** an AI chat can ask for the rough cut, show its picture and make the video once it has been
  checked.
- **The rehearsal** makes a rough cut every night (no AI beyond the script), and checks that every scene has a picture and
  that the timing matches the finished video's.

## Not in this roadmap

- **Dubbing on ElevenLabs v2.5, and cheaper AI clips (FLUX 3.1 Video, PixVerse V7).** As before: worth adding once a member
  uses dubbing or clips and their cost matters. In four weeks only your space made clips.
- **Changing a line of the transcript in your own voice and face** (Descript, now a paragraph at a time; Riverside). It
  still makes up a real person's voice and mouth. Cuts, retakes and cutaways cover most of what it's used for. If members
  ask for it, it is a decision for you, not a step.
- **Kling 4.5 clips.** Worth a look when its API is open to everyone and when members use AI clips.
- **Closing VoiceStudio's port.** It needs an option from VoiceStudio's makers. Asking them for it is a good idea, and the
  next VoiceStudio update is when to check.
- **Code signing, macOS and Linux builds.** Your decision and accounts, as before.
- **More for AI chats** (file downloads, results shown in the chat). Not until somebody has connected one.
- **A phone app, avatars, eye-contact correction, remote guests.** For the same reasons as before.

## Your decisions

1. **The order.** I recommend 35 to 39 as listed.
2. **The rehearsal's limit for the rest of December.** $11.14 is left for ten nights. Either leave it, so the last week runs
   without AI turns until step 36 is live, or raise it to $40 for December only. I recommend leaving it: step 36 is small and
   comes second.
3. **Where backups go** (step 37): a second S3 bucket in another region with the same provider, or a different provider. I
   recommend a different provider, so one account problem can't take both.
4. **Whether to stop between steps.** I recommend going straight through 35 to 37, then stopping before 38 to see how far
   the website has got.

The website work that lets members in is still not in this roadmap and not mine to start: the Accounts plugin with Producer
switched on, "trialing", and the new wording, which is waiting for your yes in the MeYouSocial Website session.

## Sources

- Producer's live site, Operator → Live site and Nightly rehearsal, read 21 December 2026 at about 19:30 UTC.
- Producer's own code at 7fae2cb: `docs/server-status.md`, `docs/desktop.md`, `docs/voicestudio.md`.
- [Descript changelog](https://feedback.descript.com/changelog) (Regenerate, 18 December 2026; November roundup, 7 December)
- [Riverside, what's new](https://riverside.com/university/product-updates) (9 to 21 December 2026)
- [Synthesia updates](https://www.synthesia.io/updates) (8 to 18 December 2026)
- [Runway changelog](https://runway.com/changelog) (7 to 16 December 2026)
- [Kling 4.5 Preview](https://technode.global/2026/12/15/kuaishou-kling-4-5-preview-subscribers/) (14 December 2026)
- [Canva Dream Lab](https://kompozy.io/news/canva-video-youtube-shorts-dream-lab) (15 December 2026)
- [CapCut in ChatGPT](https://routenote.com/radar/capcut-launches-chatgpt-plugin-for-ai-powered-video-editing/) (30 November 2026)
- [HeyGen and Seedance 2.6](https://digg.com/ai/a3dausoq) (18 December 2026, a third party's report only)
- Nothing dated in December: OpusClip, Kapwing, Adobe Premiere and Firefly, Luma, Captions/Mirage.
