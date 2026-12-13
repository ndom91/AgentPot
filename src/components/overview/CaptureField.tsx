import { Link } from '@tanstack/react-router'
import {
  type KeyboardEvent,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { emptyHours, type Hour, hourFilter, type OverviewData, relative } from '../../lib/overview'

const colors = ['#141619', '#2E3136', '#4A4D53', '#9A9DA3', '#E6E7E9']
const labels = ['0', '1–2', '3–9', '10–29', '30+']
const dayLabel = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', timeZone: 'UTC' })
const titleDate = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
})
const two = (n: number) => String(n).padStart(2, '0')
const title = (cell: Hour) =>
  `${titleDate.format(new Date(cell.day)).replace(',', '')} · ${two(cell.hour)}:00–${two(cell.hour)}:59`
const count = (n: number, label: string) => `${n} ${label}${n === 1 ? '' : 's'}`

function Hint({ data, now }: { data: OverviewData; now: number }) {
  const { range, decoy, hours, stats, lastEvent } = data
  if (decoy.stopped)
    return `Not recording since ${new Date(decoy.stopped).toISOString().slice(11, 16)}. Hours after that may be missing events.`
  if (!decoy.listening) return 'Waiting for a heartbeat. Recent hours may be missing events.'
  if (!lastEvent && !stats.events) return 'Nothing yet. Cells fill in as requests arrive.'
  if (!stats.events && lastEvent)
    return (
      <>
        Nothing in this window. Last event {relative(Date.parse(lastEvent), now)}.{' '}
        {range.period === '30d' ? (
          <Link to="/events" search={{ window: 'all' }}>
            All retained events →
          </Link>
        ) : (
          <Link to="/" search={{ window: range.period === '24h' ? '7d' : '30d' }}>
            Widen window →
          </Link>
        )}
      </>
    )
  const quiet = Math.floor(hours.findIndex((h) => h.events) / 24)
  if (quiet >= 2) return `Quiet for ${quiet} days, then the first request arrived.`
  const current = hours[hours.length - 24 + Number(range.until.slice(11, 13))]
  if (current?.events && !hours.some((h) => h.events > current.events)) {
    const kinds = Object.entries(stats.newByKind).filter(([, n]) => n)
    const kind = kinds.length === 1 ? `${kinds[0][0] === 'openai' ? 'OpenAI' : kinds[0][0].toUpperCase()} ` : ''
    return `${count(current.events, 'event')} so far this hour · ${count(stats.startedThisHour, `new ${kind}session`)} · ${count(current.byLure.unrouted ?? 0, 'unrouted request')}.`
  }
  return 'Events per hour, UTC.'
}

function Legend() {
  return (
    <div className="cf-legend">
      events per hour
      {labels.map((label, i) => (
        <span key={label}>
          <i style={{ background: colors[i] }} />
          {label}
        </span>
      ))}
      <span>
        <i className="cf-marker" />a visitor interacted
      </span>
      <span>
        <i className="cf-now" />
        now
      </span>
    </div>
  )
}

const phone = '(width < 768px)'
function subscribe(callback: () => void) {
  const query = matchMedia(phone)
  query.addEventListener('change', callback)
  return () => query.removeEventListener('change', callback)
}

