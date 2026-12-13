import { randomUUID } from 'node:crypto'
import { type Http, template } from '../lib/lure-config.ts'
import { lures } from '../lib/lures.ts'
import type { SessionSearch } from '../lib/sessions.ts'
import { captureTransaction, cursors, type Discovery, writesPaused } from './capture-queue.ts'
import { database, sessionEntries, sessionMessages } from './database.ts'
import { type EventEvidence, insertEvent } from './events.mjs'
import { turn } from './lure-handler.ts'

export type HttpSession = {
  instance: string | null
  label: string | null
  key: string
  lure: 'agent' | 'mcp' | 'openai'
  state: 'Active' | 'Completed' | 'Expired' | 'Unknown'
  correlation: string
  matchedPeer: string | null
  source: string
  sources: number
  firstActivity: string
  lastActivity: string
  messages: number
}
const sessionPageSize = 50
const lifecycle = `CASE WHEN turn IS NULL THEN 'Unknown' WHEN expires IS NULL THEN 'Completed'
  WHEN expires <= ? THEN 'Expired' ELSE 'Active' END`

export function advanceConversation(
  { conversation_id: existing, message }: { conversation_id?: unknown; message?: string },
  source: string,
  requestId: string,
  discoveryId?: Discovery,
  active = { id: 'agent', name: 'Customer Support', version: 1, config: template('http', true).config as Http },
) {
  const { maxSessions } = lures.agent
  return captureTransaction((store) => {
    let { config, version } = active
    const now = Date.now()
    let index = 0
    if (existing !== undefined) {
      const pending = typeof existing === 'string' ? cursors.get(existing) : undefined
      const state = pending
        ? pending.lure_id === active.id && (pending.expires === null || pending.expires > now) && pending
        : typeof existing === 'string' &&
          store
            .prepare(
              'SELECT turn,script_version,script_json FROM conversations WHERE conversation_id=? AND lure_id=? AND (expires>? OR expires IS NULL)',
            )
            .get(existing, active.id, now)
      if (!state) return { status: 400, body: { error: 'Unknown conversation' } }
      index = Number(state.turn)
      config = JSON.parse(String(state.script_json))
      version = Number(state.script_version)
    } else if (
      Number(store.prepare('SELECT count(*) AS n FROM conversations WHERE expires>?').get(now)?.n) + cursors.size >=
      maxSessions
    ) {
      return { status: 503, body: { error: 'Service unavailable' } }
    }
    const id = typeof existing === 'string' ? existing : randomUUID()
    const result = turn(config, index, id, message)
    if (!result.body.step) return result
    const { done, reply: response, step } = result.body
    const cursor = {
      turn: index + 1,
      expires: done ? null : now + config.idleMinutes * 60000,
      lure_id: active.id,
      script_version: version,
      script_json: JSON.stringify(config),
    }
    const eventId = insertEvent(
      store,
      {
        lure: 'agent',
        lureId: active.id,
        lureName: active.name,
        operation: 'message',
        source,
        requestId,
        correlation: id,
        detail: done ? 'completed' : step === 'intro' ? 'intro' : `question ${step.slice(1)}`,
        evidence: { visitor_message: message ?? null, response },
        discoveryId: index === 0 ? discoveryId : undefined,
      },
      (store, eventId) => {
        if (index)
          store
            .prepare(
              'UPDATE conversation_turns SET answered=1 WHERE event_id=(SELECT last_event FROM conversations WHERE conversation_id=?)',
            )
            .run(id)
        store
          .prepare(
            'INSERT OR REPLACE INTO conversations(conversation_id,last_event,turn,expires,lure_id,script_version,script_json) VALUES (?,?,?,?,?,?,?)',
          )
          .run(id, eventId, cursor.turn, cursor.expires, cursor.lure_id, cursor.script_version, cursor.script_json)
      },
    )
    if (writesPaused() && eventId) cursors.set(id, cursor)
    return result
  })
}

function sessionList(q: string, now = Date.now()) {
  // Match peers after grouping so a source filter never shortens a conversation.
  const peer = q ? 'min(CASE WHEN instr(lower(source), lower(?))=1 THEN source END)' : 'NULL'
  const filter = q ? 'HAVING matchedPeer IS NOT NULL OR (length(?)>=4 AND instr(lower(correlation), lower(?)))' : ''
  return {
    sql: `SELECT lure,instance,correlation,lure_name||CASE WHEN instance IN (SELECT id FROM lures) THEN '' ELSE ' (deleted)' END AS label,case lure when 'mcp' then 'mcp-'||min(id) when 'openai' then 'llm-'||min(id) else correlation end as key,
    ${peer} AS matchedPeer, min(source) AS source, count(DISTINCT source) AS sources,
    min(timestamp) AS firstActivity, max(timestamp) AS lastActivity, min(id) AS firstId,count(*) AS messages, ${lifecycle} AS state
    FROM (${sessionEntries}) LEFT JOIN conversations ON lure='agent' AND correlation=conversation_id
    GROUP BY lure,instance,correlation ${filter}`,
    args: [...(q ? [q] : []), now, ...(q ? [q, q] : [])],
  }
}
const ordering = 'ORDER BY firstActivity DESC, firstId DESC'
export function windowStart(window: SessionSearch['window'], now: number) {
  return new Date(now - { '24h': 1, '7d': 7, '30d': 30 }[window ?? '7d'] * 86400000).toISOString()
}

