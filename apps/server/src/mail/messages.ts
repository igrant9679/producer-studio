// The mails the app sends. Each is plain HTML (inline styles, no images or tracking) plus a text part, and names
// the app and, where there is one, the space.
import { type Problem, problemLines, problemTitle } from '@producer/core'
import type { Mail } from './index'

const APP = 'Producer Studio'

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!)

export const mailDate = (ms: number) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })

interface Parts {
  to: string
  subject: string
  heading: string
  lines: string[]
  button?: { label: string; url: string }
  /** Small print under the button (why they got this, what to do if it wasn't them). */
  foot?: string
  space?: string
}

export function compose(p: Parts): Mail {
  const where = p.space ? `${APP} · ${p.space}` : APP
  const html = [
    '<!doctype html><html><body style="margin:0;padding:24px;background:#f3f5fa;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#0b1830">',
    '<div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:12px;padding:28px">',
    `<div style="font-size:13px;font-weight:600;color:#ff5a5f;margin-bottom:14px">${esc(where)}</div>`,
    `<h1 style="font-size:20px;margin:0 0 14px">${esc(p.heading)}</h1>`,
    ...p.lines.map((l) => `<p style="font-size:15px;line-height:1.5;margin:0 0 12px">${esc(l)}</p>`),
    p.button
      ? `<p style="margin:22px 0"><a href="${esc(p.button.url)}" style="display:inline-block;background:#ff5a5f;color:#ffffff;text-decoration:none;font-weight:600;padding:11px 18px;border-radius:8px">${esc(p.button.label)}</a></p>` +
        `<p style="font-size:12px;color:#5b6478;margin:0 0 12px;word-break:break-all">Or open this link: ${esc(p.button.url)}</p>`
      : '',
    p.foot ? `<p style="font-size:12px;color:#5b6478;margin:18px 0 0">${esc(p.foot)}</p>` : '',
    '</div></body></html>',
  ].join('')
  const text = [where, '', p.heading, '', ...p.lines, ...(p.button ? ['', `${p.button.label}: ${p.button.url}`] : []), ...(p.foot ? ['', p.foot] : [])].join('\n')
  return { to: p.to, subject: p.subject, html, text }
}

const ROLE_WORD: Record<string, string> = { owner: 'an owner', editor: 'an editor', viewer: 'a viewer' }

export const inviteMail = (o: { to: string; inviter: string; space: string; role: string; url: string; expiresAt: number }) =>
  compose({
    to: o.to,
    space: o.space,
    subject: `${o.inviter} invited you to ${o.space} on ${APP}`,
    heading: `Join ${o.space}`,
    lines: [
      `${o.inviter} invited you to the space “${o.space}” as ${ROLE_WORD[o.role] ?? o.role}. You’ll see its projects, media and brand kit.`,
      `Sign in or create an account with ${o.to} to accept. The link works once, until ${mailDate(o.expiresAt)}.`,
    ],
    button: { label: `Join ${o.space}`, url: o.url },
    foot: 'If you weren’t expecting this, you can ignore it: nothing happens unless you accept.',
  })

export const verifyMail = (o: { to: string; name: string; url: string }) =>
  compose({
    to: o.to,
    subject: `Confirm your email for ${APP}`,
    heading: 'Confirm your email address',
    lines: [`Hi ${o.name}, confirm that ${o.to} is your address so password resets and notices reach you. The link works for 24 hours.`],
    button: { label: 'Confirm my email', url: o.url },
    foot: `If you didn’t create a ${APP} account, ignore this mail.`,
  })

export const emailChangeMail = (o: { to: string; name: string; url: string }) =>
  compose({
    to: o.to,
    subject: `Confirm your new email for ${APP}`,
    heading: 'Confirm your new email address',
    lines: [`Hi ${o.name}, you asked to sign in to ${APP} with ${o.to} from now on. Confirm it to make the change. The link works for 24 hours.`],
    button: { label: 'Use this address', url: o.url },
    foot: 'If you didn’t ask for this, ignore this mail: your account keeps its current address.',
  })

export const emailChangedNotice = (o: { to: string; name: string; newEmail: string }) =>
  compose({
    to: o.to,
    subject: `Your ${APP} email was changed`,
    heading: 'Your sign-in email was changed',
    lines: [`Hi ${o.name}, your ${APP} account now signs in with ${o.newEmail} instead of this address.`],
    foot: 'If you didn’t do this, reset your password straight away and contact the owner of your space.',
  })

export const resetMail = (o: { to: string; name: string; url: string }) =>
  compose({
    to: o.to,
    subject: `Reset your ${APP} password`,
    heading: 'Reset your password',
    lines: [`Hi ${o.name}, someone (hopefully you) asked to reset the password for ${o.to}. The link works once, for one hour. Setting a new password signs you out everywhere else.`],
    button: { label: 'Choose a new password', url: o.url },
    foot: 'If you didn’t ask for this, ignore this mail: your password stays as it is.',
  })

