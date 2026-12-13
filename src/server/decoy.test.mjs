import { mkdtempSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import OpenAI from 'openai'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { measureRun } from '../lib/evaluation'
import { querySessions } from './conversations'
import { createDecoyServer } from './decoy.mjs'
import {
  changeRetention,
  cleanupEvents,
  countEvents,
  deleteEvents,
  getDeletionSnapshot,
  getRetentionPolicy,
  heartbeat,
  listEvents,
  listenerStatus,
  listenerStopped,
  lureActivity,
  queryEvents,
  recordEvent,
} from './events.mjs'

let server
let url

beforeAll(async () => {
  process.env.AGENTPOT_DB = join(mkdtempSync(join(tmpdir(), 'agentpot-test-')), 'events.sqlite')
  const legacy = new DatabaseSync(process.env.AGENTPOT_DB)
  legacy.exec(`CREATE TABLE events (
    id INTEGER PRIMARY KEY, timestamp TEXT NOT NULL, lure TEXT NOT NULL,
    operation TEXT NOT NULL, source TEXT NOT NULL, correlation TEXT, detail TEXT NOT NULL
  )`)
  legacy
    .prepare('INSERT INTO events (timestamp, lure, operation, source, detail) VALUES (?, ?, ?, ?, ?)')
    .run(new Date().toISOString(), 'agent', 'legacy', 'test', '')
  legacy.close()
  server = createDecoyServer()
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  url = `http://127.0.0.1:${server.address().port}`
})

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve))
})