function filteredSessions(q: string, now: number, state: SessionSearch['state'], lure?: string) {
  const { sql, args } = sessionList(q, now)
  // MCP and completion threads are stateless: this is an activity window, never a server-side timeout.
  const cutoff = new Date(now - lures.agent.idleMinutes * 60000).toISOString()
  const condition = state
    ? `AND CASE WHEN lure IN ('mcp','openai') THEN lastActivity ${state === 'open' ? '>' : '<='} ? ELSE state=? END`
    : ''
  const stateArgs = state ? [cutoff, state === 'open' ? 'Active' : 'Expired'] : []
  const filtered = `SELECT * FROM (${sql}) WHERE firstActivity>=? ${condition}`
  return {
    filtered,
    scoped: `${filtered} ${lure ? 'AND coalesce(instance,lure)=?' : ''}`,
    params: (from: string) => [...args, from, ...stateArgs],
    scopedParams: (from: string) => [...args, from, ...stateArgs, ...(lure ? [lure] : [])],
  }
}

export function sessionPosition(key: string, q = '', now = Date.now(), filters?: SessionSearch) {
  const { scoped, scopedParams } = filteredSessions(q, now, filters?.state, filters?.lure)
  return database()
    .prepare(`SELECT * FROM (SELECT key,row_number() over w as position,count(*) over() as total,
    lag(key) over w as previous,lead(key) over w as next FROM (${scoped}) WINDOW w AS (${ordering})) WHERE key=?`)
    .get(...scopedParams(filters ? windowStart(filters.window, now) : ''), key) as
    | { position: number; total: number; previous: string | null; next: string | null }
    | undefined
}
export function querySessions({
  page = 1,
  q = '',
  lureId,
  from = '',
  wider = from,
  state,
  now = Date.now(),
}: {
  page?: number
  q?: string
  lureId?: string
  from?: string
  wider?: string
  state?: 'open' | 'expired'
  now?: number
} = {}) {
  const { filtered, scoped, params, scopedParams } = filteredSessions(q, now, state, lureId)
  const sessions = database()
    .prepare(`${scoped} ${ordering} LIMIT ? OFFSET ?`)
    .all(...scopedParams(from), sessionPageSize + 1, (page - 1) * sessionPageSize) as HttpSession[]
  const totals = database()
    .prepare(`SELECT coalesce(instance,lure) AS id, label, lure,
    sum(firstActivity>=?) AS n, count(*) AS wider FROM (${filtered}) GROUP BY lure,instance`)
    .all(from, ...params(wider)) as {
    id: string
    label: string | null
    lure: 'agent' | 'mcp' | 'openai'
    n: number
    wider: number
  }[]
  return { sessions: sessions.slice(0, sessionPageSize), hasMore: sessions.length > sessionPageSize, totals }
}

export function queryConversation(
  correlation: string,
  page = 1,
  cursor?: { timestamp: string; id: number; earlier: boolean },
) {
  const direction = cursor?.earlier ? 'DESC' : 'ASC'
  const boundary = cursor ? `AND (timestamp,id) ${cursor.earlier ? '<' : '>'} (?,?)` : ''
  // Sort just the IDs and timestamps before loading the requested page of evidence.
  const messages = database()
    .prepare(
      `WITH history AS (
        SELECT id FROM events WHERE ${sessionMessages} AND correlation = ? ${boundary}
        ORDER BY timestamp ${direction}, id ${direction} LIMIT ? OFFSET ?
      )
      SELECT id, timestamp, source, lure, capture_status, evidence FROM events
      WHERE id IN (SELECT id FROM history) ORDER BY timestamp ${direction}, id ${direction}`,
    )
    .all(
      correlation,
      ...(cursor ? [cursor.timestamp, cursor.id] : []),
      sessionPageSize + 1,
      cursor ? 0 : (page - 1) * sessionPageSize,
    ) as (EventEvidence & { source: string })[]
  const state =
    (database()
      .prepare(`SELECT ${lifecycle} AS state FROM conversations WHERE conversation_id=?`)
      .get(Date.now(), correlation)?.state as HttpSession['state'] | undefined) ?? 'Unknown'
  const batch = messages.slice(0, sessionPageSize)
  const more = messages.length > sessionPageSize
  return {
    messages: cursor?.earlier ? batch.reverse() : batch,
    hasEarlier: cursor ? (cursor.earlier ? more : true) : page > 1,
    hasMore: cursor?.earlier ? true : more,
    state,
  }
}
