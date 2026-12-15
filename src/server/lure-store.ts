import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import {
  configSchema,
  type Draft,
  type Lure,
  type Persona,
  personaSchema,
  personaWarning,
  presets,
  problems,
  template,
  unsafeText,
} from '../lib/lure-config.ts'
import { enabledLures, lureIds } from '../lib/lures.ts'
import { readDecoys } from './decoy-store.ts'

export function insertLure(db: DatabaseSync, d: Draft, id: string) {
  const now = new Date().toISOString()
  db.prepare(`INSERT INTO lures(id,kind,name,description,method,path,enabled,persona_id,config,created_at,updated_at,version,off_since)
 VALUES(?,?,?,?,'POST',?,?,?,?,?,?,1,?)`).run(
    id,
    d.kind,
    d.name,
    d.description,
    d.path,
    +d.enabled,
    d.personaId,
    JSON.stringify(d.config),
    now,
    now,
    d.enabled ? null : now,
  )
}

const createLures = `CREATE TABLE lures(id TEXT PRIMARY KEY,kind TEXT NOT NULL CHECK(kind IN ('http','openai','mcp','a2a')),name TEXT NOT NULL,description TEXT NOT NULL,method TEXT NOT NULL,path TEXT NOT NULL,enabled INTEGER NOT NULL,persona_id TEXT NOT NULL,config TEXT NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL,version INTEGER NOT NULL,off_since TEXT,UNIQUE(method,path));`

export function migrateLures(db: DatabaseSync) {
  if (db.prepare('SELECT 1 FROM event_schema_migrations WHERE version=11').get()) return
  if (db.prepare('SELECT 1 FROM event_schema_migrations WHERE version=9').get()) {
    db.exec(`ALTER TABLE lures RENAME TO old_lures;
      ${createLures}
      INSERT INTO lures SELECT * FROM old_lures ORDER BY rowid;
      DROP TABLE old_lures;
      INSERT INTO event_schema_migrations VALUES(11);`)
    return
  }
  db.exec(`${createLures}
 CREATE TABLE personas(id TEXT PRIMARY KEY,config TEXT NOT NULL);
 ALTER TABLE events ADD COLUMN lure_id TEXT;
 ALTER TABLE events ADD COLUMN lure_name TEXT;
 CREATE INDEX events_lure_time ON events(lure_id,timestamp);
 ALTER TABLE conversations ADD COLUMN lure_id TEXT DEFAULT 'agent';
 ALTER TABLE conversations ADD COLUMN script_version INTEGER DEFAULT 1;
 ALTER TABLE conversations ADD COLUMN script_json TEXT;
 INSERT INTO event_schema_migrations VALUES(9),(11);`)
  const enabled = enabledLures(process.env.AGENTPOT_LURES)
  for (const id of lureIds) {
    const draft = template(id === 'agent' ? 'http' : id, true)
    if (enabled.includes(id)) insertLure(db, draft, id)
    db.prepare('UPDATE events SET lure_id=?,lure_name=? WHERE lure=?').run(id, draft.name, id)
    if (id === 'agent') db.prepare('UPDATE conversations SET script_json=?').run(JSON.stringify(draft.config))
  }
}
export function readLures(db: DatabaseSync): Lure[] {
  return db
    .prepare(
      `SELECT id,kind,name,description,path,enabled,persona_id AS personaId,config,created_at AS createdAt,updated_at AS updatedAt,version,off_since AS offSince FROM lures ORDER BY rowid`,
    )
    .all()
    .map((row) => ({ ...row, enabled: !!row.enabled, config: JSON.parse(String(row.config)) }) as Lure)
}
export function readPersonas(db: DatabaseSync): Persona[] {
  return [
    ...presets,
    ...db
      .prepare('SELECT config FROM personas ORDER BY rowid')
      .all()
      .map((row) => JSON.parse(String(row.config))),
  ]
}
export function createPersona(db: DatabaseSync, input: Persona) {
  const p = personaSchema.parse({ ...input, id: randomUUID() })
  if (unsafeText(JSON.stringify(p))) throw new Error(personaWarning)
  if (!readPersonas(db).some((a) => a.name === p.source)) throw new Error('Unknown source persona.')
  db.prepare('INSERT INTO personas VALUES(?,?)').run(p.id, JSON.stringify(p))
  return p
}
// Call inside BEGIN IMMEDIATE so validation and version checks see the same registry.
export function saveLure(db: DatabaseSync, input: Draft) {
  const d = configSchema.parse(input)
  const all = readLures(db)
  const old = all.find((l) => l.id === d.id)
  if (d.id && (!old || old.version !== d.version || old.kind !== d.kind))
    throw new Error('Configuration changed. Reload before saving.')
  if (!readPersonas(db).some((p) => p.id === d.personaId)) throw new Error('Unknown persona.')
  const error = Object.values(problems(d, all))[0]
  if (error) throw new Error(error)
  if (d.kind === 'http' || d.kind === 'mcp') {
    const { decoyId, canaryId } = d.config
    const decoys = readDecoys(db)
    if (
      decoyId &&
      !decoys.some((item) => item.id === decoyId && item.kind === (d.kind === 'http' ? 'artifact' : 'resource'))
    )
      throw new Error('Choose a compatible decoy.')
    if (canaryId && !decoys.some((item) => item.id === canaryId && item.kind === 'canary'))
      throw new Error('Choose a saved canary.')
  }
  const id = d.id || randomUUID()
  if (!old) insertLure(db, d, id)
  else {
    const now = new Date().toISOString()
    db.prepare(
      `UPDATE lures SET name=?,description=?,path=?,enabled=?,persona_id=?,config=?,updated_at=?,version=version+1,off_since=? WHERE id=?`,
    ).run(
      d.name,
      d.description,
      d.path,
      +d.enabled,
      d.personaId,
      JSON.stringify(d.config),
      now,
      d.enabled ? null : (old.offSince ?? now),
      id,
    )
  }
  return readLures(db).find((l) => l.id === id) as Lure
}
export function removeLure(db: DatabaseSync, id: string, version: number, name: string) {
  if (!db.prepare('DELETE FROM lures WHERE id=? AND version=? AND name=?').run(id, version, name).changes)
    throw new Error('Name or version changed. Reload and confirm again.')
  // Keep the pinned step labels available for retained transcripts.
  db.prepare('UPDATE conversations SET expires=0 WHERE lure_id=? AND expires IS NOT NULL').run(id)
}
