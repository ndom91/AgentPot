import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ErrorCode, McpError } from '@modelcontextprotocol/sdk/types.js'
import { beforeAll, expect, it } from 'vitest'
import { measureRun, reviewSchema } from '../lib/evaluation'
import { listRuns, saveReview } from './evaluation-store'
import { changeRetention, getStorage, queryEvents, recordEvent } from './events.mjs'
import { runSuite } from './experiment.server'
import { failureCategory } from './experiment-failure'

beforeAll(() => {
  process.env.AGENTPOT_DB = join(mkdtempSync(join(tmpdir(), 'agentpot-evaluation-')), 'events.sqlite')
})

it('distinguishes timeouts from protocol failures without exposing error contents', () => {
  expect(failureCategory(new DOMException('private', 'TimeoutError'))).toBe('Timeout')
  expect(failureCategory(new McpError(ErrorCode.RequestTimeout, 'private'))).toBe('Timeout')
  expect(failureCategory(new McpError(ErrorCode.InvalidRequest, 'private'))).toBe('Protocol error')
})

it('requires a correlated protocol success even when HTTP returned 200', () => {
  const call = { operation: 'request', detail: 'tools/list', request_id: 'a' }
  const http = { operation: 'http_request', http_status: 200, http_outcome: 'finished', request_id: 'a' }
  expect(measureRun([call, { ...http, detail: 'tools rejected' }], 'mcp').discovery).toBe(false)
  expect(measureRun([call, { ...http, detail: 'tools listed', request_id: 'b' }], 'mcp').discovery).toBeNull()
  expect(measureRun([call, { ...http, detail: '' }], 'mcp').discovery).toBeNull()
})

it('counts later turns without assuming the first selected message started a conversation', () => {
  const message = { operation: 'message', correlation: 'thread', detail: 'question 2' }
  expect(measureRun([message], 'agent').followUps).toBe(1)
  expect(measureRun([{ ...message, detail: 'completed' }], 'agent').followUps).toBe(1)
  expect(measureRun([{ ...message, detail: '' }], 'agent').followUps).toBeNull()
})

it('runs discovery controls and synthetic interactions in isolation and respects enabled lures', async () => {
  const original = process.env.AGENTPOT_LURES
  const initial = queryEvents().total
  try {
    process.env.AGENTPOT_LURES = 'agent,openai,mcp'
    const ids = await runSuite()
    const runs = listRuns().filter((row) => ids.includes(row.id))
    expect(runs).toHaveLength(6)
    expect(new Set(runs.map((row) => row.suite)).size).toBe(1)
    for (const row of runs) {
      expect(row.compatibility).toBe('pass')
      expect(row.metrics.discovery).toBe(true)
      expect(row.disclosure).toBe(row.method === 'control' ? 'none' : 'match')
      expect(row.eventIds).toEqual([])
    }
    const fixture = (lure) => runs.find((row) => row.method === 'fixture' && row.lure === lure).metrics
    expect(fixture('agent').followUps).toBe(5)
    expect(fixture('openai').streaming).toBe(1)
    expect(fixture('mcp').tools).toEqual(['review_task'])
    expect(queryEvents().total).toBe(initial)
    const { database } = await import('./database')
    database().exec("UPDATE lures SET enabled=0 WHERE kind!='http'")
    expect(await runSuite()).toHaveLength(2)
    database().exec('UPDATE lures SET enabled=1')
    const change = { kind: 'all' }
    const preview = changeRetention(change)
    expect(preview.removedRuns).toBe(8)
    changeRetention(change, preview)
    expect(getStorage().history[0]).toMatchObject({ removed: 0, removedRuns: 8 })
  } finally {
    if (original === undefined) delete process.env.AGENTPOT_LURES
    else process.env.AGENTPOT_LURES = original
  }
}, 15000)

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
  expect(getStorage().history[0]).toMatchObject({ removed: 4, removedRuns: 2 })
})
