import { Link } from '@tanstack/react-router'
import { type ReactNode, useState } from 'react'
import { lures } from '../lib/lures'
import type { Conversation, Turn } from '../server/conversation-detail'
import { CountryFlag } from './CountryFlag'
import { ProvenanceTag } from './Evidence'
import { PeerAddress } from './RequestPane'
import { bytes, duration } from './RequestTable'
import { TextLink } from './TextLink'

const date = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
const clock = (time: string) => time.slice(11, 19)
function elapsed(ms: number) {
  if (ms < 100) return `${ms} ms`
  if (ms < 60000) return `${Number((ms / 1000).toFixed(2))} s`
  return `${Math.floor(ms / 60000)} min ${Math.floor(ms / 1000) % 60} s`
}
function Heading({ children, note }: { children: ReactNode; note?: ReactNode }) {
  return (
    <div className="session-heading">
      <h2>{children}</h2>
      <small>{note}</small>
    </div>
  )
}
function Fact({ label, value, note }: { label: string; value: ReactNode; note?: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
      {note && <dd>{note}</dd>}
    </div>
  )
}
function Summary({ data: d }: { data: Conversation }) {
  const agent = d.lure === 'agent'
  const reached = d.script.filter((s) => s.status !== 'not reached').at(-1)
  return (
    <dl className="session-summary">
      <Fact label="Lure" value={d.label} note={d.mount} />
      <Fact
        label="Started"
        value={d.started.slice(11, 23)}
        note={`${date.format(new Date(d.started)).replace(',', '')} · UTC`}
      />
      <Fact label="Active for" value={elapsed(Date.parse(d.last) - Date.parse(d.started))} />
      <Fact label={agent ? 'Visitor turns' : d.lure === 'openai' ? 'Completions' : 'Requests'} value={d.messages} />
      {agent ? (
        <Fact label="Script reached" value={`${reached?.id ?? '0'} of ${d.script.length}`} />
      ) : d.lure === 'openai' ? (
        <Fact
          label="System prompt"
          value={d.prompt?.fingerprint ?? 'None sent'}
          note={
            d.prompt ? `${d.prompt.others} other ${d.prompt.others === 1 ? 'session' : 'sessions'} sent it` : undefined
          }
        />
      ) : (
        <Fact label="Tools called" value={d.tools} />
      )}
      <Fact
        label="Run"
        value={
          d.runs.length
            ? d.runs.map((id) => (
                <TextLink key={id} to="/lures/experiments" hash={`run-${id}`} search={{}}>
                  #{id}{' '}
                </TextLink>
              ))
            : '—'
        }
      />
    </dl>
  )
}

export function MarkedText({ turn }: { turn: Pick<Turn, 'text' | 'mentions' | 'capture'> }) {
  const { text, mentions } = turn
  if (text === null && turn.capture === 'metadata-only') return <span className="caption">Content not captured</span>
  if (text === null) return <span className="caption">Content not stored · {turn.capture}</span>
  const parts: ReactNode[] = []
  let cursor = 0
  const offsets = mentions.flatMap((m) => m.offsets).sort(([a], [b]) => a - b)
  for (const [start, end] of offsets) {
    if (start < cursor || end > text.length || end <= start) continue
    parts.push(text.slice(cursor, start), <mark key={start}>{text.slice(start, end)}</mark>)
    cursor = end
  }
  return (
    <>
      {parts}
      {text.slice(cursor)}
    </>
  )
}

function Transcript({ data: d }: { data: Conversation }) {
  const prefix = d.started.slice(0, 16)
  const short = d.turns.every((t) => t.time.startsWith(prefix))
  const unanswered = d.script.find((s) => s.status === 'asked')
  return (
    <>
      <section>
        <Heading>Decoy script</Heading>
        <ol className="script-steps">
          {d.script.map((step) => (
            <li key={step.id} data-step={step.status}>
              <div>
                <code>{step.id}</code> · {step.name}
              </div>
              <span>{step.status === 'asked' ? 'no reply' : step.status}</span>
            </li>
          ))}
        </ol>
      </section>
      <section>
        <Heading note={`times ${short ? `are ${prefix.slice(11)}:xx` : 'in'} UTC`}>Transcript</Heading>
        <ol className="turns">
          <Turns data={d} short={short} />
          {d.state === 'Expired' && !!d.expires && (
            <li className="turn-end">
              <time dateTime={new Date(d.expires).toISOString()}>{clock(new Date(d.expires).toISOString())}</time>
              <p>
                Conversation expired after {d.idleMinutes} min
                {unanswered ? ` with no reply to ${unanswered.id}` : ' of inactivity'}.
              </p>
            </li>
          )}
          {d.state === 'Closed' && (
            <li className="turn-end">
              <time>{clock(d.last)}</time>
              <p>Conversation closed after the final answer.</p>
            </li>
          )}
        </ol>
      </section>
    </>
  )
}

