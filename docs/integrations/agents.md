# Agents: an AI app working in a space (MCP)

Producer Studio's roadmap step 13 (built 12 Dec 2026). A person connects an AI app they already use (Claude, ChatGPT, or
any other that speaks **MCP**, the Model Context Protocol) to one of their spaces. The app's AI then reads and edits that
space's projects through tools, as that person. On the web only: the desktop app has Claude Code built in
(`apps/server/scripts/mcp-server.mjs`, a different, internal server).

## Connecting

**By signing in** (part 13c): **Settings → Agents → Connect an AI app** shows the address, `https://<site>/api/mcp`, and the
steps for each app. The app sends the person to `/connect`, where they choose the space and **Read and edit** or **Read
only** and press Allow.

- claude.ai and the Claude apps: Connectors → Add → Add custom connector → the address → Connect.
- ChatGPT: chatgpt.com/plugins → + → Add custom MCP server → the address, OAuth.
- Claude Code: `claude mcp add --transport http producer https://<site>/api/mcp`, then
  `claude mcp login producer` (or `/mcp` → producer).

**With a key**, for an app that can't sign a person in or a script: **Make a key** there, a name and its access. The key
(`psk_` and 43 characters) is shown once and goes in the header `Authorization: Bearer psk_…` (`x-api-key` works too, and
so does the bare key). Never in the address.

## Signing in (`agents/clients.ts`, `agents/oauth.ts`, `routes/oauth.ts`, `routes/connect.ts`, migration v31)

OAuth 2.1 as the MCP authorization pages ask, public clients only:

- A 401 from `/api/mcp` names `/.well-known/oauth-protected-resource/api/mcp`, which names
  `/.well-known/oauth-authorization-server`. `resource` is the address exactly and the issuer is the site: both come from
  `PUBLIC_URL`, so people must use that address. Anything else under `/.well-known` is a 404, not the website.
