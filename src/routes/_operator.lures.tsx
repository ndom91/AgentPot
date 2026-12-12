import { createFileRoute, Link } from '@tanstack/react-router'
import { EmptyState } from '../components/EmptyState'
import {
  Actions,
  Copy,
  EventsLink,
  primary,
  type Registry,
  RegistryPage,
  Spark,
  secondary,
  Tag,
  Toggle,
} from '../components/lures/Common'
import { endpointNote, relative, stamp } from '../components/lures/format'
import { Personas } from '../components/lures/Personas'
import { type Kind, kinds, type Lure } from '../lib/lure-config'

export const Route = createFileRoute('/_operator/lures')({
  head: () => ({ meta: [{ title: 'Lures · AgentPot' }] }),
  component: () => <RegistryPage>{(data) => <Inventory data={data} />}</RegistryPage>,
})
function Inventory({ data }: { data: Registry }) {
  const { lures } = data
  return (
    <>
      <header className="toolbar">
        <div>
          <h1>Lures</h1>
          <span className="toolbar-count">
            {lures.filter((l) => l.enabled).length} enabled<span className="lu-wide"> · {lures.length} configured</span>
          </span>
        </div>
        <div className="lu-flex">
          <button
            type="button"
            className={`${secondary} lu-wide`}
            onClick={() => document.getElementById('personas')?.scrollIntoView()}
          >
            Personas
          </button>
          <Link className={primary} to="/lures/new">
            ＋ New<span className="lu-wide">&nbsp;lure</span>
          </Link>
        </div>
      </header>
      {lures.length ? (
        <>
          <div className="lu-row lu-labels">
            {[
              'Lure',
              'State',
              'Endpoint',
              'Persona',
              'Requests · 7 days',
              'Interactions',
              'Last activity',
              'Actions',
            ].map((s) => (
              <span key={s}>{s}</span>
            ))}
          </div>
          {lures.map((l) => (
            <Row key={l.id} l={l} data={data} />
          ))}
          <p className="lu-note">
            Counts cover retained events from the last 7 days. An interaction is a visitor message, a chat completion or
            a tool call. Every reply is static: no lure runs commands, calls a real model or fetches a URL a visitor
            sends.
          </p>
        </>
      ) : (
        <EmptyState
          kind="none-yet"
          title="No lures yet"
          lead="A lure is a decoy endpoint that agents can find and talk to. Pick a template to start."
        >
          <div className="lu-cards">
            {(Object.keys(kinds) as Kind[]).map((kind) => (
              <Link className="lu-box" key={kind} to="/lures/new" search={{ kind }}>
                <Tag>{kind}</Tag> {kinds[kind]}
              </Link>
            ))}
          </div>
          {data.live && <p>Until then the decoy still listens and logs every request as unrouted evidence.</p>}
        </EmptyState>
      )}
      <Personas data={data} />
    </>
  )
}
function Row({ l, data }: { l: Lure; data: Registry }) {
  const a = data.stats[l.id]
  const base = data.base[l.kind]
  const endpoint = (base ?? '') + l.path
  const params = { id: l.id }
  return (
    <article className="lu-row">
      <div className="lu-name">
        <div className="lu-flex">
          <Link to="/lures/$id" params={params}>
            {l.name}
          </Link>
          <Tag>{l.kind}</Tag>
        </div>
        <small className="lu-wide lu-ellipsis" title={l.description}>
          {l.description}
        </small>
        {!l.enabled && l.offSince ? (
          <small>Off since {stamp(l.offSince)} · path answers 404</small>
        ) : (
          !a.last && (
            <small>
              Created {relative(l.createdAt, data.now)} ·{' '}
              <Link to="/lures/$id" params={params} search={{ panel: 'test' }}>
                Test it
              </Link>
            </small>
          )
        )}
      </div>
      <Toggle l={l} data={data} />
      <div className="lu-endpoint">
        <div className="lu-flex">
          <code title={endpoint}>POST {base?.startsWith('https://') ? endpoint : l.path}</code>
          {base && <Copy text={endpoint} />}
        </div>
        <small className="lu-ellipsis lu-wide">{endpointNote(l)}</small>
      </div>
      <span className="lu-persona">{data.personas.find((p) => p.id === l.personaId)?.name}</span>
      <div className="lu-flex lu-count">
        <EventsLink l={l}>{a.requests}</EventsLink>
        <span className="lu-phone">
          req · {a.interactions} interactions · <time title={a.last ?? ''}>{relative(a.last, data.now)}</time>
        </span>
        <Spark a={a} />
      </div>
      <code className="lu-wide">{a.interactions}</code>
      <time className="lu-wide" title={a.last ?? ''}>
        {relative(a.last, data.now)}
      </time>
      <div className="lu-flex lu-actions">
        <Link className={secondary} to="/lures/$id" params={params}>
          Configure
        </Link>
        <Link className={secondary} to="/lures/$id" params={params} search={{ panel: 'test' }}>
          Test
        </Link>
        <Actions l={l} data={data} />
      </div>
    </article>
  )
}
