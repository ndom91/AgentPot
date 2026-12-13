import { type ErrorComponentProps, useLocation, useRouter } from '@tanstack/react-router'
import { useContext, useEffect, useState } from 'react'
import { newErrorId, readErrorId, topFrames } from '../lib/error-id'
import { listenerState } from '../lib/listener'
import { reportConsoleError } from '../server/report-error'
import { EmptyState } from './EmptyState'
import { ListenerContext } from './SidebarStatus'

export function ListError({
  things,
  error,
  retry,
  retrying = false,
  compact,
}: {
  things: string
  error: unknown
  retry: () => void
  retrying?: boolean
  compact?: boolean
}) {
  const listener = useContext(ListenerContext)
  const listening = listenerState(listener?.decoy ?? null, listener?.now ?? 0) === 'listening'
  const message = error instanceof Error ? error.message : String(error)
  const tagged = readErrorId(message)
  const serverId = tagged.id ?? (/^err_[0-9a-f]{6}$/.test(message) ? message : undefined)
  const [fallback] = useState(newErrorId)
  const id = serverId ?? fallback
  const code = tagged.message.match(/\bSQLITE_[A-Z_]+\b/)?.[0] ?? (serverId ? 'READ_FAILED' : 'REQUEST_FAILED')
  useEffect(() => {
    if (serverId) return
    void reportConsoleError({
      data: {
        id,
        path: window.location.pathname.slice(0, 200),
        name: 'ListError',
        message: message.slice(0, 1000),
        frames: topFrames(error instanceof Error ? error.stack : undefined).map((f) => f.slice(0, 300)),
      },
    }).catch(() => {})
  }, [serverId, id, message, error])
  const cause = serverId ? "The console couldn't read from the database." : "The console couldn't complete the request."
  return (
    <EmptyState
      kind="error"
      compact={compact}
      heading={compact ? 'h3' : 'h2'}
      title={`Couldn't load ${things}`}
      lead={`${cause} The decoy is separate${listening ? ' and still recording' : ''}.`}
      secondaryActions={
        <button type="button" className="button button-secondary" onClick={retry} disabled={retrying}>
          {retrying ? 'Retrying…' : 'Try again'}
        </button>
      }
    >
      <code className="empty-code">
        {id} · {code}
      </code>
    </EmptyState>
  )
}

export function ListRouteError({ error, reset }: ErrorComponentProps) {
  const router = useRouter()
  const path = useLocation({ select: (l) => l.pathname })
  const things = path.startsWith('/lures/experiments')
    ? 'experiment runs'
    : path.startsWith('/sessions/')
      ? 'session'
      : path === '/sessions'
        ? 'sessions'
        : 'events'
  return <ListError things={things} error={error} retry={() => void router.invalidate().then(reset)} />
}
