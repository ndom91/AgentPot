import { createFileRoute, Link, redirect, useRouter } from '@tanstack/react-router'
import { createServerFn } from '@tanstack/react-start'
import { useRef, useState } from 'react'
import { Evidence, formatTime } from '../components/Evidence'
import { authClient } from '../lib/auth-client'
import { getSession } from '../server/session'

const getEvents = createServerFn({ method: 'GET' })
  .validator((input: unknown) => {
    if (!input || typeof input !== 'object') throw new Error('Invalid event query')
    const { lure, before, after } = input as EventSearch
    if (lure !== undefined && !['agent', 'mcp', 'openai', 'unmatched'].includes(lure)) throw new Error('Invalid lure')
    if (
      [before, after].some((id) => id !== undefined && (!Number.isSafeInteger(id) || id <= 0)) ||
      (before !== undefined && after !== undefined)
    )
      throw new Error('Invalid cursor')
    return { lure, before, after }
  })
  .handler(async ({ data }) => {
    const { requireSession } = await import('../server/auth-guard.server')
    await requireSession()
    const { queryEvents, getRetentionPolicy } = await import('../server/events.mjs')
    return { ...queryEvents(data), policy: getRetentionPolicy() }
  })

const deleteEvents = createServerFn({ method: 'POST' })
  .validator((input: unknown) => {
    if (!input || typeof input !== 'object' || !('id' in input) || !('expectedCount' in input))
      throw new Error('Invalid request')
    const { id, expectedCount } = input
    if (!(id === null || (typeof id === 'number' && Number.isSafeInteger(id) && id > 0)))
      throw new Error('Invalid event ID')
    if (!(typeof expectedCount === 'number' && Number.isSafeInteger(expectedCount) && expectedCount >= 0))
      throw new Error('Invalid event count')
    return { id, expectedCount }
  })
  .handler(async ({ data }) => {
    const { requireSession } = await import('../server/auth-guard.server')
    await requireSession()
    const { deleteEvents } = await import('../server/events.mjs')
    deleteEvents(data.id, data.id === null ? data.expectedCount : undefined)
  })

type EventSearch = { event?: number; lure?: string; before?: number; after?: number }

function positiveId(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined
}

export const Route = createFileRoute('/')({
  validateSearch: (search: Record<string, unknown>): EventSearch => ({
    event: positiveId(search.event),
    lure:
      typeof search.lure === 'string' && ['agent', 'mcp', 'openai', 'unmatched'].includes(search.lure)
        ? search.lure
        : undefined,
    before: positiveId(search.before),
    after: positiveId(search.before) ? undefined : positiveId(search.after),
  }),
  beforeLoad: async () => {
    const user = await getSession()
    if (!user) throw redirect({ to: '/login' })
    return { user }
  },
  loaderDeps: ({ search }) => ({ lure: search.lure, before: search.before, after: search.after }),
  loader: ({ deps }) => getEvents({ data: deps }),
  component: Home,
})

function lureName(lure: string) {
  return (
    (
      { agent: 'HTTP agent', openai: 'OpenAI-compatible', mcp: 'MCP', unmatched: 'Unmatched' } as Record<string, string>
    )[lure] ?? lure
  )
}

