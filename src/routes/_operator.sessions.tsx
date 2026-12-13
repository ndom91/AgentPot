import { queryOptions, useSuspenseQuery } from '@tanstack/react-query'
import { createFileRoute, Link, redirect } from '@tanstack/react-router'
import { createServerFn } from '@tanstack/react-start'
import { X } from 'lucide-react'
import { useDeferredValue, useEffect, useRef, useState } from 'react'
import { EmptyState } from '../components/EmptyState'
import { usePhone } from '../components/GridField'
import { ListError, ListRouteError } from '../components/ListError'
import { PageSkeleton } from '../components/PageSkeleton'
import { SelectFilter } from '../components/SelectFilter'
import { SessionPreview } from '../components/sessions/Preview'
import { SessionRows } from '../components/sessions/Rows'
import { NoSessionMatch, TrafficEmpty } from '../components/TrafficEmpty'
import { useDataReveal } from '../components/useDataReveal'
import { useSearchDelay } from '../components/useSearchDelay'
import { useShell } from '../components/useShell'
import { type Drill, drill, evidence } from '../lib/analytics'
import { type SessionSearch, windows } from '../lib/sessions'

function sessionSearch(input: Record<string, unknown>): SessionSearch {
  const parsed = drill.safeParse(input)
  if (parsed.success) return parsed.data
  const { conversation, page, q, state, window, s } = input
  const lure = input.lure ?? input.lureId
  return {
    page: typeof page === 'number' && Number.isInteger(page) && page > 1 && page <= 10000 ? page : undefined,
    q: typeof q === 'string' || typeof q === 'number' ? String(q).trim().slice(0, 128) || undefined : undefined,
    lure: typeof lure === 'string' ? lure.slice(0, 80) || undefined : undefined,
    state: state === 'open' || state === 'expired' ? state : undefined,
    window: window === '24h' || window === '30d' ? window : undefined,
    s: typeof s === 'string' && s.length <= 128 ? s : undefined,
    conversation: typeof conversation === 'string' && conversation.length <= 128 ? conversation : undefined,
  }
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
    const { sessionPage } = await import('../server/session-list')
    return sessionPage(data)
  })

function sessionFilters({ q, page, lure, state, window }: SessionSearch) {
  return { q, page, lure, state, window }
}

function sessionsQuery(search: SessionSearch) {
  return queryOptions({
    queryKey: ['sessions', search],
    queryFn: ({ signal }) => getSessions({ data: search, signal }),
    staleTime: 10000,
    refetchInterval: (query) => (query.state.data?.sessions.length ? 60000 : 10000),
  })
}

export const Route = createFileRoute('/_operator/sessions')({
  pendingComponent: PageSkeleton,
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
  loaderDeps: ({ search }) => (search.from ? search : sessionFilters(search)),
  gcTime: 0,
  shouldReload: false,
  loader: async ({ context, deps, cause }) => {
    if (import.meta.env.SSR || cause === 'stay') return
    const scope = drill.safeParse(deps)
    if (scope.success) await context.queryClient.ensureQueryData(linkedQuery(scope.data))
    else await context.queryClient.ensureQueryData(sessionsQuery(deps))
  },
  component: Sessions,
  errorComponent: ListRouteError,
})

const linkedSessions = createServerFn({ method: 'GET' })
  .validator(drill)
  .handler(async ({ data }) => {
    const { requireOperator } = await import('../server/page.server')
    await requireOperator('/sessions')
    const { retained } = await import('../server/analytics')
    const { journeys, dropOff } = await import('../server/journeys')
    const { current, prior } = retained(data)
    const matches = dropOff(journeys(current, prior, data.source).sessions, data).reverse()
    const offset = ((data.page ?? 1) - 1) * 50
    return { total: matches.length, rows: matches.slice(offset, offset + 50) }
  })
