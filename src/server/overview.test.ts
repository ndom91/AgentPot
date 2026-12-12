import { beforeEach, expect, it, vi } from 'vitest'
import { database } from './database'
import { queryOverview } from './overview'

const now = new Date('2026-01-03T12:00:00Z')

beforeEach(() => {
  vi.stubEnv('AGENTPOT_DB', ':memory:')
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
  expect(queryOverview(7, now)).toMatchObject({
    events: 5,
    eventsToday: 4,
    series: { agent: [1, 0, 0, 0, 0, 0, 2] },
    sessions: 2,
    startedToday: 1,
    fromRuns: 1,
    inputs: 3,
    withInputs: 1,
    latest: [
      { correlation: 'b', inputs: 0 },
      { correlation: 'a', started: '2025-12-27T23:59:59.999Z', messages: 2 },
    ],
  })
  expect(queryOverview(1, now)).toMatchObject({ events: 4, inputs: 2, latest: [{ messages: 1 }, { messages: 1 }] })
  expect(queryOverview(30, now).events).toBe(6)
})

it('counts all HTTP errors but returns only the latest five without evidence', () => {
  const insert = database().prepare(`INSERT INTO events(timestamp,lure,operation,source,detail,http_status,evidence)
    VALUES (?, 'unmatched','http_request','','',?,'private')`)
  for (const status of [200, 400, 404, 404, 404, 413, 500]) insert.run(now.toISOString(), status)
  const summary = queryOverview(7, now)
  expect(summary.rejected).toBe(6)
  expect(summary.statuses[0]).toEqual({ status: 404, n: 3 })
  expect(summary.recent.map((r) => r.status)).toEqual([500, 413, 404, 404, 404])
  expect(JSON.stringify(summary)).not.toContain('private')
})
