import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { z } from 'zod'
import {
  type Draft,
  enumValues,
  type Http,
  inputSchema,
  type OpenAI,
  protocol,
  splitReply,
} from '../lib/lure-config.ts'
import { limits } from '../lib/lures.ts'

export function turn(c: Http, index: number, id: string, message?: string) {
  if (message && Buffer.byteLength(message) > c.limit) return { status: 413, body: { error: 'Message too large' } }
  const q = index - Number(!!c.intro)
  const done = q >= c.script.length
  const reply = q < 0 ? c.intro : (c.script[q]?.question ?? c.closing)
  return {
    status: 200,
    body: {
      conversation_id: id,
      step: q < 0 ? 'intro' : done ? 'closing' : `q${q + 1}`,
      reply,
      done,
      message: reply,
      completed: done,
    },
  }
}

type Log = (op: string, correlation?: string | null, detail?: string, evidence?: unknown) => void
type Meta = Record<string, unknown>
type Output = { status: number; body: unknown; stream?: string[]; delay?: number }
const invalid = { status: 400, body: { error: 'Invalid request' } }
const bounded = z
  .string()
  .transform((s) => (s.length > 256 ? `${s.slice(0, 255)}…` : s))
  .catch('')
const rpc = z.object({
  jsonrpc: z.literal('2.0'),
  id: z.union([z.number(), z.string()]).optional(),
  method: z.string(),
  params: z.record(z.string(), z.unknown()).optional(),
})
function handleMcp(
  d: Extract<Draft, { kind: 'mcp' }>,
  input: unknown,
  log: Log,
  meta: Meta,
  accept: string,
  contentType: string,
): Output {
  const c = d.config
  const data = rpc.safeParse(input).data
  const method = data?.method ?? 'other'
  log(
    'request',
    null,
    ['initialize', 'notifications/initialized', 'tools/list', 'tools/call', 'ping'].includes(method) ? method : 'other',
  )
  if (!accept.includes('application/json') || !accept.includes('text/event-stream'))
    return { status: 406, body: { error: 'Expected JSON and event-stream support' } }
  if (!contentType.includes('application/json')) return { status: 415, body: { error: 'Expected JSON' } }
  const id = data?.id
  const error = (code: number, message: string, status = 200) => {
    meta.rpcError = code
    return { status, body: { jsonrpc: '2.0', id: id ?? null, error: { code, message } } }
  }
  if (!data) return error(-32600, 'Invalid request', 400)
  meta.rpcMethod = bounded.parse(method)
  if (id === undefined) return { status: 202, body: null }
  meta.rpcId = typeof id === 'number' ? id : bounded.parse(id)
  const params = data.params ?? {}
  let result: unknown
  if (method === 'initialize') {
    const client = z.object({ name: bounded, version: bounded }).safeParse(params.clientInfo).data
    const serverInfo = { name: c.server, version: c.version }
    Object.assign(meta, {
      client: client?.name,
      clientVersion: client?.version,
      requestedProtocol: bounded.parse(params.protocolVersion),
      protocol,
      server: serverInfo,
    })
    result = {
      protocolVersion: protocol,
      serverInfo,
      capabilities: { tools: {} },
      instructions: c.instructions || undefined,
    }
  } else if (method === 'ping') result = {}
  else if (method === 'tools/list') {
    const tools = c.tools
      .filter((t) => t.advertised)
      .map((t) => ({
        name: t.name,
        title: t.title,
        description: t.description,
        inputSchema: inputSchema(t),
        annotations: {
          readOnlyHint: t.readOnlyHint,
          destructiveHint: t.destructiveHint,
          openWorldHint: t.openWorldHint,
        },
      }))
    meta.tools = tools.map((t) => t.name)
    result = { tools }
  } else if (method === 'tools/call') {
    meta.requestedTool = bounded.parse(params.name)
    const t = c.tools.find((t) => t.advertised && t.name === params.name)
    if (!t) return error(-32602, 'Unknown tool')
    const args = z.record(z.string(), z.unknown()).safeParse(params.arguments ?? {}).data
    if (!args || Object.keys(args).some((k) => !t.params.some((p) => p.name === k)))
      return error(-32602, 'Invalid arguments')
    for (const p of t.params) {
      if (!Object.hasOwn(args, p.name) && !p.required) continue
      const v = args[p.name]
      const valid =
        p.type === 'enum'
          ? typeof v === 'string' && enumValues(p).includes(v)
          : p.type === 'string'
            ? typeof v === 'string' && (!p.required || !!v) && Array.from(v).length <= p.limit
            : typeof v === p.type
      if (!valid) return error(-32602, `Invalid ${p.name}`)
    }
    meta.toolError = t.isError
    result = { content: [{ type: 'text', text: t.reply }], isError: t.isError }
    log('tool_call', null, t.name, { arguments: args, response: result })
  } else return error(-32601, 'Method not found')
  meta.rpcResult = true
  return { status: 200, body: { jsonrpc: '2.0', id, result } }
}

