import { beforeEach, expect, it, vi } from 'vitest'
import { template } from '../lib/lure-config'
import { hourFilter, hourKey, sessionScope } from '../lib/overview'
import { eventListFilters } from '../lib/requests'
import { retained } from './analytics'
import { database } from './database'
import { journeys } from './journeys'
import { testDraft } from './lure-handler'
import { queryHour, queryOverview } from './overview'
import { fixtureRequest, fixtureTime, overviewFixture } from './overview.fixtures'
import { queryRequests } from './requests'

const now = new Date('2026-01-03T12:00:00Z')

beforeEach(() => {
  vi.stubEnv('AGENTPOT_DB', ':memory:')
  vi.stubEnv('AGENTPOT_LURES', 'agent,openai,mcp')
  database().exec('DELETE FROM events')
})

it('groups retained activity by UTC day and preserves the start of an ongoing session', () => {
  database().exec(`
    INSERT INTO events(timestamp,lure,operation,source,detail,correlation,visitor_field,evidence) VALUES
    ('2025-12-27T23:59:59.999Z','agent','message','','','a',NULL,NULL),
    ('2025-12-28T00:00:00.000Z','agent','message','','','a','visitor_message','{"visitor_message":"hello"}'),
    ('2026-01-03T00:00:00.000Z','agent','message','','','a','visitor_message','{"visitor_message":"hi"}'),
    ('2026-01-03T01:00:00.000Z','agent','message','','','b','visitor_message','{"visitor_message":null}'),
    ('2026-01-03T02:00:00.000Z','mcp','tool_call','','',NULL,'arguments','[TRUNCATED]'),
    ('2026-01-03T03:00:00.000Z','openai','chat_completion','','',NULL,'messages','{"messages":[{}]}');
    INSERT INTO evaluations(timestamp,report) VALUES ('2026-01-03','{}');
    INSERT INTO evaluation_links SELECT evaluations.id,events.id FROM evaluations CROSS JOIN events WHERE correlation='a';
  `)
  expect(queryOverview('7d', now).stats).toMatchObject({
    events: 5,
    eventsToday: 4,
    sessions: 2,
    startedToday: 1,
    fromRuns: 1,
    inputs: 3,
    httpSessions: 1,
  })
  expect(queryOverview('24h', now).stats).toMatchObject({ events: 4, inputs: 2, startedToday: 1 })
  expect(queryOverview('30d', now).stats.events).toBe(6)
})

it('scopes counts, captured inputs and rejection details to the selected UTC hour', () => {
  const message = { operation: 'message', correlation: 'ongoing', evidence: { visitor_message: 'hello' } }
  fixtureRequest('2026-01-03T09:59:59.999Z', 'agent', message)
  fixtureRequest('2026-01-03T10:00:00.000Z', 'agent', message)
  fixtureRequest('2026-01-03T10:01:00.000Z', 'agent', message)
  fixtureRequest('2026-01-03T10:09:00.000Z', 'agent', { ...message, correlation: 'metadata-only', evidence: undefined })
  fixtureRequest('2026-01-03T10:59:59.999Z', 'unmatched', { status: 404 })
  fixtureRequest('2026-01-03T11:00:00.000Z', 'unmatched', { status: 405 })
  const { hours, range, stats } = queryOverview('24h', now)
  const index = hours.length - 24 + 10
  expect(hours[index]).toMatchObject({
    events: 4,
    sessions: 2,
    startedThisHour: 1,
    inputs: 2,
    httpSessions: 1,
    interactions: 3,
    rejected: 1,
    statuses: { 404: 1 },
    byLure: { unrouted: 1 },
  })
  expect(hours[index - 1]).toMatchObject({ sessions: 1, startedThisHour: 1, inputs: 1, httpSessions: 1 })
  expect(hours[index + 1]).toMatchObject({ sessions: 0, inputs: 0, statuses: { 405: 1 } })
  expect(stats).toMatchObject({ events: 6, sessions: 2, inputs: 3, httpSessions: 1, rejected: 2 })
  expect(queryRequests(eventListFilters(hourFilter(range, index))).count).toBe(4)
  const detail = queryHour('2026-01-03T10', '24h', now)
  expect(detail).toMatchObject({ ...hours[index], share: 67 })
  expect(detail?.minutes).toHaveLength(60)
  expect(detail?.minutes.filter(Boolean)).toEqual([1, 1, 1, 1])
  expect(detail?.minutes[59]).toBe(1)
  expect(queryHour('2026-01-03T13', '24h', now)).toBeNull()
  expect(queryHour('2026-01-02T11', '24h', now)).toBeNull()
})

it('counts all HTTP errors but returns only the latest ten without evidence', () => {
  const insert = database().prepare(`INSERT INTO events(timestamp,lure,operation,source,detail,http_status,evidence)
    VALUES (?, 'unmatched','http_request','','',?,'private')`)
  for (const status of [200, 200, 200, 200, 200, 400, 404, 404, 404, 413, 500]) insert.run(now.toISOString(), status)
  const summary = queryOverview('7d', now)
  expect(summary.stats.rejected).toBe(6)
  expect(summary.stats.statuses[0]).toEqual({ status: 404, n: 3 })
  expect(summary.tail.map((r) => r.status)).toEqual([500, 413, 404, 404, 404, 400, 200, 200, 200, 200])
  expect(JSON.stringify(summary)).not.toContain('private')
})

