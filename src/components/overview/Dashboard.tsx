import { Link } from '@tanstack/react-router'
import { Component, type ReactNode, useState } from 'react'
import { type Hour, type OverviewData, type Period, rangeFor, rankedStatuses, relative } from '../../lib/overview'
import { ListError } from '../ListError'
import { Modal, Tag } from '../lures/Common'
import { unpublishedHint } from '../lures/format'
import { Tooltip } from '../Tooltip'
import { CaptureField, EmptyGrid } from './CaptureField'
import { Latest } from './Latest'
import { LiveTail } from './LiveTail'

const dates = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
const days = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', timeZone: 'UTC' })
function rangeLabel({ period, from, until }: OverviewData['range']) {
  const exact = (date: string) => `${days.format(new Date(date))} ${date.slice(11, 16)}`
  return period === '24h'
    ? `${exact(from)} – ${exact(until)}`
    : dates.formatRange(new Date(from), new Date(until)).replace(/\s*–\s*/, ' – ')
}

function Down({ decoy, now }: { decoy: OverviewData['decoy']; now: number }) {
  const [help, setHelp] = useState(false)
  return (
    <div className="ov-down ov-line" role="alert">
      <strong className="ov-state">
        {decoy.stopped
          ? `Decoy not listening since ${new Date(decoy.stopped).toISOString().slice(11, 16)} UTC.`
          : decoy.lastHeartbeat
            ? 'Decoy heartbeat late.'
            : 'Decoy status unavailable.'}
      </strong>
      <span>
        {decoy.stopped
          ? 'Nothing new is being recorded. Everything below is stored data from before it stopped.'
          : 'Showing stored data. New requests may still be recorded.'}
      </span>
      <small>
        {decoy.lastHeartbeat &&
          `last heartbeat ${new Date(decoy.lastHeartbeat).toISOString().slice(11, 19)} · ${relative(decoy.lastHeartbeat, now)}`}
      </small>
      <button className="button button-secondary" type="button" onClick={() => setHelp(true)}>
        How to restart
      </button>
      {help && (
        <Modal title="How to restart the decoy" close={() => setHelp(false)}>
          <p>
            Stop the AgentPot process with Ctrl+C. Check that the decoy port is free, then restart AgentPot from the
            project directory with <code>pnpm start</code> (or <code>pnpm dev</code> in development).
          </p>
          <button type="button" className="button button-secondary" onClick={() => setHelp(false)}>
            Close
          </button>
        </Modal>
      )}
    </div>
  )
}

function Counts({ item, unrouted = false }: { item: OverviewData['unrouted']; unrouted?: boolean }) {
  const { requests, rejected, interactions, buckets } = item
  const peak = Math.max(1, ...buckets)
  const pitch = 112 / buckets.length
  return (
    <div className="ov-line ov-count">
      <small>
        <b className={!requests ? 'ov-zero' : undefined}>{requests.toLocaleString('en-US')}</b>
        {!requests
          ? 'requests'
          : unrouted
            ? `req · ${rejected} rejected`
            : `req · ${interactions} interaction${interactions === 1 ? '' : 's'}`}
      </small>
      <svg viewBox="0 0 112 24" width="112" height="24" aria-hidden="true">
        {buckets.map((n, i) => {
          const height = Math.max(1, Math.round((23 * n) / peak))
          return (
            <rect
              // biome-ignore lint/suspicious/noArrayIndexKey: fixed bucket positions on a time axis
              key={i}
              x={pitch * i}
              y={24 - height}
              height={height}
              width={pitch - 1}
              fill={!n ? 'var(--line-200)' : i === buckets.length - 1 ? 'var(--fg-300)' : 'var(--line-300)'}
            />
          )
        })}
      </svg>
    </div>
  )
}

function Strip({ data }: { data: OverviewData }) {
  const search = { from: data.range.from, until: data.range.until, window: 'all' as const }
  return (
    <nav className="ov-strip" aria-label="Lures">
      {data.lures.map((l) => {
        const status = !l.enabled
          ? 'Off'
          : !data.base[l.kind]
            ? 'Unpublished'
            : data.decoy.listening
              ? 'Serving'
              : data.decoy.stopped
                ? 'Not served'
                : 'Unknown'
        const content = (
          <>
            <div className="ov-line">
              <strong title={l.name}>{l.name}</strong>
              <Tag>{l.kind}</Tag>
              <span className="ov-state" data-state={status}>
                {status}
              </span>
            </div>
            <Counts item={l} />
          </>
        )
        const link = l.deleted ? (
          <Link key={l.id} to="/events" search={{ ...search, lureId: l.id }} preload={false}>
            {content}
          </Link>
        ) : (
          <Link key={l.id} to="/lures/$id" params={{ id: l.id }} preload={false}>
            {content}
          </Link>
        )
        return status === 'Unpublished' ? (
          <Tooltip key={l.id} label={unpublishedHint(l.kind)}>
            {link}
          </Tooltip>
        ) : (
          link
        )
      })}
      <Link to="/events" search={{ ...search, lure: 'unmatched' }} preload={false}>
        <div className="ov-line">
          <strong>Unrouted</strong>
          <small>no lure matched</small>
        </div>
        <Counts item={data.unrouted} unrouted />
      </Link>
    </nav>
  )
}