function Home() {
  const { events, total, matching, hasOlder, hasNewer, policy } = Route.useLoaderData()
  const { user } = Route.useRouteContext()
  const search = Route.useSearch()
  const router = useRouter()
  const [error, setError] = useState('')
  const [menuOpen, setMenuOpen] = useState(false)
  const [deleteId, setDeleteId] = useState<number | null>(null)
  const [confirmation, setConfirmation] = useState('')
  const [pending, setPending] = useState(false)
  const dialog = useRef<HTMLDialogElement>(null)
  const visible = events
  const selected = events.find((event) => event.id === search.event)
  const related =
    selected?.lure === 'agent' && selected.correlation
      ? events.filter((event) => event.lure === 'agent' && event.correlation === selected.correlation).reverse()
      : selected
        ? [selected]
        : []

  function confirmDelete(id: number | null) {
    setDeleteId(id)
    setConfirmation('')
    setError('')
    dialog.current?.showModal()
  }

  async function removeEvents() {
    try {
      setPending(true)
      setError('')
      await deleteEvents({ data: { id: deleteId, expectedCount: total } })
      dialog.current?.close()
      await router.navigate({ to: '/', search: { lure: search.lure, event: undefined } })
      await router.invalidate()
    } catch {
      setError('Could not delete events. The event count may have changed; refresh and try again.')
    } finally {
      setPending(false)
    }
  }

  async function signOut() {
    try {
      setError('')
      const result = await authClient.signOut()
      if (result.error) throw new Error('Sign out failed')
      await router.navigate({ to: '/login' })
      await router.invalidate()
    } catch {
      setError('Could not sign out. Please try again.')
    }
  }

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="header-brand">
          <Link to="/" search={{}}>
            AgentPot
          </Link>
        </div>
        <button
          className="menu-toggle"
          type="button"
          aria-label="Toggle navigation"
          aria-expanded={menuOpen}
          aria-controls="app-navigation"
          onClick={() => setMenuOpen(!menuOpen)}
        >
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true">
            <path d="M3 5h14M3 10h14M3 15h14" stroke="currentColor" strokeWidth="1.5" />
          </svg>
        </button>
        <nav id="app-navigation" className={`app-nav${menuOpen ? ' is-open' : ''}`} aria-label="Primary">
          <Link to="/" search={{}} aria-current="page">
            Events
          </Link>
          {['Sessions', 'Lures', 'Evaluation', 'Retention'].map((name) => (
            <span key={name} className="nav-unavailable">
              {name}
              <span className="sr-only"> (not available yet)</span>
            </span>
          ))}
        </nav>
        <div className="header-account">
          <span>{user.username ?? user.name}</span>
          <button className="button button-ghost" type="button" onClick={() => void signOut()}>
            Sign out
          </button>
        </div>
      </header>
      <div className="listener-status">Decoy listener status unavailable</div>
      <main className="workspace">
        <div className="events-layout">
          <section className="events-list" aria-labelledby="events-title">
            <div className="toolbar">
              <div>
                <h1 id="events-title">Events</h1>
                <span className="toolbar-count">
                  {matching} {search.lure ? 'matching' : 'recorded'} · {events.length} shown
                </span>
              </div>
              <label className="filter">
                Lure
                <select
                  value={search.lure ?? ''}
                  onChange={(event) =>
                    void router.navigate({
                      to: '/',
                      search: { lure: event.target.value || undefined, event: undefined },
                    })
                  }
                >
                  <option value="">All</option>
                  <option value="agent">HTTP agent</option>
                  <option value="openai">OpenAI-compatible</option>
                  <option value="mcp">MCP</option>
                  <option value="unmatched">Unmatched</option>
                </select>
              </label>
            </div>
            {error && !dialog.current?.open && (
              <p className="notice" role="alert">
                {error}
              </p>
            )}
            {total === 0 ? (
              <div className="empty-state">
                <h2>No events yet</h2>
                <p>Interactions with the decoy will appear here as they are recorded.</p>
                <p>Free-text capture is not scanned for secrets or personal information.</p>
              </div>
            ) : matching === 0 ? (
              <div className="empty-state">
                <h2>No matching events</h2>
                <p>No recorded events match this lure.</p>
              </div>
            ) : visible.length === 0 ? (
              <div className="empty-state">
                <h2>No events on this page</h2>
                <p>Events may have been deleted or expired.</p>
                <Link to="/" search={{ lure: search.lure }}>
                  Return to latest events
                </Link>
              </div>
            ) : (
              <>
                {/* biome-ignore lint/a11y/noNoninteractiveTabindex: keyboard users need to scroll the table region */}
                <section className="table-scroll" aria-label="Recent events" tabIndex={0}>
                  <table className="event-table">
                    <thead>
                      <tr>
                        <th scope="col">Time (UTC)</th>
                        <th scope="col">Lure</th>
                        <th scope="col">Operation</th>
                        <th scope="col">Peer</th>
                        <th scope="col">Correlation</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visible.map((event) => (
                        <tr key={event.id} className={selected?.id === event.id ? 'selected' : undefined}>
                          <th scope="row">
                            <Link
                              to="/"
                              search={{ ...search, event: event.id }}
                              aria-label={`View event ${event.id}, ${formatTime(event.timestamp)}`}
                              aria-current={selected?.id === event.id ? 'true' : undefined}
                            >
                              {formatTime(event.timestamp)}
                            </Link>
                          </th>
                          <td>{lureName(event.lure)}</td>
                          <td>
                            {event.operation}
                            {event.detail ? ` · ${event.detail}` : ''}
                          </td>
                          <td>{event.source}</td>
                          <td>{event.correlation ?? '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </section>
                <div className="mobile-events">
                  {visible.map((event) => (
                    <Link
                      key={event.id}
                      to="/"
                      search={{ ...search, event: event.id }}
                      className={`mobile-event${selected?.id === event.id ? ' selected' : ''}`}
                      aria-current={selected?.id === event.id ? 'true' : undefined}
                    >
                      <time dateTime={event.timestamp}>{formatTime(event.timestamp)}</time>
                      <strong>{event.operation}</strong>
                      <span>
                        {lureName(event.lure)} · {event.correlation ?? 'no correlation'}
                      </span>
                    </Link>
                  ))}
                </div>
              </>
            )}
            {events.length > 0 && (hasNewer || hasOlder) && (
              <nav className="pagination" aria-label="Event pages">
                {hasNewer && (
                  <Link className="button button-secondary" to="/" search={{ lure: search.lure, after: events[0].id }}>
                    Newer events
                  </Link>
                )}
                {hasOlder && (
                  <Link
                    className="button button-secondary"
                    to="/"
                    search={{ lure: search.lure, before: events[events.length - 1].id }}
                  >
                    Older events
                  </Link>
                )}
              </nav>
            )}
            {total > 0 && (
              <div className="list-actions">
                <button className="button button-danger" type="button" onClick={() => confirmDelete(null)}>
                  Delete all events…
                </button>
              </div>
            )}
          </section>
          {selected && (
            <aside className="event-pane" aria-labelledby="event-title">
              <div className="pane-heading">
                <div>
                  <h2 id="event-title">
                    {selected.lure === 'agent' && selected.correlation ? 'HTTP conversation' : `Event ${selected.id}`}
                  </h2>
                  <p>
                    {lureName(selected.lure)} · {formatTime(selected.timestamp)}
                  </p>
                </div>
                <Link
                  className="button button-secondary close-pane"
                  to="/"
                  search={{ lure: search.lure, before: search.before, after: search.after }}
                  aria-label="Close event details"
                >
                  <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                    <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.5" />
                  </svg>
                </Link>
              </div>
              <table className="field-table">
                <thead>
                  <tr>
                    <th scope="col">Field</th>
                    <th scope="col">Value</th>
                    <th scope="col">Source</th>
                  </tr>
                </thead>
                <tbody>
                  <Field name="Peer" value={selected.source} source="Observed" />
                  <Field name="Operation" value={selected.operation} source="Observed" />
                  <Field name="Correlation" value={selected.correlation ?? '—'} source="Observed" />
                  {selected.operation === 'http_request' && (
                    <>
                      <Field name="Method" value={selected.http_method ?? 'Unavailable'} source="Observed" />
                      <Field name="Route" value={selected.http_path ?? 'Unmatched or unavailable'} source="Observed" />
                      <Field
                        name="Status"
                        value={selected.http_status?.toString() ?? 'Unavailable'}
                        source="Observed"
                      />
                      <Field name="Outcome" value={selected.http_outcome ?? 'Unavailable'} source="Observed" />
                      <Field
                        name="Request body"
                        value={selected.request_bytes === null ? 'Unavailable' : `${selected.request_bytes} bytes`}
                        source="Observed"
                      />
                      <Field
                        name="Response body"
                        value={selected.response_bytes === null ? 'Unavailable' : `${selected.response_bytes} bytes`}
                        source="Observed"
                      />
                      <Field
                        name="Duration"
                        value={selected.duration_ms === null ? 'Unavailable' : `${selected.duration_ms} ms`}
                        source="Observed"
                      />
                    </>
                  )}
                  <Field name="Capture" value={selected.capture_status} source="Policy" />
                </tbody>
              </table>
              <h3 className="section-title">{related.length > 1 ? 'Recorded conversation' : 'Captured content'}</h3>
              {selected.lure === 'agent' && selected.correlation && (
                <p className="caption">Showing matching events on this page only.</p>
              )}
              <div className="transcript">
                {related.map((event) => (
                  <Evidence key={event.id} event={event} />
                ))}
              </div>
              <div className="pane-actions">
                <button className="button button-danger" type="button" onClick={() => confirmDelete(selected.id)}>
                  Delete event{selected.correlation ? ' and correlated events' : ''}…
                </button>
              </div>
            </aside>
          )}
        </div>
      </main>
      <footer className="status-bar">
        <span>Retention {policy.days} days</span>
        <span>Up to {policy.maxEvents.toLocaleString('en-US')} events</span>
        <span>Forwarded headers ignored</span>
        <span>Free text is not scanned for secrets</span>
      </footer>
      <dialog ref={dialog} className="confirm-dialog">
        <h2>{deleteId === null ? `Delete ${total} events?` : `Delete event ${deleteId}?`}</h2>
        <p>
          {deleteId === null
            ? 'All captured events will be removed.'
            : 'This event and any events with the same correlation will be removed.'}{' '}
          This cannot be undone.
        </p>
        {deleteId === null && total > 100 && (
          <label>
            Type {total} to confirm
            <input value={confirmation} onChange={(event) => setConfirmation(event.target.value)} inputMode="numeric" />
          </label>
        )}
        {error && <p role="alert">{error}</p>}
        <div className="dialog-actions">
          <button
            type="button"
            className="button button-ghost"
            onClick={() => dialog.current?.close()}
            disabled={pending}
          >
            Cancel
          </button>
          <button
            type="button"
            className="button button-danger"
            onClick={() => void removeEvents()}
            disabled={pending || (deleteId === null && total > 100 && confirmation !== String(total))}
          >
            {pending ? 'Deleting…' : 'Delete'}
          </button>
        </div>
      </dialog>
    </div>
  )
}

function Field({ name, value, source }: { name: string; value: string; source: 'Observed' | 'Policy' }) {
  return (
    <tr>
      <th scope="row">{name}</th>
      <td>{value}</td>
      <td className={source === 'Policy' ? 'policy' : 'source'}>{source}</td>
    </tr>
  )
}
