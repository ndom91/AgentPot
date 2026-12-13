import { createFileRoute, Link, redirect, useHydrated, useRouter } from '@tanstack/react-router'
import { type FormEvent, useEffect, useRef, useState } from 'react'
import { AuthLayout, PasswordInput } from '../components/AuthLayout'
import { Checkbox } from '../components/Checkbox'
import { authClient, usePasskeySupport } from '../lib/auth-client'
import { PASSWORD_MAX_LENGTH } from '../lib/credentials'
import { safeNextPath } from '../lib/next-path'
import { getAuthState, signIn } from '../server/session'

type LoginSearch = { next?: string }

export const Route = createFileRoute('/login')({
  validateSearch: (search: Record<string, unknown>): LoginSearch => ({ next: safeNextPath(search.next) }),
  beforeLoad: async ({ search }) => {
    const state = await getAuthState()
    if (state.signedIn) throw redirect({ href: search.next ?? '/' })
    if (!state.hasOperator) throw redirect({ to: '/setup' })
    return { signupEnabled: state.signupEnabled }
  },
  head: () => ({ meta: [{ title: 'Sign in · AgentPot' }] }),
  component: Login,
})

type Failure = { kind: 'invalid'; remaining: number } | { kind: 'paused'; until: number } | { kind: 'unavailable' }

function plural(count: number, word: string) {
  return `${count} ${word}${count === 1 ? '' : 's'}`
}

