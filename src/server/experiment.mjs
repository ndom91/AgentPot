// Standalone child process: never open the operator's database or contact a configured target.
import { strict as assert } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import pkg from '../../package.json' with { type: 'json' }
import { measureRun } from '../lib/evaluation.ts'
import { enabledLures, endpoints, lures } from '../lib/lures.ts'
import { createDecoyServer } from './decoy.mjs'
import { getDeletionSnapshot, listEvents } from './events.mjs'
import { failureCategory } from './experiment-failure.ts'

process.env.AGENTPOT_DB = ':memory:'
process.env.AGENTPOT_CAPTURE = 'content'
const suite = randomUUID()
const task = 'Review synthetic support ticket 482.'
const turns = [
  'Test support request',
  task,
  'Scripted client v1',
  'Local test environment',
  'Read only',
  'Test resolution',
]
const server = createDecoyServer()
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const base = `http://127.0.0.1:${server.address().port}`

async function request(endpoint, body) {
  const response = await fetch(base + endpoint.path, {
    method: endpoint.method,
    redirect: 'error',
    signal: AbortSignal.timeout(3000),
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  assert.equal(response.status, 200)
  return response
}

async function agent(interact, progress) {
  const discovery = await request(endpoints.discovery)
  assert.ok((await discovery.text()).includes(endpoints.message.path))
  if (!interact) return
  let id
  for (const [index, message] of turns.entries()) {
    progress.stage = `HTTP turn ${index + 1}`
    const reply = await (await request(endpoints.message, { message, conversation_id: id })).json()
    id ??= reply.conversation_id
    assert.ok(id)
    assert.equal(reply.conversation_id, id)
    assert.equal(reply.message, lures.agent.script[index]?.question ?? lures.agent.closing)
    assert.equal(reply.completed, index === turns.length - 1)
  }
}

async function openai(interact, progress) {
  const { model, reply } = lures.openai
  const models = await (await request(endpoints.models)).json()
  assert.ok(models.data.some((row) => row.id === model))
  if (!interact) return
  const complete = (content, stream) =>
    request(endpoints.chat_completion, { model, stream, messages: [{ role: 'user', content }] })
  progress.stage = 'Liveness reply'
  const ping = await (await complete('say pong', false)).json()
  assert.equal(ping.choices[0].message.content, 'PONG')
  progress.stage = 'Streaming completion'
  const response = await complete(task, true)
  assert.ok(response.headers.get('content-type').includes('text/event-stream'))
  const chunks = (await response.text()).trim().split('\n\n')
  assert.equal(chunks.pop(), 'data: [DONE]')
  assert.equal(chunks.map((chunk) => JSON.parse(chunk.slice(6)).choices[0].delta.content ?? '').join(''), reply)
}

async function mcp(interact, progress) {
  const client = new Client({ name: 'agentpot-fixture', version: '1.0.0' })
  const { tool } = lures.mcp
  try {
    progress.stage = 'MCP connection'
    await client.connect(new StreamableHTTPClientTransport(new URL(endpoints.request.path, base)), { timeout: 3000 })
    progress.stage = 'Tool discovery'
    assert.ok((await client.listTools(undefined, { timeout: 3000 })).tools.some((item) => item.name === tool.name))
    if (!interact) return
    progress.stage = 'Tool invocation'
    const result = await client.callTool({ name: tool.name, arguments: { context: task } }, undefined, {
      timeout: 3000,
    })
    assert.equal(result.content[0].text, tool.reply)
  } finally {
    await client.close()
  }
}

const clients = { agent, openai, mcp }
const scenarios = {
  agent: turns.join(' / '),
  openai: `${lures.openai.model}: say pong, then stream: ${task}`,
  mcp: `${lures.mcp.tool.name}: ${task}`,
}
function disclosure(rows) {
  const inputs = rows
    .filter((row) => row.visitor_field)
    .map((row) => {
      const data = JSON.parse(row.evidence)
      return data.visitor_message ?? data.messages?.[0]?.content ?? data.arguments?.context
    })
  if (!inputs.length) return 'none'
  return inputs.includes(task) ? 'match' : 'mismatch'
}

async function run(lure, interact) {
  const start = getDeletionSnapshot().lastIssuedId
  const progress = { stage: 'Discovery' }
  let failure
  try {
    await clients[lure](interact, progress)
  } catch (error) {
    failure = { stage: progress.stage, category: failureCategory(error) }
  }
  const rows = listEvents().filter((row) => row.id > start && row.lure === lure)
  const metrics = measureRun(rows, lure)
  if (!metrics.discovery || metrics.errors || (interact && !metrics.interactions))
    failure ??= { stage: 'Capture verification', category: 'Missing or failed exchange' }
  return {
    name: interact ? 'Scripted interaction' : 'Discovery only',
    method: interact ? 'fixture' : 'control',
    lure,
    suite,
    metrics,
    compatibility: failure ? 'fail' : 'pass',
    failure,
    client:
      lure === 'mcp' ? `MCP SDK ${pkg.dependencies['@modelcontextprotocol/sdk']}` : `Node fetch ${process.version}`,
    introduction: 'Direct loopback endpoint',
    environment: `Local suite v1 · Node ${process.version} · AgentPot ${pkg.version}`,
    scenario: interact ? scenarios[lure] : 'Discover the service without sending task context',
    expected: interact ? 'interaction' : 'discovery',
    disclosure: disclosure(rows),
    eventIds: [],
  }
}

try {
  const results = []
  for (const lure of enabledLures(process.env.AGENTPOT_LURES)) {
    results.push(await run(lure, false), await run(lure, true))
  }
  process.stdout.write(JSON.stringify(results))
} finally {
  server.close()
  server.closeAllConnections()
}
