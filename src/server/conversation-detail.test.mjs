import { once } from 'node:events'
import { beforeEach, expect, it } from 'vitest'
import { deleteConversation, exportConversation, getConversation, nearbyActivity } from './conversation-detail'
import { advanceConversation, querySessions } from './conversations'
import { database } from './database'
import { createDecoyServer } from './decoy.mjs'
import { recordEvent } from './events.mjs'
import { extractMentions } from './mentions'
import { queryRequests } from './requests'

beforeEach(() => {
  process.env.AGENTPOT_DB = ':memory:'
  process.env.AGENTPOT_CAPTURE = 'content'
  database().exec('DELETE FROM events')
})

it('extracts named patterns and counts exact UTF-16 spans, skipping private and redacted tokens', () => {
  const text =
    'I need to file a report. 🐛 AP-482 AP-482 team/repo api.example.com https://lab.test/path lab Cedar-17 site North room B2 printer'
  const matches = extractMentions(text)
  expect(matches.map((m) => m.value)).toEqual(
    expect.arrayContaining([
      'file a report',
      'AP-482',
      'team/repo',
      'api.example.com',
      'https://lab.test',
      'lab Cedar-17',
      'site North',
      'room B2',
      'printer',
    ]),
  )
  for (const match of matches)
    for (const [start, end] of match.offsets) expect(text.slice(start, end)).toBe(match.value)
  expect(matches.find((m) => m.kind === 'Ticket').count).toBe(2)
  expect(extractMentions('I am trying to write a summary.')).toMatchObject([
    { kind: 'Stated task', value: 'write a summary' },
  ])
  for (const secret of [
    'I need alice@private.example',
    'I need +1 (415) 555-1212',
    'AP-123@example.org',
    'I need [REDACTED]',
    'room 123456789',
    'token=AP-482',
  ])
    expect(extractMentions(secret)).toEqual([])
})

it('reads progress, unanswered questions, expiry and offsets from the truncated evidence', () => {
  const first = advanceConversation({ message: '🙂 AP-482 in lab Cedar-17' }, 'local', 'a').body
  const id = first.conversation_id
  advanceConversation({ conversation_id: id, message: `AP-482 lab Cedar-17 ${'x'.repeat(5000)} LOST-9` }, 'local', 'b')
  const detail = getConversation(id)
  expect(detail.script.map((s) => s.status)).toEqual(['answered', 'asked', 'not reached', 'not reached', 'not reached'])
  expect(detail.mentions.map((m) => [m.value, m.count])).toEqual([
    ['AP-482', 2],
    ['lab Cedar-17', 2],
  ])
  const turn = detail.turns[2]
  expect(turn.text.endsWith('[TRUNCATED]')).toBe(true)
  for (const mention of turn.mentions) expect(turn.text.slice(...mention.offsets[0])).toBe(mention.value)
  expect(detail.expires).toBe(Date.parse(turn.time) + 1800000)
  expect(getConversation(id, '', detail.expires).state).toBe('Expired')
  expect(detail.found).toBeNull()
  expect(detail.replies[0].step).toBe('q1')
  expect(database().prepare('SELECT step FROM conversation_turns WHERE answered=0').all()).toEqual([{ step: 'q2' }])
})

it('links only the token-bearing start to discovery, never by peer and time', async () => {
  const server = createDecoyServer().listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const base = `http://127.0.0.1:${server.address().port}`
    const { start } = await (await fetch(`${base}/.well-known/agent-support.json`)).json()
    async function post(url) {
      const { conversation_id } = await (
        await fetch(base + url, { method: 'POST', body: '{"message":"AP-482"}' })
      ).json()
      return getConversation(conversation_id)
    }
    expect((await post('/api/agents/support')).found).toBeNull()
    const linked = await post(start)
    expect(linked.found.path).toBe('/.well-known/agent-support.json')
    expect((await post(start)).found).toBeNull()
    expect(JSON.stringify([...exportConversation(linked.key)])).not.toContain(start)
  } finally {
    server.close()
  }
})

