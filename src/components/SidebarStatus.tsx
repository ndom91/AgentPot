import { useQuery, useQueryClient } from '@tanstack/react-query'
import { createContext, type ReactNode, useContext, useState } from 'react'
import { heartbeatInterval, listenerState, nextPurge, shortDuration } from '../lib/listener'
import { limits } from '../lib/lures'
import type { OverviewData } from '../lib/overview'
import { getListener } from '../server/listener'

type Listener = Awaited<ReturnType<typeof getListener>>
export const ListenerContext = createContext<Listener>(null)

export function ListenerProvider({ children, initial }: { children: ReactNode; initial: Listener }) {
  const client = useQueryClient()
  const listener = useQuery({
    queryKey: ['listener'],
    initialData: initial,
    staleTime: heartbeatInterval,
    queryFn: async ({ signal }) => {
      const active = client.getQueryCache().find<OverviewData>({ queryKey: ['overview'], exact: false, type: 'active' })
      const previous = active?.state.data
      const selected = client
        .getQueryCache()
        .find({ queryKey: ['overview-hour', previous?.range.period], exact: false, type: 'active' })
      const result = await getListener({
        signal: AbortSignal.any([signal, AbortSignal.timeout(heartbeatInterval)]),
        data: previous && {
          period: previous.range.period,
          until: previous.range.until,
          through: previous.through,
          version: previous.version,
          h: typeof selected?.queryKey[2] === 'string' ? selected.queryKey[2] : undefined,
        },
      })
      // Only a confirmed expired session should discard cached evidence.
      if (result === null) {
        window.location.replace(`/login?next=${encodeURIComponent(location.pathname + location.search)}`)
        return null
      }
      if ('update' in result && result.update) {
        const { update, ...snapshot } = result
        if (previous && active?.state.data === previous && active.isActive()) {
          if (selected?.isActive() && update.selectedHour) client.setQueryData(selected.queryKey, update.selectedHour)
          client.setQueryData(active.queryKey, { ...update, newEvents: previous.newEvents + update.newEvents })
        }
        return snapshot
      }
      return result
    },
    refetchInterval: heartbeatInterval,
    gcTime: 0,
  })
  return <ListenerContext value={listener.isError ? null : (listener.data ?? null)}>{children}</ListenerContext>
}

const labels = {
  listening: 'Listening',
  late: 'Heartbeat late',
  down: 'Not listening',
  unavailable: 'Status unavailable',
}

function Time({ value, children }: { value: number; children: ReactNode }) {
  const iso = new Date(value).toISOString()
  return (
    <time dateTime={iso} title={iso}>
      {children}
      <span className="sr-only"> ({iso})</span>
    </time>
  )
}

function clock(value: number, seconds = false) {
  return `${new Date(value).toISOString().slice(11, seconds ? 19 : 16)} UTC`
}

export function MobileStatus() {
  const listener = useContext(ListenerContext)
  return (
    <span className="mobile-status" role="status">
      {labels[listenerState(listener?.decoy ?? null, listener?.now ?? 0)]}
    </span>
  )
}