function Sessions() {
  const search = useDeferredValue(Route.useSearch())
  const scope = drill.safeParse(search)
  return scope.success ? <LinkedSessions scope={scope.data} /> : <SessionList search={search} />
}
function linkedQuery(scope: Drill) {
  return queryOptions({
    queryKey: ['sessions', 'linked', scope],
    queryFn: ({ signal }) => linkedSessions({ data: scope, signal }),
    staleTime: 10_000,
  })
}
function LinkedSessions({ scope }: { scope: Drill }) {
  const page = scope.page ?? 1
  const { data } = useSuspenseQuery(linkedQuery(scope))
  return (
    <section className="report">
      <header className="toolbar">
        <h1>Sessions · {data.total} linked</h1>
        <Link to="/sessions" search={{}}>
          Clear filters
        </Link>
      </header>
      <p className="toolbar">
        {scope.from} – {scope.to} · {scope.protocol ?? 'All protocols'} · {scope.lure ?? 'All lures'}{' '}
        {scope.reached && ` · reached ${scope.reached}`} {scope.notReached && ` · did not reach ${scope.notReached}`} ·
        Experiments {scope.experiments === 'include' ? 'included' : 'excluded'}
      </p>
      {!data.total && (
        <EmptyState
          kind="filtered"
          title="No linked sessions in this interval"
          lead={
            scope.source === 'overview'
              ? 'No session identifiers were recorded in this interval.'
              : 'Only HTTP conversations, returned MCP session IDs and A2A contexts can link requests.'
          }
          primaryAction={
            <Link to="/events" search={evidence(scope)}>
              View requests →
            </Link>
          }
        />
      )}
      {data.rows.map((s) => (
        <Link
          className="toolbar"
          key={JSON.stringify([s.lure, s.id])}
          to="/events"
          search={{ ...evidence({ ...scope, protocol: s.protocol, lure: s.lure }), linked: s.id }}
        >
          <span>
            {s.first} · {s.lure} · {s.id} {s.runs.map((id) => `Experiment R-${id}`).join(', ')}
          </span>
          <span>
            {s.requests} requests · {s.interactions} interactions →
          </span>
        </Link>
      ))}
      {data.total > 50 && (
        <nav className="toolbar" aria-label="Linked sessions">
          {page > 1 && (
            <Link to="/sessions" search={{ ...scope, page: page - 1 }}>
              Newer sessions
            </Link>
          )}
          {data.total > page * 50 && (
            <Link to="/sessions" search={{ ...scope, page: page + 1 }}>
              Older sessions
            </Link>
          )}
        </nav>
      )}
    </section>
  )
}

function Filters({ phone }: { phone: boolean }) {
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const dialog = useRef<HTMLDialogElement>(null)
  const query = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState<{ state?: string; window?: string }>({})
  const filters = { state: search.state, window: search.window, ...(phone && draft) }
  const delay = useSearchDelay()
  useEffect(() => {
    if (query.current && document.activeElement !== query.current) query.current.value = search.q ?? ''
  }, [search.q])
  function apply(values = filters) {
    delay.cancel()
    const q = query.current?.value
    void navigate({ search: (prev) => sessionSearch({ ...values, q, lure: prev.lure }), replace: true })
    dialog.current?.close()
  }
  function change(values: typeof filters) {
    if (phone) setDraft(values)
    else apply(values)
  }
  const form = (
    <form
      className="sl-filters"
      aria-label="Filter sessions"
      onSubmit={(event) => {
        event.preventDefault()
        apply()
      }}
    >
      <SelectFilter
        label="State"
        value={filters.state}
        defaultValue="all"
        portalContainer={phone ? dialog : undefined}
        onChange={(state) => change({ ...filters, state })}
        options={{ all: 'All', open: 'Open', expired: 'Expired' }}
      />
      <SelectFilter
        label="Window"
        value={filters.window}
        defaultValue="7d"
        portalContainer={phone ? dialog : undefined}
        onChange={(window) => change({ ...filters, window })}
        options={windows}
      />
      <input
        name="q"
        type="search"
        defaultValue={search.q}
        maxLength={128}
        ref={query}
        onChange={() => {
          if (phone) return
          const q = query.current?.value
          delay.schedule(
            () =>
              void navigate({
                search: ({ state, window, lure }) => sessionSearch({ state, window, lure, q }),
                replace: true,
              }),
          )
        }}
        placeholder="Conversation ID or source address"
        aria-label="Conversation ID or source address"
      />
      {phone && (
        <button type="submit" className="button button-primary">
          Apply filters
        </button>
      )}
    </form>
  )
  if (!phone) return form
  return (
    <>
      <button className="button button-secondary" type="button" onClick={() => dialog.current?.showModal()}>
        Filters
      </button>
      <dialog
        className="sl-sheet"
        ref={dialog}
        aria-labelledby="sl-filters-title"
        onClose={() => {
          setDraft({})
          dialog.current?.querySelector('form')?.reset()
        }}
      >
        <div className="sl-sheet-heading">
          <h2 id="sl-filters-title">Filters</h2>
          <button type="button" aria-label="Close filters" onClick={() => dialog.current?.close()}>
            <X size={18} />
          </button>
        </div>
        {form}
      </dialog>
    </>
  )
}

