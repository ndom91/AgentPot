import { beforeEach, expect, it, vi } from 'vitest'
import { eventListFilters } from '../lib/requests'
import { groupSessions, sharedSource } from '../lib/sessions'
import { getConversation } from './conversation-detail'
import { database } from './database'
import { fixtureRequest } from './overview.fixtures'
import { exportRequests, queryRequests } from './requests'
import { sessionPage } from './session-list'

const now = Date.parse('2026-12-13T01:00:00Z')
const agent = { 'User-Agent': 'sample/1' }
beforeEach(() => {
  vi.stubEnv('AGENTPOT_DB', ':memory:')
  vi.stubEnv('AGENTPOT_LURES', 'agent,mcp,openai')
  database().exec('DELETE FROM events')
})

it('counts grouped Events without a session in the identical window, including 404s and partial records', () => {
  const at = new Date(now).toISOString()
  const before = new Date(now - 86400001).toISOString()
  const edge = new Date(now - 86400000).toISOString()
  fixtureRequest(before, 'unmatched', { status: 404 })
  fixtureRequest(edge, 'unmatched', { status: 404 })
  fixtureRequest(at, 'agent', { operation: 'message', correlation: 'kept' })
  fixtureRequest(at, 'agent', { operation: 'message', correlation: 'test_hidden' })
  fixtureRequest(at, 'agent', { operation: 'discovery' })
  fixtureRequest(at, 'openai', { operation: 'chat_completion', correlation: 'completion' })
  fixtureRequest(at, 'mcp', { operation: 'request', meta: { session: 'reported' } })
  fixtureRequest(at, 'mcp', { operation: 'request' })
  const partial = fixtureRequest(at, 'agent', { operation: 'message', correlation: 'partial' })
  database().prepare('DELETE FROM events WHERE id=?').run(partial)
  const { unsessioned, sessions } = sessionPage({ window: '24h' }, now)
  expect(unsessioned).toMatchObject({ total: 4, events: 7, byLure: { unmatched: 1, openai: 1, agent: 1, mcp: 1 } })
  const filters = eventListFilters({
    window: 'all',
    from: unsessioned?.from,
    until: unsessioned?.until,
    session: 'none',
  })
  const events = queryRequests(filters, now)
  expect(events.count).toBe(unsessioned?.total)
  expect([...exportRequests(filters, false, now)].map((r) => r.key)).toEqual(events.rows.map((r) => r.key))
  expect(events.rawCount).toBe(7)
  expect(sessions).toHaveLength(3)
  for (const row of sessions) expect(queryRequests({ window: 'all', session: row.key }, now).count).toBe(1)
})

it('keeps individual sessions in UTC bursts, chaining exactly 30 seconds but not crossing midnight', () => {
  for (const [i, seconds] of [61, 31, 1, 0, -1, -32].entries()) {
    fixtureRequest(new Date(now - 3600000 + seconds * 1000).toISOString(), 'agent', {
      operation: 'message',
      correlation: `session-${i}`,
      meta: { headers: i === 3 ? {} : agent },
      evidence: { visitor_message: `<em>AP-482</em> ${'😀'.repeat(240)}` },
    })
  }
  const { sessions } = sessionPage({}, now)
  const days = groupSessions(sessions)
  expect(days.map((d) => d.bursts.map((b) => b.length))).toEqual([[4], [1, 1]])
  expect(sharedSource(days[0].bursts[0])).toBe(false)
  expect(sharedSource(sessions.slice(0, 3))).toBe(true)
  expect(sharedSource([sessions[0], { ...sessions[1], peer: 'other' }])).toBe(false)
  expect(Array.from(sessions[0].firstInput.text ?? '')).toHaveLength(200)
  expect(sessions[0].firstInput.mentions[0]).toMatchObject({ kind: 'Ticket', offsets: [[4, 10]] })
})

it('scopes MCP identifiers to the lure, previews compact arguments and filters on last activity', () => {
  const at = new Date(now - 240000).toISOString()
  const meta = { session: 'shared', headers: agent }
  fixtureRequest(at, 'mcp', { meta: { ...meta, rpcMethod: 'tools/list', tools: ['lookup'] } })
  fixtureRequest(at, 'mcp', {
    operation: 'tool_call',
    meta: { ...meta, rpcMethod: 'tools/call', requestedTool: 'lookup' },
    evidence: { arguments: { id: 'AP-42' }, response: 'not in list' },
  })
  const other = fixtureRequest(at, 'mcp', { meta: { ...meta, rpcMethod: 'initialize' } })
  database().prepare('UPDATE events SET lure_id=? WHERE id=?').run('second', other)
  fixtureRequest(new Date(now - 2 * 86400000).toISOString(), 'mcp', { meta: { session: 'older' } })
  const data = sessionPage({ window: '24h', lure: 'mcp' }, now)
  expect(data.sessions).toHaveLength(1)
  const [row] = data.sessions
  expect(row).toMatchObject({
    state: 'Open',
    calls: 2,
    firstInput: { text: 'tools/call lookup {"id":"AP-42"}' },
    progressSummary: 'tools/list · lookup',
  })
  expect(JSON.stringify(row)).not.toContain('not in list')
  const detail = getConversation(row.key, '', now, 1, { window: '24h', lure: 'mcp' })
  expect(detail?.interaction).toMatchObject({ args: '{\n  "id": "AP-42"\n}', status: 200 })
  expect(detail?.position).toMatchObject({ total: 1, position: 1 })
  expect(data.wider).toBe('7d')
  expect(queryRequests({ session: row.key, window: 'all' }, now).count).toBe(2)
  expect(sessionPage({ state: 'expired' }, now).sessions.map((r) => r.id)).toEqual(['older'])
  expect(sessionPage({ state: 'open' }, now).sessions).toHaveLength(2)
  expect(sessionPage({ q: 'shared' }, now).unsessioned).toBeUndefined()
})
