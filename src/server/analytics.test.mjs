import { once } from 'node:events'
import { beforeEach, expect, it, vi } from 'vitest'
import { day, evidence, iso, previousRange } from '../lib/analytics'
import { coverage, queryAnalytics, retained } from './analytics'
import { database } from './database'
import { createDecoyServer } from './decoy.mjs'
import { heartbeat, listenerStopped } from './events.mjs'
import { dropOff, journeys } from './journeys'
import { exportRequests, queryRequests } from './requests'

const start = Date.UTC(2026, 11, 6)
const q = { from: iso(start), to: iso(start + day), bucket: 'hour', compare: 1 }
const now = start + day
beforeEach(() => {
  process.env.AGENTPOT_DB = ':memory:'
  process.env.AGENTPOT_LURES = 'agent,mcp,openai,a2a'
  database().exec('DELETE FROM events;DELETE FROM listener_gaps;DELETE FROM listener')
})
function hit(lure, method, { peer = '192.0.2.1', ms = 0, status = 200, id = null, detail = '', ...meta } = {}) {
  const db = database(),
    request = crypto.randomUUID()
  const insert =
    db.prepare(`INSERT INTO events(timestamp,lure,lure_id,operation,source,request_id,detail,correlation,http_status,request_meta)
    VALUES(?,?,?,?,?,?,?,?,?,?)`)
  const args = [iso(start + ms), lure, lure === 'unmatched' ? null : lure]
  if (method) insert.run(...args, method, peer, request, detail, id, null, null)
  return insert.run(...args, 'http_request', peer, request, '', null, status, JSON.stringify(meta)).lastInsertRowid
}
it('counts grouped requests, returning IPs, answered messages, rates and depth in half-open windows', () => {
  hit('agent', 'discovery', { ms: -day / 2 })
  hit('agent', 'message', { id: 'a', started: true, detail: 'question 1', hasMessage: false })
  hit('agent', 'message', { id: 'a', ms: 1, detail: 'question 2', hasMessage: true })
  hit('agent', 'message', { id: 'a', ms: 2, detail: 'completed', hasMessage: true })
  hit('openai', 'completion', { detail: 'streaming' })
  hit('openai', 'chat_completion', { followUp: true })
  hit('mcp', null, { session: 's', rpcMethod: 'tools/call', rpcResult: true, toolError: true })
  hit('mcp', null, { session: 's', rpcMethod: 'tools/call', rpcResult: true })
  hit('a2a', 'message', { id: 'ctx', rpcMethod: 'SendMessage', started: true, rpcResult: true })
  hit('a2a', 'message', { id: 'ctx', rpcMethod: 'SendMessage', started: false, rpcResult: true })
  hit('unmatched', null, { peer: '192.0.2.2', status: 404 })
  hit('openai', 'completion', { ms: day })
  const data = queryAnalytics(q, now)
  expect(data.metrics.current).toMatchObject({
    requests: 10,
    sources: 2,
    interactions: 7,
    returning: 1,
    depth: 5 / 3,
    errorRate: 10,
    lureRate: 0,
  })
  expect(previousRange(q)).toEqual({ from: iso(start - day), to: q.from })
  expect(data.metrics.previous).toMatchObject({ coverage: day / 2, requests: 1 })
  expect(data.funnels.http.map((s) => s.count)).toEqual([0, 1, 1, 1, 1])
  expect(data.funnels.a2a.map((s) => s.count)).toEqual([0, 1, 1])
  expect(data.funnels.openai.map((s) => s.count)).toEqual([0, 2, 1, 1])
  for (const [measure, n] of [
    [undefined, 10],
    ['errors', 1],
    ['interactions', 7],
    ['returning', 9],
  ]) {
    expect(queryRequests({ ...evidence(q), measure }, now).count).toBe(n)
  }
})
it('never joins by IP or by an unreturned server-issued MCP session; drill-down uses the same step membership', () => {
  hit('mcp', null, { rpcMethod: 'initialize', issuedSession: true, session: 'unused' })
  hit('mcp', null, { rpcMethod: 'tools/list' })
  hit('mcp', null, { rpcMethod: 'tools/call', rpcResult: true })
  const unlinked = queryAnalytics(q, now)
  expect(unlinked.hasLinkedMcp).toBe(false)
  expect(unlinked.funnels.mcp.map((s) => s.count)).toEqual([1, 1, 1])
  expect(unlinked.metrics.current.depth).toBeNull()
  hit('mcp', null, { session: 'listed', rpcMethod: 'tools/list' })
  hit('mcp', null, { session: 'direct', rpcMethod: 'tools/call', rpcResult: true })
  const { current } = retained(q)
  const sessions = journeys(current).sessions
  const linked = queryAnalytics(q, now)
  expect(linked.hasLinkedMcp).toBe(true)
  const mcp = linked.funnels.mcp
  expect(mcp[2]).toMatchObject({ direct: 1, converted: 0 })
  expect(mcp[1].lost).toBe(1)
  expect(dropOff(sessions, { reached: 'list', notReached: 'invoke' }).map((s) => s.id)).toEqual(['listed'])
})
it('excludes synthetic and reviewed traffic, counts a reviewed request only once, labels evidence', () => {
  hit('agent', 'message', { id: 'test_fake' })
  const id = hit('openai', 'completion')
  database().exec(`INSERT INTO evaluations VALUES(5,'now','{}'),(6,'now','{}');
    INSERT INTO evaluation_links VALUES(5,${id - 1}),(6,${id})`)
  const data = queryAnalytics(q, now)
  expect(data.metrics.current.requests).toBe(0)
  expect(data.experiments).toEqual({ ids: [5, 6], requests: 1 })
  expect(queryRequests(evidence(q), now).count).toBe(0)
  const include = { ...q, experiments: 'include' }
  expect(queryAnalytics(include, now).buckets[0].experimentRequests).toBe(1)
  expect(queryRequests(evidence(include), now).rows[0].result).toContain('R-005, R-006')
})
it('retains only eligible source and A2A context history before the comparison window', () => {
  const message = { id: 'ctx', rpcMethod: 'SendMessage', rpcResult: true }
  const id = hit('a2a', 'message', { ...message, started: true, ms: -3 * day })
  database().exec(`INSERT INTO evaluations VALUES(27,'now','{}');
    INSERT INTO evaluation_links VALUES(27,${id - 1})`)
  hit('a2a', 'message', { ...message, started: false, ms: -day })
  hit('a2a', 'message', { ...message, started: false })
  const report = queryAnalytics(q, now)
  expect(report.metrics.previous.returning).toBe(0)
  expect(report.metrics.current.returning).toBe(1)
  const excluded = retained(q)
  expect(journeys(excluded.current, excluded.prior).sessions[0].direct).toBe('context')
  const included = { ...q, experiments: 'include' }
  expect(queryAnalytics(included, now).metrics.previous.returning).toBe(1)
  const history = retained(included)
  expect(journeys(history.current, history.prior).sessions[0].direct).not.toBe('context')
})
it('keeps experiment and metric restrictions when suggesting which filter to remove', () => {
  const id = hit('openai', 'completion')
  database().exec(`INSERT INTO evaluations VALUES(7,'now','{}'); INSERT INTO evaluation_links VALUES(7,${id})`)
  hit('openai', 'models')
  const filters = { ...evidence(q), measure: 'interactions' }
  const page = queryRequests(filters, now)
  expect(page.count).toBe(0)
  expect(page.relaxed).toEqual(
    expect.arrayContaining([
      { filter: 'measure', count: 1 },
      { filter: 'experiments', count: 1 },
      { filter: 'until', count: 0 },
    ]),
  )
  expect([...exportRequests(filters, false, now)]).toHaveLength(0)
  expect([...exportRequests({ ...filters, experiments: 'include' }, false, now)]).toHaveLength(1)
})
it('matches historical requests without instance IDs in drill-downs, returning sources and exports', () => {
  hit('openai', 'models', { ms: -1 })
  hit('openai', 'completion')
  database().exec('UPDATE events SET lure_id=NULL')
  const scope = { ...q, lure: 'openai' }
  const filters = { ...evidence(scope), measure: 'returning' }
  expect(queryAnalytics(scope, now).metrics.current.returning).toBe(1)
  expect(queryRequests(filters, now).count).toBe(1)
  expect([...exportRequests(filters, false, now)]).toHaveLength(1)
})
it('distinguishes gaps and pre-retention time from observed empty buckets, and suppresses thin distributions', () => {
  hit('agent', 'discovery', { ms: 3600000 })
  const gap = { start: start + 7200000, end: start + 10800000 }
  database().prepare('INSERT INTO listener_gaps VALUES (?,?)').run(gap.start, gap.end)
  const data = queryAnalytics(q, now)
  expect(data.gaps).toEqual([gap])
  expect(data.buckets.slice(0, 4).map((b) => b.requests)).toEqual([null, 1, null, 0])
  expect(coverage(start, now, start + 3600000, [gap])).toBe(day - 7200000)
  expect(data.metrics.previous).toBeNull()
  expect(data.metrics.current.returning).toBeNull()
  expect(data.breakdowns.depth.insufficient.need).toBe(20)
  expect(data.breakdowns.duration.values).toEqual([])
})

