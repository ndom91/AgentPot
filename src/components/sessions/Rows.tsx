import { Link, useNavigate } from '@tanstack/react-router'
import { useEffect, useRef } from 'react'
import { allRequests } from '../../lib/requests'
import {
  clock,
  elapsed,
  groupSessions,
  type SessionPage,
  type SessionRow,
  type SessionSearch,
  sharedSource,
  windows,
} from '../../lib/sessions'
import { MarkedText } from '../Conversation'

const dayFormat = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'short', timeZone: 'UTC' })
const count = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`

export type ListProps = { data: SessionPage; search: SessionSearch; index: number; select: (index: number) => void }

export function Lure({ row }: { row: SessionRow }) {
  return (
    <span className="sl-lure">
      <span title={row.lure.name}>{row.lure.name}</span>
      <b>{row.kind.toUpperCase()}</b>
    </span>
  )
}

export function idle(row: SessionRow, now: number) {
  if (row.state === 'Expired') return `${row.idleMinutes} min idle`
  if (row.state === 'Open') return `idle ${Math.max(0, Math.floor((now - row.idleSince) / 60000))} min`
  return ''
}

function Burst({ rows }: { rows: SessionRow[] }) {
  const first = rows[rows.length - 1].startedAt
  const last = rows[0].startedAt
  const span = Date.parse(last) - Date.parse(first)
  return (
    <p className="sl-burst">
      {clock(first)}
      {rows.length > 1 && `–${clock(last)}`} · {count(rows.length, 'session')}
      {span > 0 && ` in ${elapsed(span)}`}
      {sharedSource(rows) && ' · same peer and User-Agent'}
    </p>
  )
}

function Progress({ row }: { row: SessionRow }) {
  return (
    <span className="sl-progress">
      <span aria-hidden="true">
        {row.steps.slice(0, row.kind === 'http' ? undefined : 6).map((step) => (
          <i key={step.id} data-progress={step.status} />
        ))}
        {row.kind === 'mcp' && row.calls > 6 && `+${row.calls - 6}`}
      </span>
      <span title={row.progressSummary}>{row.progressSummary}</span>
    </span>
  )
}

function Cells({ row, now }: { row: SessionRow; now: number }) {
  return (
    <>
      <span>
        <strong>
          <bdi>{row.shortId}</bdi>
        </strong>
        <Lure row={row} />
      </span>
      <span>
        <span className="sl-input" data-method={row.kind === 'mcp' && !row.called}>
          <bdi>
            <MarkedText turn={row.firstInput} />
          </bdi>
        </span>
        <Progress row={row} />
      </span>
      <span className="sl-peer">
        <span title={row.peer}>
          {row.peer}
          {row.sources > 1 && ` +${row.sources - 1}`}
        </span>
        <small title={row.userAgent ?? undefined}>
          <bdi>{row.userAgent ?? '—'}</bdi>
        </small>
      </span>
      <span>
        <time dateTime={row.startedAt} title={row.startedAt}>
          {clock(row.startedAt)}
        </time>
        <small>
          {elapsed(row.activeMs)} · {row.kind === 'http' ? count(row.messages, 'msg') : count(row.calls, 'call')}
        </small>
      </span>
      <span className="sl-state" data-open={row.state === 'Open'}>
        {row.state}
        <small>{idle(row, now)}</small>
      </span>
    </>
  )
}

function ShortList({ data, search }: Pick<ListProps, 'data' | 'search'>) {
  const { unsessioned: u, sessions, wider } = data
  if (!u) return null
  const first = sessions[0]
  const same = sessions.length > 1 && sessions.every((row) => row.lure.id === first.lure.id)
  const labels: Record<string, string> = {
    agent: 'HTTP',
    mcp: 'MCP without a recorded session ID',
    openai: 'OpenAI-compatible',
    unmatched: 'unrouted',
    a2a: 'A2A',
  }
  const breakdown = Object.entries(u.byLure)
    .map(([key, n]) => `${n} ${labels[key] ?? key}`)
    .join(', ')
  return (
    <section className="sl-note">
      <h2>
        That's every {search.state || search.lure ? 'matching ' : ''}session from the{' '}
        {windows[search.window ?? '7d'].toLowerCase()}.
      </h2>
      <p>
        {same && `All ${sessions.length} reached ${first.lure.name}. `}
        {u.total} of the {count(u.events, 'event')} in the same window had no recorded session
        {breakdown && `: ${breakdown}`}.
      </p>
      <div>
        <Link
          to="/events"
          className="button button-secondary"
          preload={false}
          search={{ ...allRequests, from: u.from, until: u.until, session: 'none' }}
        >
          View events without a session
        </Link>
        {wider && (
          <Link to="/sessions" className="button button-ghost" search={{ ...search, window: wider, s: undefined }}>
            {windows[wider]}
          </Link>
        )}
      </div>
    </section>
  )
}

export function SessionRows({ data, index, select, search, phone }: ListProps & { phone: boolean }) {
  const { sessions, now } = data
  const navigate = useNavigate()
  const { q, page, lure, state, window } = search
  const filters = { q, page, lure, state, window }
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = list.current
    const selected = el?.querySelectorAll<HTMLButtonElement>('button.sl-row')[index]
    if (!selected) return
    if (document.activeElement?.matches('.sl-row')) selected.focus({ preventScroll: true })
    selected.scrollIntoView({ block: 'nearest' })
  }, [index])
  const positions = new Map(sessions.map((row, i) => [row.key, i]))
  return (
    <>
      <div className="sl-columns" aria-hidden="true">
        <span>Session</span>
        <span>First visitor input · progress</span>
        <span>Peer</span>
        <span>Started (UTC)</span>
        <span>State</span>
      </div>
      <div ref={list} className="sl-scroll">
        {groupSessions(sessions).map((day) => (
          <section key={day.date}>
            <h2 className="sl-day">
              {dayFormat.format(new Date(day.date)).replace(',', '')}
              <span>
                {count(day.count, 'session')}
                {day.open > 0 && ` · ${day.open} open`}
              </span>
            </h2>
            {day.bursts.map((rows) => (
              <div key={rows[0].key}>
                <Burst rows={rows} />
                {rows.map((row) => {
                  const i = positions.get(row.key) as number
                  return phone ? (
                    <Link
                      className="sl-row"
                      key={row.key}
                      to="/sessions/$id"
                      params={{ id: row.key }}
                      search={filters}
                      preload={false}
                    >
                      <Cells row={row} now={now} />
                    </Link>
                  ) : (
                    <button
                      type="button"
                      className="sl-row"
                      key={row.key}
                      aria-pressed={i === index}
                      tabIndex={i === index ? 0 : -1}
                      onClick={() => select(i)}
                      onKeyDown={(e) => {
                        if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
                        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                          e.preventDefault()
                          select(i + (e.key === 'ArrowDown' ? 1 : -1))
                        } else if (e.key === 'Enter') {
                          e.preventDefault()
                          void navigate({
                            to: '/sessions/$id',
                            params: { id: row.key },
                            search: filters,
                          })
                        }
                      }}
                    >
                      <Cells row={row} now={now} />
                    </button>
                  )
                })}
              </div>
            ))}
          </section>
        ))}
        <ShortList data={data} search={search} />
      </div>
    </>
  )
}
