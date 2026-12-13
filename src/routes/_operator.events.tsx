import { keepPreviousData, queryOptions, useQuery, useQueryClient, useSuspenseQuery } from '@tanstack/react-query'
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
import { getRequests } from '../server/request-list'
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
  return queryOptions({
    queryKey: ['requests', filters, pages],
    staleTime: 5000,
    gcTime: pages > 1 ? 10_000 : 60_000,
    queryFn: ({ signal }) => getRequests({ data: { ...filters, pages }, signal }),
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
      await context.queryClient.ensureQueryData(listQuery(deps.filters, normalizeRequests(location.search).pages))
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
  const client = useQueryClient()
  const navigate = Route.useNavigate()
  const search = useDeferredValue(Route.useSearch())
  const filters = useMemo(() => eventListFilters(search), [search])
  const [scrolled, setScrolled] = useState(false)
  // Hold the current snapshot while reading older events so new rows don't shift the list.
  const follow = !filters.until && !scrolled
  const list = useSuspenseQuery({
    ...listQuery(filters, search.pages),
    refetchInterval: follow ? 10000 : false,
    refetchOnWindowFocus: !scrolled,
  })
  const live = follow && !list.isPaused
  const data = list.data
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
  const rows = data.rows
  // Append against the original snapshot, then seed the new URL depth.
  // Restores and live refreshes fetch that depth in a single request.
  const cursor = { offset: rows.length, through: data.through, now: data.now }
  const older = useQuery({
    queryKey: ['requests', filters, cursor],
    queryFn: ({ signal }) => getRequests({ data: { ...filters, cursor }, signal }),
    enabled: false,
    gcTime: 0,
  })
  async function loadOlder() {
    const url = window.location.href
    const result = await older.refetch()
    if (
      !result.isSuccess ||
      url !== window.location.href ||
      client.getQueryData(listQuery(filters, search.pages).queryKey) !== data
    )
      return
    const next = result.data
    const pages = (search.pages ?? 1) + 1
    client.setQueryData(listQuery(filters, pages).queryKey, {
      ...data,
      rows: rows.concat(next.rows),
      count: next.count,
    })
    void navigate({ search: (prev) => ({ ...prev, pages }), resetScroll: false, replace: true })
  }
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
  const showOlderSkeleton = useDelayed(older.isFetching, 500)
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
        <div
          className="request-list"
          onScroll={(event) => {
            const away = !!count && event.currentTarget.scrollTop > 0
            if (scrolled && !away && !filters.until && search.pages && search.pages > 1)
              void navigate({ search: (prev) => ({ ...prev, pages: undefined }), resetScroll: false, replace: true })
            setScrolled(away)
          }}
        >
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
          {older.isError ? (
            <ListError compact things="older events" error={older.error} retry={loadOlder} />
          ) : (
            rows.length < count && (
              <button
                type="button"
                className="button button-secondary load-older"
                disabled={list.isFetching || older.isFetching}
                onClick={loadOlder}
              >
                {older.isFetching ? 'Loading…' : 'Load older'}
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
