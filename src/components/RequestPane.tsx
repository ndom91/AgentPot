import { Link } from '@tanstack/react-router'
import { Fragment, type ReactNode } from 'react'
import { decoyStages } from '../lib/decoys'
import { lureName, parseLure } from '../lib/event-search'
import { allRequests } from '../lib/requests'
import type { RequestDetail } from '../server/requests'
import { CountryFlag, countryName } from './CountryFlag'
import { Evidence, ProvenanceTag } from './Evidence'
import { LazyDetails } from './LazyDetails'
import { bytes, duration } from './RequestTable'
import { TextLink } from './TextLink'
import { useClipboard } from './useClipboard'

const date = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
function Section({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <section>
      <h3>
        {title}
        {note && <span>{note}</span>}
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

// Let long IPv6 addresses wrap between groups, never inside one. <wbr> keeps copied text intact.
export function PeerAddress({ address }: { address: string }) {
  const groups = address.split(':')
  return (
    <span className="peer-address">
      {groups.map((group, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: groups are positional and never reorder
        <Fragment key={i}>
          {i > 0 && (
            <>
              :<wbr />
            </>
          )}
          {group}
        </Fragment>
      ))}
    </span>
  )
}

export function RequestPane({ row, close }: { row: RequestDetail; close: () => void }) {
  const { copy, message } = useClipboard()
  const f = row.facts
  const extraHeaders = Object.entries(f.headers ?? {}).filter(([name]) => name !== 'Accept' && name !== 'User-Agent')
  const turn = row.events.find((e) => e.operation === 'message' && row.lure === 'agent')
  const session = turn?.correlation ?? row.sessionKey
  const toolList = row.lure === 'mcp' && row.method === 'tools/list'
  const response = toolList ? row.events.find((e) => e.operation === 'http_request') : undefined
  const content = row.events.filter((e) => e !== response && e.evidence !== null)
  const rpc = f.rpcError != null ? ` · JSON-RPC error ${f.rpcError}` : f.rpcResult ? ' · JSON-RPC result' : ''
  const capture = row.events.find((e) =>
    ['message', 'chat_completion', 'tool_call', 'tool_rejected'].includes(e.operation),
  )?.capture_status
  const body = content.length ? 'full body' : 'body'
  const unstored = f.headers ? `Auth and ${body}` : `Headers, auth and ${body}`
  const bodyNote = content.length
    ? 'selected fields below'
    : (capture ?? (f.policy === 'content' ? 'metadata only for this operation' : f.policy))
  return (
    <>
      <header>
        <div>
          <h2>
            <bdi>{row.method}</bdi>
          </h2>
          <p>
            {row.label ?? lureName(row.lure)} · {date.format(new Date(row.timestamp)).replace(',', '')},{' '}
            {row.timestamp.slice(11, 23)} UTC
          </p>
        </div>
        <button type="button" className="button button-secondary close-pane" onClick={close} aria-label="Close request">
          ×
        </button>
      </header>
      <Section title="Observed">
        <dl>
          <Field label="Method">{row.verb ?? '—'}</Field>
          <Field label="Path">{row.path ?? 'Not captured'}</Field>
          <Field label="Status">
            {row.status ?? '—'}
            {rpc}
            {row.outcome === 'aborted' ? ' · aborted' : ''}
          </Field>
          <Field label="Took">{duration(row.duration)}</Field>
          <Field label="Bytes">
            {bytes(row.bytesIn)} in · {bytes(row.bytesOut)} out
          </Field>
          <Field label="Peer">
            <span className="peer">
              <CountryFlag code={row.country} />
              <PeerAddress address={row.peer} />
            </span>
          </Field>
          <Field label="Country">{row.country && `${countryName(row.country)} (${row.country})`}</Field>
          {row.lure === 'mcp' && <Field label="MCP session">{row.session}</Field>}
          {row.lure === 'openai' && f.session && <Field label="Inferred session">turn {f.turn ?? '—'}</Field>}
          {row.lure === 'a2a' && (
            <Field label="A2A context">{row.events.find((e) => e.operation === 'message')?.correlation}</Field>
          )}
          <Field label="Stream chunks">{f.chunks}</Field>
          {session && (
            <Field label="Conversation">
              <TextLink to="/sessions/$id" params={{ id: session }}>
                View full session
              </TextLink>
            </Field>
          )}
        </dl>
      </Section>
      <Section title="Sent by the visitor" note={<ProvenanceTag />}>
        <dl>
          <Field label="JSON-RPC id">{f.rpcId}</Field>
          <Field label="Client">{f.client}</Field>
          <Field label="Client version">{f.clientVersion}</Field>
          <Field label="Protocol">{f.requestedProtocol}</Field>
          <Field label="Tool">{f.requestedTool}</Field>
          <Field label="Resource">{f.requestedResource || undefined}</Field>
          <Field label="Prompt">{f.requestedPrompt || undefined}</Field>
          <Field label="Accept">{f.headers?.Accept}</Field>
          <Field label="User-Agent">{f.headers?.['User-Agent']}</Field>
        </dl>
        {extraHeaders.length > 0 && (
          <details className="extra-headers disclosure">
            <summary>Other headers · {extraHeaders.length}</summary>
            <div>
              <dl>
                {extraHeaders.map(([name, value]) => (
                  <Field key={name} label={name}>
                    {value}
                  </Field>
                ))}
              </dl>
            </div>
          </details>
        )}
        <p className="caption not-stored">
          {unstored} not stored{bodyNote && ` · ${bodyNote}`} ·{' '}
          <TextLink to="/retention">Change capture policy</TextLink>
        </p>
      </Section>
      <Section title="Response">
        {f.rpcErrorMessage ? (
          <dl>
            <Field label="JSON-RPC error">
              {f.rpcError} · {f.rpcErrorMessage}
            </Field>
          </dl>
        ) : f.tools ? (
          <dl>
            <Field label="Tools">{f.tools.join(', ') || 'None'}</Field>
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
        {response?.evidence ? (
          <LazyDetails
            summary={`Response body · JSON${response.capture_status === 'captured' ? '' : ` · ${response.capture_status}`}`}
          >
            <pre className="visitor-text">{response.evidence}</pre>
          </LazyDetails>
        ) : toolList && row.status !== 202 ? (
          <p className="caption">Response body not stored{f.policy === 'metadata-only' ? ' · metadata only' : ''}</p>
        ) : null}
      </Section>
      {(f.decoy || f.decoyOffered) && (
        <Section title="Decoy activity">
          <dl>
            {f.decoy && <Field label={decoyStages[f.decoy.stage]}>{f.decoy.name}</Field>}
            {f.decoyOffered && (
              <Field label={f.decoyOffered.stage === 'canary' ? 'Canary offered' : 'Follow-up offered'}>
                {f.decoyOffered.name}
              </Field>
            )}
            {row.decoyTrail?.previous && (
              <Field label="Issued by">
                <Link to="/events" search={{ ...allRequests, request: row.decoyTrail.previous }}>
                  View issuing request
                </Link>
              </Field>
            )}
            {row.decoyTrail?.next.map(({ request, label, event }) => (
              <Field label="Follow-up" key={request}>
                <Link to="/events" search={{ ...allRequests, request }}>
                  {label} · #{event}
                </Link>
              </Field>
            ))}
          </dl>
        </Section>
      )}
      {content.length > 0 && (
        <Section title={turn ? 'Transcript' : 'Captured fields'} note={capture === 'captured' ? undefined : capture}>
          {content.map((e) => (
            <Evidence key={e.id} event={e} />
          ))}
        </Section>
      )}
      <LazyDetails summary={`Underlying events · ${row.events.length}`}>
        <dl className="request-id">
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
      </LazyDetails>
      <div className="pane-actions">
        <button
          type="button"
          className="button button-secondary"
          onClick={() => void copy(JSON.stringify(row, null, 2))}
        >
          Copy as JSON
        </button>
        {parseLure(row.lure) && row.lure !== 'unmatched' && (
          <Link
            className="button button-secondary"
            to="/lures/experiments"
            search={{ event: row.events[0].id }}
            preload={false}
          >
            Review in Experiments
          </Link>
        )}
        <span role="status">
          {message === 'Copied' && (
            <svg className="copy-check" aria-hidden="true" width="14" height="14" viewBox="0 0 16 16">
              <path d="M2 8l4 4 8-8" fill="none" stroke="currentColor" strokeWidth="2" pathLength="1" />
            </svg>
          )}
          {message}
        </span>
      </div>
    </>
  )
}
