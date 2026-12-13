import { useMutation } from '@tanstack/react-query'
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
import { relative, stamp } from '../components/lures/format'
import { Personas } from '../components/lures/Personas'
import { PageSkeleton } from '../components/PageSkeleton'
import { Hint } from '../components/Tooltip'
import { type Kind, kinds, type Lure, routes } from '../lib/lure-config'
import { refreshOperator } from '../lib/operator-cache'
import { registryLoader } from '../lib/registry-query'
import { runExperiments } from '../server/evaluation'

export const Route = createFileRoute('/_operator/lures')({
  preloadStaleTime: 0,
  loader: registryLoader,
  pendingComponent: PageSkeleton,
  head: () => ({ meta: [{ title: 'Lures · AgentPot' }] }),
  component: () => <RegistryPage>{(data) => <Inventory data={data} />}</RegistryPage>,
})
function Inventory({ data }: { data: Registry }) {
  const { lures } = data
  const enabled = lures.filter((l) => l.enabled).length
  const suite = useMutation({
    mutationFn: () => runExperiments(),
    onSuccess: (result, _, __, { client }) => (result?.ids.length ? refreshOperator(client, 'experiments') : undefined),
  })
  return (
    <>
      <header className="toolbar lu-inventory-toolbar">
        <div>
          <h1>Lures</h1>
          <span className="toolbar-count">
            {enabled === lures.length ? (
              `${enabled} ${enabled === 1 ? 'lure' : 'lures'}`
            ) : (
              <>
                {enabled} enabled<span className="lu-wide"> · {lures.length} configured</span>
              </>
            )}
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
          <Link className={secondary} to="/lures/experiments" search={{}} preload={false}>
            Experiments
          </Link>
          <button
            type="button"
            className={secondary}
            disabled={!enabled || suite.isPending}
            onClick={() => suite.mutate()}
            title={
              enabled ? 'Test saved, enabled lures locally. Only the reports are saved.' : 'Enable a lure to run tests.'
            }
          >
            {suite.isPending ? 'Testing…' : 'Test all lures'}
          </button>
          <Link className={primary} to="/lures/new">
            ＋ New<span className="lu-wide">&nbsp;lure</span>
          </Link>
        </div>
      </header>
      <div role="status" className="lu-test-result">
        {suite.isPending && 'Testing enabled lures with isolated local requests…'}
        {suite.isError && 'Could not verify the tests. Check Experiments before retrying.'}
        {suite.isSuccess &&
          (suite.data === null ? (
            'Tests are already running. Check Experiments shortly.'
          ) : !suite.data.ids.length ? (
            'Enable a lure to run tests.'
          ) : (
            <>
              {suite.data.ids.length - suite.data.failed} of {suite.data.ids.length} checks passed.{' '}
              <Link to="/lures/experiments" search={{ suite: suite.data.suite }}>
                View results →
              </Link>
            </>
          ))}
      </div>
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
            ].map((s) =>
              s === 'Interactions' ? (
                <Hint key={s} label="An interaction is a visitor message, a chat completion or a tool call.">
                  {s}
                </Hint>
              ) : (
                <span key={s}>{s}</span>
              ),
            )}
          </div>
          {lures.map((l) => (
            <Row key={l.id} l={l} data={data} />
          ))}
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
        </EmptyState>
      )}
      <Personas data={data} />
    </>
  )
}
function Endpoint({ lure, base }: { lure: Lure; base: string | null }) {
  const [primary, ...secondary] = routes(lure).filter((route) => route.on)
  if (!primary)
    return (
      <div className="lu-endpoint">
        <small>No routes enabled</small>
      </div>
    )
  const { method, path } = primary
  const split = path.lastIndexOf('/', path.length - 2)
  const url = base && `${base}${path}`
  const note = [
    base ? new URL(base).host : 'Unpublished',
    ...(lure.kind === 'mcp' ? ['Streamable HTTP · session IDs'] : secondary.map((r) => `+ ${r.method} ${r.path}`)),
  ].join(' · ')
  return (
    <div className="lu-endpoint">
      <span>{method}</span>
      <code title={`${method} ${url || path}`}>
        <span className="lu-ellipsis">{path.slice(0, split)}</span>
        <span className="lu-ellipsis">{path.slice(split)}</span>
      </code>
      {url && <Copy text={url} label={url} iconOnly />}
      <small className="lu-ellipsis" title={note}>
        {note}
      </small>
    </div>
  )
}

function Row({ l, data }: { l: Lure; data: Registry }) {
  const a = data.stats[l.id]
  const params = { id: l.id }
  return (
    <article className="lu-row">
      <div className="lu-name">
        <div className="lu-flex">
          <Link to="/lures/$id" params={params} data-lure-title={`lure-${l.id}`}>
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
      <Endpoint lure={l} base={data.base[l.kind]} />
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
