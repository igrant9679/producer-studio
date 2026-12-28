// The Chrome that opens what Producer didn't make: a member's website (media/webCapture.ts) and drawings an AI wrote
// (media/drawing.ts). A hole in Chrome is the way out of either, so what is on the other side of it is kept small
// (roadmap step 45): the browser gets none of the server's environment, which holds the database's address and every
// key; and in the server's image, where Chrome can't use its own sandbox, it runs as a user with no rights, who can
// read neither the server's process nor its data folder. Web pages also get their own, current Chrome
// (WEB_CHROME_PATH): the exports' one stays at the version HyperFrames is made for.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Browser, LaunchOptions } from 'puppeteer-core'
import { ctx } from '../context'
import { log } from '../log'

/** What a browser needs from the environment to start, by name; nothing else is passed on. */
const NEEDED = /^(PATH|PATHEXT|LANG|LC_\w+|TZ|HOME|TMPDIR|TEMP|TMP|SYSTEMROOT|WINDIR|SYSTEMDRIVE|COMSPEC|OS|USERPROFILE|LOCALAPPDATA|APPDATA|PROGRAMDATA|PROGRAMFILES(\(X86\))?|COMMONPROGRAMFILES(\(X86\))?|NUMBER_OF_PROCESSORS|PROCESSOR_\w+|LD_LIBRARY_PATH|FONTCONFIG_\w+|XDG_\w+|DISPLAY)$/i

export function browserEnv(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  return Object.fromEntries(Object.entries(env).filter((e): e is [string, string] => e[1] !== undefined && NEEDED.test(e[0])))
}

const SETPRIV = '/usr/bin/setpriv'
const as = (uid: number) => [`--reuid=${uid}`, `--regid=${uid}`, '--clear-groups', '--inh-caps=-all', '--bounding-set=-all', '--no-new-privs', '--']

let tried: { uid: number; ok: boolean } | undefined
/** The user the browser runs as: BROWSER_UID in the server's image, when this process may change to it. */
function otherUser(): number | undefined {
  const uid = ctx().config.browserUid
  if (!uid || process.platform !== 'linux' || process.getuid?.() !== 0) return undefined
  if (tried?.uid !== uid) {
    const r = spawnSync(SETPRIV, [...as(uid), '/bin/true'], { timeout: 10_000, env: {} })
    tried = { uid, ok: r.status === 0 }
    if (tried.ok) {
      // members' files and work in progress: only this process's
      fs.chmodSync(ctx().config.dataDir, 0o700)
      log.info('web pages and drawings open as a user with no rights', { uid })
    } else log.warn('the browser can’t be run as another user here: it runs as the server’s', { uid, why: String(r.stderr ?? r.error ?? '').slice(0, 200) })
  }
  return tried.ok ? uid : undefined
}

/** Starts Chrome as above. `closeLocked` ends it and removes its profile. */
export async function launchLocked(o: { executablePath: string; args: string[]; protocolTimeout: number }): Promise<Browser> {
  const puppeteer = (await import('puppeteer-core')).default
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-browser-'))
  const uid = otherUser()
  const args = [...(process.platform === 'linux' ? ['--no-sandbox'] : []), '--disable-dev-shm-usage', ...o.args]
  const env = browserEnv()
  let launch: LaunchOptions = { executablePath: o.executablePath, headless: true, args, userDataDir: profile, env }
  if (uid !== undefined) {
    fs.chownSync(profile, uid, uid)
    launch = {
      executablePath: SETPRIV,
      ignoreDefaultArgs: true,
      args: [...as(uid), o.executablePath, ...(await puppeteer.defaultArgs({ headless: true, args, userDataDir: profile }))],
      env: { ...env, HOME: profile, TMPDIR: profile },
    }
  }
  try {
    const browser = await puppeteer.launch({ ...launch, protocolTimeout: o.protocolTimeout })
    profiles.set(browser, profile)
    return browser
  } catch (err) {
    await forget(profile)
    throw err
  }
}

const profiles = new WeakMap<Browser, string>()
/** (A browser that was killed lets go of its files a moment later, on Windows.) */
const forget = (dir: string) => fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 }).catch(() => undefined)

export async function closeLocked(browser: Browser): Promise<void> {
  const proc = browser.process()
  await Promise.race([browser.close().catch(() => undefined), new Promise((r) => setTimeout(r, 3_000))])
  if (proc && proc.exitCode === null) proc.kill('SIGKILL')
  const profile = profiles.get(browser)
  profiles.delete(browser)
  if (profile) await forget(profile)
}
