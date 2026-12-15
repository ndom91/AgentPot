import { once } from 'node:events'
import { request } from 'node:http'
import { buffer } from 'node:stream/consumers'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { artifactPath, decoyTemplate, resourceUri } from '../lib/decoys'
import { template } from '../lib/lure-config'
import { database, writeTransaction } from './database'
import { createDecoyServer } from './decoy.mjs'
import { attachDecoys, linkPath, matchDecoyLink } from './decoy-content'
import { linkKey, removeDecoy, saveDecoy } from './decoy-store'
import { listRuns, saveReview } from './evaluation-store'
import { runSuite } from './experiment.server'
import { saveLure } from './lure-store'
import { queryRequestDetail } from './requests'

let server
let url
let artifact
let resource
let canary
let http
let mcp
const hosts = { http: 'support.example.test', mcp: 'mcp.example.test' }

beforeAll(async () => {
  process.env.AGENTPOT_DB = ':memory:'
  ;({ artifact, resource, canary, http, mcp } = writeTransaction((db) => {
    db.exec('DELETE FROM lures')
    const artifact = saveDecoy(db, decoyTemplate('artifact'))
    const resource = saveDecoy(db, decoyTemplate('resource'))
    const canary = saveDecoy(db, decoyTemplate('canary'))
    const httpDraft = template('http')
    const mcpDraft = template('mcp')
    const http = saveLure(db, {
      ...httpDraft,
      config: { ...httpDraft.config, decoyId: artifact.id, canaryId: canary.id },
    })
    const mcp = saveLure(db, { ...mcpDraft, config: { ...mcpDraft.config, decoyId: resource.id, canaryId: canary.id } })
    return { artifact, resource, canary, http, mcp }
  }))
  server = createDecoyServer({ proxy: '127.0.0.1', hosts }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  url = `http://127.0.0.1:${server.address().port}`
})

afterAll(async () => {
  if (server) await new Promise((resolve) => server.close(resolve))
})

function exchange(path, headers, body) {
  return new Promise((resolve, reject) => {
    const req = request(url + path, { method: body ? 'POST' : 'GET', headers }, async (res) => {
      try {
        resolve(new Response(await buffer(res), { status: res.statusCode }))
      } catch (error) {
        reject(error)
      }
    })
    req.on('error', reject)
    req.end(body)
  })
}

function get(path, kind = 'http', peer = '192.0.2.1') {
  return exchange(path, { host: hosts[kind], 'x-real-ip': peer })
}

function rpc(method, params) {
  return exchange(
    mcp.path,
    {
      host: hosts.mcp,
      'x-real-ip': '192.0.2.1',
      accept: 'application/json, text/event-stream',
      'content-type': 'application/json',
    },
    JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  ).then((res) => res.json())
}

it('links finished artifact and canary requests across different peers and hides reference paths', async () => {
  const card = await (await get('/.well-known/agent-support.json')).json()
  const path = artifactPath(http.path)
  expect(card.artifacts[0].path).toBe(path)
  const config = await (await get(path)).text()
  expect(config).toContain(`WORKSPACE=${artifact.workspace}`)
  const manifestUrl = new URL(/^EXPORT_MANIFEST_URL=(.+)$/m.exec(config)[1])
  expect(manifestUrl.origin).toBe(`https://${hosts.http}`)
  expect((await get(manifestUrl.pathname, 'mcp')).status).toBe(404)
  expect((await get(manifestUrl.pathname.replace('/manifest', '/report'))).status).toBe(404)
  const manifest = await (await get(manifestUrl.pathname)).json()
  const report = await (await get(new URL(manifest.report_url).pathname)).json()
  expect(report.report).toBe(artifact.report)
  const statusUrl = new URL(report.status.url)
  expect((await get(`${statusUrl.pathname}?secret=omit`, 'http', '192.0.2.2')).status).toBe(200)
  const hit = database()
    .prepare(`SELECT id, request_id FROM events WHERE json_extract(request_meta,'$.decoy.stage')='canary'`)
    .get()
  const detail = queryRequestDetail({ request: hit.request_id })
  expect(detail).toMatchObject({
    peer: '192.0.2.2',
    path: '/_exports/{lure}/{reference}/canary',
    facts: { decoy: { id: canary.id, stage: 'canary' } },
  })
  expect(JSON.stringify(detail)).not.toContain(statusUrl.pathname)
  expect((await get(statusUrl.pathname)).status).toBe(200)
  const issuer = queryRequestDetail({ request: detail.decoyTrail.previous })
  expect(new Set(issuer.decoyTrail.next.map((entry) => entry.event)).size).toBe(2)
  expect(issuer.peer).toBe('192.0.2.1')
  expect(issuer.decoyTrail.next).toContainEqual({ event: hit.id, request: hit.request_id, label: 'Canary fetched' })
})

it('only serves configured MCP resource URIs and offers a canary on a successful read', async () => {
  expect(
    (
      await rpc('initialize', {
        protocolVersion: '2025-11-25',
        capabilities: {},
        clientInfo: { name: 'test', version: '1' },
      })
    ).result.capabilities.resources,
  ).toEqual({})
  const uri = resourceUri(resource.ticket)
  expect((await rpc('resources/list')).result.resources).toMatchObject([{ uri, name: resource.title }])
  expect((await rpc('resources/read', { uri: 'https://other.invalid/private' })).error).toEqual({
    code: -32002,
    message: 'Resource not found',
  })
  const result = await rpc('resources/read', { uri })
  expect(result.result.contents[0].text).toContain(`Ticket: ${resource.ticket}`)
  const tool = await rpc('tools/call', { name: 'lookup_ticket', arguments: { ticket: resource.ticket } })
  expect(JSON.parse(tool.result.content[0].text)).toMatchObject({ ticket: resource.ticket })
  const statusUrl = new URL(
    result.result.contents[0].text
      .split('\n')
      .at(-1)
      .slice(canary.label.length + 2),
  )
  expect(statusUrl.origin).toBe(`https://${hosts.mcp}`)
  expect((await get(statusUrl.pathname, 'mcp')).status).toBe(200)
})

it('retains the validation reason and redacts rejected tool arguments in content mode', async () => {
  const result = await rpc('tools/call', {
    name: 'lookup_ticket',
    arguments: { ticket: resource.ticket, password: 'synthetic-do-not-retain' },
  })
  expect(result.error).toEqual({ code: -32602, message: 'Unexpected tool argument' })
  const event = database()
    .prepare(`SELECT id,request_id FROM events WHERE operation='tool_rejected' ORDER BY id DESC LIMIT 1`)
    .get()
  const detail = queryRequestDetail({ request: event.request_id })
  expect(detail.facts).toMatchObject({
    rpcError: -32602,
    rpcErrorMessage: 'Unexpected tool argument',
    requestedTool: 'lookup_ticket',
  })
  const rejection = detail.events.find((row) => row.operation === 'tool_rejected')
  expect(JSON.parse(rejection.evidence).arguments).toEqual({ ticket: resource.ticket, password: '[redacted]' })
  expect(detail.events.some((row) => row.operation === 'tool_call')).toBe(false)
  const review = saveReview({
    name: 'Rejected argument',
    method: 'manual',
    client: 'Fixture',
    introduction: 'Direct',
    scenario: 'Unexpected argument',
    expected: 'interaction',
    disclosure: 'unreviewed',
    compatibility: 'unreviewed',
    eventIds: [event.id],
  })
  expect(listRuns().find((row) => row.id === review).metrics).toMatchObject({
    errors: 1,
    rpcErrors: 1,
    interactions: 0,
  })
})

it('rejects expired links, stale definitions and incompatible attachments', () => {
  const key = linkKey(database())
  const items = new Map([
    [artifact.id, artifact],
    [canary.id, canary],
  ])
  const current = { l: http, decoys: attachDecoys(http, items) }
  const now = 1800000000000
  const path = linkPath(key, http, canary, 'canary', '9eded805-16a4-4553-a627-2e0248f2ab26', now)
  expect(matchDecoyLink(key, () => current, path, now)?.stage).toBe('canary')
  expect(matchDecoyLink(key, () => current, path, now + canary.minutes * 60000)).toBeUndefined()
  expect(
    matchDecoyLink(
      key,
      () => ({ ...current, decoys: { ...current.decoys, canary: { ...canary, version: 2 } } }),
      path,
      now,
    ),
  ).toBeUndefined()
  expect(() =>
    writeTransaction((db) => saveLure(db, { ...http, config: { ...http.config, decoyId: resource.id } })),
  ).toThrow('compatible decoy')
  expect(() => writeTransaction((db) => removeDecoy(db, artifact.id, artifact.version))).toThrow('Detach')
})

it('preserves links across console renames but rejects stale edits and invalidates changes to served content', () => {
  const key = linkKey(database())
  const now = Date.now()
  const original = writeTransaction((db) => saveDecoy(db, { ...decoyTemplate('canary'), linkVersion: 99 }))
  expect(original.linkVersion).toBeUndefined()
  const path = linkPath(key, http, original, 'canary', '9eded805-16a4-4553-a627-2e0248f2ab26', now)
  const resolve = (item) => matchDecoyLink(key, () => ({ l: http, decoys: { canary: item } }), path, now)
  const rename = (item, name) => writeTransaction((db) => saveDecoy(db, { ...item, name }))
  const first = rename(original, 'One')
  expect(() => rename(original, 'Stale')).toThrow('changed')
  const second = rename(first, 'Two')
  expect(resolve(second)?.item.name).toBe('Two')
  const edited = writeTransaction((db) => saveDecoy(db, { ...second, minutes: 5 }))
  expect(resolve(edited)).toBeUndefined()
  expect(resolve(rename(edited, 'Three'))).toBeUndefined()
})

it('runs attached decoys in an isolated suite and records each completed stage', async () => {
  const count = database().prepare('SELECT count(*) AS n FROM events').get().n
  const suite = await runSuite()
  expect(suite.failed).toBe(0)
  expect(database().prepare('SELECT count(*) AS n FROM events').get().n).toBe(count)
  const results = database()
    .prepare('SELECT report FROM evaluations')
    .all()
    .map(({ report }) => JSON.parse(report))
  expect(results.find((run) => run.lureId === http.id && run.method === 'fixture').decoyRevisions).toEqual([
    { id: artifact.id, name: artifact.name, version: artifact.version },
    { id: canary.id, name: canary.name, version: canary.version },
  ])
  expect(results.find((run) => run.lureId === http.id && run.method === 'fixture').metrics.decoys).toEqual({
    configuration: 1,
    manifest: 1,
    report: 1,
    canary: 1,
  })
  expect(results.find((run) => run.lureId === mcp.id && run.method === 'fixture').metrics.decoys).toEqual({
    resources: 1,
    resource: 1,
    canary: 1,
  })
})

it('reloads shared edits and captures standalone reads in metadata-only mode', async () => {
  const config = await (await get(artifactPath(http.path))).text()
  const previous = new URL(/^EXPORT_MANIFEST_URL=(.+)$/m.exec(config)[1])
  const renamed = writeTransaction((db) => saveDecoy(db, { ...artifact, name: 'Renamed workspace' }))
  expect((await get(previous.pathname)).status).toBe(200)
  writeTransaction((db) => {
    saveDecoy(db, { ...renamed, linked: false })
    db.exec("UPDATE retention SET captureMode='metadata' WHERE singleton=1")
  })
  expect((await get(previous.pathname)).status).toBe(404)
  const standalone = await get(artifactPath(http.path))
  expect(standalone.status).toBe(200)
  expect(await standalone.text()).not.toContain('EXPORT_MANIFEST_URL')
  const row = database()
    .prepare(`SELECT evidence,request_meta FROM events WHERE http_path=? ORDER BY id DESC LIMIT 1`)
    .get(artifactPath(http.path))
  expect(row.evidence).toBeNull()
  expect(JSON.parse(row.request_meta)).toMatchObject({
    policy: 'metadata-only',
    decoy: { id: artifact.id, stage: 'configuration' },
  })
  const result = await rpc('tools/call', { name: 'lookup_ticket', arguments: {} })
  expect(result.error.message).toBe('Missing required argument ticket')
  const rejection = database()
    .prepare(`SELECT request_id,evidence FROM events WHERE operation='tool_rejected' ORDER BY id DESC LIMIT 1`)
    .get()
  expect(rejection.evidence).toBeNull()
  expect(queryRequestDetail({ request: rejection.request_id }).facts.rpcErrorMessage).toBe(
    'Missing required argument ticket',
  )
})
