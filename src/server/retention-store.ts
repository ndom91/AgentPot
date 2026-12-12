import { createHash } from 'node:crypto'
import { statSync } from 'node:fs'
import type { DatabaseSync } from 'node:sqlite'
import { newErrorId } from '../lib/error-id.ts'
import { type CaptureMode, day, type Limits, MiB } from '../lib/retention.ts'
import { captureColumns } from './capture-schema.ts'

export type { Limits }
export type Change =
  | { kind: 'limits'; limits: Limits; captureMode?: CaptureMode; stripContent?: boolean }
  | { kind: 'before'; date: string }
  | { kind: 'all' }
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
  if (!db.prepare('SELECT 1 FROM event_schema_migrations WHERE version=10').get()) {
    db.exec(`
      ALTER TABLE retention ADD COLUMN captureMode TEXT;
      ALTER TABLE retention ADD COLUMN savedAt TEXT;
      ALTER TABLE retention ADD COLUMN savedBy TEXT;
      ALTER TABLE purges ADD COLUMN actor TEXT;
      ALTER TABLE purges ADD COLUMN "trigger" TEXT;
      ALTER TABLE purges ADD COLUMN stripped INTEGER NOT NULL DEFAULT 0;
      CREATE TABLE retention_checks (id INTEGER PRIMARY KEY, timestamp TEXT NOT NULL, "trigger" TEXT NOT NULL,
        removed INTEGER NOT NULL, error TEXT, errorId TEXT);
      CREATE INDEX checks_time ON retention_checks(timestamp);
      CREATE INDEX purges_time ON purges(timestamp);
      CREATE INDEX evaluations_time ON evaluations(timestamp);
      CREATE TABLE compaction (singleton INTEGER PRIMARY KEY CHECK(singleton=1), state TEXT NOT NULL, result TEXT NOT NULL);
      CREATE TRIGGER evidence_updated AFTER UPDATE OF evidence,request_meta ON events BEGIN
        UPDATE retention SET evidenceBytes=evidenceBytes-(${captureBytes('OLD.')})+(${captureBytes('NEW.')});
      END;
      CREATE TRIGGER mentions_updated AFTER UPDATE OF mentions ON conversation_turns BEGIN
        UPDATE retention SET evidenceBytes=evidenceBytes-coalesce(length(CAST(nullif(OLD.mentions,'[]') AS BLOB)),0)
          +coalesce(length(CAST(nullif(NEW.mentions,'[]') AS BLOB)),0);
      END;
      INSERT INTO event_schema_migrations VALUES (10);
    `)
  }
}

export function readLimits(db: DatabaseSync) {
  return db.prepare('SELECT days, maxEvents, maxMiB FROM retention').get() as Limits
}

