import { useEffect, useRef } from 'react'
import { lureName } from '../lib/event-search'
import type { RequestRow } from '../server/requests'

export function bytes(value: number | null) {
  if (value === null) return '—'
  return value < 1024 ? `${value} B` : `${(value / 1024).toFixed(1)} KB`
}
export function duration(value: number | null) {
  if (value === null) return '—'
  return value < 1000 ? `${value} ms` : `${(value / 1000).toFixed(1)} s`
}
const dayFormat = new Intl.DateTimeFormat('en-GB', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
})

function runs(rows: RequestRow[]) {
  const groups: { day: string; heading: boolean; gap: number | null; rows: RequestRow[] }[] = []
  for (const row of rows) {
    const day = row.timestamp.slice(0, 10)
    const prior = groups.at(-1)
    const gap = prior?.rows.at(-1)?.pause ?? null
    if (!prior || prior.day !== day || gap) groups.push({ day, heading: prior?.day !== day, gap, rows: [row] })
    else prior.rows.push(row)
  }
  return groups
}

type Props = {
  rows: RequestRow[]
  days: Record<string, number>
  same: { peer?: string; route?: string; session?: string }
  lure?: string
  selected?: string
  choose: (key: string) => void
}

export function RequestTable({ rows, days, same, lure, selected, choose }: Props) {
  const current = useRef<HTMLTableRowElement>(null)
  useEffect(() => {
    if (selected) {
      if (document.activeElement?.closest('.request-row'))
        current.current?.querySelector('button')?.focus({ preventScroll: true })
      current.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
  }, [selected])
  const extra = (['peer', 'route', 'session'] as const).filter((key) => same[key] === undefined)
  const labels = { peer: 'Peer', route: 'Route', session: 'MCP session' }
  const columns: [string, number][] = [
    ['Time (UTC)', 12],
    ['Since prev.', 7],
    [lure === 'mcp' ? 'JSON-RPC method' : 'Method', 22],
    ['Result', lure ? 30 : 21],
    ['Status', 7],
    ['In', 7],
    ['Out', 8],
    ['Took', 7],
  ]
  if (!lure) columns.splice(2, 0, ['Lure', 9])
  for (const key of extra) columns.splice(columns.length - 4, 0, [labels[key], 16])
  const total = 100 + extra.length * 16
  return (
    <table
      className="request-table"
      aria-label="Requests by UTC day"
      style={{ minWidth: `${940 + extra.length * 152}px` }}
    >
      <colgroup>
        {columns.map(([label, width]) => (
          <col key={label} style={{ width: `${(width * 100) / total}%` }} />
        ))}
      </colgroup>
      {runs(rows).map(({ day, heading, gap, rows: batch }) => (
        <tbody key={batch[0].key}>
          {gap !== null && (
            // biome-ignore lint/a11y/noAriaHiddenOnFocusable: This decorative row has no focusable descendants.
            <tr aria-hidden="true" className="request-pause">
              <td colSpan={columns.length}>
                <span />
                {(gap / 1000).toFixed(1)} s earlier
              </td>
            </tr>
          )}
          {heading && (
            <>
              <tr className="request-day">
                <th colSpan={columns.length} scope="rowgroup">
                  <div>
                    {dayFormat.format(new Date(day)).replace(',', '')}
                    <span>
                      {days[day]} {days[day] === 1 ? 'request' : 'requests'}
                    </span>
                  </div>
                </th>
              </tr>
              <tr className="request-columns">
                {columns.map(([title]) => (
                  <th key={title} scope="col">
                    {title}
                  </th>
                ))}
              </tr>
            </>
          )}
          {batch.map((row) => {
            const code = row.rpcError ?? row.status
            const tone =
              row.rpcError !== null
                ? 'warning'
                : (row.status ?? 0) >= 500
                  ? 'danger'
                  : (row.status ?? 0) >= 400
                    ? 'warning'
                    : 'muted'
            return (
              <tr
                key={row.key}
                className="request-row"
                aria-current={row.key === selected}
                ref={row.key === selected ? current : null}
                onClick={() => choose(row.key)}
              >
                <td>
                  <time dateTime={row.timestamp}>{row.timestamp.slice(11, 23)}</time>
                </td>
                <td className="muted">{row.since === null ? '—' : `+${row.since} ms`}</td>
                {!lure && <td title={lureName(row.lure)}>{lureName(row.lure)}</td>}
                <th scope="row">
                  <button
                    type="button"
                    title={row.method}
                    onClick={(e) => {
                      e.stopPropagation()
                      choose(row.key)
                    }}
                  >
                    {row.method}
                  </button>
                </th>
                <td className="request-result">
                  <bdi>{row.result}</bdi>
                </td>
                {extra.map((key) => (
                  <td key={key} title={row[key]}>
                    <bdi>{row[key]}</bdi>
                  </td>
                ))}
                <td className={tone}>{code ?? '—'}</td>
                <td>{bytes(row.bytesIn)}</td>
                <td>{bytes(row.bytesOut)}</td>
                <td>{duration(row.duration)}</td>
              </tr>
            )
          })}
        </tbody>
      ))}
    </table>
  )
}
