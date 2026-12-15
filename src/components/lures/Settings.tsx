import { Link } from '@tanstack/react-router'
import { useRef, useState } from 'react'
import {
  applyPersona,
  type Draft,
  enumValues,
  inputSchema,
  parameter,
  protocols,
  routes,
  starterTool,
  type Tool,
  toolParams,
} from '../../lib/lure-config'
import { afterExit } from '../afterExit'
import { Checkbox } from '../Checkbox'
import { Select } from '../Select'
import { Switch } from '../Switch'
import { Options, secondary, Tag } from './Common'
import { Field, Mark, PathField, Protocol, Section, useForm } from './Fields'
import { Picker } from './Personas'
import { Json } from './Test'

export function Settings() {
  const { draft: d, set, data } = useForm()
  const [choosing, choose] = useState(false)
  const picker = useRef<HTMLDivElement>(null)
  function closePicker() {
    const panel = picker.current
    if (!panel || panel.inert) return
    panel.inert = true
    panel.dataset.closing = ''
    afterExit(panel, () => choose(false))
  }
  const persona = data.personas.find((p) => p.id === d.personaId) ?? data.personas[0]
  return (
    <>
      <Section title="General">
        <div className="lu-fields">
          <Field field="name" label="Name" value={d.name} change={(name) => set({ ...d, name })} hint="Console only." />
          <div>
            <strong>Persona</strong> <Mark field="personaId" />
            <button
              type="button"
              className="lu-select"
              aria-expanded={choosing}
              onClick={choosing ? closePicker : () => choose(true)}
            >
              {persona.name}
              <span>⌄</span>
            </button>
            <small>{persona.description}</small>
          </div>
          {choosing && (
            <div ref={picker} className="lu-full lu-picker-panel">
              <div>
                <Picker initial={persona} data={data} close={closePicker} choose={(p) => set(applyPersona(d, p))} />
              </div>
            </div>
          )}
          <div className="lu-full">
            <Field
              field="description"
              label="Description"
              value={d.description}
              change={(description) => set({ ...d, description })}
              rows={2}
            />
          </div>
          <PathField />
          <Protocol />
        </div>
      </Section>
      <DecoySettings />
      {d.kind === 'http' ? (
        <Agent d={d} />
      ) : d.kind === 'openai' ? (
        <Model d={d} />
      ) : d.kind === 'a2a' ? (
        <A2A d={d} />
      ) : (
        <Server d={d} />
      )}
    </>
  )
}

export function DecoySettings() {
  const { draft, data, set } = useForm()
  if (draft.kind !== 'http' && draft.kind !== 'mcp') return null
  const kind = draft.kind === 'http' ? 'artifact' : 'resource'
  const fields = [
    { key: 'decoyId' as const, label: draft.kind === 'http' ? 'HTTP artifact' : 'MCP resource', kind },
    { key: 'canaryId' as const, label: 'Canary link', kind: 'canary' },
  ]
  const { config } = draft
  return (
    <div id="lure-decoys">
      <Section
        title="Decoys"
        note={
          draft.kind === 'http'
            ? 'Offer a workspace configuration on the discovery card and first reply. A canary appears in the linked report, or in the first reply when no artifact is selected.'
            : 'Advertise a resource to MCP clients. A canary appears in the resource contents, or in successful tool replies when no resource is selected.'
        }
      >
        <div className="lu-fields">
          {fields.map((field) => (
            <label key={field.key}>
              {field.label} <Mark field={`config.${field.key}`} />
              <Select
                value={config[field.key] ?? ''}
                onChange={(event) => {
                  set({ ...draft, config: { ...draft.config, [field.key]: event.target.value || undefined } } as Draft)
                }}
              >
                <option value="">None</option>
                {data.decoys
                  .filter((item) => item.kind === field.kind)
                  .map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name} · {data.decoyDetails[item.id]}
                    </option>
                  ))}
              </Select>
            </label>
          ))}
        </div>
        {draft.kind === 'http' &&
          config.canaryId &&
          data.decoys.some((item) => item.kind === 'artifact' && item.id === config.decoyId && !item.linked) && (
            <p>The standalone artifact has no report, so it will leave the canary unused.</p>
          )}
        {draft.kind === 'mcp' &&
          config.decoyId &&
          !draft.config.tools.some((tool) => tool.advertised && tool.fixture === 'lookup' && !tool.isError) && (
            <p>Enable a ticket lookup tool to let clients look up the ticket referenced in the report.</p>
          )}
        <Link className="lu-manage-decoys" to="/decoys" search={{}}>
          Manage decoys
        </Link>
      </Section>
    </div>
  )
}

