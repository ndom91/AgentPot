import { closeSync, mkdirSync, openSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { betterAuth } from 'better-auth'
import { APIError, createAuthMiddleware } from 'better-auth/api'
import { getMigrations } from 'better-auth/db/migration'
import { username } from 'better-auth/plugins'
import { tanstackStartCookies } from 'better-auth/tanstack-start'

function createAuth() {
  const secret = process.env.BETTER_AUTH_SECRET
  if (!secret || secret.length < 32) throw new Error('BETTER_AUTH_SECRET must be set to at least 32 characters')

  const path = resolve(process.env.AGENTPOT_AUTH_DB || './data/auth.sqlite')
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  closeSync(openSync(path, 'a', 0o600))
  const database = new DatabaseSync(path)
  database.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;')

  return betterAuth({
    secret,
    baseURL: process.env.BETTER_AUTH_URL,
    database,
    emailAndPassword: { enabled: true },
    disabledPaths: ['/sign-in/email'],
    hooks: {
      before: createAuthMiddleware(async (context) => {
        if (context.path === '/sign-up/email' && !context.body?.username) {
          throw new APIError('BAD_REQUEST', { message: 'Username is required.' })
        }
      }),
    },
    plugins: [username(), tanstackStartCookies()],
  })
}

type Auth = ReturnType<typeof createAuth>
let authPromise: Promise<Auth> | undefined

export function getAuth(): Promise<Auth> {
  authPromise ??= (async () => {
    const auth = createAuth()
    const { runMigrations } = await getMigrations(auth.options)
    await runMigrations()
    return auth
  })()
  return authPromise
}
