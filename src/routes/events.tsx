import { createFileRoute, Link, redirect, useRouter } from '@tanstack/react-router'
import { createServerFn } from '@tanstack/react-start'
import { AppLayout } from '../components/AppLayout'
import { Evidence, formatTime } from '../components/Evidence'
import { ExportLinks } from '../components/ExportLinks'
import { lureName, lureNames, normalizeEventSearch, parseLure, validateEventQuery } from '../lib/event-search'

const getEvents = createServerFn({ method: 'GET' })
  .validator(validateEventQuery)
  .handler(async ({ data }) => {
    const { setResponseHeader } = await import('@tanstack/react-start/server')
    setResponseHeader('cache-control', 'no-store')
    const { readAuthState } = await import('../server/auth-guard.server')
    const { user, hasOperator } = await readAuthState()
    if (!user) return { signedIn: false as const, hasOperator }
    const { queryEvents, getRetentionPolicy } = await import('../server/events.mjs')
    const { sidebarStats } = await import('../server/page.server')
    return {
      signedIn: true as const,
      username: user.username ?? user.name,
      ...queryEvents(data),
      policy: getRetentionPolicy(),
      stats: sidebarStats(),
    }
  })

export const Route = createFileRoute('/events')({
  head: () => ({ meta: [{ title: 'Events · AgentPot' }] }),
  validateSearch: normalizeEventSearch,
  loaderDeps: ({ search }) => search,
  gcTime: 0,
  loader: {
    staleReloadMode: 'blocking',
    handler: async ({ deps, location }) => {
      const result = await getEvents({ data: deps })
      if (result.signedIn) return result
      if (!result.hasOperator) throw redirect({ to: '/setup' })
      throw redirect({ to: '/login', search: { next: location.href } })
    },
  },
  component: Events,
})

