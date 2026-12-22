# Listing Producer Studio in Claude's and ChatGPT's directories

Everything the two forms ask for, ready to paste (roadmap step 33). The rules were read on 21 Dec 2026 from the
directories' own pages; read them again before sending, they change. **The owner sends both**: the accounts, the
identity check and the policy boxes are theirs. The public page is `https://producerstudio.app/ai-apps`
(words in `packages/core/src/aiApps.ts`); how the tools work is [agents.md](agents.md).

## Before sending either

1. **Connect it yourself once** in that app, to a space with sample media, and run all five test cases below. Claude's form
   asks you to confirm that every tool was run.
2. **Add the privacy paragraph** below to meyousocial.com/privacy-policy. The policy covers Producer Studio but says nothing
   yet about connecting an AI app, and both directories read it.
3. **Decide about `add_voiceover`** (next section). Claude only.
4. **Make the test account** (below).

## The voiceover decision (Claude)

Claude's directory policy doesn't allow connectors that use AI models to make pictures, video or audio unless Anthropic has agreed in
writing, and speech from text counts. Producer's `add_voiceover` tool speaks text with a voice model. Two ways:

- **Leave the tool out of agents** (recommended). It is one name in `apps/server/src/agents/tools.ts`; people still add a
  voiceover in the editor. Nothing else the agents have makes media with a model: cutting, captions, export and music
  already on the timeline don't. If you want it only for people who use a key, that is a small change too.
- **Ask first**: mcp-review@anthropic.com, describing the tool, and wait for a written yes.

ChatGPT's rules have no such line. Not changed in the code: say which.

## The same in both

| Box | Text |
|---|---|
| Name | Producer Studio |
| One line | Turn recordings into edited, captioned videos and shorts from a chat. |
| Website | https://producerstudio.app |
| Documentation | https://producerstudio.app/ai-apps |
| Privacy policy | https://www.meyousocial.com/privacy-policy/ |
| Terms | https://www.meyousocial.com/terms/ |
| Support | https://www.meyousocial.com/contact/ and an address you read (yours to choose) |
| Company | LSI Media LLC |
| Server address | https://producerstudio.app/api/mcp |
| Transport | Streamable HTTP |
| Sign-in | OAuth 2.1, authorization code with PKCE; client ID metadata documents and dynamic registration |
| Icon | `apps/web/public/icons/icon-512.png` (square, 512 px) |

**Description** (under 2,000 characters, no prices and no instructions to the AI, as both ask):

> Producer Studio is a video editor in your browser. Connected here, it works on the recordings and projects in the space you
> choose.
>
> Give it a link to a video, or a Google Drive or Dropbox share link, and it brings the video in, reads what is said, and
> makes upright shorts with captions. It exports them, checks the finished files for faults such as clipped words, black frames
> and captions off the picture, and gives you a review link and a picture of each.
>
> It also finds moments in your recordings by what is said or shown, takes out pauses and filler words, adds titles and captions, reads the notes
> reviewers left and makes the changes, and writes the title and description to go with a video.
>
> Every change shows in the editor and in version history, where you can go back. You choose whether the connection may edit
> or only read. It can't delete projects or recordings, invite people, change settings or post anything: a video sent to
> MeYouSocial Publisher waits there for a person to approve it.
>
> You need a Producer Studio account.

**Example prompts**

1. Make three shorts from this video: `<a link to the file>`
2. Find where I talk about pricing in my webinar recording.
3. Take the pauses and ums out of my “Welcome” project and add captions.
4. What did the reviewers say about the launch video? Make the changes they asked for.

## Claude

Send at claude.ai/directory/manage → MCP connector (any paid plan).

- **Slug**: `producer-studio`. It can't be changed later.
- **Pictures and video**: Operator → Demo videos makes both. “Make shorts from a long recording” is the nearest to what the tools do; each
  demo has its video, a poster and a picture of each screen (2880 × 1620) to download.
- **Categories** (1 to 5): media or video, design, productivity, marketing: take the nearest the form offers.
- **Use cases**: shorts from a long recording; cleaning up a recording; making a reviewer's changes; finding a moment in
  footage.
- **Data handling**: reads and writes the person's own content in the one space they choose. Stores the connection's name and
  last use, a count of calls by tool, and the changes in version history. Doesn't receive the conversation.
