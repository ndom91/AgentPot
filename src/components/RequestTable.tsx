import { useVirtualizer } from '@tanstack/react-virtual'
import { Fragment, memo, type Ref, useEffect, useMemo, useRef } from 'react'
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
  const columns: [string, number][] = [['Time (UTC)', 12]]
  if (!lure) columns.push(['Lure', 10])
  columns.push([lure === 'mcp' ? 'JSON-RPC method' : 'Method', 17], ['Result', lure ? 27 : 17])
  if (same.peer === undefined) columns.push(['Peer', 16])
  columns.push(['Route', 8], ['Path', 20])
  if (same.session === undefined) columns.push(['MCP session', 16])
  columns.push(['Status', 7], ['In', 7], ['Out', 8], ['Took', 7])
  const total = columns.reduce((sum, [, width]) => sum + width, 0)
  return (
    <table
      ref={table}
      className="request-table"
      aria-label="Requests by UTC day"
      style={{ minWidth: `${total * 9.5}px` }}
    >
      <colgroup>
        {columns.map(([label, width]) => (
          <col key={label} style={{ width: `${(width * 100) / total}%` }} />
        ))}
      </colgroup>
      {start > 0 && (
        <tbody aria-hidden="true" style={{ height: start }}>
          <tr />
        </tbody>
      )}
      {chunks.map((chunk) => {
        const from = chunk.index * chunkSize
        return (
          <tbody key={chunk.key} data-index={chunk.index} ref={virtual.measureElement}>
            {rows.slice(from, from + chunkSize).map((row, i) => {
              const previous = rows[from + i - 1]
              const day = row.timestamp.slice(0, 10)
              const heading = previous?.timestamp.slice(0, 10) !== day
              const gap = previous?.pause ?? null
              return (
                <Fragment key={row.key}>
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
                  <Row
                    row={row}
                    tabbable={from + i === tabIndexRow}
                    current={row.key === selected ? current : null}
                    choose={choose}
                    same={same}
                    lure={lure}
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
}: Pick<Props, 'choose' | 'lure' | 'same'> & {
  row: RequestRow
  tabbable: boolean
  current: Ref<HTMLTableRowElement>
}) {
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
      {!lure && <td title={row.label ?? lureName(row.lure)}>{row.label ?? lureName(row.lure)}</td>}
      <th scope="row" title={row.method}>
        {row.method}
      </th>
      <td className="request-result">
        <bdi>{row.result}</bdi>
      </td>
      {same.peer === undefined && (
        <td title={row.peer}>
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