function Events() {
  const { events, total, matching, hasOlder, hasNewer, selected, related, policy, username, stats } =
    Route.useLoaderData()
  const search = Route.useSearch()
  const router = useRouter()

  return (
    <AppLayout username={username} eventCount={total} policy={policy} stats={stats}>
      <div className="events-layout">
        <section className="events-list" aria-labelledby="events-title">
          <div className="toolbar">
            <div>
              <h1 id="events-title">Events</h1>
              <span className="toolbar-count">
                {matching} {search.lure ? 'matching' : 'recorded'} · {events.length} shown
              </span>
            </div>
            <label className="ap-filter">
              Lure
              <select
                value={search.lure ?? ''}
                onChange={(event) =>
                  void router.navigate({
                    to: '/events',
                    search: { lure: parseLure(event.target.value) },
                  })
                }
              >
                <option value="">All</option>
                {Object.entries(lureNames).map(([lure, label]) => (
                  <option key={lure} value={lure}>
                    {label}
                  </option>
                ))}
              </select>
              <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
                <path d="m2 3.5 3 3 3-3" stroke="currentColor" />
              </svg>
            </label>
          </div>
          {matching > 0 && <ExportLinks lure={search.lure} />}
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
          ) : events.length === 0 ? (
            <div className="empty-state">
              <h2>No events on this page</h2>
              <p>Events may have been deleted or expired.</p>
              <Link to="/events" search={{ lure: search.lure }}>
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
                    {events.map((event) => (
                      <tr key={event.id} className={selected?.id === event.id ? 'selected' : undefined}>
                        <th scope="row">
                          <Link
                            to="/events"
                            search={{ ...search, event: event.id }}
                            preload={false}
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
                        <td>
                          {event.sessionId ? (
                            <SessionLink conversation={event.sessionId} label={event.correlation ?? 'View session'} />
                          ) : (
                            (event.correlation ?? '—')
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
              <div className="mobile-events">
                {events.map((event) => (
                  <div key={event.id} className={`mobile-event${selected?.id === event.id ? ' selected' : ''}`}>
                    <Link
                      to="/events"
                      search={{ ...search, event: event.id }}
                      preload={false}
                      className="mobile-event-summary"
                      aria-current={selected?.id === event.id ? 'true' : undefined}
                    >
                      <time dateTime={event.timestamp}>{formatTime(event.timestamp)}</time>
                      <strong>{event.operation}</strong>
                      <span>
                        {lureName(event.lure)} · {event.correlation ?? 'no correlation'}
                      </span>
                    </Link>
                    {event.sessionId && <SessionLink conversation={event.sessionId} />}
                  </div>
                ))}
              </div>
            </>
          )}
          {events.length > 0 && (hasNewer || hasOlder) && (
            <nav className="pagination" aria-label="Event pages">
              {hasNewer && (
                <Link
                  className="button button-secondary"
                  to="/events"
                  search={{ lure: search.lure, after: events[0].id }}
                >
                  Newer events
                </Link>
              )}
              {hasOlder && (
                <Link
                  className="button button-secondary"
                  to="/events"
                  search={{ lure: search.lure, before: events[events.length - 1].id }}
                >
                  Older events
                </Link>
              )}
            </nav>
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
                to="/events"
                search={(current) => ({ ...current, event: undefined })}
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
                {selected.request_id && <Field name="Request ID" value={selected.request_id} source="Observed" />}
                {selected.operation === 'http_request' && (
                  <>
                    <Field name="Method" value={selected.http_method ?? 'Unavailable'} source="Observed" />
                    <Field name="Route" value={selected.http_path ?? 'Unmatched or unavailable'} source="Observed" />
                    <Field name="Status" value={selected.http_status?.toString() ?? 'Unavailable'} source="Observed" />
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
                {selected.visitor_field && (
                  <>
                    <Field name="Unverified input" value={selected.visitor_field} source="Visitor" />
                    <Field name="Reply" value="response" source="Decoy" />
                  </>
                )}
                {selected.stored_bytes !== null && (
                  <Field name="Stored evidence" value={`${selected.stored_bytes} bytes`} source="Policy" />
                )}
                {!!selected.dropped_string_bytes && (
                  <Field name="Strings omitted" value={`${selected.dropped_string_bytes} bytes`} source="Policy" />
                )}
                {!!selected.dropped_json_bytes && (
                  <Field name="JSON tail omitted" value={`${selected.dropped_json_bytes} bytes`} source="Policy" />
                )}
                {!!selected.depth_limited && <Field name="Depth limit" value="Reached" source="Policy" />}
              </tbody>
            </table>
            {selected.sessionId && <SessionLink conversation={selected.sessionId} label="View full session" />}
            {parseLure(selected.lure) && selected.lure !== 'unmatched' && (
              <Link to="/evaluation" search={{ event: selected.id }} preload={false}>
                Review event {selected.id} in Evaluation
              </Link>
            )}
            <h3 className="section-title">{related.length > 1 ? 'Recorded conversation' : 'Captured content'}</h3>
            {selected.lure === 'agent' && selected.correlation && (
              <p className="caption">Showing matching events on this page only.</p>
            )}
            <div className="transcript">
              {related.map((event) => (
                <Evidence key={event.id} event={event} />
              ))}
            </div>
          </aside>
        )}
      </div>
    </AppLayout>
  )
}

function SessionLink({ conversation, label = 'View session' }: { conversation: string; label?: string }) {
  return (
    <Link to="/sessions" search={{ conversation }} preload={false} className="session-link">
      {label}
    </Link>
  )
}

function Field({
  name,
  value,
  source,
}: {
  name: string
  value: string
  source: 'Observed' | 'Policy' | 'Visitor' | 'Decoy'
}) {
  return (
    <tr>
      <th scope="row">{name}</th>
      <td>{value}</td>
      <td className={source === 'Policy' ? 'policy' : 'source'}>{source}</td>
    </tr>
  )
}
