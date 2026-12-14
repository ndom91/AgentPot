import { once } from 'node:events'
import { request } from 'node:http'
import { afterEach, expect, it, vi } from 'vitest'
import { limits } from '../lib/lures'
import { database } from './database'
import { createDecoyServer } from './decoy.mjs'
import { consoleOrigin, consoleProxy, privateBind, proxiedDecoy, proxyPolicy } from './deployment'

const config = {
  AGENTPOT_PROXY_IP: '127.0.0.1',
  AGENTPOT_OPENAI_HOST: 'llm.example.com',
  AGENTPOT_MCP_HOST: 'mcp.example.com',
  AGENTPOT_CAPTURE: 'metadata',
}
let server
afterEach(() => {
  server?.close()
  vi.unstubAllEnvs()
})

async function start(policy = proxyPolicy(config)) {
  vi.stubEnv('AGENTPOT_DB', ':memory:')
  vi.stubEnv('AGENTPOT_CAPTURE', 'metadata')
  server = createDecoyServer(policy).listen(0, '127.0.0.1')
  await once(server, 'listening')
  database().exec('DELETE FROM events')
}

function send(host, path, ip, body, extra = {}) {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: '127.0.0.1',
        port: server.address().port,
        path,
        method: body ? 'POST' : 'GET',
        headers: {
          host,
          'x-real-ip': ip,
          'x-forwarded-for': '192.0.2.99',
          authorization: 'private-test-header',
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          ...extra,
        },
      },
      (res) => {
        res.resume()
        res.on('end', () => resolve(res.statusCode))
      },
    )
    req.on('error', reject)
    req.end(body && JSON.stringify(body))
  })
}

it('requires a single trusted remote proxy for a private listener', () => {
  const bind = { AGENTPOT_BIND_IP: '10.0.0.20', AGENTPOT_PROXY_IP: '10.0.0.10' }
  expect(privateBind({})).toBeNull()
  expect(privateBind(bind)).toBe('10.0.0.20')
  for (const ip of ['', '0.0.0.0', '::', '172.32.0.1', '10.0.0.0/24', '10.0.0.300']) {
    expect(() => privateBind({ ...bind, AGENTPOT_BIND_IP: ip })).toThrow()
    expect(() => privateBind({ ...bind, AGENTPOT_PROXY_IP: ip })).toThrow()
  }
  expect(() => privateBind({ AGENTPOT_BIND_IP: bind.AGENTPOT_BIND_IP })).toThrow()
  expect(() => privateBind({ ...bind, AGENTPOT_PROXY_IP: bind.AGENTPOT_BIND_IP })).toThrow()
})

it('requires a separate, exact private proxy address on the Compose console bridge', () => {
  expect(consoleProxy({ ...config, AGENTPOT_CONSOLE_PROXY_IP: '172.30.82.3' })).toBe('172.30.82.3')
  for (const ip of [undefined, '172.30.82.0/29', '0.0.0.0', '192.0.2.1']) {
    expect(() => consoleProxy({ ...config, AGENTPOT_CONSOLE_PROXY_IP: ip })).toThrow()
  }
})

it('keeps the HTTPS operator origin separate from all decoys', () => {
  const origin = (BETTER_AUTH_URL) => consoleOrigin({ ...config, BETTER_AUTH_URL })
  expect(origin('http://127.0.0.1:3000')).toBeNull()
  expect(origin('https://console.example.com/')).toBe('https://console.example.com')
  for (const url of [
    'http://console.example.com',
    'https://console.example.com/path',
    'https://llm.example.com:8443',
    'https://mcp.example.com',
  ])
    expect(() => origin(url)).toThrow()
})

it('enables proxy checks without changing the bare-metal bind address', () => {
  vi.stubEnv('AGENTPOT_CONTAINER', undefined)
  vi.stubEnv('AGENTPOT_PROXY_IP', undefined)
  expect(proxiedDecoy()).toBe(false)
  vi.stubEnv('AGENTPOT_PROXY_IP', '::1')
  expect(proxiedDecoy()).toBe(true)
})

it('fails closed on ambiguous deployment settings', () => {
  for (const override of [
    { AGENTPOT_HTTP_HOST: 'MCP.EXAMPLE.COM' },
    { AGENTPOT_OPENAI_HOST: 'https://llm.example.com' },
    { AGENTPOT_PROXY_IP: '*' },
    { AGENTPOT_CAPTURE: '' },
    { AGENTPOT_TRUST_CLOUDFLARE: 'yes' },
  ])
    expect(() => proxyPolicy({ ...config, ...override })).toThrow()
})

