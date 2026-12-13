import { beforeEach, expect, it, vi } from 'vitest'
import { database } from './database'
import { forgetThreads, threadKeys, threadLinker } from './llm-threads'
import { fixtureRequest } from './overview.fixtures'

const now = Date.parse('2026-12-13T12:00:00Z')
const system = { role: 'system', content: 'You are a coding agent.' }
beforeEach(() => {
  vi.stubEnv('AGENTPOT_DB', ':memory:')
  database().exec('DELETE FROM events')
  forgetThreads()
})

function turns() {
  const one = [system, { role: 'user', content: 'Hey' }]
  const two = [...one, { role: 'assistant', content: 'How can I help?' }, { role: 'user', content: 'Find files' }]
  const three = [...two, { role: 'assistant', content: 'How can I help?' }, { role: 'user', content: 'Again' }]
  return [one, two, three]
}

it('ignores content shape and whitespace, chains each reply into the next parent and keeps the prompt key', () => {
  const [one, two] = turns()
  const first = threadKeys(one, 'How can I help?')
  expect(first.parentKey).toBeNull()
  expect(
    threadKeys([system, { role: 'user', content: [{ type: 'text', text: ' Hey\n' }] }], 'How can I help?'),
  ).toEqual(first)
  const second = threadKeys(two, 'How can I help?')
  expect(second.parentKey).toBe(first.selfKey)
  expect(second.systemKey).toBe(first.systemKey)
  expect(threadKeys([{ role: 'user', content: 'Hey' }], 'x').systemKey).toBeNull()
  expect(threadKeys([system, { role: 'user', content: [{ type: 'image_url' }] }], 'x').selfKey).not.toBe(
    threadKeys([system, { role: 'user', content: '' }], 'x').selfKey,
  )
})

it('links follow-ups on the same lure within the idle window and starts a new thread otherwise', () => {
  const [one, two, three] = turns()
  const link = threadLinker('openai', now)
  const first = link(threadKeys(one, 'How can I help?'))
  const second = link(threadKeys(two, 'How can I help?'))
  const third = link(threadKeys(three, 'Done'))
  expect(first.turn).toBe(1)
  expect(second).toEqual({ session: first.session, turn: 2 })
  expect(third).toEqual({ session: first.session, turn: 3 })
  expect(threadLinker('other', now)(threadKeys(two, 'How can I help?')).session).not.toBe(first.session)
  const late = threadLinker('openai', now + 31 * 60000)(threadKeys(two, 'How can I help?'))
  expect(late).toMatchObject({ turn: 1 })
  expect(late.session).not.toBe(first.session)
})

it('starts a new thread when the system prompt changes mid-session', () => {
  const [one, two] = turns()
  const link = threadLinker('openai', now)
  const first = link(threadKeys(one, 'How can I help?'))
  const changed = link(threadKeys([{ role: 'system', content: 'Changed' }, ...two.slice(1)], 'How can I help?'))
  expect(changed.session).not.toBe(first.session)
})

it('falls back to recorded requests after a restart', () => {
  const [one, two] = turns()
  const { selfKey } = threadKeys(one, 'How can I help?')
  fixtureRequest(new Date(now - 60000).toISOString(), 'openai', {
    meta: { session: 'stored', turn: 4, threadKey: selfKey },
  })
  expect(threadLinker('openai', now)(threadKeys(two, 'How can I help?'))).toEqual({ session: 'stored', turn: 5 })
})
