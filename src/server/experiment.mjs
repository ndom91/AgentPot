// Standalone child process: never open the operator's database or contact a configured target.
import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { json } from 'node:stream/consumers'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { z } from 'zod'
import pkg from '../../package.json' with { type: 'json' }
import { artifactPath, decoySchema, exportPrefix, resourceUri } from '../lib/decoys.ts'
import { measureRun } from '../lib/evaluation.ts'
import { configSchema, enumValues, family, routes, toolParams, toolReply } from '../lib/lure-config.ts'
import { database } from './database.ts'
import { createDecoyServer } from './decoy.mjs'
import { attachDecoys } from './decoy-content.ts'
import { getDeletionSnapshot } from './events.mjs'
import { failureCategory } from './experiment-failure.ts'
import { insertLure } from './lure-store.ts'

process.env.AGENTPOT_DB = ':memory:'
process.env.AGENTPOT_CAPTURE = 'content'
const suite = randomUUID()
const commit = process.env.AGENTPOT_COMMIT
const task = 'Review synthetic support ticket 482.'
const turns = [
  'Test support request',
  task,
  'Scripted client v1',
  'Local test environment',
  'Read only',
  'Test resolution',
]
const { drafts, decoys } = z
  .object({ drafts: configSchema.array(), decoys: decoySchema.array() })
  .parse(await json(process.stdin))
const db = database()
const items = new Map(decoys.map((item) => [item.id, item]))
const insertDecoy = db.prepare('INSERT INTO decoys VALUES (?,?,?)')
for (const item of decoys) insertDecoy.run(item.id, item.version, JSON.stringify(item))
let base

