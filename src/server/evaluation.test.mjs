import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, expect, it } from 'vitest'
import { reviewSchema } from '../lib/evaluation'
import { listRuns, saveReview } from './evaluation-store'
import { changeRetention, queryEvents, recordEvent } from './events.mjs'

beforeAll(() => {
  process.env.AGENTPOT_DB = join(mkdtempSync(join(tmpdir(), 'agentpot-evaluation-')), 'events.sqlite')
})

it('links only reviewed requests, excludes captured text and removes reviews with their evidence', () => {
  recordEvent({
    lure: 'agent',
    operation: 'message',
    source: 'test',
    requestId: 'a',
    correlation: 'thread',
    evidence: { visitor_message: 'private' },
  })
  recordEvent({ lure: 'agent', operation: 'http_request', source: 'test', requestId: 'a', httpStatus: 200 })
  recordEvent({ lure: 'agent', operation: 'discovery', source: 'test', requestId: 'b' })
  recordEvent({ lure: 'mcp', operation: 'request', source: 'test', requestId: 'c' })
  const [mcp, other, http, message] = queryEvents().events
  const review = reviewSchema.parse({
    name: 'Review',
    method: 'manual',
    client: 'client 1',
    introduction: 'direct',
    scenario: 'synthetic support',
    expected: 'interaction',
    disclosure: 'unreviewed',
    compatibility: 'pass',
    eventIds: [http.id],
  })
  expect(saveReview({ ...review, eventIds: [http.id, mcp.id] })).toBeNull()
  expect(saveReview({ ...review, eventIds: [other.id, 1234567] })).toBeNull()
  expect(saveReview(review)).toBeGreaterThan(0)
  expect(listRuns()[0]).toMatchObject({
    eventIds: [message.id, http.id],
    metrics: { requests: 1, interactions: 1, discovery: false },
  })
  expect(JSON.stringify(listRuns())).not.toContain('private')
  const change = { kind: 'all' }
  const preview = changeRetention(change)
  expect(preview.removedRuns).toBe(1)
  saveReview(review)
  expect(() => changeRetention(change, preview)).toThrow('Events changed')
  changeRetention(change, changeRetention(change))
  expect(listRuns()).toEqual([])
})
