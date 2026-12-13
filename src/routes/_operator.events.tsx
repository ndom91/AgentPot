import {
  infiniteQueryOptions,
  keepPreviousData,
  queryOptions,
  useQuery,
  useSuspenseInfiniteQuery,
} from '@tanstack/react-query'
import { createFileRoute, notFound } from '@tanstack/react-router'
import { createServerFn } from '@tanstack/react-start'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ExportDialog } from '../components/Dialogs'
import { FilteredEvents } from '../components/FilteredEvents'
import { ListError, ListRouteError } from '../components/ListError'
import { MultiSelectFilter } from '../components/MultiSelectFilter'
import { Removed } from '../components/NotFound'
import { RequestPane } from '../components/RequestPane'
import { RequestTable } from '../components/RequestTable'
import { TrafficEmpty } from '../components/TrafficEmpty'
import { useDelayed } from '../components/useDelayed'
import { SkeletonRows } from '../components/Workspace'
import { lureName, lureNames } from '../lib/event-search'
import { ALL_SET_FILTER, isSetFilterActive, type SetFilter } from '../lib/request-filters'
import {
  allRequests,
  eventListFilters,
  keySelection,
  normalizeRequests,
  type RequestSearch,
  requestQuery,
  windows,
} from '../lib/requests'
import { type Cursor, getRequests } from '../server/request-list'
import '../requests.css'

const getDetail = createServerFn({ method: 'GET' })
  .validator(requestQuery)
  .handler(async ({ data }) => {
    const { requireOperator } = await import('../server/page.server')
    await requireOperator('/events')
    const { queryRequestDetail } = await import('../server/requests')
    return queryRequestDetail(data)
  })

function detailQuery({ request, event }: RequestSearch) {
  return queryOptions({
    queryKey: ['request', request, event],
    queryFn: ({ signal }) => getDetail({ data: { ...allRequests, request, event }, signal }),
    gcTime: import.meta.env.SSR ? Infinity : 0,
    staleTime: 5000,
    refetchOnWindowFocus: false,
  })
}

function listQuery(filters: RequestSearch, pages = 1) {
  return infiniteQueryOptions({
    queryKey: ['requests', filters],
    staleTime: 5000,
    initialPageParam: { pages } as Cursor | { pages: number },
    queryFn: ({ signal, pageParam }) =>
      getRequests({ data: { ...filters, ...('pages' in pageParam ? pageParam : { cursor: pageParam }) }, signal }),
    getNextPageParam: ({ offset, rows, count, through, now }) =>
      offset + rows.length < count ? { offset: offset + rows.length, through, now } : undefined,
  })
}

export const Route = createFileRoute('/_operator/events')({
  head: () => ({ meta: [{ title: 'Events · AgentPot' }] }),
  validateSearch: normalizeRequests,
  loaderDeps: ({ search }) => ({
    filters: eventListFilters(search),
    request: search.request,
    event: search.event,
    closed: search.closed,
  }),
  gcTime: 0,
  shouldReload: false,
  loader: async ({ context, deps, location }) => {
    if (import.meta.env.SSR) {
      if ((deps.event || deps.request) && !deps.closed && !(await context.queryClient.fetchQuery(detailQuery(deps))))
        throw notFound()
      return
    }
    await context.queryClient.fetchInfiniteQuery(listQuery(deps.filters, normalizeRequests(location.search).pages))
  },
  notFoundComponent: MissingEvent,
  errorComponent: ListRouteError,
  component: Events,
})

function MissingEvent() {
  const { event, request } = Route.useSearch()
  return <Removed entity="Event" id={String(event ?? request ?? '')} />
}

const lureOptions = Object.entries(lureNames).map(([value, label]) => ({ value, label }))
function selection(filter?: SetFilter, legacy?: string): SetFilter {
  return filter ?? (legacy ? { mode: 'include', values: [legacy] } : ALL_SET_FILTER)
}
function options(values: string[], filter: SetFilter) {
  return [...new Set([...values, ...filter.values])].sort().map((value) => ({ value, label: value }))
}

