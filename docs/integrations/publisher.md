# Sending a finished video to MeYouSocial Publisher

Producer Studio's roadmap step 12 (built 11 Dec 2026). A finished export goes from Producer to **Publisher** (the
MeYouSocial content engine, `C:\Users\Admin\meyousocial`, deployed at myspublisher.app) as a social post that waits for a
person's approval in Publisher. Both halves are built; this page is the contract between them.

## Connecting (once per space)

1. In Publisher, an admin makes a token with **read and write** scope: Settings → API tokens. Publisher shows it once
   (`mys_…`).
2. In Producer, a space owner pastes Publisher's address and the token into **Settings → Publisher**. Producer keeps the
   token sealed (AES-256-GCM with SECRETS_KEY, bound to the space) and never shows it again, only `mys_abcdef…`.
3. Saving, and **Check**, call `GET <publisher>/api/v1/social-posts` with `Authorization: Bearer <token>`. Publisher
   answers `{workspace, accounts, approvals}` for a write token; 401/403 otherwise.

## Sending (per export)

Producer's job `publisher.send` calls `POST <publisher>/api/v1/social-posts` with the token and:

```json
{
  "externalId": "producer:<exportId>",
  "title": "the first of the export's titles, else its name",
  "text": "the description, then the hashtags it doesn't already carry",
  "captions": { "youtube": "…", "tiktok": "…", "instagram": "…", "linkedin": "…" },
  "videoUrl": "https://producerstudio.app/api/publisher/exports/<exportId>/file?exp=<unix s>&sig=<HMAC>"
}
```

Publisher (`src/app/api/v1/social-posts/route.ts`, rules in `src/lib/producer-intake.ts`):

- fetches `videoUrl` itself, **only** from Producer's origin (https, `PRODUCER_ORIGINS` adds others), with
  `redirect: "error"`, a 4-minute limit and its 60 MB video limit; keeps only MP4/WebM;
- keeps the video in Media (owned by the workspace, measured);
- makes a post to every connected account, Instagram's caption also for Facebook and Threads, with
  `approval: "pending"` whatever its approval setting says and `source: "producer"`;
- answers `201 {id, url, existing: false, networks}`; a second send of the same `externalId` answers
  `200 {id, url, existing: true}` with the post it already made (`SocialPost.externalId`, unique per workspace).
- Refusals: 400 `{error}` (the body), 413 (over 60 MB), 415 (not a video), 401/403 (the token), 502 (the fetch failed).

Make shorts' **Send all to Publisher** (after Export all with Write their posts) sends each short that has its words,
one after another, and says which couldn't go. Producer keeps `{postId, url, at, by, existing?}` on the export; Ready to post's button then reads **Open in Publisher**.
Producer trusts Publisher's `url` only when it is on Publisher's own origin; otherwise it builds
`<publisher>/social/approvals?open=<id>`.

## How it did (roadmap step 19)

`GET <publisher>/api/v1/social-posts/results?ids=producer:<exportId>,…` with the same token (reading is enough; at most
100 ids there, Producer asks 40 at a time) answers:

```json
{"posts": [{"externalId": "producer:ex_…", "id": "…", "url": "https://…", "state": "posted", "scheduledAt": null,
  "accounts": [{"network": "tiktok", "account": "…", "name": "…", "status": "posted", "postedAt": "…", "link": "https://…",
    "latest": {"at": "…", "views": 2000, "impressions": null, "reach": null, "likes": 85, "comments": 4, "shares": 2, "saves": null, "clicks": null},
    "week": {"at": "…", "views": 700}}]}]}
```

- `state`: waiting (for approval) · changes · draft · scheduled · publishing · posted · partial · failed.
- `latest` is the newest reading, a running total; `week` the first one taken a week after it went out (within four
  days), or null. Publisher reads the networks once a day, for 30 days after a post. A figure nobody reported is null.
- An id Publisher has no post for is left out: Producer keeps the last numbers and says the post is gone.
- A Publisher without this address answers 404, and Producer says it needs its newest version.

What Producer makes of it is in docs/server-status.md → “Learn from results”.

## Pictures to post (roadmap step 24)

A set of pictures (a quote card or a carousel, from Pictures to post) goes through the same `POST /api/v1/social-posts`
with `pictures` and `kind` in place of `videoUrl`:

```json
{"externalId": "producer:ex_…:pictures:set_…", "title": "Carousel: Launch talk", "text": "the words to post", "kind": "carousel",
 "pictures": {"portrait": ["https://producerstudio.app/api/publisher/exports/ex_…/pictures/set_…/portrait/0?exp=…&sig=…", "…"], "square": ["…"]}}
```

Each size lists the set's pictures in order (one for a quote card; cover, points, end for a carousel), each a signed
one-hour link like the video's (`<id>.<setId>.<size>.<slide>.<exp>`, 300 fetches an hour per export, JPEG, never a
redirect). Publisher fetches every one, keeps them in Media and gives each network its size: Instagram, Facebook and
Threads portrait; LinkedIn square; X and Bluesky wide (at most 4 pictures, so a longer carousel leaves them out);
Pinterest the story size, one picture. It answers like a video's send plus `leftOut: [{network, why}]`, which Producer
keeps on the set. The post waits for approval. A Publisher that still wants a video answers 400 about `videoUrl`, and
Producer says it needs updating.

## Coming up (roadmap step 24c)

`GET <publisher>/api/v1/social-posts/queue?days=14` (reading is enough) answers what is scheduled in the next 14 days
(every post there, not only Producer's) and up to 20 posts waiting for approval:

```json
{"days": 14, "timeZone": "Europe/London", "calendar": "https://…/social/calendar",
 "scheduled": [{"id": "…", "at": "2026-12-20T09:00:00.000Z", "words": "…", "networks": ["instagram"], "state": "scheduled", "fromProducer": "producer:ex_…", "url": "https://…"}],
 "waiting": [{"id": "…", "at": null, "words": "…", "networks": ["threads"], "state": "waiting", "fromProducer": null, "url": "https://…"}]}
```

Producer reads it at most once a minute per space (`GET /api/publisher/spaces/:ws/queue`, a viewer; `?fresh=1` asks
again), keeps only links on Publisher's own origin, and shows it on Exports & sharing as **Coming up in Publisher**, by
day in Publisher's time zone. It replaced a made-up scheduling calendar. Nothing is planned or moved from Producer.

## The signed link

`GET /api/publisher/exports/:id/file?exp&sig` needs no sign-in: `sig` is HMAC-SHA256 of `<id>.<exp>` with a key derived
from SECRETS_KEY, and the link lasts an hour. It serves the file from this server (never a redirect to storage) and
allows 30 fetches an hour per export. Its address is PUBLIC_URL, else the https host the Send was asked on.

## Not done

- The desktop edition can't send: Publisher couldn't reach a video on someone's computer.
- No thumbnail travels with a video: Publisher's post has the video only. Pictures go as their own post.
- A video posted by hand, or through Publisher without Producer, has no results here: nothing ties it to an export.
