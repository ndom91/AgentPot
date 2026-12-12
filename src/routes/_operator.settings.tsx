import { createFileRoute } from '@tanstack/react-router'
import { QRCodeSVG } from 'qrcode.react'
import { type FormEvent, useState } from 'react'
import { authClient, usePasskeySupport } from '../lib/auth-client'
import '../security.css'

export const Route = createFileRoute('/_operator/settings')({
  head: () => ({ meta: [{ title: 'Settings · AgentPot' }] }),
  component: Settings,
})

function Settings() {
  const session = authClient.useSession()
  return (
    <div className="security">
      <header className="toolbar">
        <h1>Settings</h1>
        {session.data?.user.username}
      </header>
      {session.data ? (
        <>
          <Authenticator key={session.data.user.id} enabled={!!session.data.user.twoFactorEnabled} />
          <Passkeys />
        </>
      ) : (
        <p role="status">{session.isPending ? 'Loading account…' : 'Could not load your account. Sign in again.'}</p>
      )}
    </div>
  )
}

type Action = 'enable' | 'disable' | 'replace'

const labels = {
  enable: 'Set up authenticator',
  disable: 'Disable two-factor authentication',
  replace: 'Replace recovery codes',
}

function Authenticator({ enabled }: { enabled: boolean }) {
  const [action, setAction] = useState<Action | null>(null)
  const [uri, setUri] = useState('')
  const [codes, setCodes] = useState<string[]>([])
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')

  function reset() {
    setAction(null)
    setUri('')
    setCodes([])
    setError('')
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    const form = new FormData(event.currentTarget)
    const password = String(form.get('password') ?? '')
    setError('')
    setPending(true)
    try {
      if (uri) {
        const result = await authClient.twoFactor.verifyTotp({ code: String(form.get('code')) })
        if (result.error) throw result.error
        setUri('')
        setAction(null)
      } else if (action === 'enable') {
        const result = await authClient.twoFactor.enable({ password })
        if (result.error) throw result.error
        if (result.data.method !== 'totp') throw new Error('Missing setup details')
        setUri(result.data.totpURI)
        setCodes(result.data.backupCodes)
      } else if (action === 'replace') {
        const result = await authClient.twoFactor.generateBackupCodes({ password })
        if (result.error) throw result.error
        setCodes(result.data.backupCodes)
        setAction(null)
      } else if (action === 'disable') {
        const result = await authClient.twoFactor.disable({ password })
        if (result.error) throw result.error
        reset()
      }
    } catch (reason) {
      setError(
        reason && typeof reason === 'object' && 'status' in reason && reason.status === 429
          ? 'Too many attempts. Wait a moment and try again.'
          : uri
            ? 'Could not verify the code. Try the next code from your app.'
            : 'Could not update security settings. Check your password and try again.',
      )
    } finally {
      setPending(false)
    }
  }

  return (
    <section>
      <h2>
        Two-factor authentication <span>{enabled ? 'On' : 'Off'}</span>
      </h2>
      <p>Require a six-digit code from your authenticator app after signing in with a password.</p>
      {action ? (
        <form method="post" onSubmit={submit}>
          {uri ? (
            <>
              <p>Scan this QR code in your authenticator app, then enter the code it shows.</p>
              <QRCodeSVG value={uri} size={192} marginSize={4} title="Authenticator setup QR code" />
              <details>
                <summary>Enter a setup key manually</summary>
                <code>{new URL(uri).searchParams.get('secret')}</code>
              </details>
              <label>
                Authenticator code
                <input
                  name="code"
                  autoComplete="one-time-code"
                  inputMode="numeric"
                  pattern="[0-9]{6}"
                  maxLength={6}
                  required
                />
              </label>
            </>
          ) : (
            <>
              {action === 'replace' && <p>All previous recovery codes will stop working.</p>}
              <label>
                Current password
                <input name="password" type="password" autoComplete="current-password" required />
              </label>
            </>
          )}
          {error && <p role="alert">{error}</p>}
          <div className="security-actions">
            <button type="submit" className="button button-secondary" disabled={pending}>
              {uri ? 'Verify and enable' : labels[action]}
            </button>
            <button type="button" className="button button-ghost" onClick={reset} disabled={pending}>
              Cancel
            </button>
          </div>
        </form>
      ) : codes.length ? (
        <div>
          <h3>Save your recovery codes</h3>
          <p>
            Store these in a safe place. Each code works once in place of your authenticator. You won’t see them again.
          </p>
          <pre>{codes.join('\n')}</pre>
          <button type="button" className="button button-secondary" onClick={reset}>
            I’ve saved my codes
          </button>
        </div>
      ) : (
        <div className="security-actions">
          {enabled && (
            <button type="button" className="button button-secondary" onClick={() => setAction('replace')}>
              {labels.replace}
            </button>
          )}
          <button
            type="button"
            className="button button-secondary"
            onClick={() => setAction(enabled ? 'disable' : 'enable')}
          >
            {enabled ? labels.disable : labels.enable}
          </button>
        </div>
      )}
    </section>
  )
}

function Passkeys() {
  const supported = usePasskeySupport()
  const keys = authClient.useListPasskeys()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [remove, setRemove] = useState('')

  async function update(event?: FormEvent<HTMLFormElement>) {
    event?.preventDefault()
    if (pending) return
    const form = event?.currentTarget
    setPending(true)
    setError('')
    try {
      const result = form
        ? await authClient.passkey.addPasskey({ name: String(new FormData(form).get('name')).trim() })
        : await authClient.passkey.deletePasskey({ id: remove })
      if (result.error || !result.data) throw new Error('Passkey change failed')
      form?.reset()
      setRemove('')
    } catch {
      setError(
        form
          ? 'Passkey setup was cancelled or failed. Sign out and back in if your session is older than ten minutes.'
          : 'Could not remove the passkey. Sign in again and retry.',
      )
    } finally {
      setPending(false)
    }
  }
  return (
    <section>
      <h2>Passkeys</h2>
      <p>
        Use your device’s PIN, fingerprint or face unlock instead of a password and authenticator code. Passkeys are
        tied to this console hostname.
      </p>
      {keys.error && <p role="alert">Could not load passkeys.</p>}
      {keys.data?.map((key) => (
        <div key={key.id} className="security-actions">
          <strong>{key.name || 'Passkey'}</strong>
          <span>Added {new Date(key.createdAt).toLocaleDateString()}</span>
          {remove === key.id ? (
            <>
              <button type="button" className="button button-danger" disabled={pending} onClick={() => void update()}>
                Confirm removal
              </button>
              <button type="button" className="button button-ghost" disabled={pending} onClick={() => setRemove('')}>
                Cancel
              </button>
            </>
          ) : (
            <button
              type="button"
              className="button button-secondary"
              disabled={pending}
              onClick={() => setRemove(key.id)}
            >
              Remove
            </button>
          )}
        </div>
      ))}
      {supported ? (
        <form method="post" onSubmit={update}>
          <label>
            Passkey name
            <input name="name" required maxLength={64} pattern=".*\S.*" placeholder="Work laptop" />
          </label>
          <button type="submit" className="button button-secondary" disabled={pending}>
            Add passkey
          </button>
        </form>
      ) : (
        <p>To register a passkey, use a supported browser on an HTTPS hostname or localhost, not an IP address.</p>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  )
}