export const passwordChangedNotice = (o: { to: string; name: string }) =>
  compose({
    to: o.to,
    subject: `Your ${APP} password was changed`,
    heading: 'Your password was changed',
    lines: [`Hi ${o.name}, the password for your ${APP} account (${o.to}) was just changed.`],
    foot: 'If you didn’t do this, use “Forgot password” on the sign-in page to take your account back.',
  })

export const jobMail = (o: { to: string; name: string; space: string; what: string; project?: string; ok: boolean; error?: string; url: string }) =>
  compose({
    to: o.to,
    space: o.space,
    subject: o.ok ? `${o.what} is ready${o.project ? `: ${o.project}` : ''}` : `${o.what} failed${o.project ? `: ${o.project}` : ''}`,
    heading: o.ok ? `${o.what} is ready` : `${o.what} failed`,
    lines: [
      o.ok
        ? `Hi ${o.name}, ${o.what.toLowerCase()}${o.project ? ` of “${o.project}”` : ''} in ${o.space} has finished.`
        : `Hi ${o.name}, ${o.what.toLowerCase()}${o.project ? ` of “${o.project}”` : ''} in ${o.space} didn’t finish.`,
      ...(o.error ? [`What went wrong: ${o.error}`] : []),
    ],
    button: { label: o.ok ? 'Open it' : 'Open and try again', url: o.url },
    foot: `You get these because job emails are on in your ${APP} account settings. Turn them off there.`,
  })

/** Somebody answered on a share link that asks for approval. Their own words stay in Producer: anyone can type there. */
export const reviewMail = (o: { to: string; name: string; space: string; project: string; who: string; verdict: 'approved' | 'changes'; url: string }) => {
  const what = o.verdict === 'approved' ? 'approved' : 'asked for changes on'
  return compose({
    to: o.to,
    space: o.space,
    subject: o.verdict === 'approved' ? `Approved: ${o.project}` : `Changes asked for: ${o.project}`,
    heading: o.verdict === 'approved' ? `“${o.project}” was approved` : `Changes asked for on “${o.project}”`,
    lines: [`Hi ${o.name}, ${o.who} ${what} “${o.project}” on your share link.`, ...(o.verdict === 'changes' ? ['Their notes are in the editor, each at its moment in the video.'] : [])],
    button: { label: o.verdict === 'approved' ? 'Open the project' : 'See the notes', url: o.url },
    foot: `${o.who} is the name they typed on the share page. You get these because review emails are on in your ${APP} account settings. Turn them off there.`,
  })
}

// ---- membership notices (roadmap step 31c; services/notices.ts sends each once) ----

const money = (n: number) => `$${n.toFixed(2)}`

/** A free trial that has used most of its AI, or has three days left. */
export const trialNoticeMail = (o: { to: string; space: string; why: 'ai' | 'days'; usedUsd: number; limitUsd: number; endsAt: number; keyUrl: string; used?: string; membershipUrl: string }) =>
  compose({
    to: o.to,
    space: o.space,
    subject: o.why === 'ai' ? `Your ${APP} free trial has used most of its AI` : `Your ${APP} free trial ends on ${mailDate(o.endsAt)}`,
    heading: o.why === 'ai' ? 'Most of your trial’s AI is used' : 'Three days of your free trial left',
    lines: [
      o.why === 'ai'
        ? `The free trial in “${o.space}” has used ${money(o.usedUsd)} of its ${money(o.limitUsd)} of AI. Once it’s all used, the AI stops until you add your own AI key; everything that doesn’t need the AI keeps working.`
        : `The free trial in “${o.space}” ends on ${mailDate(o.endsAt)}.`,
      ...(o.used ? [o.used] : []),
      'After the trial your membership carries on with your own AI key, paid straight to the AI company. We’ll show you which one suits what you’ve made, about what it costs, and each step. You can do it now: your trial’s AI is used up first.',
      'Everything you made stays where it is.',
      `Your membership: ${o.membershipUrl}`,
    ],
    button: { label: 'Set up your AI key', url: o.keyUrl },
    foot: 'You get this because you own this space. It’s sent once.',
  })

/** A free trial that waits for a place (step 40): the space is there, the AI comes later. */
export const trialWaitingMail = (o: { to: string; space: string; url: string; membershipUrl: string }) =>
  compose({
    to: o.to,
    space: o.space,
    subject: `Your ${APP} space is ready; its free AI is waiting for a place`,
    heading: 'Your space is ready',
    lines: [
      `“${o.space}” is yours to use now: record, upload, edit, caption and export.`,
      'The free trial’s AI isn’t on yet. We run a few trials at a time and every place is taken. Yours starts by itself when one opens, with its full 14 days, and we’ll email you then.',
      'Don’t want to wait? Add your own AI key in Settings → AI and the AI works straight away.',
      `The dates of your membership on the website don’t change while you wait: ${o.membershipUrl}`,
    ],
    button: { label: `Open ${o.space}`, url: o.url },
    foot: 'You get this because you own this space. It’s sent once.',
  })

