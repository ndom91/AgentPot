import { queryOptions, useSuspenseQuery } from '@tanstack/react-query'
import { createFileRoute, Link, redirect } from '@tanstack/react-router'
import { createServerFn } from '@tanstack/react-start'
import type { ReactNode } from 'react'
import { lureName, normalizeEventSearch } from '../lib/event-search'
import type { queryOverview } from '../server/overview'

type OverviewData = ReturnType<typeof queryOverview>

function windowDays(value: unknown) {
  return value === 1 || value === 30 ? value : 7
}

const getOverview = createServerFn({ method: 'GET' })
  .validator(windowDays)
  .handler(async ({ data }) => {
    const { requireOperator } = await import('../server/page.server')
    await requireOperator(data === 7 ? '/' : `/?days=${data}`)
    const { queryOverview } = await import('../server/overview')
    const overview = queryOverview(data)
    const { dates } = overview
    // ICU versions differ in the spacing around the date range separator.
    const range = dateFormat.formatRange(new Date(dates[0]), new Date(dates[dates.length - 1]))
    return { overview, range }
  })

function overviewQuery(days: 1 | 7 | 30) {
  return queryOptions({
    queryKey: ['overview', days],
    queryFn: ({ signal }) => getOverview({ data: days, signal }),
    staleTime: 15_000,
  })
}

export const Route = createFileRoute('/_operator/')({
  head: () => ({ meta: [{ title: 'Overview · AgentPot' }] }),
  validateSearch: (search): { days?: number } => ({
    days: search.days === 1 || search.days === 30 ? search.days : undefined,
  }),
  beforeLoad: ({ location }) => {
    const legacy = normalizeEventSearch(location.search)
    if (legacy.event || legacy.lure || legacy.after || legacy.before)
      throw redirect({ to: '/events', search: legacy, replace: true })
  },
  loaderDeps: ({ search }) => ({ days: windowDays(search.days) }) as const,
  gcTime: 0,
  loader: async ({ context, deps }) => {
    if (import.meta.env.SSR) return
    await context.queryClient.fetchQuery(overviewQuery(deps.days))
  },
  component: Overview,
})

const dateFormat = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
})
const weekday = new Intl.DateTimeFormat('en-GB', { weekday: 'narrow', timeZone: 'UTC' })

function Overview() {
  const { overview: data, range } = useSuspenseQuery(overviewQuery(Route.useLoaderDeps().days)).data
  const navigate = Route.useNavigate()
  const { dates } = data
  return (
    <div className="overview">
      <header className="toolbar">
        <div>
          <h1>Overview</h1>
          <span className="toolbar-count">{range} · UTC</span>
        </div>
        <label className="ap-filter">
          Window
          <select
            value={dates.length}
            onChange={(event) => void navigate({ search: { days: Number(event.target.value) } })}
          >
            <option value="1">Today</option>
            <option value="7">Last 7 days</option>
            <option value="30">Last 30 days</option>
          </select>
          <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
            <path d="m2 3.5 3 3 3-3" stroke="currentColor" />
          </svg>
        </label>
      </header>
      <dl className="overview-grid metrics">
        <Metric label="Events" value={data.events}>
          {data.eventsToday} today
        </Metric>
        <Metric label="Sessions" value={data.sessions}>
          {data.startedToday} started today · {data.fromRuns} from runs
        </Metric>
        <Metric label="Visitor inputs" value={data.inputs}>
          Unverified · {data.withInputs} HTTP sessions
        </Metric>
        <Metric label="Rejected requests" value={data.rejected}>
          {data.statuses.map(({ status, n }) => `${status} ×${n}`).join(' · ') || 'No HTTP errors'}
        </Metric>
      </dl>
      <Charts data={data} />
      <div className="overview-tables">
        <SummaryTable
          title="Latest sessions"
          to="/sessions"
          headers={['Session', 'Lure', 'Started (UTC)', 'Messages', 'Inputs']}
          empty={!data.latest.length}
        >
          {data.latest.map((s) => (
            <tr key={s.correlation}>
              <th scope="row">
                <Link
                  className="overview-link"
                  to="/sessions"
                  search={{ conversation: s.correlation }}
                  title={s.correlation}
                  preload={false}
                >
                  {s.correlation.slice(0, 8)}
                </Link>
              </th>
              <td className="overview-lure">{lureName('agent')}</td>
              <td>{s.started.slice(5, 16).replace('T', ' ')}</td>
              <td>{s.messages}</td>
              <td>{s.inputs}</td>
            </tr>
          ))}
        </SummaryTable>
        <SummaryTable
          title="Recent rejections"
          to="/events"
          headers={['Time (UTC)', 'Lure', 'Request', 'Status']}
          empty={!data.recent.length}
        >
          {data.recent.map((r) => (
            <tr key={r.id}>
              <th scope="row">{r.timestamp.slice(5, 19).replace('T', ' ')}</th>
              <td>{r.lure === 'unmatched' ? 'none' : r.lure === 'agent' ? 'http' : r.lure}</td>
              <td className="overview-request">
                <Link to="/events" search={{ event: r.id, before: r.id + 1 }} preload={false}>
                  <bdi>
                    {r.method} {r.path}
                  </bdi>
                </Link>
              </td>
              <td className="overview-status">{r.status}</td>
            </tr>
          ))}
        </SummaryTable>
      </div>
    </div>
  )
}

