import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { passkey } from '@better-auth/passkey'
import { betterAuth } from 'better-auth'
import { getMigrations } from 'better-auth/db/migration'
import { twoFactor, username } from 'better-auth/plugins'
import { tanstackStartCookies } from 'better-auth/tanstack-start'
import { hashPassword, PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, verifyPassword } from './password.ts'
import { preparePrivateDatabase } from './private-db.ts'
import { SignInLimiter } from './sign-in-limit.ts'

export const SESSION_DAYS = 7

export function authDatabasePath() {
  return resolve(process.env.AGENTPOT_AUTH_DB || './data/auth.sqlite')
}

function createAuth() {
  const secret = process.env.BETTER_AUTH_SECRET
  if (!secret || secret.length < 32) throw new Error('BETTER_AUTH_SECRET must be set to at least 32 characters')

  const path = authDatabasePath()
  preparePrivateDatabase(path)
  const database = new DatabaseSync(path)
  database.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA secure_delete = ON;')

  const auth = betterAuth({
    secret,
    baseURL: process.env.BETTER_AUTH_URL,
    database,
    emailAndPassword: {
      enabled: true,
      minPasswordLength: PASSWORD_MIN_LENGTH,
      maxPasswordLength: PASSWORD_MAX_LENGTH,
      password: { hash: hashPassword, verify: verifyPassword },
    },
    session: { expiresIn: SESSION_DAYS * 24 * 60 * 60, freshAge: 10 * 60 },
    rateLimit: { enabled: true, storage: 'database', window: 60, max: 60 },
    advanced: {
      defaultCookieAttributes: { sameSite: 'strict' },
      ipAddress: { ipAddressHeaders: process.env.BETTER_AUTH_URL?.startsWith('https://') ? ['x-real-ip'] : [] },
    },
    // Sign-in and account creation go through server functions that add rate limiting and the single-operator
    // check, so the equivalent public endpoints are switched off.
    disabledPaths: ['/sign-in/email', '/sign-up/email', '/sign-in/username'],
    plugins: [
      username(),
      twoFactor({ issuer: 'AgentPot' }),
      passkey({
        rpName: 'AgentPot',
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      }),
      tanstackStartCookies(),
    ],
  })
  // Direct auth.api calls skip Better Auth's HTTP rate limiter.
  return Object.assign(auth, { limiter: new SignInLimiter(database) })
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