/** Its place came: the trial has begun. */
export const trialStartedMail = (o: { to: string; space: string; endsAt: number; limitUsd: number; url: string }) =>
  compose({
    to: o.to,
    space: o.space,
    subject: `Your ${APP} free trial has started`,
    heading: 'Your free trial has started',
    lines: [`A place opened, and the AI is on in “${o.space}” until ${mailDate(o.endsAt)}${o.limitUsd > 0 ? `, with ${money(o.limitUsd)} of AI to use` : ''}. Thank you for waiting.`],
    button: { label: `Open ${o.space}`, url: o.url },
    foot: 'You get this because you own this space. It’s sent once.',
  })

/** To the operators: the last trial place is taken, or somebody waits for one (`waiting`: their space). */
export const operatorTrialMail = (o: { to: string; places: number; waiting?: string; url: string }) =>
  compose({
    to: o.to,
    subject: o.waiting ? `A ${APP} free trial is waiting for a place` : `All ${o.places} ${APP} free trial places are taken`,
    heading: o.waiting ? 'A free trial is waiting' : 'Every trial place is taken',
    lines: [
      o.waiting
        ? `“${o.waiting}” signed up for a free trial while all ${o.places} places were taken. They have their space; the AI and the 14 days start when a place opens.`
        : `${o.places} free trials are running at once, which is the limit you set. The next person to sign up gets their space, and their AI waits for a place.`,
      'You can start a waiting trial yourself on Operator → Memberships. To change the limit, set TRIAL_PLACES on Railway.',
    ],
    ...(o.url ? { button: { label: 'Open Memberships', url: o.url } } : {}),
    foot: `This address gets the mail for ${APP}’s operators.`,
  })

/** A member's problem report, to the operators (step 42): replying answers the member. */
export const problemMail = (o: { to: string; problem: Problem; url: string }): Mail => {
  const p = o.problem
  const more = [
    ...(p.openUntil ? ['They let you open the project it is about, until you mark this answered.'] : []),
    ...(p.from.confirmed ? [] : ['Their email address isn’t confirmed, so it may not be theirs.']),
  ]
  return {
    ...compose({
      to: o.to,
      subject: `Problem reported: ${problemTitle(p.text)}`,
      heading: `${p.from.name} reported a problem`,
      lines: [...p.text.split(/\n+/).filter((l) => l.trim()), '—', ...problemLines(p).map((l) => `${l.label}: ${l.text}`), `From: ${p.from.name}, ${p.from.email}`, ...more],
      ...(o.url ? { button: { label: 'Open Problems', url: o.url } } : {}),
      foot: `Reply to this email and it goes to ${p.from.name}. Then mark it answered on the Operator page. This address gets the mail for ${APP}’s operators.`,
    }),
    replyTo: p.from.email,
  }
}

/** A membership that ended: what read-only means, and until when. */
export const endedNoticeMail = (o: { to: string; space: string; endedAt: number; until: number; url: string; membershipUrl: string }) =>
  compose({
    to: o.to,
    space: o.space,
    subject: `${o.space} is read-only: its membership ended`,
    heading: 'Your space is read-only',
    lines: [
      `The membership for “${o.space}” ended on ${mailDate(o.endedAt)}, so the space is read-only until ${mailDate(o.until)}.`,
      'Everything in it can still be opened, watched, exported and downloaded, but nothing can be changed or uploaded, and the AI doesn’t run.',
      `Renew the membership before ${mailDate(o.until)} and it’s a working space again, just as you left it: ${o.membershipUrl}`,
    ],
    button: { label: `Open ${o.space}`, url: o.url },
    foot: 'You get this because you own this space.',
  })

/** Seven days before an ended space is listed for deletion. */
export const deleteSoonNoticeMail = (o: { to: string; space: string; until: number; url: string; membershipUrl: string }) =>
  compose({
    to: o.to,
    space: o.space,
    subject: `${o.space} will be listed for deletion on ${mailDate(o.until)}`,
    heading: 'Export what you want to keep',
    lines: [
      `“${o.space}” has been read-only since its membership ended. On ${mailDate(o.until)} it will be listed for deletion, and a person at ${APP} deletes it after that.`,
      'Export or download anything you want to keep before then.',
      `Renew the membership before ${mailDate(o.until)} and nothing is deleted: ${o.membershipUrl}`,
    ],
    button: { label: `Open ${o.space}`, url: o.url },
    foot: 'You get this because you own this space.',
  })

/** An ended space was deleted (the FAQ's promise: the deletion is confirmed by email). */
export const deletedNoticeMail = (o: { to: string; space: string; at: number; personal: boolean }) =>
  compose({
    to: o.to,
    subject: `${o.space} has been deleted`,
    heading: 'Your space has been deleted',
    lines: [
      `“${o.space}” was deleted on ${mailDate(o.at)}, after its membership ended and its 30 read-only days were over. Its projects, media and keys are gone.`,
      o.personal ? `Your ${APP} account is still there, with a new, empty space: sign in any time, or come back with a new membership.` : `Your ${APP} account is still there.`,
    ],
    foot: 'You get this because you owned this space.',
  })
