import { createContext, type ReactNode, useContext, useEffect, useState } from 'react'
import { heartbeatInterval, listenerState, nextPurge, shortDuration } from '../lib/listener'
import { limits } from '../lib/lures'
import { getListener } from '../server/listener'

type Listener = Awaited<ReturnType<typeof getListener>>
const ListenerContext = createContext<Listener>(null)

export function ListenerProvider({ children }: { children: ReactNode }) {
  const [listener, setListener] = useState<Listener>(null)
  useEffect(() => {
    let active = true
    let pending = false
    const poll = async () => {
      if (pending) return
      pending = true
      const result = await getListener({ signal: AbortSignal.timeout(heartbeatInterval) }).catch(() => null)
      pending = false
      if (active) setListener(result)
    }
    void poll()
    const timer = setInterval(poll, heartbeatInterval)
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [])
  return <ListenerContext value={listener}>{children}</ListenerContext>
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
          {labels[state]}
        </p>
        {state === 'late' && <p className="decoy-note">Requests may still be served.</p>}
        {state === 'down' && <p className="decoy-note">No new events will be recorded.</p>}
      </div>
      <dl className="sidebar-facts">
        <dt>Decoy</dt>
        <dd>{decoy?.address ?? '—'}</dd>
        <dt>Console</dt>
        <dd>{listener?.operator ?? '—'}</dd>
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
      {open && (
        <dl className="sidebar-facts">
          <dt>Connections</dt>
          <dd>{limits.maxConnections} max</dd>
          <dt>Rate</dt>
          <dd className="rate-value">{limits.requestsPerMinute}/min per peer</dd>
          <dt>Header timeout</dt>
          <dd>{limits.headersTimeout / 1000} s</dd>
          <dt>Request timeout</dt>
          <dd>{timeout}</dd>
          <dt>Body</dt>
          <dd>{body}</dd>
          <dt>Started</dt>
          <dd>{started ? <Time value={started}>{clock(started, true)}</Time> : '—'}</dd>
        </dl>
      )}
    </details>
  )
}

function PurgeTime() {
  const listener = useContext(ListenerContext)
  if (!listener?.decoy || listener.decoy.stopped !== null) return <>—</>
  const next = nextPurge(listener.decoy.started, listener.now)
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
      <ul className="capture-notes">
        <li>Forwarded headers ignored</li>
        <li>{policy.content ? 'Free text is not scanned for secrets' : 'Metadata only'}</li>
      </ul>
    </section>
  )
}

export function DecoySection({ initialOpen }: { initialOpen: boolean }) {
  return <Decoy listener={useContext(ListenerContext)} initialOpen={initialOpen} />
}
