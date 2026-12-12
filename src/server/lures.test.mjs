import { once } from 'node:events'
import { beforeAll, expect, it } from 'vitest'
import { problems, template } from '../lib/lure-config.ts'
import { getConversation } from './conversation-detail'
import { querySessions } from './conversations'
import { database, writeTransaction } from './database.ts'
import { createDecoyServer } from './decoy.mjs'
import { activity } from './lure-activity'
import { testDraft } from './lure-handler.ts'
import { migrateLures, readLures, removeLure, saveLure } from './lure-store.ts'
import { queryRequests } from './requests'

beforeAll(() => {
  process.env.AGENTPOT_DB = ':memory:'
  process.env.AGENTPOT_LURES = 'agent'
})
it('imports once and serves the next request from SQLite while pinning existing scripts', async () => {
  const db = database()
  const [agent] = readLures(db)
  expect(readLures(db)).toHaveLength(1)
  const server = createDecoyServer().listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const send = (l, body = {}) =>
      fetch(`http://127.0.0.1:${server.address().port}${l.path}`, { method: 'POST', body: JSON.stringify(body) })
    const first = await (await send(agent)).json()
    agent.config.script[1].question = 'Updated second question'
    agent.config.script[0].question = 'Updated first question'
    agent.config.script[0].name = 'Updated label'
    const updated = writeTransaction((db) => saveLure(db, agent))
    expect(() => writeTransaction((db) => saveLure(db, agent))).toThrow('changed')
    expect((await (await send(agent, first)).json()).reply).toContain('harness')
    const second = await (await send(agent)).json()
    expect(second.reply).toBe('Updated first question')
    const off = writeTransaction((db) => saveLure(db, { ...updated, enabled: false }))
    expect((await send(off)).status).toBe(404)
    expect(() => writeTransaction((db) => saveLure(db, template('http')))).toThrow('already owns')
    expect(activity(db, agent.id, Date.now()).requests).toBe(3)
    writeTransaction((db) => removeLure(db, off.id, off.version, off.name))
    migrateLures(db)
    expect(readLures(db)).toHaveLength(0)
    expect((await send(agent)).status).toBe(404)
    expect(queryRequests({ lureId: agent.id }).rows[0].label).toContain('(deleted)')
    expect(querySessions({ lureId: agent.id }).sessions[0].label).toContain('(deleted)')
    expect(getConversation(second.conversation_id)).toMatchObject({
      state: 'Expired',
      script: expect.arrayContaining([expect.objectContaining({ name: 'Updated label' })]),
    })
    expect(queryRequests({ lure: 'unmatched' }).count).toBe(2)
  } finally {
    server.close()
    server.closeAllConnections()
  }
})
it('keeps overlapping visitor session IDs separate and counts rejections in the six-hour buckets', async () => {
  const db = database()
  const pair = ['/one', '/two'].map((path) => writeTransaction((db) => saveLure(db, { ...template('mcp'), path })))
  const server = createDecoyServer().listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    for (const l of pair) {
      const post = (accept) =>
        fetch(`http://127.0.0.1:${server.address().port}${l.path}`, {
          method: 'POST',
          headers: { accept, 'content-type': 'application/json', 'mcp-session-id': 'shared' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
        })
      expect((await post('application/json')).status).toBe(406)
      expect((await post('application/json, text/event-stream')).status).toBe(200)
    }
    for (const l of pair) {
      const a = activity(db, l.id, Date.now())
      expect(a).toMatchObject({ requests: 2, rejected: 1, sessions: 1, buckets: [...Array(27).fill(0), 2] })
      const [session] = querySessions({ lureId: l.id }).sessions
      expect(getConversation(session.key).requests).toHaveLength(2)
    }
  } finally {
    server.close()
    server.closeAllConnections()
  }
})
it('uses unsaved static responses for all protocols without touching evidence or sessions', async () => {
  const db = database()
  const counts = () =>
    db
      .prepare(
        `SELECT (SELECT count(*) FROM events) events,(SELECT count(*) FROM conversations) sessions,(SELECT count(*) FROM conversation_turns) turns,total_changes() writes`,
      )
      .get()
  const before = counts()
  const run = async (d, input) => JSON.parse((await testDraft(d, 'test_deadbeef', 0, JSON.stringify(input))).response)
  const http = template('http')
  http.config.intro = 'Draft intro'
  expect(await run(http, { message: 'hello' })).toMatchObject({
    conversation_id: 'test_deadbeef',
    reply: 'Draft intro',
  })
  const api = template('openai')
  api.config.reply = 'Draft completion'
  expect((await run(api, { messages: [], stream: true })).choices[0].message.content).toBe('Draft completion')
  const mcp = template('mcp')
  mcp.config.tools[0].reply = 'Draft tool'
  const call = (context) =>
    run(mcp, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'review_task', arguments: { context } } })
  expect((await call('')).error.code).toBe(-32602)
  expect((await call('fixture')).result.content[0].text).toBe('Draft tool')
  expect(counts()).toEqual(before)
})
it('rejects duplicate tools, invalid lengths and replies that exceed the stream budget', () => {
  const m = template('mcp')
  m.config.tools[1].name = m.config.tools[0].name
  m.config.tools[0].params[0].limit = 65537
  expect(Object.keys(problems(m, []))).toHaveLength(2)
  const o = template('openai')
  o.config.delay = 5000
  expect(problems(o, [])['config.delay']).toContain('10 seconds')
})
