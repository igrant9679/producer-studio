// Producer Studio weekly writeup → .docx. The content is the data below; edit it and run:
//   node weekly-writeup.cjs <output.docx>
// (needs the `docx` npm package on the module path)
const fs = require('fs')
const {
  AlignmentType, BorderStyle, Document, Footer, HeadingLevel, LevelFormat, Packer, PageNumber, Paragraph, ShadingType,
  Table, TableCell, TableRow, TextRun, WidthType,
} = require('docx')

const UPDATED = '12 December 2026'
const PERIOD = '20 November to 12 December 2026'

// ---------------------------------------------------------------- content

const AT_A_GLANCE = [
  ['20 Nov', 'Help gets a Music library tab', 'Live'],
  ['21 Nov', 'Media library: 20 AI songs, 10 AI-drawn animations, 10 full-motion clips', 'Live'],
  ['21 Nov', 'Watch a clip before adding it; Make it your own', 'Live'],
  ['22 Nov', 'In your brand (title, narrative text, logo over a clip); branded export covers', 'Live'],
  ['23 Nov', 'Producer uses the library by itself (songs, clips, brand stamp)', 'Live'],
  ['24 Nov', 'The composer plays in tune; swap a video’s music for a library song', 'Live'],
  ['24 Nov', 'Stock pictures checked by the AI before they are used', 'Live'],
  ['24–25 Nov', 'Flow-style clips: flowing scenes and long shots', 'Live'],
  ['25 Nov', 'Voice Studio on VoiceStudio 0.5.8', 'Live'],
  ['25 Nov', 'Desktop app 0.7.2, 0.7.3 and 0.7.4', 'Published'],
  ['26 Nov', 'Sign-up from meyousocial.com, memberships, sign-in links', 'Live; switched on 26 Nov'],
  ['26 Nov', 'Server AI members-only; a welcome step after in-app sign-up', 'Live'],
  ['26 Nov', 'Flowing joins cut cleanly; captions use the script’s words', 'Live'],
  ['27 Nov', 'OpenRouter as an AI provider', 'Live 28 Nov; needs your OpenRouter key'],
  ['28 Nov', 'Sign-up only through meyousocial.com (your decision)', 'Live 28 Nov'],
  ['6 Dec', 'Research: four videos on AI video editing and motion graphics; a roadmap', 'Done'],
  ['6 Dec', 'Plan for “Edit my recording”', 'Approved 6 Dec'],
  ['6 Dec', '“Clean up this recording” (Edit my recording, part 1 of 3: the cut)', 'Live 6 Dec'],
  ['6 Dec', '“Polish the voice” (Edit my recording, part 2 of 3: the sound)', 'Live 6 Dec'],
  ['6 Dec', 'The look, captions, and New video → Edit my recording (part 3 of 3)', 'Live 6 Dec'],
  ['6 Dec', 'Plan for “Graphics over footage” (roadmap step 2)', 'Approved 6 Dec'],
  ['6 Dec', 'Graphics over footage, part 2a (of 3): the moments and graphics beside the speaker', 'Live 6 Dec'],
  ['6 Dec', 'Graphics over footage, part 2b (of 3): where you are in the frame, never covering your face, the whole screen', 'Live 6 Dec'],
  ['7 Dec', 'Graphics over footage, part 2c (of 3): pictures your AI draws over the footage, priced and off by default', 'Live 7 Dec'],
  ['7 Dec', 'Plan for “A finish check” (roadmap step 3)', 'Approved 7 Dec'],
  ['7 Dec', 'A finish check, part 3a (of 3): the checks by code and their fixes', 'Live 7 Dec'],
  ['7 Dec', 'A finish check, part 3b (of 3): your AI looks at the frames, priced and asked for per check', 'Live 7 Dec'],
  ['7 Dec', 'Plan for “Memory” (roadmap step 4): rules for the space, and a graphics library', 'Approved 7 Dec'],
  ['7 Dec', 'Memory, part 4a (of 3): rules for the space, followed by every AI', 'Live 7 Dec'],
  ['7 Dec', 'Memory, part 4b (of 3): the graphics library, every graphic put on kept and offered first', 'Live 7 Dec'],
  ['7 Dec', 'Memory, part 4c (of 3): rules suggested from corrections you make again', 'Live 7 Dec'],
  ['8 Dec', 'Plan for “Motion-graphics breadth” (roadmap step 5): named shots, glow and depth for 3D, reveals on the beat, new styles', 'Approved 8 Dec'],
  ['8 Dec', 'Motion-graphics breadth, part 5a (of 4): named shots for AI-drawn scenes', 'Live 8 Dec'],
  ['8 Dec', 'Motion-graphics breadth, part 5b (of 4): glow and depth of field for 3D scenes, a Finish choice', 'Live 8 Dec'],
  ['8 Dec', 'Motion-graphics breadth, part 5c (of 4): reveals on the music’s beat', 'Live 8 Dec'],
  ['8 Dec', 'Motion-graphics breadth, part 5d (of 4): Pixel art, Neon, Papercut and 3D chart', 'Live 8 Dec'],
  ['8 Dec', 'Plan for “Cut-outs, websites, physics and maths” (roadmap step 6)', 'Approved 9 Dec'],
  ['9 Dec', 'Windows app 0.8.0: everything on the website since 0.7.4', 'Released 9 Dec'],
  ['9 Dec', 'Step 6, part 6a: maths in drawings (formulas, graphs, Blackboard maths)', 'Live 9 Dec'],
  ['9 Dec', 'Step 6, part 6b: physics in drawings (things that fall, bounce, stack and swing)', 'Live 9 Dec'],
  ['9 Dec', 'Step 6, part 6c: a website as B-roll (a public page recorded as a scroll)', 'Live 9 Dec'],
  ['9 Dec', 'What’s new: a banner of the changes since you were last here, and this week’s', 'Live 9 Dec'],
  ['9 Dec', 'Step 6, part 6d: the speaker cut out (graphics behind you, new backgrounds)', 'Live 9 Dec'],
  ['9 Dec', 'Windows app 0.9.0: maths, physics, a website as B-roll, What’s new and the cut-out', 'Released 9 Dec'],
  ['10 Dec', 'The cut-out on a still: see the edge in a second or two before cutting out a whole clip', 'Live 10 Dec'],
  ['10 Dec', 'Research and the next roadmap (steps 7 to 12), with the plan for step 7: shorts from one recording', 'Approved 10 Dec'],
  ['10 Dec', 'Step 7, part 7a: shorts from one recording (your AI picks the moments, each becomes a 9:16 short)', 'Live 10 Dec'],
  ['10 Dec', 'Step 7, part 7b: each short’s frame follows you when you move', 'Live 10 Dec'],
  ['10 Dec', 'Step 7, part 7c: punch-in zooms at the cuts and the moments that matter', 'Live 10 Dec'],
  ['11 Dec', 'Step 7, part 7d: export all your shorts at once (and their captions kept clear of the apps’ buttons)', 'Live 11 Dec'],
  ['11 Dec', 'Step 8, part 8a: Ready to post, the titles, description, chapters, hashtags and captions for an export', 'Live 11 Dec'],
  ['11 Dec', 'Step 8, part 8b: three thumbnails for each export, checked at the size people see them', 'Live 11 Dec'],
  ['11 Dec', 'Step 8, part 8c: the post kit (one zip with everything a post needs) and posts for every short; step 8 complete', 'Live 11 Dec'],
  ['11 Dec', 'Step 9, part 9a: cutaways (a few seconds of footage of what you are talking about) from free stock', 'Live 11 Dec'],
  ['11 Dec', 'Step 9, part 9b: a cutaway’s footage from your media library, or an AI clip with its price shown first', 'Live 11 Dec'],
  ['11 Dec', 'Step 9, part 9c: cutaways at the end of Edit my recording and in shorts; step 9 complete', 'Live 11 Dec'],
  ['11 Dec', 'Step 10, parts 10a and 10b: Record now (camera, screen, or both) with a teleprompter and Write it for me', 'Live 11 Dec'],
  ['11 Dec', 'Step 10, part 10c: the desktop app’s own screen chooser and zooms to where you were working; desktop 0.9.1', 'Live 11 Dec (desktop 0.9.1 released at 3:50 pm)'],
  ['11 Dec', 'Step 11, part 11a: captions translated into other languages, each its own caption track, all of them in the post kit', 'Live 11 Dec'],
  ['11 Dec', 'Step 11, part 11b: Producer hears about 100 languages and tells which one you speak', 'Live 11 Dec'],
  ['11 Dec', 'Step 11, part 11c: dubbing, a Gemini voice speaking the translated captions on their own track', 'Live 11 Dec'],
  ['11 Dec', 'Step 12: Send to Publisher (12a, Publisher takes the video in; 12b, Producer sends it); every step of the roadmap is built', 'Live 11 Dec'],
  ['12 Dec', 'Windows app 0.9.2: other languages, translated captions and dubbing', 'Released 12 Dec'],
  ['12 Dec', 'Step 13, part 13a: let an agent drive Producer (connect Claude to a space; it reads and edits your projects)', 'Live 12 Dec'],
  ['12 Dec', 'Step 13, part 13b: an agent can finish the job: shorts, exports, the words to post, share links and Send to Publisher', 'Live 12 Dec'],
  ['12 Dec', 'Step 13, part 13c: connect Claude, ChatGPT or Claude Code by signing in, with no key to copy; step 13 complete', 'Live 12 Dec'],
  ['12 Dec', 'Step 14, Cuts you can trust: cuts in speech placed by listening to the sound, and checked afterwards', 'Live 12 Dec'],
  ['13 Dec', 'Step 15, Recipes: save how you like a video edited and run it on up to twenty recordings', 'Live 13 Dec'],
  ['13 Dec', 'Step 16, Conversations: the video shows whoever is talking, with a camera each or one for everybody', 'Live 13 Dec'],
]

