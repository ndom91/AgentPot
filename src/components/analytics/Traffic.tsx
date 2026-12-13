import { Link, useNavigate } from '@tanstack/react-router'
import { type PointerEvent, useEffect, useRef, useState } from 'react'
import { type Board, day, evidence, iso, num, type Props, type Protocol, protocols, stamp } from '../../lib/analytics'

const kinds = Object.keys(protocols) as Protocol[]
type Bucket = Board['buckets'][number]
function summary(rows: Bucket[], showProtocols = false) {
  if (rows.every((r) => r.requests === null)) return 'No data'
  const total = rows.reduce((n, r) => n + (r.requests ?? 0), 0)
  const answered = rows.reduce((n, r) => n + (r.interactions ?? 0), 0)
  const experiments = rows.reduce((n, r) => n + r.experimentRequests, 0)
  const counts = `${num(total)} request${total === 1 ? '' : 's'} · ${num(answered)} interaction${answered === 1 ? '' : 's'}`
  const label = experiments ? `${counts} · ${num(experiments)} from experiments` : counts
  if (!showProtocols) return label
  const sources = new Set(rows.flatMap((r) => r.sourceIds)).size
  const top = kinds
    .map((p) => ({ p, n: rows.reduce((n, r) => n + r.byProtocol[p], 0) }))
    .filter((s) => s.n)
    .sort((a, b) => b.n - a.n)
  return `${label} · ${num(sources)} source IP${sources === 1 ? '' : 's'} · ${top
    .slice(0, 2)
    .map((t) => `${protocols[t.p]} ${Math.round((100 * t.n) / total)}%`)
    .join(' · ')}`
}
export function Traffic({ data, search, update, phone }: Props) {
  const { range, buckets, cap, spikes, gaps, hourlySpike } = data
  const navigate = useNavigate()
  const container = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(960)
  const [hover, setHover] = useState<number>()
  const [drag, setDrag] = useState<number[]>()
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(250, entry.contentRect.width)))
    if (container.current) observer.observe(container.current)
    return () => observer.disconnect()
  }, [])
  const selection =
    search.selection
      ?.split(':')
      .map((time) => buckets.findIndex((b) => b.start <= Number(time) && b.end > Number(time))) ?? []
  const first = Math.min(...selection),
    last = Math.max(...selection)
  const chosen = buckets[first] && buckets[last] ? buckets.slice(first, last + 1) : []
  const scope = chosen.length ? { ...range, from: iso(buckets[first].start), to: iso(buckets[last].end) } : range
  // Only the outline moves during a drag, so the header can't shift the chart under the pointer.
  const start = drag ? Math.min(...drag) : first
  const end = drag ? Math.max(...drag) : last
  const visible = search.chart ? data.lures.filter((l) => search.pair?.split(',').includes(l.id)) : []
  const shown = kinds.filter((p) => p === 'unmatched' || data.lures.some((l) => l.kind === p))
  const gutter = phone ? 0 : 116,
    step = (width - gutter) / buckets.length,
    x = (i: number) => gutter + i * step
  const strips = visible.length
    ? visible.flatMap((l) =>
        (['requests', 'interactions'] as const).map((key) => ({
          label: `${l.name} · ${key === 'requests' ? 'req' : 'int'}`,
          values: buckets.map((b) => b.byLure[l.id]?.[key] ?? 0),
        })),
      )
    : shown.map((p) => ({ label: protocols[p], values: buckets.map((b) => b.byProtocol[p]) }))
  const tracks = [
    { label: 'Requests', height: 140, y: 24, values: buckets.map((b) => b.requests ?? 0), max: cap },
    {
      label: 'Interactions',
      height: 60,
      y: 192,
      values: buckets.map((b) => b.interactions ?? 0),
      max: Math.max(1, ...buckets.map((b) => b.interactions ?? 0)),
    },
    ...(phone
      ? []
      : strips.map((s, i) => ({ ...s, y: 276 + 26 * i, height: 22, max: Math.min(cap, Math.max(1, ...s.values)) }))),
  ]
  const height = phone ? 264 : 276 + 26 * strips.length
  const peak = Math.max(...tracks[0].values)
  const span = Date.parse(range.to) - Date.parse(range.from)
  const clamp = (i: number) => Math.max(0, Math.min(i, buckets.length - 1))
  const index = (e: PointerEvent<SVGSVGElement>) =>
    clamp(Math.floor((e.clientX - e.currentTarget.getBoundingClientRect().left - gutter) / step))
  const selected = (a: number, b = a) => update({ selection: `${buckets[a].start}:${buckets[b].start}` })
  const clear = () => {
    setDrag(undefined)
    update({ selection: undefined })
  }
  const hovered = hover === undefined ? undefined : buckets[hover]
  const options =
    span <= day ? (['10m', 'hour'] as const) : span <= 31 * day ? (['hour', 'day'] as const) : (['day'] as const)
  const tick = Math.max(
    range.bucket === 'hour' && span > day ? 24 : 1,
    Math.ceil(buckets.length / Math.max(1, Math.floor((width - gutter) / (phone ? 45 : 85)))),
  )
  const spike = spikes[0]
  return (
    <section id="traffic">
      <div className="an-between">
        <h2>{phone && range.bucket === 'day' ? 'Traffic per day' : 'Traffic over time'}</h2>
        {!phone && (
          <div className="an-seg">
            {options.map((bucket) => (
              <button
                type="button"
                key={bucket}
                aria-pressed={range.bucket === bucket}
                onClick={() => update({ bucket, selection: undefined })}
              >
                {bucket === '10m' ? '10 min' : bucket === 'day' ? 'Day' : 'Hour'}
              </button>
            ))}
          </div>
        )}
      </div>
      {chosen.length ? (
        <p className="an-selection" role="status">
          <strong>
            Selected {stamp(scope.from)} – {stamp(scope.to)} UTC
          </strong>
          <span>{summary(chosen)}</span>
        </p>
      ) : (
        !phone && <p>Hover for details or drag to select an interval. Rows share the time axis, not the scale.</p>
      )}
      {data.retainedFrom && data.retainedFrom > Date.parse(range.from) && (
        <p>Retained data starts {stamp(data.retainedFrom)} UTC</p>
      )}
      <div className="an-between">
        <p className="an-key">
          <span>■</span> Requests　■ Interactions　{data.metrics.previous && '┄ Previous period　'}┊ No data{' '}
          {peak > cap && `　// Bars over ${num(cap)} cut`}
        </p>
        {!!chosen.length && (
          <div className="an-selection-actions">
            <Link to="/events" search={evidence(scope)}>
              Open in Events
            </Link>
            <Link to="/sessions" search={scope}>
              Open in Sessions
            </Link>
            <button type="button" onClick={clear}>
              Clear
            </button>
          </div>
        )}
      </div>
      {!!visible.length && (
        <p>
          Comparing: {visible.map((l) => l.name).join(', ')} ·{' '}
          <button type="button" onClick={() => update({ pair: undefined, chart: false })}>
            Clear
          </button>
        </p>
      )}
      <div className="an-chart" ref={container}>
        <svg
          width="100%"
          height={height + 32}
          role="img"
          aria-label={`${data.metrics.current.requests} requests. Peak ${peak} at ${stamp(buckets[tracks[0].values.indexOf(peak)].start)}. ${spikes.length} spikes, ${gaps.length} gaps. Arrow keys select, Shift extends, Enter opens Events, Escape clears.`}
          // biome-ignore lint/a11y/noNoninteractiveTabindex: the chart supports keyboard interval selection and drill-down
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Escape') clear()
            if (e.key === 'Enter' && chosen.length) void navigate({ to: '/events', search: evidence(scope) })
            if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return
            e.preventDefault()
            const next = chosen.length ? clamp(selection[1] + (e.key === 'ArrowRight' ? 1 : -1)) : 0
            selected(e.shiftKey && chosen.length ? selection[0] : next, next)
          }}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId)
            setDrag([index(e), index(e)])
          }}
          onPointerMove={(e) => {
            const i = index(e)
            if (!phone) setHover(i)
            if (drag) setDrag([drag[0], i])
          }}
          onPointerUp={(e) => {
            if (drag) selected(drag[0], index(e))
            setDrag(undefined)
          }}
          onPointerCancel={() => setDrag(undefined)}
          onPointerLeave={() => setHover(undefined)}
        >
          {spikes.map((s) => (
            <rect
              key={s.start}
              x={x(s.start)}
              width={(s.end - s.start + 1) * step}
              height={height}
              fill="var(--bg-200)"
            />
          ))}
          {tracks.map(({ label, height: h, y, values, max }, j) => (
            <g key={`${label}-${y}`}>
              {!phone && (
                <text x={0} y={j < 2 ? y - 8 : y + 15}>
                  {label.length > 14 ? `${label.slice(0, 12)}…` : label}
                  <title>{label}</title>
                </text>
              )}
              {(j === 0 ? [0, 0.5, 1] : [0]).map((level) => (
                <path key={level} d={`M${gutter} ${y + h - h * level}H${width}`} stroke="var(--line-200)" />
              ))}
              {!phone && (
                <text x={110} y={y + 10} textAnchor="end" fontSize="9">
                  {num(max)}
                </text>
              )}
              {values.map((v, i) => {
                const bar = v ? Math.max(1, Math.min(1, v / max) * h) : 0
                return (
                  <g key={buckets[i].start}>
                    {v > 0 && (
                      <rect
                        x={x(i) + step * 0.09}
                        y={y + h - bar}
                        height={bar}
                        width={step * 0.82}
                        fill={v > max ? 'var(--fg-300)' : j === 0 ? '#70737A' : j === 1 ? 'var(--fg-200)' : '#4A4D53'}
                      />
                    )}
                    {v > max && (
                      <path d={`M${x(i)} ${y + 6}l${step} -4m-${step} 8l${step} -4`} stroke="var(--bg-000)" />
                    )}
                    {phone && step >= 32 && buckets[i].requests !== null && (
                      <text x={x(i + 0.5)} y={y + h - bar - 4} textAnchor="middle">
                        {num(v)}
                      </text>
                    )}
                  </g>
                )
              })}
            </g>
          ))}
          <path
            fill="none"
            stroke="var(--fg-400)"
            strokeDasharray={phone ? 'none' : '4 3'}
            d={buckets
              .map((b, i) =>
                b.prevRequests === null
                  ? ''
                  : `${!phone && i && buckets[i - 1].prevRequests !== null ? 'V' : `M${x(i)} `}${164 - 140 * Math.min(1, b.prevRequests / cap)}H${x(i + 1)}`,
              )
              .join(' ')}
          />
          {buckets.map(
            (b, i) =>
              i % tick === 0 && (
                <g key={b.start}>
                  <path d={`M${x(i)} ${height}v4`} stroke="var(--line-300)" />
                  <text x={x(i + 0.5)} textAnchor={i || phone ? 'middle' : 'start'} y={height + 18}>
                    {new Date(b.start).toLocaleString('en-GB', {
                      timeZone: 'UTC',
                      ...(span <= day
                        ? { hour: '2-digit', minute: '2-digit' }
                        : phone && span <= 7 * day
                          ? { weekday: 'short' }
                          : { day: 'numeric', month: 'short' }),
                    })}
                  </text>
                </g>
              ),
          )}
          {phone
            ? buckets.map(
                (b, i) =>
                  gaps.some((g) => g.start < b.end && g.end > b.start) && (
                    <rect
                      key={b.start}
                      x={x(i)}
                      y={1}
                      width={step}
                      height={height}
                      fill="none"
                      stroke="var(--line-300)"
                      strokeDasharray="4 3"
                    />
                  ),
              )
            : gaps.map((g) => {
                const a = (g.start - Date.parse(range.from)) / span,
                  b = (g.end - Date.parse(range.from)) / span
                const left = gutter + a * (width - gutter),
                  w = Math.max(2, (b - a) * (width - gutter))
                return (
                  <g key={g.start}>
                    <rect
                      x={left}
                      y={1}
                      width={w}
                      height={height}
                      fill="var(--bg-100)"
                      stroke="var(--line-300)"
                      strokeDasharray="4 3"
                    />
                    <text transform={`translate(${left + 10} 245) rotate(-90)`}>no data · decoy down</text>
                  </g>
                )
              })}
          {hover !== undefined && (
            <rect x={x(hover)} y={1} width={step} height={height} fill="none" stroke="var(--fg-200)" />
          )}
          {(drag || chosen.length > 0) && (
            <g>
              <rect
                x={x(start)}
                y={1}
                width={(end - start + 1) * step}
                height={height}
                fill="none"
                stroke="var(--accent)"
                strokeWidth={1.5}
              />
              {[start, end + 1].map((i) => (
                <rect key={i} x={x(i) - 3} y={height / 2 - 8} width={6} height={16} fill="var(--accent)" />
              ))}
            </g>
          )}
        </svg>
        {spike && (
          <aside
            className="an-spike"
            style={x(spike.start) > width / 2 ? { right: width - x(spike.start) + 5 } : { left: x(spike.end + 1) + 5 }}
          >
            Spike, no interactions
            <br />
            {summary(buckets.slice(spike.start, spike.end + 1), true)} ·{' '}
            {num((buckets[spike.end].end - buckets[spike.start].start) / 3600000)} h
          </aside>
        )}
        {hovered && hover !== undefined && (
          <aside style={x(hover) > width / 2 ? { right: width - x(hover) + 5 } : { left: x(hover + 1) + 5 }}>
            {stamp(hovered.start)} – {stamp(hovered.end)} UTC
            <br />
            {hovered.requests === null ? (
              'No data'
            ) : (
              <>
                {num(hovered.requests)} requests {hovered.prevRequests !== null && `(${hovered.prevRequests} before)`}
                <br />
                {num(hovered.interactions)} interactions
                <br />
                {shown.map((k) => (
                  <div key={k}>
                    {protocols[k]} · {hovered.byProtocol[k]}
                  </div>
                ))}
                {hovered.experimentRequests > 0 && `${hovered.experimentRequests} from experiments`}
              </>
            )}
            <p>Click to select this {range.bucket === '10m' ? 'interval' : range.bucket}</p>
          </aside>
        )}
      </div>
      {phone && (
        <p>
          {hourlySpike &&
            `${stamp(hourlySpike.start)}: ${num(hourlySpike.requests)} requests in ${hourlySpike.hours} h, 0 interactions. `}
          {gaps
            .map((g) => `${stamp(g.start)}: ${num((g.end - g.start) / 3600000)} h with no data, decoy down.`)
            .join(' ')}
        </p>
      )}
      <div className="sr-only">
        <table>
          <caption>Traffic buckets, UTC</caption>
          <thead>
            <tr>
              {['Start', 'Requests', 'Interactions', 'Previous', ...shown].map((k) => (
                <th key={k}>{k}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {buckets.map((b) => (
              <tr key={b.start}>
                <td>{stamp(b.start)}</td>
                <td>{b.requests ?? 'No data'}</td>
                <td>{num(b.interactions)}</td>
                <td>{num(b.prevRequests)}</td>
                {shown.map((k) => (
                  <td key={k}>{b.requests === null ? '—' : b.byProtocol[k]}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}
