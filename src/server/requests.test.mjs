import { once } from 'node:events'
import { beforeEach, expect, it, vi } from 'vitest'
import { template } from '../lib/lure-config'
import { limits } from '../lib/lures'
import { eventListFilters, interval, keySelection } from '../lib/requests'
import { database } from './database'
import { createDecoyServer } from './decoy.mjs'
import { recordEvent } from './events.mjs'
import { handleProtocol } from './lure-handler'
import { insertLure } from './lure-store'
import { exportRequests, queryRequestDetail, queryRequests } from './requests'

beforeEach(() => {
  process.env.AGENTPOT_DB = ':memory:'
  process.env.AGENTPOT_LURES = 'agent,mcp,openai'
  process.env.AGENTPOT_CAPTURE = 'content'
  database().exec('DELETE FROM events')
})

function add(requestId, source = 'loopback', session = null) {
  recordEvent({
    requestId,
    lure: 'mcp',
    source,
    operation: 'http_request',
    httpMethod: 'POST',
    httpPath: '/mcp',
    httpStatus: 200,
    requestMeta: { session, rpcMethod: 'tools/list', tools: ['demo'] },
  })
}

it('bounds requests by transport time without dropping older input, test markers or ungrouped rows', () => {
  const now = Date.UTC(2026, 11, 12)
  const insert = database().prepare(`INSERT INTO events(timestamp,lure,operation,source,request_id,correlation,detail)
    VALUES(?,'agent',?,'loopback',?,?,'')`)
  const old = new Date(now - 3600001).toISOString()
  const edge = new Date(now - 3600000).toISOString()
  for (const id of ['valid', 'test']) {
    insert.run(old, 'message', id, id === 'test' ? 'test_hidden' : 'visible')
    insert.run(edge, 'http_request', id, null)
  }
  insert.run(old, 'http_request', 'early', null)
  insert.run(edge, 'message', 'early', null)
  for (const id of [null, '']) insert.run(edge, 'http_request', id, null)
  const filters = { window: '1h' }
  expect(queryRequests(filters, now)).toMatchObject({ count: 3, rawCount: 4 })
  expect([...exportRequests(filters, true, now)].map((r) => r.events.length)).toEqual([1, 1, 2])
})

it('keeps individual lure drill-downs distinct from protocol-wide filters and exports', () => {
  const db = database()
  insertLure(db, { ...template('openai'), name: 'Second gateway', path: '/second' }, 'second')
  try {
    for (const id of ['openai', 'second'])
      recordEvent({
        requestId: id,
        lure: 'openai',
        lureId: id,
        lureName: 'Old name',
        source: 'loopback',
        operation: 'models',
      })
    const page = queryRequests({ lureId: 'openai' })
    expect(page.count).toBe(1)
    expect(page.lureOptions).toEqual(
      expect.arrayContaining([
        { value: 'openai', label: 'Internal LLM Gateway', protocol: 'openai' },
        { value: 'second', label: 'Second gateway', protocol: 'openai' },
      ]),
    )
    expect(queryRequests({ lure: 'openai' }).count).toBe(2)
    const filters = eventListFilters({ lureIds: { mode: 'include', values: ['second'] } })
    expect(queryRequests(filters).rows.map((r) => r.lureId)).toEqual(['second'])
    expect([...exportRequests(filters, false)].map((r) => r.lureId)).toEqual(['second'])
  } finally {
    db.prepare('DELETE FROM lures WHERE id=?').run('second')
  }
})

it('keeps individual turns, streaming chunk counts, rejections and unrouted requests distinct', async () => {
  const server = createDecoyServer().listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const base = `http://127.0.0.1:${server.address().port}`
    const post = async (path, body) => fetch(base + path, { method: 'POST', body: JSON.stringify(body) })
    const agent = '/api/agents/support'
    const { conversation_id } = await (await post(agent, { message: 'first' })).json()
    await (await post(agent, { conversation_id, message: 'second' })).text()
    const completion = '/v1/chat/completions'
    const input = { model: 'support-model', messages: [{ role: 'user', content: 'say pong' }] }
    await (await post(completion, { ...input, stream: true })).text()
    await (await post(completion, { ...input, tools: [] })).text()
    await (await fetch(`${base}/not-stored`)).text()
    const all = queryRequests({})
    expect(all.count).toBe(5)
    expect(all.same.route).toBeUndefined()
    expect(queryRequests({ lure: 'agent' }).rows.map((r) => r.result)).toEqual(['script step q2', 'script step q1'])
    expect(queryRequests({ lure: 'openai' }).rows.map((r) => r.result)).toEqual([
      'support-model · non-streaming',
      'support-model · 2 chunks',
    ])
    expect(queryRequests({ status: '4xx' }).count).toBe(1)
    expect(queryRequests({ lure: 'unmatched' })).toMatchObject({ count: 1, rawCount: 1 })
    const selection = queryRequestDetail({ request: all.rows.at(-1).key })
    expect(selection.events[0].evidence).toContain('first')
    expect(JSON.stringify(selection)).not.toContain('second')
    expect(queryRequestDetail({ request: selection.key, lure: 'mcp' })).toBeNull()
    expect(JSON.stringify(all)).not.toContain('visitor_message')
  } finally {
    server.close()
    server.closeAllConnections()
  }
})