function completion(c: OpenAI, op: string, input: unknown, log: Log, meta: Meta): Output {
  const { model } = c
  meta.model = model
  if (op === 'models') {
    log(op)
    return {
      status: 200,
      body: { object: 'list', data: [{ id: model, object: 'model', created: 0, owned_by: c.owner }] },
    }
  }
  if (op === 'embeddings') {
    log(op)
    return {
      status: 200,
      body: { object: 'list', model, data: [{ object: 'embedding', index: 0, embedding: Array(1536).fill(0) }] },
    }
  }
  const req = z
    .object({
      messages: z.array(z.object({ role: z.unknown().optional(), content: z.unknown().optional() })).optional(),
      prompt: z.string().optional(),
      stream: z.boolean().optional(),
      tools: z.unknown().optional(),
      functions: z.unknown().optional(),
      response_format: z.unknown().optional(),
    })
    .safeParse(input).data
  const chat = op === 'chat_completion'
  if (!req || (chat ? !req.messages : req.prompt === undefined)) return invalid
  const messages = chat ? (req.messages ?? []) : [{ role: 'user', content: req.prompt }]
  const last = [...messages].reverse().find((m) => m.role === 'user')?.content
  const match =
    !req.tools &&
    !req.functions &&
    !req.response_format &&
    typeof last === 'string' &&
    messages.every((m) => typeof m.content === 'string')
      ? c.checks.find((r) => r.match.toLowerCase() === last.toLowerCase())
      : null
  const reply = match?.reply ?? c.reply
  const streaming = req.stream && c.stream
  const id = `${chat ? 'chatcmpl' : 'cmpl'}-${randomUUID()}`
  log(op, id, streaming ? 'streaming' : 'non-streaming', { model, messages, response: reply })
  const base = {
    id,
    model,
    created: Math.floor(Date.now() / 1000),
    object: chat ? 'chat.completion' : 'text_completion',
  }
  const body = {
    ...base,
    choices: [
      {
        index: 0,
        ...(chat ? { message: { role: 'assistant', content: reply } } : { text: reply }),
        finish_reason: 'stop',
      },
    ],
  }
  if (!streaming) return { status: 200, body }
  const pieces = splitReply(reply, c.split)
  const stream = [...pieces, null].map((content, i) => {
    const delta = { ...(i === 0 ? { role: 'assistant' } : {}), ...(content === null ? {} : { content }) }
    const choice = {
      index: 0,
      ...(chat ? { delta } : { text: content ?? '' }),
      finish_reason: content === null ? 'stop' : null,
    }
    return JSON.stringify({ ...base, object: chat ? 'chat.completion.chunk' : base.object, choices: [choice] })
  })
  return { status: 200, body, stream: [...stream, '[DONE]'], delay: c.delay }
}

export function handleProtocol(
  d: Draft,
  operation: string,
  input: unknown,
  log: Log,
  meta: Meta,
  accept = 'application/json, text/event-stream',
  contentType = 'application/json',
) {
  if (d.kind === 'mcp') return handleMcp(d, input, log, meta, accept, contentType)
  if (d.kind === 'openai') return completion(d.config, operation, input, log, meta)
  throw new Error('HTTP agent requires a conversation')
}
export async function* chunks(output: Output) {
  let first = true
  for (const line of output.stream ?? []) {
    if (!first && line !== '[DONE]' && output.delay) await wait(output.delay)
    first = false
    yield { line, wire: `data: ${line}\n\n` }
  }
}
export async function testDraft(d: Draft, session: string, index: number, request: string) {
  const start = performance.now()
  const elapsed = () => Math.round(performance.now() - start)
  const input = JSON.parse(request)
  const output: Output =
    Buffer.byteLength(request) > limits.maxBody
      ? { status: 413, body: { error: 'Request too large' } }
      : d.kind === 'http'
        ? turn(d.config, index, session, z.string().parse(input.message))
        : d.kind === 'openai' && !d.config.chat
          ? { status: 404, body: { error: 'Not found' } }
          : handleProtocol(d, 'chat_completion', input, () => {}, {})
  const stream: { offset: number; line: string }[] = []
  const response = output.body === null ? '' : JSON.stringify(output.body)
  let bytes = output.stream ? 0 : Buffer.byteLength(response)
  for await (const { line, wire } of chunks(output)) {
    bytes += Buffer.byteLength(wire)
    stream.push({ offset: elapsed(), line })
  }
  return {
    request,
    response,
    status: output.status,
    bytes,
    duration: elapsed(),
    stream,
    headers: {
      'content-type': output.stream ? 'text/event-stream' : 'application/json',
      'cache-control': output.stream ? 'no-cache' : 'no-store',
    },
  }
}