type GridData = Pick<OverviewData, 'hours' | 'range' | 'lures'>
function Detail({ index, data, close, mobile }: { index: number; data: GridData; close: () => void; mobile: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  const cell = data.hours[index]
  useLayoutEffect(() => {
    const el = ref.current
    // The scrolling overview is a containing block. Keep the sheet in the
    // browser's top layer so it stays at the bottom of the viewport.
    if (mobile) {
      el?.showPopover()
      return
    }
    const grid = el?.parentElement
    const target = grid?.querySelector(`[data-hour="${index}"]`)
    if (!el || !grid || !target) return
    function place() {
      if (!el || !grid || !target) return
      const box = target.getBoundingClientRect()
      const parent = grid.getBoundingClientRect()
      const left = box.left - el.offsetWidth - 12
      el.style.left = `${(left < Math.max(8, parent.left - 16) ? box.right + 12 : left) - parent.left}px`
      el.style.top = `${Math.max(4, box.top - el.offsetHeight) - parent.top}px`
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(grid)
    observer.observe(el)
    window.addEventListener('scroll', place, true)
    return () => {
      el.style.removeProperty('left')
      el.style.removeProperty('top')
      observer.disconnect()
      window.removeEventListener('scroll', place, true)
    }
  }, [index, mobile])
  return (
    <div className="cf-detail" ref={ref} data-detail="" popover={mobile ? 'manual' : undefined}>
      <div className="ov-line">
        <strong>{title(cell)}</strong>
        <small>UTC</small>
        <button type="button" aria-label="Close hour detail" onClick={close}>
          ×
        </button>
      </div>
      <p>
        {count(cell.events, 'event')} · {count(cell.sessions, 'session')}
      </p>
      <dl>
        {Object.entries(cell.byLure).map(([id, n]) => (
          <div key={id}>
            <dt>{data.lures.find((l) => l.id === id)?.name ?? 'Unrouted'}</dt>
            <dd>{n}</dd>
          </div>
        ))}
        <div>
          <dt>Interactions</dt>
          <dd>{cell.interactions}</dd>
        </div>
        <div>
          <dt>Rejected</dt>
          <dd className="ov-warn">{cell.rejected}</dd>
        </div>
      </dl>
      <Link to="/events" preload={false} search={hourFilter(data.range, index)}>
        Open this hour in Events →
      </Link>
    </div>
  )
}

type Selection = { pinned: number | undefined; pin: (index: number | undefined) => void }

function Grid({ data, pinned, pin }: { data: GridData } & Partial<Selection>) {
  const { range, hours } = data
  const loading = !pin
  const mobile = useSyncExternalStore(
    subscribe,
    () => matchMedia(phone).matches,
    () => false,
  )
  const small = range.days === 30
  const size = mobile ? 10 : small ? 14 : 28
  const pitch = mobile ? 12 : small ? 17 : 34
  const offset = mobile ? 46 : 60
  const width = offset + pitch * 24 + (mobile ? 0 : 44)
  const height = 20 + pitch * range.days
  const now = hours.length - 24 + Number(range.until.slice(11, 13))
  const [focus, setFocus] = useState(now)
  const [hover, show] = useState<number>()
  const selection = pinned ?? hover
  const selected = selection !== undefined && !hours[selection].outside ? selection : undefined
  const grid = useRef<HTMLFieldSetElement>(null)
  const active = hours[focus]?.outside ? now : focus
  const filled = hours.filter((cell) => cell.events)
  const summary = `${filled.reduce((sum, h) => sum + h.events, 0)} events across ${count(filled.length, 'non-empty hour')} UTC. ${count(filled.filter((h) => h.interactions).length, 'hour')} with visitor interactions.`
  const days = hours.filter((h) => !h.hour).map((h, i) => ({ day: h.day, cells: hours.slice(i * 24, i * 24 + 24) }))
  const close = useCallback(() => {
    pin?.(undefined)
    show(undefined)
  }, [pin])
  function toggle(i: number) {
    if (pinned === i) close()
    else pin?.(i)
  }
  useEffect(() => {
    if (selected === undefined) return
    function dismiss(e: Event) {
      if (
        !(
          e.target instanceof Element &&
          grid.current?.contains(e.target) &&
          e.target.closest('[data-hour],[data-detail]')
        )
      )
        close()
    }
    function onEscape(e: globalThis.KeyboardEvent) {
      if (e.key !== 'Escape') return
      if (grid.current?.contains(document.activeElement))
        grid.current.querySelector<SVGRectElement>('[tabindex="0"]')?.focus()
      close()
    }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('keydown', onEscape)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('keydown', onEscape)
    }
  }, [selected, close])
  function move(e: KeyboardEvent<SVGRectElement>, i: number) {
    if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      if (!e.repeat) toggle(i)
      return
    }
    const next = (
      { ArrowLeft: i - 1, ArrowRight: i + 1, ArrowUp: i - 24, ArrowDown: i + 24 } as Record<string, number>
    )[e.key]
    if (!hours[next] || hours[next].outside) return
    e.preventDefault()
    pin?.(undefined)
    grid.current?.querySelector<SVGRectElement>(`[data-hour="${next}"]`)?.focus()
  }
  const x = (i: number) => offset + (i % 24) * pitch
  const y = (i: number) => 20 + Math.floor(i / 24) * pitch
  const square = (i: number, d: number) => `M${x(i) - d} ${y(i) - d}h${size + 2 * d}v${size + 2 * d}h-${size + 2 * d}Z`
  return (
    <fieldset
      aria-label="Hourly events. Use arrow keys to move, Enter or Space to toggle the hour filter."
      className="cf-grid"
      ref={grid}
      style={{ maxWidth: width }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) close()
      }}
      onPointerLeave={() => show(undefined)}
    >
      <svg viewBox={`0 0 ${width} ${height}`} aria-label={summary}>
        {hours
          .slice(0, 24)
          .filter((h) => h.hour % (small || mobile ? 6 : 3) === 0)
          .map(({ hour }) => (
            <text key={hour} x={x(hour)} y="10" fontSize="10">
              {two(hour)}
            </text>
          ))}
        {!mobile && (
          <text x={width} y="10" textAnchor="end" fill="var(--fg-500)" fontSize="10">
            day
          </text>
        )}
        {days.map(({ day, cells }, i) => {
          const total = cells.reduce((n, h) => n + h.events, 0)
          return (
            <g key={day} transform={`translate(0 ${y(i * 24) + size / 2 + 4})`}>
              <text fill={i === days.length - 1 ? 'var(--fg-200)' : undefined}>
                {dayLabel.format(new Date(day)).replace(',', '')}
              </text>
              {!mobile && !loading && (
                <text x={width} textAnchor="end" fill={`var(--fg-${total ? 200 : 500})`}>
                  {total}
                </text>
              )}
            </g>
          )
        })}
        {hours.map((cell, i) => {
          const n = cell.events
          const fill = colors[n >= 30 ? 4 : n >= 10 ? 3 : n >= 3 ? 2 : n ? 1 : 0]
          const enabled = !cell.outside && !loading
          return (
            <rect
              key={`${cell.day}-${cell.hour}`}
              width={size}
              height={size}
              x={x(i)}
              y={y(i)}
              fill={cell.outside ? '#0D0E10' : fill}
              stroke={cell.outside ? 'var(--line-200)' : undefined}
              strokeDasharray="2 2"
              {...(enabled
                ? {
                    role: 'button',
                    'data-hour': i,
                    tabIndex: i === active ? 0 : -1,
                    'aria-label': `${title(cell)} UTC, ${count(n, 'event')}, ${count(cell.interactions, 'interaction')}`,
                    'aria-pressed': pinned === i,
                    onPointerEnter: () => show(i),
                    onFocus: () => {
                      setFocus(i)
                      show(i)
                    },
                    onClick: () => {
                      setFocus(i)
                      toggle(i)
                    },
                    onKeyDown: (e: KeyboardEvent<SVGRectElement>) => move(e, i),
                  }
                : {})}
            />
          )
        })}
        <g pointerEvents="none">
          <path
            fill="var(--accent)"
            d={hours
              .map((h, i) =>
                h.interactions
                  ? `M${x(i) + size - (mobile ? 5 : 9)} ${y(i) + (mobile ? 1 : 3)}h${mobile ? 4 : 6}v${mobile ? 4 : 6}h-${mobile ? 4 : 6}Z`
                  : '',
              )
              .join('')}
          />
          <path d={square(now, mobile ? 1 : 2.5)} fill="none" stroke="var(--fg-200)" strokeDasharray="3 2" />
          {selected !== undefined && (
            <path d={square(selected, mobile ? 1 : 3)} fill="none" stroke="var(--accent)" strokeWidth="2" />
          )}
        </g>
      </svg>
      {selected !== undefined && <Detail data={data} index={selected} close={close} mobile={mobile} />}
      <div className="sr-only">
        <table>
          <caption>Non-empty hours, UTC</caption>
          <tbody>
            {days.map(({ day, cells }) => (
              <tr key={day}>
                <th scope="row">{day}</th>
                <td>
                  {cells
                    .filter((h) => h.events)
                    .map(
                      (h) => `${two(h.hour)}:00 — ${count(h.events, 'event')}, ${count(h.interactions, 'interaction')}`,
                    )
                    .join('; ') || 'No events'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </fieldset>
  )
}

const HourGrid = memo(Grid)
export function CaptureField({ data, now, pinned, pin }: { data: OverviewData; now: number } & Selection) {
  const { range } = data
  return (
    <section className="ov-field">
      <div className="ov-line">
        <h2>Capture field</h2>
        <small>
          {range.period === '24h'
            ? `cells before ${dayLabel.format(new Date(range.from)).split(/[ ,]/)[0]} ${range.from.slice(11, 13)}:00 are outside the window`
            : '1 cell = 1 hour'}
        </small>
      </div>
      <p>
        <Hint data={data} now={now} />
      </p>
      <HourGrid data={data} pinned={pinned} pin={pin} />
      <Legend />
    </section>
  )
}

export function EmptyGrid({ range }: Pick<GridData, 'range'>) {
  return (
    <section className="ov-field">
      <h2>Capture field</h2>
      <div className="ov-placeholder" />
      <Grid data={{ range, hours: emptyHours(range), lures: [] }} />
      <Legend />
    </section>
  )
}
