// How a sent video did, in a few words, for the places that show it beside the video (roadmap step 19).
import { type PostResults, resultState, totals } from '@producer/core'

const NAMES: Record<string, string> = { youtube: 'YouTube', tiktok: 'TikTok', instagram: 'Instagram', facebook: 'Facebook', linkedin: 'LinkedIn', threads: 'Threads', twitter: 'X', pinterest: 'Pinterest', bluesky: 'Bluesky', reddit: 'Reddit', snapchat: 'Snapchat', telegram: 'Telegram' }
export const networkName = (slug: string) => NAMES[slug] ?? slug.charAt(0).toUpperCase() + slug.slice(1)

const nf = (n: number, one: string) => `${n.toLocaleString('en-US')} ${one}${n === 1 ? '' : 's'}`

/** "1,240 views · 85 reactions", or where the post stands when there are no numbers. */
export function resultFigures(r: PostResults, now = Date.now()): string {
  const t = totals(r)
  const parts = [t.views !== undefined && nf(t.views, 'view'), t.impressions !== undefined && nf(t.impressions, 'impression'), t.reactions !== undefined && nf(t.reactions, 'reaction')].filter(Boolean)
  return parts.length ? parts.join(' · ') : resultState(r, now)
}
