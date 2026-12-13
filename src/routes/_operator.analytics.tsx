import { keepPreviousData, queryOptions, useQuery } from '@tanstack/react-query'
import { createFileRoute, Link } from '@tanstack/react-router'
import { Component, type ReactNode, useContext, useEffect, useRef, useState } from 'react'
import { Breakdowns, exportTables, Journeys, Lures } from '../components/analytics/Tables'
import { Traffic } from '../components/analytics/Traffic'
import { EmptyState } from '../components/EmptyState'
import { PHONE_QUERY, usePhone } from '../components/GridField'
import { ListError } from '../components/ListError'
import { Copy } from '../components/lures/Common'
import { PageSkeleton } from '../components/PageSkeleton'
import { SelectFilter } from '../components/SelectFilter'
import { ListenerContext } from '../components/SidebarStatus'
import { Switch } from '../components/Switch'
import { Tooltip } from '../components/Tooltip'
import {
  analyticsQuery,
  change,
  dates,
  day,
  evidence,
  iso,
  num,
  type Options,
  options,
  type Props,
  type Protocol,
  protocols,
  stamp,
} from '../lib/analytics'
import { loadPage } from '../lib/operator-cache'
import '../analytics.css'

export const Route = createFileRoute('/_operator/analytics')({
  pendingComponent: PageSkeleton,
  head: () => ({ meta: [{ title: 'Analytics · AgentPot' }] }),
  validateSearch: (raw): Options => options.safeParse(raw).data ?? {},
  preloadStaleTime: 0,
  loader: {
    staleReloadMode: 'blocking',
    handler: async ({ context, cause, location }) => {
      if (import.meta.env.SSR || cause !== 'enter') return
      // The first render must use the exact same time range as the navigation request.
      const now = Date.now()
      const search = options.safeParse(location.search).data ?? {}
      const { query } = analyticsReport(search, now, matchMedia(PHONE_QUERY).matches)
      await loadPage(context.queryClient, query)
      return now
    },
  },
  component: Analytics,
})
const ranges = { '24h': 1, '7d': 7, '30d': 30 }
class SectionBoundary extends Component<
  { name: string; data: Props['data']; children: ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null }
  static getDerivedStateFromError(error: Error) {
    return { error }
  }
  componentDidUpdate(previous: this['props']) {
    if (this.state.error && previous.data !== this.props.data) this.setState({ error: null })
  }
  render() {
    return this.state.error ? (
      <ListError
        compact
        things={this.props.name}
        error={this.state.error}
        retry={() => this.setState({ error: null })}
      />
    ) : (
      this.props.children
    )
  }
}
function analyticsReport(search: Options, now: number, phone: boolean) {
  const period = search.period ?? '7d'
  const to = search.to ?? iso(now),
    from = search.from ?? iso(now - day * (period === 'custom' ? 7 : ranges[period]))
  const span = Date.parse(to) - Date.parse(from)
  const bucket =
    phone && span > day ? 'day' : (search.bucket ?? (span <= day ? '10m' : span <= 7 * day ? 'hour' : 'day'))
  const params = new URLSearchParams({
    from,
    to,
    bucket,
    compare: String(search.compare ?? 1),
    experiments: search.experiments ?? 'exclude',
  })
  if (search.protocol) params.set('protocol', search.protocol)
  if (search.lure) params.set('lure', search.lure)
  const key = params.toString()
  const query = queryOptions({
    queryKey: ['analytics', key],
    staleTime: 1000,
    queryFn: async ({ signal }) => {
      const response = await fetch(`/api/analytics?${key}`, { signal })
      const body = await response.json()
      if (!response.ok) throw new Error(body.id ?? body.error)
      return body as Props['data']
    },
  })
  return { query, from, to }
}

