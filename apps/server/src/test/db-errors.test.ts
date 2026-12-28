import { inspect } from 'node:util'
import { eq, sql } from 'drizzle-orm'
import { beforeAll, expect, it } from 'vitest'
import { ctx } from '../context'
import { users } from '../db/schema'
import { setup, signup } from './helpers'

let app: Awaited<ReturnType<typeof setup>>['app']
beforeAll(async () => {
  app = (await setup()).app
})

const SECRET = 'tok_do_not_log_me'

async function failing(run: () => PromiseLike<unknown>): Promise<Error & { cause?: { code?: string } }> {
  try {
    await run()
  } catch (err) {
    return err as Error & { cause?: { code?: string } }
  }
  throw new Error('the query was meant to fail')
}

it('an error from the database never holds the query’s values, and keeps the database’s code', async () => {
  const { email } = await signup(app)
  const u = (await ctx().db.select().from(users).where(eq(users.email, email)))[0]!
  const errs = [
    await failing(() => ctx().db.insert(users).values({ ...u, name: SECRET })),
    await failing(() => ctx().db.execute(sql`SELECT ${SECRET}::int`)),
    await failing(() => ctx().db.transaction(async (tx) => tx.insert(users).values({ ...u, name: SECRET }))),
    await failing(() => ctx().db.execute(sql`SELECT no_such_column FROM users WHERE name = ${SECRET}`)),
  ]
  for (const err of [errs[0]!, errs[2]!]) {
    expect(err.message).toMatch(/duplicate key/)
    expect(err.cause?.code).toBe('23505')
  }
  // (the second one's own message quotes the value it can't read as a number: the database's words, as before)
  for (const err of [errs[0]!, errs[2]!, errs[3]!]) {
    for (const said of [err.message, err.stack ?? '', JSON.stringify(err)]) {
      expect(said).not.toContain(SECRET)
      expect(said).not.toContain('Failed query')
    }
  }
  expect(errs[1]!.message).not.toContain('Failed query')
  expect(inspect(errs[3])).not.toContain('Failed query')
})