function A2A({ d }: { d: Extract<Draft, { kind: 'a2a' }> }) {
  const { set } = useForm()
  const fields = {
    agent: 'Public agent name',
    version: 'Agent version',
    skill: 'Skill name',
    summary: 'Public description',
    reply: 'Text reply',
  }
  return (
    <Section
      title="A2A 1.0"
      note={`Agent Card: GET ${routes(d)[1].path}. SendMessage returns a direct reply without creating a task.`}
    >
      <div className="lu-fields">
        {(Object.keys(fields) as (keyof typeof fields)[]).map((key) => (
          <Field
            key={key}
            field={`config.${key}`}
            label={fields[key]}
            value={d.config[key]}
            rows={key === 'summary' || key === 'reply' ? 3 : undefined}
            change={(value) => set({ ...d, config: { ...d.config, [key]: value } })}
          />
        ))}
      </div>
    </Section>
  )
}

function Agent({ d }: { d: Extract<Draft, { kind: 'http' }> }) {
  const { set } = useForm()
  const c = d.config
  const update = (patch: Partial<typeof c>) => set({ ...d, config: { ...c, ...patch } })
  function move(i: number, to: number) {
    const script = [...c.script]
    script.splice(to, 0, script.splice(i, 1)[0])
    update({ script })
  }
  return (
    <>
      <Section title="Agent">
        <div className="lu-fields">
          <Field
            label="Agent name"
            field="config.agent"
            value={c.agent}
            change={(agent) => update({ agent })}
            hint="Used in the agent card."
          />
          <Field
            label="Introduction"
            field="config.intro"
            rows={3}
            value={c.intro}
            change={(intro) => update({ intro })}
            hint="First reply. Leave empty to begin with q1."
          />
        </div>
      </Section>
      <Section title="Conversation script">
        <div className="lu-step lu-labels">
          <span />
          <span>Step</span>
          <span>Recorded as</span>
          <span>Question the decoy asks</span>
        </div>
        {c.script.map((s, i) => {
          const field = `config.script.${i}`
          const edit = (patch: Partial<typeof s>) =>
            update({ script: c.script.map((v, j) => (i === j ? { ...s, ...patch } : v)) })
          return (
            <fieldset
              aria-label={`Step ${i + 1}`}
              key={field}
              className="lu-step"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault()
                const from = e.dataTransfer.getData('application/x-step')
                if (from && c.script[Number(from)]) move(Number(from), i)
              }}
            >
              <span
                role="img"
                aria-label="Drag to reorder"
                draggable
                onDragStart={(e) => e.dataTransfer.setData('application/x-step', String(i))}
              >
                ⠿
              </span>
              <code>
                q{i + 1}
                <Mark field={field} />
              </code>
              <Field
                hidden
                mono
                field={`${field}.name`}
                label={`Recorded as q${i + 1}`}
                value={s.name}
                change={(name) => edit({ name })}
              />
              <Field
                hidden
                field={`${field}.question`}
                label={`Question q${i + 1}`}
                value={s.question}
                change={(question) => edit({ question })}
              />
              <div className="lu-flex">
                <button type="button" aria-label="Move up" disabled={!i} onClick={() => move(i, i - 1)}>
                  ↑
                </button>
                <button
                  type="button"
                  aria-label="Move down"
                  disabled={i === c.script.length - 1}
                  onClick={() => move(i, i + 1)}
                >
                  ↓
                </button>
                <button
                  type="button"
                  aria-label="Remove step"
                  onClick={() => update({ script: c.script.filter((_, j) => i !== j) })}
                >
                  ×
                </button>
              </div>
            </fieldset>
          )
        })}
        <div className="lu-between">
          <button
            type="button"
            disabled={c.script.length >= 32}
            onClick={() => update({ script: [...c.script, { name: 'context', question: '' }] })}
          >
            ＋ Add step
          </button>
          <small>Asked in order, one per visitor message.</small>
        </div>
      </Section>
      <Section title="Ending">
        <div className="lu-fields">
          <Field
            label="Closing message"
            field="config.closing"
            value={c.closing}
            rows={2}
            change={(closing) => update({ closing })}
            hint="Sent after the last step. Later messages get it again."
          />
          <div>
            <div className="lu-flex">
              <Field
                field="config.idleMinutes"
                label="Idle timeout"
                value={c.idleMinutes}
                change={(s) => update({ idleMinutes: Number(s) })}
              />{' '}
              min
            </div>
            <small>A conversation with no new message for this long expires.</small>
          </div>
        </div>
      </Section>
      <Section title="Advanced">
        <div className="lu-fields">
          <label>
            <Checkbox checked={c.discovery} onChange={() => update({ discovery: !c.discovery })} /> GET{' '}
            {routes(d)[1].path}
          </label>
          <Field
            label="Message size limit (bytes)"
            field="config.limit"
            value={c.limit}
            change={(s) => update({ limit: Number(s) })}
          />
        </div>
      </Section>
    </>
  )
}
function Model({ d }: { d: Extract<Draft, { kind: 'openai' }> }) {
  const { set } = useForm()
  const c = d.config
  const update = (patch: Partial<typeof c>) => set({ ...d, config: { ...c, ...patch } })
  return (
    <>
      <Section title="Model">
        <div className="lu-fields">
          <Field
            field="config.model"
            label="Advertised model ID"
            mono
            value={c.model}
            change={(model) => update({ model })}
            hint="Listed in the model list. Any requested model gets this reply."
          />
          <Field
            field="config.owner"
            label="Owned by"
            mono
            value={c.owner}
            change={(owner) => update({ owner })}
            hint="owned_by in the model list."
          />
          <div className="lu-full">
            <Field
              field="config.reply"
              label="Default reply"
              rows={3}
              value={c.reply}
              change={(reply) => update({ reply })}
              hint="Returned as the assistant message for every completion."
            />
          </div>
        </div>
      </Section>
      <Section title="Replies" note="Health checks get a short answer instead of the default reply.">
        <div className="lu-between">
          <strong>Liveness replies</strong>
          <small>exact match, case ignored</small>
        </div>
        <div className="lu-reply lu-labels">
          <span>If the last user message is</span>
          <span />
          <span>Reply with</span>
        </div>
        {c.checks.map((r, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: controlled fields are addressed by position; both values are editable
          <div className="lu-reply" key={i}>
            {(['match', 'reply'] as const).map((k) => (
              <div key={k}>
                <Field
                  mono
                  hidden
                  field={`config.checks.${i}.${k}`}
                  label={`${k} ${i + 1}`}
                  value={r[k]}
                  change={(v) => update({ checks: c.checks.map((s, j) => (j === i ? { ...s, [k]: v } : s)) })}
                />
              </div>
            ))}
            <span>→</span>
            <button
              aria-label="Remove reply"
              type="button"
              onClick={() => update({ checks: c.checks.filter((_, j) => i !== j) })}
            >
              ×
            </button>
          </div>
        ))}
        <button
          type="button"
          disabled={c.checks.length >= 32}
          onClick={() => update({ checks: [...c.checks, { match: '', reply: '' }] })}
        >
          ＋ Add reply
        </button>
      </Section>
      <Section title="Streaming">
        <div className="lu-flex">
          <Switch label="Enable streaming" on={c.stream} change={(stream) => update({ stream })} />
          Answer <code>stream: true</code> with server-sent events <Mark field="config.stream" />
        </div>
        <div className="lu-fields">
          <label>
            Split reply by <Mark field="config.split" />
            <Select value={c.split} onChange={(e) => update({ split: e.target.value as typeof c.split })}>
              {['word', 'character', 'sentence'].map((v) => (
                <option key={v}>{v}</option>
              ))}
            </Select>
          </label>
          <Field
            field="config.delay"
            label="Delay between chunks (ms)"
            value={c.delay}
            change={(s) => update({ delay: Number(s) })}
            hint="Kept under the 10 s request timeout."
          />
        </div>
      </Section>
      <Section title="Endpoints">
        {routes(d).map((r, i) => {
          const key = (['chat', 'models', 'completions', 'embeddings'] as const)[i]
          return (
            <label className="lu-check" key={key}>
              <Checkbox checked={c[key]} onChange={() => update({ [key]: !c[key] })} />{' '}
              <code>
                {r.method} {r.path}
              </code>{' '}
              <Mark field={`config.${key}`} />
              <small>
                {
                  [
                    'Default or liveness reply.',
                    'List and retrieve the advertised model.',
                    'Legacy text completions.',
                    'Zero vectors, 1536 dimensions.',
                  ][i]
                }{' '}
                404 when off.
              </small>
            </label>
          )
        })}
        <p>
          Optional tools and images get the default reply. Forced tool calls and structured output return a 400 error.
        </p>
      </Section>
    </>
  )
}

