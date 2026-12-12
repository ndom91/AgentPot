import { randomUUID } from 'node:crypto'
import { closeSync, mkdirSync, openSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { lures } from '../lib/lures.ts'
import { sanitizeEvidence } from './capture.mjs'
import {
  EventsChangedError,
  enforceLimits,
  migrateRetention,
  readLimits,
  reviewChange,
  snapshot,
  storageReport,
} from './retention-store.ts'

const baseColumns = `id, timestamp, lure, operation, source, correlation, detail, capture_status,
  http_method, http_path, http_status, request_bytes, response_bytes, duration_ms, http_outcome, request_id`
const summaryColumns = `${baseColumns}, visitor_field, stored_bytes, dropped_string_bytes, dropped_json_bytes, depth_limited`
let db

export function database() {
  if (db) return db
  if (process.env.AGENTPOT_CAPTURE && !['content', 'metadata'].includes(process.env.AGENTPOT_CAPTURE)) {
    throw new Error('AGENTPOT_CAPTURE must be content or metadata')
  }
  const path =
    process.env.AGENTPOT_DB === ':memory:' ? ':memory:' : resolve(process.env.AGENTPOT_DB || './data/events.sqlite')
  if (path !== ':memory:') {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
    closeSync(openSync(path, 'a', 0o600))
  }
  const store = new DatabaseSync(path)
  try {
    store.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; BEGIN IMMEDIATE')
    migrate(store)
    migrateRetention(store)
    if (!store.prepare('SELECT 1 FROM event_schema_migrations WHERE version=4').get()) {
      store.exec(`ALTER TABLE events ADD COLUMN visitor_field TEXT;
        ALTER TABLE events ADD COLUMN stored_bytes INTEGER;
        ALTER TABLE events ADD COLUMN dropped_string_bytes INTEGER;
        ALTER TABLE events ADD COLUMN dropped_json_bytes INTEGER;
        ALTER TABLE events ADD COLUMN depth_limited INTEGER;
        INSERT INTO event_schema_migrations VALUES(4);`)
    }
    store.exec(`CREATE TABLE IF NOT EXISTS evaluations (
      id INTEGER PRIMARY KEY AUTOINCREMENT, timestamp TEXT NOT NULL, report TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS evaluation_links (
      run_id INTEGER REFERENCES evaluations(id) ON DELETE CASCADE,
      event_id INTEGER REFERENCES events(id) ON DELETE CASCADE, PRIMARY KEY(run_id,event_id)
    );
    CREATE INDEX IF NOT EXISTS evaluation_events ON evaluation_links(event_id);
    CREATE TRIGGER IF NOT EXISTS drop_linked_reviews BEFORE DELETE ON events BEGIN
      DELETE FROM evaluations WHERE id IN (SELECT run_id FROM evaluation_links WHERE event_id=OLD.id);
    END;`)
    store.exec(`CREATE TABLE IF NOT EXISTS conversations (
      conversation_id TEXT PRIMARY KEY, last_event INTEGER UNIQUE NOT NULL REFERENCES events(id) ON DELETE CASCADE,
      turn INTEGER NOT NULL, expires INTEGER
    )`)
    store.exec(`CREATE TABLE IF NOT EXISTS listener (
      id INTEGER PRIMARY KEY CHECK(id=1), instance TEXT, address TEXT, started INTEGER, seen INTEGER, last_error TEXT
    )`)
    store.exec(`CREATE INDEX IF NOT EXISTS events_session_request ON events(request_id) WHERE ${sessionMessages}`)
    store.exec('COMMIT')
  } catch (error) {
    store.close()
    throw error
  }
  db = store
  return db
}

function migrate(store) {
  store.exec('CREATE TABLE IF NOT EXISTS event_schema_migrations (version INTEGER PRIMARY KEY)')
  if (store.prepare('SELECT 1 FROM event_schema_migrations WHERE version = 2').get()) return

  const oldColumns = new Set(
    store
      .prepare('PRAGMA table_info(events)')
      .all()
      .map(({ name }) => name),
  )
  store.exec(`
    CREATE TABLE events_next (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      timestamp TEXT NOT NULL,
      lure TEXT NOT NULL,
      operation TEXT NOT NULL,
      source TEXT NOT NULL,
      correlation TEXT,
      detail TEXT NOT NULL,
      evidence TEXT,
      capture_status TEXT NOT NULL DEFAULT 'metadata-only',
      http_method TEXT,
      http_path TEXT,
      http_status INTEGER,
      request_bytes INTEGER,
      response_bytes INTEGER,
      duration_ms INTEGER,
      http_outcome TEXT,
      request_id TEXT
    )
  `)
  if (oldColumns.size > 0) {
    const sharedColumns = `${baseColumns}, evidence`
      .split(',')
      .map((column) => column.trim())
      .filter((column) => oldColumns.has(column))
      .join(', ')
    store.exec(`INSERT INTO events_next (${sharedColumns}) SELECT ${sharedColumns} FROM events; DROP TABLE events`)
  }
  store.exec(`
    ALTER TABLE events_next RENAME TO events;
    CREATE INDEX events_timestamp ON events(timestamp);
    CREATE INDEX events_lure ON events(lure);
    INSERT INTO event_schema_migrations (version) VALUES (2);
  `)
}

export function writeTransaction(fn) {
  const store = database()
  store.exec('BEGIN IMMEDIATE')
  try {
    const result = fn(store)
    store.exec('COMMIT')
    return result
  } catch (error) {
    store.exec('ROLLBACK')
    throw error
  }
}

export function cleanupEvents() {
  return writeTransaction(enforceLimits)
}

export function recordEvent(event) {
  return writeTransaction((store) => insertEvent(store, event))
}

function insertEvent(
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
        visitor_field, stored_bytes, dropped_string_bytes, dropped_json_bytes, depth_limited)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
        ? ({ message: 'visitor_message', chat_completion: 'messages', tool_call: 'arguments' }[operation] ?? null)
        : null,
      capture ? Buffer.byteLength(text) : null,
      capture?.droppedStringBytes ?? null,
      capture?.droppedJsonBytes ?? null,
      capture ? Number(capture.depthLimited) : null,
    )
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

