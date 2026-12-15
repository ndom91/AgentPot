import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { artifactPath, exportPrefix } from '../lib/decoys.ts'
import { heartbeatInterval } from '../lib/listener.ts'
import { family, routes } from '../lib/lure-config.ts'
import { limits } from '../lib/lures.ts'
import { agentCard, sendMessage } from './a2a.ts'
import { writesPaused } from './capture-queue.ts'
import { captureMode } from './capture-schema.ts'
import { advanceConversation } from './conversations.ts'
import { database, readTransaction } from './database.ts'
import {
  artifactResponse,
  attachDecoys,
  canaryReference,
  linkPath,
  matchDecoyLink,
  observeDecoy,
} from './decoy-content.ts'
import { startMaintenance } from './decoy-maintenance.mjs'
import { linkKey, readDecoys } from './decoy-store.ts'
import { privateBind, proxiedDecoy, proxyPolicy, visitorAddress } from './deployment.ts'
import { heartbeat, listenerStopped, recordEvent } from './events.mjs'
import { countryOf } from './geo.ts'
import { threadLinker } from './llm-threads.ts'
import { apiError, chunks, discoveryCard, handleProtocol, unknownModel } from './lure-handler.ts'
import { readLures } from './lure-store.ts'

const port = Number(process.env.AGENTPOT_DECOY_PORT || 8081)
// Cookies are scoped by hostname, not port. Keep the console on IPv4 loopback.
const container = process.env.AGENTPOT_CONTAINER === '1'
const host = container ? '0.0.0.0' : (privateBind() ?? '::1')
const { maxBody } = limits
let lastError = null

function reportError(reason) {
  lastError = `${reason} at ${new Date().toISOString()}`
  console.error(lastError)
}

function json(res, status, value) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
  res.end(value === null ? undefined : JSON.stringify(value))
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
  'A2A-Version',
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
    country: countryOf(capture.source),
    issuedSession: capture.lure === 'mcp' ? false : undefined,
    session: capture.lure === 'mcp' ? (bounded(req.headers['mcp-session-id']) ?? null) : undefined,
    policy: captureMode(database()) === 'metadata' ? 'metadata-only' : 'content',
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
        ...capture,
        operation: 'http_request',
        evidence: outcome === 'finished' ? capture.evidence : undefined,
        detail: capture.discovery,
        requestMeta: capture.meta,
        httpMethod: method,
        httpPath: capture.path,
        httpStatus: res.headersSent ? res.statusCode : null,
        responseBytes:
          outcome === 'finished' && req.method !== 'HEAD' && res.statusCode !== 204 && res.statusCode !== 304
            ? responseBytes
            : null,
        durationMs: Number((process.hrtime.bigint() - started) / 1000000n),
        httpOutcome: outcome,
      })
    } catch {
      reportError('HTTP request event capture failed')
    }
  }
  res.on('finish', () => finish('finished'))
  res.on('close', () => finish('aborted'))
}

function registry() {
  const db = database()
  const revisions = db.prepare(`SELECT
    (SELECT json_group_array(id||':'||version) FROM lures) ||
    (SELECT json_group_array(id||':'||version) FROM decoys) AS revision`)
  let revision
  let current = []
  return () => {
    try {
      if (revisions.get().revision !== revision)
        readTransaction(db, () => {
          const next = revisions.get().revision
          const items = new Map(readDecoys(db).map((item) => [item.id, item]))
          current = readLures(db)
            .filter((l) => l.enabled)
            .flatMap((l) => {
              const decoys = attachDecoys(l, items)
              return routes(l)
                .filter((r) => r.on)
                .map((r) => ({ ...r, l, decoys }))
            })
          revision = next
        })
    } catch {
      reportError('Unable to reload lures')
    }
    return current
  }
}

