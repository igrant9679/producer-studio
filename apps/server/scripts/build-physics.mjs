// Bundles matter.js and cannon-es (both MIT, dev dependencies) with vendor/physics/entry.js into
// vendor/physics/physics.js: one browser script, no imports, that the AI-drawing sandbox loads as `window.__psPhysics`
// for drawings that use env.physics or env.physics3d (part 6b). The bundle is committed, so neither the
// server nor the desktop app needs the packages or esbuild at run time; a test checks it matches the installed versions.
//   node apps/server/scripts/build-physics.mjs            write the bundle
//   node apps/server/scripts/build-physics.mjs --check    exit 1 when the committed bundle is stale
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'vendor', 'physics')
const out = path.join(dir, 'physics.js')

export async function bundlePhysics() {
  const version = (name) => JSON.parse(fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'node_modules', name, 'package.json'), 'utf8')).version
  const r = await build({
    entryPoints: [path.join(dir, 'entry.js')],
    bundle: true,
    write: false,
    format: 'iife',
    globalName: '__psPhysics',
    platform: 'browser',
    target: 'es2020',
    minify: true,
    legalComments: 'none',
    banner: { js: `/* matter.js ${version('matter-js')} (Copyright (c) Liam Brummitt and contributors) and cannon-es ${version('cannon-es')} (Copyright (c) 2015 cannon.js Authors), both MIT License: see LICENSE beside this file. Bundled unmodified with entry.js by scripts/build-physics.mjs. */` },
    logLevel: 'warning',
  })
  return r.outputFiles[0].text.replace(/\r\n/g, '\n')
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const text = await bundlePhysics()
  if (process.argv.includes('--check')) {
    const cur = fs.existsSync(out) ? fs.readFileSync(out, 'utf8').replace(/\r\n/g, '\n') : ''
    if (cur !== text) {
      console.error('vendor/physics/physics.js is out of date: run node apps/server/scripts/build-physics.mjs')
      process.exit(1)
    }
    console.log('physics.js is up to date')
  } else {
    fs.writeFileSync(out, text)
    console.log(`wrote ${path.relative(process.cwd(), out)} (${(text.length / 1024).toFixed(1)} KB)`)
  }
}