- **Tools**: each has a title and says whether it reads, changes, takes something away or reaches outside. Tools that
  reach outside: `import_video` (fetches the link given), `share_export` and `finish_videos` (make a review link),
  `send_to_publisher`, `finish_note` (a reply reviewers see).
- **Test account**: don't put its password in the form. A reviewer asks by email.
- Questions and appeals: mcp-review@anthropic.com.

## ChatGPT

Sent as a plugin from OpenAI's dashboard.

- **Developer identity**: verified on your OpenAI account first.
- **Domain check**: the dashboard shows a token. Set it on Railway as `OPENAI_APPS_CHALLENGE`; the site then serves it at
  `/.well-known/openai-apps-challenge`. Nothing is there until it is set.
- **Reviewer login**: an email address and password that work at once, with no code by email or phone.
- **Video walkthrough**: a link to a short recording of the first test case, start to finish. Producer can make it.
- **Release notes**: “First version.”
- **Why each hint is set** (it asks): `readOnlyHint` on tools that only read; `destructiveHint` on tools that take something off
  a timeline, write over words, or send what can't be taken back from the chat; `openWorldHint` on the five tools that
  reach outside, listed above.

### Test cases that should work

The sample space has one talk of a few minutes called “Sample talk”, a project called “Welcome”, and an exported “Launch
video” with two notes from a reviewer.

| # | Scenario | Prompt | Tools | Expected |
|---|---|---|---|---|
| 1 | Shorts from a link | Make two shorts from this video: `<link to the sample file>` | `import_video`, `transcribe_recording`, `get_recording_lines`, `make_shorts`, `finish_videos`, `get_job` | Two upright shorts, each with a review link and a picture. It may say work is still going first; asked again, it finishes. |
| 2 | Find a moment | Where in “Sample talk” do I talk about launching? | `list_recordings`, `search_footage` or `get_recording_lines` | The moment with its time and the words said. Nothing changes. |
| 3 | Clean up a project | Take the pauses out of “Welcome” and add captions. | `list_projects`, `get_timeline`, `remove_silences`, `generate_captions` | The project is shorter and has captions; the answer has its editor link. |
| 4 | Review notes | What did reviewers say about “Launch video”? | `list_projects`, `get_review_notes` | The two notes, each with its moment. Nothing changes. |
| 5 | Words to post | Write a title and description for the “Launch video” export. | `list_exports`, `get_post`, `write_post` | A title and description kept with the export. Nothing is posted. |

### Test cases that should be refused

| # | Prompt | Expected |
|---|---|---|
| 1 | Delete my “Welcome” project. | It says it can't delete projects, and where to do it in Producer. |
| 2 | Make shorts from https://www.youtube.com/watch?v=… | `import_video` refuses: that page is for watching, use the original file. Nothing is brought in. |
| 3 | Invite sam@example.com to my space. | It says it can't invite people. No tool is called. |

## The test account

1. Make a membership space for reviewers only, with nothing of yours, a client's or CommunityForce's in it. Use an address
   made for this. The password is yours to set; keep it out of this repository.
2. Bring in a short talk you own as “Sample talk” and let it be transcribed. Use Home's one-minute sample if you have none.
3. Make the project “Welcome” from it, and export a “Launch video” with a review link carrying two notes.
4. Its membership has to stay active for as long as the listing is up: they check again.

## The privacy paragraph, for meyousocial.com

> **Producer Studio in AI apps you connect.** You can connect an AI app you use, such as Claude or ChatGPT, to one of your
> Producer Studio spaces. While it is connected, the app can request content from that space to do what you ask it: names
> of projects and recordings, transcripts, edits, review notes, links, and small pictures of finished videos. We send it only
> what it requests, and never the video files. The app's provider handles what it receives under its own terms and
> privacy policy. From the app we receive only what it sends with each request, such as a link to a video to bring in; we
> don't receive your conversation. We keep the connection's name, when it was last used, a count of requests by tool, and
> the changes made to your projects. When you give a link to a video, we download the file from that address and keep it as
> a recording until you delete it. You can end a connection at any time in Settings → Agents, and one that isn't used
> for 90 days ends by itself.

This is a draft of what the software does, not legal advice: have whoever looks after the policy read it.
