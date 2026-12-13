import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useContext } from 'react'
import { z } from 'zod'
import { withErrorId } from '../lib/error-id'
import { listenerState, shortDuration } from '../lib/listener'
import { allRequests } from '../lib/requests'
import type { retainedTraffic } from '../server/overview'
import { getRequests } from '../server/request-list'
import { EmptyState } from './EmptyState'
import { ListError } from './ListError'
import { Copy, Tag } from './lures/Common'
import { clock, count, date, num } from './retention/shared'
import { ListenerContext } from './SidebarStatus'
import { SkeletonRows } from './Workspace'

type Traffic = ReturnType<typeof retainedTraffic>
type Lure = Traffic['lures'][number]
const starts = {
  http: 'the visitor sends a first message',
  mcp: (
    <>
      the client initializes a session or sends a <code>Mcp-Session-Id</code>
    </>
  ),
  openai: 'never: completions are recorded as events only',
  a2a: 'never: A2A messages are recorded as events only',
}
const descriptions = {
  http: 'requests without a first message',
  mcp: 'requests without a session header',
  openai: 'completions and model lists',
  a2a: 'Agent Cards and direct messages',
  unrouted: 'probes for paths no lure serves',
}
function breakdown(data: Traffic) {
  return [
    ...data.lures,
    { id: 'unmatched', kind: 'unrouted' as const, name: 'Unrouted', requests: data.unrouted.requests },
  ].sort((a, b) => b.requests - a.requests)
}

function useTraffic(address?: string, enabled = true) {
  return useQuery({
    queryKey: ['retained-traffic', address],
    enabled: enabled && !import.meta.env.SSR,
    gcTime: 0,
    refetchInterval: 10000,
    queryFn: async ({ signal }): Promise<Traffic> => {
      const params = new URLSearchParams({ window: 'all' })
      if (address) params.set('address', address)
      const response = await fetch(`/api/overview?${params}`, { signal })
      const result = await response.json()
      if (!response.ok) throw new Error(result.id ? withErrorId('Overview failed', result.id) : 'Overview unavailable')
      return result
    },
  })
}

function Label({ lure, serving = false }: { lure: Lure; serving?: boolean }) {
  return (
    <span className="empty-label">
      {serving && <i className="empty-square" aria-hidden="true" />}
      <bdi>{lure.name}</bdi>
      <Tag>{lure.kind}</Tag>
    </span>
  )
}

function TestLink({ lure, named = false }: { lure: Lure; named?: boolean }) {
  return (
    <Link className="button button-primary" to="/lures/$id" params={{ id: lure.id }} search={{ panel: 'test' }}>
      Test {named ? lure.name : 'a lure'}
    </Link>
  )
}

export function TrafficEmpty({ sessions = false }: { sessions?: boolean }) {
  const query = useTraffic()
  if (query.error) return <ListError things="traffic" error={query.error} retry={() => void query.refetch()} />
  if (!query.data) return <SkeletonRows count={3} />
  return <TrafficFacts data={query.data} sessions={sessions} />
}