const sessionMessages = `lure = 'agent' AND operation = 'message' AND correlation <> ''`
const sessionPageSize = 50
const lifecycle = `CASE WHEN turn IS NULL THEN 'Unknown' WHEN expires IS NULL THEN 'Completed'
  WHEN expires <= ? THEN 'Expired' ELSE 'Active' END`

export function advanceConversation({ conversation_id: existing, message }, source, requestId) {
  const { questions, closing, idleMinutes, maxSessions } = lures.agent
  return writeTransaction((store) => {
    const now = Date.now()
    let index = 0
    if (existing !== undefined) {
      const state =
        typeof existing === 'string' &&
        store.prepare('SELECT turn FROM conversations WHERE conversation_id=? AND expires>?').get(existing, now)
      if (!state) return { status: 400, body: { error: 'Unknown conversation' } }
      index = state.turn
    } else if (store.prepare('SELECT count(*) AS n FROM conversations WHERE expires>?').get(now).n >= maxSessions) {
      return { status: 503, body: { error: 'Service unavailable' } }
    }
    const id = existing ?? randomUUID()
    const done = index >= questions.length
    const response = done ? closing : questions[index]
    const eventId = insertEvent(store, {
      lure: 'agent',
      operation: 'message',
      source,
      requestId,
      correlation: id,
      detail: done ? 'completed' : `question ${index + 1}`,
      evidence: { visitor_message: message ?? null, response },
    })
    store
      .prepare('INSERT OR REPLACE INTO conversations(conversation_id,last_event,turn,expires) VALUES (?,?,?,?)')
      .run(id, eventId, index + 1, done ? null : now + idleMinutes * 60000)
    return { status: 200, body: { conversation_id: id, message: response, completed: done } }
  })
}

export function querySessions({ page = 1, q = '' } = {}) {
  // Match peers after grouping so a source filter never shortens a conversation.
  const peer = q ? 'min(CASE WHEN instr(lower(source), lower(?)) THEN source END)' : 'NULL'
  const filter = q ? 'HAVING matchedPeer IS NOT NULL OR instr(lower(correlation), lower(?))' : ''
  const sessions = database()
    .prepare(
      `SELECT correlation, ${peer} AS matchedPeer, min(source) AS source, count(DISTINCT source) AS sources,
        min(timestamp) AS firstActivity, max(timestamp) AS lastActivity, count(*) AS messages, ${lifecycle} AS state
      FROM events LEFT JOIN conversations ON correlation=conversation_id WHERE ${sessionMessages}
      GROUP BY correlation ${filter} ORDER BY lastActivity DESC, max(id) DESC LIMIT ? OFFSET ?`,
    )
    .all(...(q ? [q] : []), Date.now(), ...(q ? [q] : []), sessionPageSize + 1, (page - 1) * sessionPageSize)
  return { sessions: sessions.slice(0, sessionPageSize), hasMore: sessions.length > sessionPageSize }
}

export function queryConversation(correlation, page = 1) {
  // Sort just the IDs and timestamps before loading the requested page of evidence.
  const messages = database()
    .prepare(
      `WITH history AS (
        SELECT id FROM events WHERE ${sessionMessages} AND correlation = ?
        ORDER BY timestamp, id LIMIT ? OFFSET ?
      )
      SELECT id, timestamp, source, lure, capture_status, evidence FROM events
      WHERE id IN (SELECT id FROM history) ORDER BY timestamp, id`,
    )
    .all(correlation, sessionPageSize + 1, (page - 1) * sessionPageSize)
  const state =
    database()
      .prepare(`SELECT ${lifecycle} AS state FROM conversations WHERE conversation_id=?`)
      .get(Date.now(), correlation)?.state ?? 'Unknown'
  return { messages: messages.slice(0, sessionPageSize), hasMore: messages.length > sessionPageSize, state }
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
    .prepare('INSERT OR REPLACE INTO listener VALUES (1, ?, ?, ?, ?, ?)')
    .run(instance, address, started, Date.now(), lastError)
}

export function listenerStatus(instance) {
  const row = database()
    .prepare('SELECT address, started, seen, last_error FROM listener WHERE instance = ?')
    .get(instance)
  if (!row) return null
  const age = Date.now() - row.seen
  return { ...row, fresh: age >= 0 && age < 15000, uptime: Math.floor((row.seen - row.started) / 1000) }
}

export function lureActivity() {
  return database()
    .prepare(`SELECT lure, count(*) AS events,
    sum(operation = 'http_request') AS requests,
    sum(operation IN ('message', 'chat_completion', 'tool_call')) AS interactions,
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
