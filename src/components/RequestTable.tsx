import { useVirtualizer } from '@tanstack/react-virtual'
import { Fragment, memo, type Ref, useContext, useEffect, useMemo, useRef } from 'react'
import { lureName } from '../lib/event-search'
import { type Protocol, protocolFor } from '../lib/protocols'
import type { RequestRow } from '../server/requests'
import { CountryFlag, countryName } from './CountryFlag'
import { ListenerContext } from './SidebarStatus'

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

const chunkSize = 25

type Props = {
  rows: RequestRow[]
  days: Record<string, number>
  same: { peer?: string; session?: string }
  lure?: string
  selected?: string
  choose: (key: string) => void
}

export const RequestTable = memo(function RequestTable({ rows, days, same, lure, selected, choose }: Props) {
  const current = useRef<HTMLTableRowElement>(null)
  const listener = useContext(ListenerContext)
  // Locally every lure shares one loopback address, so only public hostnames tell lures apart.
  const hosts: Partial<Record<Protocol, string | null>> = listener?.proxied ? listener.base : {}
  const table = useRef<HTMLTableElement>(null)
  const virtual = useVirtualizer({
    count: Math.ceil(rows.length / chunkSize),
    getScrollElement: () => table.current?.parentElement ?? null,
    estimateSize: (index) => Math.min(chunkSize, rows.length - index * chunkSize) * 34,
    initialRect: { width: 1024, height: 800 },
    overscan: 2,
  })
  const chunks = virtual.getVirtualItems()
  const start = chunks[0]?.start ?? 0
  const end = virtual.getTotalSize() - (chunks.at(-1)?.end ?? 0)
  const index = useMemo(() => (selected ? rows.findIndex((row) => row.key === selected) : -1), [rows, selected])
  const visible = chunks.some((chunk) => chunk.index === Math.floor(index / chunkSize))
  const tabIndexRow = visible ? index : (chunks[0]?.index ?? 0) * chunkSize
  const lastSelection = useRef<string>(undefined)
  useEffect(() => {
    if (!selected || index < 0) {
      lastSelection.current = undefined
      return
    }
    if (lastSelection.current === selected) return
    if (!visible) {
      virtual.scrollToIndex(Math.floor(index / chunkSize), { align: 'start' })
    } else {
      lastSelection.current = selected
      if (document.activeElement?.closest('.request-row'))
        current.current?.querySelector('button')?.focus({ preventScroll: true })
      current.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    }
  }, [selected, index, visible, virtual])
  // Minimum widths in pixels. Share extra space proportionally as columns or the detail pane disappear.
  const columns: [string, number][] = [['Time (UTC)', 100]]
  if (!lure) columns.push(['Lure', 190])
  columns.push([lure === 'mcp' || lure === 'a2a' ? 'JSON-RPC method' : 'Method', 112], ['Result', lure ? 180 : 106])
  if (same.peer === undefined) columns.push(['Peer', 128])
  columns.push(['Route', 48], ['Path', 94])
  if (same.session === undefined) columns.push(['MCP session', 88])
  columns.push(['Status', 52], ['In', 58], ['Out', 58], ['Took', 60])
  const total = columns.reduce((sum, [, width]) => sum + width, 0)
  const headings = (
    <tr className="request-columns">
      {columns.map(([title]) => (
        <th key={title} scope="col">
          {title}
        </th>
      ))}
    </tr>
  )
  return (
    <table ref={table} className="request-table" aria-label="Requests by UTC day" style={{ minWidth: total }}>
      <colgroup>
        {columns.map(([label, width]) => (
          <col key={label} style={{ width: `${(width * 100) / total}%` }} />
        ))}
      </colgroup>
      {start > 0 && (
        <>
          {/* Keep a header in the spacer when the start of the day has scrolled out of the virtual range. */}
          <thead>{headings}</thead>
          <tbody aria-hidden="true" style={{ height: `calc(${start}px - var(--request-header-height))` }}>
            <tr />
          </tbody>
        </>
      )}
      {chunks.map((chunk) => {
        const from = chunk.index * chunkSize
        return (
          <tbody key={chunk.key} data-index={chunk.index} ref={virtual.measureElement}>
            {rows.slice(from, from + chunkSize).map((row, i) => {
              const previous = rows[from + i - 1]
              const day = row.timestamp.slice(0, 10)
              const heading = previous?.timestamp.slice(0, 10) !== day
              return (
                <Fragment key={row.key}>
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
                      {headings}
                    </>
                  )}
                  <Row
                    row={row}
                    tabbable={from + i === tabIndexRow}
                    current={row.key === selected ? current : null}
                    choose={choose}
                    same={same}
                    lure={lure}
                    host={hosts[protocolFor(row.lure)]?.replace(/^https?:\/\//, '')}
                  />
                </Fragment>
              )
            })}
          </tbody>
        )
      })}
      {end > 0 && (
        <tbody aria-hidden="true" style={{ height: end }}>
          <tr />
        </tbody>
      )}
    </table>
  )
})

const Row = memo(function Row({
  row,
  tabbable,
  current,
  choose,
  same,
  lure,
  host,
}: Pick<Props, 'choose' | 'lure' | 'same'> & {
  row: RequestRow
  host?: string
  tabbable: boolean
  current: Ref<HTMLTableRowElement>
}) {
  const code = row.rpcError ?? row.status
  const name = row.label ?? lureName(row.lure)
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
      className="request-row"
      data-request={row.key}
      aria-current={!!current}
      ref={current}
      onClick={() => choose(row.key)}
    >
      <td>
        <button type="button" tabIndex={tabbable ? 0 : -1} aria-label={`Inspect ${row.method} at ${row.timestamp}`}>
          <time dateTime={row.timestamp}>{row.timestamp.slice(11, 23)}</time>
        </button>
      </td>
      {!lure && (
        <td title={host ? `${name} · ${host}` : name}>
          {name}
          {host && <span className="muted"> {host}</span>}
        </td>
      )}
      <th scope="row" title={row.method}>
        {row.method}
      </th>
      <td className="request-result">
        <bdi>{row.result}</bdi>
      </td>
      {same.peer === undefined && (
        <td title={row.country ? `${row.peer} · ${countryName(row.country)}` : row.peer}>
          <CountryFlag code={row.country} />
          <bdi>{row.peer}</bdi>
        </td>
      )}
      <td>{row.verb ?? '—'}</td>
      <td title={row.path ?? undefined}>
        <bdi>{row.path ?? <span className="muted">Not captured</span>}</bdi>
      </td>
      {same.session === undefined && (
        <td title={row.session}>
          <bdi>{row.session}</bdi>
        </td>
      )}
      <td className={tone}>{code ?? '—'}</td>
      <td>{bytes(row.bytesIn)}</td>
      <td>{bytes(row.bytesOut)}</td>
      <td>{duration(row.duration)}</td>
    </tr>
  )
})
