import { infiniteQueryOptions, queryOptions, useSuspenseInfiniteQuery, useSuspenseQuery } from '@tanstack/react-query'
import { createFileRoute, Link } from '@tanstack/react-router'
import { createServerFn } from '@tanstack/react-start'
import { useLayoutEffect, useRef } from 'react'
import { z } from 'zod'
import { Evidence, formatTime } from '../components/Evidence'
import { ExportLinks } from '../components/ExportLinks'
import { TextLink } from '../components/TextLink'
import { SkeletonRows, useDelayed } from '../components/Workspace'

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
    const { requireOperator } = await import('../server/page.server')
    const params = new URLSearchParams()
    for (const [key, value] of Object.entries(data)) if (value !== undefined) params.set(key, String(value))
    await requireOperator(`/sessions?${params}`)
    const { querySessions } = await import('../server/conversations')
    return querySessions(data)
  })

const boundary = z.object({ timestamp: z.string().max(64), id: z.int().positive(), earlier: z.boolean() })
const getHistory = createServerFn({ method: 'GET' })
  .validator(
    z.object({
      conversation: z.string().min(1).max(128),
      historyPage: z.int().min(1).max(10000).optional(),
      cursor: boundary.nullable(),
    }),
  )
  .handler(async ({ data }) => {
    const { requireOperator } = await import('../server/page.server')
    await requireOperator(`/sessions?conversation=${encodeURIComponent(data.conversation)}`)
    const { queryConversation } = await import('../server/conversations')
    return queryConversation(data.conversation, data.historyPage, data.cursor ?? undefined)
  })

function historyQuery(conversation: string, historyPage = 1) {
  return infiniteQueryOptions({
    queryKey: ['history', conversation, historyPage],
    staleTime: 10_000,
    gcTime: typeof window === 'undefined' ? Infinity : 0,
    refetchOnWindowFocus: false,
    initialPageParam: null as z.infer<typeof boundary> | null,
    queryFn: ({ signal, pageParam }) => getHistory({ data: { conversation, historyPage, cursor: pageParam }, signal }),
    getPreviousPageParam: ({ messages, hasEarlier }) => {
      const first = messages[0]
      return hasEarlier && first ? { timestamp: first.timestamp, id: first.id, earlier: true } : undefined
    },
    getNextPageParam: ({ messages, hasMore }) => {
      const last = messages.at(-1)
      return hasMore && last ? { timestamp: last.timestamp, id: last.id, earlier: false } : undefined
    },
  })
}

function sessionsQuery(search: SessionSearch) {
  return queryOptions({
    queryKey: ['sessions', search],
    queryFn: ({ signal }) => getSessions({ data: search, signal }),
    staleTime: 10_000,
  })
}

export const Route = createFileRoute('/_operator/sessions')({
  head: () => ({ meta: [{ title: 'Sessions · AgentPot' }] }),
  validateSearch: sessionSearch,
  loaderDeps: ({ search }) => search,
  gcTime: 0,
  loader: async ({ context, deps }) => {
    if (import.meta.env.SSR) return
    if (deps.conversation)
      await context.queryClient.fetchInfiniteQuery(historyQuery(deps.conversation, deps.historyPage))
    else await context.queryClient.fetchQuery(sessionsQuery(deps))
  },
  component: Sessions,
})

function Sessions() {
  const { conversation } = Route.useSearch()
  return (
    <section className="events-list sessions" aria-labelledby="sessions-title">
      {conversation ? <Conversation key={conversation} conversation={conversation} /> : <SessionList />}
    </section>
  )
}

function Conversation({ conversation }: { conversation: string }) {
  const search = Route.useSearch()
  const { historyPage = 1 } = search
  const history = useSuspenseInfiniteQuery(historyQuery(conversation, historyPage))
  const messages = history.data.pages.flatMap((page) => page.messages)
  const state = history.data.pages[0].state
  const loading = useDelayed(history.isFetchingNextPage || history.isFetchingPreviousPage)
  const transcript = useRef<HTMLOListElement>(null)
  const anchor = useRef<{ node: Element; top: number } | null>(null)
  useLayoutEffect(() => {
    if (history.isFetchingPreviousPage || !anchor.current) return
    const { node, top } = anchor.current
    anchor.current = null
    if (node.isConnected) window.scrollBy(0, node.getBoundingClientRect().top - top)
  }, [history.isFetchingPreviousPage])
  return (
    <>
      <header className="toolbar">
        <div>
          <h1 id="sessions-title">HTTP conversation</h1>
          <span className="toolbar-count">{messages.length} shown · Oldest first</span>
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
        {history.hasPreviousPage && (
          <button
            className="button button-secondary"
            type="button"
            disabled={history.isFetching}
            onClick={() => {
              const node = transcript.current?.firstElementChild
              if (node) anchor.current = { node, top: node.getBoundingClientRect().top }
              void history.fetchPreviousPage()
            }}
          >
            {history.isFetchingPreviousPage
              ? 'Loading…'
              : history.isFetchPreviousPageError
                ? 'Retry earlier messages'
                : 'Earlier messages'}
          </button>
        )}
        {messages.length === 0 ? (
          <div className="empty-state">
            <h2>{historyPage > 1 ? 'No messages on this page' : 'Session unavailable'}</h2>
            <p>Messages may have expired or been deleted.</p>
            {historyPage > 1 && (
              <TextLink to="/sessions" search={{ ...search, historyPage: undefined }}>
                Start at the beginning
              </TextLink>
            )}
          </div>
        ) : (
          <ol ref={transcript} className="transcript" aria-label="Retained messages" aria-busy={history.isFetching}>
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
      {loading && history.isFetchingNextPage && <SkeletonRows count={3} />}
      {history.hasNextPage && (
        <div className="pagination">
          <button
            type="button"
            className="button button-secondary"
            disabled={history.isFetching}
            onClick={() => void history.fetchNextPage()}
          >
            {history.isFetchingNextPage
              ? 'Loading…'
              : history.isFetchNextPageError
                ? 'Retry later messages'
                : 'Later messages'}
          </button>
        </div>
      )}
    </>
  )
}

function SessionList() {
  const { sessions, hasMore } = useSuspenseQuery(sessionsQuery(Route.useLoaderDeps())).data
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
              <TextLink to="/sessions" search={{ q }}>
                Return to latest sessions
              </TextLink>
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
                  <TextLink to="/sessions" preload={false} search={{ ...search, conversation: row.correlation }}>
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
