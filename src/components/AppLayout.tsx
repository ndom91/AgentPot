import { Link, useRouter } from '@tanstack/react-router'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { version } from '../../package.json'
import { authClient } from '../lib/auth-client'
import { limits, lureIds } from '../lib/lures'
import { getListener } from '../server/listener'

type Props = {
  children: ReactNode
  username: string
  eventCount: number
  stats: { sessions: number; runs: number; databaseBytes: number }
  policy: { days: number; maxEvents: number }
}

type SignOut = { pending: boolean; error: string; submit: () => void }
type Listener = Awaited<ReturnType<typeof getListener>> | undefined

function useListener() {
  const [listener, setListener] = useState<Listener>()
  useEffect(() => {
    let active = true
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      const result = await getListener({ signal: AbortSignal.timeout(5000) }).catch(() => null)
      if (!active) return
      setListener(result)
      timer = setTimeout(poll, 5000)
    }
    void poll()
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [])
  return listener
}

function status(listener: Listener) {
  if (listener === undefined) return 'Checking decoy…'
  if (listener === null) return 'Status unavailable'
  if (!listener.decoy) return 'No decoy heartbeat'
  return listener.decoy.fresh ? 'Decoy listening' : 'Decoy heartbeat stale'
}

function Listeners({ listener }: { listener: Listener }) {
  const decoy = listener?.decoy
  return (
    <section className="sidebar-section" aria-label="Listeners">
      <h2>Listeners</h2>
      <p role="status" className={decoy?.fresh ? 'listener-live' : undefined}>
        {status(listener)}
      </p>
      <dl className="capture-details">
        <div>
          <dt>Console</dt>
          <dd>{listener?.operator ?? 'Unknown'}</dd>
        </div>
        <div>
          <dt>Decoy</dt>
          <dd>{decoy?.address ?? 'Unknown'}</dd>
        </div>
      </dl>
      {decoy && (
        <details className="listener-details">
          <summary>Listener details</summary>
          <p>Started {new Date(decoy.started).toISOString()}</p>
          <p>
            Last heartbeat {new Date(decoy.seen).toISOString()} · {decoy.uptime}s uptime
          </p>
          <p>
            {limits.maxConnections} connections · {limits.requestsPerMinute} requests/min per peer ·{' '}
            {limits.maxBody / 1024} KiB body
          </p>
          <p>
            Timeouts: {limits.headersTimeout / 1000}s headers · {limits.requestTimeout / 1000}s request
          </p>
          {decoy.last_error && <p>Last error: {decoy.last_error}</p>}
        </details>
      )}
    </section>
  )
}

function Brand({ onNavigate }: { onNavigate?: () => void }) {
  return (
    <Link className="sidebar-brand" to="/" search={{}} onClick={onNavigate}>
      <img src="/logo-mark.svg" width="16" height="16" alt="" />
      <span>AgentPot</span>
    </Link>
  )
}

