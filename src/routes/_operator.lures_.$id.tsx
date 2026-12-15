import { createFileRoute, Link } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import {
  Actions,
  Copy,
  EventsLink,
  primary,
  type Registry,
  RegistryPage,
  RegistryToggle,
  Spark,
  secondary,
  Tabs,
  Tag,
} from '../components/lures/Common'
import { FormContext, firstError } from '../components/lures/Fields'
import { endpointNote, relative, stamp } from '../components/lures/format'
import { Settings } from '../components/lures/Settings'
import { Test } from '../components/lures/Test'
import { UnsavedChanges } from '../components/lures/UnsavedChanges'
import { useRegistryMutation } from '../components/lures/useRegistryMutation'
import { PageSkeleton } from '../components/PageSkeleton'
import { type Draft, type Lure, problems, withDecoy } from '../lib/lure-config'
import { registryLoader } from '../lib/registry-query'
import type { Activity } from '../server/lure-activity'

export const Route = createFileRoute('/_operator/lures_/$id')({
  preloadStaleTime: 0,
  loader: registryLoader,
  pendingComponent: PageSkeleton,
  validateSearch: (s: Record<string, unknown>): { panel?: 'activity' | 'test'; attach?: string } => ({
    attach: typeof s.attach === 'string' ? s.attach : undefined,
    panel: s.panel === 'test' ? 'test' : 'activity',
  }),
  component: Page,
})
function Page() {
  const { id } = Route.useParams()
  return (
    <RegistryPage>
      {(data) => {
        const l = data.lures.find((l) => l.id === id)
        return l ? (
          <Editor key={id} initial={l} data={data} />
        ) : (
          <div className="lu-section">
            <h2>Lure not found</h2>
            <Link to="/lures">Back to Lures</Link>
          </div>
        )
      }}
    </RegistryPage>
  )
}
function changes(old: Draft, draft: Draft) {
  const result: Record<string, string> = {}
  function compare(a: unknown, b: unknown, path: string) {
    if (a === b) return
    if (a && b && typeof a === 'object' && typeof b === 'object') {
      for (const key of new Set([...Object.keys(a), ...Object.keys(b)]))
        compare(Reflect.get(a, key), Reflect.get(b, key), path ? `${path}.${key}` : key)
    } else if (!['version', 'createdAt', 'updatedAt', 'enabled', 'offSince'].includes(path))
      result[path] = a === undefined ? 'new' : b === undefined ? 'removed' : 'edited'
  }
  compare(old, draft, '')
  return result
}
function changeLabel(draft: Draft, key: string, change: string) {
  if (key === 'config.decoyId' || key === 'config.canaryId') {
    const name = key === 'config.canaryId' ? 'Canary link' : draft.kind === 'http' ? 'HTTP artifact' : 'MCP resource'
    return `${name} ${change === 'new' ? 'added' : change === 'edited' ? 'changed' : change}`
  }
  return `${key.replace(/^config\./, '').replace(/^script\.(\d+)/, (_, i) => `q${Number(i) + 1}`)} ${change}`
}
function Editor({ initial, data }: { initial: Lure; data: Registry }) {
  const [saved, save] = useState(initial)
  const { attach, panel } = Route.useSearch()
  const [d, set] = useState<Draft>(() =>
    withDecoy(
      initial,
      data.decoys.find((item) => item.id === attach),
    ),
  )
  const [undo, remember] = useState<Lure>()
  const [tested, keep] = useState(false)
  const m = useRegistryMutation()
  const a = data.stats[saved.id]
  const test = panel === 'test'
  const navigate = Route.useNavigate()
  const changed = changes(saved, d)
  const fields = Object.keys(changed)
  const dirty = fields.length > 0
  const errors = problems(d, data.lures)
  const issues = Object.keys(errors)
  // Consume the preselection once so a refresh after Discard cannot restore it.
  useEffect(() => {
    if (attach) void navigate({ search: { panel }, hash: 'lure-decoys', replace: true, resetScroll: false })
  }, [attach, navigate, panel])
  useEffect(() => {
    if (!undo) return
    const timer = setTimeout(() => remember(undefined), 8000)
    return () => clearTimeout(timer)
  }, [undo])
  useEffect(() => {
    if (test) keep(true)
  }, [test])
  function submit(value: Draft) {
    m.mutate(
      { action: 'save', draft: { ...value, enabled: saved.enabled, version: saved.version } },
      {
        onSuccess: (r) => {
          if (!r.saved) return
          remember(saved)
          save(r.saved)
          set(r.saved)
        },
      },
    )
  }
  const select = (s: string) => navigate({ search: { panel: s === 'Test' ? 'test' : 'activity' }, resetScroll: false })
  const stale = saved.version !== initial.version && !m.isPending
  return (
    <FormContext.Provider value={{ draft: d, set, changes: changed, errors, data }}>
      <header className="toolbar">
        <div className="lu-flex">
          <Link to="/lures">Lures /</Link>
          <h1 data-lure-title={`lure-${saved.id}`}>{saved.name}</h1>
          <Tag>{d.kind}</Tag>
        </div>
        <div className="lu-flex">
          <RegistryToggle
            mutation={m}
            data={data}
            l={saved}
            updated={(l) => {
              save(l)
              set((draft) => ({ ...draft, enabled: l.enabled, version: l.version }))
            }}
          />
          <EventsLink button l={saved}>
            View events · {a.requests}
          </EventsLink>
          <Actions l={saved} data={data} />
        </div>
      </header>
      {stale && (
        <div role="alert" className="lu-alert">
          Another operator changed this lure.{' '}
          <button
            className={secondary}
            type="button"
            onClick={() => {
              save(initial)
              set(initial)
              remember(undefined)
            }}
          >
            Discard and reload
          </button>
        </div>
      )}
      <div className="lu-strip">
        <div>
          <small>{data.base[saved.kind] ? 'Endpoint' : 'Endpoint path · no public host'}</small>
          <div className="lu-flex">
            <code>
              {data.base[saved.kind]}
              {saved.path}
            </code>
            {data.base[saved.kind] && <Copy text={data.base[saved.kind] + saved.path} />}
          </div>
          <small>POST · {endpointNote(saved)}</small>
        </div>
        <div>
          <small>Requests · 7 days</small>
          <div className="lu-flex">
            {a.requests} <Spark a={a} />
          </div>
        </div>
        <div>
          <small>Interactions</small>
          {a.interactions}
        </div>
        <div>
          <small>Reached an interaction</small>
          {a.sessions ? `${a.reached} of ${a.sessions}` : '—'}
          {!a.sessions && (saved.kind === 'mcp' || saved.kind === 'openai') && <small>no session IDs</small>}
        </div>
        <div>
          <small>Last activity</small>
          <time title={a.last ?? ''}>{relative(a.last, data.now)}</time>
          <small>{a.last && `${a.last.slice(11, 19)} UTC`}</small>
        </div>
      </div>
      <div className="lu-phone">
        <Tabs
          label="Lure"
          panel={test ? 'lure-panel' : 'lure-settings'}
          items={['Settings', 'Test']}
          active={test ? 'Test' : 'Settings'}
          change={select}
        />
      </div>
      <div className="lu-layout" data-test={test}>
        <section id="lure-settings" aria-label="Settings" className="lu-settings">
          <fieldset disabled={m.isPending}>
            <Settings />
          </fieldset>
          <div className="lu-save" role="status">
            {m.error && <p role="alert">{m.error.message}</p>}
            {dirty ? (
              <div className="lu-flex">
                <div className="lu-grow">
                  {issues.length ? (
                    <span className="lu-warn">
                      {issues.length} {issues.length === 1 ? 'problem' : 'problems'} ·{' '}
                      <button
                        type="button"
                        onClick={() => {
                          const i = issues[0].match(/^config\.tools\.(\d+)/)?.[1]
                          if (i)
                            document
                              .querySelectorAll<HTMLButtonElement>('.lu-tools .lu-options button')
                              [Number(i)]?.click()
                          requestAnimationFrame(firstError)
                        }}
                      >
                        Go to the first one
                      </button>
                    </span>
                  ) : (
                    <>
                      <strong>
                        {' '}
                        <span className="lu-mark">■</span> {fields.length} unsaved{' '}
                        {fields.length === 1 ? 'change' : 'changes'}
                      </strong>
                      <small>
                        {fields
                          .slice(0, 3)
                          .map((key) => changeLabel(d, key, changed[key]))
                          .join(' · ')}
                      </small>
                    </>
                  )}
                </div>
                <button type="button" onClick={() => set(saved)}>
                  Discard
                </button>
                <button
                  className={primary}
                  type="button"
                  disabled={m.isPending || !!issues.length || stale}
                  onClick={() => submit(d)}
                >
                  Save changes
                </button>
              </div>
            ) : undo ? (
              <div className="lu-between">
                <strong>
                  Saved {data.live ? 'and applied ' : ''}at {saved.updatedAt.slice(11, 19)} UTC
                </strong>
                <button type="button" onClick={() => submit(undo)} disabled={m.isPending}>
                  Undo
                </button>
              </div>
            ) : (
              <small>
                Saved {stamp(saved.updatedAt)}
                {!data.live && '. Changes apply when the decoy comes back.'}
              </small>
            )}
          </div>
        </section>
        <aside className="lu-rail">
          <div className="lu-wide">
            <Tabs
              label="Lure panel"
              panel="lure-panel"
              items={['Activity', 'Test']}
              active={test ? 'Test' : 'Activity'}
              change={select}
            />
          </div>
          <div role="tabpanel" id="lure-panel" aria-label={test ? 'Test' : 'Activity'}>
            {!test && <ActivityRail a={a} l={saved} />}
            {(test || tested) && (
              <div hidden={!test}>
                <Test d={d} saved={saved} decoys={data.decoys} />
              </div>
            )}
          </div>
        </aside>
      </div>
      <UnsavedChanges dirty={dirty} />
    </FormContext.Provider>
  )
}
function ActivityRail({ a, l }: { a: Activity; l: Lure }) {
  return (
    <div className="lu-rail-body">
      <div>
        <div className="lu-between">
          <strong>Requests · 7 days</strong>
          <small>6 h buckets · max {Math.max(...a.buckets)}</small>
        </div>
        <Spark a={a} big />
      </div>
      <div>
        <h3>By method</h3>
        {a.methods.map(([k, n]) => (
          <div key={k} className="lu-between lu-stat">
            <code>{k}</code>
            <code>{n}</code>
          </div>
        ))}
        <div className="lu-between lu-stat">
          <span>Rejected · 4xx</span>
          <code className="lu-warn">{a.rejected}</code>
        </div>
      </div>
      {l.kind === 'a2a' ? (
        <div className="lu-between">
          <strong>Contexts</strong>
          <EventsLink l={l}>{a.sessions} in Events →</EventsLink>
        </div>
      ) : (
        <div>
          <div className="lu-between">
            <strong>Sessions</strong>
            <Link to="/sessions" search={{ lure: l.id }}>
              {a.sessions} {a.sessions === 1 ? 'session' : 'sessions'} →
            </Link>
          </div>
          {!a.sessions && <p>No session identifiers were recorded in the last 7 days.</p>}
        </div>
      )}
      <div>
        <div className="lu-between">
          <strong>Recent requests</strong>
          <EventsLink l={l}>All {a.requests} in Events →</EventsLink>
        </div>
        <div className="lu-recent lu-labels">
          <span>UTC</span>
          <span>Request</span>
          <span>Status</span>
          <span>{l.kind === 'a2a' ? 'Context' : 'Session'}</span>
        </div>
        {a.recent.map((r) => (
          <div key={r.id} className="lu-recent">
            <time>{r.time.slice(11, 19)}</time>
            <span title={r.method} className="lu-ellipsis">
              {r.method}
            </span>
            <span className={r.status && r.status >= 400 ? 'lu-warn' : ''}>{r.status ?? '—'}</span>
            <span className="lu-ellipsis" title={r.session ?? ''}>
              {r.session ?? '—'}
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}