export function diskSizes(db: DatabaseSync) {
  const path = db.location()
  const size = (suffix: string) => (path ? (statSync(path + suffix, { throwIfNoEntry: false })?.size ?? 0) : 0)
  return { databaseBytes: size(''), walBytes: size('-wal') }
}
type Check = {
  id: number
  timestamp: string
  trigger: string
  removed: number
  error: string | null
  errorId: string | null
}
const pendingFailures = new WeakMap<DatabaseSync, Check[]>()
type Purge = {
  id: number
  timestamp: string
  reason: string
  removed: number
  removedRuns: number | null
  stripped: number
  trigger: string | null
  actor: string | null
}
export function storageReport(db: DatabaseSync) {
  const usage = db.prepare('SELECT checked, evidenceBytes,savedAt,savedBy FROM retention').get() as {
    checked: string | null
    evidenceBytes: number
    savedAt: string | null
    savedBy: string | null
  }
  const since = new Date(Date.now() - 30 * day).toISOString()
  const history = db.prepare('SELECT * FROM purges WHERE timestamp>=? ORDER BY id DESC').all(since) as Purge[]
  const persisted = db
    .prepare(
      "SELECT * FROM retention_checks WHERE timestamp>=? ORDER BY timestamp DESC, error IS 'SQLITE_BUSY', id DESC LIMIT 4",
    )
    .all(since) as Check[]
  const checks = [...persisted, ...(pendingFailures.get(db) ?? [])]
    .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
    .slice(0, 4)
  return { ...usage, ...diskSizes(db), history, checks }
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

function prune(db: DatabaseSync, now: number) {
  const since = new Date(now - 30 * day).toISOString()
  db.prepare('DELETE FROM retention_checks WHERE timestamp<?').run(since)
  db.prepare('DELETE FROM purges WHERE timestamp<?').run(since)
}

export function logPurge(
  db: DatabaseSync,
  reason: string,
  removed: number,
  removedRuns: number,
  trigger: string,
  actor: string | null,
  stripped = 0,
) {
  if (!removed && !removedRuns && !stripped) return null
  const now = Date.now()
  prune(db, now)
  return db
    .prepare(
      'INSERT INTO purges(timestamp,reason,removed,removedRuns,"trigger",actor,stripped) VALUES (?,?,?,?,?,?,?) RETURNING *',
    )
    .get(new Date(now).toISOString(), reason, removed, removedRuns, trigger, actor, stripped) as Purge
}

const inIds = 'IN (SELECT value FROM json_each(?))'
const contentWhere = 'evidence IS NOT NULL'
const metadataBytes = 'coalesce(length(CAST(request_meta AS BLOB)),0)'
const eventBytes = `${captureBytes()} + coalesce(length(CAST(nullif(mentions,'[]') AS BLOB)),0)`

// Each constraint removes a prefix of the same (timestamp, id) order. Stop at
// the first row that can stay; normal inserts never scan the evidence bodies.
export function selectRemoval(db: DatabaseSync, change: Change, now = Date.now()) {
  const limits = change.kind === 'limits' ? change.limits : null
  const strip = change.kind === 'limits' && change.stripContent
  const cutoff =
    change.kind === 'before'
      ? `${change.date}T00:00:00.000Z`
      : limits
        ? new Date(now - limits.days * day).toISOString()
        : null
  const ids: number[] = []
  const reasons: string[] = []
  if (limits) {
    let excess = Number(db.prepare('SELECT count(*) AS n FROM events').get()?.n) - limits.maxEvents
    let bytes =
      Number(
        db
          .prepare(
            strip
              ? `SELECT coalesce(sum(${metadataBytes}),0) AS n FROM events`
              : 'SELECT evidenceBytes AS n FROM retention',
          )
          .get()?.n,
      ) -
      limits.maxMiB * MiB
    if (excess > 0) reasons.push('event cap')
    if (bytes > 0) reasons.push('evidence cap')
    const sizes =
      bytes > 0
        ? db.prepare(
            `SELECT ${strip ? metadataBytes : eventBytes} AS n FROM events LEFT JOIN conversation_turns ON event_id=id WHERE id=?`,
          )
        : null
    for (const row of db.prepare('SELECT id,timestamp FROM events ORDER BY timestamp,id').iterate()) {
      const expired = String(row.timestamp) < String(cutoff)
      if (!expired && excess <= 0 && bytes <= 0) break
      if (!ids.length && expired) reasons.push('retention window')
      if (sizes && bytes > 0) bytes -= Number(sizes.get(row.id)?.n)
      ids.push(Number(row.id))
      excess--
    }
  } else {
    reasons.push(change.kind === 'before' ? `delete before ${change.date} UTC` : 'delete everything')
    for (const row of db
      .prepare(`SELECT id FROM events ${cutoff ? 'WHERE timestamp<?' : ''} ORDER BY timestamp,id`)
      .iterate(...(cutoff ? [cutoff] : [])))
      ids.push(Number(row.id))
  }
  const encoded = JSON.stringify(ids)
  const runs = db
    .prepare(`SELECT id FROM evaluations ${cutoff ? 'WHERE timestamp<?' : ''}
    ${ids.length ? `UNION SELECT run_id FROM evaluation_links WHERE event_id ${inIds}` : ''} ORDER BY id`)
    .all(...(cutoff ? [cutoff] : []), ...(ids.length ? [encoded] : []))
    .map((row) => Number(row.id))
  const stripped = strip
    ? Number(db.prepare(`SELECT count(*) AS n FROM events WHERE ${contentWhere} AND id NOT ${inIds}`).get(encoded)?.n)
    : 0
  if (stripped) reasons.push('stored content')
  if (!reasons.length && runs.length) reasons.push('retention window')
  return { ids, runs, stripped, reason: reasons.join(' + ') }
}
type Removal = ReturnType<typeof selectRemoval>

function check(
  db: DatabaseSync,
  trigger: string,
  removed: number,
  failure?: { error: string; errorId: string },
  now = Date.now(),
) {
  prune(db, now)
  const timestamp = new Date(now).toISOString()
  db.prepare('UPDATE retention SET checked=? WHERE checked IS NULL OR checked<=?').run(timestamp, timestamp)
  return db
    .prepare('INSERT INTO retention_checks(timestamp,"trigger",removed,error,errorId) VALUES (?,?,?,?,?) RETURNING *')
    .get(timestamp, trigger, removed, failure?.error ?? null, failure?.errorId ?? null) as Check
}

function applyRemoval(db: DatabaseSync, selection: Removal, trigger: string, actor: string | null) {
  const { ids, runs, stripped, reason } = selection
  if (runs.length) db.prepare(`DELETE FROM evaluations WHERE id ${inIds}`).run(JSON.stringify(runs))
  const removed = ids.length
    ? Number(db.prepare(`DELETE FROM events WHERE id ${inIds}`).run(JSON.stringify(ids)).changes)
    : 0
  if (removed !== ids.length) throw new EventsChangedError('Events changed; review again')
  if (stripped) {
    const metadata = captureColumns('metadata')
    const clear = captureColumns('content')
      .filter((column) => !metadata.includes(column))
      .map((column) => `${column}=NULL`)
    db.exec(`UPDATE events SET ${clear.join(',')}, capture_status='metadata-only' WHERE ${contentWhere};
      UPDATE conversation_turns SET mentions='[]' WHERE mentions<>'[]'`)
  }
  return logPurge(db, reason, removed, runs.length, trigger, actor, stripped)
}

function busy(error: unknown) {
  return ((error as { errcode?: number })?.errcode ?? 0) % 256 === 5
}

// An external writer can prevent even the failure record being written. Keep
// the original timestamp so a delayed insert never masks a later success.
function deferFailure(db: DatabaseSync, failure: Check) {
  const pending = pendingFailures.get(db)
  if (pending) {
    pending.unshift(failure)
    return
  }
  const queue = [failure]
  pendingFailures.set(db, queue)
  const timer = setInterval(() => {
    const timeout = Number(db.prepare('PRAGMA busy_timeout').get()?.timeout)
    try {
      db.exec('PRAGMA busy_timeout=0')
      while (queue.length) {
        const row = queue.at(-1)
        if (!row) break
        check(db, row.trigger, 0, { error: 'SQLITE_BUSY', errorId: String(row.errorId) }, Date.parse(row.timestamp))
        queue.pop()
      }
    } catch (error) {
      if (busy(error)) return
      console.error(failure.errorId, 'Could not persist cleanup check', error)
    } finally {
      db.exec(`PRAGMA busy_timeout=${timeout}`)
    }
    clearInterval(timer)
    pendingFailures.delete(db)
  }, 250)
  timer.unref()
}

export function failedCheck(db: DatabaseSync, trigger: string, cause: unknown) {
  const errorId = newErrorId()
  const error = busy(cause) ? 'SQLITE_BUSY' : 'SQLite cleanup error'
  console.error(errorId, error, cause)
  if (busy(cause) && !db.isTransaction) {
    const failure = { id: -Date.now(), timestamp: new Date().toISOString(), trigger, removed: 0, error, errorId }
    deferFailure(db, failure)
    return failure
  }
  return check(db, trigger, 0, { error, errorId })
}

// Use a savepoint inside capture's transaction so cleanup failure doesn't
// roll back the request that triggered it.
export function enforceLimits(db: DatabaseSync, trigger = 'after new event', actor: string | null = null) {
  db.exec('SAVEPOINT cleanup')
  try {
    const selection = selectRemoval(db, { kind: 'limits', limits: readLimits(db) })
    const purge = applyRemoval(db, selection, trigger, actor)
    const result = check(db, trigger, selection.ids.length)
    db.exec('RELEASE cleanup')
    return { check: result, purge }
  } catch (error) {
    db.exec('ROLLBACK TO cleanup; RELEASE cleanup')
    return { check: failedCheck(db, trigger, error), purge: null }
  }
}

export function reviewSelection(db: DatabaseSync, change: Change) {
  const current = snapshot(db)
  const selection = selectRemoval(db, change)
  const { ids, runs, stripped } = selection
  const review = { ...current, removed: ids.length, removedRuns: runs.length }
  const scope =
    change.kind === 'limits'
      ? [change.kind, change.limits.days, change.limits.maxEvents, change.limits.maxMiB, !!change.stripContent]
      : change.kind === 'before'
        ? [change.kind, change.date]
        : [change.kind]
  const token = createHash('sha256')
    .update(JSON.stringify([scope, review, ids, runs, stripped]))
    .digest('hex')
  return { review, selection, token }
}

export function reviewChange(
  db: DatabaseSync,
  change: Change,
  expected?: Review | string | null,
  actor: string | null = null,
) {
  try {
    db.exec(expected === undefined ? 'BEGIN' : 'BEGIN IMMEDIATE')
    if (expected !== undefined && db.prepare("SELECT 1 FROM compaction WHERE state IN ('pending','running')").get())
      throw new EventsChangedError('Compacting. Try again when compaction ends.')
    const { review, selection, token } = reviewSelection(db, change)
    if (expected === null && (review.removed || review.removedRuns || selection.stripped))
      throw new EventsChangedError('Review the deletion first.')
    if (
      expected != null &&
      (typeof expected === 'string'
        ? expected !== token
        : (Object.keys(review) as (keyof Review)[]).some((key) => review[key] !== expected[key]) ||
          ('token' in expected && expected.token !== token))
    )
      throw new EventsChangedError('Events changed; review again')
    let purge: Purge | null = null
    let result: Check | null = null
    if (expected !== undefined) {
      if (change.kind === 'limits') {
        const { days, maxEvents, maxMiB } = change.limits
        const previous = readLimits(db)
        if (selection.reason === 'event cap' && maxEvents < previous.maxEvents)
          selection.reason += ` lowered to ${maxEvents}`
        db.prepare(`UPDATE retention SET days=?,maxEvents=?,maxMiB=?,revision=revision+1,
          captureMode=coalesce(?,captureMode),savedAt=?,savedBy=?`).run(
          days,
          maxEvents,
          maxMiB,
          change.captureMode ?? null,
          new Date().toISOString(),
          actor,
        )
        purge = applyRemoval(db, selection, 'limit change', actor)
        result = check(db, 'limit change', review.removed)
      } else purge = applyRemoval(db, selection, 'manual', actor)
    }
    db.exec('COMMIT')
    return { ...review, token, purge, check: result }
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK')
    if (expected !== undefined && change.kind === 'limits' && !(error instanceof EventsChangedError))
      failedCheck(db, 'limit change', error)
    throw error
  }
}
