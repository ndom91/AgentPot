import { useHydrated, useRouter } from '@tanstack/react-router'
import { type FormEvent, useRef, useState } from 'react'
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, USERNAME_RULE } from '../lib/credentials'
import type { AccountMode } from '../server/operator.server'
import { createAccount } from '../server/session'
import { AuthLayout, PasswordInput } from './AuthLayout'

const messages = {
  taken: 'That username is already taken.',
  disabled: 'Sign-up is turned off on this instance.',
  username: 'Use 3–30 letters, numbers, dots or underscores for the username.',
  password: `The password must be ${PASSWORD_MIN_LENGTH}–${PASSWORD_MAX_LENGTH} characters.`,
  unavailable: 'Could not create the account. Please try again.',
}

type Props = { mode: AccountMode }

// Both forms are taller than sign-in, so they start higher up the page.
const FORM_TOP = 0.13

const copy = {
  setup: {
    eyebrow: 'First run',
    title: 'Create the operator account',
    description:
      'This instance has no account yet. Every account can read every captured event, so pick a strong password.',
  },
  signup: {
    eyebrow: 'New account',
    title: 'Create an account',
    description: 'Every account on this instance can read every captured event, so pick a strong password.',
  },
}

export function AccountForm({ mode }: Props) {
  const text = copy[mode]
  const router = useRouter()
  const hydrated = useHydrated()
  const confirmRef = useRef<HTMLInputElement>(null)
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [confirmTouched, setConfirmTouched] = useState(false)
  const [error, setError] = useState<keyof typeof messages | null>(null)
  const [pending, setPending] = useState(false)

  const mismatch = confirmTouched && confirm !== password
  const long = password.length >= PASSWORD_MIN_LENGTH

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
      const result = await createAccount({
        data: { mode, username: String(form.get('username') ?? ''), password },
      })
      if (!result.ok) {
        if (result.error === 'exists') {
          await router.navigate({ to: '/login' })
          return
        }
        if (result.error === 'setup-required') {
          await router.navigate({ to: '/setup' })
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
    <AuthLayout top={FORM_TOP} label={text.title}>
      <header className="auth-heading">
        <p className="auth-eyebrow">{text.eyebrow}</p>
        <h1>{text.title}</h1>
        <p>{text.description}</p>
      </header>
      <form className="auth-form" method="post" onSubmit={submit}>
        {error && (
          <div className="auth-alert" role="alert">
            <p className="auth-alert-title">{messages[error]}</p>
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
            minLength={3}
            maxLength={30}
            pattern={USERNAME_RULE}
            title="3–30 letters, numbers, dots or underscores"
            aria-invalid={error === 'username' || undefined}
          />
        </div>
        <div className="auth-field-row">
          <label htmlFor="password">Password</label>
          <PasswordInput
            id="password"
            disabled={!hydrated}
            name="password"
            autoComplete="new-password"
            required
            minLength={PASSWORD_MIN_LENGTH}
            maxLength={PASSWORD_MAX_LENGTH}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            aria-describedby="password-hint"
            aria-invalid={error === 'password' || undefined}
          />
          <p className="auth-hint" id="password-hint">
            <span>At least {PASSWORD_MIN_LENGTH} characters. A passphrase works well.</span>
            <span className={long ? 'auth-count auth-count-met' : 'auth-count'}>
              <span className="sr-only">{password.length} of at least</span>
              <span aria-hidden="true">
                {password.length} / {PASSWORD_MIN_LENGTH}
              </span>
              <span className="sr-only"> {PASSWORD_MIN_LENGTH} characters</span>
            </span>
          </p>
        </div>
        <div className="auth-field-row">
          <label htmlFor="confirm-password">Confirm password</label>
          <PasswordInput
            id="confirm-password"
            disabled={!hydrated}
            name="confirm-password"
            inputRef={confirmRef}
            toggle={false}
            autoComplete="new-password"
            required
            maxLength={PASSWORD_MAX_LENGTH}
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
        <button className="auth-submit" type="submit" disabled={!hydrated || pending}>
          {pending ? 'Signing in…' : 'Create account and sign in'}
        </button>
      </form>
      <footer className="auth-footer">
        <dl className="auth-facts">
          <dt>Stored</dt>
          <dd>As an Argon2id hash in the console server’s SQLite database.</dd>
          <dt>Lost it?</dt>
          <dd>
            Run <code>pnpm agentpot reset-password</code> on this machine.
          </dd>
        </dl>
      </footer>
    </AuthLayout>
  )
}