const SECTIONS = [
  {
    title: 'The media library (21–24 November)',
    intro: 'A shared library of ready-made music and clips that anyone can drop into a video, made once on the server and available in every space.',
    bullets: [
      ['What’s in it: ', '20 instrumental songs made with Google’s Lyria, 10 animations drawn by AI in ten drawing styles, and 10 eight-second full-motion clips from Gemini. An operator makes them once (Operator → Media library).'],
      ['Try before you add: ', 'Listen to a song or Watch a clip, with sound, before putting it on the timeline at the playhead.'],
      ['Make it your own: ', 'redraw an animation in your brand kit’s colours and fonts (only the render, no AI cost), or remake any item for your video’s topic on the space’s own keys.'],
      ['In your brand: ', 'a library clip goes on the timeline with an optional title, a line of narrative text and your logo stamp, in your brand’s fonts and colours. This replaced the animation redraw as the main way to brand a clip, after you found the redraw barely changed the animations.'],
      ['Better sound: ', 'library clips now play with a fitting library song instead of the video model’s own sound, which sounded out of tune.'],
      ['Copyright filter: ', 'if Google blocks a song for sounding like an existing piece, it is asked for once more as an original composition.'],
    ],
  },
  {
    title: 'Producer uses the library by itself (23 November)',
    bullets: [
      ['Music: ', 'a new video starts with the library song that suits the brief’s tone, or one you pick and hear in the brief. It is cut or looped to fit and set to the right loudness.'],
      ['Clips and brand: ', 'library clips can appear in scenes, and your logo stamp goes on the video when the brief asks for it.'],
      ['Brand kit: ', 'the brief now reads the open space’s brand kit, so the logo stamp and caption look are right for a brand-new video.'],
    ],
  },
  {
    title: 'Music',
    bullets: [
      ['In tune: ', 'the composer’s instruments no longer waver on held notes. The detuning and off-pitch overtones that made them sound out of tune are gone.'],
      ['Swap the music: ', '“Use as this video’s music” replaces a finished video’s music with any library song. The version before stays in Versions.'],
      ['Help: ', 'the editor’s Help (the ? key, and the Help buttons) has a Music library tab that explains where the tracks are and how to add them.'],
    ],
  },
  {
    title: 'Branded export covers (22 November)',
    bullets: [
      ['Export → Cover → Brand the cover: ', 'your title in the brand’s headline font and your logo over the cover frame. It becomes the export’s thumbnail.'],
    ],
  },
  {
    title: 'Stock pictures that fit (24 November)',
    bullets: [
      ['Checked before use: ', 'free stock photos and clips are now looked at by the space’s AI before they go in a scene. A scene that searched for “person stretching by window” no longer gets a water tower.'],
      ['Shown in the wizard: ', 'each scene says briefly what the AI passed over and why.'],
      ['Fewer empty searches: ', 'when a search finds nothing, shorter versions of it are tried.'],
    ],
  },
  {
    title: 'Flow-style clips (24–26 November)',
    intro: 'Two brief options under Full motion, both off by default, built on Gemini Omni.',
    bullets: [
      ['Flowing scenes: ', 'an AI clip that follows another starts on that clip’s frame, so the shots continue from one to the next.'],
      ['Long shots: ', 'a long scene’s clip is extended turn by turn, up to 30 seconds, instead of being slowed down or frozen.'],
      ['Fixed after your paper boat test (26 Nov): ', 'the half-second crossfade at flowing joins laid two nearly identical moving pictures on top of each other, which is the blur you saw. Flowing joins now cut straight to the next clip on the exact frame it starts from.'],
      ['Captions: ', 'captions now always use the script’s own words, timed to the voice. The paper boat film had captioned “a wide, calm pond” as “a wide compound”.'],
    ],
  },
  {
    title: 'Voice Studio on VoiceStudio 0.5.8 (25 November)',
    bullets: [
      ['Licences: ', 'accept a voice model’s licence in the app when the model needs it.'],
      ['Sound effects: ', 'made from a description on a computer with an NVIDIA graphics card, and from the website through a linked desktop.'],
      ['Voice changer: ', 'changes the voice of a recording while keeping its delivery.'],
      ['How it’s said: ', 'tell a line how to be delivered (its emotion).'],
    ],
  },
  {
    title: 'Desktop app releases (all published 25 November)',
    bullets: [
      ['0.7.2: ', 'in-tune music, your brand on videos, and stock pictures that fit.'],
      ['0.7.3: ', 'the media library in the desktop app, through its link to producerstudio.app. Items work offline once they have been fetched.'],
      ['0.7.4: ', 'Voice Studio on VoiceStudio 0.5.8.'],
    ],
  },
  {
    title: 'Sign-up and memberships (26 November)',
    bullets: [
      ['From the website: ', 'meyousocial.com can sign members up. A signed call makes the member’s Producer Studio space and account, keeps the membership’s plan, status and seats, and hands out a one-time sign-in link that lasts 15 minutes.'],
      ['From the app: ', 'a space made in the app can get a membership. Its owner goes to the website with a claim, and the membership lands on that space.'],
      ['Seats: ', 'a membership’s seats cap the space’s members plus pending invites. Your decision: 1 seat for Member, Contributor and Steward, and 2 for Founder (the owner plus one person).'],
      ['Welcome step: ', 'after signing up in the app, a new account chooses a plan (once memberships are on), adds its own AI key, or continues free.'],
      ['Members-only server AI: ', 'switching on the server’s AI now needs a membership. Operators are exempt, and spaces that already had it keep it.'],
      ['Switched on: ', 'you set the signing secret on Railway on 26 November, and a signed test call from here passed. The website session is building the WordPress side.'],
    ],
  },
  {
    title: 'OpenRouter as an AI provider (live 28 November)',
    intro: 'Asked for in all four apps. Live since 28 November; the server’s shared key starts working once you add it on Railway.',
    bullets: [
      ['Keys: ', 'a space’s own OpenRouter key is used first. Without one, a space that picks OpenRouter runs on the server’s shared key, as the server’s AI: members only, and you pay for it.'],
      ['Scope: ', 'all writing AI can run through OpenRouter: the writer, Producer scripts, the editor assistant and AI-drawn animation. Pictures, clips, music and voices keep their current providers.'],
      ['Models: ', 'Settings → AI lists OpenRouter’s current models with prices per million tokens, offering only models that can give structured answers. The default is the newest Claude Sonnet on the list (anthropic/claude-sonnet-5.5 today).'],
      ['Costs: ', 'the Usage page shows the dollars OpenRouter actually charged for each request, not an estimate. The monthly limits still apply.'],
      ['Operator → AI: ', 'chooses what spaces that picked nothing run on. It stays on Claude, and can switch to OpenRouter only once the shared key is set.'],
      ['Desktop: ', 'OpenRouter works there with the person’s own key only.'],
    ],
  },
  {
    title: 'Sign-up only through meyousocial.com (live 28 November)',
    intro: 'Your decision, passed on by the website session: “Send them to meyousocial.com.” Everyone signs up through the website for now.',
    bullets: [
      ['The sign-up page: ', 'producerstudio.app/signup takes people to the membership page (meyousocial.com/membership) instead of making a free account. The sign-in page’s “Create an account” link goes there too.'],
      ['Invitations keep working: ', 'someone invited to a space still makes their account in the app, with the address the invitation went to, so members can bring in their team up to their seats.'],
      ['Welcome step: ', 'no “Continue free” option. Accounts made by the website arrive with their space and membership already in place.'],
      ['Free trials: ', 'start on the website, which gives a trial member their Producer Studio space at once. The server’s AI runs for them during the trial, a cost you accepted.'],
      ['A switch to reopen it: ', 'set APP_SIGNUP=open on Railway and in-app sign-up works as before.'],
    ],
  },
  {
    title: 'Research: AI video editing and motion graphics (6 December)',
    intro: 'You asked whether the granular editing shown in four YouTube videos can go into Producer. I watched all four (full transcripts and about 75 frames) and compared them with Producer’s code. Nothing has shipped in Producer since 28 November; this section is analysis and a plan.',
    bullets: [
      ['The short answer: ', 'yes, most of it, and Producer already has more of the engine than the videos assume. What it lacks is the process around the engine: plan before building, approve stills before animating, have the AI check the finished video, and remember corrections.'],
      ['Jason Cooperson, 80 minutes: ', 'Claude drives Premiere Pro one step at a time: a rough cut from word-timed speech, voice polish, a colour grade, graphics laid over the footage, sound effects where graphics land, music, review, export. His first-pass graphics were plain by his own words; the polished look took many rounds.'],
      ['Duncan Rogoff, 19 minutes: ', 'the best thinking of the four. Six jobs: the cut; a “beat map” (a graphic only for a number, a list or something you can picture); the look, from reference screenshots; the motion, with stills approved first; B-roll, effects and sound; and a check where the AI watches the finished video. He says his first full edit used about $445 of AI at list prices.'],
      ['Two motion-graphics videos: ', 'libraries of named visual styles and shot recipes, 3D charts and product models, pixel art, Blender renders, real physics, glow and depth-of-field passes, maths animation, and changes timed to the music’s beat. The clips are showcases, so expect cherry-picking.'],
      ['Producer already has: ', 'cutting by silences, filler words and transcript; colour with curves, LUTs and adjustment layers; grain, glow and colour-fringing effects; captions, sound effects and fitted music; chat edits with about two dozen tools; AI-drawn motion graphics in 15 styles, including 3D, Blender and Lottie.'],
      ['Producer lacks: ', 'finding retakes; graphics laid over someone’s talking footage (its AI graphics are full scenes in videos made from an idea); a beat map and approval stills; a check of the finished video; memory of corrections; a cut-out of the speaker (needs a tool installed on the server); physics, pixel art, maths animation and timing to the beat.'],
      ['Cautions: ', 'cost has to be designed in, because the server’s AI is yours to pay for members; the tools in the videos need their licences checked before anything is bundled; and “copy this video’s style” is a copyright risk, best limited to pacing and structure.'],
    ],
  },
  {
    title: 'The roadmap that came out of it',
    intro: 'In the order I would build it. Each step ships on its own.',
    bullets: [
      ['1. Edit my recording: ', 'retakes, pauses and filler words cut; the voice polished; one look; captions. Each step approved. Planned in detail below.'],
      ['2. Graphics over footage: ', 'a beat map, stills on real frames for approval, then transparent animated overlays with a sound effect on arrival.'],
      ['3. A finish check: ', 'the AI watches the export and fixes only the faulty second.'],
      ['4. Memory: ', '“save this note as a rule for this space”, and a graphics library per space that reuses approved graphics.'],
      ['5. Motion-graphics breadth: ', 'named shot recipes, a glow and depth-of-field pass for 3D, reveals timed to the beat, and a few new styles.'],
      ['6. Later: ', 'a cut-out of the speaker, website capture as B-roll, physics and maths animation.'],
    ],
  },
  {
    title: '“Edit my recording”: the plan (approved 6 December)',
    intro: 'The full plan is on GitHub beside this document: plans/edit-my-recording.md on the reports branch. You approved it with my recommendations: it starts from New video and from the editor’s right-click menu, you approve each step, and zoom on jump cuts is off to start with.',
    bullets: [
      ['What it is: ', 'you give Producer a recording of yourself talking; it gives back a clean edit with your own voice and face. Producer’s existing “from recordings” path does something else: it narrates screen recordings with an AI voice.'],
      ['The cut: ', 'a transcript with the proposed cuts struck through, each with its reason (“said again at 0:14”, “pause, 1.8 s”). You can play any cut, switch any off, then apply. Code finds the candidates; the AI only decides which take to keep, from text, which costs cents.'],
      ['The sound: ', 'hum and hiss removed when there is some, loud and quiet words evened out, and the level set to the online standard. The original is kept.'],
      ['The look and captions: ', 'three stills of your own frame in three looks to pick from, then captions in your brand’s style.'],
      ['Where it starts: ', 'a third choice under New video, and “Clean up this recording” on a clip in the editor. It works on the desktop app too.'],
      ['Size: ', 'three parts that ship separately: the cut (large), the sound (medium), the look, captions and the four-step screen (medium).'],
    ],
  },
  {
    title: 'Live: “Clean up this recording” (part 1 of 3)',
    intro: 'The cut, the first of the three parts. Deployed on 6 December (“deploy”) while no jobs were running; the live site has the new menu entry and the planning step.',
    bullets: [
      ['Where: ', 'right-click a video or sound clip in the editor and choose “Clean up this recording…”. (Since part 3, also New video → Edit my recording.)'],
      ['What it finds: ', 'a line said again (your AI picks which take stays, or keeps both when the repeat was meant), a few words said twice in a row, pauses of half a second or more (a short breath is kept at each side), and filler words such as “um”.'],
      ['How you check it: ', 'every cut is listed with its reason (“said again at 0:10”, “pause, 2.4 s”). Switch off a whole kind or a single cut, press “Hear it” to play from just before a cut to just after it, and see how long the clip will be. Apply makes every cut as one change: one undo puts it all back.'],
      ['Without an AI: ', 'it still works; every repeated line keeps its last take and the dialog says to check those before applying.'],
      ['Tested: ', 'new tests for finding the cuts, the server step (with a stand-in AI, no AI and a failing AI) and the dialog; all of Producer Studio’s tests pass. Tried in a local copy on a computer-voiced test recording: the plan, Hear it, switching pauses off, Apply and Undo all worked.'],
      ['Fixed on the way: ', 'the clip’s right-click menu ran off the bottom of the window, so its last entries could not be reached. It now fits and scrolls on short windows.'],
      ['Not tested yet: ', 'real recordings. The finder has only seen made-up speech; your two or three recordings with real stumbles are the test that matters.'],
    ],
  },
  {
    title: 'Live: “Polish the voice” (part 2 of 3)',
    intro: 'The sound, step 2 of “Clean up this recording”. Deployed on 6 December (“deploy”) while no jobs were running; the live site has the new step and its route.',
    bullets: [
      ['Where: ', 'after you apply the cuts (or skip them), the same dialog moves on to “Step 2 of 2: the sound”.'],
      ['What it does: ', 'measures the background noise in the pauses between your words, removes rumble always and hiss or hum only when there is some, evens out loud and quiet words gently, and sets the level to the online standard (-16 LUFS, peaks under -1.5 dB).'],
      ['What it tells you: ', 'what it measured and what it did, in plain words: “Background noise at -54 dB in the pauses: removed”, or “A quiet room: no noise to remove”, and the level before and after.'],
      ['How you check it: ', '“Play before” and “Play after” play the same six seconds at the same loudness, so you hear the cleaning, not just “louder”. Then “Use the polished voice” or “Keep the original”.'],
      ['Nothing is lost: ', 'the polished sound is a new copy in the library; the original file is untouched. Using it swaps every piece of the clip at once, and one undo puts the original sound back.'],
      ['Tested: ', 'new tests on a made-up noisy recording (the gap between words and pauses grows by about 8 dB and the level lands on -16 LUFS) and on a quiet one (level only), plus the dialog and the clip swap. All of Producer Studio’s tests pass. Tried in a local copy on a test recording with noise added: it measured the noise at -48.7 dB and removed it, took the level from -20.2 to -16 LUFS, swapped the polished sound into all 9 pieces left by the cuts, and one undo put the original back.'],
      ['Not tested yet: ', 'real recordings. The noise settings were tuned on computer speech under made-up noise; real rooms may want other numbers.'],
    ],
  },
  {
    title: 'Live: the look, captions and New video → Edit my recording (part 3 of 3)',
    intro: 'The last part of “Edit my recording”. Deployed on 6 December (you said “deploy when it’s done”) while no jobs were running; the live site has the new steps, the New video entry and the route that remembers a space’s look.',
    bullets: [
      ['Where it starts: ', 'New video → “Edit my recording” (also a third card in the Producer wizard). Upload a recording or pick one from the library; Producer makes a project the recording’s own size, puts the recording on it and opens the editor on the four steps. Right-clicking a clip still works too.'],
      ['Step 3, the look: ', 'four stills of your own frame: no look, and three looks (Clean Pop, Soft Skin, Warm Gold to start). The look you chose last time in this space comes first, marked “your last look”. The look goes on one adjustment layer over the recording only, so footage after it is not tinted, and you can change or delete it like any layer.'],
      ['Step 4, captions: ', 'captions from what is said, in your brand kit’s caption look and body font, on the recording only. They use the transcript even after the voice was polished. A sound-only recording skips the look and goes straight to captions.'],
      ['The end: ', 'a list of what was done (“The cut: 9 stretches cut, 16 s in all”, “The look: Clean Pop…”, “Captions: 8 lines…”). It is an ordinary project from then on; Undo takes back each step.'],
      ['Help: ', 'the editor’s Help has a new “Edit a recording” tab explaining where it starts and the four steps.'],
      ['Tested: ', 'new tests for the looks offered, the layer covering the recording and nothing after it, the brand caption look, the remembered look per space (members only), and the dialog’s steps 3 and 4. All of Producer Studio’s tests pass. Tried end to end in a local copy: New video → From library → the editor on step 1 → 9 cuts → voice polished → Clean Pop → captions → the list of what was done → one undo removed the captions and kept the rest.'],
      ['Not tested yet: ', 'real recordings, and how the three looks suit real faces and rooms. The stills make a poor fit easy to see; tell me which looks to offer instead.'],
    ],
  },
  {
    title: '“Graphics over footage”: the plan (approved 6 Dec)',
    intro: 'Step 2 of the roadmap. The full plan is on GitHub beside this document: plans/graphics-over-footage.md on the reports branch. You approved it with all five recommendations (“approved, start 2a”); all three parts are live, below.',
    bullets: [
      ['What it is: ', 'on a recording of someone talking, Producer finds the moments worth a graphic (a number, a list, a comparison, a term) and lays animated graphics beside the person, appearing as the words are said, each with a soft sound.'],
      ['Three steps, each with a yes: ', 'a beat map (the moments marked in the transcript, each with what it would show and why); stills of each graphic on the person’s own frame; then everything on the timeline at once, as ordinary editable text and shapes. One undo takes it all off.'],
      ['Cheap by design: ', 'the AI reads text only to pick the moments (cents), and looks at one still once to find which side of the frame is free. The graphics themselves are built from text and shapes in the brand’s fonts and colours: no rendering and no AI cost.'],
      ['Built on what exists: ', 'Producer’s full-screen diagrams (steps, bars, compare, timeline, a big number), its entrance animations and its sound effects on graphics; the new part is drawing them in a panel beside the speaker.'],
      ['AI-drawn graphics later: ', 'pictures that text and shapes can’t make, drawn with a transparent background, as a separate part, off by default and priced per moment (a full-screen 3D drawn scene cost about $4.35 on 14 November).'],
      ['Size: ', '2a, the beat map and text-and-shape graphics (large); 2b, never covering the face and a whole-screen layout (medium); 2c, AI-drawn graphics (large).'],
    ],
  },
  {
    title: 'Live: “Graphics over footage”, part 2a (of 3)',
    intro: 'The moments and the graphics beside the speaker. Deployed on 6 December (you said “deploy when it’s done”) while no jobs were running; the live site has the new route and the new dialog.',
    bullets: [
      ['Where it starts: ', 'right-click a recording on the timeline and choose “Add graphics…”, or press “Add graphics next” at the end of Edit my recording. A recording with no transcript is transcribed first.'],
      ['Step 1, the moments: ', 'your AI reads what is said (text only, so it costs cents) and picks the moments worth a graphic: a number, a list, a comparison, figures for a bar chart, a few dates, a term. Each shows its time, what it would show and why. Graphics are kept at least 15 seconds apart; the ones too close are listed but switched off. Switch any on or off, change what it shows or its words, or add one where the playhead is.'],
      ['Step 2, the stills: ', 'each graphic drawn on your own frame, finished. Drop one, move it to the other side, or make it a band across the lower part.'],
      ['Step 3, on the timeline: ', 'a card in your brand kit’s colours and fonts, each line appearing as it is said, a soft sound as each graphic appears (a tick box turns it off). They are ordinary text and shapes on their own tracks, above the footage and below the captions; one Undo takes them all off.'],
      ['Without an AI: ', 'it still works: the numbers and spoken lists (“first… second… finally”) a program can find are offered, and the dialog says your AI would pick better. Numbers said in words count too (“ninety nine dollars” becomes $99).'],
      ['Fixed before it shipped: ', 'in the local check the first graphics drew Producer’s full-screen diagrams shrunk into the panel, and their smallest words came out 12 pixels high on a 720p video, too small for a phone. The panel now has its own layout: the smallest text is 30 pixels at 1080p (about twice as big as before), and each line is one piece of text, so a list adds about half as many tracks.'],
      ['Tested: ', 'new tests for finding the moments, cleaning the AI’s answer, spacing, where graphics sit and when they show, the most a graphic may hold staying inside its card at a readable size on wide, tall and 720p videos, the server step (with a stand-in AI, no AI and a failing AI) and the dialog. All of Producer Studio’s tests pass. Tried in a local copy: the moments found $90 and $99 (the second switched off for spacing), a number and a list on the stills, both put on with their sounds, and one Undo took everything off.'],
      ['Not tested yet: ', 'real recordings with numbers and lists in them (your test footage), and how the AI picks moments on a real key: the local copy had no AI key, so only the program’s fallback ran.'],
      ['Not in 2a: ', 'finding the free side of the frame by itself; that came in part 2b, below.'],
    ],
  },
  {
    title: 'Live: “Graphics over footage”, part 2b (of 3)',
    intro: 'Where you are in the frame, never covering your face, and a whole-screen layout. Deployed on 6 December (you said “start 2b, deploy when it’s done”) while no jobs were running.',
    bullets: [
      ['Where you are: ', 'when you choose “Add graphics…”, your space’s AI looks once at the recording (the ten small frames Producer already keeps for the timeline) and says where you are in the frame. The answer is kept with the recording, so it is never asked twice. Without an AI that can see pictures, Producer guesses from the picture itself: the part of the frame that is detailed and moving is you, a still bookshelf behind you is not.'],
      ['The free side: ', 'side panels start on the side away from you. If you fill the middle of the frame, the graphics go in a lower band instead, below your face. The stills say which it was: “Your AI looked at the recording…” or “A guess from the picture… Check each still.”'],
      ['Never covering your face: ', 'a still whose graphic would cover your face says so under it (“This covers your face: move it to the other side, or make it a band or the whole screen”), and the note goes away when you move it.'],
      ['The whole screen: ', 'a third choice on each still beside Side panel and Lower band: the graphic fills the screen for its moment while your voice goes on, with larger text. Your AI suggests it rarely (at most one every two minutes), for a list or comparison that needs the room.'],
      ['Tested: ', 'new tests for reading where the person is from frames (left, right, the middle, a still bookshelf, an empty picture), the free side, the face check, the whole-screen card and its text size, and the server step: the picture guess kept on the recording, the AI asked once and its answer reused, an AI that cannot see pictures falling back to the guess, and another space’s file refused. All of Producer Studio’s tests pass. Tried in a local copy with a test recording: a grey wall with a moving test pattern on the right as the “person”. The stills said “A guess from the picture… you seem to be on the right of the frame, so side panels go on the left”, both panels started on the left, moving one to the right showed the face warning (gone again when moved back), Whole screen filled the frame with larger text, both went on the timeline, and one Undo took them off.'],
      ['Not tested yet: ', 'the AI’s look on a real key (the local copy has no AI key, so only the picture guess ran) and real recordings of you. The face check assumes the recording fills the video’s frame; if it doesn’t (a recording placed small, or a different shape), the check is left out.'],
    ],
  },
  {
    title: 'Live: “Graphics over footage”, part 2c (of 3)',
    intro: 'Pictures your AI draws over the footage, for what text and shapes can’t show. Deployed on 7 December (you said “start 2c, deploy when it’s done”) while no jobs were running. Graphics over footage is now complete.',
    bullets: [
      ['What it is: ', 'a new kind of moment, “A picture (AI-drawn)”: something you describe that can be pictured but not written, such as an object or a process with things in it. Your AI suggests at most two in a recording, and they start switched off, because drawing costs money. Any moment can be made a picture with Edit, by describing what to draw.'],
      ['The price first: ', 'the list says what one picture costs on your space’s animation model (on Claude Opus 5.5, roughly $1.20 each; an estimate, since drawings over footage are shorter than a drawn scene and not yet measured), and that it takes a few minutes.'],
      ['The still, on a press: ', 'on the stills, a picture shows where it will go and a “Draw it” button with the price. Your AI writes the drawing once, checks its own frames, and the still appears over your own frame, so you see exactly how it sits beside you. Nothing else is spent until you put the graphics on; “Draw it again” makes a new one.'],
      ['Over the footage, not in a box: ', 'in a side panel the drawing sits straight over the video, with no card behind it: it is drawn on a clear background, like a sticker with an outline, so it reads over light and dark pictures. On the whole screen it sits on a solid card. A picture is never a lower band (too small to draw in); with neither side of the frame free it takes the whole screen.'],
      ['On the timeline: ', 'when you put the graphics on, each picture’s animation is made at the length it is on screen (a transparent video), then everything goes on at once; one Undo takes it all off. The drawing’s code stays on the server; the editor only gets the still and the finished video.'],
      ['Tested: ', 'new tests for what a picture is, where it may go, how its video is fitted in its box, the price shown, drawing the still and rendering the animation in a real browser here (a transparent still and a transparent video came out, and the code was not sent to the editor), another space being refused its drawing, and the AI’s pictures arriving switched off. Four rules were broken on purpose and a test caught each. All of Producer Studio’s tests pass. In the editor here: making a moment a picture shows the price, its still says “Not drawn yet” where it will go, “Put the graphic on” waits until it is drawn, a lower band isn’t offered for it, and Draw it without an AI key says plainly why it couldn’t.'],
      ['Not tested yet: ', 'a picture drawn by a real AI: the local copy has no AI key, so the drawing steps ran with a stand-in that always draws the same boat. The first real picture on the live site will show how good the drawings over footage are and what one really costs; the price shown is an estimate until then.'],
    ],
  },
  {
    title: '“A finish check”, part 3a: the checks by code and their fixes (live)',
    intro: 'Step 3 of the roadmap; you approved the plan on 7 December with all five recommendations. Part 3a is live (“ok, deploy when it’s done”). The plan is plans/finish-check.md beside this document.',
    bullets: [
      ['Where it starts: ', 'a “Check this video” button when an export is ready and beside each earlier export, a “Check it when it’s done” tick box in the export dialog, a Check button on the Exports page, and “Open and check it” at the end of Producer’s make-a-video (that one checks the timeline, since nothing is exported yet). A “Finish check” button in the top bar of the editor opens it again.'],
      ['What it finds on the timeline, at once and free: ', 'a flash of black between clips, a sliver of a clip a few frames long, a cut inside a word, a caption too fast to read, a caption showing words that are no longer heard, text off the edge of the frame or outside the TikTok, Reels and Shorts safe zone on a vertical video, letters the font can’t draw, a graphic over your face, a caption over a graphic, and a stand-in card left where a clip failed.'],
      ['What it finds in the file, on the server, free: ', 'black or frozen picture and missing sound that the timeline doesn’t explain (a fade to black, a still picture or a pause in the clip itself are not reported), sound that clips, and loudness far from the usual level.'],
      ['The fixes: ', 'each finding comes with its fix for that second (trim the gap, remove the sliver, move the cut to the edge of the word, keep the caption up longer, move the text inside, move a graphic off the face, lift the captions). You tick the ones you want and they go on at once as one Undo. “Show me” puts the editor at that second with the clip selected; text and graphic fixes show a still before and after. Faults in the file are fixed by exporting again (with the loudness set when that was ticked), and the new export is checked when it’s done.'],
      ['Changed from the plan: ', 'caption words are compared with the transcripts of the clips heard on the timeline, not a new transcript of the export: free, instant, and it catches captions of words that were cut. “Sound effects louder than the voice” is not in 3a. A fault in the file means exporting the whole video again; rendering only the changed seconds (part 3c) waits until whole exports prove slow, as you chose.'],
      ['Tested: ', '32 new tests: the rules on the timeline, the fixes and that each lands, a real file made with a black second, a still stretch and a silent second (each found where it was put, and none reported when the clip itself is black, still and silent there), only an editor of the space can ask, and the dialog (findings in time order, fixes as one Undo, Show me, Export again, and saying when the file itself is fine). Every rule was broken on purpose and a test caught each. In the editor here, on a project with faults planted (a cut inside a word, a two-frame sliver, a caption up for 0.3 s, a title off the edge): all four were found with their fixes, the exported file was reported fine, two fixes went on together (removing the sliver also cleared the two cuts at its edges), Undo took them off, and Show me went to the second.'],
      ['Not yet: ', 'rendering only the changed seconds (part 3c), built only if whole exports prove slow, as you chose.'],
    ],
  },
  {
    title: '“A finish check”, part 3b: your AI looks at the frames (live)',
    intro: 'For what code can’t judge. You asked for it to be priced and offered per check; it is never run on its own.',
    bullets: [
      ['The button: ', 'in the finish check of an exported video, “Have the AI look at the frames”, with roughly what it costs on your space’s AI beside it before you press it: about 8 cents for a one-minute video and 28 cents for ten minutes on Claude Opus 5.5 (an estimate until real runs measure it). On the desktop with your own Claude it says “on your own Claude plan”. A space with no AI is told where to set one up instead. It is counted on the Usage page like every AI call.'],
      ['What it sends: ', 'one frame every two seconds, nine to a sheet (a ten-minute video is 34 sheets; a long one spreads its frames to fit 40), each frame big enough to read a caption’s words, with what is said at each second and what the code’s checks already found, so it doesn’t repeat them.'],
      ['What it looks for: ', 'text you can’t read over the picture, a word misspelt on screen, a picture that looks broken (stretched, upside down, black bars, a glitched frame), a jarring jump in colour between two clips. Each comes back at its second in the list, marked “The AI saw”, and what it isn’t sure of is marked “worth a look”.'],
      ['Its fixes: ', 'a misspelt word on one title or caption on screen at that second comes with its fix (“Change ‘Retreival’ to ‘Retrieval’”), ticked and made like the others, with one Undo; the rest have Show me. If the AI can’t look (a busy or rejected key), it says so plainly, and the other checks stand on their own.'],
      ['Tested: ', '18 new tests: which frames go on which sheet, the price, a real file laid out on sheets by ffmpeg and checked for size, a stand-in AI answering with a misspelt title (found with its fix), the AI failing, no AI, and someone outside the space refused; and in the editor, the price, the list, the fix and Undo, and the failure message. Every new rule was broken on purpose and a test caught each. In the editor here: with no AI it says where to set one up, with a key the price shows beside the button, and a rejected key gives a plain message with “Ask the AI again”.'],
      ['Not tested yet: ', 'a real AI looking at a real export: this computer has no AI key. The first look on the live site will show how good it is and what it really costs.'],
    ],
  },
  {
    title: '“Memory”, part 4a: rules for the space (live)',
    intro: 'You approved the plan with all five recommendations. Part 4a is built and live; the graphics library (4b) and rules suggested from corrections (4c) come later, as you chose.',
    bullets: [
      ['Saving a rule: ', '“Save as a rule” sits beside the rewrite box’s “Or tell it what to change…” (after the rewrite comes back), under each message to the assistant, beside the brief’s “Notes for the writer”, and in Voice Studio’s writer. The box holds your words as typed; “Word it as a rule” has your space’s AI turn them into one short instruction (about a tenth of a cent); you choose where it applies: everywhere (the default), writing, graphics, cutting recordings, drawings or the finish check. Saved, it says “Every AI in this space follows it from now on.”'],
      ['The assistant offers one: ', 'when you say “remember that” or repeat a correction, it answers with a card (“Save as a rule: Always write the product as Data 360?”). Nothing is saved until you press it.'],
      ['Settings → Rules for the AI: ', 'each rule in plain words, where it applies, who saved it, when and from where (“from the rewrite box, in Launch video”), with a switch to turn it off, edit and delete. Any editor can save a rule; an owner, or whoever saved it, can change or delete it. Up to 30 rules a space; the page warns when a new rule looks like one already there.'],
      ['Every AI follows them: ', 'the writer, the assistant (all rules), the script, the graphics plan, the cut of a recording, the drawings and the finish check each get the rules for their area, added at the one door every AI call already goes through, so none can miss them. A rule switched off reaches none; one space’s rules never reach another’s. The AI is told your own words in a request win over a rule. A result made with rules says so: “Followed this space’s 3 rules”, which opens the list.'],
      ['Cost: ', 'the rules that are on are kept within 2,000 characters together (a rule that would pass it is refused, never cut off quietly), so at most about a quarter of a cent more per AI call on Claude Opus 5.5.'],
      ['Tested: ', '23 new tests: who may save, change and delete a rule; the 30-rule and 2,000-character limits; and that each AI gets only its own area’s rules (a graphics rule reaches the graphics plan and not the writer, “everywhere” reaches both, a rule switched off reaches none, another space’s never), at the real writer, assistant, script, graphics plan, cut of a recording, drawing and finish check; the assistant’s card saving nothing until pressed; and in the browser, the rules page, the Save box and the card. Each rule was broken on purpose 25 ways and a test caught every one. On this computer: a rule added and switched off on the Settings page, the warning for a rule like one already there, a rule saved from the brief’s notes, and a plain message when there is no AI to word it.'],
      ['Not tested yet: ', 'a real AI following a real rule: this computer has no AI key. The first rule you save on the live site will show it.'],
    ],
  },
  {
    title: '“Memory”, part 4b: the graphics library (live)',
    intro: 'Every graphic you put over your footage is now kept, and offered first the next time a video needs one like it.',
    bullets: [
      ['Kept by putting on: ', '“Put the graphics on” in Add graphics keeps each graphic in the space’s library: a number, a list, a comparison, a term, an AI-drawn picture, with how it was laid out and the video it came from. Putting the same one on again counts a use; it is never kept twice. The last step says what was kept (“1 new in your space’s graphics library”).'],
      ['Offered first: ', 'when Add graphics plans a new video, a moment that says the same thing as a saved graphic (the same number and words, the same term, a picture of the same thing) gets it, marked “From your library: saved 3 Dec”. Your AI is also shown the space’s 40 most used graphics and may pick one, but a pick is only reused when it fits what is said there (a saved “40%” is not used where “45%” is said). “Make a new one” takes a moment back to a graphic of its own.'],
      ['A picture from the library is free: ', 'it is not drawn again (about $1.20 saved each time on Claude Opus 5.5). At another length it is rendered again from its kept drawing, which needs no AI. Cards are drawn in your brand’s current colours, so a new brand changes old cards too.'],
      ['Browsing: ', 'Media → Graphics in the editor lists the space’s graphics, most used first and searchable; + puts one at the playhead. Library → Graphics lists them too, where an owner, or whoever kept one, can rename or remove it. Videos that use a removed graphic keep it. Up to 500 a space; past that the editor says what wasn’t kept.'],
      ['Tested: ', '16 new tests: keeping once and counting uses, who may keep, rename and remove, the 500 limit, a picture kept with its animation and drawing (and another space’s file refused), the graphics plan offering the saved graphic with and without an AI, a pick that doesn’t fit refused, and a saved picture rendered again at a new length by the real renderer with no AI asked; in the browser, the library marks, “Make a new one”, what is kept, the editor’s Graphics list and the Library tab. Every new rule was broken on purpose 36 ways and a test caught each (two got past at first; tests were added for them). On this computer: a price graphic put on, offered back from the library on the next plan, put on again from Media → Graphics, and removed from the Library tab.'],
      ['Not tested yet: ', 'a real AI picking a saved graphic, and a saved picture reused on the live site: this computer has no AI key.'],
    ],
  },
  {
    title: '“Memory”, part 4c: rules suggested from corrections (live)',
    intro: 'Producer now notices a correction you keep making and offers it as a rule, right where you made it. This finishes “Memory” (roadmap step 4).',
    bullets: [
      ['What counts: ', 'the same words in the rewrite box, or the same quick rewrite (Shorter, Punchier…), on another scene or video; the same request to Voice Studio’s writer on another script; the same notes for the writer in another video’s brief; and a kind of graphic (number cards, list cards, pictures…) turned off every time Add graphics offered it, in three videos. Asking again on the same scene is trying again, so it counts once.'],
      ['What you see: ', 'a small card: “You’ve asked for this twice, in “Launch video”. Save it as a rule, so every AI in the space does it without being asked?” with the rule as it would be saved (“Keep the narration short.”, “Don’t put list cards over the footage.”). Save as a rule… opens the usual save box, filled in and set to the right area; Not now means that one is never suggested again. Settings → Rules for the AI lists every suggestion waiting.'],
      ['Cost and privacy: ', 'found by Producer itself, with no AI and no cost. A space keeps its last 300 corrections and only the last 90 days count; they are deleted with the space. A viewer is offered nothing. The assistant’s messages are not kept (most are edits like “split here”, not corrections); it still offers a rule itself when you ask it to remember something.'],
      ['Tested: ', '19 new tests: what counts as the same ask (“less formal” is not “more formal”; “don’t use jargon” is “no jargon”), the twice and three-videos thresholds, the same scene counting once, Not now and a saved rule stopping a suggestion for good, a rule already there stopping it, who may keep, see and put aside, the 300 kept, deletion with the space; in the browser, each of the four places keeping its correction and showing the card, and the rules page. Every new rule was broken on purpose 37 ways and a test caught each (three got past at first; tests were added for them). On this computer: a number card turned off in Add graphics brought the card up on the Done step (“You’ve turned off number cards in 3 videos”), saved as a graphics rule from it; on the rules page, “Not now” put the other suggestion aside.'],
      ['Not tested yet: ', 'the rewrite box and Voice Studio’s writer on the live site with a real AI (this computer has no AI key; the tests stand in for the AI’s reply).'],
    ],
  },
  {
    title: 'Plan for “Motion-graphics breadth” (roadmap step 5, approved)',
    intro: 'Four things that make the drawn scenes and graphics look made by a motion designer. The plan is in plans/motion-breadth.md on this branch. You approved it on 8 December with all five recommendations; all four parts are live (below), so the step is complete.',
    bullets: [
      ['Named shots: ', 'eight shots (Push in, Pull back, Orbit, Build up, Count up, Side by side, Follow the path, Hero). The script writer picks one for each drawn scene and you can change it. Each gives the drawing AI a ready-made, smooth camera move instead of one made up each time.'],
      ['Glow and depth of field for 3D: ', 'accents glow softly and product shots keep the subject sharp against a soft background, in the three 3D styles and in Blender. 3D is drawn on the server’s processor, so the extra render time is measured before anything ships; the target is no more than half as long again.'],
      ['Reveals on the beat: ', 'when a video has music, a diagram’s parts, a list’s items, graphics over footage and a drawing’s entrances land on the nearest beat if it is within 0.15 s, so the words still lead. The beats come from the composer (which already works out its tempo and then throws it away) or from the music’s waveform (Producer can already detect beats). Free: no AI.'],
      ['New styles: ', 'pixel art, neon, papercut and a 3D chart style. No fonts or images are bundled, so there are no new licences.'],
      ['Your decisions: ', 'who picks the shot (the writer, and you can change it: recommended); how much slower 3D may get (up to half again, recommended); on the beat on by default with music (recommended); which styles; the order (5a shots, 5b glow and depth, 5c beat, 5d styles; 5c could go first).'],
    ],
  },
  {
    title: '“Motion-graphics breadth”, part 5a: named shots (live)',
    intro: 'Each AI-drawn scene can now have a named camera shot, so its camera moves the way a motion designer’s would instead of being made up each time.',
    bullets: [
      ['The eight shots: ', 'Push in, Pull back, Orbit, Build up, Count up, Side by side, Follow the path and Hero. Push in, Pull back and Orbit need a camera that moves round the subject, so they are offered for the 2D, 3D and Blender styles but not for Lottie motion graphics; the other five work in every drawing style.'],
      ['Who picks: ', 'the script writer picks one for each drawn scene from the shots its drawing style can use, and never the same shot in two scenes in a row; it may leave one to Producer when none fits. In Producer’s script, a drawn scene has a Shot choice beside “On screen”, with “Let Producer choose” and a line saying what the chosen shot does. Changing the shot means the scene is drawn again; changing only the description keeps the shot.'],
      ['How it works: ', 'one table of camera moves runs in every drawing page (2D, 3D) and in the Blender scenes, so a shot looks the same in each. The drawing AI is told the shot and given a ready-made camera to call; a 2D camera never shows past the edge of the drawing, and a 3D camera never goes under the ground. A space’s own rules still win over a shot. Help in the editor has a Shots tab.'],
      ['Cost: ', 'nothing extra: the shot is a few lines in the drawing request, and a scene already drawn with the same description and shot is reused.'],
      ['Tested: ', '21 new tests: which shots each style can use, no shot twice in a row, the camera’s moves (its push in, the orbit’s pan, the hero rising from low, following a path, never showing the edge), the same moves in the Blender harness as in the drawing pages, what the drawing AI is told, a shot reaching the drawing and a new shot drawn again while an unchanged one is reused; in the browser, the Shot choice, what each shot says, and the Help tab. Every new rule was broken on purpose 40 ways and a test caught each (two got past at first; tests were added for them). On this computer: a 3D scene and a 2D scene were drawn through five of the shots and looked at frame by frame.'],
      ['Not tested yet: ', 'a real AI drawing a scene with a shot: this computer has no AI key. Production has one, so the first video you make there will show it.'],
    ],
  },
  {
    title: '“Motion-graphics breadth”, part 5b: glow and depth of field for 3D (live)',
    intro: 'A 3D scene can now be finished the way a motion designer would: glowing parts glow, and in a product shot the subject is sharp against a softer background.',
    bullets: [
      ['Three finishes: ', 'Clean (sharp all over, no glow), Soft glow (glowing parts glow softly, everything stays sharp) and Cinematic (a soft glow, and the subject in focus with what is far in front or behind it softer, the painted background a little soft too). Each 3D style has its own: 3D studio is Cinematic, 3D clay Soft glow, 3D isometric Clean (it is a diagram), Blender Soft glow. 2D drawings and Lottie motion graphics have none.'],
      ['Your choice: ', 'in Producer’s script, a 3D scene has a Finish choice beside its Shot, with “The style’s own” first. Changing the finish keeps the drawing: the scene is only rendered again at the next assembly, with no AI and no cost, only the render’s time. Help in the editor has the tab “Shots and finish”.'],
      ['What the drawing AI is told: ', 'which finish the scene has, that Producer adds the effect afterwards (so it never builds its own), that only its “glow” materials glow, and how to say what stays sharp. A hero shot raises the glow for a moment as the subject lands.'],
      ['How much slower: ', 'you allowed up to half as long again. three.js’s own effects were measured first and left out: they doubled a frame’s time on the server’s processor. Producer’s own passes were measured on a small 3D scene at full HD: Soft glow takes 1.17 times as long as Clean, Cinematic 1.47 times (620 against 422 thousandths of a second a frame). The first version measured 1.9 times; making it fewer passes brought it under the limit. A small scene is the hardest case: the passes cost the same whatever the scene holds, so fuller scenes should come out nearer Clean.'],
      ['Also: ', 'a cheap glow for 2D drawings (a soft halo in a colour round what is drawn), which the Neon style in part 5d is built on. Blender scenes get the same finish through Blender’s own glow and camera focus.'],
      ['Tested: ', '18 new tests: each style’s own finish and a choice winning, what the drawing AI is told for 3D and Blender and nothing for 2D, the Blender scene getting its glow and focus, and in the real 3D renderer: no finish drawing exactly as before, glow lighting round what glows only, the subject staying sharp while the distance and the paper go soft (also when the shot names the subject, and for a subject drawn in lines), and the 2D glow. A finish reaching the drawing and another finish rendered again with no AI; in the browser, the Finish choice and the Help. One bug was found by the tests on the way: the finish chosen in the script was dropped when the video was made (fixed). Every new rule was broken on purpose 46 ways and a test caught each (four got past at first; tests were added for them). On this computer: a 3D scene was drawn in each finish and looked at frame by frame.'],
      ['Not tested yet: ', 'Blender’s glow and focus in real Blender (this computer does not have Blender; the harness was tested with a stand-in), and a real AI drawing a scene with a finish (production has a key, so the first 3D video you make there will show it).'],
    ],
  },
  {
    title: '“Motion-graphics breadth”, part 5c: reveals on the music’s beat (live)',
    intro: 'When a video has music, things now appear on the beat: the parts of a diagram, a list’s items, graphics over footage and a drawing’s entrances land on the beat near the word that names them.',
    bullets: [
      ['How far: ', 'a part moves at most 0.15 s, so the words still lead; a part with no beat that close stays on its word. Parts never bunch together, never come before the scene settles, and keep their order.'],
      ['Where the beat comes from: ', 'music composed for the video keeps the beat it was written on (the composer worked it out and threw it away before). A library song, your own music, or music composed before today has its beat read from the sound. No AI and no cost.'],
      ['Your switches: ', '“Time reveals to the music”, beside the music in the brief, on by default whenever there is music. It is also on the music clip’s panel in the editor, where off puts every part back on its word. Changed or moved the music? Right-click the music clip and choose “Retime to the music”: it moves only the parts Producer placed, and a part you moved by hand stays where you put it.'],
      ['Drawings: ', 'AI-drawn scenes are given the beat and land their entrances on it. The music is now made before the drawings so they can be. A drawn scene keeps the timing it was drawn with until it is drawn again, and its card on the script says so. Help in the editor: “Shots, finish and the beat”.'],
      ['Tested: ', '30 new tests: a part 0.1 s from a beat moving onto it and one 0.3 s away staying, order, gaps and the settle kept, the switch off changing nothing, Retime leaving a hand-moved part alone and keeping a part’s offset, a steady beat giving an even grid and a wobbly or busy one the raw beats, the composer’s beat coming through, a whole video assembled with the parts on the beat and the drawing given its beats; in the browser, the switches, the menu and the Help. Two bugs were found by the tests on the way: the switch in the brief was dropped when the video was made, and a freshly drawn scene lost its “drawn on the beat” mark (both fixed). Every new rule was broken on purpose 49 ways and a test caught each (four got past at first; tests were added for them).'],
      ['Also: ', 'a 5b test that checked the glow with depth of field was too tight (it failed when its whole file ran, on the old code too); its threshold was lowered and the break it guards is still caught.'],
      ['Not tested yet: ', 'how it feels on a real video: whether reveals on the beat read as cut to the music. A real AI drawing to the beat (production has a key).'],
    ],
  },
  {
    title: '“Motion-graphics breadth”, part 5d: four new drawing styles (live)',
    intro: 'Four more looks for AI-drawn scenes, chosen in the brief under “How AI-drawn scenes are drawn” like the others. This completes “Motion-graphics breadth”.',
    bullets: [
      ['Pixel art: ', 'chunky pixels on a small grid in a few colours, moving in little steps. Everything is drawn small and scaled up with no smoothing, so every pixel is a crisp square.'],
      ['Neon: ', 'glowing tubes and signs on a dark night backdrop, switching on along their path on their words. When there is music, the light flickers softly on the beat (a few percent, never a flash).'],
      ['Papercut: ', 'layers of cut paper, each casting a soft shadow on the ones behind; the back layers are a little soft and move less as the camera drifts, so the picture has depth.'],
      ['3D chart: ', 'bars, lines and pies as glossy 3D objects that grow to their values on the words that say them, each with its number counting up beside it and landing on the beat. It only shows figures the narration says. It is drawn in 3D, so its scenes take a few minutes each to render, and it has its own finish (Soft glow).'],
      ['Cost: ', 'nothing extra. They are drawn by your AI like any drawing, and nothing is bundled (no fonts, images or licences).'],
      ['Tested: ', '9 new tests, with exact pixels checked inside the drawing page: crisp blocks with sharp edges, cleared each frame; steps; the beat flicker on and after a beat and none without music; the count landing on the beat and exactly on its value; a near paper layer’s longer shadow, the back layers soft and moving less; each style’s recipe and colours; the picker and Help. Every new rule was broken on purpose 31 ways and a test caught each, first time. On this computer: a scene drawn by hand in each style and looked at frame by frame (my first chart sample ran off the top of the frame, so the AI is now told to scale the bars to fit and to grow each bar with its number).'],
      ['Not tested yet: ', 'a real AI drawing in these styles (production has a key, so the first video you make there in one will show it).'],
    ],
  },
  {
    title: 'Plan for “Cut-outs, websites, physics and maths” (roadmap step 6, approved)',
    intro: 'The four things the roadmap left for last, each a part that ships on its own. The full plan is plans/later-breadth.md on this branch. You approved it on 9 December with all five recommendations (“approved, start 6a, deploy when it’s done”); all four parts are live (next sections), so step 6 is complete.',
    bullets: [
      ['6a. Maths: ', 'formulas written out properly (fractions, powers, roots), graphs that draw themselves and values that slide along an axis, in drawn scenes. MathJax (Apache-2.0) in the drawing page; no fonts to bundle. Small to medium.'],
      ['6b. Physics: ', 'things in a drawn scene fall, bounce, roll and stack like real objects: a physics engine (matter.js for 2D, cannon-es for 3D, both MIT) works the motion out once and every frame reads it, so it is the same every time and still follows the words. Medium.'],
      ['6c. A website as B-roll: ', 'give Producer a page’s address and it records a smooth scroll through it, pausing on the parts the narration mentions, as a clip for a scene or over your footage. The server fetching pages is this step’s main security risk: private and internal addresses are refused, and that is written and tested first. Pages behind a sign-in are not supported. Medium to large.'],
      ['6d. The speaker cut out: ', 'Producer separates you from your background, so a graphic or headline can sit behind you, or the background can become a brand colour or a blur. Background removal has been wired since November but needs a tool installed on the server; this ships a small model with Producer so it works everywhere (its licence checked first). Measured before it ships: a minute of footage in no more than five minutes. Hair and fast hands will be the weak spots. Large.'],
      ['Cost: ', 'maths and physics nothing extra; a website free (a few cents if your AI picks the sections); the cut-out no AI and no fees, only the server’s time.'],
      ['Your decisions (taken): ', 'the order 6a, 6b, 6c, 6d; a cut-out model shipped with Producer; website sections chosen by code; a Blackboard maths style; physics in 2D and 3D.'],
    ],
  },
  {
    title: 'Step 6, part 6a: maths in drawings (live)',
    intro: 'When the narration states a formula, a graph or a number that changes, an AI-drawn scene can now write the formula properly and draw the graph, symbol by symbol and line by line as the words reach them. It works in every drawing style except Blender.',
    bullets: [
      ['Formulas: ', 'fractions, powers, roots, sums, integrals, Greek letters and chemistry (H₂O, H₂SO₄), typeset by MathJax, the program maths websites use. They are written on left to right as a hand would, each symbol fading in, and can have one part in the accent colour.'],
      ['Graphs: ', 'axes with numbered ticks that draw themselves on, curves traced from the left on their word, a dot that rides along a curve with its value beside it, shaded areas under a curve.'],
      ['Blackboard maths: ', 'a new drawing style made for it: chalk-white formulas and graphs on a dark green-black board, the brand’s accent only for what changes or matters. Pick it in the brief like the others.'],
      ['Honest numbers: ', 'the drawing writes only the formulas and numbers the narration or the script gives; it never invents one. If the AI writes a formula wrong (a missing bracket), the drawing stops and the AI is told what was wrong and fixes it, rather than red error text appearing in the video.'],
      ['Cost: ', 'nothing extra: drawn by your AI like any drawing. MathJax (free, Apache-2.0 licence) is bundled with Producer and loads only for scenes that use maths, on the website and in the Windows app.'],
      ['Tested: ', '6 new tests, five of them with exact pixels checked inside the drawing page: a formula stays inside its measured box, writes on from the left, a 1em square comes out exactly the size asked, its own colour is kept, a mistake stops the drawing with the reason; the graph’s axes, curve, dot and area in the right places, a curve with a gap (1/x) has no line across it; the sliding value lands on the beat. Plus the style, the script writer’s note and Help. Every new rule was broken on purpose 34 ways and a test caught each (four only after I added the missing test). All 2,441 tests pass. On this computer: a hand-drawn maths scene looked at frame by frame, which showed the square-root sign arriving after what is under it; fixed so it writes in order.'],
      ['Not tested yet: ', 'a real AI drawing a maths scene (production has a key, so the first video you make there with a formula will show it).'],
    ],
  },
  {
    title: 'Step 6, part 6b: physics in drawings (live)',
    intro: 'When things fall, bounce, roll, topple, stack or swing, an AI-drawn scene can now move them with real physics: blocks that tumble and pile up, balls that bounce, a pendulum that swings. It works in the 2D styles and on the 3D stage, in every drawing style except Blender.',
    bullets: [
      ['On the words: ', 'things are held where they are and let go, or appear, on the narration’s words (“then every task comes crashing down”), so physics still follows the script.'],
      ['The same every time: ', 'the motion is worked out once for the whole scene and every frame reads it, so a scene looks the same each time it is drawn and a redraw changes only what you asked for. It also moves the same at any video size.'],
      ['2D and 3D: ', 'in the flat styles, boxes (with a word or a picture on them), balls and shapes, floors, walls, pendulums and springs; on the 3D stage, boxes, balls and cylinders that tumble and settle with their shadows.'],
      ['Cost: ', 'nothing extra: drawn by your AI like any drawing. The two physics engines (matter.js and cannon-es, both free under the MIT licence) are bundled with Producer and load only for scenes that use them, on the website and in the Windows app.'],
      ['Tested: ', '7 new tests: a ball held until its word, its fall time, where it comes to rest, a box that is not there until it appears, a push of exactly 100 pixels a second, a pendulum that keeps its length, the same numbers when built twice and at twice the size; in 3D a fall, a ball of bounce 0 that stays down and one of 0.8 that bounces back, a quarter turn from a spin, a real three.js ball posed and drawn where it should be; the pictures checked to the pixel. Every new rule was broken on purpose 37 ways and a test caught each (one, a body drawn without its tilt, only after I added the test). All 2,448 tests pass. On this computer: a 2D scene of falling word blocks and bouncing balls and a 3D pile of tumbling cubes, looked at frame by frame; a 150-box 3D scene takes about 3 seconds to work out.'],
      ['Not tested yet: ', 'a real AI drawing a physics scene (production has a key, so the first video you make there with something falling will show it).'],
    ],
  },
  {
    title: 'Step 6, part 6c: a website as B-roll (live)',
    intro: 'Producer can now show a public web page: give it the address of your product, your shop or an article, and it opens the page in its own browser at the video’s size and records a smooth scroll that stops on the headings and pictures you name, as you say them.',
    bullets: [
      ['Where: ', 'in a video made from an idea, a scene’s On screen choice has “Show a website”; over a recording, a moment in Add graphics can be “A website”, in a side panel or over the whole screen.'],
      ['Your word first: ', 'you tick “This page is mine, or one I have the right to show in a video”. Nothing is recorded without it.'],
      ['Cookie banners: ', 'Producer clicks “Reject all” (or “Only necessary”); a banner with no such button is hidden.'],
      ['What it won’t do: ', 'get past a sign-in or a “prove you’re human” check. It says so in one sentence and the scene shows its words instead. Only public pages.'],
      ['Safety: ', 'Producer’s server fetches the page, so every address is checked: the page’s and every picture, script and call it makes. Anything pointing at the server itself, a private network or the cloud’s internal addresses is refused, nothing is downloaded, no pop-up opens, and there is a time and size limit.'],
      ['Where it stops: ', 'Producer stops on the headings and pictures whose words you say, for free. Tick “Let your AI choose where it stops” and your AI reads the page and your words instead (a few cents); if your AI isn’t available, Producer chooses and says so.'],
      ['Cost: ', 'nothing unless you ask your AI to choose the stops. A scroll of a few seconds takes about half a minute to record.'],
      ['Tested: ', 'the address checks first (11 tests, every kind of private address), then a real page served on this computer and recorded in the browser: the cookie banner declined, a hidden tracker and a call to a private network refused, no pop-up, the right size and length; a sign-in page, a human check and an error page each refused with their sentence. Two real public pages (Wikipedia and BBC News) recorded through the real checks, looked at frame by frame. Every new rule was broken on purpose 55 ways and a test caught each (five needed new tests first; one found a stopped recording left a half-written video behind on Windows, now fixed). 2,487 tests pass; one voice-engine timing check failed on this computer after a restart, and fails the same way on the version before 6c, so it isn’t from this change.'],
      ['Not tested yet: ', 'a website in a video on producerstudio.app (try one: next steps).'],
    ],
  },
  {
    title: 'Step 6, part 6d: the speaker cut out (live)',
    intro: 'Producer can now cut you out of your background on its own server, with nothing to install, so a graphic can sit behind you or your background can become something else.',
    bullets: [
      ['Remove background: ', 'the button on a video clip’s Smart tab now works on producerstudio.app and in the Windows app. Before, it needed a tool the server owner installed.'],
      ['New background: ', 'on the same tab, pick your brand colour, your own recording blurred, or a picture from the project, and press Replace the background. You appear over it; the recording stays underneath with its sound.'],
      ['Graphics behind you: ', 'right-click a title, graphic or picture that sits over your recording and choose “Put the person in front”. In Add graphics, a tick does the same for every whole-screen graphic as they go on.'],
      ['How it works: ', 'a small model made for cutting out people (MODNet, free under the Apache-2.0 licence) runs on the server’s processor. It works out your outline a few times a second and blends between, so the edge doesn’t flicker. One Undo takes any of it off.'],
      ['Speed: ', '10 seconds of 1080p took 33 seconds on this computer while it was busy, so a minute takes about 3.3 minutes (the target was 5). The video shows when it’s done; you can keep editing meanwhile.'],
      ['Weak spots, said in the app: ', 'hair and fast hands can come out soft, and it works best with one person filling a good part of the picture (in a test interview, a second person walking in was only partly kept). The message after each cut-out says so, and Help has a new tab, “Cutting out the person”. It won’t run on reversed, frozen or speed-ramped clips and says why.'],
      ['Cost: ', 'no AI and no fees; only the server’s time. The model adds 26 MB to Producer.'],
      ['Tested: ', 'the real model on a real interview clip (NASA, public domain): your face and shirt kept, the wall and a sign behind removed. The pacing, the blending, the sound, cancelling and a failure checked with a stand-in model; the three ways in from the editor checked click by click, and in the browser with the demo data. Every new rule was broken on purpose 58 ways and a test caught each (seven needed new tests first; one found that a cut-out you stopped could hang). All 2,534 tests pass, the voice-engine timing check included this time.'],
      ['Not built: ', 'the plan’s preview on a still before a whole clip is processed (the copy takes a few minutes and Undo removes it), and putting you in front of a side-panel graphic (side panels already sit away from you).'],
      ['Not tested yet: ', 'a cut-out on producerstudio.app with your own recording (next steps).'],
    ],
  },
  {
    title: 'What’s new: a banner of the changes (live)',
    intro: 'Asked for on 9 December (“add a What’s new banner that allows people to see what changes were made since they logged in, and/or for the week”). A slim banner at the top of the app names what went live since you last closed it, for example “3 new things since you were last here: A website as B-roll · Physics in drawn scenes · …”.',
    bullets: [
      ['The window: ', '“See what’s new” opens it, with two tabs: “Since you were last here” and “This week”. Each change has a plain sentence, when it went live (Today, Yesterday, Mon 8 Dec) and where to find it in the app. The account menu has “What’s new” to open it any time.'],
      ['Seen: ', 'closing the banner, or “Got it” in the window, marks everything shown as seen; the banner stays away until something new ships. It is kept on the account, so a phone and the Windows app agree. A new account sees only what ships after it was made.'],
      ['The list: ', 'this week’s 20 changes are in it, from Clean up this recording (6 Dec) to the banner itself. I add an entry with every change you would notice.'],
      ['Tested: ', 'the banner, the window and its tabs, Got it and the close button, the account menu, a server that can’t answer (no banner), and the account’s time only ever moving forward. Looked at in the browser with the demo data. All 2,497 tests pass except the voice-engine timing check that also fails on the version before (see 6c).'],
    ],
  },
  {
    title: 'The cut-out on a still (live)',
    intro: 'The one piece of 6d the plan promised and I hadn’t built: a preview before a whole clip is cut out, which takes about three minutes a minute. Asked for on 10 December (“roadmap and cut-out preview without needing intervention from me”). Deployed on 10 December (c1a22fc) while no jobs were running.',
    bullets: [
      ['Where: ', 'select a recording, open its Smart tab, and under New background press Preview on a still. In a second or two the frame under the playhead (or the clip’s middle) appears with the person cut out over the background you chose: your brand colour, the recording blurred, or a picture. Switching the background changes the preview straight away, with no new wait.'],
      ['Compare: ', 'Show the frame as recorded puts the original frame back, to compare the edge around hair and hands. Preview again at the playhead takes another frame. Nothing is added to the project; Replace the background still does the whole clip.'],
      ['How: ', 'the server cuts one frame out with the same model, at the same size, as the whole clip would get, so the edge is the one you will get. Only that frame of the file is read. One preview at a time per server, a minute’s limit, and it says so plainly when the server is busy.'],
      ['Also fixed: ', 'the Tools page still said Remove background was “Coming soon”; it now opens the editor like Stabilise does.'],
      ['Tested: ', '27 deliberate faults planted in the new code, all caught by the tests; the real model on the real interview clip (face and shirt kept, wall and sign gone), a stand-in model for the frame chosen, the sizes, the refusals and the busy and slow cases, and the panel’s buttons and backgrounds. Looked at in the browser on a local copy with the interview clip: the speaker came out in 1.4 s, and the blur measured exactly as the export draws it.'],
    ],
  },
  {
    title: 'Research and the next roadmap (10 December)',
    intro: 'You asked for the next roadmap. I compared what the strongest AI video tools sell in late 2026 (Descript, CapCut, OpusClip, Captions, Submagic, VEED, Riverside, Premiere, DaVinci Resolve, Runway, HeyGen, Synthesia) with what Producer does, from their 2026 release notes and creator reviews, and checked every gap in Producer’s code. The full write-up is on GitHub beside this document: plans/next-roadmap.md on the reports branch.',
    bullets: [
      ['The short answer: ', 'Producer already has most of what competitors headline (chat editing, reusable edits, transcript editing, studio sound, AI clips in the timeline), and three things none of them do (the AI checking the export, drawn animations in twenty styles, websites as B-roll). The gaps come after the edit: turning one recording into many posts.'],
      ['7. Shorts from one recording: ', 'the best moments of a long recording, each a captioned 9:16 short that follows the speaker, with punch-in zooms. Planned in detail, with five decisions for you.'],
      ['8. Ready to post: ', 'title, description, chapters and three thumbnails, replacing the “Coming soon” tiles.'],
      ['9. Cutaways: ', 'B-roll over talking footage where the beat map says so.'],
      ['10. Record in Producer: ', 'camera and screen with a teleprompter, straight into Edit my recording.'],
      ['11. Other languages: ', 'translated captions, the server hearing other languages, dubbing on the website.'],
      ['12. Publish: ', 'send finished videos to Publisher, which already posts to social networks.'],
      ['Not planned: ', 'lip-synced dubbing (needs graphics cards and the open models forbid commercial use), eye-contact correction and AI avatars.'],
      ['What creators complain about: ', 'credits they can’t predict, AI picks that miss the point, changes made without asking. The plan answers each: prices shown first, a reason beside every pick, nothing changes until you say yes.'],
    ],
  },
  {
    title: 'Conversations, roadmap step 16 (live)',
    intro: 'Deployed at 12:56 PM ET on 13 December (d1e9df5) while no jobs were running. For podcasts and interviews: Producer works out who speaks when, you name each person once, and the video shows whoever is talking.',
    bullets: [
      ['Where: ', 'Create new → Edit a conversation, or right-click a video clip and choose Frame the conversation.'],
      ['What you do: ', 'press play beside each person to hear a few seconds of only them, type their name, and check that the right face is chosen. Then press Frame it. It is one undo step.'],
      ['What you get: ', 'a cut just before each person starts, a split view when they talk quickly back and forth, and the names on the transcript and the clips. Click a clip to show somebody else, both, or everyone.'],
      ['If everybody had their own camera: ', 'pick two to six recordings. Producer lines them up by their sound, uses the clearest sound throughout, and cuts between the cameras.'],
      ['Shorts: ', 'Make shorts on that recording follows the conversation too.'],
      ['Cost and privacy: ', 'it runs on our server and uses no AI credit. It doesn’t recognise anybody. It only tells one voice from another, and the names are the ones you type.'],
      ['How well it tells voices apart: ', 'on a ten-minute NASA podcast I hadn’t used while building, 99.7% of the talking went to the right one of two people.'],
      ['How long it takes: ', 'about 8 minutes of work for an hour’s recording to tell the voices apart, measured on this computer. Writing down what is said takes longer than that, as it does today. I haven’t timed a whole hour, or the live server.'],
      ['Exports checked: ', 'on a 26-second interview, as one camera and as two, the sound stays in step with no break at the cut, and the second camera’s picture is on the right frame.'],
      ['Also fixed: ', 'the sidebar’s Create new menu was cut off in windows 1000 to 1200 pixels wide. A framed video keeps its shots when you change its shape, say from wide to tall. And Clean up this recording no longer takes one person repeating another’s line for a second take.'],
      ['Tested: ', '91 new tests, and 59 deliberate faults planted in the new code: 51 caught at once, the other 8 after I strengthened the tests.'],
      ['Not tested for real: ', 'a run on the live site, which needs your sign-in. And separate cameras. The public recordings I could use have one camera, so I made the second one from the first. More than two people has only been tried with made-up data.'],
      ['Worth knowing: ', 'a close shot enlarges the picture. From a 4K recording it stays sharp; from 1080p it gets softer, and Producer tells you when.'],
    ],
  },
  {
    title: 'Recipes, roadmap step 15 (live)',
    intro: 'Deployed at 12:51 AM ET on 13 December (571f1a1) while no jobs were running. Edit one recording the way you like it, save that as a recipe, and run it on the next one, or on twenty at once.',
    bullets: [
      ['What a recipe keeps: ', 'the cuts, zooms, voice polish, look, captions, graphics, cutaways, how many shorts, and whether to write the words to post.'],
      ['Saving one: ', 'Save as a recipe at the end of Clean up this recording, or in a clip’s right-click menu. It starts from what you did to that recording. You can also make one from the Recipes page in the sidebar.'],
      ['Running one: ', 'tick recordings in the Library and choose Run a recipe, or press Run on the Recipes page. One price for all of them shows first. You can close the tab while it works.'],
      ['What you get: ', 'a new project for each recording, with a list of what was done and what to look at. Cuts Producer isn’t sure of are left in and counted there. Nothing is exported until you press Export.'],
      ['Other work isn’t held up: ', 'recipes wait behind other jobs and always leave one place free on the server.'],
      ['Claude and ChatGPT: ', 'a connected AI app can list your recipes and run one that uses no AI. If a recipe uses your space’s AI, the app can’t start it. It tells you the price and gives you a link, and you press Run. That keeps the promise that an AI app never spends your AI money.'],
      ['Tested on real recordings: ', 'one recipe (pauses, fillers, zooms, voice, captions) on the same twelve public-domain recordings as step 14. All twelve finished. 136 cuts took 27 minutes of footage down to 23, and none removed a word from the transcript.'],
      ['How long it takes: ', 'about two and a half minutes of work per minute of recording on this computer, mostly writing down what is said. I haven’t timed it on the live server.'],
      ['Not tested for real: ', 'the steps that use AI (picking the best take, graphics, shorts). There is no AI key on this computer, so those were tested with stand-in answers only. Try one on a single recording before you run twenty.'],
      ['Worth knowing: ', 'pauses are found by sound alone. If a recording opens with silent pictures, the recipe cuts them. Leave Pauses out of a recipe for that kind of footage.'],
    ],
  },
  {
    title: 'Cuts you can trust, roadmap step 14 (live)',
    intro: 'Deployed at 10:04 at night on 12 December (bc14368) while no jobs were running. It makes the cuts in speech better everywhere they are made: Clean up this recording, Remove pauses, Make shorts, the transcript, and agents.',
    bullets: [
      ['The problem: ', 'the speech model says when each word starts and ends, but it gets this wrong, and it hides most pauses by stretching the word before them. So cuts landed inside words, and most pauses were never offered.'],
      ['What changed: ', 'Producer now listens to the sound itself and puts each word where the voice really starts and stops. Cuts go in the quiet, and a breath is kept before the words that stay.'],
      ['How I measured it: ', 'twelve public-domain recordings (NASA and other US government footage), the first 100 seconds of each, cleaned up the old way and the new way on this computer with the server’s speech model.'],
      ['Pauses found: ', '31 before, 96 now, of the 123 I counted from the sound.'],
      ['Cuts that went into a sound: ', '49 of 92 cut edges before, 14 of 204 now.'],
      ['Words that came back wrong or missing beside a cut: ', 'at 11 of 46 cuts before, 3 of 112 now. All three are in one space-to-ground radio recording where the same call is repeated.'],
      ['The finish check listens to the cuts: ', 'Check on an export now lists any word that sounds clipped. Play lets you hear it, and Fix gives it a little more room. Agents can do both.'],
      ['Recordings you already have: ', 'they are listened to once more the next time you cut them. Your words, corrections and speaker names stay, and videos you have already cut don’t change.'],
      ['What it can’t do: ', 'when someone runs two words together there is no quiet place to cut. A filler word like that is listed but left in, and the check only mentions it. The speech model also leaves out most “um”s, so those can’t be offered. A setting that brings some back also changed a real word (“hyper velocity” became “hyperbole”), so I left it out.'],
      ['Still open: ', 'these are recordings of other people in other rooms. Two or three of yours would tell us more.'],
    ],
  },
  {
    title: 'The next roadmap: steps 14 to 19 (approved; steps 14, 15 and 16 are live)',
    intro: 'You asked for the next roadmap once step 13 was live. I checked what Descript and OpusClip released in November and December, what one creator found when he replaced his editor with AI, and Producer’s own code. The full plan is on GitHub beside this document: plans/roadmap-steps-14-19.md on the reports branch.',
    bullets: [
      ['The short answer: ', 'Producer has the features; what it lacks is proof that they work well on real recordings. Reliability comes first.'],
      ['14. Cuts you can trust: ', 'most cuts are made at the times the speech model gives for each word, and those drift, so a word can lose a letter. Place every cut by the sound, check the joins afterwards, and measure both on real recordings. Planned in detail.'],
      ['15. Recipes: ', 'save how you like a video edited and run it on one recording or twenty, with one price shown first.'],
      ['16. Conversations: ', 'podcasts and interviews: Producer knows who is speaking, shows that person, and cuts between cameras.'],
      ['17. Find it in your footage: ', 'search for what is in a shot or what was said; cutaways use your own footage first.'],
      ['18. Review and approve: ', 'a link where someone leaves notes and presses Approve or Ask for changes.'],
      ['19. Learn from results: ', 'how each posted video did, back from Publisher, and used when picking the next shorts.'],
      ['Not in it: ', 'lip-synced dubbing, eye-contact correction, AI avatars, remote guests and more drawing styles.'],
    ],
  },
  {
    title: 'Let an agent drive Producer, part 13c (live)',
    intro: 'Deployed at 4:10 in the afternoon on 12 December (c481270) while no jobs were running. Step 13 is complete.',
    bullets: [
      ['What it adds: ', 'you connect an AI app by signing in, with no key to copy. Give the app Producer’s address; it sends you to a page here that says who is asking. Choose the space, choose read and edit or read only, and press Allow.'],
      ['Which apps: ', 'Claude, ChatGPT, Claude Code and other apps that speak MCP. Settings → Agents → Connect an AI app has the steps for each. ChatGPT couldn’t connect before this.'],
      ['In your control: ', 'a connection is for one space and has the same limits as a key. Remove it in Settings → Agents and it stops at once. One that nobody uses for 90 days signs itself out.'],
      ['Safety: ', 'the page shows where you will be sent back to, which an app can’t fake, and stops if an app asks to send you anywhere else. The app’s pass lasts an hour and is swapped for a new one each time; if an old one turns up again later, Producer treats it as copied, ends the connection and puts it on the Audit tab.'],
      ['Keys still work: ', 'for an app that can’t sign you in, or a script: Make a key, beside Connect an AI app.'],
      ['Also cleaned up: ', 'the readable copies of new keys that 13a had kept (see 13b below) were deleted from the database.'],
      ['Tested: ', '42 new tests, and 78 deliberate faults planted in the new code: 77 caught (one only after I tightened a test), and one that changes nothing, because an earlier check already blocks the same case. The real Claude Code signed in to a copy on this computer, and lost access when it was removed. Claude’s and ChatGPT’s own published details are accepted; signing in from either to the live site needs your account.'],
    ],
  },
  {
    title: 'Let an agent drive Producer, part 13b (live)',
    intro: 'Deployed at 2:57 in the afternoon on 12 December (b5c215a) while no jobs were running.',
    bullets: [
      ['What it adds: ', 'a connected AI app can now finish the job. “Find the three best moments in Tuesday’s recording, make them shorts, export them and write the posts” is one request.'],
      ['Shorts: ', 'the agent picks the moments; Producer’s own code checks them (length, whole lines, no overlaps) and makes each a captioned 9:16 project, as Make shorts does. It can follow the speaker.'],
      ['Words to post: ', 'titles, a description, chapters and captions go into Ready to post with the same checks as before. Words you have edited yourself aren’t written over unless you ask for that.'],
      ['Links and Publisher: ', 'it can make a link to share, and send a video to Publisher, where the post still waits for approval. It is told to do either only when you ask: anyone with a share link can watch the video.'],
      ['A flaw in 13a, fixed: ', 'a new key was meant to be kept only as a fingerprint, but the guard against doing a request twice also kept a readable copy in Producer’s own database for about a day. It no longer does. If you made a key before 2:57 pm on 12 December, remove it and make a new one.'],
      ['Tested: ', '15 new tests and 43 deliberate faults planted in the new code, all caught (one only after I tightened a weak test). On a copy on this computer, an agent made a project, exported it and shared it.'],
    ],
  },
  {
    title: 'Let an agent drive Producer, part 13a (live)',
    intro: 'Deployed at 1:48 in the afternoon on 12 December (f619b4a) while no jobs were running. Asked for as “go with your recommendations, without needing intervention from me”, after the roadmap’s steps 7 to 12 were done. The plan is in the roadmap, with parts 13b and 13c.',
    bullets: [
      ['What it does: ', 'connect Claude, or any AI app that speaks MCP (the Model Context Protocol), to one of your spaces, then ask it in your own words: find a recording, read what is said in it, start a project, cut pauses or a passage, add titles and captions.'],
      ['Connecting: ', 'Settings → Agents → Connect an AI app. Give the key a name and choose read and edit, or read only. The key is shown once, with the steps for Claude and the command for Claude Code. ChatGPT connects only by signing in, which is part 13c.'],
      ['You stay in charge: ', 'each change shows in the editor as it is saved and is named after the key in version history, which also keeps the project as it was before the first one. If you are editing at the same time, the change is made again on your latest version, never over it.'],
      ['What it can’t do: ', 'delete projects or media, invite people, change settings, or spend your space’s AI. The agent is paid for by your own Claude plan.'],
      ['Keys: ', 'one space, with the rights of the person who made it. A key stops when they leave the space or sign out everywhere, and can be removed any time; owners see and remove everyone’s. Making and removing one is on the Audit tab.'],
      ['Tested: ', '40 new tests, and 71 deliberate faults planted in the new code, all caught. Claude Code itself connected to a copy on this computer. Not yet tried from claude.ai against the live site: that needs a key from your account.'],
      ['Also fixed: ', 'deleting a space now deletes its connection to Publisher too.'],
      ['Windows app 0.9.2: ', 'released the same day with everything from steps 11 and 12 that the desktop can do. Built, installed and started by the release workflow, not on this computer.'],
    ],
  },
  {
    title: 'Send to Publisher, step 12 (live)',
    intro: 'Publisher’s half deployed at about 7:30 in the evening on 11 December (53c6893), Producer’s at about 7:45 (1bc6b9c), while no jobs were running. Step 12 is complete, and with it every step of the roadmap (7 to 12).',
    bullets: [
      ['What it does: ', 'a finished video goes from Producer to Publisher with its words, and Publisher posts it to the social accounts it is already connected to. In Ready to post, press Send to Publisher; once it has gone, the button reads Open in Publisher. At the end of Make shorts, after Export all with Write their posts ticked, Send all to Publisher sends every short.'],
      ['Nothing goes out by itself: ', 'every video sent waits on Publisher’s Approvals, whatever that workspace’s approval setting is, marked “Producer Studio”. Sending the same video twice gives back the post already made, not a second one.'],
      ['Connecting a space: ', 'an owner opens Settings → Publisher in Producer and pastes Publisher’s address and a write token made in Publisher (Settings → API tokens). Check says which Publisher workspace the posts will go to and how many accounts it has. The token is kept encrypted and never shown again. Connecting and disconnecting are on the space’s Audit tab.'],
      ['Safety: ', 'Publisher fetches the video itself, only from Producer’s own address, through a link Producer signs for an hour. No other address is fetched, redirects are refused, and both sides stop at 60 MB, the limit Publisher has for any video.'],
      ['Different from the plan: ', 'no thumbnail goes with the post (Publisher’s post carries the video only); a video over 60 MB says to export it smaller; the desktop app can’t send, because Publisher can’t reach a file on your computer.'],
      ['Cost: ', 'none: no AI.'],
      ['Tested: ', '27 new tests in Producer and 34 checks in Publisher, and 40 deliberate faults planted in Producer’s new code, all caught. Not yet tried end to end between the two live apps: that needs a write token, which only you can make.'],
    ],
  },
  {
    title: 'Other languages, part 11c: dubbing (live)',
    intro: 'Deployed at 6:32 in the evening on 11 December (ed77592) while no jobs were running. Step 11 is complete.',
    bullets: [
      ['What it does: ', 'translate your captions (11a), then press Dub… on the Captions tab. One of Google’s Gemini voices speaks each line at its caption’s time, on its own track named for the language. Your own voice drops underneath it while it speaks; music and sound effects stay; that language’s captions show.'],
      ['Fitting the time: ', 'a line that takes longer to say than its caption is spoken up to 15% faster. If it still runs long, it runs into the pause after, and Producer tells you how many lines did so you can shorten them.'],
      ['Voices: ', 'twelve of Google’s voices, each with how it sounds (firm, warm, upbeat…). Your own cloned voice stays in Voice Studio in the desktop app.'],
      ['Cost: ', 'billed to your space’s own Gemini key, shown on the button first: about 1.4 cents a minute of speech until 31 December, double from 1 January (Google’s price rise, already built in). Dubs aren’t on the Usage page yet.'],
      ['Tested: ', '16 new tests, and 34 deliberate faults planted in the new code, all caught. Google’s voice is a stand-in in the tests; the first real dub on the live site is the real check.'],
      ['Next: ', 'step 12, sending a finished video to Publisher, where it waits for approval before it goes out.'],
    ],
  },
  {
    title: 'Other languages, part 11b: Producer hears other languages (live)',
    intro: 'Deployed at 5:35 in the afternoon on 11 December (a7faf56) while no jobs were running.',
    bullets: [
      ['Before: ', 'the server only understood English. A recording in French or Spanish came out as English-sounding nonsense, and the language picker offered English only.'],
      ['Now: ', 'the server has a second speech model that hears about 100 languages. Say the language when you transcribe, or leave it to Producer: it listens to the first half minute to tell which language it is. English still goes to the model made for English, which is the best at it; every other language goes to the new one.'],
      ['Everything follows: ', 'captions, Edit my recording, shorts and Ready to post all work from what was said in your language, and your AI is told to write titles, hooks and captions in it rather than in English.'],
      ['Cost: ', 'none: the speech models run on Producer’s own server. The server image is 190 MB bigger.'],
      ['Tested: ', '6 new tests and 19 deliberate faults planted in the new code, all caught. The speech model itself isn’t on this computer, so the tests use a stand-in that answers the way Whisper does.'],
      ['Next: ', '11c, dubbing: your words spoken in another language with your Gemini key, the price shown first.'],
    ],
  },
  {
    title: 'Other languages, part 11a: captions in other languages (live)',
    intro: 'Deployed at 4:43 in the afternoon on 11 December (c42a8c9) while no jobs were running. Step 11 was planned this afternoon in the roadmap.',
    bullets: [
      ['Where: ', 'the Captions tab has a new Translate… button. Tick up to five languages (34 to choose from; the ones the project already has are left out) and the button shows the price first, roughly a cent for a few minutes of captions.'],
      ['What you get: ', 'each language becomes its own caption track, named for the language (“Captions · Spanish”), in the same style and at the same times as your captions. A translation that runs longer than the original is split over the line’s own time so it still fits. The last language made is the one shown, and the one shown is the one an export burns in. Edit the lines like any others; each language is one Undo.'],
      ['Checked by code: ', 'your AI translates 40 lines at a time, each with its number; Producer keeps only the lines it asked for, once each, and asks again for any that didn’t come back. A line it still can’t get keeps its own words, and the message says how many.'],
      ['In the post kit: ', 'every export now keeps a caption file for each language, and the post kit has them all (“My video.es.srt”).'],
      ['Tested: ', '14 new tests and 34 deliberate faults planted in the new code; 33 caught (one only after I fixed a test that finished too early). The one left changes nothing you can do: it removes the five-language limit in a place the screen already enforces it. All other tests pass, apart from the timing checks that fail when the machine is busy. Not tried with a real AI this time (the local copy has no AI key); the tests use a stand-in.'],
      ['Next: ', '11b, the server hearing languages other than English, then 11c, dubbing.'],
    ],
  },
  {
    title: 'Record in Producer, part 10c: the desktop app zooms to where you were working (live; desktop 0.9.1)',
    intro: 'The website part deployed at 3:38 in the afternoon on 11 December (41e15ba) while no jobs were running, after two retries: Docker Hub, where Railway gets the base system image, was timing out at 3:10 and 3:21. Desktop 0.9.1 released at 3:50 pm. This completes step 10.',
    bullets: [
      ['Choosing what to share: ', 'in the desktop app, Record now shows its own chooser, a small picture of each of your screens and windows. Windows gives desktop apps no chooser of its own, so this is what makes screen recording work there.'],
      ['Zoom to where I was working: ', 'record a whole screen and Producer notes where your mouse rests as you work. After Stop, a tick (on to start) says how many places it found. When the recording opens in Edit my recording, smooth zooms go on at those places, held while you worked there, gliding from one to the next when they are close. They are ordinary keyframes: change or delete them, or Undo takes them all off.'],
      ['Different from the plan: ', 'the zooms follow where the mouse rests, not where you click: the desktop app can’t see clicks in other programs without extra native code. A single window, or Screen and camera (a zoom would cut your camera bubble off), records without zooms.'],
      ['Desktop 0.9.1: ', 'brings everything since 0.9.0 to the desktop app: Record now, shorts, Ready to post, cutaways, and this. Built, installed and started by the release workflow on GitHub’s computers, not on this one. Download it from the GitHub releases page; it doesn’t update itself yet.'],
      ['Tested: ', '17 new tests and 33 deliberate faults planted in the new code, all caught (two only after I added a test). All tests pass, apart from the timing checks that fail when the machine is busy. The desktop app itself wasn’t run here, as you asked.'],
      ['Next: ', 'step 11, other languages: captions translated, the server hearing languages other than English, and dubbing with your Gemini key. The plan is in the roadmap, with step 12’s.'],
    ],
  },
  {
    title: 'Record in Producer, parts 10a and 10b: Record now, with a teleprompter (live)',
    intro: 'Deployed at 2:37 in the afternoon on 11 December (a8dc801) while no jobs were running. Step 10 was planned this afternoon in the roadmap; its last part, 10c, is the desktop app.',
    bullets: [
      ['Where: ', 'Create new → Edit my recording now has a third choice beside Choose a video and From library: Record now. It records your camera, your screen with your microphone, or your screen with your camera in a round bubble in the bottom-right corner, all in one picture.'],
      ['Recording: ', 'the camera turns on by itself (the screen needs a click, as browsers require), with a camera and microphone choice and a sound meter. Record counts 3, 2, 1; Pause and Stop sit under the picture with a clock. It stops by itself at 60 minutes. Then you watch it back and press Record again or Use this recording, which uploads it and starts Edit my recording.'],
      ['Nothing lost: ', 'the recording is kept in your browser a second at a time while it is made. If the tab closes or the computer crashes, the next Record now says a recording wasn’t finished and offers Use it or Throw it away.'],
      ['The teleprompter: ', 'your script runs at the top of the picture, just under the camera, the word you are on in yellow, at a pace you set (140 words a minute to start). Space holds it, the arrow keys change the pace while you record, and Mirror flips it for prompter glass. The script is kept for next time.'],
      ['Write it for me: ', 'give a topic and a length (30 seconds to 10 minutes), and your space’s AI writes the words to say, following your space’s writing rules. The price is on the button first, roughly a cent for a minute’s script.'],
      ['Tested: ', 'in a real browser, with a stand-in camera and screen (this computer has no camera): a 22-second camera take recorded, played back, uploaded and opened Edit my recording on it; screen and camera recorded together with the bubble in the right place; a page reloaded in the middle of a take offered the take back, and it played. 30 new tests, and 45 deliberate faults planted in the new code, all caught. All tests pass apart from the two timing checks that fail when the machine is busy.'],
      ['Not yet: ', 'the plan said the script would stay with the recording so the cut could prefer the take that follows it. That isn’t built; the cut still picks the best take by itself.'],
      ['Next: ', '10c, the desktop app: its own chooser of screens and windows, and zooms to where your mouse settled while you worked, released as desktop 0.9.1.'],
    ],
  },
  {
    title: 'Cutaways, part 9c: in Edit my recording and in your shorts (live)',
    intro: 'Deployed at 1:25 in the afternoon on 11 December (4a9e620) while no jobs were running. This completes step 9.',
    bullets: [
      ['Edit my recording: ', 'the last step now has a With cutaways tick beside Add graphics next. It starts unticked, as the plan said: the graphics window then lists your AI’s cutaways switched off, one click each to turn on. Ticked, they are on as your AI suggested.'],
      ['Shorts: ', 'Make shorts from this recording… on a clip’s menu now takes your edit’s cutaways with it. Each short keeps the ones that fall inside its moment, over the same words (also after its pauses are cut), silent and under its captions and hook. One that would be cut to less than a second and a half at the end of a short is left out. The window says how many there are, ticked to start; untick it to leave them out.'],
      ['Tested: ', '8 new tests and 21 deliberate faults planted in the new code, all caught (two only after I tightened a test). All tests pass, apart from two timing checks that fail when the machine is busy (both pass on their own). Not looked at in a browser this time: Edit my recording and Make shorts both need an AI key, which the local copy doesn’t have; the tests drive both windows.'],
      ['Next: ', 'step 10, recording in Producer: camera, screen or both, with a teleprompter under the camera, straight into Edit my recording. The plan is in the roadmap.'],
    ],
  },
  {
    title: 'Cutaways, part 9b: from your media library, or an AI clip (live)',
    intro: 'Deployed at 12:48 in the afternoon on 11 December (7e8c735) while no jobs were running.',
    bullets: [
      ['What it does: ', 'on the stills, beside each cutaway, you can choose where its footage comes from: Stock (free, still the default), Your media library, or An AI clip. Each is offered only when your space has it, so a space with no video model never sees an AI clip it can’t make.'],
      ['Your media library: ', 'the library clip whose title and description share the most words with the cutaway’s search words (“typing on a laptop” finds Typing at Work). If no clip shares a word, it says so and suggests stock or an AI clip rather than putting an unrelated clip on.'],
      ['An AI clip: ', 'made from the search words by your space’s own video model, at the cutaway’s length and in the video’s shape, with no words on screen and nobody talking to the camera. Its price is shown before anything is made (for example “about $0.40 for 5 s”; on Gemini, that it is billed to your Google key), and it is counted on the Usage page like every AI clip.'],
      ['Tested: ', '8 new tests and 28 deliberate faults planted in the new code, all caught (two only after I tightened a test). Checked on a local copy: a space with only stock gets no choice, and asking for an AI clip without a video model, or a library clip with no match, is refused with a plain reason. All tests pass, apart from the voice-engine timing check that fails when the machine is busy (it passes on its own).'],
      ['Next: ', '9c: cutaways offered at the end of Edit my recording (off to start), and shorts keep the cutaways that fall inside them (live the same afternoon).'],
    ],
  },
  {
    title: 'Cutaways, part 9a: footage of what you are talking about, from free stock (live)',
    intro: 'Deployed at 11:47 in the morning on 11 December (5981da5) while no jobs were running. The first part of step 9, planned and built without stopping for approval, as you asked.',
    bullets: [
      ['What it does: ', 'in Graphics over footage, a moment can now be a cutaway: a few seconds of footage of what you are talking about (a place, an object, people at work) over the whole screen while your voice carries on underneath. Your AI suggests them with the graphics, never in the first five seconds and at most one every 30 seconds. You can also choose A cutaway (footage) in a moment’s Edit and type what it should show in a few words.'],
      ['Finding the footage: ', 'Producer searches the free stock libraries and your AI looks at each clip before using it, so a search for a harbour doesn’t come back as a car park. On the stills, Find it now shows the clip it chose, who made it, its licence and what it passed over; Another finds a different one. If no clip shows it, a photo is used instead, pushed in on slowly. The footage is silent and fades in and out.'],
      ['Found on the local check and fixed before release: ', 'a Wikimedia credit showed the maker’s web address in brackets after their name, and the Done message called the footage “ordinary shapes and text”. Both fixed; a clip replaced with Another now goes to the trash rather than staying in the project’s media.'],
      ['Tested: ', '16 new tests and 36 deliberate faults planted in the new code: 35 caught, and the 36th was a line that did nothing (removed). Looked at on a local copy with real searches of Wikimedia Commons: ocean waves found a surfing clip, Another a sunset over the sea, and it went on the timeline as a 3.5-second silent cutaway. All 2,748 tests pass, apart from two timing checks that fail when the machine is busy (both pass on their own).'],
      ['Next: ', '9b: a choice of where each cutaway’s footage comes from: stock, your media library, or an AI clip with its price shown first (live the same day).'],
    ],
  },
  {
    title: 'Ready to post, part 8c: the post kit and posts for every short (live)',
    intro: 'Deployed at 10:40 in the morning on 11 December (7bb6d20) while no jobs were running. This completes step 8. You asked me to carry on through step 12 without stopping for approval (“proceed through Step 12 without needing intervention from me”), so step 9 is planned and being built.',
    bullets: [
      ['The post kit: ', 'a Post kit button beside every video on the Exports page, and in the export window, Ready to post and Thumbnails. It downloads one zip with everything a post needs: the video, its thumbnails (the one in use as thumbnail.jpg, the other designs beside it), its caption file, and a text file with the words to post, each platform’s under its own heading.'],
      ['Built on the server, not in the browser: ', 'the plan said the browser would make the zip. In production your videos sit in cloud storage the browser can’t read from another site, and a long video would have to fit in the tab’s memory, so the server writes the zip as it downloads instead: it starts at once however long the video is, and still needs no new library. It refuses only a kit over 4 GB, and says to download the video on its own.'],
      ['Posts for every short: ', 'at the end of Make shorts, beside Export all, tick Write their posts. It starts unticked and says the price first (two questions to your AI for each short). As the exports finish, each short gets its words and three thumbnails, one short at a time so your AI isn’t asked too much at once, and the first design that passes its checks is chosen. Each short then has Post and Kit buttons, and anything that couldn’t be done is said beside its name.'],
      ['Tools: ', 'the Design studio tile (“Coming soon”) is now a live Thumbnails tile that opens the Exports page. The scheduling calendar there stays “Coming soon” until step 12.'],
      ['Tested: ', '13 new tests and 33 deliberate faults planted in the new code, all caught (one only after I tightened a test). One test downloads a real kit and has Python unpack it, checking every file is intact. Looked at on a local copy: the Post kit button on an export, the kit downloaded with the video and its picture, and the Tools tile. All 2,732 tests pass, apart from the voice-engine timing check that fails when the machine is busy (it passes on its own).'],
      ['Next: ', 'step 9, cutaways: footage of what you are talking about over your recording for a few seconds, from free stock first (9a live the same morning).'],
    ],
  },
  {
    title: 'Ready to post, part 8b: three thumbnails (live)',
    intro: 'Deployed at 3:20 in the morning on 11 December (401e789) while no jobs were running.',
    bullets: [
      ['What it does: ', 'beside Ready to post on any finished video (the export window, the Exports page, or Ready to post itself) press Thumbnails. Producer picks a frame from the moments you show something (a number, a list, a comparison), cuts you out of it for free, and draws three designs: You, cut out (you large on one side with a white outline, over your brand colour), Brand (the frame itself with a fade, your words and logo) and Headline (the words huge over a bold colour, you small at the edge). Your AI suggests two to five words that add to the title rather than repeat it, or type your own.'],
      ['Checked at the size people see it: ', 'each design is shrunk to about 170 pixels wide, the size of a thumbnail in a list, and checked: the words tall enough to read, standing out from what is behind them, off your face, and nothing in the bottom-right corner where YouTube prints the video’s length. A short gets a 9:16 cover instead, with its words kept in the middle that Instagram’s grid shows. Each design says what passed or what is wrong, and shows itself at list size beside the full one.'],
      ['Yours to change: ', 'pick another of six frames or type a moment, change the words, and press Draw them again (the frames and words are kept, so it takes a few seconds). An AI picture behind you is optional, on your space’s own picture key, with its price shown first (about 4 to 6 cents). Use this one makes a design the video’s thumbnail and its share page’s poster; Download saves the JPG for YouTube (1280×720, under 2 MB).'],
      ['Tested: ', '31 new tests and 48 deliberate faults planted in the new code: 47 caught (three only after I added tests), the last changes nothing anyone could see. Drawn in a real browser with the real cut-out model on the interview clip, wide and tall. Looked at on a local copy with a real short: it found two things the tests hadn’t, both fixed before release: the cut-out left a few specks beside the person that the outline turned into little bubbles, and the Exports page didn’t show the chosen design until it was reloaded.'],
      ['Next: ', '8c: posts and covers for every short at the end of Make shorts, a post-kit download, and the Thumbnails tile (live the same morning).'],
    ],
  },
  {
    title: 'Ready to post, part 8a: the words (live)',
    intro: 'Deployed at 1:38 on 11 December (bc89d3c) while no jobs were running. Step 8 was approved the same night with every recommendation.',
    bullets: [
      ['What it does: ', 'on any finished export (the export window, or the Exports page) press Ready to post. Your AI reads what is said and writes three titles (YouTube can test up to three against each other), a description, chapters for a video of three minutes or more, hashtags, and a caption each for TikTok, Instagram Reels and LinkedIn. Before anything is asked it says what it will do and that it is one question to your AI about the transcript.'],
      ['Checked by code: ', 'each title shows the line of the video it is built on. Any number in a title, description or caption that the video never says is pointed out beside it (it reads numbers said in words too, like “forty percent”). Chapters follow YouTube’s rules (the first at 0:00, at least three, each ten seconds or more) or there are none, with the reason. Each platform’s limits come from one table: Instagram five hashtags, YouTube a 100-character title, TikTok 2,200 characters.'],
      ['Yours to change: ', 'edit anything, press Save, and copy each platform’s text, which already has the right hashtags and, for YouTube, the chapters under the description. “Write them again…” takes what should change; say the same thing twice and Producer offers it as a rule for a new Posts area. Nothing is posted for you (that is step 12, through Publisher).'],
      ['Tested: ', '47 new tests and 38 deliberate faults planted in the new code, all caught. Looked at on a local copy, where it found one bug the tests had missed (in the app’s development mode the window ignored every answer); fixed, with a test.'],
      ['Next: ', '8b, three thumbnails for each export (live the same night).'],
    ],
  },
  {
    title: 'Export all your shorts, part 7d (live)',
    intro: 'Deployed just after midnight on 11 December (cdde0e0) while no jobs were running. This completes step 7.',
    bullets: [
      ['What it does: ', 'when Make shorts has made your shorts, Export all exports every one as an MP4 for Shorts, Reels and TikTok (9:16, 1080p, captions drawn on), through the same export queue as any export. Each short shows how its export is going, then a Download button.'],
      ['Your plan’s limits: ', 'before anything starts it says how many fit, for example: “Your plan lets this space have 10 exports, voiceovers or AI runs waiting at once, and 2 are waiting now: 8 start now and the other 4 as those finish. Keep Producer open until the last one has started.” If the month’s processing minutes are used up it says so and doesn’t start. Any short that couldn’t be exported says why beside its name.'],
      ['The finish check: ', 'tick “Run the finish check on each one” and every export is checked as it finishes; each short then says “Checked: fine” or how many things to look at.'],
      ['A bug it found, fixed: ', 'every short made since 7a had its captions sitting a little under the TikTok, Reels and Shorts buttons on the right (the part of the frame those apps leave clear isn’t centred), and a long hook’s dark background did the same. The finish check spotted it, but its fix (“Move the captions down”) put them back where they were. Shorts are now made clear of the buttons, and the finish check offers “Make the captions narrower” instead. Shorts made before today keep their old captions; the finish check fixes one in a click.'],
      ['Tested: ', '22 new tests and 28 deliberate faults planted in the new code, all caught. 2,642 tests pass. Looked at on a local copy: two shorts made, Export all with the finish check, both rendered, both “Checked: fine”, and both files downloaded.'],
      ['Next: ', 'step 7 is complete. The plan for step 8, Ready to post, was approved the same night and 8a went live after it.'],
    ],
  },
  {
    title: 'Punch-in zooms, part 7c (live)',
    intro: 'Deployed late on 10 December (f8b9137) while no jobs were running.',
    bullets: [
      ['What it does: ', 'the picture pushes in a little after each jump cut (every other shot, so a cut reads as a new shot rather than a skip) and on the moments that matter: a number, a list or a comparison, the same moments graphics over footage finds. It zooms around your face, so your face gets bigger rather than sliding off.'],
      ['Styles: ', 'Smooth (8% after a cut, easing in to 12% on a key moment and back), Quick (snaps in, 10% and 15%), Slow push (each shot creeps in, a calm documentary feel) and None.'],
      ['Where: ', 'Make shorts from a recording → Punch-in zooms (Smooth to start). Edit my recording, step 1, beside the cut (None to start, as the plan said). In any project, right-click the recording → Punch-in zooms… to change the style or take them off; it shows the style it has now.'],
      ['Your say: ', 'the zooms are ordinary keyframes on the timeline, so any one can be moved or deleted; one Undo takes them all off.'],
      ['Cost: ', 'none: it is worked out in your browser from what is said and where the cuts are.'],
      ['Tested: ', '23 new tests and 31 deliberate faults (30 caught, five only after I added tests; the last only skips wasted work). Looked at on a local copy with a short that says “40 percent”: the shots alternate, the number’s shot eases in and back, and taking the zooms off from the right-click menu put every shot back to full size. That check found a bug before release: the dialog called a short’s own zooms “zooms of your own” once the project had been saved, because the server hands the keyframes back with their fields in another order; fixed and tested.'],
      ['Not yet: ', 'nothing left in this part; Export all (7d) went live just after.'],
    ],
  },
  {
    title: 'Shorts that follow you, part 7b (live)',
    intro: 'Deployed on 10 December (f31595c) while no jobs were running.',
    bullets: [
      ['Where: ', 'Make shorts from a recording has a new choice, “The frame follows you when you move”, ticked by default.'],
      ['What happens: ', 'before the shorts are made, Producer looks at each ticked moment about twice a second with the same model the background cut-out uses, and finds your head. The window says how long it will take first (about a minute for a few shorts). In each short the 9:16 frame then holds still while you stay near the middle and pans smoothly after you when you step to one side and stay there. A lean or a gesture doesn’t move it. The pans are ordinary keyframes in the project, so you can change them.'],
      ['Two people in the picture: ', 'it follows the one whose head is highest in the frame, and a second person beside them doesn’t pull it off (found on the real interview clip, where the woman leaning in dragged it between them; fixed before release). Following whoever is speaking is in Later.'],
      ['If it can’t: ', 'when the server has no cut-out model the choice is greyed out and says why; if finding you fails, the shorts are still made, framed from the middle, and the window says why.'],
      ['Cost: ', 'no AI and no credits: it runs on the server’s own processor.'],
      ['Not yet: ', 'graphics over footage still place their panels from a fixed guess of where you are.'],
      ['Tested: ', '33 new tests, one with the real model on the real interview clip, and 42 deliberate faults planted in the new code, all caught (eight only after I added the missing tests). All 2,602 tests pass. Looked at on a local copy: a 40-second recording with the person stepping across the room at 20 seconds; finding him took about 40 seconds, and the short holds on him, pans after him a second after he moves, and holds again.'],
    ],
  },
  {
    title: 'Shorts from one recording, part 7a (live)',
    intro: 'You approved the roadmap with every recommendation on 10 December (“go with your recommendations, without needing intervention from me”), so step 7 is being built in its four parts. The first is live: deployed on 10 December (82305b2) while no jobs were running.',
    bullets: [
      ['Where: ', 'Create new → Make shorts from a recording; also a tile under New from recording, and Make shorts from this recording… on a video clip’s right-click menu in the editor.'],
      ['What happens: ', 'upload a long recording or pick one from the library. Producer transcribes it (once; it is kept) and your AI reads what is said and picks the moments that stand on their own, best first, up to ten, each 15 to 75 seconds of whole sentences. Each comes with a title, a hook (the words on screen in the first seconds) and why it was picked.'],
      ['Your say: ', 'play any moment from the recording beside the list, untick the ones you don’t want, change a title or hook, and move a start or end by one sentence. It warns when two you kept overlap.'],
      ['What it makes: ', 'one project per moment, 9:16: the recording filling the frame from its middle, its pauses, fillers and retakes cut as Edit my recording cuts them, captions lit word by word above the apps’ buttons, and the hook on screen for 2.5 seconds. Each can be switched off first. Then it is an ordinary project to change and export.'],
      ['Cost: ', 'one question to your AI about the transcript, text only, about as much as writing a short script. Nothing is made until you choose.'],
      ['Not yet: ', 'the frame doesn’t follow you when you move (7b, next), no punch-in zooms (7c), and each short is exported on its own (7d).'],
      ['Tested: ', '23 new tests, and 39 deliberate faults planted in the new code, all caught. One of them found a real bug before release: when the AI named a moment past the part of a very long recording it had read, it was pulled onto the last lines it did read; now it is dropped. Looking at it in the browser found another: in the development build the window never showed the moments (React mounts it twice there); fixed, and the tests now run the same way. Looked at on a local copy with a 90-second recording: the real job without an AI (it says why and where to fix it), then, with the AI’s answer stood in, the list, playback from the moment’s start, and three shorts made and opened (cut from 21.7 to 19.2 seconds, captions and hook in place). Of all 2,572 tests, one drawing timing check failed once with the machine busy and passed when run alone.'],
    ],
  },
  {
    title: 'The Windows app, 0.9.0 (released)',
    intro: 'Released on GitHub on the evening of 9 December, after 6d, so the desktop has everything from this week.',
    bullets: [
      ['What it brings: ', 'the cut-out (it runs on the computer’s own processor), a website as B-roll (with the app’s own browser), maths and physics in drawn scenes with the Blackboard maths style, and the What’s new banner.'],
      ['Where: ', 'github.com/igrant9679/producer-studio/releases, Producer-Studio-Setup-0.9.0.exe (880 MB). Installing over 0.8.0 keeps projects, settings and voices.'],
      ['Checked: ', 'the desktop tests (73) pass; the packed app’s own copy of the cut-out runtime loaded its model and cut out a frame on this computer, from the files the installer ships; GitHub then built the installer, installed it silently on a Windows machine, started its engine, uninstalled it, and only then published it. As you asked, I didn’t run the desktop app itself on this computer.'],
      ['Also fixed: ', 'the What’s new entry for 0.8.0 said the app updates itself; it doesn’t until it is code-signed, and now says so.'],
      ['Still: ', 'nobody on 0.8.0 is told about it until code signing is set up (your item); SmartScreen warns on the unsigned installer (More info → Run anyway).'],
    ],
  },
  {
    title: 'The Windows app, 0.8.0 (released)',
    intro: 'The desktop app was still 0.7.4 from 25 November, 20 changes behind the website. 0.8.0 brings it level: released on GitHub just after midnight on 9 December, after 5d, as you asked (“release the desktop app after you’re done with all planned items”).',
    bullets: [
      ['What it brings: ', 'Edit my recording, graphics over footage, the finish check, rules and the graphics library, named shots, glow and depth of field, reveals on the beat and the four new styles. The parts that use AI use the computer’s own AI key (Settings → AI). Sign-up through meyousocial.com and the server’s shared AI stay website-only.'],
      ['Where: ', 'github.com/igrant9679/producer-studio/releases, Producer-Studio-Setup-0.8.0.exe. Installing over 0.7.4 keeps projects, settings and voices.'],
      ['Checked: ', 'the desktop tests (73) pass; on this computer the app ran in dev mode on a fresh profile, its database took every migration up to the newest, 25 (the three new ones are for rules, the graphics library and corrections) and its engine answered healthy. GitHub then built the installer, installed it silently on a Windows machine, waited for its engine to say it was listening, uninstalled it, and only then published it.'],
      ['Still: ', 'nobody on 0.7.4 is told about it: the app’s update check waits for code signing (your item). Anyone who has the app needs to download 0.8.0 themselves. Windows SmartScreen will warn on the unsigned installer (More info → Run anyway).'],
    ],
  },
  {
    title: 'Housekeeping',
    bullets: [
      ['Release workflow: ', 'the desktop release workflow uses current GitHub actions.'],
      ['Steadier tests: ', 'the voice engine tests retry when the machine is short of memory.'],
    ],
  },
]

