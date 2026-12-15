import { createFileRoute, Link, useNavigate } from '@tanstack/react-router'
import { Fragment, useState } from 'react'
import { primary, type Registry, RegistryPage, Tag } from '../components/lures/Common'
import { Field, FormContext, firstError, PathField, Section } from '../components/lures/Fields'
import { DecoySettings } from '../components/lures/Settings'
import { UnsavedChanges } from '../components/lures/UnsavedChanges'
import { useRegistryMutation } from '../components/lures/useRegistryMutation'
import { PageSkeleton } from '../components/PageSkeleton'
import { Select } from '../components/Select'
import { Switch } from '../components/Switch'
import { decoyKinds } from '../lib/decoys'
import { applyPersona, type Kind, kinds, problems, protocol, template } from '../lib/lure-config'
import { registryConfigLoader } from '../lib/registry-query'

export const Route = createFileRoute('/_operator/lures_/new')({
  preloadStaleTime: 0,
  loader: registryConfigLoader,
  pendingComponent: PageSkeleton,
  validateSearch: (s: Record<string, unknown>): { kind?: Kind } => ({
    kind: s.kind === 'mcp' || s.kind === 'openai' || s.kind === 'http' || s.kind === 'a2a' ? s.kind : undefined,
  }),
  component: NewPage,
})
function NewPage() {
  const { kind } = Route.useSearch()
  return (
    <RegistryPage activity={false}>
      {(data) => <Create key={kind ?? 'http'} initial={kind ?? 'http'} data={data} />}
    </RegistryPage>
  )
}
const starts = {
  http: 'Agent card, 5 intake questions, 30 min timeout.',
  openai: '/v1/models, /v1/chat/completions, streaming on.',
  mcp: '3 read-only tools, Streamable HTTP with session IDs.',
  a2a: 'Agent Card and a direct text reply over JSON-RPC.',
}
function Create({ initial, data }: { initial: Kind; data: Registry }) {
  const [d, set] = useState(() => template(initial))
  const dirty = JSON.stringify(d) !== JSON.stringify(template(initial))
  const config = d.kind === 'http' || d.kind === 'mcp' ? d.config : undefined
  const selected = data.decoys.filter((item) => item.id === config?.decoyId || item.id === config?.canaryId)
  const m = useRegistryMutation()
  const navigate = useNavigate()
  const errors = problems(d, data.lures)
  const issues = Object.keys(errors)
  const p = data.personas.find((p) => p.id === d.personaId)
  function create() {
    m.mutate(
      { action: 'save', draft: d },
      {
        onSuccess: (r) => {
          if (r.saved)
            void navigate({
              to: '/lures/$id',
              params: { id: r.saved.id },
              search: { panel: 'test' },
              ignoreBlocker: true,
            })
        },
      },
    )
  }
  return (
    <FormContext.Provider value={{ draft: d, set, data, errors, changes: {} }}>
      <header className="toolbar">
        <div className="lu-flex">
          <Link to="/lures">Lures /</Link>
          <h1>New lure</h1>
        </div>
        <Link className="button button-ghost" to="/lures">
          Cancel
        </Link>
      </header>
      <div className="lu-layout lu-create">
        <div>
          <Section title="1 · Protocol">
            <div className="lu-cards">
              {(Object.keys(kinds) as Kind[]).map((k) => (
                <label key={k} className="lu-box">
                  <span className="lu-flex">
                    <input
                      type="radio"
                      name="kind"
                      checked={d.kind === k}
                      onChange={() =>
                        void navigate({ to: '/lures/new', search: { kind: k }, replace: true, resetScroll: false })
                      }
                    />
                    <strong className="lu-grow">{kinds[k]}</strong>
                    <Tag>{k}</Tag>
                  </span>
                  <span>
                    {
                      {
                        http: 'A conversational HTTP service that asks scripted questions.',
                        openai: 'A language model API with a model list and one canned reply.',
                        mcp: 'Advertises simulated tools to visiting agents.',
                        a2a: 'An Agent2Agent 1.0 service with a public skill and scripted reply.',
                      }[k]
                    }
                  </span>
                  <small>Starts with: {starts[k]}</small>
                </label>
              ))}
            </div>
          </Section>
          <Section title="2 · Configure">
            <div className="lu-fields">
              <Field
                field="name"
                label="Name"
                value={d.name}
                change={(name) => set({ ...d, name })}
                hint="Console only."
              />
              <label>
                Persona
                <Select
                  value={d.personaId}
                  onChange={(e) => {
                    const persona = data.personas[e.target.selectedIndex]
                    const next = applyPersona(d, persona)
                    if (next.kind === 'mcp') for (const t of next.config.tools) t.reply = persona.reply
                    set(next)
                  }}
                >
                  {data.personas.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </Select>
                <small>{p?.description}</small>
              </label>
              <div className="lu-full">
                <PathField />
              </div>
            </div>
            <div className="lu-box">
              <div className="lu-between">
                <strong>Template defaults</strong>
                <small>Edit after creating</small>
              </div>
              <dl>
                {d.kind === 'mcp' ? (
                  <>
                    <dt>Server</dt>
                    <dd>
                      {d.config.server} {d.config.version}
                    </dd>
                    <dt>Protocol version</dt>
                    <dd>{protocol}</dd>
                    <dt>Tools</dt>
                    <dd>{d.config.tools.map((t) => t.name).join(' · ')}</dd>
                    <dt>Annotations</dt>
                    <dd>all read-only</dd>
                  </>
                ) : d.kind === 'http' ? (
                  <>
                    <dt>Agent</dt>
                    <dd>{d.config.agent}</dd>
                    <dt>Introduction</dt>
                    <dd>{d.config.intro}</dd>
                  </>
                ) : (
                  <>
                    <dt>{d.kind === 'a2a' ? 'Agent' : 'Model'}</dt>
                    <dd>{d.kind === 'a2a' ? d.config.agent : d.config.model}</dd>
                    <dt>Default reply</dt>
                    <dd>{d.config.reply}</dd>
                  </>
                )}
                <dt>Behavior</dt>
                <dd>{starts[d.kind]}</dd>
              </dl>
            </div>
          </Section>
          <DecoySettings />
        </div>
        <aside className="lu-rail">
          <Section title="3 · Review and create">
            <dl>
              <dt>Name</dt>
              <dd>{d.name}</dd>
              <dt>Protocol</dt>
              <dd>{kinds[d.kind]}</dd>
              <dt>Persona</dt>
              <dd>{p?.name}</dd>
              {selected.map((item) => (
                <Fragment key={item.id}>
                  <dt>{decoyKinds[item.kind]}</dt>
                  <dd>
                    {item.name} · {data.decoyDetails[item.id]}
                  </dd>
                </Fragment>
              ))}
              {d.kind === 'mcp' && (
                <>
                  <dt>Tools</dt>
                  <dd>3 · read-only</dd>
                </>
              )}
            </dl>
            <strong>{data.base[d.kind] ? 'Endpoint' : 'Endpoint path · no public host'}</strong>
            <code className="lu-preview" data-error={!!errors.path}>
              POST {data.base[d.kind]}
              {d.path}
            </code>
            {errors.path && <small className="lu-warn">{errors.path}</small>}
            <div className="lu-flex">
              <Switch label="Enable on creation" on={d.enabled} change={(enabled) => set({ ...d, enabled })} /> Enable
              on creation
            </div>
            <small>Leave off to finish configuring before serving.</small>
          </Section>
          <Section title="">
            <button type="button" className={primary} disabled={!!issues.length || m.isPending} onClick={create}>
              Create lure
            </button>
            {!!issues.length && (
              <p>
                Fix {issues.length} {issues.length === 1 ? 'problem' : 'problems'} to create:{' '}
                <button type="button" className="lu-link" onClick={firstError}>
                  {issues[0] === 'path' ? 'endpoint path' : issues[0]}
                </button>
              </p>
            )}
            {m.error && <p role="alert">{m.error.message}</p>}
          </Section>
        </aside>
      </div>
      <UnsavedChanges dirty={dirty} />
    </FormContext.Provider>
  )
}
