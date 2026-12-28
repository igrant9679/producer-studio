// Ready to post (roadmap step 8, part 8a): the route checks the export, the job numbers the export's own transcript,
// the space's AI writes titles, a description, chapters, hashtags and captions by line, code checks them, and the words
// are kept on the export (GET/PUT /api/exports/:id/post). Without a usable AI there are none and the note says why;
// writing again that fails keeps the words there were. The transcript is stored on the export's file, so no whisper.
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { type ExportRecord, type PostWords, type Transcript, type TranscriptWord, uid } from '@producer/core'
import { eq } from 'drizzle-orm'
import { ctx } from '../context'
import { assets, exportsTable } from '../db/schema'
import { type AiProvider, setProvider } from '../ai/provider'
import { POST_CHECK_SYSTEM, POST_SYSTEM, postPrompt, postWordsJob } from '../ai/postWords'
import { getJob } from '../jobs/queue'
import { inlineContext } from '../jobs/worker'
import { type Client, setup, signup } from './helpers'

let client: Client
let otherClient: Client
let viewer: Client
let workspaceId = ''
let userId = ''
let projectId = ''

/** `n` sentences of ten words, about 4.1 s a line; sentence 3 says "forty percent". */
function talk(n: number): Transcript {
  const words: TranscriptWord[] = []
  let t = 0.5
  for (let s = 0; s < n; s++) {
    for (let k = 0; k < 10; k++) {
      const w = s === 3 && k === 0 ? 'forty' : s === 3 && k === 1 ? 'percent' : k === 9 ? `end${s}.` : `s${s}w${k}`
      words.push({ w, start: Math.round(t * 1000) / 1000, end: Math.round((t + 0.3) * 1000) / 1000 })
      t += 0.35
    }
    t += 0.6
  }
  return { language: 'en', engine: 'whisper', segments: [{ start: words[0].start, end: words[words.length - 1].end, text: '', words }] }
}

async function addExport(o: { format?: string; hasAudio?: boolean; transcript?: Transcript; duration?: number } = {}): Promise<string> {
  const id = uid('as')
  const now = Date.now()
  await ctx().db.insert(assets).values({
    id,
    workspaceId,
    kind: 'video',
    name: 'export.mp4',
    mime: 'video/mp4',
    status: 'ready',
    origin: 'export',
    sourceKey: `ws/${workspaceId}/assets/${id}/source.mp4`,
    meta: { duration: o.duration ?? 200, hasAudio: o.hasAudio ?? true, transcript: o.transcript ?? talk(48) },
    createdBy: userId,
    createdAt: now,
    updatedAt: now,
  } as never)
  const exportId = uid('ex')
  await ctx().db.insert(exportsTable).values({ id: exportId, projectId, workspaceId, assetId: id, jobId: null, name: 'Launch talk', resolution: '1080p', fps: 30, format: o.format ?? 'mp4', sizeBytes: 1000, duration: o.duration ?? 200, createdBy: userId, createdAt: now })
  return exportId
}

async function write(exportId: string, note?: string): Promise<PostWords> {
  const r = await client.json<{ id: string }>('POST', `/api/exports/${exportId}/post`, note ? { note } : {})
  expect(r.status, JSON.stringify(r.body)).toBe(200)
  const job = (await getJob(r.body.id))!
  expect(job.kind).toBe('ai.export.post')
  return (await postWordsJob(inlineContext({ id: job.id, kind: job.kind, workspaceId: job.workspaceId, userId: job.userId, projectId: job.projectId, input: job.input }))).post
}

function fakeAi(answer: (req: { system: string; prompt: string }) => unknown, available = true) {
  const asked: Array<{ system: string; prompt: string }> = []
  setProvider({
    id: 'anthropic-key',
    status: async () => (available ? { available: true, detail: 'fake', model: 'fake' } : { available: false, detail: 'No AI key is set.', model: '' }),
    write: async () => '',
    runAgent: async () => ({ text: '' }),
    structured: (async (req: { system: string; prompt: string }) => {
      asked.push(req)
      return answer(req)
    }) as AiProvider['structured'],
  } as AiProvider)
  return asked
}

const ANSWER = {
  titles: [{ text: 'Why 40% of launches stall', line: 3 }, { text: 'The launch question nobody asks', line: 10 }, { text: 'What I would do again', line: 40 }],
  description: 'What I learned launching.\nThe short version. #launch',
  chapters: [{ line: 0, title: 'Intro' }, { line: 12, title: 'The stall' }, { line: 30, title: 'What worked' }],
  hashtags: ['#Launch', 'startups'],
  captions: { tiktok: 'The launch stall. #fyp', instagram: 'Why launches stall.', linkedin: 'What I learned launching our product.' },
}