it.each(['24h', '7d', '30d'] as const)(
  'reconciles %s with grouped Events including partial hours and UTC boundaries',
  (period) => {
    overviewFixture('top')
    fixtureRequest('2026-12-11T16:41:10.999Z', 'unmatched', { status: 404 })
    fixtureRequest('2026-12-11T16:41:11.000Z', 'unmatched', { status: 404 })
    fixtureRequest('2026-12-12T13:00:00.000Z', 'agent', {
      operation: 'message',
      correlation: '72a93945',
      inputTime: '2026-12-12T12:59:59.990Z',
      evidence: { visitor_message: 'ok' },
    })
    fixtureRequest('2026-12-12T16:41:11.001Z', 'unmatched', { status: 405 })
    const { hours, range, lures, unrouted, stats } = queryOverview(period, fixtureTime)
    const events = queryRequests({ window: 'all', from: range.from, until: range.until })
    expect(stats.events).toBe(period === '24h' ? 83 : 84)
    expect(stats.events).toBe(events.count)
    for (const key of ['events', 'sessions', 'inputs', 'rejected'] as const) {
      expect(stats.bars[key]).toHaveLength(period === '24h' ? 24 : range.days)
      expect(stats.bars[key].reduce((a, b) => a + b, 0)).toBe(stats[key])
    }
    const filters = { window: 'all' as const, from: range.from, until: range.until }
    expect(queryRequests({ ...filters, measure: 'inputs' }).count).toBe(stats.inputs)
    expect(queryRequests({ ...filters, measure: 'errors' }).count).toBe(stats.rejected)
    const scope = sessionScope(range)
    const { current, prior } = retained(scope)
    expect(journeys(current, prior, scope.source).sessions).toHaveLength(stats.sessions)
    expect(hours).toHaveLength(period === '24h' ? 48 : period === '7d' ? 168 : 720)
    expect(hours.reduce((sum, h) => sum + h.events, 0)).toBe(stats.events)
    expect(hours.reduce((sum, h) => sum + h.rejected, 0)).toBe(stats.rejected)
    expect(hours.filter((h) => h.interactions).map((h) => h.hour)).toEqual([18, 12, 13])
    for (const [i, h] of hours.entries()) {
      expect(Object.values(h.byLure).reduce((a, b) => a + b, 0)).toBe(h.events)
      if (!h.events) continue
      expect(queryRequests(hourFilter(range, i)).count).toBe(h.events)
      const detail = queryHour(hourKey(h), period, fixtureTime)
      expect(detail).toMatchObject(h)
      expect(detail?.minutes.reduce((a, b) => a + b, 0)).toBe(h.events)
      const selected = sessionScope(hourFilter(range, i))
      const activity = retained(selected)
      expect(journeys(activity.current, activity.prior, selected.source).sessions).toHaveLength(h.sessions)
      expect(hours.filter((c) => c.day === h.day).reduce((sum, c) => sum + c.events, 0)).toBe(events.days?.[h.day])
    }
    for (const l of [...lures, unrouted]) {
      expect(l.buckets).toHaveLength(period === '24h' ? 24 : 28)
      expect(l.buckets.reduce((a, b) => a + b, 0)).toBe(l.requests)
      const key = 'id' in l ? String(l.id) : 'unrouted'
      expect(hours.reduce((sum, h) => sum + (h.byLure[key] ?? 0), 0)).toBe(l.requests)
    }
    expect(lures.reduce((sum, l) => sum + l.requests, unrouted.requests)).toBe(stats.events)
    expect(lures.reduce((sum, l) => sum + l.interactions, 0)).toBe(hours.reduce((sum, h) => sum + h.interactions, 0))
  },
)

it('does not count sandbox requests, including their associated transport records', async () => {
  const session = 'test_01234567'
  const before = queryOverview('7d', fixtureTime)
  await testDraft(template('http'), session, 0, JSON.stringify({ message: 'hello' }))
  expect(queryOverview('7d', fixtureTime)).toEqual(before)
  fixtureRequest(fixtureTime.toISOString(), 'agent', {
    operation: 'message',
    correlation: session,
    evidence: { visitor_message: 'hidden' },
  })
  const result = queryOverview('7d', fixtureTime, before.through)
  expect(queryHour('2026-12-12T16', '7d', fixtureTime)?.minutes[41]).toBe(0)
  expect(result).toMatchObject({
    lastEvent: null,
    tail: [],
    latestInteraction: null,
    stats: before.stats,
    newEvents: 0,
  })
  fixtureRequest(fixtureTime.toISOString(), 'mcp', { meta: { session, rpcMethod: 'initialize' } })
  expect(queryOverview('7d', fixtureTime).stats.events).toBe(1)
  expect(queryRequests({ window: 'all' }).count).toBe(1)
})

