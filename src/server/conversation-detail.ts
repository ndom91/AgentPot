import { createHash } from 'node:crypto'
import { endpoints, lures } from '../lib/lures'
import type { SessionSearch } from '../lib/sessions'
import { sessionPosition, windowStart } from './conversations'
import { database, llmRequests, mcpRequests, readTransaction, sessionMessages, writeTransaction } from './database'
import { isSystemRole, messageText } from './llm-threads'
import type { Mention } from './mentions'
import { sessionRequests } from './requests'
import { logPurge } from './retention-store'

type Headers = Record<string, string>
type Message = {
  id: number
  timestamp: string
  detail: string
  evidence: string | null
  capture_status: string
  step: string | null
  answered: number | null
  mentions: string | null
  discovery: string | null
  path: string | null
  sent: string | null
  request_bytes: number | null
  response_bytes: number | null
}
export type Turn = {
  who: 'visitor' | 'decoy'
  time: string
  event: number
  bytes: number | null
  text: string | null
  step: string | null
  gap: number | null
  mentions: Mention[]
  capture: string
}
export function nearbyActivity(peer: string, lure: string, started: string, last: string) {
  if (!peer || peer === 'unknown') return []
  const from = new Date(Date.parse(started) - 300000).toISOString()
  const until = new Date(Date.parse(last) + 300000).toISOString()
  const rows = database()
    .prepare(`SELECT lure,count(*) AS count,min(timestamp) AS first,max(timestamp) AS last
    FROM events WHERE source=? AND operation='http_request' AND timestamp BETWEEN ? AND ?
    AND lure<>? AND lure IN ('agent','mcp','openai','a2a') GROUP BY lure ORDER BY lure`)
    .all(peer, from, until, lure) as {
    lure: 'agent' | 'mcp' | 'openai' | 'a2a'
    count: number
    first: string
    last: string
  }[]
  return rows.map((row) => ({ ...row, peer, from, until }))
}

function evidence(row: Message) {
  if (row.evidence) {
    try {
      const data = JSON.parse(row.evidence)
      return {
        visitor: typeof data?.visitor_message === 'string' ? (data.visitor_message as string) : null,
        decoy: typeof data?.response === 'string' ? (data.response as string) : null,
      }
    } catch {
      // Old captures could be cut in the middle of a JSON string.
      return { visitor: row.evidence, decoy: null }
    }
  }
  return { visitor: null, decoy: null }
}

function transcript(rows: Message[], steps: readonly { name: string; topics?: string }[] = lures.agent.script) {
  const turns: Turn[] = []
  const mentions = new Map<string, Mention>()
  const replies: { step: string; ms: number }[] = []
  const script = steps.map((step, i) => ({
    id: `q${i + 1}`,
    name: step.name,
    topics: step.topics ?? step.name.toLowerCase(),
    status: 'not reached' as 'not reached' | 'asked' | 'answered',
  }))
  for (const [index, row] of rows.entries()) {
    const { visitor, decoy } = evidence(row)
    const matches: Mention[] = row.mentions ? JSON.parse(row.mentions) : []
    for (const mention of matches) {
      const key = `${mention.kind}:${mention.value}`
      const prior = mentions.get(key)
      if (prior) prior.count += mention.count
      else mentions.set(key, { ...mention, offsets: [] })
    }
    const previous = turns.at(-1)
    const gap = previous ? Date.parse(row.timestamp) - Date.parse(previous.time) : null
    if (previous?.step && gap !== null) replies.push({ step: previous.step, ms: gap })
    const step = row.step ?? row.detail.replace(/^question (\d+)$/, 'q$1')
    const item = script.find((s) => s.id === step)
    if (item) item.status = row.answered || index + 1 < rows.length ? 'answered' : 'asked'
    const sent = row.sent ?? row.timestamp
    turns.push(
      {
        who: 'visitor',
        time: row.timestamp,
        event: row.id,
        bytes: row.request_bytes,
        text: visitor,
        step: null,
        gap,
        mentions: matches,
        capture: row.capture_status,
      },
      {
        who: 'decoy',
        time: sent,
        event: row.id,
        bytes: row.response_bytes,
        text: decoy,
        step: item?.id ?? null,
        gap: row.sent ? Date.parse(sent) - Date.parse(row.timestamp) : null,
        mentions: [],
        capture: row.capture_status,
      },
    )
  }
  return { turns, script, mentions: [...mentions.values()], replies }
}

