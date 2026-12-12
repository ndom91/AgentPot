import { infiniteQueryOptions, keepPreviousData, useQuery, useSuspenseInfiniteQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { createServerFn } from '@tanstack/react-start'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { z } from 'zod'
import { ExportDialog } from '../components/Dialogs'
import { MultiSelectFilter } from '../components/MultiSelectFilter'
import { RequestPane } from '../components/RequestPane'
import { RequestTable } from '../components/RequestTable'
import { SkeletonRows, useDelayed } from '../components/Workspace'
import { lureName, lureNames } from '../lib/event-search'
import { ALL_SET_FILTER, isSetFilterActive, type SetFilter, setFilterIncludes } from '../lib/request-filters'
import {
  eventListFilters,
  keySelection,
  normalizeRequests,
  type RequestSearch,
  requestFilters,
  requestQuery,
  windows,
} from '../lib/requests'
import '../requests.css'

const cursor = z.object({
  offset: z.int().min(0).max(100000),
  through: z.int().nonnegative(),
  now: z.int().min(0).max(8640000000000000),
})
type Cursor = z.infer<typeof cursor>

const getRequests = createServerFn({ method: 'GET' })
  .validator(requestFilters.extend({ pages: requestQuery.shape.pages, cursor: cursor.optional() }))
  .handler(async ({ data }) => {
    const { requireOperator } = await import('../server/page.server')
    await requireOperator('/events')
    const { queryRequests } = await import('../server/requests')
    const { countEvents } = await import('../server/events.mjs')
    return {
      ...queryRequests(data, data.cursor?.now, data.cursor),
      eventCount: data.cursor ? undefined : countEvents(),
    }
  })

const getDetail = createServerFn({ method: 'GET' })
  .validator(requestQuery)
  .handler(async ({ data }) => {
    const { requireOperator } = await import('../server/page.server')
    await requireOperator('/events')
    const { queryRequestDetail } = await import('../server/requests')
    return queryRequestDetail(data)
  })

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
  loaderDeps: ({ search }) => eventListFilters(search),
  gcTime: 0,
  shouldReload: false,
  loader: async ({ context, deps, location }) => {
    if (import.meta.env.SSR) return
    await context.queryClient.fetchInfiniteQuery(listQuery(deps, normalizeRequests(location.search).pages))
  },
  component: Events,
})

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
  const filters = Route.useLoaderDeps()
  const list = useSuspenseInfiniteQuery(listQuery(filters, search.pages))
  const data = list.data.pages[0]
  if (!data.days) throw new Error('Missing initial request page')
  const { eventCount, count, rawCount, same } = data
  const rows = useMemo(() => list.data.pages.flatMap((page) => page.rows), [list.data.pages])
  const [highlight, setHighlight] = useState<string>()
  const inspecting = !!(search.request || search.event) && !search.closed
  const detail = useQuery({
    queryKey: ['request', filters, search.request, search.event],
    queryFn: ({ signal }) => getDetail({ data: { ...filters, request: search.request, event: search.event }, signal }),
    enabled: inspecting,
    gcTime: 0,
    refetchOnWindowFocus: false,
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
  const showSession = setFilterIncludes(lures, 'mcp')
  return (
    <div className="requests">
      <header className="toolbar">
        <div>
          <h1 id="events-title">Events</h1>
          <span className="toolbar-count">
            {count} {lure ? `${lureName(lure)} request${count === 1 ? '' : 's'}` : count === 1 ? 'event' : 'events'} ·{' '}
            {rawCount} raw {rawCount === 1 ? 'event' : 'events'}
          </span>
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
            disabled={!active}
            className="button button-ghost"
            onClick={() => void navigate({ search: {} })}
          >
            Clear
          </button>
          <ExportDialog count={count} params={{ ...filters, at: data.now, through: data.through }} />
        </div>
      </header>
      {filters.peer && (
        <div className="request-strip">
          Peer {filters.peer} · {filters.from} – {filters.until}
        </div>
      )}
      {!!count && (
        <div className="request-strip">
          <div>
            {(same.peer || same.route || (showSession && same.session)) && 'Same for every row: '}
            {same.peer && (
              <>
                peer <b>{same.peer}</b>
              </>
            )}
            {same.route && (
              <>
                {same.peer && ' · '}route <b>{same.route}</b>
              </>
            )}
            {showSession && same.session && same.session !== '—' && (
              <>
                {(same.peer || same.route) && ' · '}
                {same.session === 'none sent' ? (
                  'no MCP session id'
                ) : (
                  <>
                    MCP session <b>{same.session}</b>
                  </>
                )}
              </>
            )}
          </div>
          <span>One row per request. Raw events are inside each request.</span>
        </div>
      )}
      <div className="request-body">
        <div className="request-list">
          {inspecting && detail.isError && (
            <p role="alert">
              Could not load request.{' '}
              <button type="button" onClick={() => void detail.refetch()}>
                Retry
              </button>
            </p>
          )}
          {inspecting && detail.data === null && (
            <p className="request-missing">Request expired or outside these filters.</p>
          )}
          {!count ? (
            <div className="empty-state">
              <h2>{eventCount ? 'No matching requests' : 'No events yet'}</h2>
              <p>{eventCount ? 'Try another search or a longer window.' : 'Decoy activity will appear here.'}</p>
            </div>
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
          {list.hasNextPage && (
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
              {list.isFetchingNextPage ? 'Loading…' : list.isFetchNextPageError ? 'Retry loading older' : 'Load older'}
            </button>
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
