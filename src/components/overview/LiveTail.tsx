import { Link } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import type { OverviewData } from '../../lib/overview'
import { allRequests } from '../../lib/requests'
import { EmptyState } from '../EmptyState'
import { Switch } from '../Switch'

type Tail = OverviewData['tail']
type Pause = { at: number; count: number; rows: Tail }
const clock = (ms: number) => new Date(ms).toISOString().slice(11, 19)
function request(row: Tail[number]) {
  if (row.rpc) return [row.rpc, row.tool].filter(Boolean).join(' ')
  const path = row.path ?? ''
  return (
    [row.method, path.length > 32 ? `${path.slice(0, 16)}…${path.slice(-15)}` : path].filter(Boolean).join(' ') || '—'
  )
}

function Announce({ count }: { count: number }) {
  const [message, setMessage] = useState('')
  const last = useRef(count)
  const latest = useRef(count)
  useEffect(() => {
    latest.current = count
  }, [count])
  useEffect(() => {
    const timer = setInterval(() => {
      const n = latest.current - last.current
      last.current = latest.current
      setMessage(n > 0 ? `${n} new event${n === 1 ? '' : 's'}` : '')
    }, 10000)
    return () => clearInterval(timer)
  }, [])
  return (
    <span className="sr-only" aria-live="polite" aria-atomic="true">
      {message}
    </span>
  )
}

export function LiveTail({ data, now }: { data: OverviewData; now: number }) {
  const { tail, decoy, newEvents } = data
  const [pause, setPause] = useState<Pause>()
  const [lastCount, setLastCount] = useState(newEvents)
  if (newEvents !== lastCount) {
    setLastCount(newEvents)
    if (newEvents < lastCount) setPause(undefined)
  }
  const [initial] = useState(data.through)
  const rows = pause?.rows ?? tail
  const pending = newEvents - (pause?.count ?? 0)
  return (
    <>
      <div className="ov-line ov-section-head">
        <h2>Live tail</h2>
        <div className="ov-line">
          <Switch
            label="Follow"
            on={!pause}
            change={(follow) => setPause(follow ? undefined : { at: now, count: newEvents, rows: tail })}
          />
          Follow
        </div>
        {!!tail.length && (
          <Link to="/events" search={allRequests} preload={false}>
            All events →
          </Link>
        )}
      </div>
      {!decoy.listening && (
        <div className="ov-tail-down">
          {decoy.stopped ? (
            <>
              <strong className="ov-state">Not listening since {clock(decoy.stopped).slice(0, 5)} UTC</strong> · the
              tail resumes when it’s back
            </>
          ) : (
            <strong className="ov-state">Waiting for the next heartbeat</strong>
          )}
        </div>
      )}
      {pause && (
        <>
          <button className="ov-follow" type="button" onClick={() => setPause(undefined)}>
            {pending} new event{pending === 1 ? '' : 's'} · show and follow
          </button>
          <p className="ov-paused">Paused at {clock(pause.at)}</p>
        </>
      )}
      {!!rows.length && (
        <div className="ov-tail-head">
          <span>UTC</span>
          <span>Lure</span>
          <span>Request</span>
          <span>Status</span>
        </div>
      )}
      <div className="ov-tail">
        <Announce count={newEvents} />
        <div aria-live="off">
          {rows.map((r) => (
            <Link key={r.id} to="/events" search={{ event: r.id }} preload={false} data-new={r.id > initial}>
              <time dateTime={r.timestamp}>{r.timestamp.slice(11, 23)}</time>
              <span title={r.lureId ?? undefined}>
                {r.lure === 'unmatched' ? 'unrouted' : (r.lureId?.slice(0, 8) ?? r.lure)}
              </span>
              <bdi title={r.rpc ? request(r) : `${r.method ?? ''} ${r.path ?? ''}`}>{request(r)}</bdi>
              <span
                className={r.status && r.status >= 500 ? 'ov-danger' : r.status && r.status >= 400 ? 'ov-warn' : ''}
              >
                {r.status ?? '—'}
              </span>
            </Link>
          ))}
        </div>
      </div>
      {!pause && !tail.length && decoy.listening && (
        <EmptyState
          compact
          heading="h3"
          kind="waiting"
          title={
            <span role="status" className="ov-state">
              Decoy listening
            </span>
          }
          lead="Waiting for the first request. New events appear here as they’re recorded."
        />
      )}
    </>
  )
}
