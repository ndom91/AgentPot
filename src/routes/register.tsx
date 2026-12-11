import { createFileRoute, Link, useRouter } from '@tanstack/react-router'
import { type FormEvent, useState } from 'react'
import { authClient } from '../lib/auth-client'

export const Route = createFileRoute('/register')({
  component: Register,
})

function Register() {
  const router = useRouter()
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const username = String(form.get('username') ?? '')
    setError('')
    setPending(true)
    try {
      const result = await authClient.signUp.email({
        name: username,
        username,
        email: String(form.get('email') ?? ''),
        password: String(form.get('password') ?? ''),
      })
      if (result.error) {
        setError(result.error.message || 'Could not create account.')
        return
      }
      await router.invalidate()
      await router.navigate({ to: '/' })
    } catch {
      setError('Could not create account. Please try again.')
    } finally {
      setPending(false)
    }
  }

  return (
    <main>
      <h1>Create an account</h1>
      <p>Registration is open. Anyone who registers can access captured events.</p>
      <form onSubmit={submit}>
        <p>
          <label htmlFor="username">Username</label>{' '}
          <input
            id="username"
            name="username"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            minLength={3}
            maxLength={30}
            required
          />
        </p>
        <p>
          <label htmlFor="email">Email</label>{' '}
          <input id="email" name="email" type="email" autoComplete="email" spellCheck={false} required />
        </p>
        <p>
          <label htmlFor="password">Password</label>{' '}
          <input
            id="password"
            name="password"
            type="password"
            autoComplete="new-password"
            minLength={8}
            maxLength={128}
            required
          />
        </p>
        {error && <p role="alert">{error}</p>}
        <button type="submit" disabled={pending}>
          {pending ? 'Creating account…' : 'Create account'}
        </button>
      </form>
      <p>
        <Link to="/login">Sign in</Link>
      </p>
    </main>
  )
}
