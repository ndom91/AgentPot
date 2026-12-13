import type { EventEvidence } from '../server/events.mjs'

export function formatTime(value: string) {
  return `${value.slice(0, 10)} ${value.slice(11, 23)} UTC`
}

export function Evidence({ event }: { event: EventEvidence }) {
  if (!event.evidence) {
    return (
      <p className="caption">
        {formatTime(event.timestamp)} ·{' '}
        {event.capture_status === 'capture-failed' ? 'Content capture failed' : 'Content not stored'}
      </p>
    )
  }
  if (event.lure === 'agent') {
    try {
      const data: unknown = JSON.parse(event.evidence)
      if (data && typeof data === 'object' && 'visitor_message' in data && 'response' in data) {
        return (
          <div className="transcript-event">
            <time dateTime={event.timestamp}>{formatTime(event.timestamp)}</time>
            {typeof data.visitor_message === 'string' && (
              <>
                <span className="visitor-label">Visitor</span>
                <pre className="visitor-text">{data.visitor_message}</pre>
              </>
            )}
            <span>Decoy</span>
            <p>{typeof data.response === 'string' ? data.response : '—'}</p>
            {event.capture_status !== 'captured' && <small>{event.capture_status}</small>}
          </div>
        )
      }
    } catch {
      // Truncated evidence may not be valid JSON; display it as inert text.
    }
  }
  return (
    <div className="evidence-block">
      <p className="caption">
        {formatTime(event.timestamp)}
        {event.capture_status !== 'captured' && ` · ${event.capture_status}`}
      </p>
      <pre className="visitor-text">{event.evidence}</pre>
    </div>
  )
}

export function ProvenanceTag() {
  return <span className="visitor-tag">Visitor</span>
}