it('records downtime across a listener restart rather than inferring it from low traffic', () => {
  hit('agent', 'discovery')
  const clock = vi.spyOn(Date, 'now')
  try {
    clock.mockReturnValue(start)
    heartbeat('a', 'localhost', start, null)
    clock.mockReturnValue(start + 3600000)
    listenerStopped('a', 'localhost')
    clock.mockReturnValue(start + 7200000)
    heartbeat('b', 'localhost', Date.now(), null)
    expect(queryAnalytics(q, Date.now()).gaps).toEqual([{ start: start + 3600000, end: start + 7200000 }])
  } finally {
    clock.mockRestore()
  }
})
it('measures activity per session, not per peer, at the distribution threshold', () => {
  for (let i = 0; i < 20; i++) {
    const meta = { session: `session-${i}`, rpcMethod: 'tools/call', rpcResult: true }
    hit('mcp', null, meta)
    hit('mcp', null, { ...meta, ms: 10000 })
  }
  const { breakdowns, funnels } = queryAnalytics(q, now)
  expect(breakdowns.depth.values).toEqual([0, 20, 0, 0, 0, 0])
  expect(breakdowns.duration.values).toEqual([0, 0, 20, 0, 0, 0])
  expect(funnels.mcp[3]).toMatchObject({ count: 20, converted: 1 })
})
it('flags a short spike without interactions but not a uniformly busy range', () => {
  for (let i = 0; i < 24; i++) hit('unmatched', null, { ms: i * 3600000, status: 404 })
  expect(queryAnalytics(q, now).spikes).toEqual([])
  for (let i = 0; i < 80; i++) hit('unmatched', null, { ms: 3600000, status: 404 })
  const data = queryAnalytics(q, now)
  expect(data.spikes).toEqual([{ start: 1, end: 1 }])
  expect(data.buckets[1].requests).toBe(81)
  expect(data.lures.find((l) => l.kind === 'unmatched').errors).toBe(100)
})
it('agrees with Events on real loopback requests, including metadata-only traffic', async () => {
  const server = createDecoyServer().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const from = iso(Date.now() - 1000)
  const send = async (path, body, headers = {}) => {
    const response = await fetch(`http://127.0.0.1:${server.address().port}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    })
    expect(response.status).toBe(200)
    return response.json()
  }
  try {
    database().exec("UPDATE retention SET captureMode='metadata'")
    const first = await send('/api/agents/support', {})
    await send('/api/agents/support', { conversation_id: first.conversation_id, message: 'hello' })
    await send('/v1/chat/completions', {
      model: 'support-model',
      messages: [
        { role: 'assistant', content: 'hello' },
        { role: 'user', content: 'help' },
      ],
    })
    await send(
      '/a2a',
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'SendMessage',
        params: { message: { messageId: 'example', role: 'ROLE_USER', parts: [{ text: 'hello' }] } },
      },
      { 'A2A-Version': '1.0' },
    )
    const range = { from, to: iso(Date.now() + 1000), bucket: '10m' }
    const data = queryAnalytics(range)
    expect(data.metrics.current).toMatchObject({ requests: 4, interactions: 3, sources: 1, linked: 2 })
    expect(data.funnels.openai[2].count).toBe(1)
    for (const l of data.lures) {
      const filters = { ...range, protocol: l.kind, lure: l.id }
      const scoped = queryAnalytics(filters)
      expect(scoped.metrics.current.requests).toBe(queryRequests(evidence(filters)).count)
      expect(scoped.metrics.current.interactions).toBe(
        queryRequests({ ...evidence(filters), measure: 'interactions' }).count,
      )
    }
  } finally {
    database().exec("UPDATE retention SET captureMode='content'")
    server.close()
    server.closeAllConnections()
  }
})