beforeAll(async () => {
  const t = await setup()
  const u = await signup(t.app, 'Poster')
  client = u.client
  userId = (await client.json('GET', '/api/auth/me')).body.user.id as string
  workspaceId = ((await client.json('POST', '/api/workspaces', { name: 'Posting team' })).body as { id: string }).id
  otherClient = (await signup(t.app, 'Stranger')).client
  const p = await client.json<{ project: { id: string } }>('POST', '/api/projects', { workspaceId, name: 'Launch talk', width: 1920, height: 1080 })
  projectId = p.body.project.id
  const v = await signup(t.app, 'Viewer')
  viewer = v.client
  const inv = await client.json('POST', `/api/workspaces/${workspaceId}/invites`, { email: v.email, role: 'viewer' })
  const acc = await viewer.json('POST', `/api/invites/${inv.body.inviteUrl.split('/invite/')[1]}/accept`)
  expect(acc.status, JSON.stringify(acc.body)).toBe(200)
})
afterEach(() => setProvider(undefined))

describe('writing the words', () => {
  it('a recording in another language: the AI is told to write in it (step 11b)', async () => {
    const asked = fakeAi(() => ANSWER)
    await write(await addExport({ transcript: { ...talk(48), language: 'fr' } }))
    expect(asked[0].system.startsWith(POST_SYSTEM)).toBe(true)
    expect(asked[0].system).toContain('The recording is in French. Write every word you give back in French')
  })

  it('the AI sees the video and every line by number, and its answer comes back checked and kept on the export', async () => {
    const asked = fakeAi(() => ANSWER)
    const id = await addExport()
    const w = await write(id)
    // it writes them, then reads them again beside the same lines
    expect(asked).toHaveLength(2)
    expect(asked[1].system).toBe(POST_CHECK_SYSTEM)
    expect(asked[1].prompt).toContain('L3 [0:12] forty percent s3w2')
    expect(asked[1].prompt).toContain('[title0]\nWhy 40% of launches stall')
    expect(asked[1].prompt).toContain('[linkedin]\nWhat I learned launching our product.')
    expect(w.checked).toEqual({ fixed: [] })
    expect(asked[0].system).toBe(POST_SYSTEM)
    expect(asked[0].system).not.toContain('The recording is in')
    expect(asked[0].prompt).toContain('THE VIDEO: “Launch talk”, 3:20 long')
    expect(asked[0].prompt).toContain('THE TRANSCRIPT (48 lines)')
    expect(asked[0].prompt).toContain('L3 [0:12] forty percent s3w2')
    expect(w.decidedBy).toBe('ai')
    expect(w.titles.map((t) => t.text)).toEqual(['Why 40% of launches stall', 'The launch question nobody asks', 'What I would do again'])
    expect(w.titles[0].quote).toMatch(/^forty percent/)
    expect(w.chapters.map((c) => c.title)).toEqual(['Intro', 'The stall', 'What worked'])
    expect(w.chapters[0].at).toBe(0)
    expect(w.hashtags).toEqual(['Launch', 'startups', 'launch', 'fyp'].filter((t, i, a) => a.findIndex((x) => x.toLowerCase() === t.toLowerCase()) === i))
    expect(w.captions.tiktok).toBe('The launch stall.')
    expect(w.said).toContain('forty percent')
    const got = await client.json<{ post: PostWords }>('GET', `/api/exports/${id}/post`)
    expect(got.status).toBe(200)
    expect(got.body.post.titles[0].text).toBe('Why 40% of launches stall')
    // the export now says it has words
    const list = await client.json<ExportRecord[]>('GET', `/api/exports?projectId=${projectId}`)
    expect(list.body.find((e) => e.exportId === id)?.hasPost).toBe(true)
    // and the space's Exports page list, which says so without loading the words
    const space = await client.json<{ items: Array<ExportRecord & { post?: unknown }> }>('GET', `/api/exports?workspaceId=${workspaceId}`)
    const row = space.body.items.find((e) => e.exportId === id)
    expect(row?.hasPost).toBe(true)
    expect(row && 'post' in row).toBe(false)
  })

  it('the AI follows the space’s rules for posts, and only those', async () => {
    const posts = await client.json<{ rule: { id: string } }>('POST', `/api/workspaces/${workspaceId}/rules`, { text: 'Never use emojis in titles', where: 'posts' })
    const writing = await client.json<{ rule: { id: string } }>('POST', `/api/workspaces/${workspaceId}/rules`, { text: 'Write scripts in short sentences', where: 'writing' })
    expect(posts.status, JSON.stringify(posts.body)).toBe(200)
    try {
      const asked = fakeAi(() => ANSWER)
      const w = await write(await addExport())
      expect(asked[0].system).toContain('Never use emojis in titles')
      expect(asked[0].system).not.toContain('Write scripts in short sentences')
      expect(w.rules).toBe(1)
    } finally {
      for (const r of [posts, writing]) await client.json('DELETE', `/api/workspaces/${workspaceId}/rules/${r.body.rule.id}`)
    }
  })

  it('what the second reading finds unsaid is put right before anyone sees it, and kept', async () => {
    const checking = (r: { system: string }) => r.system.startsWith(POST_CHECK_SYSTEM)
    fakeAi((r) => (checking(r) ? { parts: [{ part: 'title1', claims: [{ words: 'nobody asks', said: '', supported: false }], text: 'A launch question' }, { part: 'tiktok', claims: [{ words: 'stall', said: 'x', supported: true }], text: 'Not wanted' }] } : ANSWER))
    const id = await addExport()
    await write(id)
    const kept = (await client.json<{ post: PostWords }>('GET', `/api/exports/${id}/post`)).body.post
    expect(kept.titles.map((t) => t.text)).toEqual(['Why 40% of launches stall', 'A launch question', 'What I would do again'])
    expect(kept.captions.tiktok).toBe('The launch stall.')
    expect(kept.checked).toEqual({ fixed: [{ part: 'title1', wrong: 'nobody asks' }] })
  })

  it('a name that isn’t on the space’s list is asked about, and one the list has wrong here is put right', async () => {
    const answer = { ...ANSWER, description: 'By Christina Cook and Vic Glover.' }
    const kept = await client.json<{ name: { id: string } }>('POST', `/api/workspaces/${workspaceId}/names`, { right: 'Christina Koch', heardAs: ['Christina Cook'] })
    try {
      fakeAi((r) => (r.system.startsWith(POST_CHECK_SYSTEM) ? { parts: [], names: ['Christina Cook', 'Vic Glover'] } : answer))
      const id = await addExport()
      const w = await write(id)
      expect(w.description).toBe('By Christina Koch and Vic Glover.')
      expect(w.names).toEqual(['Vic Glover'])
      // an edit keeps the question
      const edited = await client.json<{ post: PostWords }>('PUT', `/api/exports/${id}/post`, { description: 'By Vic Glover.' })
      expect(edited.body.post.names).toEqual(['Vic Glover'])
    } finally {
      await client.json('DELETE', `/api/workspaces/${workspaceId}/names/${kept.body.name.id}`)
    }
  })

  it('a second reading that fails keeps the words, and says to read them; what the person asked for is theirs to say', async () => {
    const asked = fakeAi((r) => {
      if (r.system.startsWith(POST_CHECK_SYSTEM)) throw new Error('overloaded')
      return ANSWER
    })
    const w = await write(await addExport(), 'Mention the open day in May')
    expect(w).toMatchObject({ decidedBy: 'ai', note: 'Your AI couldn’t check these against the video a second time, so read them before you post.' })
    expect(w.titles).toHaveLength(3)
    expect(asked[1].prompt).toContain('THE PERSON ASKED FOR THIS (what they ask for may be in it, said or not): Mention the open day in May')
  })

  it('a short video gets no chapters, and the AI is told so', async () => {
    const asked = fakeAi(() => ANSWER)
    const w = await write(await addExport({ duration: 120, transcript: talk(20) }))
    expect(asked[0].prompt).toContain('2:00 long (no chapters)')
    expect(w.chapters).toEqual([])
    expect(w.chaptersNote).toMatch(/under three minutes/)
  })

  it('the person’s note goes to the AI, above the rules', async () => {
    const asked = fakeAi(() => ANSWER)
    await write(await addExport(), 'No questions in the titles')
    expect(asked[0].prompt).toContain('THE PERSON ASKED FOR THIS TIME (their words win over any rule): No questions in the titles')
  })

  it('without a usable AI there are no words, and the note says why and where to fix it', async () => {
    fakeAi(() => ANSWER, false)
    const id = await addExport()
    const w = await write(id)
    expect(w).toMatchObject({ decidedBy: 'none', titles: [] })
    expect(w.note).toMatch(/needs your AI, and it isn’t available \(No AI key is set\)\. Settings → AI\./)
    expect((await client.json<{ post: PostWords }>('GET', `/api/exports/${id}/post`)).body.post.decidedBy).toBe('none')
  })

  it('writing again that fails keeps the words there were', async () => {
    fakeAi(() => ANSWER)
    const id = await addExport()
    await write(id)
    fakeAi(() => {
      throw new Error('overloaded')
    })
    const w = await write(id)
    expect(w.note).toMatch(/couldn’t write these \(overloaded\)/)
    const kept = (await client.json<{ post: PostWords }>('GET', `/api/exports/${id}/post`)).body.post
    expect(kept.decidedBy).toBe('ai')
    expect(kept.titles).toHaveLength(3)
  })

  it('nothing said means nothing to write about', async () => {
    fakeAi(() => ANSWER)
    const w = await write(await addExport({ transcript: { language: 'en', engine: 'whisper', segments: [] } }))
    expect(w.note).toMatch(/Nothing is said in this export/)
  })

  it('the question is cut at the word limit, and says how much was shown', () => {
    const lines = Array.from({ length: 5000 }, (_, i) => ({ start: i * 4, text: 'one two three four five six seven eight nine ten' }))
    const { prompt, shown } = postPrompt(lines, { name: 'Long', duration: 20000 })
    expect(shown).toBe(2400)
    expect(prompt).toContain('THE TRANSCRIPT (5000 lines, the first 2400 shown)')
  })
})

