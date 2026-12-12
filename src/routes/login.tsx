import { createFileRoute, Link, redirect, useRouter } from '@tanstack/react-router'
import { type FormEvent, useEffect, useRef, useState } from 'react'
import { AuthLayout, PasswordInput } from '../components/AuthLayout'
import { PASSWORD_MAX_LENGTH } from '../lib/credentials'
import { safeNextPath } from '../lib/next-path'
import { getAuthState, getPublicInfo, signIn } from '../server/session'

type LoginSearch = { next?: string }

export const Route = createFileRoute('/login')({
  validateSearch: (search: Record<string, unknown>): LoginSearch => ({ next: safeNextPath(search.next) }),
  beforeLoad: async ({ search }) => {
    const state = await getAuthState()
    if (state.user) throw redirect({ href: search.next ?? '/' })
    if (!state.hasOperator) throw redirect({ to: '/setup' })
    return { signupEnabled: state.signupEnabled }
  },
  loader: () => getPublicInfo(),
  head: () => ({ meta: [{ title: 'Sign in · AgentPot' }] }),
  component: Login,
})

type Failure = { kind: 'invalid'; remaining: number } | { kind: 'paused'; until: number } | { kind: 'unavailable' }

function plural(count: number, word: string) {
  return `${count} ${word}${count === 1 ? '' : 's'}`
}

function Login() {
  const info = Route.useLoaderData()
  const { next } = Route.useSearch()
  const { signupEnabled } = Route.useRouteContext()
  const router = useRouter()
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

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (paused) return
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
      if (result.ok) {
        router.options.context.queryClient.clear()
        await router.invalidate()
        router.history.push(next ?? '/')
        return
      }
      setPasswordValue('')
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

  return (
    <AuthLayout info={info} top={0.22} label="Sign in">
      <header className="auth-heading">
        <h1>Sign in</h1>
        <p>Operator console for this AgentPot instance.</p>
      </header>
      <form className="auth-form" onSubmit={submit}>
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
          <input type="checkbox" name="remember" defaultChecked />
          <span>
            Keep me signed in<span className="auth-wide-only"> on this device</span> for 7 days
          </span>
        </label>
        <button className="auth-submit" type="submit" disabled={pending || paused}>
          {pending ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
      {signupEnabled && (
        <p className="auth-alt">
          Need an account? <Link to="/signup">Create one</Link>
        </p>
      )}
      <footer className="auth-footer">
        <p className="auth-wide-only">
          Forgot the password? Reset it on the machine running AgentPot:
          <br />
          <code>pnpm agentpot reset-password</code>
        </p>
        <p className="auth-phone-only">
          Forgot the password? Run <code>pnpm agentpot reset-password</code> on the host.
        </p>
      </footer>
    </AuthLayout>
  )
}