function SessionList({ search }: { search: SessionSearch }) {
  const list = useSuspenseQuery(sessionsQuery(sessionFilters(search)))
  const { sessions, hasMore, countsByLure, wider } = list.data
  const shell = useShell()
  const navigate = Route.useNavigate()
  const phone = usePhone()
  const { page = 1, q, lure, state, window } = search
  const index = Math.max(
    0,
    sessions.findIndex((row) => row.key === search.s),
  )
  const selected = sessions[index]?.key
  const results = useDataReveal(!sessions.length)
  useEffect(() => {
    if (!phone && selected && selected !== search.s)
      void navigate({
        search: (prev) => ({ ...prev, s: selected }),
        replace: true,
        resetScroll: false,
        viewTransition: false,
      })
  }, [navigate, selected, search.s, phone])
  function select(i: number) {
    const row = sessions[i]
    if (!row) return
    void navigate({ search: { ...search, s: row.key }, replace: true, resetScroll: false })
  }
  if (!shell) throw new Error('Missing console context')
  const total = shell.stats.sessions
  const all = countsByLure.reduce((n, t) => n + t.count, 0)
  const empty = q ? (
    <NoSessionMatch
      q={q}
      days={shell.policy.days}
      total={total}
      scoped={!!(lure || state || window || shell.policy.days > 7)}
    />
  ) : total || page > 1 ? (
    <EmptyState
      kind="filtered"
      title={
        page > 1
          ? 'No sessions on this page'
          : lure && !state && !window
            ? 'No sessions for this lure'
            : 'No session matches these filters'
      }
      lead={`${total.toLocaleString('en-US')} sessions stored.`}
      secondaryActions={
        wider ? (
          <Link className="button button-secondary" to="/sessions" search={{ lure, state, window: wider }}>
            {windows[wider]}
          </Link>
        ) : (
          (lure || state || window || page > 1) && (
            <Link className="button button-secondary" to="/sessions" search={{}}>
              Clear filters
            </Link>
          )
        )
      }
    />
  ) : (
    <TrafficEmpty sessions />
  )
  return (
    <section className="events-list sessions" aria-labelledby="sessions-title">
      <header className="toolbar">
        <div>
          <h1 id="sessions-title">Sessions</h1>
          <span className="toolbar-count">{sessions.length} shown</span>
        </div>
        <Filters phone={phone} />
      </header>
      {list.isRefetchError && (
        <ListError compact things="sessions" error={list.error} retry={() => void list.refetch()} />
      )}
      <div className="sl-layout" ref={results}>
        <div className="sl-list">
          <nav className="sl-tabs" aria-label="Filter by lure">
            {[{ id: '', name: 'All', count: all, kind: '' }, ...countsByLure].map((tab) =>
              tab.kind === 'openai' || tab.kind === 'a2a' ? (
                <button
                  key={tab.id}
                  type="button"
                  disabled
                  title={
                    tab.kind === 'openai'
                      ? 'Completions are recorded as events only'
                      : 'A2A contexts are recorded in Events'
                  }
                >
                  {tab.name} <span>—</span>
                </button>
              ) : (
                <Link
                  key={tab.id}
                  to="/sessions"
                  search={{ q, state, window, lure: tab.id || undefined }}
                  preload={false}
                  activeOptions={{ exact: true }}
                  aria-current={(lure ?? '') === tab.id ? 'page' : undefined}
                  data-selected={(lure ?? '') === tab.id}
                >
                  {tab.name} <span>{tab.count}</span>
                </Link>
              ),
            )}
          </nav>
          {!sessions.length ? (
            empty
          ) : (
            <SessionRows data={list.data} search={search} index={index} select={select} phone={phone} />
          )}
          {sessions.length > 0 && (page > 1 || hasMore) && (
            <nav className="pagination" aria-label="Session pages">
              {page > 1 && (
                <Link
                  className="button button-secondary"
                  to="/sessions"
                  search={{ ...search, page: page - 1, s: undefined }}
                >
                  Newer sessions
                </Link>
              )}
              {hasMore && (
                <Link
                  className="button button-secondary"
                  to="/sessions"
                  search={{ ...search, page: page + 1, s: undefined }}
                >
                  Older sessions
                </Link>
              )}
            </nav>
          )}
        </div>
        {!phone && selected && <SessionPreview data={list.data} index={index} select={select} search={search} />}
      </div>
    </section>
  )
}
