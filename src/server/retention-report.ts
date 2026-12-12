import type { DatabaseSync } from 'node:sqlite'
import { nextPurge } from '../lib/listener.ts'
import { maxEvidence, maxString, redaction, sensitiveKeys } from './capture.mjs'
import { captureMode, storedFields, visitorInput } from './capture-schema.ts'
import { compaction } from './compaction.ts'
import { sessionEntries } from './database.ts'
import { type Change, readLimits, reviewSelection, snapshot, storageReport } from './retention-store.ts'

function read<T>(db: DatabaseSync, fn: () => T) {
  db.exec('BEGIN')
  try {
    return fn()
  } finally {
    db.exec('ROLLBACK')
  }
}

function affectedSessions(db: DatabaseSync, ids: string) {
  // Use the Sessions page's anchor IDs and expand to the complete request,
  // including when a cap splits its transport and interaction records.
  const rows = db
    .prepare(`WITH affected AS (SELECT value AS id FROM json_each(?)),
    members AS (SELECT s.lure,s.instance,s.correlation,s.id AS anchor,e.id
      FROM (${sessionEntries}) s JOIN events a ON a.id=s.id
      JOIN events e ON e.id=a.id OR (e.request_id=nullif(a.request_id,'') AND e.lure=s.lure))
    SELECT CASE WHEN lure='mcp' THEN 'mcp-'||min(anchor) ELSE correlation END AS key,
      correlation AS id,count(DISTINCT id) AS total,count(DISTINCT id) FILTER(WHERE id NOT IN affected) AS kept
      FROM members GROUP BY lure,instance,correlation HAVING kept<total ORDER BY min(anchor)`)
    .all(ids) as {
    key: string
    id: string
    total: number
    kept: number
  }[]
  return { removed: rows.filter((r) => !r.kept), partial: rows.filter((r) => r.kept) }
}

export function preview(db: DatabaseSync, change: Change) {
  return read(db, () => {
    const { selection, token, review } = reviewSelection(db, change)
    const ids = JSON.stringify(selection.ids)
    const where = 'id IN (SELECT value FROM json_each(?))'
    const summary = db
      .prepare(`SELECT min(timestamp) AS "from",max(timestamp) AS "to",
      count(*) FILTER(WHERE ${visitorInput('visitor_field', 'evidence')}) AS visitorInputs FROM events WHERE ${where}`)
      .get(ids) as { from: string | null; to: string | null; visitorInputs: number }
    const byLure = db
      .prepare(`SELECT coalesce(lure_name,lure) AS name,count(*) AS count FROM events WHERE ${where}
      GROUP BY coalesce(lure_name,lure) ORDER BY count DESC,name`)
      .all(ids) as { name: string; count: number }[]
    const sessions = selection.ids.length ? affectedSessions(db, ids) : { removed: [], partial: [] }
    return {
      ...summary,
      token,
      byLure,
      sessions,
      deletes: review.removed,
      runs: review.removedRuns,
      stripped: selection.stripped,
      revision: review.revision,
    }
  })
}

export function retentionReport(db: DatabaseSync) {
  return read(db, () => {
    const now = Date.now()
    const { count: events, lastIssuedId: latest, runs, revision } = snapshot(db)
    const { oldest, sessions } = db
      .prepare(`SELECT min(timestamp) AS oldest,
      (SELECT count(*) FROM (SELECT 1 FROM (${sessionEntries}) GROUP BY lure,instance,correlation)) AS sessions FROM events`)
      .get() as { oldest: string | null; sessions: number }
    const { history, checks, databaseBytes, walBytes, evidenceBytes, savedAt, savedBy } = storageReport(db)
    return {
      now,
      limits: readLimits(db),
      usage: { events, latest, runs, revision, oldest, sessions, evidenceBytes },
      disk: { databaseBytes, walBytes },
      nextCleanup: new Date(nextPurge(now)).toISOString(),
      lastCleanup: checks[0] ?? null,
      checks,
      purges: history,
      captureMode: captureMode(db),
      redactedFields: sensitiveKeys,
      redaction,
      storedFields,
      maxString,
      maxEvidence,
      savedAt,
      savedBy,
      compaction: compaction(db),
    }
  })
}
export type RetentionReport = ReturnType<typeof retentionReport>
export type Preview = ReturnType<typeof preview>
