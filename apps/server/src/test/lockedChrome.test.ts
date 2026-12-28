import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import { ctx } from '../context'
import { browserEnv, closeLocked, launchLocked } from '../media/lockedChrome'
import { setup } from './helpers'

/** The browser that opens members' websites and AI drawings (roadmap step 45). */
beforeAll(async () => {
  await setup()
})

it('the browser gets what it needs to start and none of the server’s secrets', () => {
  const env = browserEnv({
    PATH: '/usr/bin', SystemRoot: 'C:\\Windows', LANG: 'C.UTF-8', 'ProgramFiles(x86)': 'C:\\P', TEMP: 'C:\\T',
    DATABASE_URL: 'postgres://u:p@h/db', SECRETS_KEY: 'k', ANTHROPIC_API_KEY: 'k', PROVISION_SECRET: 's', S3_SECRET_ACCESS_KEY: 's', RESEND_API_KEY: 'r', OPERATOR_MAIL_TO: 'a@b.c', PATH_TO_SECRETS: 'x', DESKTOP_SECRET: 'd',
  })
  expect(Object.keys(env).sort()).toEqual(['LANG', 'PATH', 'ProgramFiles(x86)', 'SystemRoot', 'TEMP'])
})

const chrome = process.env.WEB_CHROME_PATH || process.env.CHROME_PATH
const found = () => [chrome, ctx().config.chromePath].find((p) => p && fs.existsSync(p))

describe('in a real Chrome', () => {
  it('opens a page, and leaves no profile behind', async ({ skip }) => {
    const at = found()
    if (!at) return skip()
    const b = await launchLocked({ executablePath: at, args: [], protocolTimeout: 30_000 })
    const profile = b.process()!.spawnargs.find((a) => a.startsWith('--user-data-dir='))!.slice('--user-data-dir='.length)
    const page = await b.newPage()
    await page.setContent('<h1>Hello</h1>')
    expect(await page.$eval('h1', (h) => h.textContent)).toBe('Hello')
    expect(fs.existsSync(profile)).toBe(true)
    await closeLocked(b)
    for (let i = 0; i < 50 && fs.existsSync(profile); i++) await new Promise((r) => setTimeout(r, 100))
    expect(fs.existsSync(profile)).toBe(false)
  }, 60_000)

  // in the server's image (packages.yml runs it there): as root on Linux, with BROWSER_UID
  it.runIf(process.platform === 'linux' && process.getuid?.() === 0 && Number(process.env.BROWSER_UID) > 0)('on the server: a user with no rights, who can read neither the server’s process nor its files', async () => {
    const uid = Number(process.env.BROWSER_UID)
    process.env.SECRETS_KEY_FOR_TEST = 'do-not-hand-on'
    const b = await launchLocked({ executablePath: found()!, args: [], protocolTimeout: 30_000 })
    try {
      const pid = b.process()!.pid!
      const status = fs.readFileSync(`/proc/${pid}/status`, 'utf8')
      expect(status).toMatch(new RegExp(`^Uid:\\s+${uid}\\s+${uid}\\s+${uid}\\s+${uid}$`, 'm'))
      expect(status).toMatch(/^Groups:\s*$/m)
      expect(status).toMatch(/^NoNewPrivs:\s+1$/m)
      for (const caps of ['CapInh', 'CapPrm', 'CapEff', 'CapBnd']) expect(status, caps).toMatch(new RegExp(`^${caps}:\\s+0+$`, 'm'))
      expect(spawnSync('readlink', [`/proc/${pid}/exe`]).stdout.toString()).toContain('chrome')
      // what a page that got out of Chrome could then read
      const asIt = (...cmd: string[]) => spawnSync('/usr/bin/setpriv', [`--reuid=${uid}`, `--regid=${uid}`, '--clear-groups', '--no-new-privs', '--', ...cmd], { env: {} })
      const own = asIt('cat', `/proc/${pid}/environ`)
      expect(own.status).toBe(0)
      expect(own.stdout.toString()).toContain('PATH=')
      expect(own.stdout.toString()).not.toContain('do-not-hand-on')
      expect(asIt('cat', `/proc/${process.pid}/environ`).status).not.toBe(0)
      expect(asIt('ls', ctx().config.dataDir).status).not.toBe(0)
    } finally {
      await closeLocked(b)
    }
  }, 60_000)
})