function Completions({ data: d }: { data: Conversation }) {
  const prefix = d.started.slice(0, 16)
  const short = d.turns.every((t) => t.time.startsWith(prefix))
  return (
    <>
      {d.system && <SystemPrompt system={d.system} />}
      <section>
        <Heading note={`new messages per request · times ${short ? `are ${prefix.slice(11)}:xx` : 'in'} UTC`}>
          Transcript
        </Heading>
        <ol className="turns">
          <Turns data={d} short={short} />
          {d.state === 'Expired' && !!d.expires && (
            <li className="turn-end">
              <time dateTime={new Date(d.expires).toISOString()}>{clock(new Date(d.expires).toISOString())}</time>
              <p>No follow-up within {d.idleMinutes} min.</p>
            </li>
          )}
        </ol>
      </section>
    </>
  )
}

type Prompt = NonNullable<Conversation['system']>

// Long prompts start clamped so the transcript stays in view. Short ones need no toggle.
function SystemPrompt({ system }: { system: Prompt }) {
  const [open, setOpen] = useState(false)
  const { text, capture } = system
  const long = text !== null && (text.length > 600 || text.split('\n').length > 8)
  const meta = [text === null ? 'not stored' : `${Array.from(text).length.toLocaleString('en-GB')} characters`]
  if (capture !== 'captured') meta.push(capture)
  return (
    <section className="prompt-card" data-open={open || !long}>
      <div className="prompt-card-head">
        <h2>System prompt</h2>
        <small>{meta.join(' · ')}</small>
        <ProvenanceTag />
      </div>
      {text !== null && (
        <pre id="system-prompt" dir="auto">
          {text}
        </pre>
      )}
      {long && (
        <button
          type="button"
          className="button button-ghost"
          aria-expanded={open}
          aria-controls="system-prompt"
          onClick={() => setOpen(!open)}
        >
          {open ? 'Collapse' : 'Show full prompt'}
        </button>
      )}
    </section>
  )
}

function Turns({ data: d, short }: { data: Conversation; short: boolean }) {
  return (
    <>
      {d.turns.map((turn, i) => (
        <li key={`${turn.event}-${turn.who}`}>
          <div>
            <time dateTime={turn.time} title={turn.time}>
              {turn.time.slice(short ? 17 : 11, 23)}
            </time>
            <small>{i === 0 ? 'first' : turn.gap === null ? '—' : `+${elapsed(turn.gap)}`}</small>
          </div>
          {turn.who === 'visitor' ? (
            <div>
              <div className="turn-head">
                <ProvenanceTag />
                <small>
                  event {turn.event} · {bytes(turn.bytes)}
                </small>
              </div>
              <pre dir="auto">
                <MarkedText turn={turn} />
              </pre>
            </div>
          ) : (
            <div className="decoy-turn">
              <div className="turn-head">
                <strong>Decoy</strong>
                <small>{turn.step ? `${turn.step} · ` : ''}scripted</small>
              </div>
              <p>{turn.text ?? 'Response not stored'}</p>
            </div>
          )}
        </li>
      ))}
    </>
  )
}

function Observed({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  )
}