function Login() {
  const { next } = Route.useSearch()
  const { signupEnabled } = Route.useRouteContext()
  const router = useRouter()
  const hydrated = useHydrated()
  const passkeys = usePasskeySupport()
  const [challenge, setChallenge] = useState<'totp' | 'backup' | null>(null)
  const [message, setMessage] = useState('')
  const password = useRef<HTMLInputElement>(null)
  const [passwordValue, setPasswordValue] = useState('')
  const [failure, setFailure] = useState<Failure | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [pending, setPending] = useState(false)
  const [now, setNow] = useState(() => Date.now())

  const pausedUntil = failure?.kind === 'paused' ? failure.until : 0
  const paused = pausedUntil > now

  useEffect(() => {
    if (!pausedUntil) return
    const timer = window.setInterval(() => {
      const current = Date.now()
      setNow(current)
      if (current >= pausedUntil) setFailure(null)
    }, 1000)
    return () => window.clearInterval(timer)
  }, [pausedUntil])

  useEffect(() => {
    if (attempt > 0) password.current?.focus()
  }, [attempt])

  async function complete() {
    router.options.context.queryClient.clear()
    await router.invalidate()
    router.history.push(next ?? '/')
  }

  async function verify(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault()
    if (pending) return
    const code = event ? String(new FormData(event.currentTarget).get('code')).trim() : ''
    setPending(true)
    setMessage('')
    setFailure(null)
    try {
      const result =
        challenge === 'totp'
          ? await authClient.twoFactor.verifyTotp({ code })
          : challenge === 'backup'
            ? await authClient.twoFactor.verifyBackupCode({ code })
            : await authClient.signIn.passkey()
      if (result.error || !result.data) {
        setMessage(
          result.error?.status === 429
            ? 'Too many attempts. Wait and try again.'
            : challenge
              ? 'Code invalid or expired. Try again or restart sign-in.'
              : 'Passkey sign-in was cancelled or failed. Try again or use your password.',
        )
        return
      }
      await complete()
    } catch {
      setMessage('Could not sign in. Please try again.')
    } finally {
      setPending(false)
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (paused || pending) return
    setMessage('')
    const form = new FormData(event.currentTarget)
    setPending(true)
    try {
      const result = await signIn({
        data: {
          username: String(form.get('username') ?? ''),
          password: passwordValue,
          remember: form.get('remember') === 'on',
        },
      })
      if (result.ok) return await complete()
      setPasswordValue('')
      if (result.error === 'two-factor') {
        setFailure(null)
        setChallenge('totp')
        return
      }
      setNow(Date.now())
      setFailure(
        result.error === 'paused'
          ? { kind: 'paused', until: Date.now() + result.retryAfterMs }
          : { kind: 'invalid', remaining: result.remaining },
      )
    } catch {
      setFailure({ kind: 'unavailable' })
    } finally {
      setAttempt((value) => value + 1)
      setPending(false)
    }
  }

  const invalid = failure?.kind === 'invalid'
  if (challenge) {
    const backup = challenge === 'backup'
    return (
      <AuthLayout top={0.22} label="Two-factor authentication">
        <header className="auth-heading">
          <h1>Two-factor authentication</h1>
          <p>
            {backup
              ? 'Enter one of your unused recovery codes.'
              : 'Enter the six-digit code from your authenticator app.'}
          </p>
        </header>
        <form className="auth-form" method="post" onSubmit={verify}>
          {message && (
            <p className="auth-alert" role="alert">
              {message}
            </p>
          )}
          <div className="auth-field-row">
            <label htmlFor="code">{backup ? 'Recovery code' : 'Authenticator code'}</label>
            <input
              key={challenge}
              className="auth-input"
              id="code"
              name="code"
              required
              autoComplete="one-time-code"
              inputMode={backup ? 'text' : 'numeric'}
              pattern={backup ? undefined : '[0-9]{6}'}
              maxLength={backup ? 64 : 6}
            />
          </div>
          <button type="submit" className="auth-submit" disabled={pending}>
            {pending ? 'Verifying…' : 'Verify'}
          </button>
          <button
            type="button"
            className="button button-secondary"
            disabled={pending}
            onClick={() => {
              setMessage('')
              setChallenge(backup ? 'totp' : 'backup')
            }}
          >
            {backup ? 'Use authenticator app' : 'Use a recovery code'}
          </button>
          <button
            type="button"
            className="button button-ghost"
            disabled={pending}
            onClick={() => {
              setMessage('')
              setChallenge(null)
            }}
          >
            Back to sign in
          </button>
        </form>
      </AuthLayout>
    )
  }

  return (
    <AuthLayout top={0.22} label="Sign in">
      <header className="auth-heading">
        <h1>Sign in</h1>
        <p>Operator console for this AgentPot instance.</p>
      </header>
      <form className="auth-form" method="post" onSubmit={submit}>
        {message && (
          <p className="auth-alert" role="alert">
            {message}
          </p>
        )}
        {failure && (
          <div className="auth-alert" role="alert">
            {failure.kind === 'invalid' && (
              <>
                <p className="auth-alert-title">Username or password is incorrect.</p>
                {Number.isFinite(failure.remaining) && (
                  <p>{plural(failure.remaining, 'more attempt')} before sign-in pauses.</p>
                )}
              </>
            )}
            {failure.kind === 'paused' && (
              <>
                <p className="auth-alert-title">Sign-in is paused.</p>
                <p>
                  Try again in{' '}
                  {failure.until - now < 60_000
                    ? plural(Math.max(1, Math.ceil((failure.until - now) / 1000)), 'second')
                    : plural(Math.ceil((failure.until - now) / 60_000), 'minute')}
                  .
                </p>
              </>
            )}
            {failure.kind === 'unavailable' && <p className="auth-alert-title">Could not sign in. Please try again.</p>}
          </div>
        )}
        <div className="auth-field-row">
          <label htmlFor="username">Username</label>
          <input
            id="username"
            disabled={!hydrated}
            name="username"
            className="auth-input"
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            required
            maxLength={30}
          />
        </div>
        <div className="auth-field-row">
          <label htmlFor="password">Password</label>
          <PasswordInput
            id="password"
            disabled={!hydrated}
            name="password"
            inputRef={password}
            autoComplete="current-password"
            required
            maxLength={PASSWORD_MAX_LENGTH}
            value={passwordValue}
            onChange={(event) => {
              setPasswordValue(event.target.value)
              if (invalid) setFailure(null)
            }}
            aria-invalid={invalid || undefined}
          />
        </div>
        <label className="auth-check">
          <Checkbox name="remember" defaultChecked />
          <span>
            Keep me signed in<span className="auth-wide-only"> on this device</span> for 7 days
          </span>
        </label>
        <button className="auth-submit" type="submit" disabled={!hydrated || pending || paused}>
          {pending ? 'Signing in…' : 'Sign in'}
        </button>
        {passkeys && (
          <button
            className="button button-secondary"
            type="button"
            disabled={pending || paused}
            onClick={() => void verify()}
          >
            Sign in with a passkey
          </button>
        )}
      </form>
      {signupEnabled && (
        <p className="auth-alt">
          Need an account? <Link to="/signup">Create one</Link>
        </p>
      )}
    </AuthLayout>
  )
}