it('rejects direct connections even with valid proxy headers', async () => {
  await start(proxyPolicy({ ...config, AGENTPOT_PROXY_IP: '192.0.2.1' }))
  expect(await send('llm.example.com', '/v1/models', '192.0.2.3')).toBe(403)
  expect(database().prepare('SELECT count(*) n FROM events').get().n).toBe(0)
})

it('separates hosts, canonicalizes peers and omits credentials and prompts', async () => {
  await start()
  const ip = '2001:db8:0::1'
  expect(await send('other.example.com', '/', ip)).toBe(421)
  expect(await send('llm.example.com', '/v1/models', '192.0.2.1, 192.0.2.2')).toBe(400)
  expect(await send('mcp.example.com', '/v1/models', ip)).toBe(404)
  expect(await send('llm.example.com', '/mcp', ip)).toBe(404)
  expect(await send('llm.example.com', '/', ip)).toBe(404)
  expect(await send('mcp.example.com', '/mcp', ip, { jsonrpc: '2.0', id: 1, method: 'tools/list' })).toBe(200)
  expect(
    await send('LLM.example.com:443', '/v1/chat/completions?private-query', ip, {
      model: 'support-model',
      messages: [{ role: 'user', content: 'private-prompt' }],
    }),
  ).toBe(200)
  const rows = database().prepare('SELECT * FROM events').all()
  expect(rows.length).toBeGreaterThan(0)
  expect(rows.every((row) => row.source === '2001:db8::1' && row.evidence === null)).toBe(true)
  expect(JSON.stringify(rows)).not.toMatch(/private-|192\.0\.2\.99|x-real-ip/i)
})

it('limits aggregate traffic before writing more evidence', async () => {
  await start()
  const previous = limits.globalRequestsPerMinute
  try {
    limits.globalRequestsPerMinute = 2
    for (const i of [1, 2, 3])
      expect(await send('llm.example.com', '/unknown', `192.0.2.${i}`)).toBe(i === 3 ? 429 : 404)
    expect(database().prepare('SELECT count(*) n FROM events').get().n).toBe(2)
  } finally {
    limits.globalRequestsPerMinute = previous
  }
})

it('stores the country of the proxied peer, never of a forwarding header', async () => {
  await start()
  expect(await send('mcp.example.com', '/mcp', '8.8.8.8', { jsonrpc: '2.0', id: 1, method: 'tools/list' })).toBe(200)
  expect(await send('mcp.example.com', '/mcp', '192.0.2.5', { jsonrpc: '2.0', id: 1, method: 'tools/list' })).toBe(200)
  const countries = database()
    .prepare(
      "SELECT source,json_extract(request_meta,'$.country') AS country FROM events WHERE operation='http_request'",
    )
    .all()
  expect(countries).toEqual([
    { source: '8.8.8.8', country: 'US' },
    { source: '192.0.2.5', country: null },
  ])
})

it('takes the visitor from CF-Connecting-IP only when a Cloudflare edge connected', async () => {
  const list = { jsonrpc: '2.0', id: 1, method: 'tools/list' }
  const visitor = { 'cf-connecting-ip': '8.8.8.8' }
  const sources = () =>
    database()
      .prepare("SELECT source FROM events WHERE operation='http_request' ORDER BY id")
      .all()
      .map((row) => row.source)
  await start(proxyPolicy({ ...config, AGENTPOT_TRUST_CLOUDFLARE: '1' }))
  expect(await send('mcp.example.com', '/mcp', '104.16.0.1', list, visitor)).toBe(200)
  expect(await send('mcp.example.com', '/mcp', '2606:4700::1', list, visitor)).toBe(200)
  expect(await send('mcp.example.com', '/mcp', '203.0.113.7', list, visitor)).toBe(200)
  expect(await send('mcp.example.com', '/mcp', '104.16.0.1', list)).toBe(400)
  expect(await send('mcp.example.com', '/mcp', '104.16.0.1', list, { 'cf-connecting-ip': '8.8.8.8, 1.1.1.1' })).toBe(
    400,
  )
  expect(sources()).toEqual(['8.8.8.8', '8.8.8.8', '203.0.113.7'])
  expect(JSON.stringify(database().prepare('SELECT * FROM events').all())).not.toMatch(/104\.16\.0\.1|cf-connecting/i)
  server.close()
  await start()
  expect(await send('mcp.example.com', '/mcp', '104.16.0.1', list, visitor)).toBe(200)
  expect(sources()).toEqual(['104.16.0.1'])
})