function Events() {
  const navigate = Route.useNavigate()
  const search = Route.useSearch()
  const { filters } = Route.useLoaderDeps()
  const [scrolled, setScrolled] = useState(false)
  // Hold the current snapshot while reading older events so new rows don't shift the list.
  const follow = !filters.until && !scrolled
  const list = useSuspenseInfiniteQuery({
    ...listQuery(filters, search.pages),
    refetchInterval: follow ? 10000 : false,
    refetchOnWindowFocus: !scrolled,
  })
  const live = follow && !list.isPaused
  const data = list.data.pages[0]
  if (!data.days) throw new Error('Missing initial request page')
  const { eventCount, count, rawCount, same } = data
  useEffect(() => {
    if (!count) setScrolled(false)
  }, [count])
  const indicator = !filters.until && (
    <span
      className="request-live"
      data-live={live}
      role="status"
      title={scrolled ? 'Scroll to the top to resume live updates' : live ? 'Updates every 10 seconds' : undefined}
    >
      {live ? 'Live' : 'Paused'}
    </span>
  )
  const rows = useMemo(() => list.data.pages.flatMap((page) => page.rows), [list.data.pages])
  const [highlight, setHighlight] = useState<string>()
  const inspecting = !!(search.request || search.event) && !search.closed
  const detail = useQuery({
    ...detailQuery(search),
    enabled: inspecting,
    // Keep the previous request on screen while the next one loads, so quick
    // switches swap content in place instead of flashing an empty pane.
    placeholderData: keepPreviousData,
  })
  const loadingDetail = inspecting && (detail.isPending || detail.isPlaceholderData)
  const showDetailSkeleton = useDelayed(loadingDetail, 500)
  const selected = inspecting && !showDetailSkeleton ? detail.data : null
  const showOlderSkeleton = useDelayed(list.isFetchingNextPage)
  // While the previous request is still shown, highlight the row being loaded.
  const loadedKey = detail.isPlaceholderData ? undefined : selected?.key
  const selectedKey = inspecting ? (loadedKey ?? search.request ?? selected?.key) : (highlight ?? search.request)
  const { lure, method, status, q, window: period } = search
  const lures = selection(filters.lures, lure)
  const methods = selection(filters.methods, method)
  const statuses =
    status && status !== 'rpc'
      ? { mode: 'include' as const, values: data.statuses.filter((code) => code.startsWith(status[0])) }
      : selection(filters.statuses, status)
  const statusOptions = options(data.statuses, statuses).map(({ value }) => ({
    value,
    label: value === 'rpc' ? 'JSON-RPC error' : value === 'none' ? 'No status' : value,
  }))
  const change = (patch: RequestSearch) => {
    setHighlight(undefined)
    void navigate({ search: { ...filters, ...patch } })
  }
  const openRequest = useCallback(
    (request?: string) => {
      setHighlight(undefined)
      void navigate({
        search: { ...filters, pages: search.pages, request },
        resetScroll: false,
      })
    },
    [navigate, filters, search.pages],
  )
  function choose(request?: string, closed = false) {
    if (closed || (!request && !inspecting && !search.request)) {
      setHighlight(request)
      return
    }
    openRequest(request)
  }
  useEffect(() => {
    function handle(e: KeyboardEvent) {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || document.querySelector('dialog[open]')) return
      const target = e.target as HTMLElement
      if (
        target.closest(
          'input,select,textarea,[contenteditable],.multi-popup,.multi-trigger,.account-menu,[aria-haspopup="menu"]',
        )
      )
        return
      if (e.key === 'Enter' && target.closest('button,a,summary')) return
      const focused = target.closest<HTMLTableRowElement>('.request-row')
      const index = focused
        ? rows.findIndex((r) => r.key === focused.dataset.request)
        : rows.findIndex((r) => r.key === selectedKey)
      const next = keySelection(e.key, index, rows.length)
      if (next === undefined) return
      e.preventDefault()
      if (next === 'close' && (selectedKey || inspecting)) choose()
      else if (next === 'open') choose(selectedKey)
      else if (typeof next === 'number') choose(rows[next].key, !inspecting)
    }
    document.addEventListener('keydown', handle)
    return () => document.removeEventListener('keydown', handle)
  })
  const active =
    filters.session ||
    filters.lureId ||
    filters.peer ||
    filters.from ||
    filters.until ||
    isSetFilterActive(lures) ||
    q ||
    isSetFilterActive(methods) ||
    statuses.mode !== 'exclude' ||
    statuses.values.length !== 1 ||
    statuses.values[0] !== '404' ||
    (period && period !== '24h')
  if (list.error && !list.isFetchNextPageError)
    return <ListError things="events" error={list.error} retry={() => void list.refetch()} />
  if (inspecting && detail.error)
    return <ListError things="event" error={detail.error} retry={() => void detail.refetch()} />
  if (inspecting && detail.data === null && !loadingDetail) return <MissingEvent />
  if (!count && !data.relaxed?.some((r) => r.count > 0) && !inspecting)
    return (
      <div className="requests">
        <header className="toolbar empty-head">
          <div className="request-heading">
            <h1>Events</h1>
            <span className="toolbar-count">0 recorded</span>
            {indicator}
          </div>
          <p className="empty-hint">Filters appear once there's something to filter.</p>
        </header>
        <div className="request-list">
          <TrafficEmpty />
        </div>
      </div>
    )
  return (
    <div className="requests">
      <header className="toolbar">
        <div className="request-heading">
          <h1 id="events-title">Events</h1>
          <span className="toolbar-count">
            {count} {lure ? `${lureName(lure)} request${count === 1 ? '' : 's'}` : count === 1 ? 'event' : 'events'} ·{' '}
            {rawCount} raw {rawCount === 1 ? 'event' : 'events'}
          </span>
          {indicator}
        </div>
        <div className="request-filters">
          <Search value={q ?? ''} onSearch={(value) => change({ q: value || undefined })} />
          <MultiSelectFilter
            aria-label="Lure"
            noun="lures"
            options={lureOptions}
            value={lures}
            onChange={(v) =>
              change({ lures: isSetFilterActive(v) ? v : undefined, lure: undefined, lureId: undefined })
            }
          />
          <MultiSelectFilter
            aria-label="Method"
            noun="methods"
            options={options(data.methods, methods)}
            value={methods}
            onChange={(v) => change({ methods: isSetFilterActive(v) ? v : undefined, method: undefined })}
          />
          <MultiSelectFilter
            aria-label="Status"
            selectedLabel={status === 'rpc' ? undefined : status}
            noun="statuses"
            options={statusOptions}
            value={statuses}
            onChange={(v) => change({ statuses: v, status: undefined })}
          />
          <Filter
            label="Window"
            options={windows}
            value={period ?? '24h'}
            onChange={(v) => change({ window: v as RequestSearch['window'] })}
          />
          <button
            type="button"
            disabled={!active || !count}
            className="button button-ghost"
            onClick={() => void navigate({ search: {} })}
          >
            Clear
          </button>
          <ExportDialog count={count} params={{ ...filters, at: data.now, through: data.through }} />
        </div>
      </header>
      {(filters.peer || filters.session) && (
        <div className="request-strip">
          {filters.session && (filters.session === 'none' ? 'Without a session' : `Session ${filters.session}`)}
          {filters.peer && `${filters.session ? ' · ' : ''}Peer ${filters.peer}`}
          {(filters.from || filters.until) && ` · ${filters.from ?? ''} – ${filters.until ?? ''}`}
        </div>
      )}
      <div className="request-body">
        <div className="request-list" onScroll={(event) => setScrolled(!!count && event.currentTarget.scrollTop > 0)}>
          {!count ? (
            data.relaxed && (
              <FilteredEvents filters={filters} relaxed={data.relaxed} inWindow={eventCount} change={change} />
            )
          ) : (
            <RequestTable
              rows={rows}
              days={data.days}
              same={same}
              lure={lure}
              selected={selectedKey}
              choose={openRequest}
            />
          )}
          {showOlderSkeleton && <SkeletonRows count={3} />}
          {list.isFetchNextPageError ? (
            <ListError compact things="older events" error={list.error} retry={() => void list.fetchNextPage()} />
          ) : (
            list.hasNextPage && (
              <button
                type="button"
                className="button button-secondary load-older"
                disabled={list.isFetching}
                onClick={async () => {
                  const url = window.location.href
                  const result = await list.fetchNextPage()
                  if (result.isSuccess && url === window.location.href) {
                    const pages = Math.ceil(result.data.pages.reduce((sum, page) => sum + page.rows.length, 0) / 50)
                    void navigate({
                      search: (prev) => ({ ...prev, pages }),
                      resetScroll: false,
                      replace: true,
                    })
                  }
                }}
              >
                {list.isFetchingNextPage ? 'Loading…' : 'Load older'}
              </button>
            )
          )}
        </div>
        {inspecting && (selected || loadingDetail) && (
          <aside className="request-pane" aria-label="Request detail" aria-busy={loadingDetail}>
            {selected ? (
              <RequestPane key={selected.key} row={selected} close={() => choose()} />
            ) : (
              <>
                <span className="sr-only">Loading request…</span>
                <button type="button" className="button button-secondary" onClick={() => choose()}>
                  Close
                </button>
                {showDetailSkeleton && <SkeletonRows count={8} />}
              </>
            )}
          </aside>
        )}
      </div>
    </div>
  )
}

function Search({ value, onSearch }: { value: string; onSearch: (value: string) => void }) {
  const input = useRef<HTMLInputElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => {
    if (input.current && document.activeElement !== input.current) input.current.value = value
    return () => clearTimeout(timer.current)
  }, [value])
  return (
    <input
      ref={input}
      type="search"
      aria-label="Method, path or event #"
      placeholder="Method, path or event #"
      maxLength={256}
      defaultValue={value}
      onChange={(e) => {
        const query = e.currentTarget.value
        clearTimeout(timer.current)
        timer.current = setTimeout(() => onSearch(query), 250)
      }}
    />
  )
}

function Filter({
  label,
  options,
  value,
  onChange,
}: {
  label: string
  options: Record<string, string>
  value?: string
  onChange: (value: string | undefined) => void
}) {
  return (
    <label className="ap-filter" data-active={!!value && value !== '24h'}>
      {label}
      <select value={value ?? ''} onChange={(e) => onChange(e.currentTarget.value || undefined)}>
        {Object.entries(options).map(([k, v]) => (
          <option key={k} value={k}>
            {v}
          </option>
        ))}
      </select>
      <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
        <path d="m2 3.5 3 3 3-3" stroke="currentColor" />
      </svg>
    </label>
  )
}