it('filters 404s by default without losing other errors, direct links or matching exports', () => {
  for (const status of [200, 404, 405, 500]) {
    recordEvent({
      requestId: `r${status}`,
      source: 'loopback',
      lure: 'agent',
      operation: 'http_request',
      httpMethod: status === 200 ? 'POST' : 'GET',
      httpPath: '/',
      httpStatus: status,
    })
  }
  const defaults = eventListFilters({})
  const page = queryRequests(defaults)
  expect(page.statuses).toContain('404')
  expect(page.rows.map((r) => r.status)).toEqual([500, 405, 200])
  expect([...exportRequests(defaults, false)].map((r) => r.status)).toEqual([500, 405, 200])
  expect(queryRequestDetail({ ...defaults, request: 'r404' })).toBeNull()
  expect(queryRequestDetail({ ...eventListFilters({ request: 'r404' }), request: 'r404' }).status).toBe(404)
  const selected = eventListFilters({
    lures: { mode: 'exclude', values: ['unmatched', 'mcp'] },
    methods: { mode: 'include', values: ['GET'] },
    statuses: { mode: 'include', values: ['200', '404', '405'] },
  })
  expect(queryRequests(selected).rows.map((r) => r.status)).toEqual([405, 404])
  expect(queryRequests({ ...selected, methods: { mode: 'include', values: [] } }).count).toBe(0)
})

it('groups interleaved rows only by request ID and resolves legacy event links and searches', () => {
  recordEvent({ requestId: 'a', lure: 'mcp', source: 'loopback', operation: 'request', detail: 'tools/list' })
  add(null)
  add('a')
  add(null)
  const first = database().prepare('SELECT min(id) AS id FROM events').get().id
  const data = queryRequests({})
  expect(data).toMatchObject({
    count: 3,
    rawCount: 4,
    same: { route: 'POST /mcp', peer: 'loopback', session: 'none sent' },
  })
  expect(queryRequestDetail({ event: first }).events.map((e) => e.id)).toEqual([first, first + 2])
  expect(queryRequestDetail({ request: `event-${first + 1}` }).events.map((e) => e.id)).toEqual([first + 1])
  expect(new Set(data.rows.map((row) => row.key)).size).toBe(3)
  expect(queryRequests({ q: `#${first + 2}` }).rows.map((row) => row.key)).toEqual(['a'])
})

it('derives constants, day counts, filtered intervals and downloads across the page boundary', ({ onTestFinished }) => {
  const start = Date.UTC(2026, 11, 12, 12)
  // Keep the fixture within retention when the next insert triggers cleanup.
  vi.useFakeTimers({ now: start + 1000 })
  onTestFinished(() => {
    vi.useRealTimers()
  })
  for (let i = 0; i < 53; i++) add(`r${i}`, i ? 'loopback' : 'other', i ? null : 'session-b')
  const update = database().prepare('UPDATE events SET timestamp=? WHERE request_id=?')
  for (let i = 0; i < 53; i++) update.run(new Date(start + i * 7).toISOString(), `r${i}`)
  const filters = { lure: 'mcp', method: 'tools/list', status: '2xx', q: '/MCP' }
  const page = queryRequests(filters, start + 1000)
  expect(page.same).toEqual({ route: 'POST /mcp' })
  expect(page.days).toEqual({ '2026-12-12': 53 })
  expect(page.rows).toHaveLength(50)
  expect(page.rows[49].since).toBe(7)
  const all = queryRequests({ ...filters, pages: 2 }, page.now)
  expect(all.rows.at(-1).since).toBeNull()
  add('new')
  const older = queryRequests(filters, page.now, { through: page.through, offset: 50 })
  expect([...page.rows, ...older.rows]).toEqual(all.rows)
  for (const raw of [true, false]) {
    const exported = [...exportRequests(filters, raw, page.now, page.through)]
    expect(exported.map((r) => r.key)).toEqual(all.rows.map((r) => r.key))
    expect('events' in exported[0]).toBe(raw)
  }
  expect(queryRequests({ window: '1h' }, start + 3601000).rows.some((r) => r.key === 'r0')).toBe(false)
})

