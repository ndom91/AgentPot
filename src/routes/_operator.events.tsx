import {
  infiniteQueryOptions,
  keepPreviousData,
  queryOptions,
  useQuery,
  useSuspenseInfiniteQuery,
} from '@tanstack/react-query'
import { createFileRoute, notFound } from '@tanstack/react-router'
import { createServerFn } from '@tanstack/react-start'
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { ExportDialog } from '../components/Dialogs'
import { FilterChips, FilteredEvents } from '../components/FilteredEvents'
import { ListError, ListRouteError } from '../components/ListError'
import { Removed } from '../components/NotFound'
import { PageSkeleton, SkeletonRows } from '../components/PageSkeleton'
import { RequestPane } from '../components/RequestPane'
import { RequestTable } from '../components/RequestTable'
import { SelectFilter } from '../components/SelectFilter'
import { TrafficEmpty } from '../components/TrafficEmpty'
import { useDataReveal } from '../components/useDataReveal'
import { useDelayed } from '../components/useDelayed'
import { useSearchDelay } from '../components/useSearchDelay'
import { lureName } from '../lib/event-search'
import { protocolBadge } from '../lib/protocols'
import { ALL_SET_FILTER, isSetFilterActive, type SetFilter } from '../lib/request-filters'
import {
  activeFilters,
  allRequests,
  eventListFilters,
  keySelection,
  lureFilters,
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
  pendingComponent: PageSkeleton,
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
  loader: async ({ context, deps, location, cause }) => {
    if (import.meta.env.SSR) {
      if ((deps.event || deps.request) && !deps.closed && !(await context.queryClient.fetchQuery(detailQuery(deps))))
        throw notFound()
      return
    }
    if (cause !== 'stay')
      await context.queryClient.ensureInfiniteQueryData(
        listQuery(deps.filters, normalizeRequests(location.search).pages),
      )
  },
  notFoundComponent: MissingEvent,
  errorComponent: ListRouteError,
  component: Events,
})

function MissingEvent() {
  const { event, request } = Route.useSearch()
  return <Removed entity="Event" id={String(event ?? request ?? '')} />
}

function selection(filter?: SetFilter, legacy?: string): SetFilter {
  return filter ?? (legacy ? { mode: 'include', values: [legacy] } : ALL_SET_FILTER)
}
function options(values: string[], filter: SetFilter) {
  return [...new Set([...values, ...filter.values])].sort().map((value) => ({ value, label: value }))
}

function Events() {
  const navigate = Route.useNavigate()
  const search = useDeferredValue(Route.useSearch())
  const filters = useMemo(() => eventListFilters(search), [search])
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
  const inspector = useDataReveal<HTMLElement>(showDetailSkeleton)
  const results = useDataReveal(!count)
  const selected = inspecting && !showDetailSkeleton ? detail.data : null
  const showOlderSkeleton = useDelayed(list.isFetchingNextPage)
  // While the previous request is still shown, highlight the row being loaded.
  const loadedKey = detail.isPlaceholderData ? undefined : selected?.key
  const selectedKey = inspecting ? (loadedKey ?? search.request ?? selected?.key) : (highlight ?? search.request)
  const { lure, method, status, q, window: period } = search
  const lureOptions = useMemo(
    () => data.lureOptions.map((option) => ({ ...option, badge: protocolBadge(option.protocol) })),
    [data.lureOptions],
  )
  const { families, instances, matches } = lureFilters(filters)
  const lures = isSetFilterActive(families)
    ? {
        mode: 'include' as const,
        values: lureOptions.filter((o) => matches(o.protocol, o.value)).map((o) => o.value),
      }
    : instances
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
    void navigate({ search: (prev) => ({ ...eventListFilters(prev), ...patch }) })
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
          'input,select,textarea,[contenteditable],.filter-popup,.ap-filter,.account-menu,[aria-haspopup="menu"]',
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
  const extra = activeFilters(filters).filter(({ filter }) =>
    ['session', 'peer', 'from', 'until', 'experiments', 'measure', 'group', 'linked'].includes(filter),
  )
  const active =
    extra.length > 0 ||
    isSetFilterActive(lures) ||
    q ||
    isSetFilterActive(methods) ||
    statuses.mode !== 'exclude' ||
    statuses.values.length !== 1 ||
    statuses.values[0] !== '404' ||
    (period && period !== '24h')
  const warning = list.isRefetchError && (
    <ListError compact things="events" error={list.error} retry={() => void list.refetch()} />
  )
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
        </header>
        {warning}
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
            {count} {lure ? `${lureName(lure)} request${count === 1 ? '' : 's'}` : count === 1 ? 'event' : 'events'}
            {rawCount > 0 && rawCount !== count && ` · ${rawCount} raw ${rawCount === 1 ? 'event' : 'events'}`}
          </span>
          {indicator}
        </div>
        <div className="request-filters">
          <Search value={q ?? ''} onSearch={(value) => change({ q: value || undefined })} />
          <SelectFilter
            multiple
            label="Lure"
            noun="lures"
            options={lureOptions}
            value={lures}
            onChange={(v) =>
              change({
                lureIds: isSetFilterActive(v) ? v : undefined,
                lures: undefined,
                lure: undefined,
                lureId: undefined,
              })
            }
          />
          <SelectFilter
            multiple
            label="Method"
            noun="methods"
            options={options(data.methods, methods)}
            value={methods}
            onChange={(v) => change({ methods: isSetFilterActive(v) ? v : undefined, method: undefined })}
          />
          <SelectFilter
            multiple
            label="Status"
            selectedLabel={status === 'rpc' ? undefined : status}
            noun="statuses"
            options={statusOptions}
            value={statuses}
            onChange={(v) => change({ statuses: v, status: undefined })}
          />
          <SelectFilter
            label="Window"
            options={windows}
            defaultValue="24h"
            value={period}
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
      {warning}
      {count > 0 && extra.length > 0 && (
        <div className="request-strip">
          <FilterChips chips={extra} change={change} />
        </div>
      )}
      <div className="request-body" ref={results}>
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
        {inspecting && (selected || loadingDetail || detail.error) && (
          <aside ref={inspector} className="request-pane" aria-label="Request detail" aria-busy={loadingDetail}>
            {detail.error ? (
              <>
                <button type="button" className="button button-secondary" onClick={() => choose()}>
                  Close
                </button>
                <ListError compact things="event" error={detail.error} retry={() => void detail.refetch()} />
              </>
            ) : selected ? (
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
  const delay = useSearchDelay()
  useEffect(() => {
    if (input.current && document.activeElement !== input.current) input.current.value = value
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
        delay.schedule(() => onSearch(query))
      }}
    />
  )
}
