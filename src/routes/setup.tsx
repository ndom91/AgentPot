import { createFileRoute, redirect, useRouter } from '@tanstack/react-router'
import { type FormEvent, useRef, useState } from 'react'
import { AuthLayout, PasswordInput } from '../components/AuthLayout'
import { createOperator, getAuthState, getPublicInfo } from '../server/session'

const MIN_LENGTH = 12

export const Route = createFileRoute('/setup')({
  beforeLoad: async () => {
    const state = await getAuthState()
    if (state.hasOperator) throw redirect({ to: state.user ? '/' : '/login' })
  },
  loader: () => getPublicInfo(),
  head: () => ({ meta: [{ title: 'Create the operator account · AgentPot' }] }),
  component: Setup,
})

const messages = {
  username: 'Use 3–30 letters, numbers, dots or underscores for the username.',
  password: `The password must be ${MIN_LENGTH}–128 characters.`,
  unavailable: 'Could not create the account. Please try again.',
}

function Setup() {
  const info = Route.useLoaderData()
  const router = useRouter()
  const confirmRef = useRef<HTMLInputElement>(null)
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [confirmTouched, setConfirmTouched] = useState(false)
  const [error, setError] = useState<keyof typeof messages | null>(null)
  const [pending, setPending] = useState(false)

  const mismatch = confirmTouched && confirm !== password
  const long = password.length >= MIN_LENGTH

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (confirm !== password) {
      setConfirmTouched(true)
      confirmRef.current?.focus()
      return
    }
    const form = new FormData(event.currentTarget)
    setError(null)
    setPending(true)
    try {
      const result = await createOperator({ data: { username: String(form.get('username') ?? ''), password } })
      if (!result.ok) {
        if (result.error === 'exists') {
          await router.navigate({ to: '/login' })
          return
        }
        setError(result.error)
        return
      }
      await router.invalidate()
      await router.navigate({ to: '/' })
    } catch {
      setError('unavailable')
    } finally {
      setPending(false)
    }
  }

  return (
    <AuthLayout info={info} top={0.13} label="Create the operator account">
      <header className="auth-heading">
        <p className="auth-eyebrow">First run</p>
        <h1>Create the operator account</h1>
        <p>
          This instance has no account yet. There is one operator, and it can read every captured event, so pick a
          strong password.
        </p>
      </header>
      <form className="auth-form" onSubmit={submit}>
        {error && (
          <div className="auth-alert" role="alert">
            <p className="auth-alert-title">{messages[error]}</p>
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
            minLength={3}
            maxLength={30}
            pattern="[A-Za-z0-9_.]{3,30}"
            title="3–30 letters, numbers, dots or underscores"
            aria-invalid={error === 'username' || undefined}
          />
        </div>
        <div className="auth-field-row">
          <label htmlFor="password">Password</label>
          <PasswordInput
            id="password"
            name="password"
            autoComplete="new-password"
            required
            minLength={MIN_LENGTH}
            maxLength={128}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            aria-describedby="password-hint"
            aria-invalid={error === 'password' || undefined}
          />
          <p className="auth-hint" id="password-hint">
            <span>At least {MIN_LENGTH} characters. A passphrase works well.</span>
            <span className={long ? 'auth-count auth-count-met' : 'auth-count'}>
              <span className="sr-only">{password.length} of at least</span>
              <span aria-hidden="true">
                {password.length} / {MIN_LENGTH}
              </span>
              <span className="sr-only"> {MIN_LENGTH} characters</span>
            </span>
          </p>
        </div>
        <div className="auth-field-row">
          <label htmlFor="confirm-password">Confirm password</label>
          <PasswordInput
            id="confirm-password"
            name="confirm-password"
            inputRef={confirmRef}
            toggle={false}
            autoComplete="new-password"
            required
            maxLength={128}
            value={confirm}
            onChange={(event) => setConfirm(event.target.value)}
            onBlur={() => confirm && setConfirmTouched(true)}
            aria-invalid={mismatch || undefined}
            aria-describedby={mismatch ? 'confirm-error' : undefined}
          />
          {mismatch && (
            <p className="auth-field-error" id="confirm-error">
              Passwords don't match.
            </p>
          )}
        </div>
        <button className="auth-submit" type="submit" disabled={pending}>
          {pending ? 'Signing in…' : 'Create account and sign in'}
        </button>
      </form>
      <footer className="auth-footer">
        <dl className="auth-facts">
          <dt>Stored</dt>
          <dd>As an Argon2id hash in the local SQLite database. The password never leaves this machine.</dd>
          <dt>Lost it?</dt>
          <dd>
            Run <code>pnpm agentpot reset-password</code> on this machine.
          </dd>
        </dl>
      </footer>
    </AuthLayout>
  )
}
