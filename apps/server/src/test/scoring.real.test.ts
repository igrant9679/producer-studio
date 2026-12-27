// The scoring's run (roadmap step 44) from start to end on a real recording, with the AI stood in for so it costs
// nothing: the uploads, the speech model, the retakes put in, the plans, the exports, the drawn scene and the finish
// check are all real. Runs only with REAL_SCORE=c, a or b (it needs whisper, ffmpeg and Chrome, and a few minutes).
import fs from 'node:fs'
import { afterAll, beforeAll, expect, it } from 'vitest'
import * as z from 'zod/v4'
import type { ScoreView } from '@producer/core'
import { setProvider, type AiProvider, type StructuredRequest } from '../ai/provider'
import { ctx } from '../context'
import { startWorker, stopWorker } from '../jobs/worker'
import { scoringRunning } from '../scoring'
import { noteTokens } from '../services/metering'
import { setup, signup, type Client } from './helpers'

const MATERIAL = process.env.REAL_SCORE
let O: { client: Client; email: string }

/** The emptiest answer a schema takes: a person's stand-in fills in what matters. */
function empty(s: any): any {
  if (s.default !== undefined) return s.default
  if (s.anyOf) return empty(s.anyOf[0])
  if (s.enum) return s.enum[0]
  if (s.type === 'object') return Object.fromEntries(Object.entries(s.properties ?? {}).map(([k, v]) => [k, empty(v)]))
  if (s.type === 'array') return []
  if (s.type === 'number' || s.type === 'integer') return 0
  if (s.type === 'boolean') return false
  return ''
}
const DRAW = `function draw(ctx, t, env) {
  ctx.fillStyle = '#f4c95d'
  ctx.beginPath()
  ctx.arc(env.W / 2 + Math.sin(t) * 120, env.H / 2, 90 + 20 * Math.sin(t * 2), 0, 7)
  ctx.fill()
}`

const standIn: AiProvider = {
  id: 'anthropic-api',
  status: async () => ({ id: 'anthropic-api', available: true, detail: 'a stand-in', model: 'claude-opus-5' }) as never,
  write: async () => '',
  runAgent: async () => ({ text: '' }),
  async structured<T>(req: StructuredRequest<T>): Promise<T> {
    const schema = z.toJSONSchema(req.schema as never, { io: 'input', unrepresentable: 'any' }) as any
    const base = empty(schema)
    const item = (k: string) => empty(schema.properties[k].items)
    noteTokens(4000, 800)
    let out: any = base
    if ('decisions' in base) out = { decisions: req.prompt.split(/^(?=G\d+ \()/m).slice(1).map((g) => {
        // the longest take is the whole one
        const takes = [...g.matchAll(/^ {2}take (\d+) \[.*?\] (.*)$/gm)].map((m) => ({ n: Number(m[1]), long: m[2]!.length }))
        return { group: g.match(/^G\d+/)![0], keep: takes.sort((a, b) => b.long - a.long)[0]!.n, why: 'said whole' }
      }) }
    else if ('moments' in base) out = { moments: [{ fromLine: 2, toLine: 6, title: 'A first moment', hook: 'Look at this', why: 'it is whole' }, { fromLine: 9, toLine: 13, title: 'A second moment', hook: 'And this', why: 'so is it' }] }
    else if ('parts' in base) out = { parts: [] }
    else if ('beats' in base) out = { beats: [{ ...item('beats'), from: 3, to: 3, kind: 'stat', why: 'a number', value: '97%', label: 'never said' }, { ...item('beats'), from: 7, to: 7, kind: 'picture', why: 'a thing', picture: 'A small ball that bounces gently' }] }
    else if ('titles' in base) out = { ...base, titles: ['One title', 'Two titles?', 'A third title'].map((text, i) => ({ text, line: i + 1 })), description: 'What is said here, in short.', hashtags: ['space'], captions: { tiktok: 'Short', instagram: 'Short', linkedin: 'Longer words' } }
    else if ('scenes' in base) {
      const scene = item('scenes')
      out = { ...base, message: 'It goes round', scenes: [1, 2].map((n) => ({ ...scene, id: `s0${n}`, title: `Scene ${n}`, headline: 'Round it goes', narration: 'It goes round and round, and we see it from here.', visual: { ...scene.visual, kind: 'drawn', prompt: 'A ball that moves from side to side' } })) }
    } else if ('code' in base) {
      noteTokens(30_000, 25_000)
      out = { ...base, plan: 'A ball that moves', problems: 'none', changed: false, code: DRAW }
    } else throw new Error(`no stand-in for ${Object.keys(base).join(', ')}`)
    return req.schema.parse(out)
  },
}

beforeAll(async () => {
  if (!MATERIAL) return
  const env = await setup()
  O = await signup(env.app, 'Olu Operator')
  ctx().config.operatorEmails = [O.email]
  setProvider(standIn)
  startWorker({ concurrency: 2 })
}, 120_000)
afterAll(async () => {
  setProvider(undefined)
  if (MATERIAL) await stopWorker()
})

it.skipIf(!MATERIAL)('scores a real recording from start to end', async () => {
  const get = async () => (await O.client.json('GET', '/api/operator/score')).body as ScoreView
  if (MATERIAL !== 'c') {
    // the first one counts as done
    const { platformSettings } = await import('../db/schema')
    await ctx().db.insert(platformSettings).values({ key: 'ai-score', value: { runs: [{ id: 'x', material: 'c', name: 'c', seconds: 1, at: 1, ms: 1, usd: 0, items: [], failed: [] }] }, updatedBy: 'x', updatedAt: 1 } as never)
  }
  const r = await O.client.json('POST', '/api/operator/score/run', { material: MATERIAL })
  expect(r.body.error).toBeUndefined()
  let last = ''
  while (scoringRunning()) {
    const doing = (await get()).running?.doing
    if (doing && doing !== last) console.log(new Date().toISOString().slice(11, 19), (last = doing))
    await new Promise((x) => setTimeout(x, 1000))
  }
  const run = (await get()).runs[0]!
  if (process.env.REAL_SCORE_OUT) {
    fs.writeFileSync(`${process.env.REAL_SCORE_OUT}.json`, JSON.stringify(run, null, 1))
    for (const i of run.items.filter((x) => x.picture)) {
      const p = await O.client.req('GET', `/api/operator/score/${run.id}/${i.id}/picture`)
      fs.writeFileSync(`${process.env.REAL_SCORE_OUT}-${i.id}.${i.part === 'graphics' ? 'webp' : 'jpg'}`, Buffer.from(await p.arrayBuffer()))
    }
  }
  expect(run.stopped).toBeUndefined()
  expect(run.failed).toEqual([])
  expect(new Set(run.items.map((i) => i.part))).toEqual(new Set(['takes', 'shorts', 'graphics', 'post', 'drawn', 'price']))
}, 40 * 60_000)