function Stats({ data, hour }: { data: OverviewData; hour?: Hour }) {
  const s = hour ?? data.stats
  const rejected = hour ? rankedStatuses(hour.statuses) : data.stats.statuses
  const statuses = rejected.slice(0, 2).map(({ status, n }) => `${status} ×${n}`)
  if (rejected.length > 2) statuses.push(`+${rejected.slice(2).reduce((sum, r) => sum + r.n, 0)}`)
  const scope = hour
    ? `${days.format(new Date(hour.day))} ${String(hour.hour).padStart(2, '0')}:00 UTC · ${hour.byLure.unrouted ?? 0} unrouted`
    : s.events
      ? `${data.stats.eventsToday} today · ${data.unrouted.requests} unrouted`
      : data.lastEvent
        ? '—'
        : 'nothing recorded yet'
  const stats = [
    ['Events', s.events, scope],
    [
      'Sessions',
      s.sessions,
      hour || data.range.period === '24h'
        ? `${s.startedThisHour} started this hour`
        : `${data.stats.startedToday} today · ${data.stats.fromRuns} from experiment runs`,
    ],
    ['Visitor inputs', s.inputs, `unverified · from ${s.httpSessions} HTTP session${s.httpSessions === 1 ? '' : 's'}`],
    ['Rejected requests', s.rejected, statuses.join(' · ')],
  ] as const
  return (
    <dl className="ov-stats" aria-live="polite" aria-atomic="true">
      {stats.map(([label, value, note]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd className={!value ? 'ov-zero' : label === 'Rejected requests' ? 'ov-warn' : ''}>
            {value.toLocaleString('en-US')}
          </dd>
          <dd>{value || label === 'Events' ? note : '—'}</dd>
        </div>
      ))}
    </dl>
  )
}

type Props = {
  period: Period
  data?: OverviewData
  now: number
  checked: number
  change: (period: Period) => void
  retry: () => void
}

class Block extends Component<
  { label: string; children: ReactNode; error?: string; retry: () => void },
  { failure?: Error }
> {
  state: { failure?: Error } = {}
  static getDerivedStateFromError(failure: Error) {
    return { failure }
  }
  render() {
    const { label, error, retry, children } = this.props
    const failure = this.state.failure ?? error
    return failure ? (
      <ListError
        compact
        things={label}
        error={failure}
        retry={() => {
          this.setState({ failure: undefined })
          retry()
        }}
      />
    ) : (
      children
    )
  }
}

function CaptureSummary({
  data,
  range,
  now,
  retry,
}: Pick<Props, 'data' | 'now' | 'retry'> & { range: OverviewData['range'] }) {
  const [index, pin] = useState<number>()
  const pinned = index !== undefined && data?.hours[index]?.outside ? undefined : index
  return (
    <div className="ov-hero">
      <div className="ov-chart">
        <Block label="capture field" retry={retry}>
          {data ? <CaptureField data={data} now={now} pinned={pinned} pin={pin} /> : <EmptyGrid range={range} />}
        </Block>
      </div>
      <div className="ov-numbers">
        <Block label="stats" retry={retry}>
          {data ? (
            <Stats data={data} hour={pinned === undefined ? undefined : data.hours[pinned]} />
          ) : (
            <div className="ov-placeholder" />
          )}
        </Block>
      </div>
    </div>
  )
}

export function Dashboard({ period, data, checked, now, change, retry }: Props) {
  const range = data?.range ?? rangeFor(period, new Date(now))
  return (
    <div className="overview" data-window={period}>
      <header className="toolbar">
        <div>
          <h1>Overview</h1>
          <span className="toolbar-count">{rangeLabel(range)} · UTC</span>
        </div>
        <div className="ov-line">
          <small>{data && `updated ${relative(checked, now)}`}</small>
          <label className="ap-filter">
            Window
            <select value={period} onChange={(e) => change(e.target.value as Period)}>
              <option value="24h">Last 24 hours</option>
              <option value="7d">Last 7 days</option>
              <option value="30d">Last 30 days</option>
            </select>
            <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
              <path d="m2 3.5 3 3 3-3" stroke="currentColor" />
            </svg>
          </label>
        </div>
      </header>
      {data && !data.decoy.listening && <Down decoy={data.decoy} now={now} />}
      <div className="ov-inventory">
        <Block label="lures" retry={retry}>
          {data ? <Strip data={data} /> : <div className="ov-placeholder" />}
        </Block>
      </div>
      <CaptureSummary key={`${range.first}-${period}`} data={data} range={range} now={now} retry={retry} />
      <div className="ov-bottom">
        <section>
          <Block label="latest interaction" retry={retry} error={data?.errors.interaction}>
            {data ? <Latest data={data} now={now} /> : <div className="ov-placeholder" />}
          </Block>
        </section>
        <section>
          <Block label="live tail" retry={retry} error={data?.errors.tail}>
            {data ? <LiveTail data={data} now={now} /> : <div className="ov-placeholder" />}
          </Block>
        </section>
      </div>
    </div>
  )
}