export function TrafficFacts({ data, sessions }: { data: Traffic; sessions: boolean }) {
  const listener = useContext(ListenerContext)
  const decoy = listener?.decoy
  const now = listener?.now ?? 0
  const status = listenerState(decoy ?? null, now)
  const listening = status === 'listening'
  const enabled = data.lures.filter((l) => l.enabled)
  const serving = enabled.filter((l) => listener?.base[l.kind])
  const n = data.stats.events
  if (sessions && n && data.range.from) {
    const rows = breakdown(data)
    const test = enabled.find((l) => l.kind === 'http' || l.kind === 'mcp')
    return (
      <EmptyState
        kind="none-yet"
        title="No sessions yet"
        lead={`${count(n, 'request')} reached the decoy since ${date(data.range.from)}, but ${n === 1 ? 'it didn’t start' : 'none of them started'} a session. A session begins when a visitor holds a conversation with a lure, not when it just sends a request.`}
        primaryAction={test && <TestLink lure={test} named />}
        secondaryActions={
          <Link className="button button-secondary" to="/events" search={allRequests}>
            View events
          </Link>
        }
      >
        <div className="empty-block">
          <div className="empty-subhead">
            <h3>Where the {count(n)} went</h3>
            <Link className="text-link" to="/events" search={allRequests}>
              View all events →
            </Link>
          </div>
          <div className="empty-scroll">
            <table className="empty-breakdown" aria-label="Events by lure">
              <tbody>
                {rows.map((l) => (
                  <tr key={l.id}>
                    <th scope="row">
                      <bdi>{l.name}</bdi>
                    </th>
                    <td>
                      <div aria-hidden="true" className="empty-bar">
                        <span style={{ width: `${(l.requests / rows[0].requests) * 100}%` }} />
                      </div>
                    </td>
                    <td className="empty-number">{num(l.requests)}</td>
                    <td>{l.kind === 'http' && !l.requests ? 'no first message yet' : descriptions[l.kind]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        {!!serving.length && (
          <div className="empty-block">
            <div className="empty-subhead">
              <h3>What starts a session</h3>
            </div>
            <div className="empty-scroll empty-starts">
              <table aria-label="What starts a session">
                <thead>
                  <tr>
                    <th scope="col">Lure</th>
                    <th scope="col">Endpoint</th>
                    <th scope="col">Starts a session when</th>
                  </tr>
                </thead>
                <tbody>
                  {serving.map((l) => (
                    <tr key={l.id}>
                      <th scope="row">
                        <Label lure={l} />
                      </th>
                      <td>
                        <code>
                          POST {listener?.base[l.kind]?.replace(/^https?:\/\//, '')}
                          {l.path}
                        </code>
                      </td>
                      <td>{starts[l.kind]}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
        <p className="empty-note">
          To see one end to end, use Test on a lure: it runs the whole conversation and records nothing. Requests you
          send to the public endpoints yourself are recorded like any visitor's.
        </p>
      </EmptyState>
    )
  }
  return (
    <EmptyState
      kind={listening ? 'waiting' : 'error'}
      title={
        sessions
          ? 'No sessions yet'
          : listening
            ? 'Waiting for the first request'
            : status === 'down'
              ? 'Decoy not listening'
              : 'Decoy status unavailable'
      }
      lead={
        sessions
          ? 'Nothing has reached the decoy.'
          : 'Nothing has reached the decoy yet. Agents find decoys by scanning and by following links; you can also point one at an endpoint on purpose.'
      }
      primaryAction={enabled[0] && <TestLink lure={enabled[0]} />}
      secondaryActions={
        <Link className="button button-secondary" to="/lures">
          Lures
        </Link>
      }
    >
      <div role="status" className="empty-status" data-listening={listening}>
        <i aria-hidden="true" className="empty-square" />
        {listening && decoy ? (
          <>
            <strong>Decoy listening</strong>
            <code>
              up {shortDuration(now - decoy.started)} · heartbeat {shortDuration(now - decoy.seen)} ago
            </code>
          </>
        ) : (
          <strong>
            {decoy
              ? `${decoy.stopped === null ? 'Last heartbeat at' : 'Decoy not listening since'} ${clock(new Date(decoy.stopped ?? decoy.seen).toISOString(), false)} UTC`
              : 'Decoy status unavailable'}
          </strong>
        )}
      </div>
      {listening && !!serving.length && (
        <div className="empty-block">
          <div className="empty-subhead">
            <h3>Serving now</h3>
          </div>
          <div className="empty-scroll">
            <table className="empty-serving" aria-label="Serving now">
              <tbody>
                {serving.map((l) => {
                  const url = `${listener?.base[l.kind]}${l.path}`
                  return (
                    <tr key={l.id}>
                      <th scope="row">
                        <Label lure={l} serving />
                      </th>
                      <td>
                        <div className="empty-endpoint">
                          <code>POST {url}</code>
                          <Copy text={url} label={`${l.name} endpoint`} iconOnly />
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
      <p className="empty-note">
        Any request to the decoy is recorded, including paths no lure serves; those show up as unrouted. Test traffic
        from the Lures page never appears here.
      </p>
    </EmptyState>
  )
}

const ip = z.union([z.ipv4(), z.ipv6()])
export function NoSessionMatch({
  q,
  days,
  total,
  scoped,
}: {
  q: string
  days: number
  total: number
  scoped: boolean
}) {
  const address = !scoped && ip.safeParse(q).success ? q.toLowerCase() : undefined
  const facts = useTraffic(address, !!address)
  const search = address ? { ...allRequests, peer: address } : { ...allRequests, q }
  const result = useQuery({
    queryKey: ['request-count', search],
    queryFn: ({ signal }) => getRequests({ data: { ...search, address, countOnly: true }, signal }),
    gcTime: 0,
    refetchInterval: 10000,
  })
  if (result.error || facts.error)
    return (
      <ListError
        things="matching events"
        error={result.error ?? facts.error}
        retry={() => {
          void result.refetch()
          if (address) void facts.refetch()
        }}
      />
    )
  const n = result.data?.count ?? 0
  const data = facts.data
  const { from, until } = data?.range ?? {}
  return (
    <EmptyState
      kind="no-match"
      title={
        <>
          No session matches{' '}
          <code>
            <bdi>{q}</bdi>
          </code>
        </>
      }
      lead="Search looks at conversation IDs and source addresses of the sessions currently stored."
      secondaryActions={
        <>
          {total > 0 && (
            <Link className="button button-secondary" to="/sessions" search={{}}>
              Clear search
            </Link>
          )}
          {n > 0 && (
            <Link className="button button-ghost" to="/events" search={search}>
              Search events instead
            </Link>
          )}
        </>
      }
    >
      {address && n > 0 && from && until && data && data.stats.events === n && (
        <div className="empty-fact">
          <div>
            <strong>This address sent {count(n, 'request')} that didn't start a session.</strong>
            <code>
              {date(from)} {clock(from, false)} – {from.slice(0, 10) !== until.slice(0, 10) && `${date(until)} `}
              {clock(until, false)} UTC
              {breakdown(data)
                .filter((l) => l.requests)
                .map((l) => (
                  <span key={l.id}>
                    {' '}
                    · <bdi>{l.name}</bdi> {num(l.requests)}
                  </span>
                ))}
            </code>
          </div>
          <Link className="button button-secondary" to="/events" search={search}>
            View {count(n)}
          </Link>
        </div>
      )}
      <ul className="empty-tips">
        <li>
          Conversation IDs match on any 4 or more characters, like <code>72a9</code>.
        </li>
        <li>
          Source addresses match exactly or by prefix, like <code>203.0.113.</code>
        </li>
        <li>Sessions older than {count(days, 'day')} are removed by retention.</li>
      </ul>
    </EmptyState>
  )
}
