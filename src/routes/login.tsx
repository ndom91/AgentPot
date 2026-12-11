import { createFileRoute, Link, useRouter } from '@tanstack/react-router'
import { type FormEvent, useState } from 'react'
import { authClient } from '../lib/auth-client'

export const Route = createFileRoute('/login')({
  component: Login,
})

function Login() {
  const router = useRouter()
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setError('')
    setPending(true)
    try {
      const result = await authClient.signIn.username({
        username: String(form.get('username') ?? ''),
        password: String(form.get('password') ?? ''),
      })
      if (result.error) {
        setError(result.error.message || 'Could not sign in.')
        return
      }
      await router.invalidate()
      await router.navigate({ to: '/' })
    } catch {
      setError('Could not sign in. Please try again.')
    } finally {
      setPending(false)
    }
  }

  return (
    <main>
      <h1>Sign in</h1>
      <form onSubmit={submit}>
        <p>
          <label htmlFor="username">Username</label>{' '}
          <input
            id="username"
            name="username"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            required
          />
        </p>
        <p>
          <label htmlFor="password">Password</label>{' '}
          <input id="password" name="password" type="password" autoComplete="current-password" required />
        </p>
        {error && <p role="alert">{error}</p>}
        <button type="submit" disabled={pending}>
          {pending ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
      <p>
        <Link to="/register">Create an account</Link>
      </p>
    </main>
  )
}
