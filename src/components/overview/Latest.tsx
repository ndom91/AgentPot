import { Link } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { type OverviewData, relative } from '../../lib/overview'
import { MarkedText } from '../Conversation'
import { EmptyState } from '../EmptyState'
import { ProvenanceTag } from '../Evidence'
import { Copy, Tag } from '../lures/Common'
import '../../conversation.css'

type Interaction = NonNullable<OverviewData['latestInteraction']>
function SessionLink({
  row,
  children,
  className,
}: {
  row: Pick<Interaction, 'key' | 'event'>
  children: ReactNode
  className?: string
}) {
  return row.key ? (
    <Link className={className} to="/sessions/$id" params={{ id: row.key }} preload={false}>
      {children}
    </Link>
  ) : (
    <Link className={className} to="/events" search={{ event: row.event }} preload={false}>
      {children}
    </Link>
  )
}

function Quiet({ data }: { data: OverviewData }) {
  const enabled = data.lures.filter((l) => l.enabled && data.base[l.kind])
  return (
    <>
      <h2>Latest interaction</h2>
      <EmptyState
        compact
        heading="h3"
        kind={data.decoy.listening ? 'waiting' : 'none-yet'}
        title={data.lastEvent ? 'No interaction in this window.' : 'No visitor has interacted yet.'}
        lead={
          !data.lastEvent &&
          data.decoy.listening &&
          !!enabled.length &&
          'Agents find decoys by scanning ports and following links. These lures are serving:'
        }
        secondaryActions={
          !data.lastEvent &&
          (enabled.length ? (
            <Link
              className="button button-secondary"
              to="/lures/$id"
              params={{ id: enabled[0].id }}
              search={{ panel: 'test' }}
            >
              Test a lure
            </Link>
          ) : (
            <Link to="/lures">Configure lures →</Link>
          ))
        }
      >
        {!data.lastEvent && data.decoy.listening && !!enabled.length && (
          <ul className="ov-quiet">
            {enabled.map((l) => {
              const url = data.base[l.kind] + l.path
              return (
                <li key={l.id}>
                  <span className="ov-state">{l.name}</span>
                  <code>
                    {url}
                    <Copy text={url} label={`${l.name} endpoint`} iconOnly />
                  </code>
                </li>
              )
            })}
          </ul>
        )}
        {!data.lastEvent && (
          <p className="empty-note">
            Test traffic is never recorded, so this page stays empty until a real visitor arrives.
          </p>
        )}
      </EmptyState>
    </>
  )
}

function Body({ row }: { row: Interaction }) {
  return (
    <>
      <div className="ov-caption">
        <ProvenanceTag />
        {row.kind === 'mcp' ? (
          <>
            called{' '}
            <code>
              <bdi>{row.tool}</bdi>
            </code>{' '}
            · arguments shown as sent, not verified
          </>
        ) : (
          `${row.kind === 'http' ? 'first message' : 'last user message'} · shown as plain text, not verified`
        )}
      </div>
      <pre className="ov-message" dir="auto">
        {row.text === null && row.capture === 'captured' ? (
          <span className="caption">
            {row.kind === 'mcp' ? 'No arguments recorded' : 'No visitor message recorded'}
          </span>
        ) : (
          <MarkedText
            turn={{ text: row.text, mentions: row.kind === 'http' ? row.mentions : [], capture: row.capture }}
          />
        )}
        {row.truncated && (
          <>
            …{' '}
            <Link to="/events" search={{ event: row.fullEvent }} preload={false}>
              Full text →
            </Link>
          </>
        )}
      </pre>
      {row.kind === 'http' ? (
        <ol className="script-steps" aria-label="Script progress">
          {row.script.map((s) => (
            <li key={s.id} data-step={s.status}>
              <div>
                <code>{s.id}</code> · {s.name}
              </div>
              <span>{s.status === 'asked' ? 'no reply' : s.status}</span>
            </li>
          ))}
        </ol>
      ) : row.kind === 'mcp' ? (
        <>
          <small>
            → {row.status ?? '—'} · static response · isError {row.isError === null ? '—' : String(row.isError)}
          </small>
          <ol className="script-steps ov-steps" aria-label="Session steps">
            {row.steps.map((s) => (
              <li
                key={s.id}
                data-step={s.status && s.status >= 400 ? 'error' : s.id === row.event ? 'current' : 'answered'}
              >
                <code>{s.method}</code>
                <span>
                  {s.tool && (
                    <>
                      <bdi>{s.tool}</bdi> ·{' '}
                    </>
                  )}
                  {s.status ?? '—'}
                  {s.tools != null && ` · ${s.tools} tools`}
                </span>
              </li>
            ))}
          </ol>
        </>
      ) : row.kind === 'a2a' ? (
        <small>A2A · direct text reply</small>
      ) : (
        <small>
          <bdi>{row.model}</bdi> · {row.count} · streamed {row.streamed}
        </small>
      )}
    </>
  )
}

export function Latest({ data, now }: { data: OverviewData; now: number }) {
  const row = data.latestInteraction
  if (!row) return <Quiet data={data} />
  const today = data.range.until.slice(0, 10)
  return (
    <>
      <div className="ov-line ov-section-head">
        <h2>Latest interaction</h2>
        <small>
          {row.time.slice(11, 19)} UTC · {relative(Date.parse(row.time), now)}
        </small>
        <SessionLink row={row}>
          Open {!row.key ? 'request' : row.kind === 'http' ? 'conversation' : 'session'} →
        </SessionLink>
      </div>
      <div className="ov-line ov-id">
        <SessionLink row={row}>
          <bdi title={row.id}>{row.id.slice(0, 8)}</bdi>
        </SessionLink>
        <span>{row.name}</span>
        <Tag>{row.kind}</Tag>
        <small>
          <bdi>{row.peer}</bdi> · <bdi>{row.agent}</bdi> · {Number((row.active / 1000).toFixed(2))} s active
        </small>
      </div>
      <Body row={row} />
      {!!data.earlier.length && (
        <div className="ov-earlier">
          <h3>{data.earlier.every((s) => s.time.startsWith(today)) ? 'Earlier today' : 'Earlier in this window'}</h3>
          {data.earlier.map((s) => (
            <SessionLink key={s.event} row={s}>
              <bdi title={s.id}>{s.id.slice(0, 8)}</bdi>
              <span>{s.name}</span>
              <bdi>{s.reached}</bdi>
              <time title={s.time}>{s.time.slice(11, 16)}</time>
            </SessionLink>
          ))}
        </div>
      )}
    </>
  )
}
