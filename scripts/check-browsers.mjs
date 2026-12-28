// The weekly check (.github/workflows/packages.yml): is the Chrome that opens members' websites (the Dockerfile's
// WEB_CHROME_VERSION) far behind, and does the desktop app's Electron have a published hole rated high or critical?
import fs from 'node:fs'

/** Chrome's versions come every two to four weeks; this many behind is a few months. The server's own check has the same. */
const BEHIND = 4
const root = new URL('../', import.meta.url)
const read = (p) => fs.readFileSync(new URL(p, root), 'utf8')
let bad = false

const ours = read('Dockerfile').match(/^ARG WEB_CHROME_VERSION=([\d.]+)/m)?.[1]
if (!ours) throw new Error('WEB_CHROME_VERSION was not found in the Dockerfile')
const known = await (await fetch('https://googlechromelabs.github.io/chrome-for-testing/last-known-good-versions.json')).json()
const now = known.channels.Stable.version
const behind = parseInt(now) - parseInt(ours)
console.log(`Chrome for websites: ${ours}; the current one is ${now}`)
if (behind >= BEHIND) {
  bad = true
  console.log(`::error::The Chrome that opens members' websites is ${behind} versions behind. Set WEB_CHROME_VERSION in the Dockerfile to ${now}.`)
}

const electron = JSON.parse(read('package-lock.json')).packages['node_modules/electron'].version
const res = await fetch('https://registry.npmjs.org/-/npm/v1/security/advisories/bulk', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ electron: [electron] }) })
if (!res.ok) throw new Error(`npm answered ${res.status}`)
const holes = ((await res.json()).electron ?? []).filter((a) => a.severity === 'high' || a.severity === 'critical')
console.log(`Electron ${electron}: ${holes.length} serious holes`)
for (const h of holes) {
  bad = true
  console.log(`::error::Electron ${electron}: ${h.title} (${h.severity}) ${h.url}`)
}
process.exit(bad ? 1 : 0)
