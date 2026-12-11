import { createServerFn } from '@tanstack/react-start'
import { version } from '../../package.json'

export type AuthState = {
  user: { id: string; name: string; username?: string | null } | null
  hasOperator: boolean
}

export const getAuthState = createServerFn({ method: 'GET' }).handler(async (): Promise<AuthState> => {
  const { getRequestHeaders } = await import('@tanstack/react-start/server')
  const { countOperators, getAuth } = await import('./auth')
  const session = await (await getAuth()).api.getSession({ headers: getRequestHeaders() })
  if (session) return { user: session.user, hasOperator: true }
  return { user: null, hasOperator: (await countOperators()) > 0 }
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

async function assertSameOrigin() {
  const { getRequestHeader, getRequestUrl } = await import('@tanstack/react-start/server')
  const origin = getRequestHeader('origin')
  const site = getRequestHeader('sec-fetch-site')
  const expected = new URL(getRequestUrl()).origin
  if (origin ? origin !== expected : site !== undefined && site !== 'same-origin') {
    throw new Error('Cross-origin request rejected')
  }
}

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
    const { getRequestHeaders, getRequestIP } = await import('@tanstack/react-start/server')
    const { signInOperator } = await import('./operator.server')
    return signInOperator({ ...data, address: getRequestIP() ?? 'unknown', headers: getRequestHeaders() })
  })

export const createOperator = createServerFn({ method: 'POST' })
  .validator((input: unknown) => {
    const data = (input ?? {}) as Record<string, unknown>
    return { username: text(data.username, 256), password: text(data.password, 1024) }
  })
  .handler(async ({ data }) => {
    await assertSameOrigin()
    const { getRequestHeaders, setResponseStatus } = await import('@tanstack/react-start/server')
    const { createOperatorAccount } = await import('./operator.server')
    const result = await createOperatorAccount({ ...data, headers: getRequestHeaders() })
    if (!result.ok) setResponseStatus(result.error === 'exists' ? 409 : 400)
    return result
  })