function Analytics() {
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const phone = usePhone()
  const initialTime = Route.useLoaderData()
  const [now] = useState(() => initialTime ?? Date.now())
  const { query: report, from, to } = analyticsReport(search, now, phone)
  useEffect(() => {
    if (!search.from || !search.to)
      void navigate({ search: { ...search, from, to }, replace: true, resetScroll: false, viewTransition: false })
  }, [search, from, to, navigate])
  const query = useQuery({
    ...report,
    retryOnMount: false,
    placeholderData: keepPreviousData,
    enabled: !import.meta.env.SSR,
    refetchOnWindowFocus: false,
  })
  // React Query clears the error as soon as a retry starts. Keep its panel mounted until the result arrives.
  const [retryError, setRetryError] = useState<Error | null>(null)
  const error = query.error ?? retryError
  if (error && !query.data)
    return (
      <ListError
        things="analytics"
        error={error}
        retrying={!!retryError}
        retry={async () => {
          setRetryError(error)
          await query.refetch()
          setRetryError(null)
        }}
      />
    )
  const data = query.data
  if (!data)
    return (
      <div className="an" aria-busy="true">
        <h1 className="toolbar">Analytics</h1>
        {[84, 126, 444, 350, 240, 260].map((h) => (
          <div className="an-loading" data-chart={h === 444} key={h} style={{ height: h }} />
        ))}
      </div>
    )
  function update(patch: Options) {
    void navigate({ search: { ...search, from, to, ...patch }, resetScroll: false, replace: true })
  }
  // Bucket and comparison changes keep the same evidence links and chart controls.
  const scopeChanged =
    data.range.from !== from ||
    data.range.to !== to ||
    data.range.protocol !== search.protocol ||
    data.range.lure !== search.lure ||
    data.range.experiments !== (search.experiments ?? 'exclude')
  const props = { data, phone, search, update }
  return (
    <div className="an">
      <header className="toolbar">
        <div>
          <h1>Analytics</h1>
          <span className="toolbar-count">{dates(from, to)} · UTC</span>
        </div>
        <button
          className="button button-secondary"
          disabled={query.isPlaceholderData || (!data.metrics.current.coverage && !data.metrics.current.requests)}
          type="button"
          onClick={() => exportTables(data)}
        >
          Export CSV
        </button>
      </header>
      {query.isRefetchError && (
        <ListError compact things="analytics" error={query.error} retry={() => void query.refetch()} />
      )}
      <Controls {...props} />
      {data.retainedFrom === null ? (
        <Waiting {...props} />
      ) : !data.metrics.current.coverage && !data.metrics.current.requests ? (
        <EmptyState
          kind="filtered"
          title="No retained data for this interval"
          lead="Choose a range with retained traffic to see patterns and comparisons."
        />
      ) : (
        <div aria-busy={query.isPlaceholderData} inert={query.isPlaceholderData && scopeChanged}>
          {(
            [
              ['metrics', Metrics],
              ['traffic', Traffic],
              ['protocol journeys', Journeys],
              ['lures', Lures],
              ['breakdowns', Breakdowns],
            ] as const
          ).map(([name, Section]) => (
            <SectionBoundary name={name} data={data} key={name}>
              <Section {...props} />
            </SectionBoundary>
          ))}
          <footer>Counts describe requests, not identities or intent.</footer>
        </div>
      )}
    </div>
  )
}
function Controls({ data, phone, search, update }: Props) {
  const custom = useRef<HTMLDialogElement>(null),
    sheet = useRef<HTMLDialogElement>(null)
  const { range: r, metrics, experiments, retainedFrom } = data
  const reset = { selection: undefined, pair: undefined, chart: undefined }
  const include = (
    <label>
      <Switch
        label="Include experiments"
        on={search.experiments === 'include'}
        change={(enabled) => update({ experiments: enabled ? 'include' : 'exclude' })}
      />{' '}
      Include, labelled
    </label>
  )
  const filters = (
    <>
      <SelectFilter
        label="Protocol"
        portalContainer={phone ? sheet : undefined}
        value={search.protocol}
        options={{ '': 'All protocols', ...protocols }}
        onChange={(protocol) => update({ ...reset, protocol: protocol as Protocol | undefined, lure: undefined })}
      />
      <SelectFilter
        label="Lure"
        searchable
        portalContainer={phone ? sheet : undefined}
        value={search.lure}
        options={{
          '': 'All lures',
          ...Object.fromEntries(
            data.registry
              .filter((l) => !search.protocol || l.kind === search.protocol)
              .map((l) => [l.id, l.enabled ? l.name : `${l.name} (off)`]),
          ),
        }}
        onChange={(lure) => update({ ...reset, lure })}
      />
    </>
  )
  return (
    <fieldset disabled={retainedFrom === null}>
      <div className="an-line">
        <div className="an-seg">
          {(['24h', '7d', '30d', 'custom'] as const).map((period) => (
            <button
              type="button"
              key={period}
              aria-pressed={(search.period ?? '7d') === period}
              onClick={() => {
                if (period === 'custom') return custom.current?.showModal()
                const end = Date.now()
                update({
                  period,
                  to: iso(end),
                  from: iso(end - day * ranges[period]),
                  bucket: undefined,
                  selection: undefined,
                })
              }}
            >
              {period === 'custom' ? 'Custom…' : period.replace(/([dh])/, ' $1')}
            </button>
          ))}
        </div>
        <dialog ref={custom}>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              const values = new FormData(e.currentTarget)
              const from = `${values.get('from')}T00:00:00.000Z`,
                to = iso(Date.parse(String(values.get('to'))) + day)
              if (!analyticsQuery.safeParse({ from, to, bucket: 'day' }).success) {
                e.currentTarget.querySelector('output')!.textContent = 'Choose 1 to 366 days.'
                return
              }
              update({ period: 'custom', from, to, bucket: undefined, selection: undefined })
              custom.current?.close()
            }}
          >
            <b>Custom range · UTC</b>
            <label>
              From <input required type="date" name="from" defaultValue={r.from.slice(0, 10)} />
            </label>
            <label>
              Through{' '}
              <input
                required
                type="date"
                name="to"
                max={iso(Date.now()).slice(0, 10)}
                defaultValue={iso(Date.parse(r.to) - 1).slice(0, 10)}
              />
            </label>
            <output />
            <button type="submit">Apply</button>
            <button type="button" onClick={() => custom.current?.close()}>
              Cancel
            </button>
          </form>
        </dialog>
        {phone ? (
          <>
            <button type="button" onClick={() => sheet.current?.showModal()}>
              Filters · {[search.protocol, search.lure, search.experiments === 'include'].filter(Boolean).length}
            </button>
            <dialog ref={sheet}>
              <form method="dialog">
                {filters}
                {include}
                <button type="submit">Done</button>
              </form>
            </dialog>
          </>
        ) : (
          filters
        )}
        <label>
          <Switch
            label="Compare with previous period"
            disabled={!metrics.comparison}
            on={!!metrics.comparison && search.compare !== 0}
            change={(enabled) => update({ compare: Number(enabled) })}
          />{' '}
          Compare {phone ? '' : `with ${dates(r.previous.from, r.from)}`}
          {!metrics.comparison && ' · nothing retained for it'}
        </label>
        <small>UTC · {retainedFrom ? `retained data from ${stamp(retainedFrom)} UTC` : 'nothing retained'}</small>
      </div>
      <div className="an-line an-note">
        <span>
          {r.experiments === 'include' ? 'Including' : 'Excluding'} traffic from known experiments{' '}
          {experiments.ids.map((id) => `R-${String(id).padStart(3, '0')}`).join(', ')} · {num(experiments.requests)}{' '}
          requests
        </span>
        {!phone && include}
        {data.gaps.map((g) => (
          <small key={g.start}>
            no data: {stamp(g.start)}–{stamp(g.end)} (decoy down)
          </small>
        ))}
      </div>
    </fieldset>
  )
}
function comparisonTone(current: number | null, previous: number | null, lowerIsBetter: boolean) {
  if (current === null || previous === null || current === previous) return
  const improved = lowerIsBetter ? current < previous : current > previous
  return improved ? 'positive' : 'negative'
}

