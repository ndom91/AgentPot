import { Menu } from '@base-ui/react/menu'
import { Link, useRouter } from '@tanstack/react-router'
import { Ellipsis, LogOut, Settings } from 'lucide-react'
import { type ReactNode, type RefObject, useEffect, useRef, useState } from 'react'
import { authClient } from '../lib/auth-client'
import type { listenerSnapshot } from '../server/page.server'
import { Capture, DecoySection, ListenerProvider, MobileStatus } from './SidebarStatus'

type Props = {
  children: ReactNode
  username: string
  limitsOpen: boolean
  eventCount: number
  stats: { sessions: number; runs: number; lures: number }
  policy: { days: number; maxEvents: number; content: boolean }
}

type SignOut = { pending: boolean; error: string; submit: () => void }

function Brand({ onNavigate, compact }: { onNavigate?: () => void; compact?: boolean }) {
  return (
    <Link className="sidebar-brand" to="/" search={{}} onClick={onNavigate}>
      <img src="/logo-mark.svg" width="16" height="16" alt="" />
      <span>AgentPot</span>
      {!compact && <span className="sidebar-version">{import.meta.env.AGENTPOT_COMMIT}</span>}
    </Link>
  )
}

function SidebarContent({
  username,
  limitsOpen,
  eventCount,
  stats,
  policy,
  signOut,
  container,
  onNavigate,
}: Omit<Props, 'children'> & {
  signOut: SignOut
  container?: RefObject<HTMLDialogElement | null>
  onNavigate?: () => void
}) {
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
          Lures <span className="sidebar-count">{stats.lures}</span>
        </Link>
        <Link to="/evaluation" search={{}} preload={false} onClick={onNavigate}>
          Evaluation <span className="sidebar-count">{stats.runs}</span>
        </Link>
        <Link to="/retention" preload={false} onClick={onNavigate}>
          Retention
        </Link>
      </nav>
      <DecoySection initialOpen={limitsOpen} />
      <Capture eventCount={eventCount} policy={policy} />
      {signOut.error && (
        <p className="sidebar-error" role="alert">
          {signOut.error}
        </p>
      )}
      <div className="sidebar-account">
        <span className="sidebar-avatar" aria-hidden="true">
          {Array.from(username)[0]}
        </span>
        <span className="sidebar-username" title={username}>
          {username}
        </span>
        <Menu.Root modal={false}>
          <Menu.Trigger className="button button-ghost" aria-label="Account menu" disabled={signOut.pending}>
            <Ellipsis size={20} aria-hidden="true" />
          </Menu.Trigger>
          <Menu.Portal container={container}>
            <Menu.Positioner side="top" align="end" sideOffset={6} className="z-50">
              <Menu.Popup className="account-menu">
                <Menu.LinkItem closeOnClick render={<Link to="/settings" preload={false} onClick={onNavigate} />}>
                  <Settings size={15} aria-hidden="true" /> Settings
                </Menu.LinkItem>
                <Menu.Item onClick={signOut.submit}>
                  <LogOut size={15} aria-hidden="true" /> Sign out
                </Menu.Item>
              </Menu.Popup>
            </Menu.Positioner>
          </Menu.Portal>
        </Menu.Root>
      </div>
    </>
  )
}

export function AppLayout({
  children,
  username,
  eventCount,
  policy,
  stats,
  limitsOpen,
  initialListener,
}: Props & { initialListener: ReturnType<typeof listenerSnapshot> }) {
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
      router.options.context.queryClient.clear()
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
    limitsOpen,
    eventCount,
    policy,
    stats,
    signOut: { pending, error, submit: () => void signOut() },
  }
  return (
    <ListenerProvider initial={initialListener}>
      <div className="app-shell">
        <aside className="app-sidebar">
          <div className="sidebar-header">
            <Brand />
          </div>
          <SidebarContent {...content} />
        </aside>
        <div className="app-main">
          <header className="mobile-header">
            <Brand compact />
            <MobileStatus />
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
          onClose={async (event) => {
            const menu = event.currentTarget
            await Promise.allSettled(menu.getAnimations().map((animation) => animation.finished))
            if (!menu.open) setOpen(false)
          }}
        >
          <div className="mobile-menu-content">
            <div className="sidebar-header">
              <Brand onNavigate={() => dialog.current?.close()} />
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
            {open && <SidebarContent {...content} container={dialog} onNavigate={() => dialog.current?.close()} />}
          </div>
        </dialog>
      </div>
    </ListenerProvider>
  )
}