describe('the routes', () => {
  it('refuses a GIF, an export with no sound, strangers, and a viewer writing', async () => {
    fakeAi(() => ANSWER)
    const gif = await client.json('POST', `/api/exports/${await addExport({ format: 'gif' })}/post`, {})
    expect(gif.status).toBe(400)
    expect(JSON.stringify(gif.body)).toMatch(/GIF has no sound/)
    const quiet = await client.json('POST', `/api/exports/${await addExport({ hasAudio: false })}/post`, {})
    expect(quiet.status).toBe(400)
    const id = await addExport()
    expect((await otherClient.json('POST', `/api/exports/${id}/post`, {})).status).toBe(404)
    expect((await otherClient.json('GET', `/api/exports/${id}/post`)).status).toBe(404)
    expect((await client.json('POST', '/api/exports/ex_missing/post', {})).status).toBe(404)
    expect((await viewer.json('POST', `/api/exports/${id}/post`, {})).status).toBe(403)
    expect((await viewer.json('GET', `/api/exports/${id}/post`)).status).toBe(200)
  })

  it('reads null before anything is written, and saves the person’s edits', async () => {
    fakeAi(() => ANSWER)
    const id = await addExport()
    expect((await client.json<{ post: null }>('GET', `/api/exports/${id}/post`)).body.post).toBeNull()
    expect((await client.json('PUT', `/api/exports/${id}/post`, { description: 'x' })).status).toBe(409)
    const w = await write(id)
    const r = await client.json<{ post: PostWords }>('PUT', `/api/exports/${id}/post`, {
      titles: [{ ...w.titles[1], text: 'My own title' }],
      hashtags: ['#One', 'one', 'two'],
      captions: { linkedin: 'Mine.' },
      chapters: [{ at: 60, title: 'Later' }, { at: 0, title: 'Start' }],
    })
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    const kept = (await client.json<{ post: PostWords }>('GET', `/api/exports/${id}/post`)).body.post
    expect(kept.titles).toEqual([{ text: 'My own title', line: w.titles[1].line, quote: w.titles[1].quote }])
    expect(kept.hashtags).toEqual(['One', 'two'])
    expect(kept.captions).toMatchObject({ linkedin: 'Mine.', tiktok: 'The launch stall.' })
    expect(kept.chapters.map((c) => c.title)).toEqual(['Start', 'Later'])
    expect(kept.editedAt).toBeGreaterThan(0)
    expect(kept.description).toBe(w.description)
    // a stranger can't edit
    expect((await otherClient.json('PUT', `/api/exports/${id}/post`, { description: 'x' })).status).toBe(404)
    await ctx().db.update(exportsTable).set({ post: null }).where(eq(exportsTable.id, id))
  })
})
