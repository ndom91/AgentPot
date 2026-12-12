import { heartbeatFresh } from '../lib/listener.ts'
import { sanitizeEvidence } from './capture.mjs'
import { baseColumns, database, sessionMessages, writeTransaction } from './database.ts'
import { turnMentions } from './mentions.ts'
import {
  EventsChangedError,
  enforceLimits,
  readLimits,
  reviewChange,
  snapshot,
  storageReport,
} from './retention-store.ts'

const summaryColumns = `${baseColumns}, visitor_field, stored_bytes, dropped_string_bytes, dropped_json_bytes, depth_limited`
export function cleanupEvents() {
  return writeTransaction(enforceLimits)
}

export function recordEvent(event) {
  return writeTransaction((store) => insertEvent(store, event))
}

export function insertEvent(
  store,
  {
    lure,
    operation,
    source,
    correlation = null,
    detail = '',
    evidence,
    httpMethod = null,
    httpPath = null,
    httpStatus = null,
    requestBytes = null,
    responseBytes = null,
    durationMs = null,
    httpOutcome = null,
    requestId = null,
    requestMeta,
    discoveryId,
    lureId,
    lureName,
  },
) {
  let text = null
  let capture
  let status = 'metadata-only'
  if (evidence !== undefined && capturesContent()) {
    try {
      capture = sanitizeEvidence(evidence)
      text = capture.text
      status =
        [capture.redacted && 'redacted', capture.truncated && 'truncated'].filter(Boolean).join(', ') || 'captured'
    } catch {
      status = 'capture-failed'
      console.error('Event capture failed; storing metadata only')
    }
  }
  const { lastInsertRowid } = store
    .prepare(
      `INSERT INTO events (timestamp, lure, operation, source, correlation, detail, evidence, capture_status,
        http_method, http_path, http_status, request_bytes, response_bytes, duration_ms, http_outcome, request_id,
        visitor_field, stored_bytes, dropped_string_bytes, dropped_json_bytes, depth_limited, request_meta,lure_id,lure_name)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,?,?)`,
    )
    .run(
      new Date().toISOString(),
      lure,
      operation,
      source,
      correlation,
      detail,
      text,
      status,
      httpMethod,
      httpPath,
      httpStatus,
      requestBytes,
      responseBytes,
      durationMs,
      httpOutcome,
      requestId,
      capture
        ? ({ message: 'visitor_message', chat_completion: 'messages', completion: 'messages', tool_call: 'arguments' }[
            operation
          ] ?? null)
        : null,
      capture ? Buffer.byteLength(text) : null,
      capture?.droppedStringBytes ?? null,
      capture?.droppedJsonBytes ?? null,
      capture ? Number(capture.depthLimited) : null,
      requestMeta ? JSON.stringify(requestMeta) : null,
      lureId ?? (lure === 'unmatched' ? null : lure),
      lureName ?? null,
    )
  if (lure === 'agent' && operation === 'message') {
    const step = /^question (\d+)$/.exec(detail)?.[1]
    store
      .prepare(`INSERT INTO conversation_turns(event_id,discovery_id,step,mentions)
      VALUES (?,(SELECT id FROM events WHERE id=? AND operation='discovery' AND lure='agent'),?,?)`)
      .run(lastInsertRowid, discoveryId ?? null, step ? `q${step}` : null, turnMentions(text, status))
  }
  enforceLimits(store)
  return lastInsertRowid
}

export function listEvents() {
  return database().prepare(`SELECT ${summaryColumns}, evidence FROM events ORDER BY id DESC LIMIT 200`).all()
}

// Bound each read and stop at the initial high-water mark, even while traffic continues.
export function* exportEvents({ lure, conversation }) {
  const store = database()
  const { lastIssuedId } = getDeletionSnapshot()
  const filter = conversation ? `AND ${sessionMessages} AND correlation=?` : lure ? 'AND lure=?' : ''
  const args = conversation || lure ? [conversation || lure] : []
  const query = store.prepare(`SELECT ${summaryColumns}, evidence FROM events
    WHERE id > ? AND id <= ? ${filter} ORDER BY id LIMIT 50`)
  let cursor = 0
  while (cursor < lastIssuedId) {
    const rows = query.all(cursor, lastIssuedId, ...args)
    if (!rows.length) break
    for (const row of rows) {
      cursor = row.id
      yield row
    }
  }
}