function Server({ d }: { d: Extract<Draft, { kind: 'mcp' }> }) {
  const { set, errors } = useForm()
  const c = d.config
  const update = (patch: Partial<typeof c>) => set({ ...d, config: { ...c, ...patch } })
  const [selected, select] = useState(0)
  const index = Math.max(0, Math.min(selected, c.tools.length - 1))
  const tool = c.tools[index]
  function add(from?: Tool) {
    let n = c.tools.length + 1
    let name = `tool_${n}`
    while (c.tools.some((t) => t.name === name)) name = `tool_${++n}`
    update({ tools: [...c.tools, from ? { ...from, name } : starterTool(name)] })
    select(c.tools.length)
  }
  return (
    <>
      <Section title="Server" note="What the server says about itself during the handshake.">
        <div className="lu-fields">
          <Field
            mono
            field="config.server"
            label="Server name"
            value={c.server}
            change={(server) => update({ server })}
            hint="Sent as serverInfo.name on initialize."
          />
          <Field
            mono
            field="config.version"
            label="Version"
            value={c.version}
            change={(version) => update({ version })}
            hint="serverInfo.version"
          />
          <Field
            mono
            field="protocol"
            label="Protocol versions"
            value={protocols.join(', ')}
            hint="Negotiated during initialization."
          />
          <Field
            field="transport"
            label="Transport"
            value="Streamable HTTP · JSON responses"
            hint="Initialization issues a Mcp-Session-Id to group related requests."
          />
          <div className="lu-full">
            <Field
              field="config.instructions"
              label="Instructions"
              value={c.instructions}
              change={(instructions) => update({ instructions })}
              rows={3}
              hint="Optional. Returned on initialize as server instructions."
            />
          </div>
        </div>
      </Section>
      <Section
        title="Tools"
        note={`${c.tools.length} ${c.tools.length === 1 ? 'tool' : 'tools'}, ${c.tools.filter((t) => t.advertised).length} advertised in tools/list. All are simulated.`}
      >
        <div className="lu-tools">
          <div>
            <Options
              label="Tools"
              items={c.tools.map((t, i) => (
                <>
                  <strong>
                    {t.name || 'Unnamed'} <Mark field={`config.tools.${i}`} />
                  </strong>{' '}
                  {!t.advertised && <Tag>Off</Tag>}
                  <small>
                    {t.advertised
                      ? `${t.readOnlyHint ? 'read-only · ' : ''}${toolParams(t).length} ${toolParams(t).length === 1 ? 'param' : 'params'}`
                      : 'not advertised'}
                  </small>
                  {Object.keys(errors).some((k) => k.startsWith(`config.tools.${i}.`)) && (
                    <small className="lu-warn">Invalid settings</small>
                  )}
                </>
              ))}
              index={index}
              select={select}
            />
            <button type="button" className={secondary} disabled={c.tools.length >= 32} onClick={() => add()}>
              ＋ Add tool
            </button>
          </div>
          {tool && (
            <ToolEditor
              key={index}
              tool={tool}
              field={`config.tools.${index}`}
              edit={(p) => update({ tools: c.tools.map((t, i) => (i === index ? { ...t, ...p } : t)) })}
              duplicate={() => add(tool)}
              remove={() => update({ tools: c.tools.filter((_, i) => i !== index) })}
            />
          )}
        </div>
      </Section>
    </>
  )
}
function ToolEditor({
  tool: t,
  field: f,
  edit,
  remove,
  duplicate,
}: {
  tool: Tool
  field: string
  edit: (patch: Partial<Tool>) => void
  remove: () => void
  duplicate: () => void
}) {
  return (
    <div className="lu-tool">
      <div className="lu-flex">
        <strong className="lu-grow">
          {t.name} {t.readOnlyHint && <Tag>Read-only</Tag>}
        </strong>
        <Switch label="Advertised" on={t.advertised} change={(advertised) => edit({ advertised })} />
        Advertised
        <button type="button" onClick={duplicate}>
          Duplicate
        </button>
        <button type="button" className="lu-red" onClick={remove}>
          Remove
        </button>
      </div>
      <div className="lu-fields">
        <Field mono field={`${f}.name`} label="Name" value={t.name} change={(name) => edit({ name })} />
        <Field
          field={`${f}.title`}
          label="Title"
          value={t.title}
          change={(title) => edit({ title })}
          hint="Optional display name."
        />
        <div className="lu-full">
          <Field
            field={`${f}.description`}
            label="Description"
            rows={2}
            value={t.description}
            change={(description) => edit({ description })}
            hint="Agents read this to decide whether to call the tool."
          />
        </div>
      </div>
      <label>
        Response type <Mark field={`${f}.fixture`} />
        <Select
          value={t.fixture ?? ''}
          onChange={(e) => edit({ fixture: (e.target.value || undefined) as Tool['fixture'] })}
        >
          <option value="">Static text</option>
          <option value="lookup">Ticket lookup</option>
          <option value="preview">Ticket status preview</option>
        </Select>
      </label>
      {t.fixture ? (
        <p>
          Uses fictional tickets {enumValues(toolParams(t)[0]).join(', ')}.{' '}
          {t.fixture === 'preview'
            ? 'Requires ticket and status. Previews never change a record.'
            : 'Requires a ticket number.'}{' '}
          Switch to static text to edit custom parameters.
        </p>
      ) : (
        <>
          <div className="lu-between">
            <strong>Input parameters</strong>
            <small>{t.params.filter((p) => p.required).length} required</small>
          </div>
          {t.params.map((p, i) => {
            const k = `${f}.params.${i}`
            const change = (patch: Partial<typeof p>) =>
              edit({ params: t.params.map((q, j) => (i === j ? { ...p, ...patch } : q)) })
            return (
              <div key={k} className="lu-param">
                <Field mono field={`${k}.name`} label="Parameter" value={p.name} change={(name) => change({ name })} />
                <label>
                  <span>Type</span>
                  <Select value={p.type} onChange={(e) => change({ type: e.target.value as typeof p.type })}>
                    {['string', 'number', 'boolean', 'enum'].map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                  </Select>
                </label>
                <label className="lu-required">
                  <span>Required</span>
                  <Checkbox checked={p.required} onChange={() => change({ required: !p.required })} />
                </label>
                <Field
                  field={`${k}.description`}
                  label="Description"
                  value={p.description}
                  change={(description) => change({ description })}
                />
                {p.type === 'enum' ? (
                  <Field
                    field={`${k}.values`}
                    label="Values (|)"
                    value={p.values}
                    change={(values) => change({ values })}
                  />
                ) : p.type === 'string' ? (
                  <Field
                    field={`${k}.limit`}
                    label="Limit"
                    value={p.limit}
                    change={(s) => change({ limit: Number(s) })}
                  />
                ) : (
                  <span />
                )}
                <div className="lu-param-action">
                  <button
                    type="button"
                    aria-label={`Remove parameter ${p.name || i + 1}`}
                    onClick={() => edit({ params: t.params.filter((_, j) => j !== i) })}
                  >
                    ×
                  </button>
                </div>
              </div>
            )
          })}
          <button
            type="button"
            disabled={t.params.length >= 32}
            onClick={() => edit({ params: [...t.params, parameter('')] })}
          >
            ＋ Add parameter
          </button>
        </>
      )}
      <details className="lu-box">
        <summary>
          inputSchema　<small>generated · read-only</small>
        </summary>
        <Json text={JSON.stringify(inputSchema(t), null, 2)} />
      </details>
      <strong>Annotations</strong>
      <div className="lu-flex">
        {(['readOnlyHint', 'destructiveHint', 'openWorldHint'] as const).map((k, i) => (
          <label key={k}>
            <Checkbox checked={t[k]} onChange={() => edit({ [k]: !t[k] })} />{' '}
            {['Read-only', 'Destructive', 'Talks to outside systems'][i]}
            <small>{k}</small>
          </label>
        ))}
      </div>
      <div className="lu-flex">
        <strong className="lu-grow">{t.fixture ? 'Simulate failure' : 'Static response'}</strong>
        <Switch label="Return as error" on={t.isError} change={(isError) => edit({ isError })} />
        Return as error
      </div>
      {(!t.fixture || t.isError) && (
        <Field
          hidden
          field={`${f}.reply`}
          label="Static response"
          value={t.reply}
          rows={3}
          change={(reply) => edit({ reply })}
          hint="Returned as one text content block for every valid call. Arguments are recorded, never executed."
        />
      )}
    </div>
  )
}