function scope(key: string) {
  const anchor = /^(mcp|llm)-(\d+)$/.exec(key)
  if (anchor) {
    const lure = anchor[1] === 'mcp' ? ('mcp' as const) : ('openai' as const)
    const where = lure === 'mcp' ? mcpRequests : llmRequests
    const id = database()
      .prepare(`SELECT json_extract(request_meta,'$.session') AS session FROM events WHERE ${where} AND id=?`)
      .get(Number(anchor[2]))?.session
    if (typeof id !== 'string') return null
    return {
      lure,
      id,
      sql: `${where} AND json_extract(request_meta,'$.session')=? AND lure_id IS (SELECT lure_id FROM events WHERE id=${Number(anchor[2])})`,
    }
  }
  return { lure: 'agent' as const, id: key, sql: `${sessionMessages} AND correlation=?` }
}

type Completion = { messages?: { role?: unknown; content?: unknown }[]; response?: unknown }
function contentText(content: unknown) {
  return typeof content === 'string' || Array.isArray(content) ? messageText(content) : null
}

// Each completion resends the whole history. Show only what is new since the linked turn: that is everything
// after the previous history and our reply, which the thread hash proved identical.
function completionTurns(rows: (Message & { history: number | null })[]) {
  let system: { text: string | null; capture: string } | null = null
  let previous: number | null = null
  const turns: Message[] = []
  for (const [index, row] of rows.entries()) {
    let data: Completion | null = null
    try {
      data = row.evidence ? JSON.parse(row.evidence) : null
    } catch {
      // A truncated capture can end mid-string. Show it as not stored rather than guessing.
    }
    const messages = Array.isArray(data?.messages) ? data.messages : null
    if (index === 0 && row.capture_status !== 'metadata-only') {
      const prompts = messages?.filter((m) => isSystemRole(m.role)).map((m) => contentText(m.content)) ?? []
      system = { text: prompts.length ? prompts.join('\n\n') : null, capture: row.capture_status }
    }
    const fresh = messages?.slice(previous === null ? 0 : previous + 1).filter((m) => !isSystemRole(m.role))
    previous = row.history
    const visitor = fresh?.length
      ? fresh.length === 1 && fresh[0].role === 'user'
        ? contentText(fresh[0].content)
        : fresh.map((m) => `${String(m.role)}: ${contentText(m.content) ?? ''}`).join('\n\n')
      : null
    const response = typeof data?.response === 'string' ? data.response : null
    turns.push({ ...row, evidence: JSON.stringify({ visitor_message: visitor, response }) })
  }
  return { rows: turns, system: system as { text: string | null; capture: string } | null }
}

function selection(key: string) {
  const session = scope(key)
  if (!session) return null
  const { id, lure, sql } = session
  const records = database()
    .prepare(`WITH members AS (SELECT id,request_id FROM events WHERE ${sql})
    SELECT id FROM events WHERE lure=? AND (id IN (SELECT id FROM members) OR request_id IN
    (SELECT request_id FROM members WHERE request_id<>'')) ORDER BY id`)
    .all(id, lure)
  if (!records.length) return null
  const ids = JSON.stringify(records.map((row) => row.id))
  const runs = database()
    .prepare(
      'SELECT DISTINCT run_id FROM evaluation_links WHERE event_id IN (SELECT value FROM json_each(?)) ORDER BY run_id DESC',
    )
    .all(ids)
  return {
    ...session,
    ids,
    count: records.length,
    runs: runs.map((row) => Number(row.run_id)),
    revision: createHash('sha256').update(ids).update(JSON.stringify(runs)).digest('hex'),
  }
}

export function deleteConversation(key: string, revision: string, actor: string | null = null) {
  return writeTransaction((db) => {
    const current = selection(key)
    if (!current || current.revision !== revision) return false
    const { changes } = db.prepare('DELETE FROM events WHERE id IN (SELECT value FROM json_each(?))').run(current.ids)
    logPurge(db, 'delete session', Number(changes), current.runs.length, 'manual', actor)
    return true
  })
}

