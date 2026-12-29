// What's new: the changes people can see, newest first, each with when it went live and where to find it. The app
// shows a banner with the ones made since the person last closed it ("Since you were last here") and a "This week" view
// (shell/WhatsNew.tsx); when they last closed it is kept on their account (GET/POST /api/account/whats-new).
//
// Add an entry with every release people would notice: `at` is when it went live (the deploy commit's time, with its
// offset), `title` a few words, `text` one or two plain sentences, `where` how to find it. Newest first; never reuse an id.

export interface WhatsNewEntry {
  /** Stable and unique: never reused. */
  id: string
  /** When it went live, ISO 8601 with its offset. */
  at: string
  title: string
  text: string
  /** How to find it, in the app's words. */
  where?: string
}

export const WHATS_NEW: WhatsNewEntry[] = [
  {
    id: 'more-pictures',
    at: '2026-12-28T19:52:57-05:00',
    title: 'Pictures for many more everyday words',
    text: 'In a video made from an idea, the moving illustrations now have a picture for words such as Earth, email, coffee, security and target. Before, those came out as a plain circle with the word on it.',
    where: 'Producer AI → From an idea, clips or images; the visual is called Animation',
  },
  {
    id: 'hearing-range',
    at: '2026-12-28T16:59:59-05:00',
    title: 'A more honest time for hearing your recording',
    text: 'Before it writes a script, Producer now says how long that should take as a range, such as “1 to 4 minutes”, going by how the last recordings went. Recordings of one to two and a half minutes are also heard in small parts, so they should wait less when the servers are busy.',
    where: 'Home → From a recording',
  },
  {
    id: 'names-asked',
    at: '2026-12-27T21:37:07-05:00',
    title: 'Producer asks how a name is spelled',
    text: 'When a name is about to go on a graphic, a short or in a post and isn’t on your space’s list, Producer asks once: “Is it Christina Cook?” Your answer is kept for next time. And a short that may not give what its title promises is now shown last, with the reason, for you to decide.',
    where: 'Graphics over footage, Make shorts and Ready to post; the list is in Settings → Names',
  },
  {
    id: 'hearing-faster',
    at: '2026-12-27T21:37:07-05:00',
    title: 'Long recordings are heard about four times faster',
    text: 'An hour of speech now takes about 8 minutes instead of nearly 40. Producer says how long is left, and you can go on working: you get a notice when the words are ready.',
    where: 'Editor → Transcript',
  },
  {
    id: 'desktop-0121',
    at: '2026-12-27T21:12:43-05:00',
    title: 'Desktop app 0.12.1: safer, and no more black frames',
    text: 'Security updates throughout, so please install this one. Exports no longer start on a black frame or lose a caption for a moment, and titles, posts and shorts are checked against what you said. Download it from GitHub; it doesn’t update itself yet.',
    where: 'github.com/igrant9679/producer-studio/releases',
  },
  {
    id: 'shorts-checked',
    at: '2026-12-27T14:47:38-05:00',
    title: 'Titles and hooks on shorts are checked too',
    text: 'When your AI finds shorts in a recording, it now reads each title and hook again beside what is said in that short, and puts right any that promise more. It says how many it changed.',
    where: 'Create new → Make shorts from a recording',
  },
  {
    id: 'posts-checked',
    at: '2026-12-27T11:52:18-05:00',
    title: 'Titles and posts are checked against what you said',
    text: 'Your AI now reads its titles, description and captions again beside your video, and puts right anything that says more than you do. Shorts are picked without the lines you said twice, so their length and words are the ones you get. And captions no longer show a short word that was cut.',
    where: 'Exports & sharing → Ready to post, and Create new → Make shorts from a recording',
  },
  {
    id: 'better-retakes',
    at: '2026-12-26T20:27:36-05:00',
    title: 'Clean up this recording finds more repeated lines',
    text: 'It now sees a long line said again in one breath. When you start a line again, stop and go straight on to something new, only the false start is cut. What you say only once stays: a list such as “we have flooding, we have drought” is left alone. And captions no longer get words nobody said when a recording goes silent.',
    where: 'Right-click a recording on the timeline → Clean up this recording',
  },
  {
    id: 'desktop-0120',
    at: '2026-12-26T19:38:00-05:00',
    title: 'Desktop app 0.12.0: everything since 0.11.0',
    text: 'The Windows app gets the rough cut before the money is spent, the guided move to your own AI key, exports that start again by themselves when they get stuck, and Tell us when something isn’t working. Download it from GitHub; it doesn’t update itself yet.',
    where: 'github.com/igrant9679/producer-studio/releases',
  },
  {
    id: 'own-ai-key',
    at: '2026-12-26T19:37:00-05:00',
    title: 'Move to your own AI key, step by step',
    text: 'One page shows what your videos have used, which AI company suits them, about what they cost on each, and every step to a key. Then it tries each thing you use and says if any wouldn’t work. You can do it during the trial: the trial’s AI is used first.',
    where: 'Settings → AI → Set up your AI key',
  },
  {
    id: 'report-problem',
    at: '2026-12-26T17:55:00-05:00',
    title: 'Tell us when something isn’t working',
    text: 'Help has Report a problem, and anything that fails has a Tell us button beside it. You see exactly what is sent, your recordings and scripts are not in it, and the answer comes to you by email.',
    where: 'Help → Report a problem',
  },
  {
    id: 'rough-cut',
    at: '2026-12-25T22:27:29-05:00',
    title: 'Watch a rough cut before the money is spent',
    text: 'A video from an idea now shows you a rough cut first: the real voice, music and captions, with quick sketches where a drawing, AI picture or AI clip would cost money. Pause where something is wrong, say what to change, drop a scene, then make it. Claude or ChatGPT can do this for you too.',
    where: 'New video → From an idea → See a rough cut',
  },
  {
    id: 'desktop-0110',
    at: '2026-12-21T16:29:06-05:00',
    title: 'Desktop app 0.11.0: everything since 0.10.0',
    text: 'The Windows app gets the first screen that asks what you came to do, with the sample recording, your brand kit filled in from your website, and a free trial’s days and AI left. Settings → Agents says where to connect an AI app. Download it from GitHub; it doesn’t update itself yet.',
    where: 'github.com/igrant9679/producer-studio/releases',
  },
  {
    id: 'brand-from-website',
    at: '2026-12-21T13:04:49-05:00',
    title: 'Your brand kit, filled in from your website',
    text: 'Give your website’s address and Producer reads its colours, fonts, logo and name, each shown with where it came from. Untick what isn’t right, then save. It can also say how the site talks, as a rule for your AI.',
    where: 'Brand kit → Fill in from your website',
  },
  {
    id: 'ai-chat-finished-shorts',
    at: '2026-12-21T12:38:28-05:00',
    title: 'Finished shorts from your AI chat',
    text: 'Give Claude or ChatGPT a link to a video (the file itself, or a Google Drive or Dropbox share link) and ask for shorts. It brings the video in, makes them, exports and checks them, and answers with a review link and a picture of each.',
    where: 'Settings → Agents',
  },
  {
    id: 'trial-first-minutes',
    at: '2026-12-19T17:39:16-05:00',
    title: 'A new space asks what you came to do',
    text: 'Home now starts with four ways in: clean up a recording, make shorts from a long one, record yourself, or a video from an idea, each with Producer’s choices already made. No recording to hand? Use our one-minute sample.',
    where: 'Home',
  },
  {
    id: 'trial-in-view',
    at: '2026-12-19T17:39:16-05:00',
    title: 'Your free trial, in plain view',
    text: 'Home and Usage say how many days and how much AI your free trial has left, and near the end what happens next. You get an email when the trial is nearly used or nearly over, and when a membership ends.',
    where: 'Home, Usage',
  },
  {
    id: 'desktop-0100',
    at: '2026-12-18T16:09:46-05:00',
    title: 'Desktop app 0.10.0: everything since 0.9.2',
    text: 'The Windows app catches up with the website: cuts placed by listening, recipes, conversations, Find it in your footage with the pictures looked at on your own computer, faster exports, names spelled right, pictures to post and guides that answer. A space whose membership ended is read-only in the app too. Download it from GitHub; it doesn’t update itself yet.',
    where: 'github.com/igrant9679/producer-studio/releases',
  },
  {
    id: 'membership-trial-ai',
    at: '2026-12-17T18:20:32-05:00',
    title: 'Your free trial’s AI, in dollars',
    text: 'A membership’s 14-day free trial runs on the server’s AI, up to $10. Usage shows how much of it is used. After the trial, AI runs on your own key, added in Settings → AI; everything else works the same at every tier.',
    where: 'Usage',
  },
  {
    id: 'membership-ended-read-only',
    at: '2026-12-17T18:20:32-05:00',
    title: 'A space whose membership ended stays readable',
    text: 'When a membership is cancelled or runs out, its space becomes read-only for 30 days: you can still open, watch, export and download everything, and renewing makes it a working space again.',
  },
  {
    id: 'record-on-a-phone',
    at: '2026-12-17T16:08:26-05:00',
    title: 'Record yourself on a phone',
    text: 'Open Producer in your phone’s browser and press Record yourself on Home: front or back camera, upright 9:16 or sideways, a teleprompter you tap to hold, and the screen kept on while you record. The editor opens on the recording.',
    where: 'Home → Record yourself',
  },
  {
    id: 'uploads-weak-connection',
    at: '2026-12-17T16:08:26-05:00',
    title: 'Uploads that survive a weak connection',
    text: 'Files from 8 MB now go up in small pieces. When the connection drops, the upload waits for it and carries on by itself; a recording whose upload stopped stays on the device and carries on from where it stopped.',
  },
  {
    id: 'phone-screens',
    at: '2026-12-17T16:08:26-05:00',
    title: 'Approve, post and check results from a phone',
    text: 'A review link’s Approve and Ask for changes, Ready to post with Send to Publisher, and Results now fit a phone’s screen, with the buttons in reach.',
  },
  {
    id: 'image-templates',
    at: '2026-12-17T13:24:40-05:00',
    title: 'Image templates in your brand',
    text: 'Templates → Images now shows the quote card and carousel layouts drawn in your brand’s colours, fonts and logo, in each network’s size. Make one from a video with Pictures to post.',
    where: 'Templates → Images',
  },
  {
    id: 'pictures-ai-look',
    at: '2026-12-17T13:24:40-05:00',
    title: 'Have your AI look at pictures before you post them',
    text: 'In Pictures to post, your AI can look at a quote card or carousel for a word misspelt or cut off, words lost in the picture behind them, or a logo that looks broken. The price is shown before you ask; it is usually a few cents.',
    where: 'Ready to post → Pictures to post → Have the AI look at them',
  },
  {
    id: 'help-answers-everywhere',
    at: '2026-12-17T13:24:40-05:00',
    title: 'Ask the assistant how to do something',
    text: 'Ask the editor’s assistant “how do I…” and it answers from the Help guides, with the real names of the buttons, and offers to do it. In the desktop app, a computer linked to the website now uses your space’s names list and shows what is coming up in Publisher.',
    where: 'The assistant in the editor; Settings → Names',
  },
  {
    id: 'graphics-ai-picks-again',
    at: '2026-12-17T04:19:36-05:00',
    title: 'Add graphics: your AI picks the moments again',
    text: 'For a while, Add graphics quietly offered only the numbers and lists a program could find, because the AI’s answer was refused. Your AI now picks the moments and writes the graphics again, with pictures and footage where they help.',
    where: 'Right-click a recording → Add graphics…',
  },
  {
    id: 'live-site-counts',
    at: '2026-12-16T23:57:40-05:00',
    title: 'What the people who run Producer can see',
    text: 'The people who run Producer now see counts of what happens each week: how many spaces uploaded, edited, exported and shared, how many jobs finished or failed and why, and how long exports took on the server. It helps them see what to fix and speed up first. They never see the names of your projects or files, your words or your pictures, and nothing new is recorded in your browser.',
    where: 'Settings → What the people who run Producer see',
  },
  {
    id: 'pictures-to-post',
    at: '2026-12-16T18:59:15-05:00',
    title: 'Pictures to post',
    text: 'Make a quote card or a carousel from what you say in a video, in your brand’s colours and fonts and in each network’s size: portrait for Instagram, Facebook and Threads, square for LinkedIn, wide for X and Bluesky, and 9:16 for stories. Every quote is a line as you said it, and each picture is checked at the size it is seen in a phone’s feed. Download them, find them in the post kit, or send them to Publisher. Exports & sharing now shows what is really coming up in Publisher, in place of the old calendar.',
    where: 'Exports & sharing → Pictures, or Ready to post → Pictures to post…',
  },
  {
    id: 'help-that-answers',
    at: '2026-12-16T13:26:57-05:00',
    title: 'Help that answers',
    text: 'Help now opens on short guides, one for each job: make shorts, edit a recording of yourself, add captions, fix misheard names, export and check, share for approval, invite people and more. The guides for the page you are on come first, and you can search them with your own words, like “how do I get subtitles”. The search at the top (Ctrl K) finds them too. Each step names the buttons exactly as they appear.',
    where: 'Help (?) and the editor’s Help → Guides',
  },
  {
    id: 'names-spelled-right',
    at: '2026-12-16T02:35:39-05:00',
    title: 'Names spelled right',
    text: 'Keep a list of the names, products and words your space uses, spelled right. In a transcript, Names shows the words that may be one of them, written the way the speech model heard it ("chat GPT", "Mogbilly", "Superbase"), with the words around them: tick the ones to change and press Change, and the transcript and its captions are fixed. Select a word and press Correct to fix it yourself and add it to the list, so it is found next time. Nothing changes until you choose, and the AI that writes your posts and titles spells them this way too.',
    where: 'Settings → Names, and Transcript → Names',
  },
  {
    id: 'faster-exports',
    at: '2026-12-14T21:25:15-05:00',
    title: 'Faster exports',
    text: 'Most MP4 exports now take half the time or less: the stretches of your video with nothing drawn over them are copied from the recording instead of being drawn frame by frame (transitions and picture in picture are still drawn, so a video full of them gains less). Export again after a small change and the parts you did not touch are reused, so it is quicker still.',
    where: 'Export → MP4',
  },
  {
    id: 'given-up-takes',
    at: '2026-12-14T16:52:53-05:00',
    title: 'Clean up keeps the take you finished',
    text: 'If you say a line, start it again and give up, Producer now keeps the whole one and cuts the rest. It also no longer loses the first words of a line you said in two breaths.',
    where: 'Right-click a recording → Clean up this recording, and in Edit my recording, recipes and shorts',
  },
  {
    id: 'crash-reports',
    at: '2026-12-14T16:43:21-05:00',
    title: 'Producer tells us when a page breaks',
    text: 'If a page stops working, Producer now tells its own server what went wrong and where in its code, so it can be fixed without you having to write in. It leaves out what you typed, the names of your files and the address you were at.',
    where: 'Settings → When a page breaks says what is sent',
  },
  {
    id: 'results',
    at: '2026-12-14T15:21:46-05:00',
    title: 'See how your videos did',
    text: 'Videos you send to Publisher now show their views, likes and comments in Producer once they are posted, and after a week how each did against your usual. With enough videos it says what your best ones have in common, and only when luck is unlikely to explain it. Make shorts tells your AI which earlier videos did well, as a hint you can turn off.',
    where: 'Results, in the menu under Exports & sharing',
  },
  {
    id: 'review-approve',
    at: '2026-12-14T14:08:19-05:00',
    title: 'Ask for approval with a share link',
    text: 'A share link can now ask whoever opens it to Approve the video or Ask for changes, with notes on the moments that need work. They need no account. You get the answer in Producer and the notes as a list to work through. Notes move with the video when you cut it, and after the next export you can show the new version at the same link.',
    where: 'Share in the editor → Ask for approval; the notes are in the Comments panel',
  },
  {
    id: 'find-footage',
    at: '2026-12-14T11:04:38-05:00',
    title: 'Find it in your footage',
    text: 'Type what you are looking for, like “whiteboard” or “people outdoors”, and see the moments in your recordings and pictures that show it, or where it is said, and open the clip right there. Cutaways now look in your own footage before free stock. It knows what things look like, not who people are. Clips you already have are being looked through now, newest first.',
    where: 'The search box in the Library’s Assets; Find a shot in the editor’s Media panel',
  },
  {
    id: 'conversations',
    at: '2026-12-13T12:53:58-05:00',
    title: 'Conversations: it cuts to whoever is talking',
    text: 'For interviews and podcasts. Producer works out who speaks when, you name each person once, and it frames whoever is talking, with a split view for quick exchanges. If everybody had a camera of their own, it lines the recordings up by their sound and cuts between them. Shorts made from that recording follow the conversation too.',
    where: 'Create new → Edit a conversation; or right-click a video clip → Frame the conversation…',
  },
  {
    id: 'recipes',
    at: '2026-12-13T00:51:03-05:00',
    title: 'Recipes: edit the next recording the same way',
    text: 'Edit one recording the way you like it and save it as a recipe: the cuts, zooms, voice polish, look, captions, graphics, cutaways and shorts. Then run it on another recording, or on twenty at once, for one price shown first. Each becomes a new project, with a list of what was done and what to look at before you export.',
    where: 'Recipes in the sidebar; Save as a recipe after Clean up this recording; or tick recordings in the Library and choose Run a recipe',
  },
  {
    id: 'cuts-you-can-trust',
    at: '2026-12-12T21:52:12-05:00',
    title: 'Cuts you can trust',
    text: 'Cuts in speech are now placed by listening to the sound, so words keep their endings and far more of the pauses are found. After an export, the finish check also listens to every cut and lists any word that sounds clipped: press Play to hear it, and Fix to give it more room.',
    where: 'Clean up this recording, Remove pauses, Make shorts; then Check on an export',
  },
  {
    id: 'agents-signin',
    at: '2026-12-12T16:08:00-05:00',
    title: 'Connect Claude or ChatGPT by signing in',
    text: 'No key to copy: give your AI app Producer’s address, sign in, choose the space and what it may do, and press Allow. ChatGPT can connect this way too. Keys still work for other apps and scripts.',
    where: 'Settings → Agents → Connect an AI app',
  },
  {
    id: 'agents-finish',
    at: '2026-12-12T14:54:00-05:00',
    title: 'Claude can finish the job',
    text: 'A connected AI app can now make shorts from the best moments of a recording, export them, write the words to post, give you a link to share and send a video to Publisher, where it waits for approval. Try: “Find the three best moments in Tuesday’s recording, make them shorts and export them.”',
    where: 'Settings → Agents',
  },
  {
    id: 'agents',
    at: '2026-12-12T13:45:00-05:00',
    title: 'Let Claude edit for you',
    text: 'Connect Claude, or another AI app that speaks MCP, to your space with a key. It can list your projects and recordings, read what is said, start a project, cut, caption and add titles. Every change shows in the editor and in version history, and it can’t delete projects or media.',
    where: 'Settings → Agents',
  },
  {
    id: 'desktop-092',
    at: '2026-12-12T12:28:21-05:00',
    title: 'Desktop app 0.9.2: other languages',
    text: 'The desktop app now hears about 100 languages on your own computer, translates your captions and dubs your video, as the website does. Download it from GitHub; it doesn’t update itself yet.',
    where: 'github.com/igrant9679/producer-studio/releases',
  },
  {
    id: 'send-to-publisher',
    at: '2026-12-11T19:43:03-05:00',
    title: 'Send a finished video to Publisher',
    text: 'Connect your space to MeYouSocial Publisher once, then Send to Publisher in Ready to post makes the video a social post there with its words for each network. It waits in Publisher for approval before anything is posted. Make shorts can send them all at once.',
    where: 'Settings → Publisher, then Ready to post → Send to Publisher',
  },
  {
    id: 'dubbing',
    at: '2026-12-11T18:29:33-05:00',
    title: 'Dub your video into another language',
    text: 'Translate your captions, then Dub… has a Gemini voice speak them at their times on their own track, your own voice lowered underneath. The price is shown first, on your space’s Gemini key.',
    where: 'Captions tab → Dub…',
  },
  {
    id: 'hears-other-languages',
    at: '2026-12-11T17:32:30-05:00',
    title: 'Recordings in other languages',
    text: 'Producer now hears about 100 languages, not only English, and tells which one you speak. Captions, Edit my recording, shorts and Ready to post work in your language, and your AI writes in it.',
    where: 'Transcribe, Edit my recording, Make shorts',
  },
  {
    id: 'captions-translated',
    at: '2026-12-11T16:41:17-05:00',
    title: 'Captions in other languages',
    text: 'Your AI translates your captions into up to five languages at once, each its own caption track with the same timing, the price shown first. The post kit has every language’s caption file.',
    where: 'Captions tab → Translate…',
  },
  {
    id: 'desktop-091',
    at: '2026-12-11T15:09:57-05:00',
    title: 'Desktop app 0.9.1: record your screen and zoom to where you worked',
    text: 'The desktop app has Record now with its own chooser of screens and windows, and for a whole screen, smooth zooms to where your mouse settled while you worked. It also has this week’s shorts, Ready to post and cutaways. Download it from GitHub; it doesn’t update itself yet.',
    where: 'github.com/igrant9679/producer-studio/releases',
  },
  {
    id: 'record-now',
    at: '2026-12-11T14:32:21-05:00',
    title: 'Record in Producer, with a teleprompter',
    text: 'Record your camera, your screen, or both with your camera in a corner, without leaving Producer. Your script scrolls at the top of the picture, just under the camera, and Write it for me has your AI write one. Watch it back, then Producer edits it with you.',
    where: 'Create new → Edit my recording → Record now',
  },
  {
    id: 'cutaways-everywhere',
    at: '2026-12-11T13:24:49-05:00',
    title: 'Cutaways at the end of Edit my recording, and in your shorts',
    text: 'At the end of Edit my recording, tick With cutaways beside Add graphics next to have your AI’s cutaways ready to go on. Shorts made from a recording’s menu keep the cutaways of your edit that fall inside them, over the same words.',
    where: 'Edit my recording → Done; right-click a recording → Make shorts from this recording…',
  },
  {
    id: 'cutaways-sources',
    at: '2026-12-11T12:48:50-05:00',
    title: 'Cutaways from your media library, or an AI clip',
    text: 'A cutaway’s footage can now come from your media library (the clip that best matches its words) or be an AI clip made from them by your space’s video model, its price shown before anything is made. Free stock is still the default.',
    where: 'Graphics over footage → See the stills, beside a cutaway',
  },
  {
    id: 'cutaways-stock',
    at: '2026-12-11T11:47:22-05:00',
    title: 'Cutaways: footage of what you’re talking about',
    text: 'Graphics over footage can now cut away to a few seconds of footage while you keep talking: a place, an object, people at work. Your AI suggests them, finds free stock footage and looks at each clip before using it, and you see the one it chose, who made it and what it passed over. Another finds a different one.',
    where: 'Right-click a recording → Add graphics…, or Edit my recording → Add graphics next',
  },
  {
    id: 'ready-to-post-kit',
    at: '2026-12-11T10:40:30-05:00',
    title: 'A post kit, and posts for every short',
    text: 'Post kit downloads one zip with everything a post needs: the video, its thumbnails, its caption file and the words to post. At the end of Make shorts, tick Write their posts beside Export all to have the words and a thumbnail made for every short as it finishes; the price is shown first.',
    where: 'Exports → Post kit, or Make shorts → Export all → Write their posts',
  },
  {
    id: 'ready-to-post-thumbnails',
    at: '2026-12-11T03:18:05-05:00',
    title: 'Three thumbnails for every export',
    text: 'Thumbnails draws three designs from a frame of your video: you cut out over your brand colour, the frame with your words and logo, and a bold headline. Your AI suggests two to five words that add to the title, or type your own. Each is checked at the size people see it in a list, and the one you choose becomes the export’s thumbnail and share poster. A 1280×720 JPG for YouTube, or a 9:16 cover for a short.',
    where: 'Exports, the export window or Ready to post → Thumbnails',
  },
  {
    id: 'ready-to-post-words',
    at: '2026-12-11T01:37:59-05:00',
    title: 'Ready to post: titles, descriptions and captions',
    text: 'For any export, your AI writes three titles (YouTube can test up to three), a description with chapters, hashtags and a caption for TikTok, Instagram Reels and LinkedIn, from what is said in the video. Producer points out any number the video never says and keeps each platform’s limits. Change anything, save, and copy each platform’s text.',
    where: 'Exports, or the export window → Ready to post',
  },
  {
    id: 'export-all-shorts',
    at: '2026-12-11T00:26:12-05:00',
    title: 'Export all your shorts at once',
    text: 'When Make shorts is done, Export all sends every short through the export queue as an MP4 for Shorts, Reels and TikTok, says first how many your plan lets start at once, and can run the finish check on each one. Shorts are also now made with their captions and hook clear of the apps’ buttons on the right.',
    where: 'Make shorts from a recording → the last step → Export all',
  },
  {
    id: 'punch-in-zooms',
    at: '2026-12-10T23:00:04-05:00',
    title: 'Punch-in zooms',
    text: 'Shorts now push in a little after each jump cut and on the moments that matter, a number, a list or a comparison, around your face, so a cut reads as a new shot instead of a skip. Pick Smooth, Quick, Slow push or None, change it later in any project, or add it to Edit my recording’s cut.',
    where: 'Make shorts from a recording → Punch-in zooms; right-click a video clip → Punch-in zooms…; Edit my recording, step 1',
  },
  {
    id: 'shorts-follow-you',
    at: '2026-12-10T21:27:40-05:00',
    title: 'Shorts that follow you',
    text: 'When you move around while you talk, each short’s 9:16 frame now follows you: it holds still while you stay near the middle and pans smoothly when you step to one side. Producer finds you with the same model the background cut-out uses, so there is nothing to set up.',
    where: 'Make shorts from a recording → The frame follows you when you move (on by default)',
  },
  {
    id: 'shorts-from-a-recording',
    at: '2026-12-10T20:26:00-05:00',
    title: 'Shorts from one recording',
    text: 'Give Producer a long talk, webinar or podcast and your AI picks the moments that stand on their own, each with a title, a hook and why. Tick the ones you want, change a word or move an edge by a sentence, and each becomes its own 9:16 short: cut, captioned, with the hook on screen.',
    where: 'Create new → Make shorts from a recording, or right-click a video clip → Make shorts from this recording',
  },
  {
    id: 'cut-out-still',
    at: '2026-12-10T18:29:01-05:00',
    title: 'See the cut-out on a still first',
    text: 'Before cutting yourself out of a whole clip, Preview on a still shows one frame cut out in a second or two, over the background you chose, so you can check the edge around your hair and hands.',
    where: 'A video clip’s Smart tab → New background → Preview on a still',
  },
  {
    id: 'desktop-090',
    at: '2026-12-09T17:44:16-05:00',
    title: 'Desktop app 0.9.0',
    text: 'The desktop app has everything from this week: the cut-out, a website as B-roll, maths and physics in drawings, and this banner. Download it from GitHub; it doesn’t update itself yet.',
    where: 'github.com/igrant9679/producer-studio/releases',
  },
  {
    id: 'speaker-cut-out',
    at: '2026-12-09T16:22:53-05:00',
    title: 'Cut yourself out of the background',
    text: 'Remove background now works with nothing to set up. Put a graphic behind you, or swap your background for your brand colour, a blur or a picture. It works best with one person filling the picture; hair and fast hands can come out soft.',
    where: 'A video clip’s Smart tab → New background, or right-click a graphic → Put the person in front',
  },
  {
    id: 'whats-new',
    at: '2026-12-09T13:38:40-05:00',
    title: 'What’s new',
    text: 'This banner: what changed since you were last here, and everything from this week. Close it and it stays away until something new ships.',
    where: 'Account menu → What’s new',
  },
  {
    id: 'website-broll',
    at: '2026-12-09T13:27:49-05:00',
    title: 'A website as B-roll',
    text: 'Show a public web page in a video as a smooth scroll that stops on the headings and pictures you talk about. Cookie banners are declined for you; you tick that the page is yours or one you have the right to show.',
    where: 'A scene’s visual → Show a website, or Add graphics → A website',
  },
  {
    id: 'physics-drawings',
    at: '2026-12-09T08:02:49-05:00',
    title: 'Physics in drawn scenes',
    text: 'Drawn scenes can drop, roll, bounce and stack things with real physics, in the 2D styles and on the 3D stage.',
    where: 'New video → From an idea, with a drawn style',
  },
  {
    id: 'maths-drawings',
    at: '2026-12-09T01:28:32-05:00',
    title: 'Maths in drawn scenes',
    text: 'Drawn scenes can write formulas, plot graphs and move a point along a curve. The new Blackboard maths style draws in chalk.',
    where: 'A scene’s drawing style → Blackboard maths',
  },
  {
    id: 'desktop-080',
    at: '2026-12-08T23:54:27-05:00',
    title: 'Desktop app 0.8.0',
    text: 'The desktop app has everything the website gained since 0.7.4. Download it from GitHub; it doesn’t update itself yet.',
  },
  {
    id: 'four-styles',
    at: '2026-12-08T23:47:50-05:00',
    title: 'Four new drawing styles',
    text: 'Pixel art, Neon, Papercut and 3D chart, for drawn scenes.',
    where: 'A scene’s drawing style',
  },
  {
    id: 'on-the-beat',
    at: '2026-12-08T22:21:31-05:00',
    title: 'Reveals on the music’s beat',
    text: 'Drawn scenes and graphics can appear on the beat of the video’s music.',
    where: 'Help → On the beat',
  },
  {
    id: 'glow-depth',
    at: '2026-12-08T20:00:06-05:00',
    title: 'Glow and depth of field for 3D scenes',
    text: 'A Finish choice for each 3D scene adds glow or a soft background, and re-renders without using your AI.',
    where: 'A 3D scene → Finish',
  },
  {
    id: 'named-shots',
    at: '2026-12-08T14:58:38-05:00',
    title: 'Named shots for drawn scenes',
    text: 'Each drawn scene gets a camera shot, such as a slow push in or an orbit. Change it with the scene’s Shot choice.',
    where: 'A drawn scene → Shot',
  },
  {
    id: 'rules-suggested',
    at: '2026-12-07T19:08:27-05:00',
    title: 'Rules suggested from your corrections',
    text: 'When you make the same correction again, Producer offers to save it as a rule, so your AI gets it right next time.',
    where: 'Settings → Rules for the AI',
  },
  {
    id: 'graphics-library',
    at: '2026-12-07T17:36:42-05:00',
    title: 'The graphics library',
    text: 'Every graphic you put on is kept for your space and offered first next time.',
    where: 'Library → Graphics',
  },
  {
    id: 'space-rules',
    at: '2026-12-07T14:37:09-05:00',
    title: 'Rules for your space',
    text: 'Write rules once, such as words to avoid or how to say your name, and every AI in your space follows them.',
    where: 'Settings → Rules for the AI',
  },
  {
    id: 'finish-look',
    at: '2026-12-07T12:51:57-05:00',
    title: 'Your AI looks over the export',
    text: 'The finish check can have your AI look at frames of the finished video for anything wrong. It shows the price first.',
    where: 'Top bar → Finish check',
  },
  {
    id: 'finish-check',
    at: '2026-12-07T10:32:31-05:00',
    title: 'A finish check before you export',
    text: 'Producer checks the video before it goes out (sound levels, words off the edge, gaps) and fixes most of what it finds in one click.',
    where: 'Top bar → Finish check',
  },
  {
    id: 'graphics-pictures',
    at: '2026-12-07T01:11:09-05:00',
    title: 'Pictures your AI draws over the footage',
    text: 'Graphics over footage can include a picture your AI draws for the moment.',
    where: 'Right-click a clip → Add graphics',
  },
  {
    id: 'graphics-framing',
    at: '2026-12-06T23:57:23-05:00',
    title: 'Graphics that know where you are',
    text: 'Graphics go beside you, on the side of the picture you aren’t on, or take the whole screen for a moment.',
    where: 'Right-click a clip → Add graphics',
  },
  {
    id: 'graphics-over-footage',
    at: '2026-12-06T22:20:25-05:00',
    title: 'Graphics over footage',
    text: 'Your AI marks the moments in a recording where a graphic helps, such as numbers and lists, and puts them on beside you.',
    where: 'Right-click a clip → Add graphics, or Add graphics next at the end of Edit my recording',
  },
  {
    id: 'edit-my-recording',
    at: '2026-12-06T19:33:35-05:00',
    title: 'Edit my recording',
    text: 'One guided path for a talking-head recording: clean it up, polish the voice, set the look and add captions.',
    where: 'New video → Edit my recording',
  },
  {
    id: 'polish-voice',
    at: '2026-12-06T14:46:02-05:00',
    title: 'Polish the voice',
    text: 'Removes background noise, evens out loud and quiet words and sets the level for online video.',
    where: 'Right-click a clip → Clean up this recording',
  },
  {
    id: 'clean-up-recording',
    at: '2026-12-06T11:27:38-05:00',
    title: 'Clean up this recording',
    text: 'Cuts repeated lines, false starts, long pauses and fillers, and your AI keeps the best take.',
    where: 'Right-click a clip → Clean up this recording',
  },
]

export const WEEK_MS = 7 * 24 * 60 * 60 * 1000

/** When an entry went live, in ms (NaN-safe: an unreadable date counts as long ago). */
export function whatsNewTime(e: WhatsNewEntry): number {
  const t = Date.parse(e.at)
  return Number.isFinite(t) ? t : 0
}

/** The entries that went live after `seenAt` (ms) and by `now`, newest first. */
export function whatsNewSince(seenAt: number, now: number, entries: WhatsNewEntry[] = WHATS_NEW): WhatsNewEntry[] {
  return byNewest(entries.filter((e) => whatsNewTime(e) > seenAt && whatsNewTime(e) <= now))
}

/** The entries that went live in the seven days up to `now`, newest first. */
export function whatsNewThisWeek(now: number, entries: WhatsNewEntry[] = WHATS_NEW): WhatsNewEntry[] {
  return whatsNewSince(now - WEEK_MS, now, entries)
}

function byNewest(entries: WhatsNewEntry[]): WhatsNewEntry[] {
  return [...entries].sort((a, b) => whatsNewTime(b) - whatsNewTime(a))
}
