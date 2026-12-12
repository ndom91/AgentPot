import { createServerFn } from '@tanstack/react-start'
import { version } from '../../package.json'

export type AuthState = {
  user: { id: string; name: string; username?: string | null } | null
  hasOperator: boolean
  signupEnabled: boolean
}

export const getAuthState = createServerFn({ method: 'GET' }).handler(async (): Promise<AuthState> => {
  const { readAuthState } = await import('./auth-guard.server')
  return readAuthState()
})

function isLoopback(host: string) {
  return host === 'localhost' || host === '::1' || host === '[::1]' || /^127(\.\d{1,3}){3}$/.test(host)
}

/** The only facts shown before sign-in: the operator bind address (set by run.mjs) and the app version. */
export const getPublicInfo = createServerFn({ method: 'GET' }).handler(async () => {
  const listener = process.env.AGENTPOT_OPERATOR_ADDRESS || null
  const host = listener?.replace(/:\d+$/, '') ?? ''
  return { listener, loopback: listener ? isLoopback(host) : false, version }
})

export async function assertSameOrigin() {
  const { getRequestHeader, getRequestUrl } = await import('@tanstack/react-start/server')
  const origin = getRequestHeader('origin')
  const site = getRequestHeader('sec-fetch-site')
  const { consoleOrigin } = await import('./deployment')
  const expected = consoleOrigin() ?? new URL(getRequestUrl()).origin
  if (origin ? origin !== expected : site !== undefined && site !== 'same-origin') {
    throw new Error('Cross-origin request rejected')
  }
}

const ACCOUNT_ERROR_STATUS = {
  exists: 409,
  'setup-required': 409,
  taken: 409,
  disabled: 403,
  username: 400,
  password: 400,
} as const

function text(value: unknown, max: number) {
  return typeof value === 'string' ? value.slice(0, max) : ''
}

export const signIn = createServerFn({ method: 'POST' })
  .validator((input: unknown) => {
    const data = (input ?? {}) as Record<string, unknown>
    return { username: text(data.username, 256), password: text(data.password, 1024), remember: data.remember === true }
  })
  .handler(async ({ data }) => {
    await assertSameOrigin()
    const { getRequestHeaders, getRequestIP, setResponseHeader, setResponseStatus } = await import(
      '@tanstack/react-start/server'
    )
    const { signInOperator } = await import('./operator.server')
    const { clientAddress, consoleOrigin } = await import('./deployment')
    const headers = getRequestHeaders()
    const address = consoleOrigin() ? clientAddress(headers.get('x-real-ip') ?? undefined) : getRequestIP()
    const result = await signInOperator({ ...data, address: address ?? 'unknown', headers })
    if (!result.ok && result.error === 'paused') {
      setResponseStatus(429)
      setResponseHeader('Retry-After', String(Math.ceil(result.retryAfterMs / 1000)))
    }
    return result
  })

export const createAccount = createServerFn({ method: 'POST' })
  .validator((input: unknown) => {
    const data = (input ?? {}) as Record<string, unknown>
    return {
      mode: data.mode === 'signup' ? ('signup' as const) : ('setup' as const),
      username: text(data.username, 256),
      password: text(data.password, 1024),
    }
  })
  .handler(async ({ data }) => {
    await assertSameOrigin()
    const { getRequestHeaders, setResponseStatus } = await import('@tanstack/react-start/server')
    const operator = await import('./operator.server')
    const result = await operator.createAccount({ ...data, headers: getRequestHeaders() })
    if (!result.ok) {
      setResponseStatus(ACCOUNT_ERROR_STATUS[result.error])
    }
    return result
  })
