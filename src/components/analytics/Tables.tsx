import { Link } from '@tanstack/react-router'
import { type Board, change, evidence, num, type Props, protocols, stamp } from '../../lib/analytics'

const panels = {
  http: [
    'HTTP agent',
    'conversations',
    'Direct means no card fetch from the same IP in this range. Same IP is not a link.',
  ],
  mcp: ['MCP', 'sessions + requests', 'Client-sent Mcp-Session-Id only. Unlinked: initialize · list · call.'],
  openai: [
    'OpenAI-compatible',
    'requests · not linked',
    'Follow-up means the request included an earlier assistant message.',
  ],
  a2a: ['A2A', 'contexts', 'Only context IDs link messages. Unknown contexts are outlined.'],
}
const columns = {
  name: 'Lure',
  kind: 'Protocol',
  requests: 'Requests',
  sources: 'Source IPs',
  interactions: 'Interactions',
  errors: 'Errors',
  previous: 'Trend',
}
const ranks = {
  tools: 'Most invoked MCP tools',
  clients: 'Reported clients and SDKs',
  endpoints: 'Most requested endpoints',
  statuses: 'Status and JSON-RPC errors',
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
export function Journeys({ data, phone }: Props) {
  return (
    <section>
      <h2>Protocol journeys</h2>
      <p>
        Steps are linked only by IDs the protocol carries; a source IP never links requests. Bars are scaled within each
        protocol.
      </p>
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
            max = Math.max(1, ...(steps ?? []).map((s) => s.count))
          return (
            <details key={p} open={!phone || p === 'http' || p === 'mcp'}>
              <summary>
                {name} <small className="an-tag">{protocols[p]}</small>
                <span>
                  {phone
                    ? `${data.lures.filter((l) => l.kind === p).reduce((a, l) => a + l.requests, 0)} requests`
                    : unit}
                </span>
              </summary>
              {!steps ? (
                <div className="an-thin">
                  No {name} lure configured.{' '}
                  <Link to="/lures/new" search={{ kind: p }}>
                    Create one →
                  </Link>
                </div>
              ) : (
                <>
                  <div className="an-steps">
                    {p === 'mcp' && steps.length === 3 && (
                      <div className="an-thin">
                        No client sent an Mcp-Session-Id, so no steps could be linked. That’s missing data, not zero
                        progress.
                      </div>
                    )}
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
                          <span>{s.name}</span>
                          <strong data-zero={!s.count}>{num(s.count)}</strong>
                          <div className="an-bar">
                            <i style={{ [phone ? 'width' : 'height']: `${(100 * (s.count - s.direct)) / max}%` }} />
                            <i
                              title={`${s.direct} entered here directly`}
                              style={{ [phone ? 'width' : 'height']: `${(100 * s.direct) / max}%` }}
                            />
                          </div>
                          <small title={s.converted === null ? 'No shared ID with the previous step' : undefined}>
                            {s.converted !== null ? `${num(100 * s.converted)}%` : s.id ? '—' : 'not linked'}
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
                          <small>{s.note}</small>
                        </div>
                      )
                    })}
                  </div>
                  <p>{note}</p>
                </>
              )}
            </details>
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
      <div className="an-between">
        <h2>Lures</h2>
        <small>Click a header to sort</small>
      </div>
      <p>
        Errors are 4xx and 5xx as a share of requests. Trend compares requests with the previous period. Tick two to
        compare them in the chart.
      </p>
      <div className="an-scroll">
        <table>
          <thead>
            <tr>
              <th aria-label="Compare" />
              {Object.entries(columns).map(([k, label]) => (
                <th key={k} aria-sort={sort !== k ? 'none' : search.ascending ? 'ascending' : 'descending'}>
                  <button
                    type="button"
                    onClick={() => update({ sort: k, ascending: k === sort ? !search.ascending : k === 'name' })}
                  >
                    {label} {sort === k ? (search.ascending ? '↑' : '↓') : ''}
                  </button>
                </th>
              ))}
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
                      <input
                        type="checkbox"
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
                    {unmatched ? (
                      <p>no lure matched the path</p>
                    ) : (
                      l.offSince && (
                        <p>
                          disabled {stamp(l.offSince)} · {l.requests} requests before that
                        </p>
                      )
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
export function Breakdowns({ data, phone, update }: Props) {
  const b = data.breakdowns,
    thin = b.depth.insufficient
  const flood = thin && data.metrics.current.requests >= 1000 && !b.tools.length
  return (
    <section>
      <details open={!phone}>
        <summary>Breakdowns</summary>
        <div className="an-grid">
          {(Object.keys(ranks) as (keyof typeof ranks)[]).map((key) => {
            const items = b[key]
            if (key === 'tools' && flood) return null
            return (
              <article key={key}>
                <h3>{ranks[key]}</h3>
                {key === 'clients' && <p>User-Agent or clientInfo · not verified</p>}
                {!items.length && <p>No matching requests</p>}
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
        <details open={window.innerWidth >= 1200}>
          <summary>More breakdowns</summary>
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
        </details>
      </details>
    </section>
  )
}
