# Step 19: learn from results

*Built 14 December 2026 without stopping for approval, as you asked. Status: **live (14b08aa)**; Publisher's half is live too
(5ca8cbd). The short plan was in [roadmap-steps-14-19.md](roadmap-steps-14-19.md); this is what was built, the choices made
and what is left.*

## What it does

1. **A Results page** on producerstudio.app, in the menu under Exports & sharing. Every video you sent to Publisher is listed
   with where it stands (waiting for approval, scheduled, posted) and, once it is out, each account's views, likes, comments,
   shares and saves.
2. **Against your usual.** A week after a video goes out, it says how that first week did against your other videos on the
   same account: *2.1× your usual*.
3. **What your best ones have in common.** Only with enough videos, and only a difference that luck is unlikely to give.
   Until then it says how many it still needs.
4. **The shorts picker is told.** When Make shorts looks for moments, your AI is given the openings of up to five past short
   videos that did well, as a hint for when two moments are equally strong. The page shows exactly what it is told, and one
   tick turns it off.
5. **The result beside the video**: on the Exports page and in Ready to post.
6. **AI apps you connect** can read the results too.

Publisher needed one small addition: an address where Producer asks how the videos it sent did. It uses the token Producer
already has, and answers only about videos Producer sent.

## How it behaves

| Question | Answer |
|---|---|
| Why not compare the totals on screen? | They grow for weeks, so an old video would always beat a new one. Only first weeks are compared |
| Does a TikTok get compared with a LinkedIn post? | No. Each account is compared with itself |
| When does a comparison appear? | When the video has been out a week and five others on that account have too |
| When does "in common" appear? | From 14 compared videos at the earliest, usually 30 to 50 |
| What does it look at? | Length, opening with a question or a number, words on screen at the start, captions, cutaways, music, and how fast you speak |
| A post is deleted in Publisher | Its last numbers stay, marked as the last ones |
| A network doesn't report a number | It is left out. It is never shown as 0 |

## How often it would be wrong

I made up channels where nothing causes anything, 400 of each size, and counted how often something was claimed:

| | Claims a pattern that isn't there |
|---|---|
| This page | 2 to 5 times in 100 |
| A page that shows any difference of 1.3× or more | 76 to 99 times in 100 |

The price of that care is that it misses real patterns while there are few videos. When one kind of video truly gets twice the
views, it is found 2–8% of the time at 14 videos, 12–47% at 30 and 30–84% at 50. *Nothing stands out* is the usual answer for a
long time, and it is the honest one.

## Tests

3,280 automatic tests pass in Producer and 29 checks in Publisher. I planted 52 faults in Producer’s new code and 14 in Publisher’s; the tests caught all but three, and those three change nothing a person could see. On a local copy with 34 made-up videos, looking at the page found two mistakes the tests had missed, both fixed: a hook like “Still doing this? Here’s why” wasn’t counted as a question, and the tick for telling the AI was invisible. A real export recorded what the video was.

## What is not proven

- **No real results yet.** It was tested with a stand-in for Publisher and made-up numbers. The first real ones come when a
  video sent from Producer is approved and goes out.
- Whether telling the AI about past videos makes better shorts. That needs your videos and some weeks.

## Left out

- Videos posted by hand, or through Publisher without Producer: nothing ties them to a video here.
- Exports made before today are compared, but what they were (hook, pace, music) wasn't kept, so they don't count towards
  what the best ones have in common.
