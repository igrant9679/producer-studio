// The public page about using Producer Studio from Claude, ChatGPT or another AI app (roadmap step 33): what the apps'
// directories link to, at /ai-apps (apps/server/src/routes/aiApps.ts). Its words are here so that the steps on it and
// the ones in Settings → Agents are the same. **bold** is a name on screen, as in the guides. Keep what it says about
// data true: docs/integrations/listings.md repeats it, and the directories hold us to it.

/** How each app is connected, by signing in. */
export const AI_APP_STEPS = {
  claude: [
    'On claude.ai or in the Claude app, open **Connectors**, then **Add** → **Add custom connector**.',
    'Paste the address, call it Producer Studio, press **Continue**, then **Add**.',
    'Press **Connect**. This site opens: choose the space and press **Allow**.',
    'Then ask it, for example: “List my Producer projects.”',
  ],
  chatgpt: [
    'On the web, open **chatgpt.com/plugins**, press **+** and choose **Add custom MCP server**.',
    'Call it Producer Studio, paste the address as the **Server URL** and choose **OAuth**.',
    'Accept its warning and press **Create as a plugin**. This site opens: choose the space and press **Allow**.',
    'In a chat, type **@** and pick Producer Studio, then ask. Your ChatGPT plan or workspace may not allow custom servers.',
  ],
} as const

/** The public page's path. */
export const AI_APPS_PATH = '/ai-apps'

export const AI_APPS_LINKS = {
  privacy: 'https://www.meyousocial.com/privacy-policy/',
  terms: 'https://www.meyousocial.com/terms/',
  help: 'https://www.meyousocial.com/contact/',
} as const

export interface AiAppsSection {
  id: string
  title: string
  text?: string
  points?: readonly string[]
}

export const AI_APPS_TITLE = 'Producer Studio in Claude and ChatGPT'
export const AI_APPS_LEAD = 'Producer Studio is a video editor in your browser. Connect it to the AI chat you already use, then say what you want done: it works on the recordings and projects in your own space, and every change shows in the editor.'

export const AI_APPS_ASKS: ReadonlyArray<{ ask: string; does: string }> = [
  { ask: 'Make three shorts from this video.', does: 'Add a link to the file, or a Google Drive or Dropbox share link. It brings the video into your space, reads what is said, cuts three upright shorts with captions, checks the finished files, and gives you a review link and a picture of each.' },
  { ask: 'Find where I talk about pricing in last week’s webinar.', does: 'Searches what is said and shown in your recordings and gives you the moments.' },
  { ask: 'Take the pauses and the ums out of my “Welcome” project and add captions.', does: 'Makes the cuts in that project. You can go back to any earlier version.' },
  { ask: 'What did the reviewers say about the launch video? Make the changes they asked for.', does: 'Reads the notes people left on your review link, makes each change, and marks the notes done.' },
  { ask: 'Write a title and description for the exported video.', does: 'Reads the finished video’s own words and keeps the text beside it, ready for you to post.' },
]

/** After the steps to connect. */
export const AI_APPS_SECTIONS: readonly AiAppsSection[] = [
  {
    id: 'may',
    title: 'What it can and can’t do',
    points: [
      'It works in the one space you choose, as you. You decide whether it may edit or only read.',
      'It can find recordings, read what is said, make and change projects, export videos, make review links, and write the words to post.',
      'It can’t delete a project or a recording, invite people, change settings, buy anything, or spend your space’s AI credit.',
      'It posts nothing. A video it sends to MeYouSocial Publisher waits there for a person to approve it.',
      'A review link can be opened by anyone who has it. You can end one at any time: on the Exports page, press Stop sharing.',
    ],
  },
  {
    id: 'data',
    title: 'Your data',
    points: [
      'What the AI app gets: only what it asks for to do what you said, from the space you chose. That can be names of projects and recordings, what is said in them, edits, review notes, links, and a small picture of a finished video. It never gets the video files themselves.',
      'What Producer gets: only what the app sends with a request, such as a link to a video or the title for a short. Producer doesn’t see your conversation.',
      'What Producer keeps: the name of the connection and when it was last used, how many times each tool was used, and the changes made to your projects, in their version history. A video you bring in by link is kept like any recording, until you delete it.',
      'Who else sees it: the maker of your AI app handles what it receives under its own privacy policy. Producer doesn’t sell your data, share it with advertisers, or train AI on it.',
      'Stopping it: open Settings → Agents in Producer and press Remove. The app loses its access straight away.',
    ],
  },
  {
    id: 'trouble',
    title: 'If something goes wrong',
    points: [
      'The app asks you to sign in again: a connection that isn’t used for 90 days ends by itself. Connect it again the same way.',
      'It says it only reads: you chose Read only, or you can’t edit that space. Connect again and choose Read and edit, or ask the space’s owner.',
      'It can’t find a project or a recording: it only sees the space you chose. Connect again to choose another one.',
      'A video link doesn’t come in: open the link in a private window. If you can’t download the file there, neither can Producer. In Google Drive, set General access to “Anyone with the link”. Links to YouTube and other sites for watching don’t work: use the original file.',
      'It says work is still going: long videos take minutes. Ask it to look again.',
    ],
  },
]
