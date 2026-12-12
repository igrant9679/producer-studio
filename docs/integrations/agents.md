# Agents: an AI app working in a space (MCP)

Producer Studio's roadmap step 13 (parts 13a and 13b built 12 Dec 2026). A person connects an AI app they already use (Claude, or
any other that speaks **MCP**, the Model Context Protocol) to one of their spaces. The app's AI then reads and edits that
space's projects through tools, as that person. On the web only: the desktop app has Claude Code built in
(`apps/server/scripts/mcp-server.mjs`, a different, internal server).

## Connecting

1. **Settings → Agents → Connect an AI app**: a name, and **Read and edit** or **Read only** (a viewer can only make the
   second). The key (`psk_` and 43 characters) is shown once, with the steps for each app.
2. The app gets the address `https://<site>/api/mcp` and the header `Authorization: Bearer psk_…` (`x-api-key` works
   too, and so does the bare key). Never in the address.
   - claude.ai and the Claude apps: Connectors → Add → Add custom connector → Request headers → `authorization`.
   - Claude Code: `claude mcp add --transport http producer https://<site>/api/mcp --header "Authorization: Bearer psk_…"`.
   - ChatGPT takes only servers it can sign in to: part 13c.

## Keys (`agents/keys.ts`, `routes/agents.ts`, table `agent_keys`, migration v30)

- One space, one person's rights, checked on every call: no membership or a disabled account is 401; a role below editor
  makes an edit key read only (the list says so).
- Only the SHA-256 is kept. Removing a key, leaving or being removed from the space, **Sign out everywhere**, a password
  reset and deleting the account or the space all delete it.
- At most 20 per person per space; `AGENT_CALLS_PER_MINUTE` (120) calls a minute each, then 429.
- People see and remove their own, owners everyone's. Making and removing are on the space's Audit tab
  (`agent.key.created`, `agent.key.removed`).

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
  times), `list_recordings`, `get_recording_lines` (numbered lines, the lines Make shorts counts in), `get_job`.
- **Editing** (edit keys): `create_project`, `add_media`, `transcribe_recording`, and the editor assistant's own tools
  (`ai/tools.ts` `TOOL_SCHEMAS`) with a `projectId`: a tool added there is offered here too. Not `offer_rule` (a card in
  the editor).
- **Finishing** (`agents/finish.ts`, part 13b): `make_shorts` (moments by line number, through core `checkMoments` one at a
  time so each one changed or left out is said; `shortProject` as Make shorts makes them; following the speaker is the
  `media.track` job, and when it takes longer than the call the agent calls again with `followJobId`), `export_video`
  (`export.render`; a tall project takes the Shorts preset), `share_export` (the export's live link, or a new one),
  `write_post` (the agent's words through `checkPostWords`, answered with `postProblems`; words a person edited need
  `replaceEdited`), `send_to_publisher` (`publisher.send`; refused as Ready to post refuses). Reading: `list_exports`,
  `get_post`. What the routes do too is shared: `startTrack`, `startSend`, `shareExport`.
- Each change is one saved version noted `Agent “<key>”: <change>`; the version before the first of a run is kept as
  "Before AI". Someone else's save in between (409): the project is read again and the change made on it, up to four times.
- A transcript or a voiceover is a job. A call waits 25 seconds for it, then answers with the job's id for `get_job`.
- **Rules to keep:** no tool calls the space's AI or spends its money; none deletes a project or media, invites or changes
  settings; nothing is posted (Publisher waits for a person), and `share_export` and `send_to_publisher` are marked as
  reaching outside (`openWorldHint`); a project, recording or job of another space is "not in this space".

Tests: `apps/server/src/test/agents.test.ts`, `agents-finish.test.ts`, `apps/web/src/shell/__tests__/agents.test.tsx`.