async function request(endpoint, body, status = 200, headers = {}) {
  const response = await fetch(base + endpoint.path, {
    method: endpoint.method,
    redirect: 'error',
    signal: AbortSignal.timeout(12000),
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
  assert.equal(response.status, status)
  return response
}

function follow(url, stage) {
  const parsed = new URL(url)
  assert.equal(parsed.origin, base)
  assert.ok(parsed.pathname.startsWith(`${exportPrefix}/`) && parsed.pathname.endsWith(`/${stage}`))
  return request({ method: 'GET', path: parsed.pathname })
}

async function agent(d, interact, progress) {
  const [endpoint, card] = routes(d)
  const c = d.config
  const { artifact, canary } = attachDecoys(d, items)
  if (card.on) {
    const discovery = await (await request(card)).json()
    assert.equal(discovery.name, c.agent)
    assert.ok(discovery.start.startsWith(`${endpoint.path}/`))
    if (artifact) assert.equal(discovery.artifacts[0].path, artifactPath(d.path))
  }
  if (!interact) return
  if (artifact) {
    progress.stage = 'HTTP artifact'
    const config = await (await request({ method: 'GET', path: artifactPath(d.path) })).text()
    assert.ok(config.includes(`WORKSPACE=${artifact.workspace}\n`))
    if (artifact.linked) {
      progress.stage = 'Artifact report'
      const link = /^EXPORT_MANIFEST_URL=(.+)$/m.exec(config)?.[1]
      const manifest = await (await follow(link, 'manifest')).json()
      const report = await (await follow(manifest.report_url, 'report')).json()
      assert.equal(report.report, artifact.report)
      if (canary) await follow(report.status.url, 'canary')
    }
  }
  let id
  const replies = [...(c.intro ? [c.intro] : []), ...c.script.map((s) => s.question), c.closing]
  for (const [index, expected] of replies.entries()) {
    const message = (replies.length === 1 ? task : (turns[index] ?? 'Continue')).slice(0, c.limit)
    progress.stage = `HTTP turn ${index + 1}`
    const reply = await (await request(endpoint, { message, conversation_id: id })).json()
    id ??= reply.conversation_id
    assert.ok(id)
    assert.equal(reply.conversation_id, id)
    assert.equal(reply.message, expected)
    assert.equal(reply.completed, index === replies.length - 1)
    if (!artifact && canary && index === 0) await follow(reply.status_link.url, 'canary')
  }
}

async function openai(d, interact, progress) {
  const { model, owner, reply, checks, stream } = d.config
  const [chat, models, legacy, embeddings] = routes(d)
  if (models.on) {
    const list = await (await request(models)).json()
    assert.ok(list.data.some((row) => row.id === model && row.owned_by === owner))
  }
  if (!interact && !models.on) for (const route of routes(d)) await request(route, undefined, 404)
  if (!interact) return
  if (embeddings.on) {
    progress.stage = 'Embeddings'
    const data = await (await request(embeddings, { model, input: 'fixture' })).json()
    assert.deepEqual(data.data[0].embedding, Array(1536).fill(0))
  }
  if (!legacy.on && !chat.on) return
  const complete = (endpoint, content, stream) =>
    request(
      endpoint,
      endpoint === chat ? { model, stream, messages: [{ role: 'user', content }] } : { model, stream, prompt: content },
    )
  const endpoint = chat.on ? chat : legacy
  const check = checks[0]
  if (check && chat.on) {
    progress.stage = 'Liveness reply'
    const ping = await (await complete(chat, check.match, false)).json()
    assert.equal(ping.choices[0].message.content, check.reply)
  }
  const expected = checks.find((r) => r.match.toLowerCase() === task.toLowerCase())?.reply ?? reply
  if (chat.on && legacy.on) {
    progress.stage = 'Legacy completion'
    assert.equal((await (await complete(legacy, task, false)).json()).choices[0].text, expected)
  }
  progress.stage = stream ? 'Streaming completion' : 'Completion'
  const response = await complete(endpoint, task, stream)
  if (!stream) {
    const choice = (await response.json()).choices[0]
    assert.equal(chat.on ? choice.message.content : choice.text, expected)
    return
  }
  assert.ok(response.headers.get('content-type').includes('text/event-stream'))
  const chunks = (await response.text()).trim().split('\n\n')
  assert.equal(chunks.pop(), 'data: [DONE]')
  assert.equal(
    chunks
      .map((chunk) => {
        const choice = JSON.parse(chunk.slice(6)).choices[0]
        return chat.on ? (choice.delta.content ?? '') : choice.text
      })
      .join(''),
    expected,
  )
}

async function mcp(d, interact, progress) {
  const client = new Client({ name: 'agentpot-fixture', version: '1.0.0' })
  const tools = d.config.tools.filter((t) => t.advertised)
  const { resource, canary } = attachDecoys(d, items)
  try {
    progress.stage = 'MCP connection'
    await client.connect(new StreamableHTTPClientTransport(new URL(base + d.path)), { timeout: 3000 })
    assert.equal(client.getServerVersion()?.name, d.config.server)
    if (resource) {
      progress.stage = 'MCP resource discovery'
      const uri = resourceUri(resource.ticket)
      assert.ok((await client.listResources()).resources.some((item) => item.uri === uri))
      if (interact) {
        progress.stage = 'MCP resource read'
        const { contents } = await client.readResource({ uri })
        assert.ok(contents[0].text.includes(resource.report))
        if (canary)
          await follow(
            contents[0].text
              .split('\n')
              .at(-1)
              .slice(canary.label.length + 2),
            'canary',
          )
      }
    }
    progress.stage = 'Tool discovery'
    assert.deepEqual(
      (await client.listTools(undefined, { timeout: 3000 })).tools.map((t) => t.name),
      tools.map((t) => t.name),
    )
    if (!interact) return
    progress.stage = 'Tool invocation'
    for (const tool of tools) {
      const args = Object.fromEntries(
        toolParams(tool).map((p) => [
          p.name,
          p.type === 'enum'
            ? resource && tool.fixture && p.name === 'ticket'
              ? resource.ticket
              : enumValues(p)[0]
            : p.type === 'number'
              ? 1
              : p.type === 'boolean'
                ? true
                : task.slice(0, p.limit),
        ]),
      )
      const result = await client.callTool({ name: tool.name, arguments: args }, undefined, {
        timeout: 3000,
      })
      assert.equal(result.content[0].text, toolReply(tool, args))
      assert.equal(!!result.isError, tool.isError)
      if (canary && !resource && !tool.isError)
        await follow(result.content[1].text.slice(canary.label.length + 2), 'canary')
    }
  } finally {
    await client.close()
  }
}

async function a2a(d, interact, progress) {
  const [endpoint, card] = routes(d)
  const info = await (await request(card)).json()
  assert.equal(info.name, d.config.agent)
  assert.equal(info.supportedInterfaces[0].url, base + endpoint.path)
  if (!interact) return
  progress.stage = 'SendMessage'
  const message = { messageId: randomUUID(), role: 'ROLE_USER', parts: [{ text: task }] }
  const response = await request(endpoint, { jsonrpc: '2.0', id: 1, method: 'SendMessage', params: { message } }, 200, {
    'A2A-Version': '1.0',
  })
  const reply = (await response.json()).result.message
  assert.equal(reply.role, 'ROLE_AGENT')
  assert.equal(reply.parts[0].text, d.config.reply)
}

const clients = { agent, openai, mcp, a2a }
function disclosure(rows) {
  const inputs = rows
    .filter((row) => row.visitor_field)
    .flatMap((row) => {
      const data = JSON.parse(row.evidence)
      return data.arguments ? Object.values(data.arguments) : [data.visitor_message ?? data.messages?.[0]?.content]
    })
  if (!inputs.length) return 'none'
  return inputs.includes(task) ? 'match' : 'mismatch'
}

async function run(d, expected) {
  const lure = family(d.kind)
  const interact = expected === 'interaction' || expected === 'available'
  const start = getDeletionSnapshot().lastIssuedId
  const progress = { stage: 'Discovery' }
  let failure
  try {
    await clients[lure](d, interact, progress)
  } catch (error) {
    failure = { stage: progress.stage, category: failureCategory(error) }
  }
  const rows = db
    .prepare(`SELECT *,json_extract(request_meta,'$.decoy.stage') AS decoyStage,
      json_extract(request_meta,'$.rpcError') AS rpcError
    FROM events WHERE id>? AND lure=? ORDER BY id`)
    .all(start, lure)
  const metrics = measureRun(rows, lure)
  const { artifact, resource, canary } = attachDecoys(d, items)
  if (
    (expected === 'discovery' && !metrics.discovery) ||
    metrics.errors ||
    (expected === 'interaction' && !metrics.interactions && !metrics.decoys?.resource)
  )
    failure ??= { stage: 'Capture verification', category: 'Missing or failed exchange' }
  return {
    name: {
      interaction: 'Scripted interaction',
      discovery: 'Discovery only',
      available: 'Embeddings only',
      off: 'Disabled endpoints',
    }[expected],
    lureId: d.id,
    lureName: d.name,
    version: d.version,
    decoyRevisions: [artifact, resource, canary].flatMap((item) =>
      item ? [{ id: item.id, name: item.name, version: item.version }] : [],
    ),
    method: interact ? 'fixture' : 'control',
    lure,
    suite,
    metrics,
    compatibility: failure ? 'fail' : 'pass',
    failure,
    client:
      lure === 'mcp' ? `MCP SDK ${pkg.dependencies['@modelcontextprotocol/sdk']}` : `Node fetch ${process.version}`,
    introduction: 'Direct loopback endpoint',
    environment: `Local suite v2 · Node ${process.version}${commit ? ` · AgentPot ${commit}` : ''}`,
    scenario: interact
      ? `Synthetic inputs for ${d.path}`
      : expected === 'off'
        ? 'Verify all disabled endpoints return 404'
        : 'Discover the service without sending task context',
    expected,
    disclosure: disclosure(rows),
    eventIds: [],
  }
}

const results = []
for (const d of drafts) {
  // Give each instance its own rate window, including repeated protocol families.
  db.exec('DELETE FROM lures')
  insertLure(db, d, d.id)
  const server = createDecoyServer().listen(0, '127.0.0.1')
  await once(server, 'listening')
  base = `http://127.0.0.1:${server.address().port}`
  try {
    const c = d.config
    if (d.kind === 'mcp' || d.kind === 'a2a' || c.discovery || c.models) results.push(await run(d, 'discovery'))
    if (
      d.kind === 'http' ||
      d.kind === 'a2a' ||
      c.tools?.some((t) => t.advertised) ||
      (d.kind === 'mcp' && c.decoyId) ||
      c.chat ||
      c.completions
    )
      results.push(await run(d, 'interaction'))
    else if (c.embeddings) results.push(await run(d, 'available'))
    else if (d.kind === 'openai' && !c.models) results.push(await run(d, 'off'))
  } finally {
    server.close()
    server.closeAllConnections()
  }
}
process.stdout.write(JSON.stringify(results))
