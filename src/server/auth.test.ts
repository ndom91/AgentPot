import { spawnSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { symmetricDecrypt } from 'better-auth/crypto'
import { beforeAll, describe, expect, it } from 'vitest'
import { resetPassword, UserError } from '../cli/users.ts'
import { IP_BAN_MS, PAUSE_MS } from './sign-in-limit'
import { signupEnabled } from './signup'

const origin = 'http://localhost:3333'
const password = 'correct horse battery staple'
let databasePath = ''
let auth: Awaited<ReturnType<typeof import('./auth').getAuth>>
let operator: typeof import('./operator.server')

function request(path: string, body?: unknown, cookie?: string) {
  return new Request(`${origin}/api/auth${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      origin,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(cookie ? { cookie } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

function signIn(username: string, secret: string, address = '127.0.0.1') {
  return operator.signInOperator({ username, password: secret, remember: true, address, headers: new Headers() })
}

beforeAll(async () => {
  process.env.BETTER_AUTH_SECRET = 'test-secret-with-more-than-thirty-two-characters'
  process.env.BETTER_AUTH_URL = origin
  databasePath = join(mkdtempSync(join(tmpdir(), 'agentpot-auth-test-')), 'auth.sqlite')
  process.env.AGENTPOT_AUTH_DB = databasePath
  auth = await (await import('./auth')).getAuth()
  operator = await import('./operator.server')
})

function signUp(username: string, secret = password) {
  return operator.createAccount({ mode: 'signup', username, password: secret, headers: new Headers() })
}

describe('operator setup', () => {
  it('refuses sign-up before the first account exists', async () => {
    await expect(signUp('early')).resolves.toEqual({ ok: false, error: 'setup-required' })
  })

  it('rejects passwords shorter than 12 characters', async () => {
    const result = await operator.createAccount({
      mode: 'setup',
      username: 'operator',
      password: 'elevenchars',
      headers: new Headers(),
    })
    expect(result).toEqual({ ok: false, error: 'password' })
  })

  it('creates exactly one account when two setup requests race', async () => {
    const attempt = (username: string) =>
      operator.createAccount({ mode: 'setup', username, password, headers: new Headers() })
    const results = await Promise.all([attempt('operator'), attempt('intruder')])
    expect(results.filter((result) => result.ok)).toHaveLength(1)
    expect(results).toContainEqual({ ok: false, error: 'exists' })
    expect(await (await import('./auth')).countOperators()).toBe(1)
  })

  it('stays closed once an account exists', async () => {
    const result = await operator.createAccount({ mode: 'setup', username: 'second', password, headers: new Headers() })
    expect(result).toEqual({ ok: false, error: 'exists' })
  })

  it('does not expose the public sign-up or sign-in endpoints', async () => {
    const body = { name: 'x', username: 'someone', email: 'someone@example.com', password }
    expect((await auth.handler(request('/sign-up/email', body))).status).toBe(404)
    expect((await auth.handler(request('/sign-in/username', { username: 'operator', password }))).status).toBe(404)
  })

  it('rate limits the Better Auth HTTP handler even if the caller changes forwarding headers', async () => {
    for (let i = 0; i <= 60; i++) {
      const req = request('/get-session')
      req.headers.set('x-forwarded-for', `192.0.2.${i}`)
      req.headers.set('x-real-ip', `192.0.2.${i}`)
      const res = await auth.handler(req)
      expect(res.status).toBe(i < 60 ? 200 : 429)
    }
  })
})

describe('sign-up', () => {
  it('creates further accounts that can sign in', async () => {
    await expect(signUp('analyst')).resolves.toEqual({ ok: true })
    await expect(signIn('analyst', password, '10.4.0.1')).resolves.toEqual({ ok: true })
  })

  it('rejects a username that is already taken, ignoring case', async () => {
    await expect(signUp('Analyst')).resolves.toEqual({ ok: false, error: 'taken' })
  })

  it('applies the password minimum', async () => {
    await expect(signUp('shorty', 'elevenchars')).resolves.toEqual({ ok: false, error: 'password' })
  })

  it.each(['off', 'false', '0', 'disabled', ' OFF '])('is turned off by AGENTPOT_SIGNUP=%j', async (value) => {
    process.env.AGENTPOT_SIGNUP = value
    try {
      expect(signupEnabled()).toBe(false)
      await expect(signUp('blocked')).resolves.toEqual({ ok: false, error: 'disabled' })
    } finally {
      delete process.env.AGENTPOT_SIGNUP
    }
  })
})

describe('operator sign-in', () => {
  it('signs in with the right password', async () => {
    await expect(signIn('operator', password)).resolves.toEqual({ ok: true })
  })

  it('gives the same answer for an unknown username and a wrong password', async () => {
    const unknown = await signIn('nobody-here', 'wrong-password-123', '10.0.0.1')
    const wrong = await signIn('operator', 'wrong-password-123', '10.0.0.2')
    expect(unknown).toEqual({ ok: false, error: 'invalid', remaining: 4 })
    expect(wrong).toEqual(unknown)
  })

  it('pauses sign-in after five failures for a username, even with the right password', async () => {
    auth.limiter.succeed('operator')
    const results = []
    for (let i = 0; i < 5; i += 1) results.push(await signIn('operator', 'wrong-password-123', `10.1.0.${i}`))
    expect(results.slice(0, 4).map((result) => !result.ok && result.error === 'invalid' && result.remaining)).toEqual([
      4, 3, 2, 1,
    ])
    expect(results[4]).toMatchObject({ ok: false, error: 'paused' })
    const paused = await signIn('operator', password, '10.1.0.9')
    expect(paused).toMatchObject({ ok: false, error: 'paused' })
    expect(!paused.ok && paused.error === 'paused' && paused.retryAfterMs).toBeLessThanOrEqual(PAUSE_MS)
    auth.limiter.succeed('operator')
  })

  it('bans sign-in for an hour across usernames but allows other peers', async () => {
    let last: Awaited<ReturnType<typeof signIn>> | undefined
    for (let i = 0; i < 10; i += 1) last = await signIn(`guess${i}`, 'wrong-password-123', '10.2.0.1')
    expect(last).toEqual({ ok: false, error: 'paused', retryAfterMs: IP_BAN_MS })
    expect(await signIn('operator', password, '10.2.0.1')).toMatchObject({ ok: false, error: 'paused' })
    expect(await signIn('operator', password, '10.2.0.2')).toEqual({ ok: true })
  })

  it('sets an httpOnly, SameSite=Strict session cookie that lasts 7 days only when remembered', async () => {
    const remembered = await auth.api.signInUsername({
      body: { username: 'operator', password, rememberMe: true },
      returnHeaders: true,
    })
    const cookie = remembered.headers.get('set-cookie') ?? ''
    expect(cookie).toMatch(/better-auth\.session_token=[^;]+;/)
    expect(cookie).toContain('HttpOnly')
    expect(cookie).toContain('SameSite=Strict')
    expect(cookie).toContain('Path=/')
    expect(cookie).toContain(`Max-Age=${7 * 24 * 60 * 60}`)

    const forgotten = await auth.api.signInUsername({
      body: { username: 'operator', password, rememberMe: false },
      returnHeaders: true,
    })
    const sessionCookie = (forgotten.headers.get('set-cookie') ?? '')
      .split(/,(?=\s*[\w.-]+=)/)
      .find((part) => part.includes('session_token='))
    expect(sessionCookie).toBeDefined()
    expect(sessionCookie).not.toContain('Max-Age')
    expect(remembered.response.token).not.toBe(forgotten.response.token)
  })
})

describe('operator authentication methods', () => {
  it('requires a verified second factor after password sign-in and consumes recovery codes once', async () => {
    const body = { username: 'analyst', password }
    const login = await auth.api.signInUsername({ body, returnHeaders: true })
    const headers = new Headers({ cookie: login.headers.get('set-cookie')?.split(';')[0] ?? '' })
    const setup = await auth.api.enableTwoFactor({ headers, body: { password } })
    if (setup.method !== 'totp') throw new Error('Expected TOTP enrollment')
    const context = await auth.$context
    const record = await context.adapter.findOne<{ secret: string }>({
      model: 'twoFactor',
      where: [{ field: 'userId', value: login.response.user.id }],
    })
    if (!record) throw new Error('Expected pending authenticator')
    const secret = await symmetricDecrypt({ key: context.secret, data: record.secret })
    const { code } = await auth.api.generateTOTP({ body: { secret } })
    await auth.api.verifyTOTP({ headers, body: { code } })
    expect(await signIn('analyst', password, '10.5.0.1')).toEqual({ ok: false, error: 'two-factor' })

    async function challenge() {
      const result = await auth.api.signInUsername({ body, returnHeaders: true })
      expect(result.response).toMatchObject({ twoFactorRedirect: true })
      const cookie = result.headers
        .getSetCookie()
        .map((c) => c.split(';')[0])
        .join('; ')
      const headers = new Headers({ cookie })
      expect(await auth.api.getSession({ headers })).toBeNull()
      return headers
    }
    const recovery = { code: setup.backupCodes[0] }
    const session = await auth.api.verifyBackupCode({ headers: await challenge(), body: recovery })
    expect(session.user.id).toBe(login.response.user.id)
    await expect(auth.api.verifyBackupCode({ headers: await challenge(), body: recovery })).rejects.toMatchObject({
      body: { code: 'INVALID_BACKUP_CODE' },
    })
  })

  it('binds passkey authentication to the console and requires device verification', async () => {
    const response = await auth.handler(request('/passkey/generate-authenticate-options'))
    expect(await response.json()).toMatchObject({ rpId: 'localhost', userVerification: 'required' })
    expect((await auth.handler(request('/passkey/generate-register-options'))).status).toBe(401)
  })
})

describe('operator CLI', () => {
  function cli(args: string[], input = '') {
    return spawnSync(process.execPath, ['src/cli/agentpot.ts', ...args], {
      env: { ...process.env, AGENTPOT_AUTH_DB: databasePath, AGENTPOT_SIGNUP: 'off' },
      encoding: 'utf8',
      input,
    })
  }

  it('creates a usable operator with web signup closed, without signing in or printing credentials', async () => {
    const { adapter } = await auth.$context
    const sessions = await adapter.count({ model: 'session' })
    const created = cli(['create-user'], `CliUser\n${password}\n${password}\n`)
    expect(created.status, created.stderr).toBe(0)
    expect(created.stdout + created.stderr).not.toContain(password)
    expect(await adapter.count({ model: 'session' })).toBe(sessions)
    const list = cli(['list-users'])
    expect(list.status, list.stderr).toBe(0)
    expect(list.stdout.split('\n')).toContain('cliuser')
    expect(list.stdout).not.toContain('@operator.invalid')
    const duplicate = cli(['create-user', '--username', 'CLIUSER'], `${password}\n${password}\n`)
    expect(duplicate.status).toBe(1)
    expect(duplicate.stderr).toContain('already taken')
    expect(await signIn('cliuser', password)).toEqual({ ok: true })
  })

  it('rejects mismatched confirmation before writing an account', () => {
    const result = cli(['create-user', '--username', 'mismatch'], `${password}\nwrong\n`)
    expect(result.status).toBe(1)
    expect(result.stderr).toContain("Passwords don't match")
    expect(cli(['list-users']).stdout).not.toContain('mismatch')
  })

  it('sets a new password and signs out every session', async () => {
    const session = await auth.api.signInUsername({ body: { username: 'operator', password }, returnHeaders: true })
    const cookie = session.headers.get('set-cookie')?.split(';')[0] ?? ''
    expect(await auth.api.getSession({ headers: new Headers({ cookie }) })).not.toBeNull()

    const newPassword = 'a brand new operator passphrase'
    await expect(resetPassword({ databasePath, password: newPassword, username: 'operator' })).resolves.toBe('operator')

    expect(await auth.api.getSession({ headers: new Headers({ cookie }) })).toBeNull()
    auth.limiter.succeed('operator')
    expect(await signIn('operator', password, '10.3.0.1')).toMatchObject({ ok: false, error: 'invalid' })
    expect(await signIn('operator', newPassword, '10.3.0.1')).toEqual({ ok: true })
  })

  it('refuses short passwords and unknown usernames', async () => {
    await expect(resetPassword({ databasePath, password: 'too-short' })).rejects.toThrow(UserError)
    await expect(resetPassword({ databasePath, password: 'long enough passphrase' })).rejects.toThrow('--username')
    await expect(
      resetPassword({ databasePath, password: 'long enough passphrase', username: 'ghost' }),
    ).rejects.toThrow('No account named')
  })
})
