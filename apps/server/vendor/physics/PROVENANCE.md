# matter.js and cannon-es (vendored bundle)

- **Source:** the npm packages `matter-js` 0.20.0 (https://github.com/liabru/matter-js) and `cannon-es` 0.20.0
  (https://github.com/pmndrs/cannon-es), dev dependencies of `@producer/server`.
- **Licence:** both MIT. matter.js: Copyright (c) Liam Brummitt and contributors. cannon-es: Copyright (c) 2015
  cannon.js Authors. `LICENSE` holds both packages' own licence files, copied unchanged. Neither has dependencies that
  end up in the bundle (matter.js's optional `poly-decomp` is not included, so bodies are convex).
- **What is bundled, unmodified:** the whole of matter.js (2D rigid bodies) and cannon-es (3D rigid bodies).
- **Ours (not theirs):** `entry.js`, which runs a whole simulation once at a fixed step (60 a second), records every
  body's position and angle at each step, and answers any time from the record (so frames can be drawn in any order and
  the motion is the same every time), and `../../scripts/build-physics.mjs`, which bundles them into `physics.js`
  (minified, no other change).
- **Where it runs:** only inside the AI-drawing sandbox page (`src/media/drawing.ts`), and only for drawings whose code
  uses `env.physics` or `env.physics3d` ("Cut-outs, websites, physics and maths", part 6b, 9 December 2026).

To update: `npm i -D matter-js@<version> cannon-es@<version> -w @producer/server`, run
`node apps/server/scripts/build-physics.mjs`, update the versions above, and run the drawing tests.
