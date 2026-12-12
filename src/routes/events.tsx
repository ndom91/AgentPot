import { createFileRoute } from '@tanstack/react-router'
import { createServerFn } from '@tanstack/react-start'
import { useEffect, useRef } from 'react'
import { AppLayout } from '../components/AppLayout'
import { RequestPane } from '../components/RequestPane'
import { RequestTable } from '../components/RequestTable'
import { lureName, lureNames } from '../lib/event-search'
import {
  keySelection,
  normalizeRequests,
  type RequestSearch,
  requestFilters,
  requestQuery,
  statuses,
  windows,
} from '../lib/requests'
import '../requests.css'

const getRequests = createServerFn({ method: 'GET' })
  .validator(requestQuery)
  .handler(async ({ data }) => {
    const { operatorPage } = await import('../server/page.server')
    const params = new URLSearchParams()
    for (const [key, value] of Object.entries(data)) if (value !== undefined) params.set(key, String(value))
    const layout = await operatorPage(`/events?${params}`)
    const { queryRequests } = await import('../server/requests')
    return { layout, ...queryRequests(data) }
  })

export const Route = createFileRoute('/events')({
  head: () => ({ meta: [{ title: 'Events · AgentPot' }] }),
  validateSearch: normalizeRequests,
  loaderDeps: ({ search }) => search,
  gcTime: 0,
  loader: { staleReloadMode: 'blocking', handler: ({ deps }) => getRequests({ data: deps }) },
  component: Events,
})

function Events() {
  const data = Route.useLoaderData()
  const { layout, rows, count, rawCount, selected, selectedKey, same } = data
  const navigate = Route.useNavigate()
  const search = Route.useSearch()
  const { lure, method, status, q, window: period } = search
  const filters = requestFilters.parse(search)
  const change = (patch: RequestSearch) => void navigate({ search: { ...filters, ...patch } })
  function choose(request?: string, closed = false) {
    void navigate({
      search: { ...filters, pages: search.pages, request, closed: closed || undefined },
      resetScroll: false,
      replace: closed,
    })
  }
  useEffect(() => {
    function handle(e: KeyboardEvent) {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || document.querySelector('dialog[open]')) return
      const target = e.target as HTMLElement
      if (target.closest('input,select,textarea,[contenteditable]')) return
      if (e.key === 'Enter' && target.closest('button,a,summary')) return
      const next = keySelection(
        e.key,
        rows.findIndex((r) => r.key === selectedKey),
        rows.length,
      )
      if (next === undefined) return
      e.preventDefault()
      if (next === 'close' && selectedKey) choose()
      else if (next === 'open') choose(selectedKey)
      else if (typeof next === 'number') choose(rows[next].key, !selected)
    }
    document.addEventListener('keydown', handle)
    return () => document.removeEventListener('keydown', handle)
  })
  const dialog = useRef<HTMLDialogElement>(null)
  const active = lure || q || method || status || (period && period !== '24h')
  const showSession = !lure || lure === 'mcp'
  return (
    <AppLayout {...layout}>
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
            <Filter
              label="Lure"
              options={{ '': 'All lures', ...lureNames }}
              value={lure}
              onChange={(v) => change({ lure: v as RequestSearch['lure'] })}
            />
            <Filter
              label="Method"
              options={{
                '': 'Any',
                ...Object.fromEntries([...data.methods, ...(method ? [method] : [])].map((m) => [m, m])),
              }}
              value={method}
              onChange={(v) => change({ method: v })}
            />
            <Filter
              label="Status"
              options={{ '': 'Any', ...statuses }}
              value={status}
              onChange={(v) => change({ status: v as RequestSearch['status'] })}
            />
            <Filter
              label="Window"
              options={windows}
              value={period ?? '24h'}
              onChange={(v) => change({ window: v as RequestSearch['window'] })}
            />
            {active && (
              <button type="button" className="button button-ghost" onClick={() => void navigate({ search: {} })}>
                Clear
              </button>
            )}
            <button
              type="button"
              className="button button-secondary"
              disabled={!count}
              onClick={() => dialog.current?.showModal()}
            >
              Export {count}…
            </button>
          </div>
          <dialog className="confirm-dialog" ref={dialog} aria-labelledby="export-heading">
            <form action="/api/export" method="get" onSubmit={() => dialog.current?.close()}>
              <h2 id="export-heading">
                Export {count} {count === 1 ? 'request' : 'requests'}
              </h2>
              <p>Exports include visitor-supplied text and may contain secrets that redaction missed.</p>
              {Object.entries(filters).map(
                ([key, value]) => value !== undefined && <input key={key} type="hidden" name={key} value={value} />,
              )}
              <input type="hidden" name="at" value={data.now} />
              <input type="hidden" name="through" value={data.through} />
              <label>
                Format
                <select name="format">
                  <option value="json">JSON</option>
                  <option value="jsonl">JSONL</option>
                </select>
              </label>
              <label className="raw-toggle">
                <input type="checkbox" name="raw" value="1" />
                Include raw events and captured content
              </label>
              <div className="dialog-actions">
                <button type="button" className="button button-secondary" onClick={() => dialog.current?.close()}>
                  Cancel
                </button>
                <button className="button download" type="submit">
                  Download
                </button>
              </div>
            </form>
          </dialog>
        </header>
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
            {(search.request || search.event) && !selectedKey && (
              <p className="request-missing">Request expired or outside these filters.</p>
            )}
            {!count ? (
              <div className="empty-state">
                <h2>{layout.eventCount ? 'No matching requests' : 'No events yet'}</h2>
                <p>
                  {layout.eventCount ? 'Try another search or a longer window.' : 'Decoy activity will appear here.'}
                </p>
              </div>
            ) : (
              <RequestTable
                rows={rows}
                days={data.days}
                same={same}
                lure={lure}
                selected={selectedKey}
                choose={choose}
              />
            )}
            {count > rows.length && (
              <button
                type="button"
                className="button button-secondary load-older"
                onClick={() =>
                  void navigate({ search: { ...search, pages: (search.pages ?? 1) + 1 }, resetScroll: false })
                }
              >
                Load older
              </button>
            )}
          </div>
          {selected && <RequestPane key={selected.key} row={selected} close={() => choose()} />}
        </div>
      </div>
    </AppLayout>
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