it('uses inclusive five-minute boundaries, excludes other peers and filters Events identically', () => {
  const time = Date.now()
  for (const [index, offset] of [-300001, -300000, 300000, 300001, 0].entries()) {
    const id = recordEvent({
      lure: 'mcp',
      source: index === 4 ? 'other' : 'local',
      operation: 'http_request',
      requestId: `m${index}`,
    })
    database()
      .prepare('UPDATE events SET timestamp=? WHERE id=?')
      .run(new Date(time + offset).toISOString(), id)
  }
  const at = new Date(time).toISOString()
  const nearby = nearbyActivity('local', 'agent', at, at)
  expect(nearby).toMatchObject([{ lure: 'mcp', count: 2 }])
  expect(queryRequests({ ...nearby[0], window: 'all' }).rows.map((r) => r.key)).toEqual(['m2', 'm1'])
})

it('matches filtered list order, isolates exports, and rejects a stale deletion', () => {
  const start = (peer, key) => advanceConversation({ message: key }, peer, key).body.conversation_id
  const a = start('match-peer', 'one')
  recordEvent({ lure: 'agent', operation: 'http_request', requestId: 'one', source: 'match-peer' })
  start('unrelated', 'two')
  const b = start('match-peer', 'three')
  expect(getConversation(a, 'match-peer').position).toMatchObject({ position: 2, total: 2, previous: b, next: null })
  const exported = [...exportConversation(a)]
  expect(exported.map((e) => e.request_id)).toEqual(['one', 'one'])
  const detail = getConversation(a)
  advanceConversation({ conversation_id: a, message: 'again' }, 'match-peer', 'four')
  expect(deleteConversation(a, detail.revision)).toBe(false)
  expect(deleteConversation(a, getConversation(a).revision)).toBe(true)
  expect(getConversation(a)).toBeNull()
  expect(getConversation(b)).not.toBeNull()
})

it('groups only recorded MCP session IDs and counts linked calls without exposing visitor text', () => {
  for (const id of ['one', 'two']) {
    recordEvent({
      lure: 'mcp',
      operation: 'tool_call',
      source: 'peer',
      requestId: id,
      evidence: { arguments: 'private' },
    })
    recordEvent({
      lure: 'mcp',
      operation: 'http_request',
      source: 'peer',
      requestId: id,
      requestMeta: { session: 'session/abc', rpcMethod: 'tools/call' },
    })
  }
  recordEvent({ lure: 'mcp', operation: 'http_request', source: 'peer', requestId: 'other' })
  const { sessions } = querySessions()
  expect(sessions).toHaveLength(1)
  const detail = getConversation(sessions[0].key)
  expect(detail).toMatchObject({ id: 'session/abc', tools: 2, lure: 'mcp', messages: 2 })
  expect(detail.requests).toHaveLength(2)
  expect(JSON.stringify(detail)).not.toContain('private')
  expect([...exportConversation(detail.key)]).toHaveLength(4)
})

it('keeps extracted data within the evidence lifecycle, including redaction and metadata-only capture', () => {
  const db = database()
  for (const [id, mode] of [
    ['secret', 'content'],
    ['metadata', 'metadata'],
  ]) {
    process.env.AGENTPOT_CAPTURE = mode
    recordEvent({
      lure: 'agent',
      operation: 'message',
      source: 'local',
      correlation: id,
      detail: 'question 1',
      evidence: { visitor_message: 'AP-123', password: 'AP-456' },
    })
    expect(getConversation(id).mentions).toEqual([])
  }
  process.env.AGENTPOT_CAPTURE = 'content'
  const sample = advanceConversation(
    { message: 'I need advice on drafting a status update for ticket AP-482. The printer in lab Cedar-17 is offline.' },
    'local',
    'first',
  ).body
  advanceConversation(
    {
      ...sample,
      message:
        'I am trying to draft a two-sentence status update for ticket AP-482. The printer in lab Cedar-17 is offline.',
    },
    'local',
    'second',
  )
  const data = getConversation(sample.conversation_id)
  expect(data.mentions.map((m) => [m.value, m.count])).toEqual([
    ['AP-482', 2],
    ['lab Cedar-17', 2],
    ['printer', 2],
    ['draft a status update', 2],
  ])
  db.exec('DELETE FROM events')
  expect(db.prepare('SELECT count(*) as n FROM conversation_turns').get().n).toBe(0)
  expect(db.prepare('SELECT evidenceBytes FROM retention').get().evidenceBytes).toBe(0)
})
