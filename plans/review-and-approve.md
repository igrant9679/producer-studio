# Step 18: review and approve

*Built 14 December 2026 without stopping for approval, as you asked. Status: **live (1ac5f69)**. The short plan was in
[roadmap-steps-14-19.md](roadmap-steps-14-19.md); this is what was built, the choices made and what is left.*

## What it does

1. **Share → Ask for approval.** Tick it when you make a link, or in a link's Settings. The page then asks whoever opens it:
   *Is this video ready?* They type a name, leave notes at moments of the video, and press **Approve** or **Ask for changes**.
   No account.
2. **You hear of it** wherever you are in Producer, with a button to the notes. The project's card says *In review*,
   *Changes asked for* or *Approved*.
3. **The notes are a list** in the editor's Comments panel: go to the moment, make the change, press **Mark done**. A bar shows
   how many are left. **Ask the assistant** writes the open notes into the AI assistant's box for you to read and send.
4. **Show the new version.** After the next export, one button shows it at the link people already have, and asks them again.
5. **AI apps you connect** can read the notes, make the changes, mark them done and show the new version, when you ask them to.

## How it behaves

| Question | Answer |
|---|---|
| Two people answer differently | Each person's last answer counts. One "Ask for changes" outweighs any approvals |
| Somebody asks for changes and says nothing | They are asked to say what, or leave a note |
| You edit after the approval | It says *Earlier version approved*. An approval is of the export they watched, never of what came later |
| You cut something before a note | The note moves with its moment. If the moment itself was cut, the note says so |
| They still have the old version open when you show a new one | Their answer isn't taken for the new one. They are offered the new version first |
| Who can see the notes | Everybody with the link sees the project's comments, your team's too. The setting says so. A word typed with an approval goes to your team only |

## What I fixed on the way

- The share page gave the project's length and date, not those of the video being watched.
- A reopened link could have played the old video from the browser's memory for up to five minutes after a new version was shown.
- Re-exports usually have the same name, so the editor says when the newer one was made, not just its name.

## Tests

3,239 automatic tests pass, 35 of them new. I planted 44 deliberate faults in the new code and the tests caught all of them. I also went through the whole round on a real project on this computer, as the client and as the editor.

I also used it on a real project on this computer: exported a 24-second video, left two notes as a visitor, asked for changes, cut
four seconds (the note at 0:18 moved to 0:13), marked the notes done, exported again, showed the new version at the same link and
approved it.

## What isn't known, and what is left

- **Email notices** are built and off until the email service on your list is set up. Until then, answers show in Producer only.
- **Names are what people type.** Nobody checks them. Use a password on the link if it matters who answers.
- **Nobody outside has used it yet.** The first real client will show what the page leaves unclear.
