// The packaged engine is one file (scripts/stage.mjs). In it, a source file that waits while it loads (a top-level
// `await`) makes every file importing it wait, and two of those importing each other never finish: the app opened and
// its engine said nothing, for ever (the first build of 0.12.1). So no file but the entry may wait while it loads.
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { describe, expect, it } from 'vitest'

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..')

describe('the engine in one file', () => {
  it('has no file that waits while it loads', async () => {
    const r = await build({
      absWorkingDir: repo,
      entryPoints: ['apps/server/src/index.ts'],
      bundle: true,
      write: false,
      platform: 'node',
      format: 'esm',
      target: 'node22',
      packages: 'external',
      alias: { '@producer/core': path.join(repo, 'packages', 'core', 'src', 'index.ts') },
      logLevel: 'silent',
    })
    const code = r.outputFiles[0]!.text
    // esbuild writes each file loaded on demand as `name = __esm({ "path"() {`, and `async "path"() {` when it waits
    expect((code.match(/__esm\(\{\s+(async )?"/g) ?? []).length).toBeGreaterThan(100)
    expect([...code.matchAll(/__esm\(\{\s+async "([^"]+)"/g)].map((m) => m[1])).toEqual([])
  }, 60_000)
})
