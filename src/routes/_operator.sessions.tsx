import { queryOptions, useSuspenseQuery } from '@tanstack/react-query'
import { createFileRoute, Link, redirect } from '@tanstack/react-router'
import { createServerFn } from '@tanstack/react-start'
import { X } from 'lucide-react'
import { EmptyState } from '../components/EmptyState'
import { formatTime } from '../components/Evidence'
import { ListError, ListRouteError } from '../components/ListError'
import { TextLink } from '../components/TextLink'
import { NoSessionMatch, TrafficEmpty } from '../components/TrafficEmpty'
import { useShell } from '../components/useShell'

type SessionSearch = { page?: number; conversation?: string; q?: string; lureId?: string }
const searchLimit = 128

function pageNumber(page: unknown) {
  return typeof page === 'number' && Number.isInteger(page) && page > 1 && page <= 10000 ? page : undefined
}

function sessionSearch(input: Record<string, unknown>): SessionSearch {
  const { conversation } = input
  const q =
    typeof input.q === 'string' || typeof input.q === 'number'
      ? String(input.q).trim().slice(0, searchLimit) || undefined
      : undefined
  const list = {
    page: pageNumber(input.page),
    q,
    lureId: typeof input.lureId === 'string' ? input.lureId.slice(0, 80) : undefined,
  }
  if (typeof conversation !== 'string' || !conversation || conversation.length > 128) return list
  return { ...list, conversation }
}

const getSessions = createServerFn({ method: 'GET' })
  .validator((input: unknown) => {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid session query')
    return sessionSearch(input as Record<string, unknown>)
  })
  .handler(async ({ data }) => {
    const { requireOperator } = await import('../server/page.server')
    const params = new URLSearchParams()
    for (const [key, value] of Object.entries(data)) if (value !== undefined) params.set(key, String(value))
    await requireOperator(`/sessions?${params}`)
    const { querySessions } = await import('../server/conversations')
    return querySessions(data)
  })

function sessionsQuery(search: SessionSearch) {
  return queryOptions({
    queryKey: ['sessions', search],
    queryFn: ({ signal }) => getSessions({ data: search, signal }),
    staleTime: 10_000,
    refetchInterval: (query) => (query.state.data?.sessions.length === 0 ? 10000 : false),
  })
}

export const Route = createFileRoute('/_operator/sessions')({
  head: () => ({ meta: [{ title: 'Sessions · AgentPot' }] }),
  validateSearch: sessionSearch,
  beforeLoad: ({ search }) => {
    if (search.conversation)
      throw redirect({
        to: '/sessions/$id',
        params: { id: search.conversation },
        search: { q: search.q, page: search.page },
        replace: true,
      })
  },
  loaderDeps: ({ search }) => search,
  gcTime: 0,
  loader: async ({ context, deps }) => {
    if (!import.meta.env.SSR) await context.queryClient.fetchQuery(sessionsQuery(deps))
  },
  component: SessionList,
  errorComponent: ListRouteError,
})

function SessionList() {
  const list = useSuspenseQuery(sessionsQuery(Route.useLoaderDeps()))
  const { sessions, hasMore } = list.data
  const shell = useShell()
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const { page = 1, q } = search
  if (list.error) return <ListError things="sessions" error={list.error} retry={() => void list.refetch()} />
  if (!shell) throw new Error('Missing console context')
  const total = shell.stats.sessions
  return (
    <section className="events-list sessions" aria-labelledby="sessions-title">
      <header className="toolbar">
        <div>
          <h1 id="sessions-title">Sessions</h1>
          <span className="toolbar-count">
            {sessions.length}
            {(q || search.lureId) && ` of ${total.toLocaleString('en-US')}`} shown
          </span>
        </div>
        <form
          className="session-search"
          aria-label="Search sessions"
          onSubmit={(event) => {
            event.preventDefault()
            const value = new FormData(event.currentTarget).get('q')
            void navigate({ search: { lureId: search.lureId, q: String(value ?? '').trim() || undefined } })
          }}
        >
          <div className="session-query">
            <input
              key={q ?? ''}
              type="search"
              name="q"
              defaultValue={q}
              maxLength={searchLimit}
              aria-label="Conversation ID or source address"
              placeholder="Conversation ID or source address"
            />
            {q && (
              <button
                className="session-clear"
                type="button"
                aria-label="Clear search"
                onClick={() => void navigate({ search: { lureId: search.lureId } })}
              >
                <X size={14} aria-hidden="true" />
              </button>
            )}
          </div>
          <button type="submit" className="button button-secondary">
            Search
          </button>
          {search.lureId && (
            <Link className="button button-ghost" to="/sessions" preload={false} search={{}}>
              Clear
            </Link>
          )}
        </form>
      </header>
      {!sessions.length ? (
        page > 1 || (search.lureId && !q && total > 0) ? (
          <EmptyState
            kind="filtered"
            title={page > 1 ? 'No sessions on this page' : 'No sessions for this lure'}
            lead={`${total.toLocaleString('en-US')} sessions stored.`}
            secondaryActions={
              total > 0 && (
                <Link className="button button-secondary" to="/sessions" search={{}}>
                  View all sessions · {total.toLocaleString('en-US')}
                </Link>
              )
            }
          />
        ) : q ? (
          <NoSessionMatch q={q} days={shell.policy.days} total={total} scoped={!!search.lureId} />
        ) : (
          <TrafficEmpty sessions />
        )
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
              <tr key={row.key}>
                <th scope="row">
                  <TextLink
                    to="/sessions/$id"
                    params={{ id: row.key }}
                    preload={false}
                    search={{ page: search.page, q }}
                  >
                    {row.label ? `${row.label} · ` : row.lure === 'mcp' ? 'MCP · ' : ''}
                    {row.correlation}
                  </TextLink>
                </th>
                <td data-label="Peer">
                  {row.matchedPeer ?? row.source}
                  {row.sources > 1 && ` + ${row.sources - 1} more`}
                </td>
                <td data-label="First">{formatTime(row.firstActivity)}</td>
                <td data-label="Last">{formatTime(row.lastActivity)}</td>
                <td data-label="Messages">{row.messages}</td>
                <td data-label="State">{row.lure === 'mcp' ? 'Stateless' : row.state}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {sessions.length > 0 && (page > 1 || hasMore) && (
        <nav className="pagination" aria-label="Session pages">
          {page > 1 && (
            <Link className="button button-secondary" to="/sessions" search={{ ...search, page: page - 1 }}>
              Newer sessions
            </Link>
          )}
          {hasMore && (
            <Link className="button button-secondary" to="/sessions" search={{ ...search, page: page + 1 }}>
              Older sessions
            </Link>
          )}
        </nav>
      )}
    </section>
  )
}
