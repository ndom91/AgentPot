import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { advanceConversation, queryConversation, querySessions } from './conversations'
import { deleteEvents, exportEvents, getDeletionSnapshot, queryEvents, recordEvent } from './events.mjs'

beforeAll(() => {
  process.env.AGENTPOT_DB = join(mkdtempSync(join(tmpdir(), 'agentpot-sessions-')), 'events.sqlite')
})

beforeEach(() => deleteEvents(null, getDeletionSnapshot()))

it('resumes across store instances, closes after the final answer and forgets deleted sessions', async () => {
  const first = advanceConversation({}, 'test', 'a').body
  vi.resetModules()
  const { advanceConversation: resume } = await import('./conversations')
  const input = { conversation_id: first.conversation_id, message: 'answer' }
  expect(querySessions().sessions[0].state).toBe('Active')
  expect(resume(input, 'test', 'b').body.message).not.toBe(first.message)
  resume(input, 'test', 'c')
  resume(input, 'test', 'd')
  resume(input, 'test', 'd2')
  expect(resume(input, 'test', 'd3').body.completed).toBe(true)
  expect(queryConversation(input.conversation_id).state).toBe('Completed')
  expect(resume(input, 'test', 'e').body.completed).toBe(true)
  const another = resume({}, 'test', 'f').body
  deleteEvents(null, getDeletionSnapshot())
  expect(resume(another, 'test', 'g').status).toBe(400)
})

it('rejects idle sessions without relabeling historical messages as active', () => {
  vi.useFakeTimers()
  try {
    const first = advanceConversation({}, 'test', 'a').body
    vi.advanceTimersByTime(31 * 60000)
    expect(querySessions().sessions[0].state).toBe('Expired')
    expect(advanceConversation(first, 'test', 'b').status).toBe(400)
    message('old')
    expect(queryConversation('old').state).toBe('Unknown')
  } finally {
    vi.useRealTimers()
  }
})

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

it('pages by newest start with a deterministic tie breaker even when an older session resumes', () => {
  for (let i = 0; i < 51; i++) message(`thread-${i}`)
  message('thread-0')
  const first = querySessions()
  expect(first.sessions).toHaveLength(50)
  expect(first.sessions[0].correlation).toBe('thread-50')
  expect(first.hasMore).toBe(true)
  const last = querySessions({ page: 2 })
  expect(last.sessions.map((row) => row.correlation)).toEqual(['thread-0'])
  expect(last.hasMore).toBe(false)
})

it('matches four-character ID fragments and address prefixes without dropping messages from other peers', () => {
  message('abc-123', '127.0.0.1')
  message('abc-123', '2001:db8::1')
  message('other', '127.0.0.1', { evidence: { visitor_message: 'abc-123' } })
  expect(querySessions({ q: 'BC-1' }).sessions.map((row) => row.correlation)).toEqual(['abc-123'])
  expect(querySessions({ q: 'BC-' }).sessions).toEqual([])
  expect(querySessions({ q: 'DB8:' }).sessions).toEqual([])
  expect(querySessions({ q: '2001:DB8:' }).sessions).toMatchObject([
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
  const boundary = first.messages.at(-1)
  expect(queryConversation('thread', 1, { ...boundary, earlier: false }).messages).toEqual(second.messages)
  expect(queryConversation('thread', 1, { ...second.messages[0], earlier: true }).messages).toEqual(first.messages)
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