- **Who the app is**: a Client ID Metadata Document (Claude: `https://claude.ai/oauth/mcp-oauth-client-metadata`; Claude Code;
  ChatGPT), fetched through `media/webGuard.ts` (public addresses only, 32 KB, 5 s, no redirects) when a signed-in person
  opens `/connect`, and kept as long as it says (a minute to a day); or an id from `POST /api/oauth/register` (RFC 7591).
  Its name is only shown. Where it sends people back to must be exactly one it gave, https or this computer; a loopback
  address takes any port (Claude Code's changes each time).
- **`/connect`** (`shell/agents/ConnectPage.tsx`) says the app's name and the host it goes back to, with a warning for one on
  the person's own computer. An app that can't be checked is never sent anywhere; one whose request is wrong can only be
  sent back, told why. Every answer carries `state` and `iss`.
- **`POST /api/oauth/token`** (form): a code works once, for five minutes, with its PKCE S256 verifier; the same code again
  ends what it opened. An access token (`psa_`) lasts an hour. A renewal token (`psr_`) is swapped at each use; the same one
  again within a minute is a lost answer and works, later it was copied and the connection ends (`agent.signedout` on the
  Audit tab). 90 days unused and it signs itself out. `POST /api/oauth/revoke` is the app's own goodbye.
- A connection is an `agent_keys` row with no key (`client_id`, `client_host`) and its tokens in `agent_tokens`, so the
  rights, limits, names in version history, list and Remove below are the same. Only hashes are kept.

## Keys and connections (`agents/keys.ts`, `routes/agents.ts`, table `agent_keys`, migration v30)

- One space, one person's rights, checked on every call: no membership or a disabled account is 401; a role below editor
  makes an edit key read only (the list says so).
- Only the SHA-256 is kept (and the answer that shows the key says `no-store`, which the retry guard in `idempotency.ts`
  never writes down). Removing a key, leaving or being removed from the space, **Sign out everywhere**, a password
  reset and deleting the account or the space all delete it.
- At most 20 per person per space; `AGENT_CALLS_PER_MINUTE` (120) calls a minute each, then 429.
- People see and remove their own, owners everyone's. Making and removing are on the space's Audit tab
  (`agent.key.created`, `agent.key.removed`, `agent.connected`).

## The protocol (`agents/protocol.ts`, `routes/mcp.ts`)

One POST address for both eras, plain JSON answers, no sessions and no streams (GET and DELETE are 405):

- **2026-07-28**: every request carries `_meta` with its protocol version and capabilities, and the headers
  `MCP-Protocol-Version`, `Mcp-Method` and (for `tools/call`) `Mcp-Name`, which have to say the same (−32020, 400).
  `server/discover`, `tools/list`, `tools/call`; anything else is 404 −32601. A version we lack is 400 −32022 with the
  ones we have.
- **2025-11-25, 2025-06-18, 2025-03-26, 2024-11-05**: `initialize`, `ping`, `tools/list`, `tools/call`. Batches are refused.
- A web page's `Origin` must be this site, claude.ai, claude.com or chatgpt.com (403); apps' servers send none.
- What an agent can put right (a wrong id, a time past the end) is a tool result with `isError`, so its AI reads it.

## The tools (`agents/tools.ts`, shared helpers in `agents/common.ts`)

- **Reading** (every key): `get_space`, `list_projects`, `get_timeline`, `get_transcript` (an item's words at timeline
  times), `list_recordings`, `search_footage` (moments by what they show or what is said, with the `in` `add_media` takes),
  `get_recording_lines` (numbered lines, the lines Make shorts counts in), `get_job`.
- **Editing** (edit keys): `create_project`, `add_media`, `transcribe_recording`, `fix_findings` (what `check_video` found, as
  one change), and the editor assistant's own tools
  (`ai/tools.ts` `TOOL_SCHEMAS`) with a `projectId`: a tool added there is offered here too. Not `offer_rule` (a card in
  the editor).
- **Finishing** (`agents/finish.ts`, part 13b): `make_shorts` (moments by line number, through core `checkMoments` one at a
  time so each one changed or left out is said; `shortProject` as Make shorts makes them; following the speaker is the
  `media.track` job, and when it takes longer than the call the agent calls again with `followJobId`), `export_video`
  (`export.render`; a tall project takes the Shorts preset), `check_video` (the finish check, `export.check`, with the joins
  that sound clipped; one finished check per export is used again), `share_export` (the export's live link, or a new one;
  `askApproval` for one that asks for Approve or Ask for changes, `sameLink` to show reviewers the new version where they
  left their notes),
  `write_post` (the agent's words through `checkPostWords`, answered with `postProblems`; words a person edited need
  `replaceEdited`), `send_to_publisher` (`publisher.send`; refused as Ready to post refuses). Reading: `list_exports`,
  `get_post`, `get_results` (step 19: how the videos sent to Publisher did, what the better ones have in common; a hint
  for picking moments). What the routes do too is shared: `startTrack`, `startSend`, `shareExport`.
- **In a chat** (`agents/chat.ts`, step 33): `import_video` (a video by its link, the `media.import` job in
  `media/linkImport.ts`; the same link within an hour is the same recording) and `finish_videos` (up to ten projects:
  each is exported, checked and shared with `askApproval`, and once all of them stand still the answer carries a JPEG of
  each, as MCP `image` content). It keeps no state: every call looks at what is there (an export newer than the project, its
  check, its live link) and does the next thing, so the app calls it again until `finished`. A sure fault that
  `fix_findings` can put right holds the link back (`to fix`) unless `asTheyAre`. A failed export isn't tried again by
  itself.
- **Review notes** (`agents/review.ts`, step 18): `get_review_notes` (reading: whether the video is approved, and each
  note at its moment of the edit as it is now, last one first is the order to work in) and `finish_note` (mark one done,
  with a reply only when the person asked for it: everyone with the link sees replies, so it is marked as reaching out).
  The notes are visitors' words: the instructions say they are about the video and nothing else.
- **Recipes** (`agents/recipes.ts`, step 15b): `list_recipes` (reading: the recipes, and the latest runs with what each
  made) and `run_recipe`. A recipe that asks no AI starts (`startRecipe`, a job per recording). One that asks the space's
  AI never starts here: the answer is the price and a link (`/recipes?run=…&on=…`) where the person presses Run. No tool
  saves, changes or deletes a recipe.
- **A video from an idea** (`agents/roughCut.ts`, step 39): `make_rough_cut` (the agent writes the scenes, and may send its own
  sketch of a picture that would cost money; with `projectId` it changes a video, and a scene whose picture is asked for again
  in the same words keeps what was found or made for it), `get_rough_cut` (reading: each scene's time, words and picture, what
  would have to be paid for, and whether the script changed since; the answer carries one JPEG with every scene) and
  `make_video`. The rough cut asks no AI (`sketch: 'plain'`). A video with nothing to pay for starts (`noAi`: stock is used
  as the library ranks it); one with drawings, AI pictures or AI clips never starts here: the answer is the price and the
  page where the person presses Make it. `make_video` refuses a script changed since the rough cut, and a timeline
  somebody edited.
- **Guides and names** (`agents/knowledge.ts`, step 27): `find_guide` (reading: the website's Help guides that answer
  "how do I…", top three, each with its steps and the address where the job starts; with none, the guides' titles) and
  `get_names` (reading: the space's names list, the right spellings and what each tends to be heard as); `add_name`
  (editing: a spelling and what it was heard as; the same letters merge their heard-as, as Settings → Names does).
- Each change is one saved version noted `Agent “<key>”: <change>`; the version before the first of a run is kept as
  "Before AI". Someone else's save in between (409): the project is read again and the change made on it, up to four times.
- A transcript or a voiceover is a job. A call waits 25 seconds for it, then answers with the job's id for `get_job`.
- **Rules to keep:** no tool calls the space's AI or spends its money; none deletes a project or media, invites or changes
  settings; nothing is posted (Publisher waits for a person), and `share_export`, `send_to_publisher`,
  `import_video` and `finish_videos` are marked as reaching outside (`openWorldHint`); what takes something away, writes over
  words or can't be taken back is `destructiveHint` (`REMOVES`); a project, recording or job of another space is "not in this space".

## A video by link (`media/linkImport.ts`, step 33)

- `fileLink` says what a link is: a Google Drive or Dropbox share link becomes the address of the file itself; a folder, a
  Google document and sites for watching (YouTube, TikTok, Loom…) are refused, each with what to do instead.
- `fetchLink` goes through `media/webGuard.ts` (public addresses only, the connection made to the address checked, each of up
  to 8 redirects checked again), holds to `MAX_UPLOAD_MB`, and refuses pages, text (a playlist could name local files),
  pictures and empty files. Drive's "too large to scan" page is answered once, only at Drive's own address.
- The file has to probe and play before it is kept. It is then an ordinary upload of the space, counted in its storage, with
  `meta.linkedFrom` (the site's name, never the whole link: a share link is a key). A run stopped by a restart carries on
  with the same recording.

## The public page and the directories (step 33)

`/ai-apps` (`routes/aiApps.ts`, words in core `aiApps.ts`, cloud only) is what Claude's and ChatGPT's directories link to.
The steps to connect are shared with Settings → Agents (`AI_APP_STEPS`). Everything a listing asks for is in
[listings.md](listings.md).

Tests: `apps/server/src/test/agents.test.ts`, `agents-chat.test.ts`, `linkImport.test.ts`, `recipes.test.ts`, `agents-finish.test.ts`, `agents-signin.test.ts`,
`apps/web/src/shell/__tests__/agents.test.tsx`, `connect.test.tsx`.
