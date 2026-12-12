import { Link } from '@tanstack/react-router'
import { type ReactNode, useState } from 'react'
import { lureName, parseLure } from '../lib/event-search'
import type { RequestDetail } from '../server/requests'
import { Evidence } from './Evidence'
import { bytes, duration } from './RequestTable'

const date = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
function Section({ title, note, children }: { title: string; note: ReactNode; children: ReactNode }) {
  return (
    <section>
      <h3>
        {title}
        <span>{note}</span>
      </h3>
      {children}
    </section>
  )
}
function Field({ label, children }: { label: string; children: ReactNode }) {
  if (children === null || children === undefined) return null
  return (
    <div>
      <dt>{label}</dt>
      <dd>
        <bdi>{children}</bdi>
      </dd>
    </div>
  )
}

export function RequestPane({ row, close }: { row: RequestDetail; close: () => void }) {
  const [copy, setCopy] = useState('')
  const f = row.facts
  const extraHeaders = Object.entries(f.headers ?? {}).filter(([name]) => name !== 'Accept' && name !== 'User-Agent')
  const turn = row.events.find((e) => e.operation === 'message')
  const content = row.events.filter((e) => e.evidence !== null)
  const rpc = f.rpcError != null ? ` · JSON-RPC error ${f.rpcError}` : f.rpcResult ? ' · JSON-RPC result' : ''
  const capture = row.events.find((e) =>
    ['message', 'chat_completion', 'tool_call'].includes(e.operation),
  )?.capture_status
  async function copyRequest() {
    try {
      await navigator.clipboard.writeText(JSON.stringify(row, null, 2))
      setCopy('Copied')
    } catch {
      setCopy('Clipboard unavailable')
    }
  }
  return (
    <aside className="request-pane" aria-label="Request detail">
      <header>
        <div>
          <h2>
            <bdi>{row.method}</bdi>
          </h2>
          <p>
            {lureName(row.lure)} · {date.format(new Date(row.timestamp)).replace(',', '')},{' '}
            {row.timestamp.slice(11, 23)} UTC
          </p>
        </div>
        <button type="button" className="button button-secondary close-pane" onClick={close} aria-label="Close request">
          ×
        </button>
      </header>
      <Section title="Observed" note="recorded by AgentPot">
        <dl>
          <Field label="Method">{row.route}</Field>
          <Field label="Status">
            {row.status ?? '—'}
            {rpc}
            {row.outcome === 'aborted' ? ' · aborted' : ''}
          </Field>
          <Field label="Took">{duration(row.duration)}</Field>
          <Field label="Bytes">
            {bytes(row.bytesIn)} in · {bytes(row.bytesOut)} out
          </Field>
          <Field label="Peer">{row.peer}</Field>
          {row.lure === 'mcp' && <Field label="MCP session">{row.session} · stateless</Field>}
          <Field label="Stream chunks">{f.chunks}</Field>
          {turn?.correlation && (
            <Field label="Conversation">
              <Link to="/sessions" search={{ conversation: turn.correlation }}>
                View full session
              </Link>
            </Field>
          )}
        </dl>
      </Section>
      <Section title="Sent by the visitor" note={<span className="visitor-tag">Visitor</span>}>
        <dl>
          <Field label="JSON-RPC id">{f.rpcId}</Field>
          <Field label="Client">{f.client}</Field>
          <Field label="Client version">{f.clientVersion}</Field>
          <Field label="Protocol">{f.requestedProtocol}</Field>
          <Field label="Tool">{f.requestedTool}</Field>
          <Field label="Accept">{f.headers?.Accept}</Field>
          <Field label="User-Agent">{f.headers?.['User-Agent']}</Field>
          {!f.headers && <Field label="Headers">[not stored]</Field>}
        </dl>
        {extraHeaders.length > 0 && (
          <details className="extra-headers">
            <summary>Other headers · {extraHeaders.length}</summary>
            <dl>
              {extraHeaders.map(([name, value]) => (
                <Field key={name} label={name}>
                  {value}
                </Field>
              ))}
            </dl>
          </details>
        )}
      </Section>
      <Section title="Not stored" note="capture policy">
        <dl>
          <Field label="Authorization">[not stored]</Field>
          <Field label="Request body">
            [not stored] ·{' '}
            {content.length
              ? 'selected fields only'
              : (capture ??
                (f.policy === 'content' ? 'metadata only for this operation' : f.policy) ??
                'policy unknown')}
          </Field>
        </dl>
        <Link to="/retention">Change capture policy</Link>
      </Section>
      <Section title="Response" note="static, from the decoy">
        {f.tools ? (
          <dl className="listed-tools">
            {f.tools.map((tool) => (
              <Field key={tool} label={tool}>
                read-only
              </Field>
            ))}
          </dl>
        ) : f.server ? (
          <dl>
            <Field label="Protocol">{f.protocol}</Field>
            <Field label="Server">
              {f.server.name} {f.server.version}
            </Field>
          </dl>
        ) : (
          <p>
            {row.status === 202 ? 'No reply (202 Accepted)' : row.result === '—' ? 'Response not recorded' : row.result}
          </p>
        )}
      </Section>
      {content.length > 0 && (
        <Section title={turn ? 'Transcript' : 'Captured fields'} note={capture}>
          {content.map((e) => (
            <Evidence key={e.id} event={e} />
          ))}
        </Section>
      )}
      <details>
        <summary>Underlying events · {row.events.length}</summary>
        <dl>
          <Field label="Request ID">{row.requestId ?? 'none'}</Field>
        </dl>
        {row.events.map((e) => (
          <div className="raw-event" key={e.id}>
            <span>#{e.id}</span>
            <span>
              {e.operation} {e.detail}
            </span>
            <time dateTime={e.timestamp}>.{e.timestamp.slice(20, 23)}</time>
            {e.stored_bytes != null && (
              <small>
                {e.capture_status} · {e.stored_bytes} B stored
                {!!e.dropped_string_bytes && ` · ${e.dropped_string_bytes} B strings omitted`}
                {!!e.dropped_json_bytes && ` · ${e.dropped_json_bytes} B JSON omitted`}
                {!!e.depth_limited && ' · depth limited'}
              </small>
            )}
          </div>
        ))}
      </details>
      <div className="pane-actions">
        <button type="button" className="button button-secondary" onClick={copyRequest}>
          Copy as JSON
        </button>
        {parseLure(row.lure) && row.lure !== 'unmatched' && (
          <Link
            className="button button-secondary"
            to="/evaluation"
            search={{ event: row.events[0].id }}
            preload={false}
          >
            Add to a run review
          </Link>
        )}
        <span role="status">{copy}</span>
      </div>
    </aside>
  )
}
