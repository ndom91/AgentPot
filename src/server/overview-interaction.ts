import type { Kind } from '../lib/lure-config.ts'
import { lures } from '../lib/lures.ts'
import { database, mcpRequests, sessionMessages } from './database.ts'
import type { Mention } from './mentions.ts'

export type Session = {
  id: string | null
  instance: string
  name: string
  kind: Kind
  first: number
  started: string
  last: string
  hour: number
  fromRun: boolean
  inputHour: number
  interaction: { event: number; input: number; time: string } | null
}

function preview(value: unknown, lines?: number, limit = 600) {
  const raw = typeof value === 'string' ? value : JSON.stringify(value, null, 2)
  if (raw == null) return { text: null, truncated: false }
  const sample = Array.from(raw).slice(0, limit).join('')
  const text = lines ? sample.split('\n', lines).join('\n') : sample
  return { text, truncated: text.length !== raw.length }
}

export function httpPreview(id: string | null, input: number, limit = 600) {
  const db = database()
  const where = id ? `${sessionMessages} AND correlation=?` : 'id=?'
  const key = id || input
  const config = db.prepare('SELECT script_json FROM conversations WHERE conversation_id=?').get(id)?.script_json
  const questions: { name: string }[] = config ? JSON.parse(String(config)).script : lures.agent.script
  const turns = db
    .prepare(`SELECT id,step,answered,detail FROM events LEFT JOIN conversation_turns ON event_id=id
    WHERE ${where} ORDER BY timestamp,id`)
    .all(key)
  const script = questions.map(({ name }, i) => {
    const key = `q${i + 1}`
    const turn = turns.find((t) => t.step === key || t.detail === `question ${i + 1}`)
    const status = !turn ? 'not reached' : turn.answered || turn !== turns.at(-1) ? 'answered' : 'asked'
    return { id: key, name, status }
  })
  const first = db
    .prepare(`SELECT id,mentions,capture_status,
    CASE WHEN json_valid(evidence) THEN json_extract(evidence,'$.visitor_message') END AS message
    FROM events LEFT JOIN conversation_turns ON event_id=id WHERE ${where}
    ORDER BY length(message)>0 DESC,timestamp,id LIMIT 1`)
    .get(key)
  const mentions: Mention[] = first?.mentions ? JSON.parse(String(first.mentions)) : []
  const sample = preview(first?.message || undefined, undefined, limit)
  const length = sample.text?.length ?? 0
  const answered = script.filter((s) => s.status === 'answered').at(-1)
  const stopped = script.find((s) => s.status === 'asked')
  const reached = [answered && `answered ${answered.id}`, stopped && `stopped at ${stopped.id}`]
    .filter(Boolean)
    .join(', ')
  return {
    kind: 'http' as const,
    script,
    mentions: mentions.flatMap((m) => {
      const offsets = m.offsets.filter(([, end]) => end <= length)
      return offsets.length ? [{ ...m, offsets, count: offsets.length }] : []
    }),
    reached: reached || 'visitor message',
    ...sample,
    capture: String(first?.capture_status),
    fullEvent: Number(first?.id),
  }
}

function steps(session: Session, event: number) {
  const where = session.id
    ? `${mcpRequests} AND json_extract(request_meta,'$.session')=?
    AND lure_id IS (SELECT lure_id FROM events WHERE id=?)`
    : 'id=?'
  return database()
    .prepare(`SELECT id,http_status AS status,json_extract(request_meta,'$.rpcMethod') AS method,
    json_extract(request_meta,'$.requestedTool') AS tool,json_array_length(request_meta,'$.tools') AS tools
    FROM events WHERE ${where} AND method IN ('initialize','tools/list','tools/call') ORDER BY timestamp,id`)
    .all(...(session.id ? [session.id, event] : [event])) as {
    id: number
    status: number | null
    method: string
    tool: string | null
    tools: number | null
  }[]
}

function describe(s: Session) {
  if (!s.interaction) throw new Error('Missing interaction')
  const { event, input, time } = s.interaction
  const row = database()
    .prepare(`SELECT e.source,e.http_status AS status,e.request_meta,i.detail,i.capture_status,
    CASE WHEN json_valid(i.evidence) THEN i.evidence END AS evidence
    FROM events e JOIN events i ON i.id=? WHERE e.id=?`)
    .get(input, event)
  const meta = JSON.parse(String(row?.request_meta ?? '{}'))
  const evidence = JSON.parse(String(row?.evidence ?? '{}'))
  const key = !s.id ? null : s.kind === 'mcp' ? `mcp-${s.first}` : s.kind === 'openai' ? `openai-${input}` : s.id
  const common = {
    key,
    event,
    time,
    id: s.id ?? `#${event}`,
    name: s.name,
    peer: String(row?.source ?? ''),
    agent: String(meta.headers?.['User-Agent'] ?? '—'),
    active: Date.parse(s.last) - Date.parse(s.started),
    capture: String(row?.capture_status),
    fullEvent: input,
  }
  if (s.kind === 'http') return { ...common, ...httpPreview(s.id, input) }
  if (s.kind === 'a2a')
    return { ...common, key: null, kind: 'a2a' as const, reached: 'SendMessage', ...preview(evidence?.visitor_message) }
  if (s.kind === 'mcp') {
    const tool = String(meta.requestedTool ?? row?.detail ?? '')
    const isError = meta.toolError ?? evidence?.response?.isError
    return {
      ...common,
      kind: 'mcp' as const,
      tool,
      reached: `tools/call ${tool}`,
      status: row?.status as number | null,
      isError: typeof isError === 'boolean' ? isError : null,
      steps: steps(s, event),
      ...preview(evidence?.arguments, 6),
    }
  }
  const messages = Array.isArray(evidence?.messages) ? evidence.messages : null
  const last = messages?.findLast((m: { role?: unknown } | null) => m?.role === 'user')
  const count = messages ? `${messages.length} message${messages.length === 1 ? '' : 's'}` : 'message count unavailable'
  return {
    ...common,
    kind: 'openai' as const,
    model: String(meta.model ?? evidence?.model ?? '—'),
    count,
    streamed: row?.detail === 'streaming' ? 'yes' : row?.detail === 'non-streaming' ? 'no' : '—',
    reached: `chat completion · ${count}`,
    ...preview(last?.content),
  }
}

export function interactionPreview(recent: Session[]) {
  return {
    latestInteraction: recent.length ? describe(recent[0]) : null,
    earlier: recent.slice(1).map((session) => {
      const { id, key, time, name, event, reached } = describe(session)
      return { id, key, time, name, event, reached }
    }),
  }
}
