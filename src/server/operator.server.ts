import { APIError } from 'better-auth/api'
import { PASSWORD_MAX_LENGTH, USERNAME_PATTERN } from '../lib/credentials'
import { countOperators, getAuth, registerOperator } from './auth'
import { hashPassword } from './password.ts'
import { signupEnabled } from './signup'

export type SignInResult =
  | { ok: true }
  | { ok: false; error: 'two-factor' }
  | { ok: false; error: 'invalid'; remaining: number }
  | { ok: false; error: 'paused'; retryAfterMs: number }

export type AccountMode = 'setup' | 'signup'

export type AccountResult =
  | { ok: true }
  | { ok: false; error: 'exists' | 'setup-required' | 'disabled' | 'taken' | 'username' | 'password' }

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
  const { api, limiter } = await getAuth()
  const before = limiter.begin(username, address)
  if (before.paused) return { ok: false, error: 'paused', retryAfterMs: before.retryAfterMs }

  try {
    if (!USERNAME_PATTERN.test(username) || password.length > PASSWORD_MAX_LENGTH) {
      // Match the cost of a real lookup so malformed usernames are not distinguishable by timing.
      await hashPassword(password.slice(0, PASSWORD_MAX_LENGTH))
      throw new APIError('UNAUTHORIZED')
    }
    const result = await api.signInUsername({ body: { username, password, rememberMe: remember }, headers })
    // This limiter tracks password failures. Better Auth limits the separate code challenge.
    limiter.succeed(username)
    if ('twoFactorRedirect' in result && result.twoFactorRedirect) return { ok: false, error: 'two-factor' }
  } catch (error) {
    if (!rejectedCredentials(error)) throw error
    const after = limiter.fail(username, address)
    return after.paused
      ? { ok: false, error: 'paused', retryAfterMs: after.retryAfterMs }
      : { ok: false, error: 'invalid', remaining: after.remaining }
  } finally {
    limiter.finish(username, address)
  }
  return { ok: true }
}

// Serialises account creation within this process so racing requests cannot both pass the count and username checks.
let accountQueue: Promise<unknown> = Promise.resolve()

/**
 * `setup` creates the first account and only works while there are none.
 * `signup` creates further accounts, only once setup is done and while sign-up is enabled.
 */
export function createAccount(input: {
  mode: AccountMode
  username: string
  password: string
  headers: Headers
}): Promise<AccountResult> {
  const run = accountQueue.then(async (): Promise<AccountResult> => {
    const { mode, username, password, headers } = input
    const accounts = await countOperators()
    if (mode === 'setup' && accounts > 0) return { ok: false, error: 'exists' }
    if (mode === 'signup') {
      if (accounts === 0) return { ok: false, error: 'setup-required' }
      if (!signupEnabled()) return { ok: false, error: 'disabled' }
    }
    const error = await registerOperator(await getAuth(), username, password, headers)
    return error ? { ok: false, error } : { ok: true }
  })
  accountQueue = run.catch(() => undefined)
  return run
}
