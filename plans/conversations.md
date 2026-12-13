# Step 16: conversations

*Built 13 December 2026 without stopping for approval, as you asked. Status: **live (d1e9df5)**. The short plan was in
[roadmap-steps-14-19.md](roadmap-steps-14-19.md); this is what was built, how it was measured and what is left.*

## What it does

1. **Create new → Edit a conversation**, or right-click a video clip → **Frame the conversation…**
2. Say how many people speak, or leave it to Producer. It listens, and says when it's done.
3. **Name each person once.** Each has a play button with a few seconds of only them, and the faces found in the picture,
   with the one that seems to be theirs already chosen. Two voices given the same name become one person. The names go on
   the transcript too.
4. **Frame it.** The recording is cut where the speaker changes, just before they start, and shows whoever is talking. A
   quick back-and-forth becomes a split view. It is one undo step, and Take the framing off puts every clip back.
5. **Change any shot** by clicking its clip: Properties → Shot has a button for each person, side by side, and everyone.

**A camera each:** pick two to six recordings of the same conversation. Producer lines them up by their sound, uses the
clearest sound for the whole video (or the one you choose), and cuts between the cameras. If everybody recorded at home and no
recording hears the others, it puts the sounds together, starting at the same moment.

**Shorts** made from the recording follow the conversation as well.

## How it works

| Part | With |
|---|---|
| Whose voice is it | pyannote segmentation 3.0 (MIT) and WeSpeaker ResNet34-LM (CC BY 4.0), on the server's processor |
| Where the faces are | YuNet (MIT) |
| Whose face goes with which voice | the mouth that moves while only that voice talks; with a camera each, whose microphone they are loudest in |
| Lining up cameras | the jumps in loudness find roughly where; the sound waves themselves find exactly where, at fourteen moments, which also shows a clock that runs fast |

Nobody is recognised. The models say that two stretches of talk are the same voice; the names are the ones you type, and no
voice or face print is kept. Nothing leaves the server, and no AI credit is used.

## What I measured

- **Telling two voices apart:** a ten-minute NASA podcast I had not used while building: **99.7%** of the talking given to the
  right person, with the number of people found by itself. The podcast I did tune on: 99.5%.
- **Time:** telling the voices apart took 77 seconds for those ten minutes on this computer, busy with other work: about
  **8 minutes for an hour**. Writing down what is said takes longer than that, as it does for any recording, and finding the faces
  adds a little. I haven't timed a whole hour, or the live server.
- **Lining up cameras:** within **0.2 thousandths of a second** on made-up cameras (one recording made quieter, thinner, with echo
  and noise, started later, with a clock running fast).
- **Real exports** of a 26-second interview, as one camera and as two: the sound stays in step with the original and
  has no break at the cut, and the second camera's picture is on the right frame.

## What I fixed on the way

- **Changing a framed video from wide to tall** (in the editor or with an export preset) left the halves of a split view on top
  of each other. Every shot is now framed again for the new shape, and comes back the same.
- **The sidebar's menus** (Create new among them) were cut off in windows between 1000 and 1200 pixels wide. That was there before
  this step.
- **Clean up this recording** took one person repeating another's line for a second take. Only a person's own repeat is a take now.

- **Make shorts**: a press straight after the window opened could be lost while it looked up who speaks. Found by the older tests
  before release.

## Tests

91 new tests. I planted 59 deliberate faults in the new code: the tests caught 51 at once, and the other 8 after I strengthened
them.

## What isn't known

- **A run on the live site.** It needs a signed-in person, so everything above was run on this computer.
- **Real separate cameras.** The public recordings I could use have one camera, so the second ones were made from them.
- **More than two people**, people who look alike or sit very close, and long stretches of people talking over each other, on real
  recordings. The code allows for them; only the tests with made-up data cover them.
- **Laughs and noises** can be given to the wrong person.

## Limits

- Three hours, six people, six recordings. A video that already cuts from one person to another gets names, but isn't framed.
- Going close enlarges the picture. From a 4K recording it stays sharp; from 1080p it gets softer, and Producer says so when
  it enlarges something twice or more.
- Shorts from a conversation with a camera each use only the recording you started from.