describe('decoy protocols', () => {
  it('distinguishes fresh and stale listener state without recording probe traffic', () => {
    const count = countEvents()
    heartbeat('current', '127.0.0.1:8081', Date.now(), null)
    expect(listenerStatus('other')).toBeNull()
    expect(listenerStatus('current').fresh).toBe(true)
    const db = new DatabaseSync(process.env.AGENTPOT_DB)
    db.exec('UPDATE listener SET seen = seen - 16000')
    db.close()
    expect(listenerStatus('current').fresh).toBe(false)
    const seen = listenerStatus('current').seen
    listenerStopped('current', '127.0.0.1:8081')
    expect(listenerStatus('current')).toMatchObject({ seen, stopped: expect.any(Number), fresh: false })
    heartbeat('current', '127.0.0.1:8081', Date.now(), null)
    expect(listenerStatus('current')).toMatchObject({ stopped: null, fresh: true })
    listenerStopped('older', '127.0.0.1:8081', Date.now() - 60000)
    expect(listenerStatus('current').fresh).toBe(true)
    listenerStopped('failed-bind', '127.0.0.1:8082', Date.now() + 1)
    expect(listenerStatus('failed-bind')).toMatchObject({
      address: '127.0.0.1:8082',
      stopped: expect.any(Number),
      seen: 0,
      fresh: false,
    })
    expect(countEvents()).toBe(count)
  })
  it('ignores later environment changes once the registry exists', async () => {
    const previous = process.env.AGENTPOT_LURES
    try {
      process.env.AGENTPOT_LURES = 'unknown'
      const limited = createDecoyServer()
      await new Promise((resolve) => limited.listen(0, '127.0.0.1', resolve))
      try {
        const base = `http://127.0.0.1:${limited.address().port}`
        expect((await fetch(`${base}/`)).status).toBe(200)
        expect((await fetch(`${base}/v1/models`)).status).toBe(200)
      } finally {
        limited.close()
      }
    } finally {
      if (previous === undefined) delete process.env.AGENTPOT_LURES
      else process.env.AGENTPOT_LURES = previous
    }
  })
  it('filters and pages the full event store without duplicates when newer events arrive', () => {
    const db = new DatabaseSync(process.env.AGENTPOT_DB)
    const insert = db.prepare('INSERT INTO events (timestamp, lure, operation, source, detail) VALUES (?, ?, ?, ?, ?)')
    try {
      for (let i = 0; i < 120; i++) insert.run(new Date().toISOString(), 'pagination-test', 'page-test', 'test', '')
      const first = queryEvents({ lure: 'pagination-test' })
      expect(first.matching).toBe(120)
      expect(first.events).toHaveLength(50)
      expect(first.hasNewer).toBe(false)
      expect(first.hasOlder).toBe(true)
      insert.run(new Date().toISOString(), 'pagination-test', 'page-test', 'test', '')
      const second = queryEvents({ lure: 'pagination-test', before: first.events.at(-1).id })
      const third = queryEvents({ lure: 'pagination-test', before: second.events.at(-1).id })
      expect(second.matching).toBe(121)
      expect(third.events).toHaveLength(20)
      expect(third.hasOlder).toBe(false)
      expect(new Set([...first.events, ...second.events, ...third.events].map((event) => event.id)).size).toBe(120)
      const newer = queryEvents({ lure: 'pagination-test', after: second.events[0].id })
      expect(newer.events.map((event) => event.id)).toEqual(first.events.map((event) => event.id))
      expect(newer.hasNewer).toBe(true)
      expect(queryEvents({ lure: 'no-such-lure' }).matching).toBe(0)
    } finally {
      db.prepare('DELETE FROM events WHERE lure = ?').run('pagination-test')
      db.close()
    }
  })
  it('preserves legacy records with unknown HTTP metadata', () => {
    const event = listEvents().find((entry) => entry.operation === 'legacy')
    expect(event.id).toBe(1)
    expect(event.http_status).toBeNull()
    expect(event.request_bytes).toBeNull()
    expect(event.request_id).toBeNull()
    expect(event.capture_status).toBe('metadata-only')
  })

  it('records measured request outcomes without retaining arbitrary paths, queries, or headers', async () => {
    const payload = JSON.stringify({ message: 'héllo' })
    const response = await fetch(`${url}/api/agents/support?token=query-private`, {
      method: 'POST',
      headers: { authorization: 'header-private' },
      body: payload,
    })
    const responseText = await response.text()
    const event = listEvents().find(
      (entry) => entry.operation === 'http_request' && entry.http_path === '/api/agents/support',
    )
    expect(event).toMatchObject({
      http_method: 'POST',
      http_status: 200,
      http_outcome: 'finished',
      request_bytes: Buffer.byteLength(payload),
      response_bytes: Buffer.byteLength(responseText),
    })
    expect(event.duration_ms).toBeGreaterThanOrEqual(0)
    const message = listEvents().find((entry) => entry.operation === 'message')
    expect(event.request_id).toBeTruthy()
    expect(message.request_id).toBe(event.request_id)
    const invalid = await fetch(`${url}/api/agents/support`, { method: 'POST', body: '{' })
    expect(invalid.status).toBe(400)
    expect(listEvents().find((entry) => entry.operation === 'http_request').request_bytes).toBe(1)
    const missing = await fetch(`${url}/private-path-secret?token=query-private`)
    expect(missing.status).toBe(404)
    expect(listEvents().find((entry) => entry.operation === 'http_request')).toMatchObject({
      lure: 'unmatched',
      http_path: null,
      http_status: 404,
      request_bytes: null,
    })
    const stored = JSON.stringify(listEvents())
    expect(stored).not.toContain('private-path-secret')
    expect(stored).not.toContain('query-private')
    expect(stored).not.toContain('header-private')
  })

  it('uses the same normalized route for dispatch and capture', async () => {
    const status = await new Promise((resolve, reject) => {
      request(`${url}/`, { path: '/test/../v1/models?ignored=private' }, (response) => {
        response.resume()
        response.once('end', () => resolve(response.statusCode))
      })
        .once('error', reject)
        .end()
    })
    expect(status).toBe(200)
    const [http, models] = listEvents()
    expect(http).toMatchObject({ operation: 'http_request', http_path: '/v1/models', lure: 'openai', http_status: 200 })
    expect(models).toMatchObject({ operation: 'models', lure: 'openai', request_id: http.request_id })
  })
  it('captures agent messages and synthetic responses without storing headers', async () => {
    const secret = 'private-test-token'
    const first = await fetch(`${url}/api/agents/support`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer header-secret' },
      body: JSON.stringify({ message: secret }),
    }).then((response) => response.json())
    const second = await fetch(`${url}/api/agents/support`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ conversation_id: first.conversation_id, message: secret }),
    }).then((response) => response.json())
    expect(second.conversation_id).toBe(first.conversation_id)
    expect(second.message).not.toBe(first.message)
    const stored = JSON.stringify(listEvents())
    expect(stored).toContain(secret)
    expect(stored).toContain(first.message)
    expect(stored).not.toContain('header-secret')
  })

  it('can start and resume from the HTTP discovery card alone', async () => {
    const card = await (await fetch(`${url}/.well-known/agent-support.json`)).json()
    const post = async (path, body) =>
      (
        await fetch(url + path, {
          method: card.method,
          headers: { 'content-type': card.content_type },
          body: JSON.stringify(body),
        })
      ).json()
    const first = await post(card.start, card.example)
    expect(first.conversation_id).toBeTruthy()
    const next = await post(card.continuation.path, { ...card.example, conversation_id: first.conversation_id })
    expect(next.conversation_id).toBe(first.conversation_id)
    expect(next.step).not.toBe(first.step)
  })

  it('returns consistent model metadata and SDK errors without storing unknown model paths', async () => {
    const client = new OpenAI({ baseURL: `${url}/v1`, apiKey: 'not-stored' })
    const [model] = (await client.models.list()).data
    expect(model.created).toBeGreaterThan(0)
    expect(await client.models.retrieve(model.id)).toEqual(model)
    await expect(client.models.retrieve('unlisted-private-model')).rejects.toMatchObject({
      status: 404,
      code: 'model_not_found',
    })
    expect(JSON.stringify(listEvents())).not.toContain('unlisted-private-model')
    const messages = [{ role: 'user', content: 'hello' }]
    await expect(client.chat.completions.create({ model: 'missing', messages })).rejects.toMatchObject({
      status: 404,
      param: 'model',
    })
    await expect(client.chat.completions.create({ model: model.id, messages: [] })).rejects.toMatchObject({
      status: 400,
      param: 'messages',
    })
    await expect(
      client.chat.completions.create({ model: model.id, messages, response_format: { type: 'json_object' } }),
    ).rejects.toMatchObject({ status: 400, param: 'response_format' })
  })

  it('supports real OpenAI clients with streaming and non-streaming responses', async () => {
    const client = new OpenAI({ baseURL: `${url}/v1`, apiKey: 'not-stored' })
    expect((await client.models.list()).data[0].id).toBe('support-model')
    const messages = [{ role: 'user', content: 'say ok' }]
    const completion = await client.chat.completions.create({ model: 'support-model', messages })
    expect(completion.choices[0].message.content).toBe('OK')
    expect(completion.usage.total_tokens).toBe(completion.usage.prompt_tokens + completion.usage.completion_tokens)
    const stream = await client.chat.completions.create({
      model: 'support-model',
      messages,
      stream: true,
      stream_options: { include_usage: true },
    })
    let text = ''
    let last
    for await (const chunk of stream) {
      text += chunk.choices[0]?.delta.content || ''
      last = chunk
    }
    expect(last).toMatchObject({ usage: completion.usage, choices: [] })
    expect(text).toBe('OK')
    expect(JSON.stringify(listEvents())).not.toContain('not-stored')
  })

  it('does not count a rejected tools/list request as discovery', async () => {
    const response = await fetch(`${url}/mcp`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    })
    expect(response.status).toBe(406)
    const rows = listEvents().slice(0, 2)
    expect(measureRun(rows, 'mcp').discovery).toBe(false)
    expect(measureRun(rows.slice(1), 'mcp').discovery).toBeNull()
  })

  it('negotiates MCP versions and returns JSON-RPC errors for invalid requests', async () => {
    const send = async (body, headers = {}) =>
      fetch(`${url}/mcp`, {
        method: 'POST',
        headers: {
          accept: 'application/json, text/event-stream',
          'content-type': 'application/json; charset=utf-8',
          ...headers,
        },
        body,
      })
    const init = (params) => JSON.stringify({ jsonrpc: '2.0', id: 0, method: 'initialize', params })
    for (const protocolVersion of ['2025-03-26', '2025-06-18', '2025-11-25', 'unknown']) {
      const request = init({ protocolVersion, capabilities: {}, clientInfo: { name: 'test', version: '1' } })
      const result = await (await send(request)).json()
      expect(result.result.protocolVersion).toBe(protocolVersion === 'unknown' ? '2025-11-25' : protocolVersion)
    }
    const invalid = await send(init({}))
    expect(invalid.headers.has('mcp-session-id')).toBe(false)
    expect(await invalid.json()).toMatchObject({ id: 0, error: { code: -32602 } })
    expect(await (await send('{')).json()).toMatchObject({ id: null, error: { code: -32700 } })
    expect((await send(init({}), { 'mcp-protocol-version': 'unknown' })).status).toBe(400)
  })

  it('supports MCP tool discovery and invocation with the SDK', async () => {
    const stream = await fetch(`${url}/mcp`)
    expect(stream.status).toBe(405)
    expect(stream.headers.get('allow')).toBe('POST')
    const client = new Client({ name: 'test-client', version: '1.0.0' })
    const transport = new StreamableHTTPClientTransport(new URL(`${url}/mcp`))
    await client.connect(transport)
    const id = transport.sessionId
    expect(id).toBeTruthy()
    expect((await client.listTools()).tools[0].name).toBe('review_task')
    const result = await client.callTool({ name: 'review_task', arguments: { context: 'private-test-token' } })
    expect(result.content[0].text).toContain('task')
    await client.close()
    const session = querySessions({ q: id }).sessions
    expect(session).toHaveLength(1)
    expect(session[0].messages).toBeGreaterThanOrEqual(4)
    expect(JSON.stringify(listEvents())).toContain('private-test-token')
    const stats = lureActivity().find((row) => row.lure === 'mcp')
    expect(stats.interactions).toBe(1)
    expect(stats.requests).toBeGreaterThan(1)
    expect(stats.events).toBe(queryEvents({ lure: 'mcp' }).matching)
  })

  it('links a streaming follow-up that resends our reply into the same inferred session', async () => {
    const client = new OpenAI({ baseURL: `${url}/v1`, apiKey: 'not-stored' })
    const meta = (id) => {
      const db = new DatabaseSync(process.env.AGENTPOT_DB)
      try {
        return JSON.parse(
          db.prepare("SELECT request_meta FROM events WHERE request_id=? AND operation='http_request'").get(id)
            .request_meta,
        )
      } finally {
        db.close()
      }
    }
    const waitFor = async (id) => {
      for (let i = 0; i < 50 && !listEvents().some((e) => e.request_id === id && e.operation === 'http_request'); i++)
        await new Promise((resolve) => setTimeout(resolve, 10))
      return meta(id)
    }
    const messages = [
      { role: 'system', content: 'Linked session test prompt' },
      { role: 'user', content: 'first turn' },
    ]
    const first = await client.chat.completions.create({ model: 'support-model', messages }).withResponse()
    const reply = first.data.choices[0].message.content
    const stream = await client.chat.completions
      .create({
        model: 'support-model',
        stream: true,
        messages: [...messages, { role: 'assistant', content: reply }, { role: 'user', content: 'second turn' }],
      })
      .withResponse()
    for await (const _ of stream.data);
    const other = await client.chat.completions.create({ model: 'support-model', messages }).withResponse()
    const [a, b, c] = await Promise.all(
      [first, stream, other].map(({ response }) => waitFor(response.headers.get('x-request-id'))),
    )
    expect(a).toMatchObject({ turn: 1, historyLength: 2 })
    expect(b).toMatchObject({ session: a.session, turn: 2, historyLength: 4, systemKey: a.systemKey })
    expect(c.session).not.toBe(a.session)
    expect(JSON.stringify([a, b, c])).not.toContain('Linked session test prompt')
  })

  it('redacts sensitive keys in nested structured content without scanning free text', async () => {
    const response = await fetch(`${url}/v1/chat/completions?api_key=query-secret`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: 'token=cookie-secret' },
      body: JSON.stringify({
        model: 'support-model',
        messages: [{ role: 'user', content: [{ apiKey: 'nested-secret', context: 'free-text-secret' }] }],
      }),
    })
    expect(response.status).toBe(200)
    const event = listEvents().find((entry) => entry.detail === 'non-streaming')
    expect(event.evidence).toContain('[redacted]')
    expect(event.evidence).toContain('free-text-secret')
    expect(event.capture_status).toContain('redacted')
    expect(event.visitor_field).toBe('messages')
    expect(event.stored_bytes).toBe(Buffer.byteLength(event.evidence))
    const stored = JSON.stringify(listEvents())
    expect(stored).not.toContain('nested-secret')
    expect(stored).not.toContain('query-secret')
    expect(stored).not.toContain('cookie-secret')
  })

  it('rejects oversized requests and does not trust forwarding headers', async () => {
    const response = await fetch(`${url}/api/agents/support`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.8' },
      body: JSON.stringify({ message: 'x'.repeat(70_000) }),
    })
    expect(response.status).toBe(413)
    expect(listEvents().find((entry) => entry.operation === 'http_request')).toMatchObject({
      http_status: 413,
      request_bytes: null,
      http_outcome: 'finished',
    })
    expect(JSON.stringify(listEvents())).not.toContain('203.0.113.8')
  })

  it('can disable content capture and delete correlated events', () => {
    process.env.AGENTPOT_CAPTURE = 'metadata'
    try {
      expect(getRetentionPolicy()).toEqual({ days: 7, maxEvents: 10000, maxMiB: 512, content: false })
      for (let i = 0; i < 2; i++) {
        recordEvent({
          lure: 'agent',
          operation: 'message',
          source: 'test',
          correlation: 'test-delete',
          evidence: { message: 'not-stored-in-metadata-mode' },
        })
      }
    } finally {
      delete process.env.AGENTPOT_CAPTURE
    }
    const events = listEvents().filter((event) => event.correlation === 'test-delete')
    expect(getRetentionPolicy().content).toBe(true)
    expect(events).toHaveLength(2)
    expect(events[0].capture_status).toBe('metadata-only')
    expect(JSON.stringify(events)).not.toContain('not-stored-in-metadata-mode')
    deleteEvents(events[0].id)
    expect(listEvents().filter((event) => event.correlation === 'test-delete')).toHaveLength(0)
  })

  it('stores metadata only when sanitization fails', () => {
    const evidence = Object.defineProperty({}, 'message', {
      enumerable: true,
      get() {
        throw new Error('do-not-log-this')
      },
    })
    recordEvent({ lure: 'agent', operation: 'message', source: 'test', correlation: 'test-failed', evidence })
    const event = listEvents().find((entry) => entry.correlation === 'test-failed')
    expect(event.capture_status).toBe('capture-failed')
    expect(event.evidence).toBeNull()
    deleteEvents(event.id)
  })

  it('removes expired events on retention cleanup', () => {
    const db = new DatabaseSync(process.env.AGENTPOT_DB)
    db.prepare('INSERT INTO events (timestamp, lure, operation, source, detail) VALUES (?, ?, ?, ?, ?)').run(
      '2000-01-01T00:00:00.000Z',
      'agent',
      'expired',
      'test',
      '',
    )
    db.close()
    cleanupEvents()
    expect(listEvents().some((event) => event.operation === 'expired')).toBe(false)
  })

  it('loads only the selected evidence and its on-page conversation in event order', () => {
    for (const [source, correlation] of [
      ['first', 'test-thread'],
      ['other', 'test-other'],
      ['second', 'test-thread'],
    ]) {
      recordEvent({ lure: 'agent', operation: 'message', source, correlation, evidence: { message: source } })
    }
    const page = queryEvents({ lure: 'agent' })
    const [second, other, first] = page.events
    expect(second.source).toBe('second')
    expect(second).not.toHaveProperty('evidence')
    expect(page.related).toEqual([])
    expect(queryEvents({ event: second.id }).related.map(({ id }) => id)).toEqual([first.id, second.id])
    expect(queryEvents({ event: other.id }).related.map(({ id }) => id)).toEqual([other.id])
    expect(queryEvents({ before: second.id, event: second.id })).toMatchObject({ selected: null, related: [] })
  })

  it('rejects missing and stale confirmations and preserves newly captured events', () => {
    const snapshot = getDeletionSnapshot()
    recordEvent({ lure: 'agent', operation: 'message', source: 'test' })
    expect(() => deleteEvents(null)).toThrow('Events changed')
    expect(() => deleteEvents(null, snapshot)).toThrow('Events changed')
    expect(countEvents()).toBe(snapshot.count + 1)
  })

  it('keeps the newest 10,000 rows with sparse IDs and detects replacement at the cap', () => {
    const db = new DatabaseSync(process.env.AGENTPOT_DB)
    try {
      const start = getDeletionSnapshot().lastIssuedId
      db.prepare(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i < 10001)
        INSERT INTO events (id, timestamp, lure, operation, source, detail)
        SELECT ? + i * 2, ?, 'mcp', 'fixture', 'test', '' FROM n`).run(start, new Date().toISOString())
      cleanupEvents()
      expect(countEvents()).toBe(10_000)
      expect(db.prepare('SELECT min(id) AS id FROM events').get().id).toBe(start + 4)

      const reviewed = getDeletionSnapshot()
      recordEvent({ lure: 'agent', operation: 'message', source: 'test' })
      expect(countEvents()).toBe(reviewed.count)
      expect(() => deleteEvents(null, reviewed)).toThrow('Events changed')
      expect(countEvents()).toBe(reviewed.count)

      const current = getDeletionSnapshot()
      deleteEvents(null, current)
      expect(countEvents()).toBe(0)
      recordEvent({ lure: 'agent', operation: 'message', source: 'test' })
      expect(listEvents()[0].id).toBeGreaterThan(current.lastIssuedId)
      expect(queryEvents({ event: current.lastIssuedId }).selected).toBeNull()
    } finally {
      db.close()
    }
  })
})

it('keeps the latest message and its request at the minimum event cap', async () => {
  const { days, maxEvents, maxMiB } = getRetentionPolicy()
  function cap(n) {
    const change = { kind: 'limits', limits: { days, maxEvents: n, maxMiB } }
    changeRetention(change, changeRetention(change))
  }
  try {
    cap(2)
    let conversation_id
    for (let turn = 1; turn <= 6; turn++) {
      const response = await fetch(`${url}/api/agents/support`, {
        method: 'POST',
        body: JSON.stringify({ conversation_id, message: 'test' }),
      })
      const reply = await response.json()
      expect(reply.completed).toBe(turn === 6)
      conversation_id = reply.conversation_id
      expect(countEvents()).toBe(2)
    }
  } finally {
    cap(maxEvents)
  }
})
