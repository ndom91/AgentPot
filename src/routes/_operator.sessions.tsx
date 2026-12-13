import { queryOptions, useSuspenseQuery } from '@tanstack/react-query'
import { createFileRoute, Link, redirect } from '@tanstack/react-router'
import { createServerFn } from '@tanstack/react-start'
import { ChevronDown, X } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { EmptyState } from '../components/EmptyState'
import { usePhone } from '../components/GridField'
import { ListError, ListRouteError } from '../components/ListError'
import { SessionPreview } from '../components/sessions/Preview'
import { SessionRows } from '../components/sessions/Rows'
import { NoSessionMatch, TrafficEmpty } from '../components/TrafficEmpty'
import { useShell } from '../components/useShell'
import { type SessionSearch, windows } from '../lib/sessions'

function sessionSearch(input: Record<string, unknown>): SessionSearch {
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

function sessionsQuery(search: SessionSearch) {
  return queryOptions({
    queryKey: ['sessions', search],
    queryFn: ({ signal }) => getSessions({ data: search, signal }),
    staleTime: 10000,
    refetchInterval: (query) => (query.state.data?.sessions.length ? 60000 : 10000),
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
  loaderDeps: ({ search: { q, page, lure, state, window } }) => ({ q, page, lure, state, window }),
  gcTime: 0,
  shouldReload: false,
  loader: async ({ context, deps }) => {
    if (!import.meta.env.SSR) await context.queryClient.fetchQuery(sessionsQuery(deps))
  },
  component: SessionList,
  errorComponent: ListRouteError,
})

function Filters({ phone }: { phone: boolean }) {
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const dialog = useRef<HTMLDialogElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  function apply(form: HTMLFormElement) {
    clearTimeout(timer.current)
    const values = Object.fromEntries(new FormData(form))
    void navigate({ search: sessionSearch({ ...values, lure: search.lure }), replace: true })
    dialog.current?.close()
  }
  const form = (
    <form
      className="sl-filters"
      aria-label="Filter sessions"
      onSubmit={(event) => {
        event.preventDefault()
        apply(event.currentTarget)
      }}
      onChange={(event) => {
        if (phone) return
        const el = event.currentTarget
        if (event.target instanceof HTMLSelectElement) apply(el)
        else {
          clearTimeout(timer.current)
          timer.current = setTimeout(() => apply(el), 250)
        }
      }}
    >
      <label className="ap-filter">
        State
        <select key={search.state ?? 'all'} name="state" defaultValue={search.state ?? 'all'}>
          <option value="all">All</option>
          <option value="open">Open</option>
          <option value="expired">Expired</option>
        </select>
        <ChevronDown size={12} aria-hidden="true" />
      </label>
      <label className="ap-filter">
        Window
        <select key={search.window ?? '7d'} name="window" defaultValue={search.window ?? '7d'}>
          {Object.entries(windows).map(([v, label]) => (
            <option key={v} value={v}>
              {label}
            </option>
          ))}
        </select>
        <ChevronDown size={12} aria-hidden="true" />
      </label>
      <input
        name="q"
        type="search"
        defaultValue={search.q}
        maxLength={128}
        ref={(el) => {
          if (el && document.activeElement !== el) el.value = search.q ?? ''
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
        onClose={() => dialog.current?.querySelector('form')?.reset()}
      >
        <div>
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

function SessionList() {
  const list = useSuspenseQuery(sessionsQuery(Route.useLoaderDeps()))
  const { sessions, hasMore, countsByLure, wider } = list.data
  const shell = useShell()
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const phone = usePhone()
  const { page = 1, q, lure, state, window } = search
  const index = Math.max(
    0,
    sessions.findIndex((row) => row.key === search.s),
  )
  const selected = sessions[index]?.key
  useEffect(() => {
    if (!phone && selected && selected !== search.s)
      void navigate({ search: (prev) => ({ ...prev, s: selected }), replace: true, resetScroll: false })
  }, [navigate, selected, search.s, phone])
  function select(i: number) {
    const row = sessions[i]
    if (!row) return
    void navigate({ search: { ...search, s: row.key }, replace: true, resetScroll: false })
  }
  if (list.error) return <ListError things="sessions" error={list.error} retry={() => void list.refetch()} />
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
      <div className="sl-layout">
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