export function queryEvents({ lure = null, before = null, after = null, event = null } = {}) {
  const store = database()
  const limit = 50
  const filter = lure === null ? '' : ' AND lure = ?'
  const filterArgs = lure === null ? [] : [lure]
  store.exec('BEGIN')
  try {
    const total = countEvents()
    const matching =
      lure === null
        ? total
        : Number(store.prepare('SELECT count(*) AS count FROM events WHERE lure = ?').get(lure).count)
    const direction = after === null ? 'DESC' : 'ASC'
    const cursor = before ?? after
    const cursorClause = cursor === null ? '' : ` AND id ${before === null ? '>' : '<'} ?`
    const events = store
      .prepare(
        `SELECT ${summaryColumns},
          CASE WHEN ${sessionMessages} THEN correlation
            WHEN lure = 'agent' AND operation = 'http_request' AND request_id IS NOT NULL THEN
              (SELECT correlation FROM events WHERE ${sessionMessages} AND request_id = page.request_id LIMIT 1)
          END AS sessionId
        FROM events AS page WHERE 1=1${filter}${cursorClause} ORDER BY id ${direction} LIMIT ?`,
      )
      .all(...filterArgs, ...(cursor === null ? [] : [cursor]), limit)
    if (after !== null) events.reverse()
    const has = (id, operator) =>
      Boolean(store.prepare(`SELECT 1 FROM events WHERE id ${operator} ?${filter} LIMIT 1`).get(id, ...filterArgs))
    const hasNewer = events.length > 0 && has(events[0].id, '>')
    const hasOlder = events.length > 0 && has(events[events.length - 1].id, '<')
    const selected = events.find(({ id }) => id === event) ?? null
    const related = selected ? readPageEvidence(store, events, selected) : []
    store.exec('COMMIT')
    return { events, total, matching, hasNewer, hasOlder, selected, related }
  } catch (error) {
    store.exec('ROLLBACK')
    throw error
  }
}

function readPageEvidence(store, events, selected) {
  const ids =
    selected.lure === 'agent' && selected.correlation
      ? events
          .filter((event) => event.lure === 'agent' && event.correlation === selected.correlation)
          .map(({ id }) => id)
      : [selected.id]
  return store
    .prepare(
      `SELECT id, timestamp, lure, capture_status, evidence FROM events
      WHERE id IN (${ids.map(() => '?').join(', ')}) ORDER BY id`,
    )
    .all(...ids)
}

export function countEvents() {
  return Number(database().prepare('SELECT count(*) AS count FROM events').get().count)
}

export function heartbeat(instance, address, started, lastError) {
  database()
    .prepare('INSERT OR REPLACE INTO listener(id,instance,address,started,seen,last_error) VALUES (1, ?, ?, ?, ?, ?)')
    .run(instance, address, started, Date.now(), lastError)
}

export function listenerStopped(instance, address, launched = 0) {
  const db = database()
  // A bind failure can leave a previous launch's row in the same database.
  if (launched) db.prepare('DELETE FROM listener WHERE instance <> ? AND seen < ?').run(instance, launched)
  db.prepare(`INSERT INTO listener(id,instance,address,started,seen,stopped) VALUES (1,?,?,0,0,?)
      ON CONFLICT(id) DO UPDATE SET stopped=coalesce(listener.stopped,excluded.stopped)
      WHERE listener.instance=excluded.instance`).run(instance, address, Date.now())
}

export function listenerStatus(instance) {
  const row = database()
    .prepare('SELECT address, started, seen, stopped, last_error FROM listener WHERE instance = ?')
    .get(instance)
  if (!row) return null
  return {
    ...row,
    fresh: row.stopped === null && heartbeatFresh(row.seen, Date.now()),
    uptime: Math.floor((row.seen - row.started) / 1000),
  }
}

export function lureActivity() {
  return database()
    .prepare(`SELECT lure, count(*) AS events,
    sum(operation = 'http_request') AS requests,
    sum(operation IN ('message', 'chat_completion', 'completion','tool_call')) AS interactions,
    max(timestamp) AS latest FROM events GROUP BY lure`)
    .all()
}

function capturesContent() {
  return process.env.AGENTPOT_CAPTURE !== 'metadata'
}

export function getRetentionPolicy() {
  return { ...readLimits(database()), content: capturesContent() }
}

export function getStorage() {
  return storageReport(database())
}

export function changeRetention(change, expected) {
  return reviewChange(database(), change, expected)
}

export function getDeletionSnapshot() {
  // The sequence changes even when a new event replaces an older one at the cap.
  return snapshot(database())
}

export { EventsChangedError }

export function deleteEvents(id, expectedSnapshot) {
  const store = database()
  if (id === null) {
    if (!expectedSnapshot) throw new EventsChangedError('Events changed; review again')
    changeRetention(
      { kind: 'all' },
      { ...expectedSnapshot, removed: expectedSnapshot.count, removedRuns: expectedSnapshot.runs },
    )
    return
  }
  store
    .prepare(`WITH target AS MATERIALIZED (SELECT lure, correlation FROM events WHERE id = ?)
    DELETE FROM events WHERE id = ? OR (lure, correlation) =
    (SELECT lure, nullif(correlation, '') FROM target)`)
    .run(id, id)
}