const WAITING = [
  ['Try Edit a conversation on a real interview or podcast. ', 'On producerstudio.app, Create new → Edit a conversation. If you have one with a camera or a recorder for each person, use that: it is the part I could only test on made-up files. Tell me whether the right person is on screen, and whether the cuts come too often.'],
  ['Send two or three real recordings with the mistakes left in (optional). ', 'Step 14 was measured on public-domain recordings. Yours would show how it does with your voice and your room.'],
  ['Connect Claude or ChatGPT to a space. ', 'On producerstudio.app, Settings → Agents → Connect an AI app, copy the address and follow the steps for your app. Choose the space, press Allow, then ask it to list your Producer projects, and to change one you don’t mind changing. Tell me if a step doesn’t match what you see, and whether its edits are what you asked for. If you made a key before 2:57 pm on 12 December, remove it there.'],
  ['Connect a space to Publisher. ', 'In Publisher, Settings → API tokens, make a token with write access. In Producer, Settings → Publisher, paste https://myspublisher.app and the token, press Connect, then Send to Publisher on a finished video in Ready to post. Tell me if the post on Publisher’s Approvals has the right words for each network.'],
  ['Try Make shorts on a long recording. ', 'On producerstudio.app, Create new → Make shorts from a recording, with a talk or webinar of yours. Tell me whether the AI’s picks are the moments you would have picked, and whether the hooks sound like you.'],
  ['Try the cut-out on one of your recordings. ', 'On producerstudio.app, select a recording of yourself, open the Smart tab, press Preview on a still to see the edge first, then Replace the background with your brand colour; or right-click a title over the recording and choose Put the person in front. Tell me how the edge looks around your hair and hands, and how long it took.'],
  ['Install the Windows app 0.9.2. ', 'From the GitHub release (Producer-Studio-Setup-0.9.2.exe), over whatever version you have. Then click Voice Studio → Engine → Update. Tell me if anything you used before is missing; if the engine update fails, send me the Engine tab’s log and the exact message on screen.'],
  ['Look at What’s new. ', 'Next time you open producerstudio.app the banner lists this week’s changes. Tell me if a description is unclear or a “where” is wrong.'],
  ['Try a website in a video. ', 'On producerstudio.app, a new video from an idea about your own product: set one scene’s On screen to “Show a website”, give your page’s address and tick that it’s yours. Tell me if the scroll stops in the wrong places.'],
  ['Try physics in a video. ', 'On producerstudio.app, a new video from an idea where things fall or pile up (say, a to-do list that collapses under its own weight). Tell me if the motion looks wrong, too slow or too fast.'],
  ['Try maths in a video. ', 'On producerstudio.app, a new video from an idea with a formula or a graph in it (say, how compound interest grows), with Blackboard maths as the drawing style or any other. Tell me if a formula is wrong, too small or written in a strange order.'],
  ['Try a new style on the live site. ', 'Make a video from an idea with drawn scenes in Neon (with music, to see the flicker), Papercut, Pixel art or 3D chart (with a figure in the narration, to see it count up). Tell me which reads well and which needs work.'],
  ['Watch a video with music on the live site. ', 'Make a video from an idea with music and a diagram or a list (the brief’s “Time reveals to the music” is on). Tell me whether things appear on the beat and still with the words. Then move the music clip a little and choose “Retime to the music” from its right-click menu.'],
  ['Try a 3D finish on the live site. ', 'Make a video from an idea in the 3D studio style. On the script step, each 3D scene has a Finish choice (“The style’s own (Cinematic)”). Make the video, then set one scene to Clean or Soft glow and make it again: only that scene is rendered again, with no AI. Tell me whether the glow and the soft background look right and whether the subject stays sharp.'],
  ['Try a named shot on the live site. ', 'Make a video from an idea with a drawing style (3D is the clearest). On the script step, each drawn scene says its shot (“Shot: Orbit”); change one with the Shot choice, make the video, and tell me whether each camera move suits its scene and whether any frame shows something cut off.'],
  ['Try a suggested rule on the live site. ', 'In Producer, press Rewrite with AI on one scene and choose Shorter (or type your own words), then do the same on another scene. A card should offer “Keep the narration short.” as a rule under that scene. Save it, or press Not now, and tell me whether the wording reads right.'],
  ['Try the graphics library on the live site. ', 'Put graphics on one recording with Add graphics, then open Add graphics on another recording that says some of the same things (the same figure, the same product name). Tell me whether they were offered “From your library”, and look at Media → Graphics in the editor and Library → Graphics.'],
  ['Try a rule on the live site. ', 'In Producer, rewrite a scene with your own words (“no jargon”, say) and press “Save as a rule” beside it, or add one in Settings → Rules for the AI. Then write the next script or plan graphics, and tell me whether it was followed (the result says “Followed this space’s N rules”).'],
  ['Try the finish check on the live site, with the AI’s look. ', 'Export a video (or use one on the Exports page), press “Check this video”, then “Have the AI look at the frames”. Tell me what it found, anything it should have found and didn’t, and what the Usage page says the look cost.'],
  ['Try “Add graphics” on the live site. ', 'Right-click a recording of yourself talking (one with numbers or a list in it) and choose “Add graphics…”. Tell me which moments it should have picked or skipped, whether the panels went on the side away from you, and how the graphics look beside you and on the whole screen: size, colours, the sound.'],
  ['Draw one picture on the live site. ', 'In “Add graphics…”, switch on a picture (or make a moment one with Edit) and press Draw it on its still. It uses your AI’s credit (roughly $1.20 on Claude Opus 5.5). Tell me how it looks over your video and what the Usage page says it cost, so the price shown can be measured instead of estimated.'],
  ['Try “Edit my recording” on the live site, all four steps. ', 'New video → Edit my recording, with a recording of yourself talking. Tell me what it got wrong: a cut it should not make, a stumble it missed, a voice that sounds worse after polishing (Play before and Play after make it easy to hear), looks that don’t suit you, or captions in the wrong style.'],
  ['Send two or three real recordings with mistakes in them. ', 'Yours or a member’s, with stumbles and repeated lines. Real speech is what the retake finder has to be tested on; I will tune it on what they show.'],
  ['Point MEMBERSHIP_URL at the membership page. ', 'On Railway (Producer Studio service) it is set to https://www.meyousocial.com, the home page, so the sign-up page and “Get a membership” send people there. Set it to https://www.meyousocial.com/membership/ (no #join on the end).'],
  ['Add your OpenRouter key when you’re ready. ', 'Paste it into Railway as OPENROUTER_API_KEY on the Producer Studio service; until then OpenRouter works only with a space’s own key. Switching the server’s AI to OpenRouter (Operator → AI) is a separate choice for later.'],
  ['Re-assemble the paper boat film and check the joins. ', 'Re-assembling reuses every clip, so Google makes no new ones. Then export it and tell me how the joins look, and whether I can delete the film.'],
  ['Answer the website session. ', 'Give it the go-ahead for the WordPress plugin, and decide: whether to add a pick-your-tools step for Member and Contributor; whether the 14-day free trials get the tools (trials run on the server’s AI at your cost); and whether you can edit wp-config.php.'],
  ['Decide when you’re ready: ', 'what each membership tier gets in Producer Studio (for example monthly AI clip seconds or storage), and an email service (Producer Studio sends no email today).'],
]

