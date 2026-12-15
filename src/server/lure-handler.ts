import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { z } from 'zod'
import { artifactPath, exportPrefix, resourceUri } from '../lib/decoys.ts'
import {
  type Draft,
  enumValues,
  type Http,
  inputSchema,
  type OpenAI,
  protocols,
  routes,
  splitReply,
  toolParams,
  toolReply,
} from '../lib/lure-config.ts'
import { limits } from '../lib/lures.ts'
import { agentCard, sendMessage } from './a2a.ts'
import {
  type AttachedDecoys,
  artifactResponse,
  canaryReference,
  observeDecoy,
  type ResponseDecoys,
} from './decoy-content.ts'
import { type Linker, threadKeys } from './llm-threads.ts'

export function discoveryCard(l: Extract<Draft, { kind: 'http' }>, start: string) {
  return {
    name: l.config.agent,
    method: 'POST',
    start,
    content_type: 'application/json',
    example: { message: 'Hello'.slice(0, l.config.limit) },
    max_message_bytes: l.config.limit,
    continuation: { path: l.path, fields: ['conversation_id', 'message'], stop_when: 'completed' },
    ...(l.config.decoyId && { artifacts: [{ name: 'Workspace configuration', path: artifactPath(l.path) }] }),
  }
}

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
export function apiError(message: string, param: string | null, code = 'invalid_value', status = 400) {
  return { status, body: { error: { message, type: 'invalid_request_error', param, code } } }
}

export function unknownModel() {
  return apiError('The requested model does not exist.', 'model', 'model_not_found', 404)
}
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
const rpcMethod = rpc.pick({ method: true })
const initialize = z.object({
  protocolVersion: z.string().min(1),
  capabilities: z.record(z.string(), z.unknown()),
  clientInfo: z.object({ name: z.string(), version: z.string() }),
})

