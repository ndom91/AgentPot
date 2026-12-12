import { statSync } from 'node:fs'
import type { DatabaseSync } from 'node:sqlite'

export type Limits = { days: number; maxEvents: number; maxMiB: number }
export type Change = { kind: 'limits'; limits: Limits } | { kind: 'before'; date: string } | { kind: 'all' }
export type Review = {
  count: number
  lastIssuedId: number
  revision: number
  removed: number
  runs: number
  lastRunId: number
  removedRuns: number
}
export class EventsChangedError extends Error {}

const MiB = 1024 * 1024

function captureBytes(prefix = '') {
  return `coalesce(length(CAST(${prefix}evidence AS BLOB)),0) + coalesce(length(CAST(${prefix}request_meta AS BLOB)),0)`
}

export function migrateRetention(db: DatabaseSync) {
  if (!db.prepare('SELECT 1 FROM event_schema_migrations WHERE version=3').get())
    db.exec(`
    CREATE TABLE retention (
      singleton INTEGER PRIMARY KEY CHECK(singleton=1), days INTEGER, maxEvents INTEGER, maxMiB INTEGER,
      revision INTEGER, evidenceBytes INTEGER, checked TEXT
    );
    INSERT INTO retention SELECT 1, 7, 10000, 512, 0,
      coalesce(sum(length(CAST(evidence AS BLOB))),0), NULL FROM events;
    CREATE TRIGGER evidence_added AFTER INSERT ON events WHEN NEW.evidence IS NOT NULL BEGIN
      UPDATE retention SET evidenceBytes=evidenceBytes+length(CAST(NEW.evidence AS BLOB));
    END;
    CREATE TRIGGER evidence_removed AFTER DELETE ON events WHEN OLD.evidence IS NOT NULL BEGIN
      UPDATE retention SET evidenceBytes=evidenceBytes-length(CAST(OLD.evidence AS BLOB));
    END;
    CREATE TABLE purges (id INTEGER PRIMARY KEY, timestamp TEXT, reason TEXT, removed INTEGER);
    INSERT INTO event_schema_migrations VALUES (3);
  `)
  if (!db.prepare('SELECT 1 FROM event_schema_migrations WHERE version=5').get()) {
    db.exec(`ALTER TABLE purges ADD COLUMN removedRuns INTEGER;
      INSERT INTO event_schema_migrations VALUES (5);`)
  }
  if (!db.prepare('SELECT 1 FROM event_schema_migrations WHERE version=7').get()) {
    db.exec(`
      DROP TRIGGER evidence_added;
      DROP TRIGGER evidence_removed;
      UPDATE retention SET evidenceBytes=(SELECT coalesce(sum(${captureBytes()}),0) FROM events), revision=revision+1;
      CREATE TRIGGER evidence_added AFTER INSERT ON events BEGIN
        UPDATE retention SET evidenceBytes=evidenceBytes+(${captureBytes('NEW.')});
      END;
      CREATE TRIGGER evidence_removed AFTER DELETE ON events BEGIN
        UPDATE retention SET evidenceBytes=evidenceBytes-(${captureBytes('OLD.')});
      END;
      INSERT INTO event_schema_migrations VALUES (7);
    `)
  }
}

export function readLimits(db: DatabaseSync) {
  return db.prepare('SELECT days, maxEvents, maxMiB FROM retention').get() as Limits
}

export function storageReport(db: DatabaseSync) {
  const path = db.location()
  const size = (suffix: string) => (path ? (statSync(path + suffix, { throwIfNoEntry: false })?.size ?? 0) : null)
  const usage = db.prepare('SELECT checked, evidenceBytes FROM retention').get() as {
    checked: string | null
    evidenceBytes: number
  }
  const history = db.prepare('SELECT * FROM purges ORDER BY id DESC LIMIT 20').all() as {
    id: number
    timestamp: string
    reason: string
    removed: number
    removedRuns: number | null
  }[]
  return { ...usage, databaseBytes: size(''), walBytes: size('-wal'), history }
}

export function snapshot(db: DatabaseSync) {
  return db
    .prepare(`SELECT count(*) AS count,
    coalesce((SELECT seq FROM sqlite_sequence WHERE name='events'),0) AS lastIssuedId,
    (SELECT revision FROM retention) AS revision,
    (SELECT count(*) FROM evaluations) AS runs,
    coalesce((SELECT seq FROM sqlite_sequence WHERE name='evaluations'),0) AS lastRunId FROM events`)
    .get() as Omit<Review, 'removed' | 'removedRuns'>
}