const WAITING_OTHER = [
  ['Velocity sign-up is built but switched off. ', 'Set MEMBERSHIP_API_SECRET (32 or more characters), SELF_SERVE_SIGNUP=trial and MEMBERSHIP_SITE_URL on Velocity’s Railway service. I can generate the secret into a local file that git ignores.'],
  ['Velocity: one gap to decide on. ', 'Should I build linking a Trial workspace made in the app to a later purchase on the website? Without it, buying creates a second workspace. Producer Studio already handles this.'],
]

const HISTORY = [
  ['27 Nov 2026', 'First version.'],
  ['28 Nov 2026', 'Added sign-up only through meyousocial.com (built, waiting for your go-ahead) and its deploy to the list of what I’m waiting on.'],
  ['28 Nov 2026', 'OpenRouter and website-only sign-up deployed (“deploy both”) and checked on the live site. Waiting list: MEMBERSHIP_URL to the membership page, and the OpenRouter key.'],
  ['6 Dec 2026', 'Added the research on four AI video-editing videos, the roadmap, and the plan for “Edit my recording” (waiting for your approval). Checked the live site: MEMBERSHIP_URL still points at the home page.'],
  ['6 Dec 2026', 'Plan approved. Part 1 (“Clean up this recording”) built and tested, waiting for your go-ahead to deploy.'],
  ['6 Dec 2026', '“Clean up this recording” deployed (“deploy”) and checked on the live site. Next: part 2, the sound.'],
  ['6 Dec 2026', 'Part 2 (“Polish the voice”) built and tested, waiting for your go-ahead to deploy.'],
  ['6 Dec 2026', '“Polish the voice” deployed (“deploy”) and checked on the live site. Next: part 3 (the look, captions, the New video screen) when you say so.'],
  ['6 Dec 2026', 'Part 3 (the look, captions, New video → Edit my recording) built, tested and deployed (“deploy when it’s done”), checked on the live site. “Edit my recording” is complete; next on the roadmap: graphics over footage, when you say so.'],
  ['6 Dec 2026', 'Added the plan for “Graphics over footage” (roadmap step 2), waiting for your approval.'],
  ['6 Dec 2026', 'Plan approved (“approved, start 2a”). Part 2a (the moments and graphics beside the speaker) built, tested and deployed (“deploy when it’s done”), checked on the live site.'],
  ['6 Dec 2026', 'Part 2b (where you are in the frame, never covering your face, the whole screen) built, tested and deployed (“start 2b, deploy when it’s done”), checked on the live site.'],
  ['7 Dec 2026', 'Part 2c (pictures your AI draws over the footage) built, tested and deployed (“start 2c, deploy when it’s done”), checked on the live site. Graphics over footage is complete.'],
  ['7 Dec 2026', 'Added the plan for “A finish check” (roadmap step 3), waiting for your approval.'],
  ['7 Dec 2026', 'Plan approved (“approved, start 3a”). Part 3a (the checks by code and their fixes) built, tested and deployed (“ok, deploy when it’s done”), checked on the live site.'],
  ['7 Dec 2026', 'Part 3b (your AI looks at the frames, priced) built, tested and deployed (“start 3b, deploy when it’s done”), checked on the live site.'],
  ['7 Dec 2026', 'Added the plan for “Memory” (roadmap step 4), waiting for your approval. Part 3c waits until whole exports prove slow, as you chose.'],
  ['7 Dec 2026', 'Memory plan approved with all five recommendations (“approved, start 4a, deploy when it’s done”). Part 4a (rules for the space) built, tested and deployed, checked on the live site.'],
  ['7 Dec 2026', 'Part 4b (the graphics library) built, tested and deployed (“start 4b, deploy when it’s done”), checked on the live site.'],
  ['7 Dec 2026', 'Part 4c (rules suggested from corrections) built, tested and deployed (“start 4c, deploy when it’s done”), checked on the live site. “Memory” is complete.'],
  ['8 Dec 2026', 'Added the plan for “Motion-graphics breadth” (roadmap step 5), waiting for your approval.'],
  ['8 Dec 2026', 'You approved the step 5 plan with all its recommendations. Part 5a (named shots) built, tested and deployed (“approved, start 5a, deploy when it’s done”).'],
  ['8 Dec 2026', 'Part 5b (glow and depth of field for 3D, the Finish choice, a 2D glow) built, measured, tested and deployed (“start 5b, deploy when it’s done”).'],
  ['8 Dec 2026', 'Part 5c (reveals on the music’s beat, its switches and Retime) built, tested and deployed (“start 5c, deploy when it’s done”).'],
  ['8 Dec 2026', 'Part 5d (Pixel art, Neon, Papercut, 3D chart) built, tested and deployed; “Motion-graphics breadth” is complete. Added the step 6 plan, waiting for your approval (“start 5d and rest of what’s planned without needing intervention from me”).'],
  ['9 Dec 2026', 'Windows app 0.8.0 released on GitHub (“release the desktop app after you’re done with all planned items”).'],
  ['9 Dec 2026', 'Step 6 approved; part 6a (maths in drawings) built, tested and deployed (“approved, start 6a, deploy when it’s done”).'],
  ['9 Dec 2026', 'Part 6b (physics in drawings) built, tested and deployed (“start 6b, deploy when it’s done”).'],
  ['9 Dec 2026', 'Part 6c (a website as B-roll) built, tested and deployed (“start 6c, deploy when it’s done”).'],
  ['9 Dec 2026', 'What’s new banner built, tested and deployed (“go ahead, deploy the banner when it’s done”).'],
  ['9 Dec 2026', 'Part 6d (the speaker cut out) built, measured, tested and deployed; step 6 is complete (“proceed all the way through without needing intervention from me”).'],
  ['9 Dec 2026', 'Windows app 0.9.0 released on GitHub (“plz continue”, after I recommended it); the 0.8.0 What’s new entry corrected.'],
  ['10 Dec 2026', 'The cut-out on a still built, tested and deployed, and the research and next roadmap (steps 7 to 12, with the plan for step 7) added, waiting for your approval (“roadmap and cut-out preview without needing intervention from me”).'],
  ['10 Dec 2026', 'Roadmap approved with every recommendation (“go with your recommendations, without needing intervention from me”). Step 7a, shorts from one recording, built, tested and deployed; then 7b, each short’s frame follows you, and 7c, punch-in zooms, deployed the same evening, and 7d, export all, just after midnight: step 7 complete.'],
  ['11 Dec 2026', 'Step 7d, export all, deployed; step 7 complete. The plan for step 8, Ready to post, written and added to the list of what I’m waiting on.'],
  ['11 Dec 2026', 'Step 8 approved with every recommendation (“go with your recommendations, without needing intervention from me”); 8a, Ready to post’s words, deployed. Removed the approval from the waiting list.'],
  ['11 Dec 2026', '8b, three thumbnails for each export, deployed and checked on the live site. Next: 8c.'],
  ['11 Dec 2026', '8c, the post kit and posts for every short, deployed; step 8 complete. Asked to carry on through step 12 without stopping for approval (“proceed through Step 12 without needing intervention from me”); the step 9 plan (cutaways) added to the roadmap.'],
  ['11 Dec 2026', '9a, cutaways from free stock, deployed and checked on the live site. Next: 9b, the library and AI clips as sources.'],
  ['11 Dec 2026', '9b, cutaways from the media library or an AI clip, deployed and checked on the live site. Next: 9c.'],
  ['11 Dec 2026', '9c, cutaways in Edit my recording and in shorts, deployed; step 9 complete. The step 10 plan (recording in Producer) added to the roadmap.'],
  ['11 Dec 2026', '10a and 10b, Record now with a teleprompter and Write it for me, deployed. Next: 10c, the desktop app.'],
  ['11 Dec 2026', '10c deployed and desktop 0.9.1 released at 3:50 pm: the app’s own screen chooser and zooms to where you were working. Step 10 complete. Steps 11 and 12 planned.'],
  ['11 Dec 2026', '11a, captions in other languages, deployed. Next: 11b, the server hearing other languages.'],
  ['11 Dec 2026', '11b deployed: Producer hears about 100 languages. Next: 11c, dubbing.'],
  ['11 Dec 2026', '11c deployed: dubbing. Step 11 complete. Next: step 12, Send to Publisher.'],
  ['11 Dec 2026', 'Step 12 deployed: Publisher takes Producer’s videos in (53c6893) and Producer sends them (1bc6b9c). Every step of the roadmap (7 to 12) is live. Waiting on you: a write token from Publisher.'],
  ['12 Dec 2026', 'Windows app 0.9.2 released. Step 13 planned and part 13a, connecting Claude to a space, deployed (f619b4a). Next: 13b, shorts, exports and posts.'],
  ['12 Dec 2026', '13b, shorts, exports and posts by an agent, deployed (b5c215a), with a fix to how a new key was kept. Next: 13c, signing in instead of a key.'],
  ['12 Dec 2026', '13c, connecting an AI app by signing in, deployed (c481270). Step 13 complete. Waiting on you: connect Claude or ChatGPT on the live site.'],
  ['12 Dec 2026', 'The next roadmap (steps 14 to 19) written and added to the list of what I’m waiting on.'],
  ['12 Dec 2026', 'The roadmap approved with every recommendation (“go with your recommendations, without needing intervention from me”). Step 14, Cuts you can trust, built, measured and deployed. Removed the approval from the waiting list.'],
  ['13 Dec 2026', 'Step 15, Recipes, built, tested on twelve recordings and deployed. Work stops here to look at the numbers before step 16, Conversations.'],
  ['13 Dec 2026', 'Step 16, Conversations, built, measured and deployed (“go ahead with step 16 without needing intervention from me”). Next on the roadmap: 17, Find it in your footage.'],
]