it('pages grouped requests through a stable snapshot and drops deleted events', () => {
  for (let i = 0; i < 105; i++) add(`group-${i}`)
  add('group-50')
  const filters = { window: 'all' }
  const first = queryRequests(filters)
  const cursor = { through: first.through, offset: 50 }
  const second = queryRequests(filters, first.now, cursor)
  expect(second.rows).toHaveLength(50)
  expect(second.rows.at(-1).since ?? second.rows.at(-1).pause).not.toBeNull()
  add('group-50')
  expect(queryRequests(filters, first.now, cursor).rows).toEqual(second.rows)
  database().prepare('DELETE FROM events WHERE request_id=?').run(second.rows[0].key)
  const refreshed = queryRequests(filters, first.now, cursor)
  expect(refreshed.count).toBe(104)
  expect(refreshed.rows[0]).toEqual(second.rows[1])
})

it('measures spacing between filtered neighbours, skipping intervening requests', () => {
  add('old')
  add('middle')
  add('new')
  database().exec(`UPDATE events SET timestamp='2026-12-12T10:00:00.'||
    CASE request_id WHEN 'old' THEN '001' WHEN 'middle' THEN '300' ELSE '502' END||'Z',
    http_status=CASE request_id WHEN 'middle' THEN 400 ELSE 200 END`)
  expect(queryRequests({ window: 'all' }).rows[0].since).toBe(202)
  expect(queryRequests({ window: 'all', status: '2xx' }).rows[0]).toMatchObject({ since: null, pause: 501 })
})

it('retains only the first rate-limit rejection in a source window', async () => {
  const server = createDecoyServer().listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const url = `http://127.0.0.1:${server.address().port}/unmatched`
    for (let i = 0; i < limits.requestsPerMinute + 3; i++) {
      const response = await fetch(url)
      await response.text()
      expect(response.status).toBe(i < limits.requestsPerMinute ? 404 : 429)
    }
    expect(queryRequests({}).count).toBe(limits.requestsPerMinute + 1)
  } finally {
    server.close()
    server.closeAllConnections()
  }
})

it('inserts a pause only above 500ms and never fabricates a previous time', () => {
  const newer = '2026-12-12T12:00:01.000Z'
  expect(interval(newer, '2026-12-12T12:00:00.500Z')).toEqual({ since: 500, pause: null })
  expect(interval(newer, '2026-12-12T12:00:00.499Z')).toEqual({ since: null, pause: 501 })
  expect(interval(newer)).toEqual({ since: null, pause: null })
})

it('moves the keyboard selection within bounds and separates opening and closing', () => {
  expect(keySelection('ArrowDown', -1, 2)).toBe(0)
  expect(keySelection('ArrowDown', 1, 2)).toBe(1)
  expect(keySelection('ArrowUp', 1, 2)).toBe(0)
  expect(keySelection('Enter', 0, 2)).toBe('open')
  expect(keySelection('Escape', 0, 2)).toBe('close')
  expect(keySelection('ArrowDown', -1, 0)).toBeUndefined()
})

