import { createFileRoute, Link, redirect } from '@tanstack/react-router'
import { createServerFn } from '@tanstack/react-start'
import { AppLayout } from '../components/AppLayout'
import { formatTime } from '../components/Evidence'

function sessionSearch(input: Record<string, unknown>): { page?: number } {
  const { page } = input
  return { page: typeof page === 'number' && Number.isInteger(page) && page > 1 && page <= 10000 ? page : undefined }
}

const getSessions = createServerFn({ method: 'GET' })
  .validator((input: unknown) => {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid session query')
    return sessionSearch(input as Record<string, unknown>)
  })
  .handler(async ({ data }) => {
    const { setResponseHeader } = await import('@tanstack/react-start/server')
    setResponseHeader('cache-control', 'no-store')
    const { readAuthState } = await import('../server/auth-guard.server')
    const { user, hasOperator } = await readAuthState()
    if (!user) return { signedIn: false as const, hasOperator }
    const { countEvents, getRetentionPolicy, querySessions } = await import('../server/events.mjs')
    return {
      signedIn: true as const,
      username: user.username ?? user.name,
      total: countEvents(),
      policy: getRetentionPolicy(),
      ...querySessions(data),
    }
  })

export const Route = createFileRoute('/sessions')({
  head: () => ({ meta: [{ title: 'Sessions · AgentPot' }] }),
  validateSearch: sessionSearch,
  loaderDeps: ({ search }) => search,
  gcTime: 0,
  loader: {
    staleReloadMode: 'blocking',
    handler: async ({ deps, location }) => {
      const result = await getSessions({ data: deps })
      if (result.signedIn) return result
      if (!result.hasOperator) throw redirect({ to: '/setup' })
      throw redirect({ to: '/login', search: { next: location.href } })
    },
  },
  component: Sessions,
})

function Sessions() {
  const { sessions, hasMore, username, total, policy } = Route.useLoaderData()
  const { page = 1 } = Route.useSearch()
  return (
    <AppLayout username={username} eventCount={total} policy={policy}>
      <section className="events-list sessions" aria-labelledby="sessions-title">
        <header className="toolbar">
          <div>
            <h1 id="sessions-title">Sessions</h1>
            <span className="toolbar-count">HTTP agent · {sessions.length} shown</span>
          </div>
        </header>
        {!sessions.length ? (
          <div className="empty-state">
            {page > 1 ? (
              <>
                <h2>No sessions on this page</h2>
                <Link to="/sessions" search={{}}>
                  Return to latest sessions
                </Link>
              </>
            ) : (
              <>
                <h2>No sessions yet</h2>
                <p>Conversations appear here when the HTTP agent receives a message.</p>
              </>
            )}
          </div>
        ) : (
          <table className="event-table session-table">
            <thead>
              <tr>
                <th scope="col">Conversation ID</th>
                <th scope="col">Peer</th>
                <th scope="col">First activity</th>
                <th scope="col">Last activity</th>
                <th scope="col">Messages</th>
              </tr>
            </thead>
            <tbody>
              {sessions.map((row) => (
                <tr key={row.correlation}>
                  <th scope="row">{row.correlation}</th>
                  <td data-label="Peer">
                    {row.source}
                    {row.sources > 1 && ` + ${row.sources - 1} more`}
                  </td>
                  <td data-label="First">{formatTime(row.firstActivity)}</td>
                  <td data-label="Last">{formatTime(row.lastActivity)}</td>
                  <td data-label="Messages">{row.messages}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {sessions.length > 0 && (page > 1 || hasMore) && (
          <nav className="pagination" aria-label="Session pages">
            {page > 1 && (
              <Link className="button button-secondary" to="/sessions" search={{ page: page - 1 }}>
                Newer sessions
              </Link>
            )}
            {hasMore && (
              <Link className="button button-secondary" to="/sessions" search={{ page: page + 1 }}>
                Older sessions
              </Link>
            )}
          </nav>
        )}
      </section>
    </AppLayout>
  )
}
