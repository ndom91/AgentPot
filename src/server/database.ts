import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { migrateDecoys } from './decoy-store.ts'
import { migrateLures } from './lure-store.ts'
import { backfillTurns } from './mentions.ts'
import { preparePrivateDatabase } from './private-db.ts'
import { migrateRetention } from './retention-store.ts'

export const baseColumns = `id, timestamp, lure, operation, source, correlation, detail, capture_status,
  http_method, http_path, http_status, request_bytes, response_bytes, duration_ms, http_outcome, request_id`
export const sessionMessages = `lure = 'agent' AND operation = 'message' AND correlation <> '' AND correlation NOT GLOB 'test_*'`
// Only server-issued correlations mark a sandbox request. A visitor can choose any MCP session header.
export function visibleTraffic(table: 'events' | 'e') {
  return `coalesce(${table}.correlation,'') NOT GLOB 'test_*' AND NOT EXISTS (
    SELECT 1 FROM events t WHERE t.request_id=nullif(${table}.request_id,'') AND t.correlation GLOB 'test_*')`
}
export const mcpRequests = `lure='mcp' AND operation='http_request' AND json_extract(request_meta,'$.session') <> '' AND ${visibleTraffic('events')}`
// Completion threads are inferred from resent history by llm-threads.ts. The decoy issues every ID.
export const llmRequests = `lure='openai' AND operation='http_request' AND json_extract(request_meta,'$.session') <> '' AND ${visibleTraffic('events')}`
export const sessionEntries = `SELECT id,lure,lure_id AS instance,lure_name,correlation,source,timestamp FROM events WHERE ${sessionMessages}
 UNION ALL SELECT id,lure,lure_id,lure_name,json_extract(request_meta,'$.session'),source,timestamp FROM events WHERE ${mcpRequests}
 UNION ALL SELECT id,lure,lure_id,lure_name,json_extract(request_meta,'$.session'),source,timestamp FROM events WHERE ${llmRequests}`
let db: DatabaseSync | undefined

export function database() {
  if (db) return db
  if (process.env.AGENTPOT_CAPTURE && !['content', 'metadata'].includes(process.env.AGENTPOT_CAPTURE)) {
    throw new Error('AGENTPOT_CAPTURE must be content or metadata')
  }
  const path =
    process.env.AGENTPOT_DB === ':memory:' ? ':memory:' : resolve(process.env.AGENTPOT_DB || './data/events.sqlite')
  preparePrivateDatabase(path)
  const store = new DatabaseSync(path)
  try {
    store.exec(
      'PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON; PRAGMA secure_delete = ON; PRAGMA journal_mode = WAL; BEGIN IMMEDIATE',
    )
    migrate(store)
    if (!store.prepare('SELECT 1 FROM event_schema_migrations WHERE version=4').get()) {
      store.exec(`ALTER TABLE events ADD COLUMN visitor_field TEXT;
        ALTER TABLE events ADD COLUMN stored_bytes INTEGER;
        ALTER TABLE events ADD COLUMN dropped_string_bytes INTEGER;
        ALTER TABLE events ADD COLUMN dropped_json_bytes INTEGER;
        ALTER TABLE events ADD COLUMN depth_limited INTEGER;
        INSERT INTO event_schema_migrations VALUES(4);`)
    }
    if (!store.prepare('SELECT 1 FROM event_schema_migrations WHERE version=6').get()) {
      store.exec(`ALTER TABLE events ADD COLUMN request_meta TEXT;
        CREATE INDEX events_request ON events(request_id);
        INSERT INTO event_schema_migrations VALUES(6);`)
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
    if (!store.prepare("SELECT 1 FROM pragma_table_info('listener') WHERE name='stopped'").get()) {
      store.exec('ALTER TABLE listener ADD COLUMN stopped INTEGER')
    }
    store.exec(`CREATE INDEX IF NOT EXISTS events_session_request ON events(request_id) WHERE ${sessionMessages}`)
    store.exec(`CREATE INDEX IF NOT EXISTS events_history ON events(correlation,timestamp,id) WHERE ${sessionMessages}`)
    store.exec(`CREATE TABLE IF NOT EXISTS conversation_turns (
      event_id INTEGER PRIMARY KEY REFERENCES events(id) ON DELETE CASCADE,
      discovery_id INTEGER REFERENCES events(id) ON DELETE SET NULL,
      step TEXT, answered INTEGER NOT NULL DEFAULT 0, mentions TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS discovery_link ON conversation_turns(discovery_id);
    CREATE TRIGGER IF NOT EXISTS mentions_added AFTER INSERT ON conversation_turns WHEN NEW.mentions<>'[]' BEGIN
      UPDATE retention SET evidenceBytes=evidenceBytes+length(CAST(NEW.mentions AS BLOB));
    END;
    CREATE TRIGGER IF NOT EXISTS mentions_removed AFTER DELETE ON conversation_turns WHEN OLD.mentions<>'[]' BEGIN
      UPDATE retention SET evidenceBytes=evidenceBytes-length(CAST(OLD.mentions AS BLOB));
    END;
    CREATE INDEX IF NOT EXISTS mcp_sessions ON events(json_extract(request_meta,'$.session'))
      WHERE lure='mcp' AND operation='http_request';
    CREATE INDEX IF NOT EXISTS llm_sessions ON events(json_extract(request_meta,'$.session'))
      WHERE lure='openai' AND operation='http_request';
    CREATE INDEX IF NOT EXISTS llm_threads ON events(json_extract(request_meta,'$.threadKey'))
      WHERE lure='openai' AND operation='http_request';
    CREATE INDEX IF NOT EXISTS llm_prompts ON events(json_extract(request_meta,'$.systemKey'))
      WHERE lure='openai' AND operation='http_request';`)
    store.exec(`CREATE TABLE IF NOT EXISTS listener_gaps(start INTEGER PRIMARY KEY, end INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS events_peer_time ON events(source,timestamp)`)
    migrateRetention(store)
    backfillTurns(store)
    migrateLures(store)
    migrateDecoys(store)
    store.exec('CREATE INDEX IF NOT EXISTS events_instance_time ON events(lure_id,timestamp)')
    store.exec('COMMIT')
    // Include existing tables on a new connection, before any query history exists.
    store.exec('PRAGMA optimize=0x10002')
  } catch (error) {
    store.close()
    throw error
  }
  db = store
  return db
}

function migrate(store: DatabaseSync) {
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

// Keep related reads on one SQLite snapshot. Callers must finish synchronously.
export function readTransaction<T>(db: DatabaseSync, read: () => T) {
  db.exec('BEGIN')
  try {
    return read()
  } finally {
    db.exec('ROLLBACK')
  }
}

export function writeTransaction<T>(fn: (store: DatabaseSync) => T): T {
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
