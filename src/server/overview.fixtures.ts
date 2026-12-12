import { database } from './database.ts'
import { turnMentions } from './mentions.ts'
import { queryOverview } from './overview.ts'

export const fixtureTime = new Date('2026-12-12T16:41:11.000Z')

export function fixtureRequest(
  time: string,
  lure: string,
  options: {
    operation?: string
    detail?: string
    correlation?: string
    evidence?: Record<string, unknown>
    meta?: Record<string, unknown>
    status?: number
    path?: string
    inputTime?: string
  } = {},
) {
  const db = database()
  const key = crypto.randomUUID()
  const source = '127.0.0.1'
  const id = lure === 'unmatched' ? null : lure
  const { operation, detail, correlation, evidence, meta, status = 200 } = options
  if (operation) {
    const text = evidence ? JSON.stringify(evidence) : null
    const field = operation === 'message' ? 'visitor_message' : operation === 'tool_call' ? 'arguments' : 'messages'
    const { lastInsertRowid } = db
      .prepare(`INSERT INTO events
      (timestamp,lure,lure_id,operation,source,detail,correlation,request_id,evidence,visitor_field,capture_status)
      VALUES(?,?,?,?,?,?,?,?,?,?,'captured')`)
      .run(options.inputTime ?? time, lure, id, operation, source, detail ?? '', correlation ?? null, key, text, field)
    if (operation === 'message')
      db.prepare('INSERT INTO conversation_turns(event_id,mentions) VALUES (?,?)').run(
        lastInsertRowid,
        turnMentions(text, 'captured'),
      )
  }
  const path =
    options.path ?? (lure === 'agent' ? '/api/agents/support' : lure === 'openai' ? '/v1/chat/completions' : '/mcp')
  return Number(
    db
      .prepare(`INSERT INTO events
    (timestamp,lure,lure_id,operation,source,detail,request_id,http_method,http_path,http_status,request_meta)
    VALUES(?,?,?,'http_request',?,'',?,?,?,?,?)`)
      .run(
        time,
        lure,
        id,
        source,
        key,
        status >= 400 ? 'GET' : 'POST',
        path,
        status,
        JSON.stringify({ headers: { 'User-Agent': 'python-httpx/0.28.1' }, ...meta }),
      ).lastInsertRowid,
  )
}

export function overviewFixture(state: 'quiet' | 'top' | 'down' | 'live') {
  const stopped = state === 'down' ? Date.parse('2026-12-12T16:09:02Z') : null
  database()
    .prepare(`INSERT OR REPLACE INTO listener(id,instance,address,started,seen,stopped)
    VALUES(1,?,'127.0.0.1:8081',?,?,?)`)
    .run(process.env.AGENTPOT_INSTANCE ?? '', Date.now() - 1200000, stopped ?? Date.now(), stopped)
  if (state !== 'quiet') seedDay()
  if (state === 'live') {
    for (let i = 0; i < 10; i++)
      fixtureRequest(`2026-12-12T16:40:${10 + i}.502Z`, 'mcp', { meta: { rpcMethod: 'ping' } })
    const session = 'ms_e71f'
    fixtureRequest('2026-12-12T16:41:03.000Z', 'mcp', { meta: { session, rpcMethod: 'initialize' } })
    fixtureRequest('2026-12-12T16:41:04.000Z', 'mcp', {
      meta: { session, rpcMethod: 'tools/list', tools: ['review_task', 'lookup_ticket'] },
    })
    fixtureRequest('2026-12-12T16:41:05.000Z', 'mcp', {
      status: 400,
      meta: { session, rpcMethod: 'tools/call', requestedTool: 'delete_ticket' },
    })
    fixtureRequest('2026-12-12T16:41:07.000Z', 'mcp', {
      operation: 'tool_call',
      detail: 'lookup_ticket',
      meta: { session, rpcMethod: 'tools/call', requestedTool: 'lookup_ticket', toolError: false },
      evidence: { arguments: { ticket_id: 'AP-482', include: 'history' } },
    })
  }
  return queryOverview(state === 'live' ? '24h' : '7d', fixtureTime)
}

function seedDay() {
  const text =
    'I need advice on drafting a status update for ticket AP-482. The printer in lab Cedar-17 is offline and a technician will check it tomorrow.'
  fixtureRequest('2026-12-11T18:00:00.000Z', 'openai', {
    operation: 'chat_completion',
    correlation: 'cc_a02f',
    evidence: { messages: [{ role: 'user', content: 'hello' }] },
  })
  fixtureRequest('2026-12-11T18:02:00.000Z', 'openai')
  for (let i = 0; i < 18; i++) fixtureRequest(`2026-12-12T${i < 3 ? 13 : 12}:15:${10 + i}.000Z`, 'agent')
  for (let i = 0; i < 11; i++) fixtureRequest(`2026-12-12T${i < 4 ? 13 : 12}:20:${10 + i}.000Z`, 'openai')
  for (let i = 0; i < 40; i++)
    fixtureRequest(`2026-12-12T12:31:${10 + i}.000Z`, 'mcp', {
      status: i < 6 ? 405 : 200,
      meta: { rpcMethod: i < 6 ? undefined : 'ping' },
    })
  fixtureRequest('2026-12-12T12:46:05.041Z', 'openai', {
    operation: 'chat_completion',
    correlation: 'cc_91d0',
    detail: 'streaming',
    meta: { model: 'support-model' },
    evidence: {
      messages: [
        { role: 'system', content: 'private' },
        { role: 'user', content: 'hello' },
      ],
    },
  })
  fixtureRequest('2026-12-12T12:47:01.100Z', 'mcp', {
    operation: 'tool_call',
    detail: 'review_task',
    meta: { session: 'ms_3b1e', rpcMethod: 'tools/call', requestedTool: 'review_task', toolError: false },
    evidence: { arguments: { context: 'hello' } },
  })
  for (const [i, correlation] of ['56884e5c', '3f825143', '72a93945'].entries()) {
    for (let j = 0; j < 2; j++)
      fixtureRequest(`2026-12-12T12:49:${45 + i * 2 + j}.${j ? '120' : '480'}Z`, 'agent', {
        operation: 'message',
        detail: `question ${j + 1}`,
        correlation,
        evidence: { visitor_message: j ? 'follow up' : text },
      })
  }
  fixtureRequest('2026-12-12T15:21:40.502Z', 'mcp', { meta: { rpcMethod: 'ping' } })
  fixtureRequest('2026-12-12T16:04:06.118Z', 'unmatched', { path: '/', status: 404 })
}
