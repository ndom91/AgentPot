import { randomBytes, randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { type Decoy, decoySchema } from '../lib/decoys.ts'

export const decoyParent =
  "CASE WHEN json_valid(request_meta) THEN json_extract(request_meta,'$.decoy.parentRequestId') END"

export function migrateDecoys(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS decoys (id TEXT PRIMARY KEY, version INTEGER NOT NULL, config TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS decoy_link_key (id INTEGER PRIMARY KEY CHECK(id=1), key TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS events_decoy_parent ON events(${decoyParent})
      WHERE operation='http_request' AND (${decoyParent}) IS NOT NULL;`)
  if (!db.prepare('SELECT 1 FROM decoy_link_key WHERE id=1').get())
    db.prepare('INSERT INTO decoy_link_key VALUES (1,?)').run(randomBytes(32).toString('hex'))
}

export function linkKey(db: DatabaseSync) {
  return Buffer.from(String(db.prepare('SELECT key FROM decoy_link_key WHERE id=1').get()?.key), 'hex')
}

export function readDecoys(db: DatabaseSync): Decoy[] {
  return db
    .prepare('SELECT config FROM decoys ORDER BY rowid')
    .all()
    .map(({ config }) => JSON.parse(String(config)))
}

export function saveDecoy(db: DatabaseSync, input: Decoy) {
  const d = decoySchema.parse(input)
  const saved: Decoy = { ...d, id: d.id || randomUUID(), version: d.id ? d.version + 1 : 1 }
  // The edit version still advances on renames for optimistic locking and registry refresh.
  if (d.id && d.kind !== 'resource') {
    const row = db.prepare('SELECT config FROM decoys WHERE id=? AND version=?').get(d.id, d.version)
    if (row) {
      const previous: Decoy = JSON.parse(String(row.config))
      const renamed = decoySchema.parse({ ...previous, name: d.name })
      if (JSON.stringify(renamed) === JSON.stringify(d)) saved.linkVersion = previous.linkVersion ?? previous.version
    }
  }
  const config = JSON.stringify(saved)
  if (!d.id) db.prepare('INSERT INTO decoys VALUES (?,?,?)').run(saved.id, saved.version, config)
  else if (
    !db
      .prepare("UPDATE decoys SET version=?,config=? WHERE id=? AND version=? AND json_extract(config,'$.kind')=?")
      .run(saved.version, config, d.id, d.version, d.kind).changes
  )
    throw new Error('Decoy changed. Reload before saving.')
  return saved
}

export function removeDecoy(db: DatabaseSync, id: string, version: number) {
  if (
    db
      .prepare(`SELECT 1 FROM lures WHERE json_extract(config,'$.decoyId')=? OR json_extract(config,'$.canaryId')=?`)
      .get(id, id)
  )
    throw new Error('Detach this decoy from its lures before deleting it.')
  if (!db.prepare('DELETE FROM decoys WHERE id=? AND version=?').run(id, version).changes)
    throw new Error('Decoy changed. Reload before deleting.')
}
