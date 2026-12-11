import { closeSync, mkdirSync, openSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { betterAuth } from 'better-auth'
import { getMigrations } from 'better-auth/db/migration'
import { username } from 'better-auth/plugins'
import { tanstackStartCookies } from 'better-auth/tanstack-start'
import { hashPassword, PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, verifyPassword } from './password.ts'

export const SESSION_DAYS = 7

export function authDatabasePath() {
  return resolve(process.env.AGENTPOT_AUTH_DB || './data/auth.sqlite')
}

function createAuth() {
  const secret = process.env.BETTER_AUTH_SECRET
  if (!secret || secret.length < 32) throw new Error('BETTER_AUTH_SECRET must be set to at least 32 characters')

  const path = authDatabasePath()
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  closeSync(openSync(path, 'a', 0o600))
  const database = new DatabaseSync(path)
  database.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;')

  return betterAuth({
    secret,
    baseURL: process.env.BETTER_AUTH_URL,
    database,
    emailAndPassword: {
      enabled: true,
      minPasswordLength: PASSWORD_MIN_LENGTH,
      maxPasswordLength: PASSWORD_MAX_LENGTH,
      password: { hash: hashPassword, verify: verifyPassword },
    },
    session: { expiresIn: SESSION_DAYS * 24 * 60 * 60 },
    // Secure is added automatically when BETTER_AUTH_URL is https.
    advanced: { defaultCookieAttributes: { sameSite: 'strict' } },
    // Sign-in and account creation go through server functions that add rate limiting and the single-operator
    // check, so the equivalent public endpoints are switched off.
    disabledPaths: ['/sign-in/email', '/sign-up/email', '/sign-in/username'],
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

export async function countOperators(): Promise<number> {
  const context = await (await getAuth()).$context
  return context.adapter.count({ model: 'user' })
}
