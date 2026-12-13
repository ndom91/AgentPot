import { Link } from '@tanstack/react-router'
import { GitCompareArrows } from 'lucide-react'
import { type Board, change, evidence, num, type Props, protocols, stamp } from '../../lib/analytics'
import { Checkbox } from '../Checkbox'
import { EmptyGrid } from '../EmptyState'
import { Hint, Tooltip } from '../Tooltip'

const panels = {
  http: ['HTTP agent', 'conversations'],
  mcp: ['MCP', 'sessions + requests', 'Client-sent Mcp-Session-Id only. Unlinked: initialize · list · call.'],
  openai: ['OpenAI-compatible', 'requests · not linked'],
  a2a: ['A2A', 'contexts', 'Only context IDs link messages. Unknown contexts are outlined.'],
}
const stepHints: Record<string, string> = {
  'Follow-up completion': 'Follow-up means the request included an earlier assistant message.',
}
const directHint = 'Direct means no card fetch from the same IP in this range. Same IP is not a link.'
const columns = {
  name: 'Lure',
  kind: 'Protocol',
  requests: 'Requests',
  sources: 'Source IPs',
  interactions: 'Interactions',
  errors: 'Errors',
  previous: 'Trend',
}
const columnHints: Partial<Record<keyof typeof columns, string>> = {
  errors: '4xx and 5xx responses as a share of requests',
  previous: 'Requests compared with the previous period',
}
const ranks = {
  tools: ['Most invoked MCP tools', 'No MCP tool calls in this selection.'],
  clients: ['Reported clients and SDKs', 'No clients or SDKs reported in this selection.'],
  endpoints: ['Most requested endpoints', 'No endpoints recorded in this selection.'],
  statuses: ['Status and JSON-RPC errors', 'No HTTP statuses or JSON-RPC errors in this selection.'],
}
const hist = {
  depth: ['Session depth', '1', '2', '3', '4', '5', '6+'],
  duration: ['Session duration', '<1s', '1–10s', '10–60s', '1–10m', '10–30m', '30m+'],
  returning: ['New vs returning source IPs', 'New', 'Returning'],
}
export function exportTables(data: Board) {
  const rows: unknown[][] = [
    ['From UTC', 'To UTC', 'Protocol', 'Lure', 'Experiments'],
    [data.range.from, data.range.to, data.range.protocol, data.range.lure, data.range.experiments],
    ['Metric', 'Current', 'Previous'],
  ]
  for (const [k, v] of Object.entries(data.metrics.current))
    rows.push([k, v, data.metrics.previous?.[k as keyof typeof data.metrics.current]])
  rows.push(
    [],
    ['Start UTC', 'Requests', 'Interactions', 'Previous', 'Experiment requests', ...Object.values(protocols)],
  )
  for (const b of data.buckets)
    rows.push([
      new Date(b.start).toISOString(),
      b.requests,
      b.interactions,
      b.prevRequests,
      b.experimentRequests,
      ...Object.values(b.byProtocol).map((n) => (b.requests === null ? null : n)),
    ])
  rows.push([], ['Protocol', 'Step', 'Count', 'Direct', 'Conversion', 'Drop-off'])
  for (const [p, steps] of Object.entries(data.funnels))
    for (const s of steps ?? []) rows.push([p, s.name, s.count, s.direct, s.converted, s.lost])
  rows.push([], ['Lure', 'Protocol', 'Requests', 'Source IPs', 'Interactions', 'Errors %', 'Previous requests'])
  for (const l of data.lures) rows.push([l.name, l.kind, l.requests, l.sources, l.interactions, l.errors, l.previous])
  for (const [key, list] of Object.entries(data.breakdowns)) {
    rows.push([], [key, 'Count'])
    if (Array.isArray(list)) for (const item of list) rows.push([item.value, item.count])
    else for (const [i, v] of list.values.entries()) rows.push([hist[key as keyof typeof hist][i + 1], v])
  }
  const csv = rows
    .map((row) =>
      row
        .map(
          (v) =>
            `"${String(v ?? '')
              .replace(/^\s*[=+@-]/, "'$&")
              .replaceAll('"', '""')}"`,
        )
        .join(','),
    )
    .join('\r\n')
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
  a.download = 'agentpot-analytics.csv'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
function conversion(step: { converted: number | null; id?: unknown }, unlinked: boolean): string {
  if (step.converted !== null) return `${num(100 * step.converted)}%`
  if (step.id) return '—'
  // The protocol header already says "not linked" when no step links.
  return unlinked ? '' : 'not linked'
}

export function Journeys({ data, phone }: Props) {
  return (
    <section>
      <h2>Protocol journeys</h2>
      <p className="an-key">
        ■ Linked　□ Entered directly　<span>■</span> Not linked　┊ No link across　— No conversion{'　'}
        <b>Drop-off opens those sessions</b>
      </p>
      <div className="an-grid">
        {(Object.keys(panels) as (keyof typeof panels)[]).map((p) => {
          if (
            (data.range.protocol && data.range.protocol !== p) ||
            (data.range.lure && !data.lures.some((l) => l.kind === p))
          )
            return null
          const [name, unit, note] = panels[p],
            steps = data.funnels[p],
            unlinkedMcp = p === 'mcp' && steps && !data.hasLinkedMcp,
            unlinked = !!steps?.every((s) => !s.id),
            max = Math.max(1, ...(steps ?? []).map((s) => s.count))
          const summary = phone
            ? `${data.lures.filter((l) => l.kind === p).reduce((a, l) => a + l.requests, 0)} requests${unlinked ? ' · not linked' : ''}`
            : unlinkedMcp
              ? 'requests · not linked'
              : unit
          const hint = unlinkedMcp ? 'No client sent an Mcp-Session-Id, so requests are counted separately.' : note
          return (
            <article key={p}>
              <h3 className="an-journey-title">
                {name} <small className="an-tag">{protocols[p]}</small>
                {hint ? (
                  <Hint className="an-hint" label={hint}>
                    {summary}
                  </Hint>
                ) : (
                  <span>{summary}</span>
                )}
              </h3>
              {!steps ? (
                <div className="an-thin">
                  No {name} lure configured.{' '}
                  <Link to="/lures/new" search={{ kind: p }}>
                    Create one →
                  </Link>
                </div>
              ) : (
                <div className="an-steps">
                  {steps.map((s, i) => {
                    const reason: Record<string, string> = {
                      answer: 'no answer',
                      continue: 'stopped',
                      complete: 'incomplete',
                      list: 'no list',
                      invoke: 'no call',
                      again: 'one call',
                      context: 'one message',
                    }
                    const loss = `−${s.lost} ${reason[s.next]}`
                    return (
                      <div
                        key={s.name}
                        className="an-step"
                        data-linked={!!s.id}
                        data-divider={i === 0 ? '' : s.id && steps[i - 1].id ? 'arrow' : 'dash'}
                      >
                        {stepHints[s.name] ? (
                          <Hint className="an-hint" label={stepHints[s.name]}>
                            {s.name}
                          </Hint>
                        ) : (
                          <span>{s.name}</span>
                        )}
                        <strong data-zero={!s.count}>{num(s.count)}</strong>
                        <div className="an-bar">
                          <i style={{ [phone ? 'width' : 'height']: `${(100 * (s.count - s.direct)) / max}%` }} />
                          <i
                            title={`${s.direct} entered here directly`}
                            style={{ [phone ? 'width' : 'height']: `${(100 * s.direct) / max}%` }}
                          />
                        </div>
                        <small
                          title={s.converted === null && !unlinked ? 'No shared ID with the previous step' : undefined}
                        >
                          {conversion(s, unlinked)}
                        </small>
                        {s.lost > 0 && (
                          <Link
                            title={loss}
                            to="/sessions"
                            search={{ ...data.range, protocol: p, reached: s.id, notReached: s.next }}
                          >
                            {loss}
                          </Link>
                        )}
                        <small>
                          {p === 'http' && s.direct ? (
                            <Hint className="an-hint" label={directHint}>
                              {s.note}
                            </Hint>
                          ) : (
                            s.note
                          )}
                        </small>
                      </div>
                    )
                  })}
                </div>
              )}
            </article>
          )
        })}
      </div>
    </section>
  )
}
export function Lures({ data, search, update }: Props) {
  const pair = search.pair?.split(',') ?? []
  const sort = Object.hasOwn(columns, search.sort ?? '') ? (search.sort as keyof typeof columns) : 'interactions'
  const items = [...data.lures].sort((a, b) => {
    const value = (r: typeof a) => (sort === 'previous' ? (r.previous ? r.requests / r.previous : -1) : (r[sort] ?? -1))
    const left = value(a),
      right = value(b)
    const order =
      typeof left === 'number' && typeof right === 'number'
        ? left - right
        : String(left).localeCompare(String(right), 'en', { numeric: true })
    return order * (search.ascending ? 1 : -1)
  })
  return (
    <section>
      <h2>Lures</h2>
      <div className="an-scroll">
        <table>
          <thead>
            <tr>
              <th>
                <Tooltip label="Tick two to compare them in the chart">
                  <button type="button" aria-label="Compare">
                    <GitCompareArrows size={13} aria-hidden />
                  </button>
                </Tooltip>
              </th>
              {(Object.entries(columns) as [keyof typeof columns, string][]).map(([k, label]) => {
                const hint = columnHints[k]
                const button = (
                  <button
                    type="button"
                    className={hint ? 'an-hint' : undefined}
                    onClick={() => update({ sort: k, ascending: k === sort ? !search.ascending : k === 'name' })}
                  >
                    {label} {sort === k ? (search.ascending ? '↑' : '↓') : ''}
                  </button>
                )
                return (
                  <th key={k} aria-sort={sort !== k ? 'none' : search.ascending ? 'ascending' : 'descending'}>
                    {hint ? <Tooltip label={hint}>{button}</Tooltip> : button}
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody>
            {items.map((l) => {
              const unmatched = l.kind === 'unmatched',
                checked = pair.includes(l.id)
              return (
                <tr key={l.id} data-off={!unmatched && !l.enabled} data-selected={checked}>
                  <td>
                    {!unmatched && (
                      <Checkbox
                        aria-label={`Compare ${l.name}`}
                        checked={checked}
                        disabled={!checked && pair.length >= 2}
                        onChange={() =>
                          update({
                            pair: checked
                              ? pair.filter((id) => id !== l.id).join(',') || undefined
                              : [...pair, l.id].join(','),
                            chart: false,
                          })
                        }
                      />
                    )}
                  </td>
                  <td>
                    {l.name}
                    {!unmatched && l.offSince && (
                      <p>
                        disabled {stamp(l.offSince)} · {l.requests} requests before that
                      </p>
                    )}
                  </td>
                  <td>
                    <small className="an-tag">
                      {unmatched ? '—' : protocols[l.kind]}
                      {!l.enabled && !unmatched && ' · OFF'}
                    </small>
                  </td>
                  <td data-unit=" req">
                    <Link
                      to="/events"
                      search={{
                        ...evidence(data.range),
                        lureId: unmatched ? undefined : l.id,
                        lure: unmatched ? 'unmatched' : undefined,
                      }}
                    >
                      {num(l.requests)}
                    </Link>
                  </td>
                  <td data-unit=" IPs">{num(l.sources)}</td>
                  <td data-unit=" interactions">{unmatched ? '—' : num(l.interactions)}</td>
                  <td data-unit=" errors" className={l.errors ? 'an-warn' : ''}>
                    {l.errors === null ? '—' : `${num(l.errors)}%`}
                  </td>
                  <td>{l.fresh ? 'new' : change(l.requests, l.previous)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {pair.length === 2 && (
        <div className="an-line">
          2 selected:{' '}
          {items
            .filter((l) => pair.includes(l.id))
            .map((l) => l.name)
            .join(' and ')}{' '}
          <button
            type="button"
            onClick={() => {
              update({ chart: true })
              document.getElementById('traffic')?.scrollIntoView()
            }}
          >
            Compare in chart
          </button>
          <button type="button" onClick={() => update({ chart: false, pair: undefined })}>
            Clear
          </button>
        </div>
      )}
    </section>
  )
}
export function Breakdowns({ data, update }: Props) {
  const b = data.breakdowns,
    thin = b.depth.insufficient
  const flood = thin && data.metrics.current.requests >= 1000 && !b.tools.length
  return (
    <section>
      <h2>Breakdowns</h2>
      <div className="an-grid">
        {(Object.keys(ranks) as (keyof typeof ranks)[]).map((key) => {
          const items = b[key]
          const [title, empty] = ranks[key]
          if (key === 'tools' && flood) return null
          return (
            <article key={key} className="an-ranking">
              <h3>{title}</h3>
              {!items.length && (
                <p className="an-rank-empty">
                  <EmptyGrid kind="no-match" columns={5} />
                  {empty}
                </p>
              )}
              {items.map((item) => (
                <Link
                  className="an-rank"
                  key={item.value}
                  to="/events"
                  search={{ ...evidence(data.range), group: item.group, value: item.value }}
                >
                  <span title={item.value}>{item.value}</span>
                  <i style={{ width: `${(100 * item.count) / items[0].count}%` }} />
                  {num(item.count)}
                  <small>{num((100 * item.count) / data.metrics.current.requests)}%</small>
                </Link>
              ))}
            </article>
          )
        })}
      </div>
      {flood && (
        <div className="an-thin">
          Session depth · duration · MCP tools · {thin.reason} This is too little data, not zero activity.{' '}
          <button
            type="button"
            onClick={() =>
              update({ period: '7d', to: undefined, from: undefined, bucket: undefined, selection: undefined })
            }
          >
            Widen to 7 days
          </button>
        </div>
      )}
      <div className="an-grid">
        {(Object.keys(hist) as (keyof typeof hist)[]).map((key) => {
          const { values, insufficient } = b[key]
          if (flood && key !== 'returning') return null
          return (
            <article key={key}>
              <h3>{hist[key][0]}</h3>
              {insufficient ? (
                <div className="an-thin">{insufficient.reason}</div>
              ) : (
                <div className="an-hist">
                  {values.map((n, i) => (
                    <div key={hist[key][i + 1]}>
                      {n}
                      <i style={{ height: (60 * n) / Math.max(1, ...values) }} />
                      {hist[key][i + 1]}
                    </div>
                  ))}
                </div>
              )}
            </article>
          )
        })}
      </div>
    </section>
  )
}
