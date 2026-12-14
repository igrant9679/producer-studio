# Step 17: find it in your footage

*Built 14 December 2026 without stopping for approval, as you asked. Status: **live (d7ef354)**. The short plan was in
[roadmap-steps-14-19.md](roadmap-steps-14-19.md); this is what was built, how it was measured and what is left.*

## What it does

1. **Library → Assets**: type what you are looking for ("laptop", "a man in a suit", "horses on a beach"). **In your footage**
   shows the moments whose picture matches, and the moments where somebody says it. Click one and the clip opens right there.
2. **In the editor, Media → Find a shot** does the same. Press **+** and that shot goes on at the playhead. If your video is
   already there, it goes on top, with its own sound off when you picked it for its picture.
3. **Ctrl+K** offers the search too.
4. **Cutaways** look in your own footage first, then in free stock. The space's AI looks at each moment before it is used. You can
   also choose only your own footage, or only stock. Recipes follow the same order.
5. **AI apps** you connect (Claude, ChatGPT) can search your footage.

Every upload is looked at once, quietly, when no other job is running. Clips you already had are looked at too, newest first, and the
search says how many are still waiting.

## How it works

| Part | With |
|---|---|
| What a picture shows | SigLIP 2, base size (Google, Apache 2.0: commercial use allowed), on our server's processor |
| What is said | the transcripts you already have. The search says how many clips haven't been listened to, with a button to do it |
| What is kept | a few hundred numbers for each different shot, not pictures |

Nobody is recognised: "me" means "a person". Nothing leaves the server to be searched, and searching uses no AI credit.

## What I measured

- **How often it is right:** on 1,000 photographs and 63 things to look for, 82% of what it shows is right, and it finds 68% of what
  is there.
- **On real interviews and pictures:** I tried 19 searches on four interviews and six photographs. For the 13 things that were there, 12 searches found them, one of those with a stray shot beside it, and one found nothing (the boats in a photograph). The 6 things that weren’t there showed nothing. I used a few of these searches to choose the cut-off, so expect it to do a little worse on yours.
- **Speed on this computer:** a four-minute clip takes 8 to 86 seconds to look through, depending on how often the picture changes.
  A search takes about 0.15 seconds, and 3 to 4 seconds when nobody has searched for a while. I haven’t been able to time the live server: that needs
  your sign-in.
- **A smaller file that wasn't good enough:** the model comes in several sizes. The usual small one found the right photograph
  first only 56% of the time. The one I chose manages 79%, and the full-size model 81%.

## What I fixed on the way

- **Adding a found shot** put it at the end of the video when the main track was full. It now goes where the playhead is.
- **"Find another"** gave up after one shot of a long recording with several good ones.
- **A single strict cut-off** hid shots that were plainly there. The search now compares each match with the best one.

## Tests

3,127 automatic tests pass, 45 of them new. I planted 55 deliberate faults in the new code and the tests caught all of them.

## What isn't known

- **How well it does on your footage.** I measured on public photographs and four public interviews.
- **A run on the live site.** It needs a signed-in person. The server started normally with the
  model installed, but I haven't seen a search there.

## Limits

- It finds things you could point at in one picture. It doesn't understand an action over time, and it can miss small things: a
  man turning upside down at the back of a room wasn't found.
- I only tested searches in English.
- **The desktop app** searches what is said and names, not pictures. The model would add about 380 MB to the download.
- A very long clip is sampled at most 900 times, so in a three-hour recording something seen for under 12 seconds can be missed.
