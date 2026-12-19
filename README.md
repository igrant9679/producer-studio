# Producer Studio reports

Writeups for the owner, kept apart from the app's code: this `reports` branch never deploys (Railway builds `main` only).

- **[Producer-Studio-weekly.docx](Producer-Studio-weekly.docx)**: what changed in Producer Studio over the last seven
  days, what is built but not live yet, and what is waiting on the owner. Updated as the owner asks for changes; the
  document's own history table says what changed and when.
- **[plans/edit-my-recording.md](plans/edit-my-recording.md)**: the plan for "Edit my recording" (step 1 of the
  video-editing roadmap), approved and built.
- **[plans/motion-breadth.md](plans/motion-breadth.md)**: the plan for "Motion-graphics breadth" (step 5 of the
  roadmap: named shots, glow and depth of field for 3D, reveals on the music's beat, new styles), approved on 8 December;
  all four parts are live (named shots, glow and depth of field, on the beat, new styles). The plans for steps 2 to 4 are beside it, all built.
- **[plans/later-breadth.md](plans/later-breadth.md)**: the plan for step 6, "Cut-outs, websites, physics and maths",
  approved on 9 December; parts 6a (maths in drawings), 6b (physics in drawings) and 6c (a website as B-roll) and 6d (the speaker cut out) are live; step 6 is complete.
- **[plans/next-roadmap.md](plans/next-roadmap.md)**: the research of 10 December (what the strongest AI video tools do
  in late 2026 that Producer doesn't), the roadmap that came out of it (steps 7 to 12: shorts from one recording, ready
  to post, cutaways, record in Producer, other languages, publish), and the plan for step 7, waiting for the owner's
  approval.
- **[plans/roadmap-steps-14-19.md](plans/roadmap-steps-14-19.md)**: steps 14 to 19, approved on 12 December, all live.
- **[plans/roadmap-steps-20-24.md](plans/roadmap-steps-20-24.md)**: the roadmap (proof, faster exports, names spelled
  right, help, pictures to post), approved on 14 December; crash reports (20b), faster exports (21), names spelled right (22), help that answers (23) and pictures to post (24) are live, the scoring (20a) waits for an AI key.
- **[plans/roadmap-steps-25-29.md](plans/roadmap-steps-25-29.md)**: the next roadmap (what happens on the live site, a nightly
  rehearsal, finish the edges, Producer on a phone, what each membership gets), written on 16 December and approved the
  same day with every recommendation; what happens on the live site (25), the nightly rehearsal (26), finish the
  edges (27), Producer on a phone (28) and what each membership gets (29) are live: the roadmap is complete. 28 waits
  for one check on a real phone; 29 needs the website to send `trialing` for a free trial.
- **[plans/roadmap-steps-30-34.md](plans/roadmap-steps-30-34.md)**: the next roadmap (the Windows app catches up, a trial
  member's first ten minutes, the rehearsal takes over the list, Producer in your AI chat, a brand kit from your
  website), written and approved on 18 December with every recommendation; step 30 is live (04a0a2d, desktop 0.10.0),
  and so is step 31, a trial member's first ten minutes (f9942a0, 19 December). Stopped after 31, as agreed.
- `weekly-writeup.cjs` makes the document: its content is the data at the top. Edit it, then run
  `node weekly-writeup.cjs Producer-Studio-weekly.docx` with the `docx` npm package on the module path.