// ---------------------------------------------------------------- layout

const FONT = 'Arial'
const ACCENT = '1F4E79'
const CONTENT = 9360 // US Letter minus 1-inch margins, in DXA

const run = (text, o = {}) => new TextRun({ text, font: FONT, size: 22, ...o })
const para = (children, o = {}) => new Paragraph({ children: Array.isArray(children) ? children : [run(children)], spacing: { after: 120 }, ...o })
const bullet = ([lead, rest]) => new Paragraph({ numbering: { reference: 'bullets', level: 0 }, spacing: { after: 80 }, children: [run(lead, { bold: true }), run(rest)] })
const numbered = (ref) => ([lead, rest]) => new Paragraph({ numbering: { reference: ref, level: 0 }, spacing: { after: 100 }, children: [run(lead, { bold: true }), run(rest)] })
const h1 = (text) => new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun({ text })] })
const h2 = (text) => new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun({ text })] })

const border = { style: BorderStyle.SINGLE, size: 4, color: 'BFBFBF' }
const borders = { top: border, bottom: border, left: border, right: border }
function table(header, rows, widths) {
  const cell = (text, w, head) =>
    new TableCell({
      width: { size: w, type: WidthType.DXA },
      borders,
      shading: head ? { type: ShadingType.CLEAR, color: 'auto', fill: 'DCE6F1' } : undefined,
      margins: { top: 60, bottom: 60, left: 100, right: 100 },
      children: [new Paragraph({ children: [run(text, { bold: !!head, size: 20 })] })],
    })
  return new Table({
    width: { size: CONTENT, type: WidthType.DXA },
    columnWidths: widths,
    rows: [new TableRow({ tableHeader: true, children: header.map((h, i) => cell(h, widths[i], true)) }), ...rows.map((r) => new TableRow({ children: r.map((c, i) => cell(c, widths[i], false)) }))],
  })
}