function runCount(db: DatabaseSync) {
  return Number(db.prepare('SELECT count(*) AS n FROM evaluations').get()?.n)
}

function logPurge(db: DatabaseSync, reason: string, removed: number, removedRuns: number) {
  if (!removed && !removedRuns) return
  db.prepare('INSERT INTO purges(timestamp,reason,removed,removedRuns) VALUES (?,?,?,?)').run(
    new Date().toISOString(),
    reason,
    removed,
    removedRuns,
  )
  db.exec('DELETE FROM purges WHERE id <= (SELECT max(id)-100 FROM purges)')
}

export function enforceLimits(db: DatabaseSync, reason = 'Automatic') {
  const runs = runCount(db)
  const removed = trim(db)
  logPurge(db, reason, removed, runs - runCount(db))
  return removed
}

function trim(db: DatabaseSync) {
  const { days, maxEvents, maxMiB } = readLimits(db)
  const cutoff = new Date(Date.now() - days * 86400000).toISOString()
  db.prepare('DELETE FROM evaluations WHERE timestamp < ?').run(cutoff)
  let removed = Number(db.prepare('DELETE FROM events WHERE timestamp < ?').run(cutoff).changes)
  removed += Number(
    db
      .prepare('DELETE FROM events WHERE id <= (SELECT id FROM events ORDER BY id DESC LIMIT 1 OFFSET ?)')
      .run(maxEvents).changes,
  )
  const bytes = Number(db.prepare('SELECT evidenceBytes FROM retention').get()?.evidenceBytes)
  if (bytes > maxMiB * MiB) {
    removed += Number(
      db
        .prepare(`DELETE FROM events WHERE id <= (
      SELECT id FROM (SELECT id, sum(${captureBytes()} + coalesce(length(CAST(nullif(mentions,'[]') AS BLOB)),0)) OVER (ORDER BY id) AS freed
        FROM events LEFT JOIN conversation_turns ON event_id=id) WHERE freed >= ? ORDER BY id LIMIT 1
    )`)
        .run(bytes - maxMiB * MiB).changes,
    )
  }
  db.prepare('UPDATE retention SET checked=?').run(new Date().toISOString())
  return removed
}

function apply(db: DatabaseSync, change: Change) {
  if (change.kind === 'limits') {
    const { days, maxEvents, maxMiB } = change.limits
    db.prepare('UPDATE retention SET days=?,maxEvents=?,maxMiB=?,revision=revision+1').run(days, maxEvents, maxMiB)
    return trim(db)
  }
  if (change.kind === 'before')
    db.prepare('DELETE FROM evaluations WHERE timestamp < ?').run(`${change.date}T00:00:00.000Z`)
  else db.exec('DELETE FROM evaluations')
  const removed = Number(
    change.kind === 'before'
      ? db.prepare('DELETE FROM events WHERE timestamp < ?').run(`${change.date}T00:00:00.000Z`).changes
      : db.prepare('DELETE FROM events').run().changes,
  )
  return removed
}

// Preview and commit use the same SQLite operations. A preview never commits.
export function reviewChange(db: DatabaseSync, change: Change, expected?: Review) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const current = snapshot(db)
    if (
      expected &&
      (expected.count !== current.count ||
        expected.lastIssuedId !== current.lastIssuedId ||
        expected.lastRunId !== current.lastRunId ||
        expected.runs !== current.runs ||
        expected.revision !== current.revision)
    )
      throw new EventsChangedError('Events changed; review again')
    const removed = apply(db, change)
    const removedRuns = current.runs - runCount(db)
    if (expected && (removed !== expected.removed || removedRuns !== expected.removedRuns))
      throw new EventsChangedError('Events changed; review again')
    if (expected) {
      const reason =
        change.kind === 'limits'
          ? 'Limits changed'
          : change.kind === 'all'
            ? 'Delete everything'
            : `Before ${change.date} UTC`
      logPurge(db, reason, removed, removedRuns)
    }
    db.exec(expected ? 'COMMIT' : 'ROLLBACK')
    return { ...current, removed, removedRuns }
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}
