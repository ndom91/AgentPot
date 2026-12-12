import { createFileRoute, Link, redirect } from '@tanstack/react-router'
import { createServerFn } from '@tanstack/react-start'
import { AppLayout } from '../components/AppLayout'
import { Evidence, formatTime } from '../components/Evidence'
import { ExportLinks } from '../components/ExportLinks'
import type { queryConversation, querySessions } from '../server/conversations'

type SessionSearch = { page?: number; conversation?: string; historyPage?: number; q?: string }
const searchLimit = 128

function pageNumber(page: unknown) {
  return typeof page === 'number' && Number.isInteger(page) && page > 1 && page <= 10000 ? page : undefined
}

function sessionSearch(input: Record<string, unknown>): SessionSearch {
  const { conversation } = input
  const q = typeof input.q === 'string' ? input.q.trim().slice(0, searchLimit) || undefined : undefined
  const list = { page: pageNumber(input.page), q }
  if (typeof conversation !== 'string' || !conversation || conversation.length > 128) return list
  return { ...list, conversation, historyPage: pageNumber(input.historyPage) }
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
    const { countEvents, getRetentionPolicy } = await import('../server/events.mjs')
    const { querySessions, queryConversation } = await import('../server/conversations')
    const { sidebarStats } = await import('../server/page.server')
    return {
      signedIn: true as const,
      username: user.username ?? user.name,
      total: countEvents(),
      policy: getRetentionPolicy(),
      stats: sidebarStats(),
      view: data.conversation
        ? { conversation: data.conversation, ...queryConversation(data.conversation, data.historyPage) }
        : querySessions(data),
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
  const { view, username, total, policy, stats } = Route.useLoaderData()
  return (
    <AppLayout username={username} eventCount={total} policy={policy} stats={stats}>
      <section className="events-list sessions" aria-labelledby="sessions-title">
        {'messages' in view ? <Conversation {...view} /> : <SessionList {...view} />}
      </section>
    </AppLayout>
  )
}

function Conversation({
  conversation,
  state,
  messages,
  hasMore,
}: ReturnType<typeof queryConversation> & { conversation: string }) {
  const search = Route.useSearch()
  const { historyPage = 1 } = search
  return (
    <>
      <header className="toolbar">
        <div>
          <h1 id="sessions-title">HTTP conversation</h1>
          <span className="toolbar-count">Page {historyPage} · Oldest first</span>
        </div>
        <Link
          className="button button-secondary"
          to="/sessions"
          search={{ page: search.page, q: search.q }}
          preload={false}
        >
          Back to sessions
        </Link>
      </header>
      {messages.length > 0 && <ExportLinks conversation={conversation} />}
      <div className="session-history">
        <p>
          Conversation ID: <code>{conversation}</code> · {state}
        </p>
        {messages.length === 0 ? (
          <div className="empty-state">
            <h2>{historyPage > 1 ? 'No messages on this page' : 'Session unavailable'}</h2>
            <p>Messages may have expired or been deleted.</p>
          </div>
        ) : (
          <ol className="transcript" aria-label="Retained messages">
            {messages.map((message) => (
              <li key={message.id}>
                <h2 className="section-title">
                  Event {message.id} · Peer {message.source}
                </h2>
                <Evidence event={message} />
              </li>
            ))}
          </ol>
        )}
      </div>
      {(historyPage > 1 || hasMore) && (
        <nav className="pagination" aria-label="Conversation pages">
          {historyPage > 1 && (
            <Link
              className="button button-secondary"
              to="/sessions"
              preload={false}
              search={{ ...search, historyPage: historyPage - 1 }}
            >
              Earlier messages
            </Link>
          )}
          {hasMore && (
            <Link
              className="button button-secondary"
              to="/sessions"
              preload={false}
              search={{ ...search, historyPage: historyPage + 1 }}
            >
              Later messages
            </Link>
          )}
        </nav>
      )}
    </>
  )
}

function SessionList({ sessions, hasMore }: ReturnType<typeof querySessions>) {
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const { page = 1, q } = search
  return (
    <>
      <header className="toolbar">
        <div>
          <h1 id="sessions-title">Sessions</h1>
          <span className="toolbar-count">HTTP agent · {sessions.length} shown</span>
        </div>
        <form
          className="session-search"
          aria-label="Search sessions"
          onSubmit={(event) => {
            event.preventDefault()
            const value = new FormData(event.currentTarget).get('q')
            void navigate({ search: { q: String(value ?? '').trim() || undefined } })
          }}
        >
          <input
            key={q ?? ''}
            type="search"
            name="q"
            defaultValue={q}
            maxLength={searchLimit}
            aria-label="Conversation ID or source address"
            placeholder="Conversation ID or source address"
          />
          <button type="submit" className="button button-secondary">
            Search
          </button>
          {q && (
            <Link className="button button-ghost" to="/sessions" preload={false} search={{}}>
              Clear
            </Link>
          )}
        </form>
      </header>
      {!sessions.length ? (
        <div className="empty-state">
          {page > 1 ? (
            <>
              <h2>No sessions on this page</h2>
              <Link to="/sessions" search={{ q }}>
                Return to latest sessions
              </Link>
            </>
          ) : q ? (
            <>
              <h2>No matching sessions</h2>
              <p>Try a different conversation ID or source address.</p>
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
              <th scope="col">State</th>
            </tr>
          </thead>
          <tbody>
            {sessions.map((row) => (
              <tr key={row.correlation}>
                <th scope="row">
                  <Link to="/sessions" preload={false} search={{ ...search, conversation: row.correlation }}>
                    {row.correlation}
                  </Link>
                </th>
                <td data-label="Peer">
                  {row.matchedPeer ?? row.source}
                  {row.sources > 1 && ` + ${row.sources - 1} more`}
                </td>
                <td data-label="First">{formatTime(row.firstActivity)}</td>
                <td data-label="Last">{formatTime(row.lastActivity)}</td>
                <td data-label="Messages">{row.messages}</td>
                <td data-label="State">{row.state}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {sessions.length > 0 && (page > 1 || hasMore) && (
        <nav className="pagination" aria-label="Session pages">
          {page > 1 && (
            <Link className="button button-secondary" to="/sessions" search={{ page: page - 1, q }}>
              Newer sessions
            </Link>
          )}
          {hasMore && (
            <Link className="button button-secondary" to="/sessions" search={{ page: page + 1, q }}>
              Older sessions
            </Link>
          )}
        </nav>
      )}
    </>
  )
}