const body = [
  new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun({ text: 'Producer Studio: what changed this week' })] }),
  para([run(`${PERIOD} · last updated ${UPDATED}`, { color: '595959' })], { spacing: { after: 240 } }),
  para('This covers what was built and shipped in Producer Studio (producerstudio.app and the Windows desktop app) since 20 November, what is planned next, and what is waiting on you. It is kept up to date as you ask for changes.'),
  h1('At a glance'),
  table(['Date', 'Change', 'Status'], AT_A_GLANCE, [1300, 5560, 2500]),
  new Paragraph({ spacing: { after: 120 }, children: [] }),
]
for (const s of SECTIONS) {
  body.push(h1(s.title))
  if (s.intro) body.push(para(s.intro))
  for (const b of s.bullets) body.push(bullet(b))
}
body.push(h1('What I’m waiting on you for'))
body.push(h2('Producer Studio'))
for (const w of WAITING) body.push(numbered('waiting')(w))
body.push(h2('Other apps (from this week’s work)'))
for (const w of WAITING_OTHER) body.push(numbered('waitingOther')(w))
body.push(h1('Document history'))
body.push(table(['Date', 'Change'], HISTORY, [1800, 7560]))

const doc = new Document({
  creator: 'Claude',
  title: 'Producer Studio: what changed this week',
  styles: {
    default: { document: { run: { font: FONT, size: 22 } } },
    paragraphStyles: [
      { id: 'Title', name: 'Title', basedOn: 'Normal', run: { font: FONT, size: 40, bold: true, color: ACCENT }, paragraph: { spacing: { before: 0, after: 80 }, keepNext: true } },
      { id: 'Heading1', name: 'Heading 1', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { font: FONT, size: 28, bold: true, color: ACCENT }, paragraph: { spacing: { before: 300, after: 120 }, keepNext: true, outlineLevel: 0 } },
      { id: 'Heading2', name: 'Heading 2', basedOn: 'Normal', next: 'Normal', quickFormat: true, run: { font: FONT, size: 24, bold: true, color: '404040' }, paragraph: { spacing: { before: 200, after: 100 }, keepNext: true, outlineLevel: 1 } },
    ],
  },
  numbering: {
    config: [
      { reference: 'bullets', levels: [{ level: 0, format: LevelFormat.BULLET, text: '•', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 540, hanging: 270 } } } }] },
      { reference: 'waiting', levels: [{ level: 0, format: LevelFormat.DECIMAL, text: '%1.', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 540, hanging: 360 } } } }] },
      { reference: 'waitingOther', levels: [{ level: 0, format: LevelFormat.DECIMAL, text: '%1.', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 540, hanging: 360 } } } }] },
    ],
  },
  sections: [
    {
      properties: { page: { size: { width: 12240, height: 15840 }, margin: { top: 1440, right: 1440, bottom: 1440, left: 1440 } } },
      footers: {
        default: new Footer({
          children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [run('Producer Studio weekly writeup · page ', { size: 18, color: '808080' }), new TextRun({ children: [PageNumber.CURRENT], font: FONT, size: 18, color: '808080' })] })],
        }),
      },
      children: body,
    },
  ],
})

const out = process.argv[2] || 'Producer-Studio-weekly.docx'
Packer.toBuffer(doc).then((buf) => {
  fs.writeFileSync(out, buf)
  console.log('wrote', out, buf.length, 'bytes')
})