export function* exportConversation(key: string) {
  const current = selection(key)
  if (!current) return
  const ids: number[] = JSON.parse(current.ids)
  const query = database().prepare('SELECT * FROM events WHERE id IN (SELECT value FROM json_each(?)) ORDER BY id')
  for (let i = 0; i < ids.length; i += 50) yield* query.all(JSON.stringify(ids.slice(i, i + 50)))
}

export function getConversation(key: string, q = '', now = Date.now(), page = 1, filters?: SessionSearch) {
  return readTransaction(database(), () => readConversation(key, q, now, page, filters))
}

// Only object arguments from a recorded interaction belong in the preview.
export const toolArguments = `CASE WHEN json_valid(evidence) THEN
  CASE WHEN json_type(evidence,'$.arguments')='object' THEN json_extract(evidence,'$.arguments') END END`

function firstInteraction(ids: string) {
  const row = database()
    .prepare(`SELECT ${toolArguments} AS args,capture_status,request_id
    FROM events WHERE id IN (SELECT value FROM json_each(?)) AND operation='tool_call'
    ORDER BY timestamp,id LIMIT 1`)
    .get(ids)
  if (!row) return null
  const response = database()
    .prepare(`SELECT http_status,json_extract(request_meta,'$.toolError') AS toolError
    FROM events WHERE request_id=nullif(?,'') AND operation='http_request' AND lure='mcp'`)
    .get(row.request_id)
  return {
    args: row.args ? JSON.stringify(JSON.parse(String(row.args)), null, 2) : null,
    capture: String(row.capture_status),
    status: response?.http_status == null ? null : Number(response.http_status),
    toolError: !!response?.toolError,
  }
}

