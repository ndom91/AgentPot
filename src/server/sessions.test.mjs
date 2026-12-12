import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, beforeEach, expect, it } from 'vitest'
import { deleteEvents, getDeletionSnapshot, querySessions, recordEvent } from './events.mjs'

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
