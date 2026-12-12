import type { DatabaseSync } from 'node:sqlite'
import { diskSizes } from './retention-store.ts'

type Disk = ReturnType<typeof diskSizes>
export type Compaction = { started: string; before: Disk } & (
  | { state: 'pending' | 'running' }
  | { state: 'finished'; at: string; after: Disk; dropped: number }
  | { state: 'failed'; errorId: string; dropped: number }
)

export function compaction(db: DatabaseSync): Compaction | null {
  const row = db.prepare('SELECT result FROM compaction').get()
  return row ? JSON.parse(String(row.result)) : null
}

export function requestCompaction(db: DatabaseSync) {
  const job: Compaction = { state: 'pending', started: new Date().toISOString(), before: diskSizes(db) }
  const result = db
    .prepare(`INSERT INTO compaction VALUES (1,'pending',?) ON CONFLICT(singleton)
    DO UPDATE SET state='pending',result=excluded.result WHERE state NOT IN ('pending','running')`)
    .run(JSON.stringify(job))
  return result.changes ? job : null
}

export function publish(db: DatabaseSync, job: Compaction) {
  return db
    .prepare(
      `UPDATE compaction SET state=?,result=? WHERE singleton=1 ${job.state === 'running' ? "AND state='pending'" : ''}`,
    )
    .run(job.state, JSON.stringify(job)).changes
}