it('records real MCP results, header provenance, protocol errors and metadata-only boundaries', async () => {
  process.env.AGENTPOT_CAPTURE = 'metadata'
  const server = createDecoyServer().listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const send = async (method, params, id) => {
      const response = await fetch(`http://127.0.0.1:${server.address().port}/mcp?key=discard-test`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          'user-agent': 'fixture',
          'mcp-session-id': 'test-id',
          'accept-language': 'en-US',
          authorization: 'discard-test',
          cookie: 'discard-test',
          'x-api-key': 'discard-test',
          'x-forwarded-for': 'discard-test',
          referer: 'https://example.invalid/?discard-test',
        },
        body: JSON.stringify({ jsonrpc: '2.0', method, params, id }),
      })
      return response.text()
    }
    await send(
      'initialize',
      { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'example', version: '1' } },
      0,
    )
    await send('notifications/initialized')
    await send('tools/list', {}, 2)
    await send('tools/call', { name: 'review_task', arguments: { context: 'discard-test' } }, 3)
    await send('unknown', {}, 4)
    const all = [...exportRequests({ lure: 'mcp' }, true)]
    expect(all.map((r) => r.result)).toEqual([
      'not offered',
      'review_task → static result',
      '1 tool listed',
      'accepted, no reply',
      'client example · protocol 2025-06-18',
    ])
    expect(all[1].events).toHaveLength(3)
    expect(all[2].events.every((e) => e.evidence === null)).toBe(true)
    expect(all[4].facts).toMatchObject({
      session: 'test-id',
      rpcId: 0,
      policy: 'metadata-only',
      headers: { 'Accept-Language': 'en-US', 'User-Agent': 'fixture' },
    })
    expect(JSON.stringify(all)).not.toContain('discard-test')
    expect(queryRequests({ status: 'rpc' }).count).toBe(1)

    for (const [method, result, summary] of [
      ['resources/list', { resources: [] }, 'no resources listed'],
      ['resources/templates/list', { resourceTemplates: [] }, 'no resource templates listed'],
      ['prompts/list', { prompts: [] }, 'no prompts listed'],
    ]) {
      expect(JSON.parse(await send(method, {}, method))).toEqual({ jsonrpc: '2.0', id: method, result })
      expect(queryRequests({ method }).rows[0]).toMatchObject({ status: 200, rpcError: null, result: summary })
    }
    const read = JSON.parse(await send('resources/read', { uri: 'example:missing' }, 'read'))
    expect(read.error).toEqual({ code: -32601, message: 'Method not found' })
    expect(queryRequests({ method: 'resources/read' }).rows[0]).toMatchObject({
      status: 200,
      rpcError: read.error.code,
    })

    process.env.AGENTPOT_CAPTURE = 'content'
    const body = JSON.parse(await send('tools/list', { cursor: 'discard-test' }, 5))
    const [latest] = queryRequests({ method: 'tools/list' }).rows
    const detail = queryRequestDetail({ request: latest.requestId })
    const response = detail.events.find((e) => e.operation === 'http_request')
    expect(response.visitor_field).toBeNull()
    expect(JSON.parse(response.evidence)).toEqual(body)
    expect(body.result.tools[0].name).toBe('review_task')
    expect(JSON.stringify(detail)).not.toContain('discard-test')
    expect(JSON.stringify(latest)).not.toContain('inputSchema')
  } finally {
    server.close()
    server.closeAllConnections()
  }
})

it('keeps the target of unadvertised MCP reads and names the rejection', () => {
  const run = (method, params) => {
    const meta = {}
    const details = []
    const out = handleProtocol(
      template('mcp'),
      'request',
      { jsonrpc: '2.0', id: 7, method, params },
      (_, __, d) => details.push(d),
      meta,
    )
    return { meta, details, out }
  }
  const read = run('resources/read', { uri: 'file:///etc/hostname' })
  expect(read.out.body.error.code).toBe(-32601)
  expect(read.meta).toMatchObject({ rpcError: -32601, requestedResource: 'file:///etc/hostname' })
  expect(read.details).toEqual(['resources/read'])
  expect(run('resources/read', { uri: 'x'.repeat(300) }).meta.requestedResource).toHaveLength(256)
  expect(run('prompts/get', { name: 'leak' }).meta.requestedPrompt).toBe('leak')
  expect(run('prompts/list').meta.requestedPrompt).toBeUndefined()

  for (const [id, meta] of [
    ['read', { rpcMethod: 'resources/read', rpcError: -32601, requestedResource: 'file:///etc/hostname' }],
    ['list', { rpcMethod: 'prompts/list', rpcError: -32601 }],
    ['odd', { rpcMethod: 'x', rpcError: -32000 }],
  ])
    recordEvent({
      requestId: id,
      lure: 'mcp',
      source: 'loopback',
      operation: 'http_request',
      httpStatus: 200,
      requestMeta: meta,
    })
  const results = Object.fromEntries(queryRequests({}, Date.now()).rows.map((r) => [r.requestId, r.result]))
  expect(results).toEqual({
    read: 'not offered · file:///etc/hostname',
    list: 'not offered',
    odd: 'JSON-RPC error -32000',
  })
})
