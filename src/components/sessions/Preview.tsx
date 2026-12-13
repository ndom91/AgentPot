import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { ChevronDown, ChevronUp, Copy } from 'lucide-react'
import { useEffect, useState } from 'react'
import { allRequests } from '../../lib/requests'
import { history } from '../../lib/session-history'
import { clock, elapsed, type SessionRow } from '../../lib/sessions'
import type { Conversation } from '../../server/conversation-detail'
import { MarkedText } from '../Conversation'
import { ProvenanceTag } from '../Evidence'
import { ListError } from '../ListError'
import { bytes } from '../RequestTable'
import { idle, type ListProps, Lure } from './Rows'

type Http = Extract<SessionRow, { kind: 'http' }>
type Mcp = Extract<SessionRow, { kind: 'mcp' }>

function CopyId({ id }: { id: string }) {
  const [label, setLabel] = useState('Copy ID')
  useEffect(() => {
    if (label === 'Copy ID') return
    const timer = setTimeout(() => setLabel('Copy ID'), 2000)
    return () => clearTimeout(timer)
  }, [label])
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(id)
          setLabel('Copied')
        } catch {
          setLabel('Copy failed')
        }
      }}
    >
      <Copy size={12} aria-hidden="true" />
      {label}
    </button>
  )
}

function Transcript({ row, detail }: { row: Http; detail: Conversation }) {
  const asked = row.steps.find((s) => s.status === 'asked')
  const short: Record<string, string> = { 'Model & harness': 'model', Environment: 'env' }
  return (
    <>
      {!!row.steps.length && (
        <section>
          <h3>
            Script <small>{row.progressSummary}</small>
          </h3>
          <div className="sl-script">
            {row.steps.map((s) => (
              <div key={s.id} data-progress={s.status} title={`${s.id} ${s.name} · ${s.status}`}>
                <i />
                {s.id} {short[s.name] ?? s.name.toLowerCase()}
              </div>
            ))}
          </div>
        </section>
      )}
      <section>
        <h3>
          Transcript <small>visitor text shown as plain text</small>
        </h3>
        {detail.turns.slice(0, 8).map((t, index) => {
          const gap = index === 0 ? 'first' : t.gap === null ? '—' : `+${elapsed(t.gap)}`
          return (
            <div key={`${t.event}:${t.who}`} className="sl-turn">
              {t.who === 'visitor' ? (
                <>
                  <div>
                    <ProvenanceTag /> {gap} · {bytes(t.bytes)}
                  </div>
                  <pre className="visitor-text">
                    <MarkedText turn={t} />
                  </pre>
                </>
              ) : (
                <>
                  <div>
                    <strong>Decoy</strong> {t.step && `${t.step} · `}
                    {gap}
                  </div>
                  <p>{t.text ?? 'Content not stored'}</p>
                </>
              )}
            </div>
          )
        })}
        {detail.turns.length > 8 && (
          <Link to="/sessions/$id" params={{ id: row.key }} search={true} className="sl-more">
            Show all {detail.turns.length} turns
          </Link>
        )}
        {row.state === 'Expired' && row.expiresAt && (
          <p className="sl-end">
            {clock(new Date(row.expiresAt).toISOString())} · expired after {row.idleMinutes} min
            {asked && ` with no reply to ${asked.id}`}
          </p>
        )}
      </section>
      {detail.mentions.length > 0 && (
        <section>
          <h3>
            Mentioned by the visitor <small>by pattern, not verified</small>
          </h3>
          <div className="sl-mentions">
            {detail.mentions.map((m) => (
              <span key={`${m.kind}:${m.value}`}>
                {m.kind}{' '}
                <bdi>
                  {m.value} ×{m.count}
                </bdi>
              </span>
            ))}
          </div>
        </section>
      )}
    </>
  )
}

