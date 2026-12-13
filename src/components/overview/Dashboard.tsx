import { Link } from '@tanstack/react-router'
import { Component, type ReactNode, useCallback, useEffect, useState } from 'react'
import { hourKey, type OverviewData, type Period, rangeFor, relative } from '../../lib/overview'
import { allRequests } from '../../lib/requests'
import { ListError } from '../ListError'
import { Modal, Tag } from '../lures/Common'
import { unpublishedHint } from '../lures/format'
import { SelectFilter } from '../SelectFilter'
import { Tooltip } from '../Tooltip'
import { CaptureField, EmptyGrid } from './CaptureField'
import { Latest } from './Latest'
import { LiveTail } from './LiveTail'
import { Bars, SidePanel } from './SidePanel'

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
          <button
            type="button"
            className="button button-secondary"
            onClick={(event) => event.currentTarget.closest('dialog')?.close()}
          >
            Close
          </button>
        </Modal>
      )}
    </div>
  )
}

function Counts({ item, unrouted = false }: { item: OverviewData['unrouted']; unrouted?: boolean }) {
  const { requests, rejected, interactions, buckets } = item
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
      <Bars buckets={buckets} width={112} height={24} />
    </div>
  )
}

function Strip({ data }: { data: OverviewData }) {
  const search = { ...allRequests, from: data.range.from, until: data.range.until }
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
        </div>
        <Counts item={data.unrouted} unrouted />
      </Link>
    </nav>
  )
}

type Props = {
  h?: string
  select: (h?: string) => void
  period: Period
  refreshError?: Error | null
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
  h,
  select,
}: Pick<Props, 'data' | 'now' | 'retry' | 'h' | 'select'> & { range: OverviewData['range'] }) {
  const index = h && data?.lastEvent ? data.hours.findIndex((cell) => !cell.outside && hourKey(cell) === h) : -1
  const pinned = index < 0 ? undefined : index
  const pin = useCallback(
    (i?: number) => select(i === undefined || !data ? undefined : hourKey(data.hours[i])),
    [select, data],
  )
  const close = useCallback(() => select(), [select])
  useEffect(() => {
    if (data && h && pinned === undefined) close()
  }, [data, h, pinned, close])
  return (
    <div className="ov-hero">
      <div className="ov-chart">
        <Block label="capture field" retry={retry}>
          {data ? <CaptureField data={data} now={now} pinned={pinned} pin={pin} /> : <EmptyGrid range={range} />}
        </Block>
      </div>
      <div className="ov-numbers">
        <Block label="stats" retry={retry}>
          {data ? <SidePanel data={data} index={pinned} close={close} /> : <div className="ov-placeholder" />}
        </Block>
      </div>
    </div>
  )
}

export function Dashboard({ period, data, checked, now, change, retry, h, select, refreshError }: Props) {
  const range = data?.range ?? rangeFor(period, new Date(now))
  return (
    <div className="overview" data-window={period}>
      <header className="toolbar">
        <div>
          <h1>Overview</h1>
          <span className="toolbar-count">{rangeLabel(range)} · UTC</span>
        </div>
        <div className="ov-line">
          <small>{data && `updated ${Math.max(0, Math.floor((now - checked) / 1000))} s ago`}</small>
          <SelectFilter
            label="Window"
            value={period}
            defaultValue="7d"
            options={{ '24h': 'Last 24 hours', '7d': 'Last 7 days', '30d': 'Last 30 days' }}
            onChange={(value) => change(value as Period)}
          />
        </div>
      </header>
      {refreshError && <ListError compact things="overview" error={refreshError} retry={retry} />}
      {data && !data.decoy.listening && <Down decoy={data.decoy} now={now} />}
      <div className="ov-inventory">
        <Block label="lures" retry={retry}>
          {data ? <Strip data={data} /> : <div className="ov-placeholder" />}
        </Block>
      </div>
      <CaptureSummary
        key={`${range.first}-${period}`}
        data={data}
        range={range}
        now={now}
        retry={retry}
        h={h}
        select={select}
      />
      <div className="ov-bottom">
        <section>
          <Block label="latest interaction" retry={retry} error={data?.errors.interaction}>
            {data ? <Latest data={data} now={now} /> : <div className="ov-placeholder" />}
          </Block>
        </section>
        <section>
          <Block label="live tail" retry={retry} error={data?.errors.tail}>
            {data ? <LiveTail key={period} data={data} now={now} /> : <div className="ov-placeholder" />}
          </Block>
        </section>
      </div>
    </div>
  )
}