function Address({ label, url }: { label: string; url?: string | null }) {
  return (
    <>
      <dt>{label}</dt>
      <dd className="sidebar-address" title={url ?? undefined}>
        {url?.replace(/^https:\/\//, '') ?? '—'}
      </dd>
    </>
  )
}

export function Decoy({ listener, initialOpen }: { listener: Listener; initialOpen?: boolean }) {
  const decoy = listener?.decoy
  const now = listener?.now ?? 0
  const state = listenerState(decoy ?? null, now)
  return (
    <section className="sidebar-section" aria-label="Decoy" data-state={state}>
      <div className="sidebar-row">
        <h2>Decoy</h2>
        {decoy &&
          (decoy.stopped !== null ? (
            <Time value={decoy.stopped}>since {clock(decoy.stopped)}</Time>
          ) : (
            <Time value={decoy.started}>up {shortDuration(now - decoy.started)}</Time>
          ))}
      </div>
      <div>
        <p role="status" className="decoy-status">
          <span key={state}>{labels[state]}</span>
        </p>
        {state === 'late' && <p className="decoy-note">Requests may still be served.</p>}
        {state === 'down' && <p className="decoy-note">No new events will be recorded.</p>}
      </div>
      <dl className="sidebar-facts">
        {listener?.proxied ? (
          <>
            <Address label="OpenAI" url={listener.base.openai} />
            <Address label="MCP" url={listener.base.mcp} />
            {listener.base.http && <Address label="HTTP" url={listener.base.http} />}
            {listener.base.a2a && <Address label="A2A" url={listener.base.a2a} />}
          </>
        ) : (
          <Address label="Decoy" url={decoy?.address} />
        )}
        <Address label="Console" url={listener?.operator} />
        <dt>Heartbeat</dt>
        <dd className="heartbeat">
          {decoy?.seen ? <Time value={decoy.seen}>{shortDuration(now - decoy.seen)} ago</Time> : '—'}
        </dd>
      </dl>
      <Limits started={decoy?.started} initialOpen={initialOpen} />
    </section>
  )
}

function Limits({ started, initialOpen = false }: { started?: number; initialOpen?: boolean }) {
  const proxied = useContext(ListenerContext)?.proxied
  const [open, setOpen] = useState(initialOpen)
  const body = `${limits.maxBody / 1024} KiB`
  const timeout = `${limits.requestTimeout / 1000} s`
  return (
    <details
      className="sidebar-limits"
      open={open}
      onToggle={(event) => {
        const expanded = event.currentTarget.open
        if (expanded === open) return
        setOpen(expanded)
        // biome-ignore lint/suspicious/noDocumentCookie: fixed values, including browsers without Cookie Store.
        document.cookie = `agentpot-limits=${expanded ? 'open' : 'closed'}; Path=/; Max-Age=31536000; SameSite=Strict`
      }}
    >
      <summary>
        <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
          <path d="M3 2l3 3-3 3" stroke="currentColor" strokeWidth="1.25" />
        </svg>
        Limits
        {!open && (
          <span>
            {body} · {timeout}
          </span>
        )}
      </summary>
      <div>
        <dl className="sidebar-facts">
          <dt>Connections</dt>
          <dd>{limits.maxConnections} max</dd>
          <dt>Rate</dt>
          <dd className="rate-value">{limits.requestsPerMinute}/min per peer</dd>
          {proxied && (
            <>
              <dt>All traffic</dt>
              <dd>{limits.globalRequestsPerMinute}/min</dd>
            </>
          )}
          <dt>Header timeout</dt>
          <dd>{limits.headersTimeout / 1000} s</dd>
          <dt>Request timeout</dt>
          <dd>{timeout}</dd>
          <dt>Body</dt>
          <dd>{body}</dd>
          <dt>Started</dt>
          <dd>{started ? <Time value={started}>{clock(started, true)}</Time> : '—'}</dd>
        </dl>
      </div>
    </details>
  )
}

function PurgeTime() {
  const listener = useContext(ListenerContext)
  if (!listener?.decoy || listener.decoy.stopped !== null) return <>—</>
  const next = nextPurge(listener.now)
  return <Time value={next}>{clock(next)}</Time>
}

export function Capture({
  eventCount,
  policy,
}: {
  eventCount: number
  policy: { days: number; maxEvents: number; content: boolean }
}) {
  const share = Math.min(1, eventCount / policy.maxEvents)
  const listener = useContext(ListenerContext)
  return (
    <section className="sidebar-section" aria-label="Capture">
      <h2>Capture</h2>
      <div>
        <div className="sidebar-row">
          Stored
          <span className="stored-count">
            {eventCount.toLocaleString('en-US')} <span>of {policy.maxEvents.toLocaleString('en-US')}</span>
          </span>
        </div>
        <meter aria-label="Stored events" min={0} max={policy.maxEvents} value={eventCount} className="sr-only" />
        <div className="storage-track" aria-hidden="true">
          <div style={{ width: `${share * 100}%`, backgroundColor: share > 0.8 ? 'var(--warn)' : 'var(--fg-300)' }} />
        </div>
      </div>
      <dl className="sidebar-facts">
        <dt>Retention</dt>
        <dd>
          {policy.days} {policy.days === 1 ? 'day' : 'days'}
        </dd>
        <dt>Next purge</dt>
        <dd>
          <PurgeTime />
        </dd>
      </dl>
      {(listener?.proxied || !policy.content) && (
        <ul className="capture-notes">
          {listener?.proxied && <li>Peer IP from trusted proxy</li>}
          {!policy.content && <li>Metadata only</li>}
        </ul>
      )}
    </section>
  )
}

export function DecoySection({ initialOpen }: { initialOpen: boolean }) {
  return <Decoy listener={useContext(ListenerContext)} initialOpen={initialOpen} />
}
