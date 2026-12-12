import { DatabaseSync } from 'node:sqlite'
import { workerData } from 'node:worker_threads'

const db = new DatabaseSync(workerData)
function checkpoint() {
  if (db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get().busy) throw new Error('Checkpoint busy')
}
try {
  db.exec('PRAGMA busy_timeout=5000')
  checkpoint()
  db.exec('VACUUM')
  // VACUUM itself writes to the WAL.
  checkpoint()
} finally {
  db.close()
}