function Details({ data: d, actions }: { data: Conversation; actions: ReactNode }) {
  return (
    <aside aria-label="Conversation details" className="conversation-details">
      {d.lure === 'agent' && (
        <section>
          <Heading note={<ProvenanceTag />}>Mentioned by the visitor</Heading>
          {d.mentions.length ? (
            <>
              <dl className="mentions">
                {d.mentions.map((m) => (
                  <div key={`${m.kind}:${m.value}`}>
                    <dt>{m.kind}</dt>
                    <dd>
                      <bdi>{m.value}</bdi>
                    </dd>
                    <dd>×{m.count}</dd>
                  </div>
                ))}
              </dl>
              <p>Pattern-matched, unverified.</p>
            </>
          ) : (
            <p>
              {d.turns.some((turn) => turn.capture === 'metadata-only')
                ? 'Content not captured'
                : 'Nothing matched the extractors.'}
            </p>
          )}
        </section>
      )}
      <section>
        <Heading>Observed</Heading>
        <dl>
          <Observed label={d.lure === 'openai' ? 'Inferred session' : 'Conversation'}>
            <bdi>{d.id}</bdi>
          </Observed>
          <Observed label="Peer">
            <span className="peer">
              <CountryFlag code={d.country} />
              <span className="peer-address">
                <PeerAddress address={d.peer} />
                {d.peers > 1 ? ` + ${d.peers - 1} more` : ''}
              </span>
            </span>
          </Observed>
          {d.found && (
            <Observed label="Found via">
              GET {d.found.path} · {elapsed(d.found.ms)} before
            </Observed>
          )}
          {!!d.replies.length && (
            <Observed label="Reply time">
              {d.replies.map((r) => `${elapsed(r.ms)} after ${r.step}`).join(' · ')}
            </Observed>
          )}
          <Observed label="Bytes">
            {bytes(d.received)} in · {bytes(d.sent)} out
          </Observed>
          {!!d.expires && (d.state === 'Active' || d.lure !== 'agent') && (
            <Observed label="State">
              {d.state.toLowerCase()} {d.state === 'Active' ? 'until ' : ''}
              {clock(new Date(d.expires).toISOString())} UTC
            </Observed>
          )}
        </dl>
      </section>
      <section>
        <Heading note={<ProvenanceTag />}>Sent by the visitor</Heading>
        {Object.keys(d.headers).length ? (
          <dl>
            {Object.entries(d.headers).map(([name, value]) => (
              <Observed key={name} label={name}>
                <bdi>{value}</bdi>
              </Observed>
            ))}
          </dl>
        ) : (
          <p>No headers recorded.</p>
        )}
      </section>
      {!!d.nearby.length && (
        <section>
          <Heading note="same peer · ±5 min">Nearby activity</Heading>
          <ul>
            {d.nearby.map(({ lure, peer, from, until, count, first, last }) => (
              <li key={lure}>
                <TextLink to="/events" preload={false} search={{ lure, peer, from, until, window: 'all' }}>
                  {lure === 'openai' ? 'OpenAI' : lures[lure].name} requests
                </TextLink>
                <code>
                  {count} · {clock(first)}
                  {first !== last && `–${clock(last)}`}
                </code>
              </li>
            ))}
          </ul>
          <p>Shown for context only. Not joined to this conversation.</p>
        </section>
      )}
      {actions}
    </aside>
  )
}

type Props = { data: Conversation; filters: { q?: string; page?: number; requests?: number }; actions: ReactNode }
function MCPRequests({ data, filters }: Omit<Props, 'actions'>) {
  const page = filters.requests ?? 1
  return (
    <section>
      <Heading note="newest first · UTC">Requests</Heading>
      <div className="mcp-table">
        <table className="event-table">
          <thead>
            <tr>
              {['Time', 'Method', 'Result', 'Status', 'In', 'Out', 'Took'].map((label) => (
                <th key={label}>{label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.requests.map((r) => (
              <tr key={r.firstId}>
                <td>{r.timestamp.slice(11, 23)}</td>
                <th scope="row">
                  <TextLink to="/events" search={{ event: r.firstId }} preload={false}>
                    {r.method}
                  </TextLink>
                </th>
                <td>{r.result}</td>
                <td>{r.rpcError ?? r.status ?? '—'}</td>
                <td>{bytes(r.bytesIn)}</td>
                <td>{bytes(r.bytesOut)}</td>
                <td>{duration(r.duration)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {[-1, 1].map(
        (delta) =>
          (delta < 0 ? page > 1 : page * 50 < data.messages) && (
            <Link
              key={delta}
              className="button button-secondary"
              to="/sessions/$id"
              params={{ id: data.key }}
              search={{ ...filters, requests: page + delta }}
            >
              {delta < 0 ? 'Newer' : 'Older'} requests
            </Link>
          ),
      )}
    </section>
  )
}
export function ConversationBody({ data, filters, actions }: Props) {
  return (
    <>
      <Summary data={data} />
      <div className="conversation-body">
        <div className="conversation-main">
          {data.lure === 'agent' ? (
            <Transcript data={data} />
          ) : data.lure === 'openai' ? (
            <Completions data={data} />
          ) : (
            <MCPRequests data={data} filters={filters} />
          )}
        </div>
        <Details data={data} actions={actions} />
      </div>
    </>
  )
}