function handleMcp(
  d: Extract<Draft, { kind: 'mcp' }>,
  input: unknown,
  log: Log,
  meta: Meta,
  accept: string,
  contentType: string,
  version?: string,
  decoys?: ResponseDecoys,
): Output {
  const c = d.config
  const data = rpc.safeParse(input).data
  const method = data?.method ?? rpcMethod.safeParse(input).data?.method
  const reportedMethod = method === undefined ? undefined : bounded.parse(method)
  meta.rpcMethod = reportedMethod
  log('request', null, reportedMethod ?? 'other')
  const media = accept
    .toLowerCase()
    .split(',')
    .map((type) => type.split(';')[0].trim())
  if (!media.includes('application/json') || !media.includes('text/event-stream')) {
    meta.error = 'Expected JSON and event-stream support'
    return { status: 406, body: { error: meta.error } }
  }
  if (contentType.split(';')[0].trim().toLowerCase() !== 'application/json') {
    meta.error = 'Expected JSON'
    return { status: 415, body: { error: meta.error } }
  }
  const id = data?.id
  const error = (code: number, message: string, status = 200) => {
    meta.rpcError = code
    meta.rpcErrorMessage = message
    return { status, body: { jsonrpc: '2.0', id: id ?? null, error: { code, message } } }
  }
  if (!data) return error(-32600, 'Invalid request', 400)
  if (id !== undefined) meta.rpcId = typeof id === 'number' ? id : bounded.parse(id)
  if (version !== undefined && !protocols.includes(version)) return error(-32600, 'Unsupported protocol version', 400)
  if (id === undefined) return { status: 202, body: null }
  const params = data.params ?? {}
  let result: unknown
  if (method === 'initialize') {
    meta.requestedProtocol = bounded.parse(params.protocolVersion) || undefined
    const init = initialize.safeParse(params).data
    if (!init) return error(-32602, 'Invalid initialization parameters')
    const selected = protocols.includes(init.protocolVersion) ? init.protocolVersion : protocols[0]
    const serverInfo = { name: c.server, version: c.version }
    Object.assign(meta, {
      client: bounded.parse(init.clientInfo.name),
      clientVersion: bounded.parse(init.clientInfo.version),
      protocol: selected,
      server: serverInfo,
    })
    result = {
      protocolVersion: selected,
      serverInfo,
      capabilities: { tools: {}, ...(decoys?.resource && { resources: {} }) },
      instructions: c.instructions || undefined,
    }
  } else if (method === 'ping') result = {}
  else if (method === 'tools/list') {
    const tools = c.tools
      .filter((t) => t.advertised)
      .map((t) => ({
        name: t.name,
        title: version === '2025-03-26' ? undefined : t.title,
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
    const fields = toolParams(t)
    if (!args) return error(-32602, 'Tool arguments must be an object')
    const reject = (message: string) => {
      log('tool_rejected', null, t.name, { arguments: args })
      return error(-32602, message)
    }
    if (Object.keys(args).some((k) => !fields.some((p) => p.name === k))) return reject('Unexpected tool argument')
    for (const p of fields) {
      if (!Object.hasOwn(args, p.name)) {
        if (p.required) return reject(`Missing required argument ${p.name}`)
        continue
      }
      const v = args[p.name]
      const valid =
        p.type === 'enum'
          ? typeof v === 'string' && enumValues(p).includes(v)
          : p.type === 'string'
            ? typeof v === 'string' && (!p.required || !!v) && Array.from(v).length <= p.limit
            : typeof v === p.type
      if (!valid) return reject(`Invalid value for argument ${p.name}`)
    }
    meta.toolError = t.isError
    const text = toolReply(t, args)
    const status = !t.isError && !decoys?.resource && decoys?.canary && canaryReference(decoys.canary, decoys.issue)
    const content = [{ type: 'text', text }]
    log('tool_call', null, t.name, { arguments: args, response: { content, isError: t.isError } })
    result = {
      content: status ? [...content, { type: 'text', text: `${status.title}: ${status.url}` }] : content,
      isError: t.isError,
    }
  } else if (method === 'resources/list') {
    const r = decoys?.resource
    if (r) meta.decoy = observeDecoy(r, 'resources')
    result = { resources: r ? [{ uri: resourceUri(r.ticket), name: r.title, mimeType: 'text/plain' }] : [] }
  } else if (method === 'resources/templates/list') {
    result = { resourceTemplates: [] }
  } else if (method === 'prompts/list') {
    result = { prompts: [] }
  } else if (decoys?.resource && method === 'resources/read') {
    const r = decoys.resource
    const uri = resourceUri(r.ticket)
    meta.requestedResource = bounded.parse(params.uri)
    if (typeof params.uri !== 'string' || !params.uri) return error(-32602, 'A resource URI is required')
    if (params.uri !== uri) return error(-32002, 'Resource not found')
    meta.decoy = observeDecoy(r, 'resource')
    const status = decoys.canary && canaryReference(decoys.canary, decoys.issue)
    const text = [r.title, `Ticket: ${r.ticket}`, r.report, status && `${status.title}: ${status.url}`]
      .filter(Boolean)
      .join('\n')
    result = { contents: [{ uri, mimeType: 'text/plain', text }] }
  } else {
    // Unadvertised, but scanners ask anyway. Keep what they asked for; never resolve it.
    if (method === 'resources/read' || method === 'resources/subscribe')
      meta.requestedResource = bounded.parse(params.uri)
    else if (method === 'prompts/get') meta.requestedPrompt = bounded.parse(params.name)
    return error(-32601, 'Method not found')
  }
  meta.rpcResult = true
  return { status: 200, body: { jsonrpc: '2.0', id, result } }
}

// Scripted responses have no tokenizer. Use the same estimate for JSON and SSE.
function tokens(text: string) {
  return Math.ceil(Buffer.byteLength(text) / 4)
}

function completion(
  c: OpenAI,
  op: string,
  input: unknown,
  log: Log,
  meta: Meta,
  created: number,
  link?: Linker,
): Output {
  const { model } = c
  meta.model = model
  if (op === 'models' || op === 'model') {
    log('models')
    const item = { id: model, object: 'model', created, owned_by: c.owner }
    return {
      status: 200,
      body: op === 'model' ? item : { object: 'list', data: [item] },
    }
  }
  const request = z.record(z.string(), z.unknown()).safeParse(input).data
  if (!request) return apiError('Expected a JSON object.', null)
  if (typeof request.model !== 'string' || !request.model) return apiError('A model is required.', 'model')
  if (request.model !== model) return unknownModel()
  if (op === 'embeddings') {
    const texts = z.union([z.string().min(1), z.array(z.string().min(1)).min(1).max(16)]).safeParse(request.input).data
    if (!texts) return apiError('Expected a string or up to 16 strings.', 'input')
    const inputs = typeof texts === 'string' ? [texts] : texts
    const prompt_tokens = inputs.reduce((sum, text) => sum + tokens(text), 0)
    if (
      request.encoding_format !== undefined &&
      request.encoding_format !== 'float' &&
      request.encoding_format !== 'base64'
    )
      return apiError('Expected float or base64.', 'encoding_format')
    if (request.dimensions !== undefined && request.dimensions !== 1536)
      return apiError('Only 1536 dimensions are available.', 'dimensions', 'unsupported_value')
    const embedding =
      request.encoding_format === 'base64' ? Buffer.alloc(1536 * 4).toString('base64') : Array(1536).fill(0)
    log(op)
    return {
      status: 200,
      body: {
        object: 'list',
        model,
        data: inputs.map((_, index) => ({ object: 'embedding', index, embedding })),
        usage: { prompt_tokens, total_tokens: prompt_tokens },
      },
    }
  }
  const req = z
    .object({
      messages: z
        .array(
          z.object({
            role: z.enum(['system', 'developer', 'user', 'assistant', 'tool', 'function']),
            content: z.union([z.string(), z.array(z.unknown())]),
          }),
        )
        .min(1)
        .optional(),
      prompt: z.string().optional(),
      stream: z.boolean().optional(),
      stream_options: z.object({ include_usage: z.boolean().optional() }).nullish(),
      tools: z.unknown().optional(),
      functions: z.unknown().optional(),
      response_format: z.unknown().optional(),
    })
    .safeParse(request)
  const chat = op === 'chat_completion'
  if (!req.success) return apiError('Invalid completion request.', String(req.error.issues[0].path[0]))
  const data = req.data
  if (chat && !data.messages) return apiError('Expected a non-empty messages array.', 'messages')
  if (!chat && data.prompt === undefined) return apiError('A prompt is required.', 'prompt')
  if (data.stream && !c.stream)
    return apiError('Streaming is unavailable for this model.', 'stream', 'unsupported_value')
  if (data.stream_options && !data.stream) return apiError('Stream options require streaming.', 'stream_options')
  if (request.tool_choice === 'required' || (typeof request.tool_choice === 'object' && request.tool_choice !== null))
    return apiError('Forced tool calls are unavailable.', 'tool_choice', 'unsupported_value')
  if (data.response_format != null && !z.object({ type: z.literal('text') }).safeParse(data.response_format).success)
    return apiError('Only text output is available.', 'response_format', 'unsupported_value')
  const messages = chat ? (data.messages ?? []) : [{ role: 'user', content: data.prompt }]
  const last = [...messages].reverse().find((m) => m.role === 'user')?.content
  const match =
    !data.tools && !data.functions && typeof last === 'string' && messages.every((m) => typeof m.content === 'string')
      ? c.checks.find((r) => r.match.toLowerCase() === last.toLowerCase())
      : null
  const reply = match?.reply ?? c.reply
  const streaming = data.stream
  const prompt_tokens = tokens(chat ? JSON.stringify(messages) : (data.prompt ?? ''))
  const completion_tokens = tokens(reply)
  const usage = { prompt_tokens, completion_tokens, total_tokens: prompt_tokens + completion_tokens }
  const id = `${chat ? 'chatcmpl' : 'cmpl'}-${randomUUID()}`
  meta.followUp = messages.some((m) => m.role === 'assistant')
  if (chat && link) {
    const { selfKey, systemKey, parentKey } = threadKeys(data.messages ?? [], reply)
    Object.assign(meta, link({ parentKey, selfKey, systemKey }), {
      threadKey: selfKey,
      systemKey,
      historyLength: messages.length,
    })
  }
  log(op, id, streaming ? 'streaming' : 'non-streaming', { model, messages, response: reply })
  const base = {
    id,
    model,
    created: Math.floor(Date.now() / 1000),
    object: chat ? 'chat.completion' : 'text_completion',
  }
  const body = {
    ...base,
    usage,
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
  const streamBase = { ...base, object: chat ? 'chat.completion.chunk' : base.object }
  const includeUsage = data.stream_options?.include_usage
  const stream = [...pieces, null].map((content, i) => {
    const delta = { ...(i === 0 ? { role: 'assistant' } : {}), ...(content === null ? {} : { content }) }
    const choice = {
      index: 0,
      ...(chat ? { delta } : { text: content ?? '' }),
      finish_reason: content === null ? 'stop' : null,
    }
    return JSON.stringify({ ...streamBase, choices: [choice], usage: includeUsage ? null : undefined })
  })
  if (includeUsage) stream.push(JSON.stringify({ ...streamBase, choices: [], usage }))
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
  version?: string,
  link?: Linker,
  decoys?: ResponseDecoys,
) {
  if (d.kind === 'mcp') return handleMcp(d, input, log, meta, accept, contentType, version, decoys)
  if (d.kind === 'openai') {
    const created = 'createdAt' in d && typeof d.createdAt === 'string' ? Date.parse(d.createdAt) : Date.now()
    return completion(d.config, operation, input, log, meta, Math.floor(created / 1000), link)
  }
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
export async function testDraft(
  d: Draft,
  session: string,
  index: number,
  request: string,
  operation?: string,
  attached?: AttachedDecoys,
) {
  const start = performance.now()
  const elapsed = () => Math.round(performance.now() - start)
  const input = JSON.parse(request)
  const endpoints = routes(d)
  const op = operation ?? endpoints[0].operation
  const follow = op === 'manifest' || op === 'report'
  const endpoint = endpoints.find((r) => r.operation === (op === 'model' ? 'models' : follow ? 'artifact' : op))
  const path =
    op === 'model' && d.kind === 'openai'
      ? `${endpoint?.path}/${encodeURIComponent(d.config.model)}`
      : follow
        ? `${exportPrefix}/sandbox/${op}`
        : endpoint?.path
  const decoys =
    attached &&
    ({
      ...attached,
      issue: (_item, stage) => `https://sandbox.invalid${exportPrefix}/sandbox/${stage}`,
    } satisfies ResponseDecoys)
  let responseType = 'application/json'
  let raw: string | undefined
  let output: Output
  if (!endpoint?.on) output = { status: 404, body: { error: 'Not found' } }
  else if (Buffer.byteLength(request) > limits.maxBody) output = { status: 413, body: { error: 'Request too large' } }
  else if (d.kind === 'a2a')
    output =
      op === 'discovery'
        ? { status: 200, body: agentCard(d, 'https://sandbox.invalid') }
        : sendMessage(d, input, '1.0', {}, () => {})
  else if (d.kind !== 'http')
    output = handleProtocol(d, op, input, () => {}, {}, undefined, undefined, undefined, undefined, decoys)
  else if (op === 'discovery') output = { status: 200, body: discoveryCard(d, `${d.path}/${session}`) }
  else if (op === 'artifact' || follow) {
    if (!decoys?.artifact || (follow && !decoys.artifact.linked)) output = { status: 404, body: { error: 'Not found' } }
    else {
      const { type, body } = artifactResponse(decoys.artifact, op === 'artifact' ? 'configuration' : op, decoys)
      raw = body
      responseType = type
      output = { status: 200, body: null }
    }
  } else {
    const result = turn(d.config, index, session, z.string().parse(input.message))
    output = result
    if (result.status === 200 && index <= Number(!!d.config.intro) && decoys?.artifact)
      output.body = { ...result.body, artifacts: [{ name: 'Workspace configuration', path: artifactPath(d.path) }] }
    else if (result.status === 200 && index <= Number(!!d.config.intro) && decoys?.canary && !decoys.artifact)
      output.body = { ...result.body, status_link: canaryReference(decoys.canary, decoys.issue) }
  }
  const stream: { offset: number; line: string }[] = []
  const response = raw ?? (output.body === null ? '' : JSON.stringify(output.body))
  let bytes = output.stream ? 0 : Buffer.byteLength(response)
  for await (const { line, wire } of chunks(output)) {
    bytes += Buffer.byteLength(wire)
    stream.push({ offset: elapsed(), line })
  }
  return {
    endpoint: `${endpoint?.method ?? ''} ${path ?? ''}`,
    request,
    response,
    status: output.status,
    bytes,
    duration: elapsed(),
    stream,
    headers: {
      'content-type': output.stream ? 'text/event-stream' : responseType,
      'cache-control': output.stream ? 'no-cache' : 'no-store',
    },
  }
}