function Calls({ row, detail }: { row: Mcp; detail: Conversation }) {
  const { interaction } = detail
  return (
    <>
      <section>
        <h3>Calls, in order</h3>
        {row.steps.map((c) => (
          <div className="sl-call" key={c.id} data-progress={c.status}>
            <i />
            <bdi>
              {c.method} {c.tool}
            </bdi>
            <span>
              {c.code ?? '—'}
              {c.notAdvertised
                ? ' · not advertised'
                : c.error != null
                  ? ` · RPC ${c.error}`
                  : c.status === 'interaction'
                    ? ' · interaction'
                    : ''}
            </span>
          </div>
        ))}
        {row.calls > row.steps.length && (
          <Link className="sl-more" to="/sessions/$id" params={{ id: row.key }} search={true}>
            View all {row.calls} calls
          </Link>
        )}
      </section>
      {interaction && (
        <section>
          <h3>
            Arguments of the {detail.tools > 1 ? 'first ' : ''}interaction <small>as sent, not verified</small>
          </h3>
          <pre className="visitor-text">{interaction.args ?? 'Arguments not stored'}</pre>
          <p className="sl-end">
            → {interaction.status ?? '—'} · {interaction.toolError ? 'tool error' : 'static response'}
            {interaction.capture !== 'captured' && ` · ${interaction.capture}`}
          </p>
        </section>
      )}
    </>
  )
}

function Facts({ row, detail: d }: { row: SessionRow; detail: Conversation }) {
  const facts =
    row.kind === 'http'
      ? [
          ['Full ID', row.id],
          ['Found via', d.found?.path ? `GET ${d.found.path}` : 'Not recorded'],
        ]
      : [
          ['Session header', `${row.id} · ${row.clientSent ? 'client-sent' : 'recorded'}`],
          ['clientInfo', row.client ?? 'Not recorded'],
        ]
  facts.push(
    ['Peer', `${d.peer}${d.peers > 1 ? ` +${d.peers - 1}` : ''}`],
    ['User-Agent', d.headers['User-Agent'] ?? 'Not stored'],
    ['Active', `${d.started.slice(11, 23)} – ${d.last.slice(11, 23)}`],
  )
  if (row.kind === 'http') facts.push(['Bytes', `${bytes(d.received)} in · ${bytes(d.sent)} out`])
  return (
    <dl className="sl-facts">
      {facts.map(([name, value]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>
            <bdi>{value}</bdi>
          </dd>
        </div>
      ))}
    </dl>
  )
}

export function SessionPreview({ data, index, select, search }: ListProps) {
  const row = data.sessions[index]
  const previous = data.sessions[index - 1]?.key
  const next = data.sessions[index + 1]?.key
  const client = useQueryClient()
  const query = useQuery(history(row.key, search))
  const detail = query.data && 'turns' in query.data ? query.data : null
  const { q, page, state, lure, window } = search
  useEffect(() => {
    for (const key of [previous, next]) if (key) void client.prefetchQuery(history(key, { q, state, lure, window }))
  }, [previous, next, client, q, state, lure, window])
  const n = row.kind === 'http' ? row.messages : row.calls
  return (
    <aside className="sl-preview" aria-label="Session preview">
      <header>
        <div>
          <strong>
            <bdi>{row.shortId}</bdi>
          </strong>
          <CopyId key={row.key} id={row.id} />
          <button type="button" aria-label="Previous session" disabled={!previous} onClick={() => select(index - 1)}>
            <ChevronUp size={14} />
          </button>
          <button type="button" aria-label="Next session" disabled={!next} onClick={() => select(index + 1)}>
            <ChevronDown size={14} />
          </button>
        </div>
        <div>
          <Lure row={row} /> ·{' '}
          <span>
            {row.state} {idle(row, data.now)}
            {row.kind === 'mcp'
              ? ` · ${row.idleMinutes} min activity window`
              : row.state === 'Open' &&
                row.expiresAt &&
                ` · expires ${new Date(row.expiresAt).toISOString().slice(11, 16)}`}
          </span>
        </div>
      </header>
      <div key={row.key} className="sl-content" aria-busy={query.isPending}>
        {query.error ? (
          <ListError compact things="session" error={query.error} retry={() => void query.refetch()} />
        ) : detail ? (
          <>
            {row.kind === 'http' ? <Transcript row={row} detail={detail} /> : <Calls row={row} detail={detail} />}
            <Facts row={row} detail={detail} />
          </>
        ) : (
          !query.isPending && <p>Session no longer retained.</p>
        )}
      </div>
      <footer>
        <Link
          className="button button-primary"
          to="/sessions/$id"
          params={{ id: row.key }}
          search={{ q, page, state, lure, window }}
        >
          Open {row.kind === 'http' ? 'conversation' : 'session'}
        </Link>
        <Link
          className="button button-secondary"
          to="/events"
          preload={false}
          search={{ ...allRequests, session: row.key }}
        >
          View {n} {n === 1 ? 'event' : 'events'}
        </Link>
      </footer>
    </aside>
  )
}
