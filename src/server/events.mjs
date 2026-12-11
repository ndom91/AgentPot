import { closeSync, mkdirSync, openSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { sanitizeEvidence } from './capture.mjs'

const retentionMs = 7 * 24 * 60 * 60 * 1000
const maxEvents = 10000
let db

function database() {
  if (db) return db
  if (process.env.AGENTPOT_CAPTURE && !['content', 'metadata'].includes(process.env.AGENTPOT_CAPTURE)) {
    throw new Error('AGENTPOT_CAPTURE must be content or metadata')
  }
  const path = resolve(process.env.AGENTPOT_DB || './data/events.sqlite')
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  closeSync(openSync(path, 'a', 0o600))
  db = new DatabaseSync(path)
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS events (
      id INTEGER PRIMARY KEY,
      timestamp TEXT NOT NULL,
      lure TEXT NOT NULL,
      operation TEXT NOT NULL,
      source TEXT NOT NULL,
      correlation TEXT,
      detail TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS events_timestamp ON events(timestamp);
  `)
  db.exec('BEGIN IMMEDIATE')
  try {
    db.exec('CREATE TABLE IF NOT EXISTS event_schema_migrations (version INTEGER PRIMARY KEY)')
    const columns = db.prepare('PRAGMA table_info(events)').all()
    if (!columns.some((column) => column.name === 'evidence')) {
      db.exec('ALTER TABLE events ADD COLUMN evidence TEXT')
      db.exec("ALTER TABLE events ADD COLUMN capture_status TEXT NOT NULL DEFAULT 'metadata-only'")
    }
    for (const [name, type] of [
      ['http_method', 'TEXT'],
      ['http_path', 'TEXT'],
      ['http_status', 'INTEGER'],
      ['request_bytes', 'INTEGER'],
      ['response_bytes', 'INTEGER'],
      ['duration_ms', 'INTEGER'],
      ['http_outcome', 'TEXT'],
    ]) {
      if (!columns.some((column) => column.name === name)) db.exec(`ALTER TABLE events ADD COLUMN ${name} ${type}`)
    }
    db.exec('INSERT OR IGNORE INTO event_schema_migrations (version) VALUES (1)')
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
  return db
}

export function cleanupEvents() {
  const store = database()
  store.prepare('DELETE FROM events WHERE timestamp < ?').run(new Date(Date.now() - retentionMs).toISOString())
  store.prepare('DELETE FROM events WHERE id NOT IN (SELECT id FROM events ORDER BY id DESC LIMIT ?)').run(maxEvents)
}

export function recordEvent({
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
}) {
  const store = database()
  let text = null
  let status = 'metadata-only'
  if (evidence !== undefined && process.env.AGENTPOT_CAPTURE !== 'metadata') {
    try {
      const capture = sanitizeEvidence(evidence)
      text = capture.text
      status =
        [capture.redacted && 'redacted', capture.truncated && 'truncated'].filter(Boolean).join(', ') || 'captured'
    } catch {
      status = 'capture-failed'
      console.error('Event capture failed; storing metadata only')
    }
  }
  store
    .prepare(
      `INSERT INTO events (timestamp, lure, operation, source, correlation, detail, evidence, capture_status,
        http_method, http_path, http_status, request_bytes, response_bytes, duration_ms, http_outcome)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
    )
  cleanupEvents()
}

export function listEvents() {
  return database()
    .prepare(
      `SELECT id, timestamp, lure, operation, source, correlation, detail, evidence, capture_status,
        http_method, http_path, http_status, request_bytes, response_bytes, duration_ms, http_outcome
        FROM events ORDER BY id DESC LIMIT 200`,
    )
    .all()
}

export function queryEvents({ lure = null, before = null, after = null } = {}) {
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
        `SELECT id, timestamp, lure, operation, source, correlation, detail, evidence, capture_status,
        http_method, http_path, http_status, request_bytes, response_bytes, duration_ms, http_outcome
        FROM events WHERE 1=1${filter}${cursorClause} ORDER BY id ${direction} LIMIT ?`,
      )
      .all(...filterArgs, ...(cursor === null ? [] : [cursor]), limit)
    if (after !== null) events.reverse()
    const has = (id, operator) =>
      Boolean(store.prepare(`SELECT 1 FROM events WHERE id ${operator} ?${filter} LIMIT 1`).get(id, ...filterArgs))
    const hasNewer = events.length > 0 && has(events[0].id, '>')
    const hasOlder = events.length > 0 && has(events[events.length - 1].id, '<')
    store.exec('COMMIT')
    return { events, total, matching, hasNewer, hasOlder }
  } catch (error) {
    store.exec('ROLLBACK')
    throw error
  }
}

export function countEvents() {
  return Number(database().prepare('SELECT count(*) AS count FROM events').get().count)
}

export function getRetentionPolicy() {
  return { days: retentionMs / (24 * 60 * 60 * 1000), maxEvents }
}

export function deleteEvents(id, expectedCount) {
  const store = database()
  if (id === null) {
    store.exec('BEGIN IMMEDIATE')
    try {
      if (expectedCount !== undefined && countEvents() !== expectedCount) {
        throw new Error('Event count changed; refresh before deleting')
      }
      store.prepare('DELETE FROM events').run()
      store.exec('COMMIT')
    } catch (error) {
      store.exec('ROLLBACK')
      throw error
    }
    return
  }
  const event = store.prepare('SELECT lure, correlation FROM events WHERE id = ?').get(id)
  if (!event) return
  if (event.correlation) {
    store.prepare('DELETE FROM events WHERE lure = ? AND correlation = ?').run(event.lure, event.correlation)
  } else {
    store.prepare('DELETE FROM events WHERE id = ?').run(id)
  }
}
