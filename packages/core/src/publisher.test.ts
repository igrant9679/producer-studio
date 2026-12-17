import { describe, expect, it } from 'vitest'
import { PUBLISHER_MAX_BYTES, readPublisherQueue, publisherBody, publisherOrigin, publisherText, publisherTokenProblem, sendProblem, tokenHint } from './publisher'
import type { PostWords } from './postWords'

const words = (o: Partial<PostWords> = {}) =>
  ({ titles: [{ text: '  First title ', line: 0, quote: '' }], description: 'About it. #Launch', chapters: [], hashtags: ['launch', '#Startups', ' '], captions: { youtube: 'Y', tiktok: '  ', instagram: 'I', linkedin: 'L' }, said: '', duration: 10, decidedBy: 'ai', ...o }) as PostWords

describe('Publisher’s address', () => {
  it('is made an https origin, a bare name included; anything else says why', () => {
    expect(publisherOrigin('myspublisher.app/social/queue')).toEqual({ origin: 'https://myspublisher.app' })
    expect(publisherOrigin(' https://pub.example.com:8443/x ')).toEqual({ origin: 'https://pub.example.com:8443' })
    expect(publisherOrigin('http://myspublisher.app')).toEqual({ error: expect.stringContaining('https://') })
    expect(publisherOrigin('https://u:p@myspublisher.app')).toEqual({ error: expect.stringContaining('user name or password') })
    expect(publisherOrigin('https://localhost')).toEqual({ error: expect.stringContaining('public') })
    expect(publisherOrigin('')).toEqual({ error: expect.stringContaining('Type Publisher’s address') })
    expect(publisherOrigin('ht tp://x')).toHaveProperty('error')
  })
})

describe('the token', () => {
  it('must be one Publisher makes, whole', () => {
    expect(publisherTokenProblem('mys_abcdefghijklmnopqrstuvwx')).toBeNull()
    expect(publisherTokenProblem('sk-ant-abcdefghijklmnopqrstuvwx')).toContain('start with mys_')
    expect(publisherTokenProblem('mys_short')).toContain('whole token')
    expect(publisherTokenProblem('mys_abcdefghij klmnopqrstuvwx')).toContain('whole token')
    expect(publisherTokenProblem('')).toContain('Paste a token')
  })
  it('is hinted at by its prefix and six characters, never more', () => {
    expect(tokenHint(' mys_abcdefghijklmnop ')).toBe('mys_abcdef…')
  })
})

describe('what is sent', () => {
  it('the text is the description, then the hashtags it doesn’t already carry', () => {
    expect(publisherText(words())).toBe('About it. #Launch\n\n#Startups')
    expect(publisherText(words({ description: '', hashtags: ['a'] }))).toBe('#a')
  })
  it('the body: the export’s id as the externalId, the first title, the captions that have words', () => {
    const b = publisherBody({ id: 'ex_1', name: 'Export name' }, words(), 'https://s/x')
    expect(b).toEqual({ externalId: 'producer:ex_1', title: 'First title', text: 'About it. #Launch\n\n#Startups', captions: { youtube: 'Y', instagram: 'I', linkedin: 'L' }, videoUrl: 'https://s/x' })
  })
  it('without words, the export’s name is the title and the text', () => {
    expect(publisherBody({ id: 'ex_2', name: 'Export name' }, null, 'u')).toMatchObject({ title: 'Export name', text: 'Export name', captions: {} })
    expect(publisherBody({ id: 'ex_3', name: 'N' }, words({ titles: [], description: '', hashtags: [] }), 'u')).toMatchObject({ title: 'N', text: 'N' })
  })
})

describe('what can go', () => {
  it('an MP4 or WebM up to 60 MB with its words', () => {
    expect(sendProblem({ format: 'mp4', sizeBytes: PUBLISHER_MAX_BYTES, post: words() })).toBeNull()
    expect(sendProblem({ format: 'webm', sizeBytes: 1, post: words() })).toBeNull()
    expect(sendProblem({ format: 'gif', sizeBytes: 1, post: words() })).toContain('MP4 or WebM')
    expect(sendProblem({ format: 'mp3', sizeBytes: 1, post: words() })).toContain('MP4 or WebM')
    expect(sendProblem({ format: 'mp4', sizeBytes: PUBLISHER_MAX_BYTES + 1, post: words() })).toBe('This export is 61 MB; Publisher takes up to 60 MB. Export it smaller (a lower resolution) to send it.')
    expect(sendProblem({ format: 'mp4', sizeBytes: 1, post: null })).toContain('Write the words to post first')
  })
})

describe('Publisher’s queue, read safely (step 24c)', () => {
  const O = 'https://pub.example.com'
  const item = (o: Record<string, unknown> = {}) => ({ id: 'p1', at: '2026-12-20T09:00:00Z', words: ' Ship\n it ', networks: ['instagram', 'LinkedIn', 'linkedin'], state: 'scheduled', fromProducer: 'producer:ex_1:pictures:s1', url: `${O}/social/p1/edit`, ...o })
  it('keeps known states, Publisher’s own links, times, tidy words and the export it came from', () => {
    const q = readPublisherQueue({ days: 14, timeZone: 'America/New_York', calendar: `${O}/social/calendar`, scheduled: [item({ id: 'p2', at: '2026-12-21T09:00:00Z' }), item()], waiting: [item({ id: 'w', state: 'waiting', at: null, fromProducer: null })] }, O)!
    expect(q.scheduled.map((p) => p.id)).toEqual(['p1', 'p2'])
    expect(q.scheduled[0]).toEqual({ id: 'p1', at: Date.parse('2026-12-20T09:00:00Z'), words: 'Ship it', networks: ['instagram', 'linkedin'], state: 'scheduled', exportId: 'ex_1', url: `${O}/social/p1/edit` })
    expect(q.waiting[0]).toMatchObject({ id: 'w', at: null, state: 'waiting', exportId: null })
    expect([q.days, q.timeZone, q.calendar]).toEqual([14, 'America/New_York', `${O}/social/calendar`])
  })
  it('drops another site’s links, unknown states, a scheduled post with no time, and anything that isn’t a queue', () => {
    const q = readPublisherQueue({ scheduled: [item({ url: 'https://evil.example/p' }), item({ state: 'posted' }), item({ at: null }), item({ id: '' }), null, 'x'], waiting: [], timeZone: 'not a zone; drop table', calendar: 'javascript:alert(1)', days: 9999 }, O)!
    expect(q.scheduled).toEqual([])
    expect([q.days, q.timeZone, q.calendar]).toEqual([60, 'UTC', `${O}/social/calendar`])
    expect(readPublisherQueue({ scheduled: [] }, O)).toBeNull()
    expect(readPublisherQueue('nope', O)).toBeNull()
    expect(readPublisherQueue({ scheduled: [item({ fromProducer: 'producer:../x' })], waiting: [] }, O)!.scheduled[0].exportId).toBeNull()
  })
})
