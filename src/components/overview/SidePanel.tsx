import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { X } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { type HourDetail, hourFilter, hourKey, type OverviewData, sessionScope } from '../../lib/overview'
import { allRequests } from '../../lib/requests'
import { afterExit } from '../afterExit'
import { usePhone } from '../GridField'
import { ListError } from '../ListError'
import { useDelayed } from '../useDelayed'
import { title } from './CaptureField'

export function Bars({
  buckets,
  width,
  height,
  minutes = false,
}: {
  buckets: number[]
  width: number
  height: number
  minutes?: boolean
}) {
  const peak = Math.max(1, ...buckets)
  const pitch = width / buckets.length
  const gap = minutes ? 1 : width === 98 && buckets.length === 7 ? 2 : 1
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      width={minutes ? '100%' : width}
      height={height}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      {buckets.map((n, i) => {
        const bar = Math.max(1, Math.round((height * n) / peak))
        const fill = !n
          ? 'var(--line-200)'
          : minutes
            ? 'var(--fg-400)'
            : i === buckets.length - 1
              ? 'var(--fg-300)'
              : '#70737A'
        return (
          <rect
            // biome-ignore lint/suspicious/noArrayIndexKey: fixed positions along the time axis
            key={i}
            x={i * pitch}
            y={height - bar}
            width={pitch - gap}
            height={bar}
            fill={fill}
          >
            {minutes && <title>{`:${String(i).padStart(2, '0')} · ${n} event${n === 1 ? '' : 's'}`}</title>}
          </rect>
        )
      })}
    </svg>
  )
}

function Stats({ data }: { data: OverviewData }) {
  const { stats: s, range } = data
  const events = { ...allRequests, from: range.from, until: range.until }
  const statuses = s.statuses.slice(0, 2).map(({ status, n }) => `${status} ×${n}`)
  if (s.statuses.length > 2) statuses.push(`+${s.statuses.slice(2).reduce((sum, r) => sum + r.n, 0)}`)
  const tiles = [
    ['events', 'Events', `${s.eventsToday} today · ${data.unrouted.requests} unrouted`],
    ['sessions', 'Sessions', `${s.startedToday} today · ${s.fromRuns} from experiment runs`],
    ['inputs', 'Visitor inputs', `unverified · from ${s.httpSessions} HTTP session${s.httpSessions === 1 ? '' : 's'}`],
    ['rejected', 'Rejected requests', statuses.join(' · ')],
  ] as const
  return (
    <nav className="ov-stats" aria-label="Window totals">
      {tiles.map(([key, label, note]) => {
        const value = s[key]
        const content = (
          <>
            <span>{label}</span>
            <div>
              <b className={!value ? 'ov-zero' : key === 'rejected' ? 'ov-warn' : undefined}>
                {value.toLocaleString('en-US')}
              </b>
              <Bars buckets={s.bars[key]} width={98} height={32} />
            </div>
            <small>{value ? note : key === 'events' && !data.lastEvent ? 'nothing recorded yet' : '—'}</small>
          </>
        )
        return key === 'sessions' ? (
          <Link key={key} to="/sessions" preload={false} search={sessionScope(range)}>
            {content}
          </Link>
        ) : (
          <Link
            key={key}
            to="/events"
            preload={false}
            search={{ ...events, measure: key === 'inputs' ? 'inputs' : key === 'rejected' ? 'errors' : undefined }}
          >
            {content}
          </Link>
        )
      })}
    </nav>
  )
}

