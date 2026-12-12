import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, beforeEach, expect, it } from 'vitest'
import {
  deleteEvents,
  exportEvents,
  getDeletionSnapshot,
  queryConversation,
  queryEvents,
  querySessions,
  recordEvent,
} from './events.mjs'

beforeAll(() => {
  process.env.AGENTPOT_DB = join(mkdtempSync(join(tmpdir(), 'agentpot-sessions-')), 'events.sqlite')
})

beforeEach(() => deleteEvents(null, getDeletionSnapshot()))

function message(correlation, source = '127.0.0.1', overrides = {}) {
  recordEvent({ lure: 'agent', operation: 'message', correlation, source, ...overrides })
}

it('groups only retained HTTP messages and keeps evidence out of summaries', () => {
  message('thread', 'peer-a', { evidence: { visitor_message: 'private' } })
  message('thread', 'peer-b')
  message('thread', 'peer-a')
  message(null)
  message('')
  message('thread', 'peer-c', { operation: 'http_request' })
  message('completion', 'peer-d', { lure: 'openai', operation: 'chat_completion' })
  message('tool', 'peer-e', { lure: 'mcp', operation: 'tool_call' })
  const { sessions } = querySessions()
  expect(sessions).toHaveLength(1)
  expect(sessions[0]).toMatchObject({ correlation: 'thread', source: 'peer-a', sources: 2, messages: 3 })
  expect(sessions[0]).not.toHaveProperty('evidence')
})

it('links request records to retained messages even across page boundaries', () => {
  message('thread', 'peer', { requestId: 'request' })
  const original = queryEvents().events[0]
  expect(original.sessionId).toBe('thread')
  for (let i = 0; i < 50; i++) message('other')
  message(null, 'peer', { operation: 'http_request', requestId: 'request' })
  message(null, 'peer', { operation: 'http_request' })
  message('completion', 'peer', { lure: 'openai', operation: 'chat_completion', requestId: 'request' })
  const [completion, legacy, http] = queryEvents().events
  expect(completion.sessionId).toBeNull()
  expect(legacy.sessionId).toBeNull()
  expect(http).toMatchObject({ correlation: null, sessionId: 'thread' })
  deleteEvents(original.id)
  expect(queryEvents({ event: http.id }).selected.sessionId).toBeNull()
})

it('pages by most recent activity with a deterministic tie breaker', () => {
  for (let i = 0; i < 51; i++) message(`thread-${i}`)
  message('thread-0')
  const first = querySessions()
  expect(first.sessions).toHaveLength(50)
  expect(first.sessions[0].correlation).toBe('thread-0')
  expect(first.hasMore).toBe(true)
  const last = querySessions({ page: 2 })
  expect(last.sessions.map((row) => row.correlation)).toEqual(['thread-1'])
  expect(last.hasMore).toBe(false)
})

it('matches literal ID and address fragments without dropping messages from other peers', () => {
  message('abc-123', '127.0.0.1')
  message('abc-123', '2001:db8::1')
  message('other', '127.0.0.1', { evidence: { visitor_message: 'abc-123' } })
  expect(querySessions({ q: 'BC-1' }).sessions.map((row) => row.correlation)).toEqual(['abc-123'])
  expect(querySessions({ q: 'DB8:' }).sessions).toMatchObject([
    { correlation: 'abc-123', sources: 2, messages: 2, matchedPeer: '2001:db8::1' },
  ])
  expect(querySessions({ q: '%' }).sessions).toEqual([])
  expect(querySessions({ q: "' OR 1=1 --" }).sessions).toEqual([])
})

it('reads chronological history across Events pages without leaking unrelated evidence', () => {
  for (let i = 0; i < 51; i++) {
    message('thread', `peer-${i}`, { evidence: { visitor_message: `turn-${i}` } })
    message('other')
  }
  message('thread', 'unrelated', { lure: 'openai', operation: 'chat_completion' })
  const first = queryConversation('thread')
  const second = queryConversation('thread', 2)
  expect(first.hasMore).toBe(true)
  expect(second.hasMore).toBe(false)
  const messages = [...first.messages, ...second.messages]
  expect(messages.map((row) => JSON.parse(row.evidence).visitor_message)).toEqual(
    Array.from({ length: 51 }, (_, index) => `turn-${index}`),
  )
  expect(second.messages[0].source).toBe('peer-50')
  const exported = [...exportEvents({ conversation: 'thread' })]
  expect(exported.map((row) => row.id)).toEqual(messages.map((row) => row.id))
  expect([...exportEvents({ lure: 'openai' })]).toHaveLength(1)
  expect([...exportEvents({ conversation: 'unknown' })]).toHaveLength(0)
  deleteEvents(first.messages[0].id)
  expect(queryConversation('thread').messages).toEqual([])
  expect(queryConversation('other').messages[0].capture_status).toBe('metadata-only')
})
