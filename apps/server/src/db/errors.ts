import { DrizzleQueryError } from 'drizzle-orm/errors'

/**
 * Drizzle (0.44 on) puts the whole query and every value in it into the message of a query that failed. Those values
 * are people's addresses, sign-in tokens and encrypted keys, and messages reach the log, a failed job and the problem
 * reports. So an error from the database says what the database said, as it did before, and carries neither the query
 * nor its values. The database's own error stays its `cause` (app.ts reads the code there).
 *
 * The constructor assigns `query`, `params` and `cause` on itself, so setters here see them before anybody else does.
 */
export function keepValuesOutOfDatabaseErrors(): void {
  const proto = DrizzleQueryError.prototype
  const none = { configurable: true, get: () => undefined, set: () => undefined }
  Object.defineProperty(proto, 'query', none)
  Object.defineProperty(proto, 'params', none)
  Object.defineProperty(proto, 'cause', {
    configurable: true,
    get: () => undefined,
    set(this: Error, cause: unknown) {
      this.message = cause instanceof Error && cause.message ? cause.message : 'The database refused a query'
      Object.defineProperty(this, 'cause', { value: cause, writable: true, configurable: true, enumerable: false })
    },
  })
}