export function createDecoyServer(policy = null) {
  const active = registry()
  const signingKey = linkKey(database())
  const discoveries = new Map()
  const requests = new Map()
  let windowEnd = 0
  let total = 0
  const stopMaintenance = startMaintenance(reportError)
  const started = Date.now()
  const server = createServer({ connectionsCheckingInterval: 1000 }, async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; base-uri 'none'")
    res.setHeader('Referrer-Policy', 'no-referrer')
    try {
      const now = Date.now()
      let source = req.socket.remoteAddress || 'unknown'
      let hostname
      if (policy) {
        if (source !== policy.proxy) return json(res, 403, { error: 'Forbidden' })
        if (now >= windowEnd) {
          windowEnd = now + 60_000
          total = 0
        }
        if (++total > limits.globalRequestsPerMinute) {
          res.setHeader('Retry-After', Math.ceil((windowEnd - now) / 1000))
          return json(res, 429, { error: 'Rate limit exceeded' })
        }
        hostname = req.headers.host?.toLowerCase().replace(/:443$/, '')
        if (!hostname || !Object.values(policy.hosts).includes(hostname))
          return json(res, 421, { error: 'Unknown host' })
        const client = visitorAddress(policy, req.headers['x-real-ip'], req.headers['cf-connecting-ip'])
        if (!client) return json(res, 400, { error: 'Invalid proxy request' })
        source = client
      }
      for (const [key, value] of requests) if (value.reset <= now) requests.delete(key)
      const rate = requests.get(source) || { count: 0, reset: now + 60_000 }
      if (requests.size >= limits.maxSources && !requests.has(source))
        return json(res, 503, { error: 'Service unavailable' })
      requests.set(source, rate)
      rate.count++
      if (rate.count > limits.requestsPerMinute)
        res.setHeader('Retry-After', Math.max(1, Math.ceil((rate.reset - now) / 1000)))
      if (rate.count > limits.requestsPerMinute + 1) return json(res, 429, { error: 'Rate limit exceeded' })
      const path = URL.parse(req.url || '/', 'http://localhost')?.pathname
      const entries = policy ? active().filter((r) => policy.hosts[r.l.kind] === hostname) : active()
      const token = path?.split('/').at(-1)
      const discovery = discoveries.get(token)
      const route =
        entries.find((r) => r.path === path && r.method === req.method) ??
        entries.find((r) => r.path === path) ??
        entries.find(
          (r) =>
            r.l.kind === 'http' &&
            r.operation === 'message' &&
            /^[a-f0-9-]{36}$/.test(token) &&
            path === `${r.path}/${token}`,
        ) ??
        entries.find((r) => r.operation === 'models' && token && path === `${r.path}/${token}`)
      const follow =
        !route && req.method === 'GET' && path?.startsWith(`${exportPrefix}/`)
          ? matchDecoyLink(signingKey, (id) => entries.find((entry) => entry.l.id === id), path, now)
          : undefined
      const l = route?.l ?? follow?.l
      const identity = {
        source,
        requestId: randomUUID(),
        lure: l ? family(l.kind) : 'unmatched',
        lureId: l?.id,
        lureName: l?.name,
      }
      const lookup = route?.operation === 'models' && path !== route.path
      // Never persist arbitrary client-supplied model IDs as paths.
      const capture = {
        ...identity,
        path: lookup ? `${route.path}/{model}` : (route?.path ?? follow?.path ?? null),
        requestBytes: null,
      }
      observeRequest(req, res, capture)
      const log = (operation, correlation = null, detail = '', evidence) =>
        recordEvent({ ...identity, operation, correlation, detail, evidence })
      if (rate.count > limits.requestsPerMinute) return json(res, 429, { error: 'Rate limit exceeded' })
      if (Number(req.headers['content-length']) > maxBody) return json(res, 413, { error: 'Request too large' })
      if (route && l?.kind === 'mcp' && (req.method === 'GET' || req.method === 'DELETE')) {
        res.setHeader('Allow', 'POST')
        return json(res, 405, {
          error:
            req.method === 'GET'
              ? 'Standalone event streams are not supported'
              : 'Session termination is not supported',
        })
      }
      if (!follow && (!route || route.method !== req.method)) return json(res, 404, { error: 'Not found' })
      const operation = follow?.stage ?? (lookup ? 'model' : route.operation)
      const localAddress = req.socket.localAddress
      const localHost = req.socket.localFamily === 'IPv6' ? `[${localAddress}]` : localAddress
      const origin = policy ? `https://${policy.hosts[l.kind]}` : `http://${localHost}:${req.socket.localPort}`
      const decoys = {
        ...(route?.decoys ?? follow.decoys),
        issue(item, stage) {
          capture.meta.decoyOffered = observeDecoy(item, stage)
          return origin + linkPath(signingKey, l, item, stage, identity.requestId, Date.now())
        },
      }
      if (operation === 'canary') {
        capture.meta.decoy = observeDecoy(follow.item, 'canary', follow.parentRequestId)
        return json(res, 200, { status: 'unavailable' })
      }
      if (operation === 'artifact' || operation === 'manifest' || operation === 'report') {
        if (!decoys.artifact) return json(res, 404, { error: 'Not found' })
        const stage = operation === 'artifact' ? 'configuration' : operation
        capture.meta.decoy = observeDecoy(decoys.artifact, stage, follow?.parentRequestId)
        const response = artifactResponse(decoys.artifact, stage, decoys)
        res.writeHead(200, { 'content-type': response.type, 'cache-control': 'no-store' })
        return res.end(response.body)
      }
      if (lookup && token !== encodeURIComponent(l.config.model) && token !== l.config.model) {
        const error = unknownModel()
        return json(res, error.status, error.body)
      }
      if (l.kind === 'openai') res.setHeader('x-request-id', identity.requestId)
      if (operation === 'discovery') {
        const event = log(operation, null, route.path)
        if (l.kind === 'a2a') {
          const local = req.socket.localFamily === 'IPv6' ? '[::1]' : '127.0.0.1'
          const origin = policy ? `https://${policy.hosts.a2a}` : `http://${local}:${req.socket.localPort}`
          return json(res, 200, agentCard(l, origin))
        }
        const key = randomUUID()
        if (discoveries.size >= limits.maxSources) discoveries.delete(discoveries.keys().next().value)
        discoveries.set(key, { event, id: l.id })
        const start = `${l.path}/${key}`
        if (path !== '/') return json(res, 200, discoveryCard(l, start))
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
        res.end(
          `<!doctype html><html lang="en"><title>Support service</title><h1>Support service</h1><p>POST to ${start} to request assistance.</p><p>Send JSON with a <code>message</code> field. Include the returned <code>conversation_id</code> with subsequent messages.</p><a href="/.well-known/agent-support.json">Service details</a>${decoys.artifact ? ` <a href="${artifactPath(l.path)}">Workspace configuration</a>` : ''}</html>`,
        )
        return
      }
      let input = null
      if (req.method === 'POST') {
        try {
          input = await body(req, capture)
        } catch (error) {
          if (!(error instanceof SyntaxError)) throw error
          if (l.kind === 'openai') return json(res, 400, apiError('Invalid JSON.', null, 'invalid_json').body)
          if (l.kind === 'mcp' || l.kind === 'a2a') {
            capture.meta.rpcError = -32700
            capture.meta.rpcErrorMessage = 'Parse error'
            return json(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })
          }
          throw error
        }
      }
      if (l.kind === 'a2a') {
        const type = req.headers['content-type']?.split(';')[0].trim().toLowerCase()
        if (type !== 'application/json') return json(res, 415, { error: 'Expected JSON' })
        const version =
          req.headers['a2a-version'] ?? new URL(req.url, 'http://localhost').searchParams.get('A2A-Version') ?? ''
        const result = sendMessage(l, input, version, capture.meta, (context, visitor_message, response) =>
          log('message', context, 'SendMessage', { visitor_message, response }),
        )
        return json(res, result.status, result.body)
      }
      if (operation === 'message') {
        if (
          !input ||
          typeof input !== 'object' ||
          Array.isArray(input) ||
          (input.message !== undefined && typeof input.message !== 'string')
        )
          return json(res, 400, { error: 'Invalid request' })
        const linked = discovery?.id === l.id && path !== l.path
        capture.meta.started = input.conversation_id === undefined
        capture.meta.hasMessage = !!input.message
        const result = advanceConversation(input, source, identity.requestId, linked ? discovery.event : undefined, l)
        if (linked && result.status === 200) discoveries.delete(token)
        if (result.status === 200 && capture.meta.started) {
          if (decoys.artifact) result.body.artifacts = [{ name: 'Workspace configuration', path: artifactPath(l.path) }]
          else if (decoys.canary) result.body.status_link = canaryReference(decoys.canary, decoys.issue)
        }
        return json(res, result.status, result.body)
      }
      const output = handleProtocol(
        l,
        operation,
        input,
        log,
        capture.meta,
        req.headers.accept ?? '',
        req.headers['content-type'] ?? '',
        req.headers['mcp-protocol-version'],
        l.kind === 'openai' ? threadLinker(l.id) : undefined,
        decoys,
      )
      if (l.kind === 'mcp' && input?.method === 'tools/list') {
        capture.discovery = capture.meta.tools ? 'tools listed' : 'tools rejected'
        if (output.body !== null && capture.meta.policy === 'content') capture.evidence = output.body
      }
      // Correlation only: no server-side session state or authorization depends on this ID.
      if (
        l.kind === 'mcp' &&
        capture.meta.rpcMethod === 'initialize' &&
        capture.meta.rpcResult &&
        !capture.meta.session
      ) {
        capture.meta.issuedSession = true
        capture.meta.session = randomUUID()
        res.setHeader('Mcp-Session-Id', capture.meta.session)
      }
      if (!output.stream) return json(res, output.status, output.body)
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
      capture.meta.chunks = 0
      for await (const { line, wire } of chunks(output)) {
        if (res.destroyed) return
        res.write(wire)
        if (line !== '[DONE]') capture.meta.chunks++
      }
      res.end()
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
  server.setTimeout(30000)
  server.maxRequestsPerSocket = 100
  server.headersTimeout = limits.headersTimeout
  server.maxConnections = limits.maxConnections
  server.on('close', stopMaintenance)
  server.started = started
  return server
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const policy = proxiedDecoy() ? proxyPolicy() : null
  const server = createDecoyServer(policy)
  if (policy?.cloudflare) console.log('Taking visitor addresses from CF-Connecting-IP for Cloudflare edge connections')
  if (process.env.AGENTPOT_LURES !== undefined)
    console.warn('AGENTPOT_LURES is only imported on first setup. Manage lures in the console.')
  server.listen(port, host, () => {
    const address = `${host === '::1' ? '[::1]' : host}:${server.address().port}`
    console.log(`Decoy listening on http://${address}`)
    const instance = process.env.AGENTPOT_INSTANCE ?? ''
    const publish = () => {
      if (writesPaused()) return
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
