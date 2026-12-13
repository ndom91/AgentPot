import { DatabaseSync } from 'node:sqlite'
import { passkey } from '@better-auth/passkey'
import { betterAuth } from 'better-auth'
import { getMigrations } from 'better-auth/db/migration'
import { twoFactor, username } from 'better-auth/plugins'
import { tanstackStartCookies } from 'better-auth/tanstack-start'
import { USERNAME_PATTERN } from '../lib/credentials.ts'
import { hashPassword, PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, verifyPassword } from './password.ts'
import { authDatabasePath, preparePrivateDatabase } from './private-db.ts'
import { SignInLimiter } from './sign-in-limit.ts'

export const SESSION_DAYS = 7

function createAuth(autoSignIn: boolean) {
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
      autoSignIn,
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

export async function initializeAuth({ autoSignIn }: { autoSignIn: boolean }): Promise<Auth> {
  const auth = createAuth(autoSignIn)
  const { runMigrations } = await getMigrations(auth.options)
  await runMigrations()
  return auth
}

export function getAuth(): Promise<Auth> {
  authPromise ??= initializeAuth({ autoSignIn: true })
  return authPromise
}

export async function registerOperator(auth: Auth, username: string, password: string, headers?: Headers) {
  if (!USERNAME_PATTERN.test(username)) return 'username'
  if (password.length < PASSWORD_MIN_LENGTH || password.length > PASSWORD_MAX_LENGTH) return 'password'
  const context = await auth.$context
  const existing = await context.adapter.findOne({
    model: 'user',
    where: [{ field: 'username', value: username.toLowerCase() }],
  })
  if (existing) return 'taken'
  await auth.api.signUpEmail({
    // Better Auth requires an email. Operators sign in by username only.
    body: { name: username, username, email: `${username.toLowerCase()}@operator.invalid`, password, rememberMe: true },
    headers,
  })
}

export async function countOperators(): Promise<number> {
  const context = await (await getAuth()).$context
  return context.adapter.count({ model: 'user' })
}
