// Bundles MathJax (Apache-2.0, the `mathjax-full` dev dependency) with vendor/mathjax/entry.js into
// vendor/mathjax/mathjax.js: one browser script, no imports, that the AI-drawing sandbox loads as `window.__psMath` for
// drawings that use env.math ("Cut-outs, websites, physics and maths", part 6a). The bundle is committed, so neither the
// server nor the desktop app needs mathjax-full or esbuild at run time; a test checks it matches the installed version.
//   node apps/server/scripts/build-mathjax.mjs            write the bundle
//   node apps/server/scripts/build-mathjax.mjs --check    exit 1 when the committed bundle is stale
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'mathjax')
const out = path.join(dir, 'mathjax.js')

export async function bundleMathjax() {
  const pkg = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'node_modules', 'mathjax-full', 'package.json')
  const version = JSON.parse(fs.readFileSync(pkg, 'utf8')).version
  const r = await build({
    entryPoints: [path.join(dir, 'entry.js')],
    bundle: true,
    write: false,
    format: 'iife',
    globalName: '__psMath',
    platform: 'browser',
    target: 'es2020',
    minify: true,
    legalComments: 'none',
    banner: { js: `/* MathJax ${version} (mathjax.org), Copyright (c) 2009-2022 The MathJax Consortium, Apache License 2.0: see LICENSE beside this file. Bundled unmodified with entry.js by scripts/build-mathjax.mjs. */` },
    logLevel: 'warning',
  })
  return r.outputFiles[0].text.replace(/\r\n/g, '\n')
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const text = await bundleMathjax()
  if (process.argv.includes('--check')) {
    const cur = fs.existsSync(out) ? fs.readFileSync(out, 'utf8').replace(/\r\n/g, '\n') : ''
    if (cur !== text) {
      console.error('vendor/mathjax/mathjax.js is out of date: run node apps/server/scripts/build-mathjax.mjs')
      process.exit(1)
    }
    console.log('mathjax.js is up to date')
  } else {
    fs.writeFileSync(out, text)
    console.log(`wrote ${path.relative(process.cwd(), out)} (${(text.length / 1024).toFixed(1)} KB)`)
  }
}
