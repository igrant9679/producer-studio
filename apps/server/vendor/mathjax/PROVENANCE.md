# MathJax (vendored bundle)

- **Source:** the npm package `mathjax-full` 3.2.2 (MathJax 3), a dev dependency of `@producer/server`;
  https://github.com/mathjax/MathJax-src.
- **Licence:** Apache License 2.0, Copyright (c) 2009-2022 The MathJax Consortium. `LICENSE` is the package's own,
  copied unchanged. Its dependencies that end up in the bundle: `mhchemparser` (Apache-2.0, for `\ce{}` chemistry).
  The speech-rule engine and the menu MathJax can load are not imported, so they are not in it.
- **What is bundled, unmodified:** MathJax's core, its TeX input with the packages base, ams, newcommand, boldsymbol,
  color, cancel, braket, mhchem, bbox and enclose, its SVG output (with its own TeX glyph outlines: no font
  files), and its lite DOM adaptor.
- **Ours (not MathJax's):** `entry.js`, which converts a TeX formula and walks the SVG into paths, rectangles, lines
  and their transforms, and `../../scripts/build-mathjax.mjs`, which bundles them into `mathjax.js` (minified, no other
  change).
- **Where it runs:** only inside the AI-drawing sandbox page (`src/media/drawing.ts`), and only for drawings whose code
  uses `env.math` ("Cut-outs, websites, physics and maths", part 6a, 9 December 2026). The page draws the shapes on its
  2D canvas.

To update: `npm i -D mathjax-full@<version> -w @producer/server`, run `node apps/server/scripts/build-mathjax.mjs`,
update the version above, and run the drawing tests.