function Metric({ label, value, children }: { label: string; value: number; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value.toLocaleString('en-US')}</dd>
      <dd>{children}</dd>
    </div>
  )
}

function Charts({ data: { dates, series } }: { data: OverviewData }) {
  const peak = Math.max(1, ...Object.values(series).flat())
  return (
    <section aria-labelledby="daily-title">
      <div className="overview-heading">
        <h2 id="daily-title">Events per day, by lure</h2>
        <span>same scale · today highlighted</span>
      </div>
      <div className="overview-grid">
        {Object.entries(series).map(([key, counts]) => (
          <figure key={key}>
            <figcaption>
              {key === 'unmatched' ? 'Unrouted' : lureName(key)}
              <span>{counts.reduce((a, b) => a + b, 0)}</span>
            </figcaption>
            <ol className="daily-bars">
              {counts.map((count, i) => {
                const date = new Date(dates[i])
                const label = `${dateFormat.format(date)}: ${count} events`
                return (
                  <li key={dates[i]} title={label}>
                    <span className="sr-only">{label}</span>
                    <div aria-hidden="true">
                      <div style={{ height: `${(100 * count) / peak}%` }} />
                    </div>
                    <span aria-hidden="true">
                      {dates.length > 7 ? i % 7 === 0 && date.getUTCDate() : weekday.format(date)}
                    </span>
                  </li>
                )
              })}
            </ol>
          </figure>
        ))}
      </div>
    </section>
  )
}

function SummaryTable({
  title,
  to,
  headers,
  empty,
  children,
}: {
  title: string
  to: '/sessions' | '/events'
  headers: string[]
  empty: boolean
  children: ReactNode
}) {
  return (
    <div>
      <div className="overview-heading">
        <h2>{title}</h2>
        <Link className="overview-link" to={to} search={{}} preload={false}>
          {to === '/sessions' ? 'All sessions' : 'All events'}
        </Link>
      </div>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: keyboard scrolling on narrow screens */}
      <section className="overview-scroll" aria-label={title} tabIndex={0}>
        <table className="event-table">
          <thead>
            <tr>
              {headers.map((h) => (
                <th scope="col" key={h}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {empty ? (
              <tr>
                <td colSpan={headers.length}>No {to === '/sessions' ? 'sessions' : 'rejections'} in this window.</td>
              </tr>
            ) : (
              children
            )}
          </tbody>
        </table>
      </section>
    </div>
  )
}