function readConversation(key: string, q: string, now: number, page: number, filters?: SessionSearch) {
  const session = selection(key)
  if (!session) return null
  const { id, lure, sql } = session
  const db = database()
  const summary = db
    .prepare(`SELECT min(timestamp) AS started,max(timestamp) AS last,count(*) AS messages,
    count(DISTINCT source) AS peers FROM events WHERE ${sql}`)
    .get(id) as { started: string; last: string; messages: number; peers: number }
  const peer = String(
    db.prepare(`SELECT source FROM events WHERE ${sql} ORDER BY timestamp,id LIMIT 1`).get(id)?.source,
  )
  const stats = db
    .prepare(`SELECT sum(request_bytes) AS received,sum(response_bytes) AS sent,
    sum(operation='tool_call') AS tools FROM events WHERE id IN (SELECT value FROM json_each(?))`)
    .get(session.ids) as { received: number | null; sent: number | null; tools: number }
  const meta = db
    .prepare(`SELECT request_meta FROM events WHERE id IN (SELECT value FROM json_each(?))
    AND operation='http_request' AND request_meta IS NOT NULL ORDER BY id LIMIT 1`)
    .get(session.ids)
  const headers: Headers = meta ? (JSON.parse(String(meta.request_meta)).headers ?? {}) : {}
  const country = db
    .prepare(`SELECT json_extract(request_meta,'$.country') AS country FROM events
    WHERE id IN (SELECT value FROM json_each(?)) AND operation='http_request' AND source=?
    AND json_extract(request_meta,'$.country') IS NOT NULL ORDER BY id LIMIT 1`)
    .get(session.ids, peer)?.country
  const completions =
    lure === 'openai'
      ? completionTurns(
          db
            .prepare(`SELECT c.id,c.timestamp,c.detail,c.evidence,c.capture_status,NULL AS step,NULL AS answered,
    NULL AS mentions,NULL AS discovery,NULL AS path,h.timestamp AS sent,h.request_bytes,h.response_bytes,
    json_extract(h.request_meta,'$.historyLength') AS history FROM events h
    JOIN events c ON c.request_id=h.request_id AND c.operation='chat_completion' AND c.lure='openai'
    WHERE h.id IN (SELECT id FROM events WHERE ${sql}) AND h.request_id<>'' ORDER BY h.timestamp,h.id`)
            .all(id) as (Message & { history: number | null })[],
        )
      : null
  const rows =
    completions?.rows ??
    (lure === 'agent'
      ? (db
          .prepare(`SELECT m.id,m.timestamp,m.detail,m.evidence,m.capture_status,
    t.step,t.answered,t.mentions,d.timestamp AS discovery,d.detail AS path,
    h.timestamp AS sent,h.request_bytes,h.response_bytes FROM events m
    LEFT JOIN conversation_turns t ON t.event_id=m.id LEFT JOIN events d ON d.id=t.discovery_id
    LEFT JOIN events h ON h.request_id=m.request_id AND h.operation='http_request' AND h.lure='agent'
    WHERE m.id IN (SELECT id FROM events WHERE ${sql}) ORDER BY m.timestamp,m.id`)
          .all(id) as Message[])
      : [])
  const first = rows[0]
  const last = rows.at(-1)?.sent ?? summary.last
  const lifecycle =
    lure === 'agent'
      ? db.prepare('SELECT expires,script_json FROM conversations WHERE conversation_id=?').get(id)
      : undefined
  const identity = db
    .prepare(
      `SELECT lure_name||CASE WHEN lure_id IN (SELECT id FROM lures) THEN '' ELSE ' (deleted)' END AS label,http_path FROM events WHERE id IN (SELECT value FROM json_each(?)) ORDER BY http_path IS NULL,id LIMIT 1`,
    )
    .get(session.ids)
  const config = lifecycle?.script_json
    ? (JSON.parse(String(lifecycle.script_json)) as { idleMinutes: number; script: { name: string }[] })
    : undefined
  const idleMinutes = config?.idleMinutes ?? lures.agent.idleMinutes
  const systemKey =
    lure === 'openai'
      ? db
          .prepare(
            `SELECT json_extract(request_meta,'$.systemKey') AS key FROM events WHERE ${sql} ORDER BY id LIMIT 1`,
          )
          .get(id)?.key
      : null
  const window = Date.parse(last) + idleMinutes * 60000
  const expires =
    lure === 'openai'
      ? window
      : !lifecycle || lifecycle.expires === null
        ? null
        : lifecycle.expires === 0
          ? 0
          : Date.parse(last) + idleMinutes * 60000
  const state =
    lure === 'openai'
      ? window <= now
        ? 'Expired'
        : 'Active'
      : lure === 'mcp'
        ? 'Stateless'
        : !lifecycle
          ? 'Unknown'
          : expires === null
            ? 'Closed'
            : expires <= now
              ? 'Expired'
              : 'Active'
  return {
    id,
    key,
    lure,
    peer,
    country: typeof country === 'string' ? country : null,
    ...summary,
    last,
    ...stats,
    headers,
    expires,
    state,
    label: String(identity?.label ?? lures[lure].name),
    idleMinutes,
    mount: String(identity?.http_path ?? (lure === 'agent' ? endpoints.message.path : endpoints.request.path)),
    found: first?.discovery
      ? { path: first.path, ms: Date.parse(first.timestamp) - Date.parse(first.discovery) }
      : null,
    ...transcript(rows, config?.script),
    system: completions?.system ?? null,
    prompt:
      typeof systemKey === 'string'
        ? {
            fingerprint: systemKey.slice(0, 8),
            // Hashes only: this says two clients sent identical prompts, never what the prompt was.
            others: Number(
              db
                .prepare(`SELECT count(DISTINCT json_extract(request_meta,'$.session')) AS n FROM events
                WHERE ${llmRequests} AND json_extract(request_meta,'$.systemKey')=? AND timestamp>=?
                AND json_extract(request_meta,'$.session')<>?`)
                .get(systemKey, windowStart(filters?.window, now), id)?.n ?? 0,
            ),
          }
        : null,
    requests: lure === 'mcp' ? sessionRequests(id, page, Number(key.slice(4))) : [],
    interaction: lure === 'mcp' && stats.tools ? firstInteraction(session.ids) : null,
    nearby: nearbyActivity(peer, lure, summary.started, last),
    position: sessionPosition(key, q, now, filters) ?? null,
    runs: session.runs,
    revision: session.revision,
    eventCount: session.count,
    reviewEvents:
      lure === 'agent'
        ? rows.map((row) => row.id)
        : db
            .prepare(`SELECT id FROM events WHERE ${sql} ORDER BY id LIMIT 100`)
            .all(id)
            .map((row) => Number(row.id)),
  }
}
export type Conversation = NonNullable<ReturnType<typeof getConversation>>
