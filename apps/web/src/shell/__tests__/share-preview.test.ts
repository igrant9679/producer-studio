// What a shared link shows (roadmap step 48): the page names a title, one sentence and a picture that is really there.
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const web = path.resolve(__dirname, '../../..')
const html = fs.readFileSync(path.join(web, 'index.html'), 'utf8')
const tag = (name: string) => html.match(new RegExp(`<meta (?:property|name)="${name}" content="([^"]*)"`))?.[1]

describe('a shared link’s preview', () => {
  it('has a title, one sentence and a picture with its whole address', () => {
    expect(tag('og:title')).toContain('Producer Studio')
    expect(tag('og:description')).toBe(tag('description'))
    expect(tag('description')!.length).toBeLessThanOrEqual(160)
    expect(tag('twitter:card')).toBe('summary_large_image')
    expect(tag('og:image')).toBe('https://producerstudio.app/share.png')
    // review links are served with the same page: naming one address would send people from there to the front page
    expect(tag('og:url')).toBeUndefined()
  })

  it('names the picture’s real size, and it is small enough for every app that shows one', () => {
    const png = fs.readFileSync(path.join(web, 'public', 'share.png'))
    expect([png.readUInt32BE(16), png.readUInt32BE(20)].map(String)).toEqual([tag('og:image:width'), tag('og:image:height')])
    expect(png.length).toBeLessThan(300_000)
  })
})
