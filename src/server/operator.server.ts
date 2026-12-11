import { APIError } from 'better-auth/api'
import { countOperators, getAuth } from './auth'
import { hashPassword, PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from './password.ts'
import { SignInLimiter } from './sign-in-limit'

export const USERNAME_PATTERN = /^[a-zA-Z0-9_.]{3,30}$/

export type SignInResult =
  | { ok: true }
  | { ok: false; error: 'invalid'; remaining: number }
  | { ok: false; error: 'paused'; retryAfterMs: number }

export type SetupResult = { ok: true } | { ok: false; error: 'exists' | 'username' | 'password' }

export const limiter = new SignInLimiter()

function rejectedCredentials(error: unknown) {
  return error instanceof APIError && (error.status === 'UNAUTHORIZED' || error.status === 'UNPROCESSABLE_ENTITY')
}

export async function signInOperator(input: {
  username: string
  password: string
  remember: boolean
  address: string
  headers: Headers
}): Promise<SignInResult> {
  const { username, password, remember, address, headers } = input
  const before = limiter.check(username, address)
  if (before.paused) return { ok: false, error: 'paused', retryAfterMs: before.retryAfterMs }

  try {
    if (!USERNAME_PATTERN.test(username) || password.length > PASSWORD_MAX_LENGTH) {
      // Match the cost of a real lookup so malformed usernames are not distinguishable by timing.
      await hashPassword(password.slice(0, PASSWORD_MAX_LENGTH))
      throw new APIError('UNAUTHORIZED')
    }
    await (await getAuth()).api.signInUsername({ body: { username, password, rememberMe: remember }, headers })
  } catch (error) {
    if (!rejectedCredentials(error)) throw error
    const after = limiter.fail(username, address)
    return after.paused
      ? { ok: false, error: 'paused', retryAfterMs: after.retryAfterMs }
      : { ok: false, error: 'invalid', remaining: after.remaining }
  }
  limiter.succeed(username)
  return { ok: true }
}

// Serialises account creation within this process so two racing setup requests cannot both see zero accounts.
let setupQueue: Promise<unknown> = Promise.resolve()

export function createOperatorAccount(input: {
  username: string
  password: string
  headers: Headers
}): Promise<SetupResult> {
  const run = setupQueue.then(async (): Promise<SetupResult> => {
    const { username, password, headers } = input
    if ((await countOperators()) > 0) return { ok: false, error: 'exists' }
    if (!USERNAME_PATTERN.test(username)) return { ok: false, error: 'username' }
    if (password.length < PASSWORD_MIN_LENGTH || password.length > PASSWORD_MAX_LENGTH) {
      return { ok: false, error: 'password' }
    }
    await (await getAuth()).api.signUpEmail({
      // Better Auth requires an email. The operator never uses it, so it gets a reserved, undeliverable domain.
      body: {
        name: username,
        username,
        email: `${username.toLowerCase()}@operator.invalid`,
        password,
        rememberMe: true,
      },
      headers,
    })
    return { ok: true }
  })
  setupQueue = run.catch(() => undefined)
  return run
}
