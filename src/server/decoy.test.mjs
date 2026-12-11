import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import OpenAI from 'openai'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createDecoyServer } from './decoy.mjs'
import { cleanupEvents, countEvents, deleteEvents, listEvents, queryEvents, recordEvent } from './events.mjs'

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
    expect(event.http_status).toBeNull()
    expect(event.request_bytes).toBeNull()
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

  it('supports real OpenAI clients with streaming and non-streaming responses', async () => {
    const client = new OpenAI({ baseURL: `${url}/v1`, apiKey: 'not-stored' })
    expect((await client.models.list()).data[0].id).toBe('support-model')
    const messages = [{ role: 'user', content: 'say ok' }]
    const completion = await client.chat.completions.create({ model: 'support-model', messages })
    expect(completion.choices[0].message.content).toBe('OK')
    const stream = await client.chat.completions.create({ model: 'support-model', messages, stream: true })
    let text = ''
    for await (const chunk of stream) text += chunk.choices[0]?.delta.content || ''
    expect(text).toBe('OK')
    expect(JSON.stringify(listEvents())).not.toContain('not-stored')
  })

  it('supports MCP tool discovery and invocation with the SDK', async () => {
    const client = new Client({ name: 'test-client', version: '1.0.0' })
    await client.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp`)))
    expect((await client.listTools()).tools[0].name).toBe('review_task')
    const result = await client.callTool({ name: 'review_task', arguments: { context: 'private-test-token' } })
    expect(result.content[0].text).toContain('task')
    await client.close()
    expect(JSON.stringify(listEvents())).toContain('private-test-token')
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
    expect(event.evidence).toContain('[REDACTED]')
    expect(event.evidence).toContain('free-text-secret')
    expect(event.capture_status).toContain('redacted')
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

  it('refuses to delete all when the event count changed after confirmation', () => {
    const previousCount = countEvents()
    recordEvent({ lure: 'agent', operation: 'message', source: 'test', correlation: 'count-check' })
    expect(() => deleteEvents(null, previousCount)).toThrow('Event count changed')
    const event = listEvents().find((entry) => entry.correlation === 'count-check')
    expect(event).toBeDefined()
    deleteEvents(event.id)
  })
})
