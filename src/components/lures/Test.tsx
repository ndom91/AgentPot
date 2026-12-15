import { useEffect, useRef, useState } from 'react'
import { resourceUri } from '../../lib/decoys'
import { type Draft, enumValues, type Lure, protocol, toolParams } from '../../lib/lure-config'
import { sandbox } from '../../server/lure-actions'
import { Checkbox } from '../Checkbox'
import { Select } from '../Select'
import { Copy, Options, primary, type Registry, secondary, Tabs, Tag } from './Common'

type Exchange = Awaited<ReturnType<typeof sandbox>>
const apiOperations = {
  chat_completion: 'Chat completion',
  models: 'List models',
  model: 'Retrieve model',
  completion: 'Text completion',
  embeddings: 'Embeddings',
}
type ApiOperation = keyof typeof apiOperations
export function Json({ text }: { text: string }) {
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: keyboard users need to scroll long JSON responses
    <pre className="lu-json" tabIndex={0}>
      {text.split(/("(?:[^"\\]|\\.)*"(?=:)?|-?\d+(?:\.\d+)?|true|false|null)/g).map((token, i, items) =>
        i % 2 ? (
          <span
            // biome-ignore lint/suspicious/noArrayIndexKey: immutable token sequence
            key={i}
            data-token={token.startsWith('"') ? (items[i + 1]?.startsWith(':') ? 'key' : 'value') : 'literal'}
          >
            {token}
          </span>
        ) : (
          token
        ),
      )}
    </pre>
  )
}
function Inspector({ x }: { x: Exchange }) {
  const parsed = JSON.parse(x.request)
  const [tab, set] = useState(x.stream.length ? 'Stream' : 'Response')
  const text =
    tab === 'Headers'
      ? JSON.stringify(x.headers, null, 2)
      : tab === 'Request'
        ? JSON.stringify(parsed, null, 2)
        : tab === 'Stream'
          ? x.stream.map((s) => s.line).join('\n')
          : x.response
            ? x.headers['content-type'].startsWith('text/plain')
              ? x.response
              : JSON.stringify(JSON.parse(x.response), null, 2)
            : 'No reply'
  return (
    <section className="lu-inspector">
      <div className="lu-between">
        <strong>{parsed.method ? `${parsed.method} ${parsed.params?.name ?? ''}` : x.endpoint}</strong>
        <code>
          {x.status} ·{' '}
          {x.stream.length
            ? `first chunk ${x.stream[0].offset} ms · done ${x.duration} ms · ${x.stream.length - 1} chunks · ${x.bytes} B`
            : `${x.duration} ms · ${x.bytes} B`}
        </code>
      </div>
      <div className="lu-between">
        <Tabs
          label="Exchange"
          panel="exchange"
          items={[...(x.stream.length ? ['Stream'] : []), 'Response', 'Request', 'Headers']}
          active={tab}
          change={set}
        />
        <Copy text={text} label="Copy" />
      </div>
      <div id="exchange" role="tabpanel" aria-label={tab}>
        {tab === 'Stream' ? (
          <>
            <div className="lu-box">
              {x.stream.map(({ offset, line }, i) => {
                if (i >= 6 && i < x.stream.length - 2)
                  return i === 6 ? <small key="more">… {x.stream.length - 8} more</small> : null
                const choice = line === '[DONE]' ? null : JSON.parse(line).choices[0]
                return (
                  // biome-ignore lint/suspicious/noArrayIndexKey: immutable wire order, timestamps may repeat
                  <div className="lu-flex" key={i}>
                    <small>+{offset} ms</small>
                    <code>
                      {choice === null
                        ? '[DONE]'
                        : choice.finish_reason
                          ? 'finish_reason: stop'
                          : JSON.stringify(choice.delta?.content ?? choice.text)}
                    </code>
                  </div>
                )
              })}
            </div>
            <strong>Assembled reply</strong>
            <p>{JSON.parse(x.response).choices[0].message?.content ?? JSON.parse(x.response).choices[0].text}</p>
          </>
        ) : (
          <Json text={text} />
        )}
      </div>
    </section>
  )
}
const newSession = () => `test_${crypto.randomUUID()}`
export function Test({ d, saved, decoys }: { d: Draft; saved: Lure; decoys: Registry['decoys'] }) {
  const [session, reset] = useState(newSession)
  return (
    <div className="lu-rail-body">
      <div className="lu-band">
        <div className="lu-flex">
          <Tag dashed>Test mode</Tag>
          <strong>Sandbox session</strong>
          <code className="lu-grow" title={session}>
            {session.slice(0, 13)}
          </code>
          <button type="button" onClick={() => reset(newSession())}>
            Reset
          </button>
        </div>
        <p>Runs against your current draft. Not recorded.</p>
      </div>
      <Playground key={session} d={d} saved={saved} decoys={decoys} session={session} />
    </div>
  )
}
function Playground({
  d,
  saved,
  decoys,
  session,
}: {
  d: Draft
  saved: Lure
  decoys: Registry['decoys']
  session: string
}) {
  const [exchange, show] = useState<Exchange>()
  const [error, fail] = useState('')
  const [pending, busy] = useState(false)
  const [hand, setHand] = useState<Exchange[]>([])
  const [selected, select] = useState(0)
  const [args, setArgs] = useState<Record<string, string>>({})
  const [text, set] = useState('')
  const [messages, edit] = useState([{ id: session, role: 'user', content: '' }])
  const [stream, toggle] = useState(d.kind === 'openai' && d.config.stream)
  const [operation, choose] = useState<ApiOperation>('chat_completion')
  const completion = operation === 'chat_completion' || operation === 'completion'
  const [history, append] = useState<{ step: string; reply: string; visitor: string; dirty: boolean }[]>([])
  const tools = d.kind === 'mcp' ? d.config.tools.filter((t) => t.advertised) : []
  const index = Math.min(selected, tools.length - 1)
  const tool = tools[index]
  const intro = d.kind === 'http' ? d.config.intro : ''
  const attached =
    d.kind === 'http' || d.kind === 'mcp' ? decoys.find((item) => item.id === d.config.decoyId) : undefined
  const request = (input: unknown, i = 0, operation?: Parameters<typeof sandbox>[0]['data']['operation']) =>
    sandbox({ data: { draft: d, session, index: i, request: JSON.stringify(input), operation } })
  async function run(
    action?: 'handshake' | 'ping' | 'discovery' | 'artifact' | 'manifest' | 'report' | 'listResource' | 'readResource',
  ) {
    busy(true)
    fail('')
    try {
      if (d.kind === 'mcp') {
        if (action === 'ping') show(await request({ jsonrpc: '2.0', id: 4, method: 'ping' }))
        else if (action === 'listResource' || action === 'readResource') {
          if (attached?.kind !== 'resource') return
          show(
            await request(
              action === 'listResource'
                ? { jsonrpc: '2.0', id: 5, method: 'resources/list' }
                : { jsonrpc: '2.0', id: 6, method: 'resources/read', params: { uri: resourceUri(attached.ticket) } },
            ),
          )
        } else if (action === 'handshake') {
          const responses = []
          for (const body of [
            {
              id: 1,
              method: 'initialize',
              params: { protocolVersion: protocol, clientInfo: { name: 'sandbox', version: '1' }, capabilities: {} },
            },
            { method: 'notifications/initialized' },
            { id: 2, method: 'tools/list' },
          ]) {
            responses.push(await request({ jsonrpc: '2.0', ...body }))
          }
          setHand(responses)
          show(responses[2])
        } else {
          const entries = toolParams(tool)
            .filter((p) => args[p.name] !== undefined && args[p.name] !== '')
            .map((p) => {
              const v = args[p.name]
              return [
                p.name,
                p.type === 'number' && Number.isFinite(Number(v)) ? Number(v) : p.type === 'boolean' ? v === 'true' : v,
              ]
            })
          show(
            await request({
              jsonrpc: '2.0',
              id: 3,
              method: 'tools/call',
              params: { name: tool.name, arguments: Object.fromEntries(entries) },
            }),
          )
        }
      } else if (d.kind === 'openai') {
        const model = d.config.model
        const streaming = stream && d.config.stream
        const body =
          operation === 'chat_completion'
            ? { model, messages: messages.map(({ role, content }) => ({ role, content })), stream: streaming }
            : operation === 'completion'
              ? { model, prompt: text, stream: streaming }
              : operation === 'embeddings'
                ? { model, input: text }
                : {}
        show(await request(body, 0, operation))
      } else if (action === 'discovery' || action === 'artifact' || action === 'manifest' || action === 'report')
        show(await request({}, 0, action))
      else if (d.kind === 'a2a') {
        show(
          await request({
            jsonrpc: '2.0',
            id: 1,
            method: 'SendMessage',
            params: {
              message: { messageId: crypto.randomUUID(), contextId: session, role: 'ROLE_USER', parts: [{ text }] },
            },
          }),
        )
      } else {
        const x = await request({ conversation_id: session, message: text }, history.length + Number(!!intro))
        show(x)
        if (x.status === 200 && saved.kind === 'http') {
          const { step, reply } = JSON.parse(x.response)
          const old = step === 'closing' ? saved.config.closing : saved.config.script[history.length]?.question
          append([...history, { visitor: text, step, reply, dirty: reply !== old }])
          set('')
        }
      }
    } catch (e) {
      fail(e instanceof Error ? e.message : 'Test failed. Check the draft.')
    } finally {
      busy(false)
    }
  }
  const started = useRef(false)
  useEffect(() => {
    if (!started.current && d.kind === 'mcp') {
      started.current = true
      void run('handshake')
    }
  })
  return (
    <>
      {d.kind === 'mcp' ? (
        <>
          <div className="lu-between">
            <strong>Handshake</strong>
            <button type="button" disabled={pending} onClick={() => run('ping')}>
              Ping
            </button>
            <button type="button" disabled={pending} onClick={() => run('handshake')}>
              Run again
            </button>
          </div>
          <div className="lu-flex">
            {hand.map((x, i) => (
              <button type="button" className="lu-chip" onClick={() => show(x)} key={x.request}>
                {['initialize', 'initialized', 'tools/list'][i]}{' '}
                <code>
                  {x.status} · {x.duration} ms
                </code>
              </button>
            ))}
          </div>
          {attached?.kind === 'resource' && (
            <div className="lu-flex lu-preview-actions">
              <button type="button" className={secondary} disabled={pending} onClick={() => run('listResource')}>
                List resources
              </button>
              <button type="button" className={secondary} disabled={pending} onClick={() => run('readResource')}>
                Read resource
              </button>
            </div>
          )}
          <h2>Call a tool</h2>
          {tool ? (
            <>
              <Options
                label="Advertised tools"
                items={tools.map((t) => (
                  <span className="lu-between" key={t.name}>
                    <strong>{t.name}</strong>
                    <small>{toolParams(t).filter((p) => p.required).length} required</small>
                  </span>
                ))}
                index={index}
                select={(n) => {
                  select(n)
                  setArgs({})
                }}
              />
              {toolParams(tool).map((p, i) => {
                const id = `${session}-arg-${i}`
                const value = Object.hasOwn(args, p.name) ? args[p.name] : ''
                const change = (v: string) => setArgs({ ...args, [p.name]: v })
                return (
                  <label key={id} htmlFor={id}>
                    <span className="lu-between">
                      {p.name}
                      <small>
                        {p.type} · {p.required ? 'required' : 'optional'}{' '}
                        {p.type === 'string' && `· ${Array.from(value).length} / ${p.limit}`}
                      </small>
                    </span>
                    {p.type === 'boolean' || p.type === 'enum' ? (
                      <Select id={id} value={value} onChange={(e) => change(e.target.value)}>
                        <option value="">—</option>
                        {(p.type === 'boolean' ? ['true', 'false'] : enumValues(p)).map((v) => (
                          <option key={v}>{v}</option>
                        ))}
                      </Select>
                    ) : (
                      <textarea id={id} rows={2} value={value} onChange={(e) => change(e.target.value)} />
                    )}
                  </label>
                )
              })}
              <div className="lu-flex">
                <button type="button" className={primary} disabled={pending} onClick={() => run()}>
                  Call {tool.name}
                </button>
                <small>Omit a required field to see the −32602 error.</small>
              </div>
            </>
          ) : (
            <p>No advertised tools.</p>
          )}
        </>
      ) : d.kind === 'a2a' ? (
        <>
          <button type="button" className={secondary} disabled={pending} onClick={() => run('discovery')}>
            View Agent Card
          </button>
          <small>The sandbox uses sandbox.invalid and A2A-Version: 1.0.</small>
          <label>
            Message
            <textarea rows={3} value={text} onChange={(e) => set(e.target.value)} />
          </label>
          <button type="button" className={primary} disabled={pending || !text.trim()} onClick={() => run()}>
            Send message
          </button>
        </>
      ) : d.kind === 'http' ? (
        <>
          {d.config.discovery && (
            <button type="button" className={secondary} disabled={pending} onClick={() => run('discovery')}>
              View discovery card
            </button>
          )}
          {attached?.kind === 'artifact' && (
            <div className="lu-flex lu-preview-actions">
              <button type="button" className={secondary} disabled={pending} onClick={() => run('artifact')}>
                View configuration
              </button>
              {attached.linked && (
                <>
                  <button type="button" className={secondary} disabled={pending} onClick={() => run('manifest')}>
                    View manifest
                  </button>
                  <button type="button" className={secondary} disabled={pending} onClick={() => run('report')}>
                    View report
                  </button>
                </>
              )}
            </div>
          )}
          {intro && (
            <div>
              <code>Decoy　intro{saved.kind === 'http' && saved.config.intro !== intro ? ' · draft' : ''}</code>
              <p>{intro}</p>
            </div>
          )}
          {history.map((h, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: turns are append-only for this sandbox session
            <div key={i}>
              <div className="lu-visitor">
                <small>You, as the visitor</small>
                <code>{h.visitor}</code>
              </div>
              <code>
                Decoy　{h.step}
                {h.dirty ? ' · draft' : ''}
              </code>
              <p>{h.reply}</p>
            </div>
          ))}
          <div className="lu-flex">
            <textarea
              rows={2}
              placeholder="Reply as the visitor"
              aria-label="Reply as the visitor"
              value={text}
              disabled={pending}
              onChange={(e) => set(e.target.value)}
            />
            <button type="button" className={primary} disabled={pending} onClick={() => run()}>
              Send
            </button>
          </div>
        </>
      ) : (
        <>
          <label>
            Operation
            <Select
              value={operation}
              disabled={pending}
              onChange={(e) => {
                choose(e.target.value as ApiOperation)
                show(undefined)
              }}
            >
              {Object.entries(apiOperations).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </Select>
          </label>
          {(operation === 'completion' || operation === 'embeddings') && (
            <label>
              {operation === 'completion' ? 'Prompt' : 'Input'}
              <textarea rows={3} value={text} onChange={(e) => set(e.target.value)} />
            </label>
          )}
          {operation === 'chat_completion' &&
            messages.map((m, i) => {
              const update = (patch: Partial<typeof m>) =>
                edit(messages.map((v, j) => (i === j ? { ...m, ...patch } : v)))
              return (
                <div key={m.id} className="lu-message">
                  <Select aria-label="Role" value={m.role} onChange={(e) => update({ role: e.target.value })}>
                    {['user', 'system', 'assistant'].map((r) => (
                      <option key={r}>{r}</option>
                    ))}
                  </Select>
                  <textarea
                    rows={3}
                    aria-label="Message"
                    value={m.content}
                    onChange={(e) => update({ content: e.target.value })}
                  />
                  <button
                    type="button"
                    aria-label="Remove message"
                    onClick={() => edit(messages.filter((_, j) => j !== i))}
                  >
                    ×
                  </button>
                </div>
              )
            })}
          <div className="lu-flex">
            {operation === 'chat_completion' && (
              <button
                type="button"
                onClick={() => edit([...messages, { id: crypto.randomUUID(), role: 'user', content: '' }])}
              >
                ＋ Add message
              </button>
            )}
            <span className="lu-grow" />
            {completion && d.config.stream && (
              <label>
                <Checkbox checked={stream} onChange={() => toggle(!stream)} /> stream
              </label>
            )}
            <button type="button" className={primary} disabled={pending} onClick={() => run()}>
              Send
            </button>
          </div>
        </>
      )}
      {pending && <small role="status">Running draft…</small>}
      {error && <p role="alert">{error}</p>}
      {exchange && <Inspector key={exchange.request + exchange.duration} x={exchange} />}
    </>
  )
}