function SidebarContent({
  username,
  eventCount,
  stats,
  policy,
  signOut,
  listener,
  onNavigate,
}: Omit<Props, 'children'> & { signOut: SignOut; listener: Listener; onNavigate?: () => void }) {
  return (
    <>
      <nav className="sidebar-nav" aria-label="Primary">
        <Link
          to="/"
          search={{}}
          activeOptions={{ exact: true, includeSearch: false }}
          preload={false}
          onClick={onNavigate}
        >
          Overview
        </Link>
        <Link to="/events" search={{}} preload={false} onClick={onNavigate}>
          <span>Events</span>
          <span className="sidebar-count">{eventCount.toLocaleString('en-US')}</span>
        </Link>
        <Link to="/sessions" search={{}} preload={false} onClick={onNavigate}>
          Sessions <span className="sidebar-count">{stats.sessions.toLocaleString('en-US')}</span>
        </Link>
        <Link to="/lures" preload={false} onClick={onNavigate}>
          Lures <span className="sidebar-count">{lureIds.length}</span>
        </Link>
        <Link to="/evaluation" search={{}} preload={false} onClick={onNavigate}>
          Evaluation <span className="sidebar-count">{stats.runs}</span>
        </Link>
        <Link to="/retention" preload={false} onClick={onNavigate}>
          Retention
        </Link>
      </nav>
      <Listeners listener={listener} />
      <section className="sidebar-section" aria-label="Capture">
        <h2>Capture</h2>
        <dl className="capture-details">
          <div>
            <dt>Retention</dt>
            <dd>{policy.days} days</dd>
          </div>
          <div>
            <dt>Cap</dt>
            <dd>{policy.maxEvents.toLocaleString('en-US')} events</dd>
          </div>
          <div>
            <dt>Database</dt>
            <dd>{(stats.databaseBytes / 1048576).toFixed(1)} MiB</dd>
          </div>
          <div>
            <dt>Body limit</dt>
            <dd>
              {limits.maxBody / 1024} KiB · {limits.requestTimeout / 1000} s
            </dd>
          </div>
        </dl>
        <p className="capture-warning">Forwarded headers ignored. Free text is not scanned for secrets.</p>
      </section>
      <div className="sidebar-account">
        <span>
          {username}
          <small className="block sidebar-version">local operator</small>
        </span>
        <button className="button button-secondary" type="button" disabled={signOut.pending} onClick={signOut.submit}>
          {signOut.pending ? 'Signing out…' : 'Sign out'}
        </button>
        {signOut.error && <p role="alert">{signOut.error}</p>}
      </div>
    </>
  )
}

export function AppLayout({ children, username, eventCount, policy, stats }: Props) {
  const listener = useListener()
  const router = useRouter()
  const dialog = useRef<HTMLDialogElement>(null)
  const [open, setOpen] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')

  async function signOut() {
    if (pending) return
    setPending(true)
    setError('')
    try {
      const result = await authClient.signOut()
      if (result.error) throw new Error('Sign out failed')
      await router.navigate({ to: '/login', replace: true })
      router.clearCache()
    } catch {
      setError('Could not sign out. Please try again.')
    } finally {
      setPending(false)
    }
  }

  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 768px)')
    const closeOnDesktop = () => {
      if (desktop.matches && dialog.current?.open) dialog.current.close()
    }
    desktop.addEventListener('change', closeOnDesktop)
    return () => desktop.removeEventListener('change', closeOnDesktop)
  }, [])

  const content = {
    username,
    eventCount,
    policy,
    stats,
    listener,
    signOut: { pending, error, submit: () => void signOut() },
  }
  return (
    <div className="app-shell">
      <aside className="app-sidebar">
        <div className="sidebar-header">
          <Brand />
          <span className="sidebar-version">{version}</span>
        </div>
        <SidebarContent {...content} />
      </aside>
      <div className="app-main">
        <header className="mobile-header">
          <Brand />
          <span className="mobile-status" role="status">
            {status(listener)}
          </span>
          <button
            className="menu-toggle"
            type="button"
            aria-label="Open menu"
            aria-controls="mobile-menu"
            aria-expanded={open}
            onClick={() => {
              dialog.current?.showModal()
              dialog.current?.querySelector<HTMLButtonElement>('[aria-label="Close menu"]')?.focus()
              setOpen(true)
            }}
          >
            <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
              <path d="M3 5h14M3 10h14M3 15h14" stroke="currentColor" strokeWidth="1.5" />
            </svg>
          </button>
        </header>
        <main className="workspace">{children}</main>
      </div>
      <dialog
        id="mobile-menu"
        ref={dialog}
        className="mobile-menu"
        aria-label="Navigation"
        onClose={() => setOpen(false)}
      >
        <div className="mobile-menu-content">
          <div className="sidebar-header">
            <Brand onNavigate={() => dialog.current?.close()} />
            <span className="sidebar-version">{version}</span>
            <button
              type="button"
              className="menu-toggle"
              aria-label="Close menu"
              onClick={() => dialog.current?.close()}
            >
              <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
                <path d="M4 4l12 12M16 4L4 16" stroke="currentColor" strokeWidth="1.5" />
              </svg>
            </button>
          </div>
          <SidebarContent {...content} onNavigate={() => dialog.current?.close()} />
        </div>
      </dialog>
    </div>
  )
}
