import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'

const origin = 'http://localhost:3333'
let auth: Awaited<ReturnType<typeof import('./auth').getAuth>>
let cookie = ''

function request(path: string, body?: unknown, session?: string) {
  return new Request(`${origin}/api/auth${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      origin,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(session ? { cookie: session } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

beforeAll(async () => {
  process.env.BETTER_AUTH_SECRET = 'test-secret-with-more-than-thirty-two-characters'
  process.env.BETTER_AUTH_URL = origin
  process.env.AGENTPOT_AUTH_DB = join(mkdtempSync(join(tmpdir(), 'agentpot-auth-test-')), 'auth.sqlite')
  auth = await (await import('./auth')).getAuth()
})

describe('username authentication', () => {
  it('requires a username at registration', async () => {
    const response = await auth.handler(
      request('/sign-up/email', {
        name: 'Test',
        email: 'missing@example.com',
        password: 'a-valid-test-password',
      }),
    )
    expect(response.status).toBe(400)
  })

  it('registers a user and rejects duplicate accounts', async () => {
    const body = {
      name: 'Example',
      username: 'ExampleUser',
      email: 'example@example.com',
      password: 'a-valid-test-password',
    }
    const response = await auth.handler(request('/sign-up/email', body))
    expect(response.status).toBe(200)
    expect(response.headers.get('set-cookie')).toContain('HttpOnly')
    expect((await auth.handler(request('/sign-up/email', body))).ok).toBe(false)
  })

  it('signs in by username and rejects invalid passwords and email sign-in', async () => {
    const invalid = await auth.handler(
      request('/sign-in/username', { username: 'exampleuser', password: 'wrong-password' }),
    )
    expect(invalid.ok).toBe(false)
    const response = await auth.handler(
      request('/sign-in/username', {
        username: 'exampleuser',
        password: 'a-valid-test-password',
      }),
    )
    expect(response.status).toBe(200)
    cookie = response.headers.get('set-cookie')?.split(';')[0] ?? ''
    expect(cookie).toBeTruthy()
    const email = await auth.handler(
      request('/sign-in/email', {
        email: 'example@example.com',
        password: 'a-valid-test-password',
      }),
    )
    expect(email.ok).toBe(false)
  })

  it('returns a session for a signed-in user and revokes it on sign-out', async () => {
    expect(await auth.api.getSession({ headers: new Headers({ cookie }) })).not.toBeNull()
    const response = await auth.handler(request('/sign-out', {}, cookie))
    expect(response.status).toBe(200)
    expect(await auth.api.getSession({ headers: new Headers({ cookie }) })).toBeNull()
    expect(await auth.api.getSession({ headers: new Headers() })).toBeNull()
  })
})