type Props = { data: OverviewData; index: number; close: () => void }
function HourPanel({ data, index, close }: Props) {
  const { range, lures } = data
  const cell = data.hours[index]
  const h = hourKey(cell)
  const query = useQuery({
    queryKey: ['overview-hour', range.period, h],
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }): Promise<HourDetail> => {
      const params = new URLSearchParams({ h, window: range.period, until: range.until })
      const response = await fetch(`/api/overview/hour?${params}`, { signal })
      const body = await response.json()
      if (!response.ok) throw new Error(body.id ?? 'Hour unavailable')
      return body
    },
    refetchOnWindowFocus: false,
    gcTime: 0,
  })
  const share = range.period === '24h' ? 'last 24 hours' : range.period === '7d' ? 'week' : 'last 30 days'
  const pending = query.isPending || query.isPlaceholderData
  const slow = useDelayed(pending, 500)
  // The field already has everything except the minute bars on first selection.
  const loaded = slow ? undefined : query.data
  const detail = loaded ?? cell
  const percent = loaded?.share ?? (data.stats.events ? Math.round((cell.events * 100) / data.stats.events) : 0)
  const bounds = loaded ? { ...allRequests, from: loaded.from, until: loaded.until } : hourFilter(range, index)
  return (
    <div className="ov-hour" aria-busy={pending}>
      <header className="ov-line">
        <h2 id="ov-hour-title">
          {title(detail)} <small>UTC</small>
        </h2>
        <button type="button" className="button button-ghost" onClick={close} aria-label="Clear selected hour">
          <X size={14} aria-hidden="true" />
          Clear
        </button>
      </header>
      {query.error ? (
        <ListError compact things="hour" error={query.error} retry={() => void query.refetch()} />
      ) : (
        <>
          <p aria-live="polite">
            <b>{detail.events.toLocaleString('en-US')}</b>
            {detail.events === 1 ? 'event' : 'events'} · {detail.sessions} session{detail.sessions === 1 ? '' : 's'} ·{' '}
            {percent} % of the {share}
          </p>
          <dl>
            {lures.map((l) =>
              detail.byLure[l.id] ? (
                <div key={l.id}>
                  <dt>{l.name}</dt>
                  <dd>{detail.byLure[l.id]}</dd>
                </div>
              ) : null,
            )}
            {!!detail.byLure.unrouted && (
              <div>
                <dt>Unrouted</dt>
                <dd>{detail.byLure.unrouted}</dd>
              </div>
            )}
            <div>
              <dt>Interactions</dt>
              <dd>{detail.interactions}</dd>
            </div>
            <div>
              <dt>Rejected</dt>
              <dd className="ov-warn">{detail.rejected}</dd>
            </div>
          </dl>
          <div className="ov-minutes">
            {loaded ? (
              <Bars buckets={loaded.minutes} width={600} height={34} minutes />
            ) : slow ? (
              <div className="ov-minute-slot" role="status" aria-label="Loading minutes" />
            ) : (
              <div className="ov-minute-slot" />
            )}
            <small>
              <span>:00</span>
              <span>:30</span>
              <span>:59</span>
            </small>
          </div>
        </>
      )}
      <footer className="ov-line">
        <Link to="/events" className="button button-secondary" preload={false} search={bounds}>
          Open in Events
        </Link>
        <Link to="/sessions" className="button button-ghost" preload={false} search={sessionScope(bounds)}>
          Sessions in this hour
        </Link>
      </footer>
    </div>
  )
}

export function SidePanel({ data, index, close }: Omit<Props, 'index'> & { index?: number }) {
  const mobile = usePhone()
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (index === undefined) return
    if (mobile) {
      dialog.current?.showModal()
      return
    }
    function onEscape(e: KeyboardEvent) {
      if (e.key === 'Escape' && !document.querySelector('dialog[open]')) close()
    }
    document.addEventListener('keydown', onEscape)
    return () => document.removeEventListener('keydown', onEscape)
  }, [index, mobile, close])
  if (index === undefined) return <Stats data={data} />
  if (!mobile) return <HourPanel data={data} index={index} close={close} />
  return (
    <>
      <Stats data={data} />
      <dialog
        className="ov-hour-sheet"
        ref={dialog}
        onClose={(event) => afterExit(event.currentTarget, close)}
        aria-labelledby="ov-hour-title"
      >
        <HourPanel data={data} index={index} close={() => dialog.current?.close()} />
      </dialog>
    </>
  )
}
