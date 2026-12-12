import { randomUUID } from 'node:crypto'
import { lures } from '../lib/lures.ts'
import { database, sessionEntries, sessionMessages, writeTransaction } from './database.ts'
import { type EventEvidence, insertEvent } from './events.mjs'

export type HttpSession = {
  key: string
  lure: 'agent' | 'mcp'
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
  discoveryId?: number,
) {
  const { script, closing, idleMinutes, maxSessions } = lures.agent
  return writeTransaction((store) => {
    const now = Date.now()
    let index = 0
    if (existing !== undefined) {
      const state =
        typeof existing === 'string' &&
        store.prepare('SELECT turn FROM conversations WHERE conversation_id=? AND expires>?').get(existing, now)
      if (!state) return { status: 400, body: { error: 'Unknown conversation' } }
      index = Number(state.turn)
    } else if (
      Number(store.prepare('SELECT count(*) AS n FROM conversations WHERE expires>?').get(now)?.n) >= maxSessions
    ) {
      return { status: 503, body: { error: 'Service unavailable' } }
    }
    const id = typeof existing === 'string' ? existing : randomUUID()
    const done = index >= script.length
    const response = script[index]?.question ?? closing
    if (index)
      store
        .prepare(
          'UPDATE conversation_turns SET answered=1 WHERE event_id=(SELECT last_event FROM conversations WHERE conversation_id=?)',
        )
        .run(id)
    const eventId = insertEvent(store, {
      lure: 'agent',
      operation: 'message',
      source,
      requestId,
      correlation: id,
      detail: done ? 'completed' : `question ${index + 1}`,
      evidence: { visitor_message: message ?? null, response },
      discoveryId: index === 0 ? discoveryId : undefined,
    })
    store
      .prepare('INSERT OR REPLACE INTO conversations(conversation_id,last_event,turn,expires) VALUES (?,?,?,?)')
      .run(id, eventId, index + 1, done ? null : now + idleMinutes * 60000)
    return { status: 200, body: { conversation_id: id, message: response, completed: done } }
  })
}

function sessionList(q: string) {
  // Match peers after grouping so a source filter never shortens a conversation.
  const peer = q ? 'min(CASE WHEN instr(lower(source), lower(?)) THEN source END)' : 'NULL'
  const filter = q ? 'HAVING matchedPeer IS NOT NULL OR instr(lower(correlation), lower(?))' : ''
  return {
    sql: `SELECT lure,correlation,case when lure='mcp' then 'mcp-'||min(id) else correlation end as key,
    ${peer} AS matchedPeer, min(source) AS source, count(DISTINCT source) AS sources,
    min(timestamp) AS firstActivity, max(timestamp) AS lastActivity, max(id) AS latestId,count(*) AS messages, ${lifecycle} AS state
    FROM (${sessionEntries}) LEFT JOIN conversations ON lure='agent' AND correlation=conversation_id
    GROUP BY lure,correlation ${filter}`,
    args: [...(q ? [q] : []), Date.now(), ...(q ? [q] : [])],
  }
}
const ordering = 'ORDER BY lastActivity DESC, latestId DESC'
export function sessionPosition(key: string, q = '') {
  const { sql, args } = sessionList(q)
  return database()
    .prepare(`SELECT * FROM (SELECT key,row_number() over w as position,count(*) over() as total,
    lag(key) over w as previous,lead(key) over w as next FROM (${sql}) WINDOW w AS (${ordering})) WHERE key=?`)
    .get(...args, key) as { position: number; total: number; previous: string | null; next: string | null } | undefined
}
export function querySessions({ page = 1, q = '' } = {}) {
  const { sql, args } = sessionList(q)
  const sessions = database()
    .prepare(`${sql} ${ordering} LIMIT ? OFFSET ?`)
    .all(...args, sessionPageSize + 1, (page - 1) * sessionPageSize) as HttpSession[]
  return { sessions: sessions.slice(0, sessionPageSize), hasMore: sessions.length > sessionPageSize }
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