it('marks only visitor messages, completions and tool calls and refreshes the selected minute on a poll', () => {
  const time = fixtureTime.toISOString()
  fixtureRequest(time, 'agent', { operation: 'message', meta: { hasMessage: false }, correlation: 'intro' })
  fixtureRequest(time, 'a2a', { operation: 'message', correlation: 'context' })
  fixtureRequest(time, 'mcp', { meta: { rpcMethod: 'tools/list' } })
  const before = queryOverview('7d', fixtureTime)
  expect(before.latestInteraction).toBeNull()
  expect(before.selectedHour).toBeUndefined()
  expect(before.hours.some((cell) => cell.interactions)).toBe(false)
  fixtureRequest(time, 'mcp', { operation: 'tool_call', meta: { rpcMethod: 'tools/call', session: 'example' } })
  const update = queryOverview('7d', fixtureTime, before.through, '2026-12-12T16')
  expect(update.selectedHour).toMatchObject({ events: 4, interactions: 1 })
  expect(update.selectedHour?.minutes[41]).toBe(4)
})

it('keeps ungrouped events separate and moves a completed stream across midnight without counting it twice', () => {
  const db = database()
  db.exec(`INSERT INTO events(timestamp,lure,operation,source,detail,request_id,correlation) VALUES
    ('2026-12-11T21:00:00.000Z','agent','message','','','','a'),
    ('2026-12-11T21:00:00.000Z','agent','message','','','','b'),
    ('2026-12-11T21:00:00.000Z','agent','message','','','','test_hidden'),
    ('2026-12-11T23:59:59.999Z','openai','chat_completion','','streaming','stream','cc_4')`)
  const before = queryOverview('7d', fixtureTime)
  expect(before.stats).toMatchObject({ events: 3, sessions: 3, eventsToday: 0 })
  expect(before.tail).toHaveLength(3)
  db.exec(`INSERT INTO events(timestamp,lure,operation,source,detail,request_id)
    VALUES('2026-12-12T00:00:00.001Z','openai','http_request','','','stream')`)
  const after = queryOverview('7d', fixtureTime, before.through)
  expect(after.newEvents).toBe(0)
  expect(after.stats).toMatchObject({ events: 3, eventsToday: 1 })
  expect(after.hours.at(-24)).toMatchObject({ events: 1, interactions: 1 })
  expect(queryRequests({ window: 'all' }).days).toEqual({ '2026-12-11': 2, '2026-12-12': 1 })
})

it('refreshes a rolling day when a request ages out between heartbeats without a write', () => {
  fixtureRequest('2026-12-11T16:41:11.000Z', 'agent')
  const before = queryOverview('24h', fixtureTime)
  const after = queryOverview('24h', new Date(fixtureTime.getTime() + 5000), before.through)
  expect(after.version).not.toBe(before.version)
  expect(after.stats.events).toBe(0)
  expect(after.newEvents).toBe(0)
  expect(after.lastEvent).toBe('2026-12-11T16:41:11.000Z')
})

it('counts arrivals beyond the ten visible rows and scopes MCP sessions to their lure', () => {
  const before = overviewFixture('live')
  const time = fixtureTime.toISOString()
  const meta = { session: 'ms_e71f', rpcMethod: 'ping' }
  for (let i = 0; i < 13; i++) fixtureRequest(time, 'mcp', { meta })
  const other = fixtureRequest(time, 'mcp', { meta })
  database().prepare("UPDATE events SET lure_id='second' WHERE id=?").run(other)
  const after = queryOverview('24h', fixtureTime, before.through)
  expect(after.newEvents).toBe(14)
  expect(after.stats.sessions).toBe(before.stats.sessions + 1)
  expect(after.tail).toHaveLength(10)
  expect(after.tail[0].id).toBe(other)
  expect(after.latestInteraction).toMatchObject({ kind: 'mcp', id: meta.session, isError: false })
  expect(queryOverview('24h', fixtureTime, after.through).newEvents).toBe(0)
})

it('retains the first visitor message, script, mentions and bounded OpenAI user input only', () => {
  const d = overviewFixture('top')
  expect(d.latestInteraction).toMatchObject({
    kind: 'http',
    id: '72a93945',
    active: 640,
    mentions: expect.arrayContaining([expect.objectContaining({ value: 'AP-482' })]),
  })
  expect(d.earlier).toHaveLength(3)
  expect(JSON.stringify(d)).not.toContain('private')
  fixtureRequest(fixtureTime.toISOString(), 'openai', {
    operation: 'chat_completion',
    correlation: 'cc_123',
    detail: 'streaming',
    evidence: {
      messages: [
        { role: 'system', content: 'private' },
        { role: 'user', content: 'x'.repeat(605) },
        { role: 'assistant', content: 'private' },
      ],
    },
  })
  const update = queryOverview('7d', fixtureTime, d.through)
  expect(update.newEvents).toBe(1)
  expect(update.latestInteraction).toMatchObject({
    kind: 'openai',
    text: 'x'.repeat(600),
    truncated: true,
    streamed: 'yes',
  })
  expect(JSON.stringify(update)).not.toContain('private')
})
