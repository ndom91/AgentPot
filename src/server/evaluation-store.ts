import { measureRun, type Observation, type ReviewInput, type Run, type SavedRun } from '../lib/evaluation'
import { type LureId, lureIds } from '../lib/lures'
import { database, writeTransaction } from './database'

export function listRuns(): SavedRun[] {
  const rows = database().prepare('SELECT id,timestamp,report FROM evaluations ORDER BY id DESC').all()
  return rows.map(({ id, timestamp, report }) => ({ ...JSON.parse(String(report)), id, timestamp }))
}

function insert(run: Run) {
  const db = database()
  const { lastInsertRowid } = db
    .prepare('INSERT INTO evaluations(timestamp,report) VALUES (?,?)')
    .run(new Date().toISOString(), JSON.stringify(run))
  const link = db.prepare('INSERT INTO evaluation_links(run_id,event_id) VALUES (?,?)')
  for (const id of run.eventIds) link.run(lastInsertRowid, id)
  db.exec('DELETE FROM evaluations WHERE id <= (SELECT id FROM evaluations ORDER BY id DESC LIMIT 1 OFFSET 100)')
  return Number(lastInsertRowid)
}

export function saveReview(input: ReviewInput) {
  return writeTransaction((db) => {
    const ids = [...new Set(input.eventIds)]
    const placeholders = ids.map(() => '?').join(',')
    const rows = db
      .prepare(`WITH selected AS (SELECT id,request_id FROM events WHERE id IN (${placeholders}))
      SELECT id,lure,lure_id,lure_name,operation,detail,correlation,http_status,http_outcome,http_method,request_id,
        CASE WHEN json_valid(request_meta) THEN json_extract(request_meta,'$.decoy.stage') END AS decoyStage,
        CASE WHEN json_valid(request_meta) THEN json_extract(request_meta,'$.rpcError') END AS rpcError FROM events
      WHERE id IN (SELECT id FROM selected) OR request_id IN (SELECT request_id FROM selected WHERE request_id IS NOT NULL)
      ORDER BY id`)
      .all(...ids) as (Observation & { id: number; lure: LureId; lure_id: string | null; lure_name: string | null })[]
    const lure = rows[0]?.lure
    const found = new Set(rows.map((row) => row.id))
    if (
      !lureIds.includes(lure) ||
      rows.some((row) => row.lure !== lure || row.lure_id !== rows[0].lure_id) ||
      ids.some((id) => !found.has(id))
    ) {
      return null
    }
    return insert({
      ...input,
      lure,
      lureId: rows[0].lure_id ?? undefined,
      lureName: rows[0].lure_name ?? undefined,
      eventIds: [...found],
      metrics: measureRun(rows, lure),
      environment: 'Operator review of retained events',
      suite: null,
    })
  })
}

export function saveSuite(runs: Run[]) {
  return writeTransaction(() => runs.map(insert))
}
