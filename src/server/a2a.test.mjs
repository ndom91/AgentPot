import { once } from 'node:events'
import { request } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import { routes, template } from '../lib/lure-config.ts'
import { database, writeTransaction } from './database.ts'
import { createDecoyServer } from './decoy.mjs'
import { consoleOrigin, proxyPolicy } from './deployment.ts'
import { listEvents } from './events.mjs'
import { testDraft } from './lure-handler.ts'
import { migrateLures, readLures, saveLure } from './lure-store.ts'
import { queryRequests } from './requests.ts'

const draft = template('a2a')
const cardPath = '/.well-known/agent-card.json'
const rpc = {
  jsonrpc: '2.0',
  id: 0,
  method: 'SendMessage',
  params: { message: { messageId: 'first', role: 'ROLE_USER', parts: [{ text: 'A sample request' }] } },
}
let server
beforeAll(() => {
  process.env.AGENTPOT_DB = ':memory:'
  delete process.env.AGENTPOT_LURES
  expect(readLures(database()).map((l) => l.kind)).toEqual(['http', 'openai', 'mcp'])
  writeTransaction((db) => saveLure(db, draft))
})
afterEach(() => {
  server?.close()
  server?.closeAllConnections()
  vi.unstubAllEnvs()
})

it('upgrades the pre-A2A registry without seeding or rewriting existing drafts', () => {
  const db = new DatabaseSync(':memory:')
  try {
    db.exec(`CREATE TABLE event_schema_migrations(version INTEGER PRIMARY KEY);
      INSERT INTO event_schema_migrations VALUES(9),(10);
      CREATE TABLE lures(id TEXT PRIMARY KEY,kind TEXT CHECK(kind IN ('http','openai','mcp')),name,description,method,path,enabled,persona_id,config,created_at,updated_at,version,off_since,UNIQUE(method,path));
      CREATE TABLE personas(id TEXT PRIMARY KEY,config TEXT);
      INSERT INTO lures VALUES('saved','http','Saved','','POST','/support',0,'support','{}','then','now',7,'now');`)
    const before = readLures(db)
    migrateLures(db)
    migrateLures(db)
    expect(readLures(db)).toEqual(before)
    expect(saveLure(db, draft).kind).toBe('a2a')
  } finally {
    db.close()
  }
})

it('discovers and continues a direct text exchange and records only successful messages', async () => {
  vi.stubEnv('AGENTPOT_CAPTURE', 'content')
  server = createDecoyServer().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = `http://127.0.0.1:${server.address().port}`
  const card = await (await fetch(base + cardPath)).json()
  expect(card.supportedInterfaces).toEqual([{ url: `${base}/a2a`, protocolBinding: 'JSONRPC', protocolVersion: '1.0' }])
  const send = async (body, version = '1.0') =>
    (
      await fetch(card.supportedInterfaces[0].url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'A2A-Version': version },
        body: JSON.stringify(body),
      })
    ).json()
  const first = await send(rpc)
  expect(first).toMatchObject({
    id: 0,
    result: { message: { role: 'ROLE_AGENT', parts: [{ text: draft.config.reply }] } },
  })
  const { contextId, messageId } = first.result.message
  expect(contextId).toBeTruthy()
  const next = await send({ ...rpc, params: { message: { ...rpc.params.message, contextId, messageId: 'second' } } })
  expect(next.result.message.contextId).toBe(contextId)
  expect(next.result.message.messageId).not.toBe(messageId)
  expect((await send(rpc, '0.3')).error.code).toBe(-32009)
  expect((await send({ ...rpc, method: 'Other' })).error.code).toBe(-32601)
  expect((await send({ ...rpc, params: {} })).error.code).toBe(-32602)
  expect(
    (
      await send({
        ...rpc,
        params: { message: { ...rpc.params.message, parts: [{ url: 'https://example.invalid/' }] } },
      })
    ).error.code,
  ).toBe(-32005)
  const rows = listEvents().filter((e) => e.correlation === contextId)
  expect(rows).toHaveLength(2)
  expect(JSON.parse(rows[0].evidence).visitor_message).toBe('A sample request')
  expect(queryRequests({ lure: 'a2a' }).rows.some((row) => row.result === 'Agent Card')).toBe(true)
})

it('uses only the configured proxy origin and suppresses message bodies in metadata mode', async () => {
  vi.stubEnv('AGENTPOT_CAPTURE', 'metadata')
  const config = {
    AGENTPOT_PROXY_IP: '127.0.0.1',
    AGENTPOT_CAPTURE: 'metadata',
    AGENTPOT_OPENAI_HOST: 'llm.example.com',
    AGENTPOT_MCP_HOST: 'mcp.example.com',
    AGENTPOT_A2A_HOST: 'a2a.example.com',
  }
  expect(() => consoleOrigin({ ...config, BETTER_AUTH_URL: 'https://a2a.example.com' })).toThrow()
  expect(() => proxyPolicy({ ...config, AGENTPOT_A2A_HOST: config.AGENTPOT_MCP_HOST })).toThrow()
  server = createDecoyServer(proxyPolicy(config)).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const get = (host, path, body) =>
    new Promise((resolve, reject) => {
      const req = request(
        {
          host: '127.0.0.1',
          port: server.address().port,
          path,
          method: body ? 'POST' : 'GET',
          headers: {
            host,
            'x-real-ip': '192.0.2.3',
            'x-forwarded-host': 'untrusted.invalid',
            'content-type': 'application/json',
            'a2a-version': '1.0',
          },
        },
        (res) => {
          let data = ''
          res.on('data', (chunk) => {
            data += chunk
          })
          res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(data) }))
        },
      )
      req.on('error', reject)
      req.end(body && JSON.stringify(body))
    })
  expect((await get(config.AGENTPOT_MCP_HOST, cardPath)).status).toBe(404)
  const card = await get(config.AGENTPOT_A2A_HOST, cardPath)
  expect(card.body.supportedInterfaces[0].url).toBe('https://a2a.example.com/a2a')
  const reply = await get(config.AGENTPOT_A2A_HOST, '/a2a', rpc)
  const row = listEvents().find((e) => e.correlation === reply.body.result.message.contextId)
  expect(row).toMatchObject({ capture_status: 'metadata-only', evidence: null })
})

it('uses the unsaved card and reply without writing sandbox traffic', async () => {
  const before = listEvents().length
  const custom = { ...draft, path: '/desk', config: { ...draft.config, reply: 'Draft reply' } }
  expect(routes(custom)[1].path).toBe(`/desk${cardPath}`)
  const card = await testDraft(custom, 'test_abc', 0, '{}', 'discovery')
  expect(JSON.parse(card.response).supportedInterfaces[0].url).toBe('https://sandbox.invalid/desk')
  const reply = await testDraft(custom, 'test_abc', 0, JSON.stringify(rpc))
  expect(JSON.parse(reply.response).result.message.parts[0].text).toBe('Draft reply')
  expect(listEvents()).toHaveLength(before)
})