function Metrics({
  data: {
    range,
    metrics: { current: m, previous: p },
  },
}: Props) {
  const span = Date.parse(range.to) - Date.parse(range.from)
  const cells = [
    ['requests', 'Requests', null, 'Lure and unrouted requests'],
    ['sources', 'Unique source IPs', null, 'An IP isn’t a person or an agent'],
    ['interactions', 'Successful interactions', null, 'Answered by the protocol'],
    ['returning', 'Returning sources', m.returning === null ? 'No earlier data' : null, 'IPs seen before this range'],
    ['depth', 'Avg interaction depth', `${m.linked} linked sessions with answers`, null],
    ['errorRate', 'Error rate', `${num(m.lureRate)}% on lures · ${m.unroutedErrors} unrouted errors`, null],
  ] as const
  return (
    <div className="an-metrics">
      {cells.map(([k, label, caption, hint]) => {
        const rate = k === 'errorRate',
          old = p?.[k] ?? null
        const body = (
          <>
            <span className={hint ? 'an-hint' : undefined}>{label}</span>
            <strong>
              {num(m[k])}
              {rate && m[k] !== null ? ' %' : ''}
            </strong>
            {old !== null && m[k] !== null && (
              <small data-trend={comparisonTone(m[k], old, rate)}>
                {change(m[k], old, rate)}
                {old || rate ? ` · ${num(old)}${rate ? '%' : ''} before` : ''}
              </small>
            )}
            {p && old !== null && p.coverage < span && (
              <small>
                partial · covers {num(Math.floor((10 * p.coverage) / day) / 10)} of {num(span / day)} days
              </small>
            )}
            {caption && <p>{caption}</p>}
          </>
        )
        const card =
          k === 'depth' ? (
            <Link key={k} to="/sessions" search={{ ...range, reached: 'active' }}>
              {body}
            </Link>
          ) : (
            <Link
              key={k}
              to="/events"
              search={{
                ...evidence(range),
                measure: rate ? 'errors' : k === 'interactions' || k === 'returning' ? k : undefined,
              }}
            >
              {body}
            </Link>
          )
        return hint ? (
          <Tooltip key={k} label={hint}>
            {card}
          </Tooltip>
        ) : (
          card
        )
      })}
    </div>
  )
}
function Waiting({ data }: Props) {
  const listener = useContext(ListenerContext)
  return (
    <EmptyState
      kind="waiting"
      title="Nothing to analyse yet"
      lead="When requests arrive, see which lures get answers and where linked interactions stop."
    >
      <h3>Serving now</h3>
      {data.registry.map((l) => {
        const base = l.kind !== 'unmatched' && listener?.base[l.kind]
        if (!base || !l.enabled) return null
        const url = base + l.path
        return (
          <div className="an-serving" key={l.id}>
            <i />
            {l.name}
            <small>{protocols[l.kind]}</small>
            <code>{url}</code>
            <Copy text={url} label={l.name} iconOnly />
          </div>
        )
      })}
    </EmptyState>
  )
}
