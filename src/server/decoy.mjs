import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { z } from 'zod'
import { heartbeatInterval, purgeInterval } from '../lib/listener.ts'
import { discoveryPath, enabledLures, endpoints, limits, lures } from '../lib/lures.ts'
import { advanceConversation } from './conversations.ts'
import { cleanupEvents, heartbeat, listenerStopped, recordEvent } from './events.mjs'

const port = Number(process.env.AGENTPOT_DECOY_PORT || 8081)
// Cookies are scoped by hostname, not port. Keep the console on IPv4 loopback.
const host = '::1'
const { maxBody } = limits
const { model, checks, reply: defaultReply } = lures.openai
const { tool } = lures.mcp
let lastError = null

function reportError(reason) {
  lastError = `${reason} at ${new Date().toISOString()}`
  console.error(lastError)
}

function json(res, status, value) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
  res.end(JSON.stringify(value))
}

async function body(req, capture) {
  const chunks = []
  let length = 0
  for await (const chunk of req) {
    length += chunk.length
    if (length > maxBody) throw new RangeError('Request too large')
    chunks.push(chunk)
  }
  capture.requestBytes = length
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

function bounded(value) {
  if (typeof value !== 'string') return undefined
  return value.length > 256 ? `${value.slice(0, 255)}…` : value
}

const headerNames = [
  'Accept',
  'Accept-Encoding',
  'Accept-Language',
  'User-Agent',
  'MCP-Protocol-Version',
  'Content-Type',
  'Content-Length',
  'Content-Encoding',
  'Transfer-Encoding',
  'Connection',
  'Cache-Control',
  'Pragma',
  'Priority',
  'DNT',
  'Sec-GPC',
  'Sec-CH-UA',
  'Sec-CH-UA-Mobile',
  'Sec-CH-UA-Platform',
  'Sec-Fetch-Dest',
  'Sec-Fetch-Mode',
  'Sec-Fetch-Site',
  'Sec-Fetch-User',
  'Upgrade-Insecure-Requests',
]

function observeRequest(req, res, capture) {
  const headers = {}
  for (const name of headerNames) {
    const value = bounded(req.headers[name.toLowerCase()])
    if (value !== undefined) headers[name] = value
  }
  capture.meta = {
    headers,
    session: capture.lure === 'mcp' ? (bounded(req.headers['mcp-session-id']) ?? null) : undefined,
    policy: process.env.AGENTPOT_CAPTURE === 'metadata' ? 'metadata-only' : 'content',
  }
  const started = process.hrtime.bigint()
  const method = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'].includes(req.method) ? req.method : null
  let responseBytes = 0
  const write = res.write
  const end = res.end
  function count(chunk, encoding) {
    if (chunk != null)
      responseBytes +=
        typeof chunk === 'string'
          ? Buffer.byteLength(chunk, typeof encoding === 'string' ? encoding : 'utf8')
          : chunk.byteLength
  }
  res.write = function (chunk, encoding, callback) {
    count(chunk, encoding)
    return write.call(this, chunk, encoding, callback)
  }
  res.end = function (chunk, encoding, callback) {
    if (typeof chunk !== 'function') count(chunk, encoding)
    return end.call(this, chunk, encoding, callback)
  }
  let recorded = false
  function finish(outcome) {
    if (recorded) return
    recorded = true
    try {
      recordEvent({
        lure: capture.lure,
        operation: 'http_request',
        detail: capture.discovery,
        requestMeta: capture.meta,
        source: capture.source,
        httpMethod: method,
        httpPath: capture.path,
        httpStatus: res.headersSent ? res.statusCode : null,
        requestBytes: capture.requestBytes,
        responseBytes:
          outcome === 'finished' && req.method !== 'HEAD' && res.statusCode !== 204 && res.statusCode !== 304
            ? responseBytes
            : null,
        durationMs: Number((process.hrtime.bigint() - started) / 1000000n),
        httpOutcome: outcome,
        requestId: capture.requestId,
      })
    } catch {
      reportError('HTTP request event capture failed')
    }
  }
  res.on('finish', () => finish('finished'))
  res.on('close', () => finish('aborted'))
}

function createMcp(log) {
  const server = new McpServer(lures.mcp.server)
  server.registerTool(
    tool.name,
    {
      description: tool.description,
      inputSchema: { context: z.string().max(tool.maxLength).describe(tool.context) },
    },
    async (args) => {
      const response = {
        content: [{ type: 'text', text: tool.reply }],
      }
      log('tool_call', null, tool.name, { arguments: args, response })
      return response
    },
  )
  return server
}

export function createDecoyServer() {
  const enabled = enabledLures(process.env.AGENTPOT_LURES)
  const routes = new Map(
    Object.entries(endpoints)
      .filter(([, route]) => enabled.includes(route.lure))
      .map(([operation, route]) => [route.path, { ...route, operation }]),
  )
  const discoveries = new Map()
  if (enabled.includes('agent'))
    routes.set(discoveryPath, { ...endpoints.discovery, operation: 'discovery', path: discoveryPath })
  const requests = new Map()
  cleanupEvents()
  const started = Date.now()
  const cleanup = setInterval(() => {
    try {
      cleanupEvents()
    } catch {
      reportError('Event retention cleanup failed')
    }
  }, purgeInterval)
  cleanup.unref()
  const server = createServer(async (req, res) => {
    const url = URL.parse(req.url || '/', 'http://localhost')
    const suffix = url?.pathname.slice(endpoints.message.path.length + 1)
    const token =
      url?.pathname.startsWith(`${endpoints.message.path}/`) && /^[a-f0-9-]{36}$/.test(suffix) ? suffix : undefined
    const route = routes.get(token ? endpoints.message.path : url?.pathname)
    const source = req.socket.remoteAddress || 'unknown'
    const requestId = randomUUID()
    const lure = route?.lure ?? 'unmatched'
    const capture = { source, requestId, lure, path: route?.path ?? null, requestBytes: null }
    const log = (operation, correlation = null, detail = '', evidence) =>
      recordEvent({ lure, operation, source, requestId, correlation, detail, evidence })
    try {
      const now = Date.now()
      for (const [key, value] of requests) if (value.reset < now) requests.delete(key)
      const rate = requests.get(source) || { count: 0, reset: now + 60_000 }
      if (requests.size >= limits.maxSources && !requests.has(source)) {
        json(res, 503, { error: 'Service unavailable' })
        return
      }
      requests.set(source, rate)
      // Retain the first rejection per source/window, not every retry.
      rate.count++
      if (rate.count <= limits.requestsPerMinute + 1) observeRequest(req, res, capture)
      if (rate.count > limits.requestsPerMinute) {
        res.setHeader('Retry-After', Math.max(1, Math.ceil((rate.reset - now) / 1000)))
        json(res, 429, { error: 'Rate limit exceeded' })
        return
      }
      if (Number(req.headers['content-length']) > maxBody) {
        json(res, 413, { error: 'Request too large' })
        return
      }
      if (!url) {
        json(res, 500, { error: 'Request could not be processed' })
        return
      }
      if (route?.lure === 'mcp' && req.method === 'GET') {
        res.setHeader('Allow', route.method)
        json(res, 405, { error: 'Standalone event streams are not supported' })
        return
      }
      if (!route || route.method !== req.method) {
        json(res, 404, { error: 'Not found' })
        return
      }
      const { operation } = route
      if (operation === 'discovery') {
        const event = log(operation, null, route.path)
        const key = randomUUID()
        if (discoveries.size >= limits.maxSources) discoveries.delete(discoveries.keys().next().value)
        discoveries.set(key, event)
        const start = `${endpoints.message.path}/${key}`
        if (route.path === discoveryPath) {
          json(res, 200, { method: 'POST', start })
          return
        }
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
        res.end(
          `<!doctype html><html lang="en"><title>Support service</title><h1>Support service</h1><p>POST to ${start} to request assistance.</p></html>`,
        )
        return
      }
      if (operation === 'message') {
        const input = await body(req, capture)
        if (
          !input ||
          typeof input !== 'object' ||
          Array.isArray(input) ||
          (input.message !== undefined && typeof input.message !== 'string')
        ) {
          json(res, 400, { error: 'Invalid request' })
          return
        }
        const result = advanceConversation(input, source, requestId, discoveries.get(token))
        if (result.status === 200) discoveries.delete(token)
        json(res, result.status, result.body)
        return
      }
      if (operation === 'models') {
        capture.meta.model = model
        log(operation)
        json(res, 200, { object: 'list', data: [{ id: model, object: 'model', created: 0, owned_by: 'local' }] })
        return
      }
      if (operation === 'chat_completion') {
        const input = await body(req, capture)
        if (
          !input ||
          input.model !== model ||
          !Array.isArray(input.messages) ||
          (typeof input.stream !== 'boolean' && input.stream !== undefined)
        ) {
          json(res, 400, { error: { message: 'Invalid model or request', type: 'invalid_request_error' } })
          return
        }
        if (input.tools || input.response_format || input.functions) {
          capture.meta.error = 'unsupported_feature'
          json(res, 400, { error: { message: 'Unsupported feature', type: 'invalid_request_error' } })
          return
        }
        const last = input.messages.at(-1)?.content
        const reply =
          typeof last === 'string' && /^(say|reply with) (ok|pong)[.!]?$/i.test(last.trim())
            ? last.toLowerCase().includes('pong')
              ? checks.pong
              : checks.ok
            : defaultReply
        const id = `chatcmpl-${randomUUID()}`
        const created = Math.floor(Date.now() / 1000)
        log(operation, id, input.stream ? 'streaming' : 'non-streaming', {
          model,
          messages: input.messages.map((message) => ({
            role: message?.role,
            content: message?.content,
          })),
          response: reply,
        })
        capture.meta.model = model
        if (input.stream) {
          capture.meta.chunks = 0
          res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
          for (const choice of [
            { index: 0, delta: { role: 'assistant', content: reply }, finish_reason: null },
            { index: 0, delta: {}, finish_reason: 'stop' },
          ]) {
            res.write(
              `data: ${JSON.stringify({ id, object: 'chat.completion.chunk', created, model, choices: [choice] })}\n\n`,
            )
            capture.meta.chunks++
          }
          res.end('data: [DONE]\n\n')
        } else {
          json(res, 200, {
            id,
            object: 'chat.completion',
            created,
            model,
            choices: [{ index: 0, message: { role: 'assistant', content: reply }, finish_reason: 'stop' }],
          })
        }
        return
      }
      if (operation === 'request') {
        const input = await body(req, capture)
        const method = ['initialize', 'tools/list', 'tools/call', 'notifications/initialized', 'ping'].includes(
          input?.method,
        )
          ? input.method
          : 'other'
        log(operation, null, method)
        const mcp = createMcp(log)
        const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined })
        const meta = capture.meta
        meta.rpcMethod = bounded(input?.method)
        meta.rpcId = typeof input?.id === 'number' ? input.id : bounded(input?.id)
        if (method === 'initialize') {
          meta.client = bounded(input.params?.clientInfo?.name)
          meta.clientVersion = bounded(input.params?.clientInfo?.version)
          meta.requestedProtocol = bounded(input.params?.protocolVersion)
        }
        if (method === 'tools/call') meta.requestedTool = bounded(input.params?.name)
        // JSON-RPC errors can arrive over HTTP 200. Retain only selected result facts.
        const send = transport.send.bind(transport)
        transport.send = (reply, options) => {
          if (reply.id === input?.id && input?.id != null) {
            meta.rpcError = reply.error?.code
            meta.rpcResult = reply.result !== undefined
            if (method === 'tools/list') {
              meta.tools = reply.result?.tools?.map((item) => item.name)
              capture.discovery = meta.tools ? 'tools listed' : 'tools rejected'
            }
            if (method === 'initialize') {
              meta.protocol = reply.result?.protocolVersion
              meta.server = reply.result?.serverInfo
            }
            if (method === 'tools/call') meta.toolError = reply.result?.isError === true
          }
          return send(reply, options)
        }
        res.on('close', () => {
          void transport.close()
          void mcp.close()
        })
        await mcp.connect(transport)
        await transport.handleRequest(req, res, input)
        return
      }
      json(res, 404, { error: 'Not found' })
    } catch (error) {
      if (!res.headersSent)
        json(res, error instanceof SyntaxError ? 400 : error instanceof RangeError ? 413 : 500, {
          error: 'Request could not be processed',
        })
      else res.end()
      if (!(error instanceof SyntaxError) && !(error instanceof RangeError)) reportError('Decoy request failed')
    }
  })
  server.requestTimeout = limits.requestTimeout
  server.headersTimeout = limits.headersTimeout
  server.maxConnections = limits.maxConnections
  server.on('close', () => clearInterval(cleanup))
  server.started = started
  return server
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const server = createDecoyServer()
  server.listen(port, host, () => {
    const address = `[${host}]:${server.address().port}`
    console.log(`Decoy listening on http://${address}`)
    const instance = process.env.AGENTPOT_INSTANCE ?? ''
    const publish = () => {
      try {
        if (server.listening) heartbeat(instance, address, server.started, lastError)
        else listenerStopped(instance, address)
      } catch {
        reportError('Listener update failed')
      }
    }
    publish()
    const timer = setInterval(publish, heartbeatInterval)
    timer.unref()
    server.on('close', () => {
      clearInterval(timer)
      publish()
    })
  })
}
