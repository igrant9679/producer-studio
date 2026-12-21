// /ai-apps (roadmap step 33): the public page about Producer Studio in Claude, ChatGPT and other AI apps, which their
// directories link to as its documentation. Plain HTML from the server and no script, so it reads the same to a person
// without an account, a reviewer and a scanner. The words are in core/aiApps.ts. The web edition only.
import { AI_APPS_ASKS, AI_APPS_LEAD, AI_APPS_LINKS, AI_APPS_SECTIONS, AI_APPS_TITLE, AI_APP_STEPS } from '@producer/core'
import type { Context, Next } from 'hono'
import { ctx } from '../context'
import { siteUrl } from './mcp'

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
/** **bold** is a name on screen. */
const rich = (s: string) => esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
const list = (tag: 'ol' | 'ul', items: readonly string[]) => `<${tag}>${items.map((x) => `<li>${rich(x)}</li>`).join('')}</${tag}>`

const CSS = `
:root { color-scheme: light dark; --bg: #fbfaff; --card: #fff; --line: #dcd8ea; --text: #17131f; --soft: #554f66; --accent: #5b3fd6; --code: #f0edfb; }
@media (prefers-color-scheme: dark) { :root { --bg: #0c0e14; --card: #141824; --line: #2b3042; --text: #f1f2f7; --soft: #b3b8c9; --accent: #ab98ff; --code: #1c2132; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--text); font: 1.0625rem/1.6 system-ui, -apple-system, "Segoe UI", sans-serif; overflow-wrap: anywhere; }
main, header, footer { max-width: 46rem; margin: 0 auto; padding: 0 1.25rem; }
header { display: flex; align-items: center; justify-content: space-between; gap: 1rem; padding-top: 1.5rem; }
header a { display: inline-flex; align-items: center; gap: .6rem; min-height: 2.75rem; font-weight: 650; text-decoration: none; color: var(--text); }
header a.in { color: var(--accent); }
h1 { font-size: clamp(1.875rem, 5vw, 2.625rem); line-height: 1.12; letter-spacing: -.025em; margin: 2.5rem 0 .9rem; text-wrap: balance; }
.lead { font-size: 1.1875rem; color: var(--soft); margin: 0 0 2.5rem; }
h2 { font-size: 1.4375rem; line-height: 1.25; letter-spacing: -.015em; margin: 3rem 0 .75rem; scroll-margin-top: 1rem; }
h3 { font-size: 1.0625rem; margin: 1.5rem 0 .4rem; }
p { margin: .5rem 0; }
ul, ol { margin: .5rem 0; padding-left: 1.35rem; }
li { margin: .5rem 0; }
li::marker { color: var(--soft); }
a { color: var(--accent); }
a:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; border-radius: 4px; }
dl { margin: 0; }
dt { font-weight: 600; margin-top: 1.25rem; }
dd { margin: .2rem 0 0; color: var(--soft); }
code { display: block; padding: .75rem 1rem; border: 1px solid var(--line); border-radius: .6rem; background: var(--code); font: .9375rem/1.4 ui-monospace, Consolas, monospace; user-select: all; }
footer { margin-top: 4rem; padding-top: 1.25rem; padding-bottom: 3rem; border-top: 1px solid var(--line); color: var(--soft); font-size: .9375rem; }
`

export function aiAppsHtml(site: string): string {
  const { privacy, terms, help } = AI_APPS_LINKS
  const section = (s: (typeof AI_APPS_SECTIONS)[number]) =>
    `<section><h2 id="${s.id}">${esc(s.title)}</h2>${s.text ? `<p>${rich(s.text)}</p>` : ''}${s.points ? list('ul', s.points) : ''}${s.id === 'data' ? `<p>The whole policy: <a href="${privacy}">Privacy Policy</a> of LSI Media LLC, which makes Producer Studio.</p>` : ''}</section>`
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(AI_APPS_TITLE)}</title>
<meta name="description" content="${esc(AI_APPS_LEAD)}">
<link rel="canonical" href="${esc(site)}/ai-apps">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<style>${CSS}</style>
</head>
<body>
<header><a href="/"><img src="/favicon.svg" alt="" width="28" height="28">Producer Studio</a><a class="in" href="/login">Sign in</a></header>
<main>
<h1>${esc(AI_APPS_TITLE)}</h1>
<p class="lead">${esc(AI_APPS_LEAD)}</p>
<section><h2 id="ask">Things to ask</h2><dl>${AI_APPS_ASKS.map((a) => `<dt>“${esc(a.ask)}”</dt><dd>${esc(a.does)}</dd>`).join('')}</dl></section>
<section><h2 id="connect">Connect it</h2>
<p>You need a Producer Studio account with a space you can work in, and an AI app that can add connectors. This is the address to give it:</p>
<code>${esc(site)}/api/mcp</code>
<h3>Claude</h3>${list('ol', AI_APP_STEPS.claude)}
<h3>ChatGPT</h3>${list('ol', AI_APP_STEPS.chatgpt)}
<h3>Another app</h3><p>Any app that speaks MCP over HTTP: give it the address, and it asks you to sign in.</p></section>
${AI_APPS_SECTIONS.map(section).join('\n')}
<section><h2 id="help">Get help</h2><p>Ask a person on the <a href="${help}">contact page</a>. Say what you asked the AI app and what it answered.</p></section>
</main>
<footer>Producer Studio is made by LSI Media LLC and is part of MeYouSocial. <a href="${privacy}">Privacy Policy</a> · <a href="${terms}">Terms of Service</a> · <a href="${help}">Contact</a></footer>
</body>
</html>
`
}

export async function aiAppsPage(c: Context, next: Next) {
  if (ctx().config.mode !== 'cloud') return next()
  c.header('Cache-Control', 'public, max-age=300')
  c.header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
  return c.html(aiAppsHtml(siteUrl(c)))
}
