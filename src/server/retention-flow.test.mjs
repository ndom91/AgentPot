import { once } from 'node:events'
import { mkdtempSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { day, limitError, limitFields } from '../lib/retention.ts'
import { sensitiveKeys } from './capture.mjs'
import { compaction, requestCompaction } from './compaction.ts'
import { database } from './database.ts'
import { createDecoyServer } from './decoy.mjs'
import { runCompaction } from './decoy-maintenance.mjs'
import { cleanupEvents, countEvents, recordEvent } from './events.mjs'
import { retentionApi } from './retention-api.server'
import { preview, retentionReport } from './retention-report.ts'
import { reviewChange, reviewSelection } from './retention-store.ts'

vi.mock('./auth-guard.server', () => ({
  readAuthState: async () => ({ user: { name: 'Operator', username: 'alice' } }),
}))
vi.mock('./session', () => ({ assertSameOrigin: async () => {} }))
const limits = { days: 7, maxEvents: 10000, maxMiB: 512 }
let db
beforeAll(() => {
  process.env.AGENTPOT_DB = join(mkdtempSync(join(tmpdir(), 'retention-')), 'events.sqlite')
  db = database()
})
beforeEach(() => {
  db.exec(`DELETE FROM events; DELETE FROM purges; DELETE FROM compaction; DELETE FROM retention_checks;
    UPDATE retention SET days=7,maxEvents=10000,maxMiB=512,captureMode='content'`)
})
function api(path, body) {
  return retentionApi(
    new Request(`http://localhost/api/retention${path}`, {
      method: !body ? 'GET' : path ? 'POST' : 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  )
}
const message = {
  lure: 'agent',
  operation: 'message',
  source: 'test',
  lureName: 'Support',
  evidence: { visitor_message: 'AP-123' },
}
const ids = () =>
  db
    .prepare('SELECT id FROM events ORDER BY id')
    .all()
    .map((row) => row.id)
const add = (extra = {}) => recordEvent({ ...message, ...extra })
const history = () => retentionReport(db).purges

it.each(['days', 'maxEvents', 'maxMiB'])(
  'matches read-only preview IDs, raw export and actual deletions for %s',
  async (key) => {
    for (let i = 0; i < 92; i++)
      add({ evidence: { visitor_message: '界'.repeat(4096) }, requestId: `pair-${Math.floor(i / 2)}` })
    const original = ids()
    // An old event can have a newer ID, and a cutoff can split a request.
    db.prepare('UPDATE events SET timestamp=? WHERE id=?').run(
      new Date(Date.now() - 2 * day).toISOString(),
      original.at(-1),
    )
    const selection = { limits: { ...limits, [key]: key === 'maxEvents' ? 87 : 1 } }
    db.exec('PRAGMA query_only=ON')
    const p = await (await api('/preview', selection)).json()
    const previewIds = reviewSelection(db, { kind: 'limits', ...selection }).selection.ids
    const response = await api('/export', { selection, token: p.token })
    expect(response.headers.get('Content-Disposition')).toMatch(
      /^attachment; filename="agentpot-events-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.\d{3}Z\.json"$/,
    )
    const exported = await response.json()
    db.exec('PRAGMA query_only=OFF')
    expect(previewIds[0]).toBe(original.at(-1))
    expect(p.deletes).toBe(previewIds.length)
    expect(exported.flatMap((group) => group.events.map((e) => e.id)).sort((a, b) => a - b)).toEqual(
      [...previewIds].sort((a, b) => a - b),
    )
    expect(ids()).toEqual(original)
    expect(history()).toHaveLength(0)
    const result = await api('', { ...selection, captureMode: 'content', token: p.token })
    expect(result.status).toBe(200)
    const kept = new Set(ids())
    expect(original.filter((id) => !kept.has(id))).toEqual([...previewIds].sort((a, b) => a - b))
    expect(history()).toMatchObject([{ actor: 'alice', removed: p.deletes, trigger: 'limit change' }])
  },
)

it('counts whole and partial sessions, inputs, lure groups and linked evaluations before UTC midnight', async () => {
  add({ correlation: 'a' })
  add({ correlation: 'b' })
  add({
    lure: 'mcp',
    lureName: 'Tools',
    operation: 'http_request',
    requestMeta: { session: 'shared' },
    evidence: undefined,
  })
  db.exec(`UPDATE events SET timestamp='2000-12-31T23:59:59.999Z';
    INSERT INTO evaluations(timestamp,report) VALUES ('2001-01-02T00:00:00.000Z','{}');
    INSERT INTO evaluation_links SELECT max(id),(SELECT min(id) FROM events) FROM evaluations;
    INSERT INTO events(timestamp,lure,lure_id,operation,source,detail,correlation)
      VALUES ('2001-01-01T00:00:00.000Z','agent','agent','message','test','','b')`)
  const selection = { before: '2001-01-01' }
  const p = await (await api('/preview', selection)).json()
  expect(p).toMatchObject({
    deletes: 3,
    visitorInputs: 2,
    runs: 1,
    byLure: [
      { name: 'Support', count: 2 },
      { name: 'Tools', count: 1 },
    ],
    sessions: { removed: [{ id: 'a' }, { id: 'shared' }], partial: [{ id: 'b', total: 2, kept: 1 }] },
  })
  expect((await api('/delete', { ...selection, confirm: true, token: p.token })).status).toBe(200)
  expect(history()).toMatchObject([{ actor: 'alice', removed: 3, removedRuns: 1 }])
  const all = { everything: true }
  const token = (await (await api('/preview', all)).json()).token
  expect((await api('/delete', { ...all, confirm: 'Delete everything', token })).status).toBe(400)
  expect((await api('/delete', { ...all, confirm: 'delete everything', token })).status).toBe(200)
  expect(history()).toMatchObject([{ reason: 'delete everything', removed: 1 }, { removed: 3 }])
  expect(countEvents()).toBe(0)
})

it('rejects stale approvals even if the number to delete has not changed', async () => {
  add()
  add()
  add()
  const selection = { limits: { ...limits, maxEvents: 2 } }
  const { token } = await (await api('/preview', selection)).json()
  db.exec("UPDATE events SET timestamp='2000-01-01' WHERE id=(SELECT max(id) FROM events)")
  expect((await api('', { ...selection, captureMode: 'content', token })).status).toBe(409)
  expect(countEvents()).toBe(3)
  expect(history()).toHaveLength(0)
})

it('validates the same numeric bounds and messages in the editor and API', async () => {
  for (const field of limitFields)
    for (const n of [field.min - 1, field.max + 1, 1.5]) {
      const result = await api('', { limits: { ...limits, [field.key]: n }, captureMode: 'metadata' })
      expect(result.status).toBe(400)
      expect((await result.json()).error).toBe(limitError(field, n))
    }
})

it('uses the advertised fields and redaction rules for both capture modes and strips derived content', async () => {
  const report = await (await api('')).json()
  expect(report.redactedFields).toEqual(sensitiveKeys)
  const input = {
    source: '::1',
    lure: 'agent',
    lureName: 'Support',
    requestId: 'id',
    operation: 'message',
    correlation: 'x',
    detail: 'question 1',
    httpMethod: 'POST',
    httpPath: '/known',
    httpStatus: 200,
    httpOutcome: 'finished',
    durationMs: 2,
    requestBytes: 1,
    responseBytes: 2,
    requestMeta: { headers: { Accept: '界' } },
    evidence: {
      visitor_message: 'printer AP-123',
      nested: Object.fromEntries(report.redactedFields.map((key) => [key.toUpperCase(), 'private'])),
    },
  }
  for (const mode of ['content', 'metadata']) {
    const selection = { kind: 'limits', limits, captureMode: mode, stripContent: mode === 'metadata' }
    const impact = preview(db, selection)
    reviewChange(db, selection, impact.token, 'alice')
    const id = add(input)
    const row = db.prepare('SELECT * FROM events WHERE id=?').get(id)
    expect(
      Object.keys(row)
        .filter((k) => k !== 'id' && row[k] !== null)
        .sort(),
    ).toEqual(
      report.storedFields
        .filter((group) => group[mode])
        .flatMap((group) => group.columns)
        .sort(),
    )
    if (mode === 'content') {
      expect(new Set(Object.values(JSON.parse(row.evidence).nested))).toEqual(new Set([report.redaction]))
      add()
      expect(db.prepare("SELECT count(*) AS n FROM conversation_turns WHERE mentions<>'[]'").get().n).toBe(1)
    } else {
      expect(impact.stripped).toBe(2)
      expect(db.prepare('SELECT count(evidence) AS n FROM events').get().n).toBe(0)
      expect(db.prepare("SELECT count(*) AS n FROM conversation_turns WHERE mentions<>'[]'").get().n).toBe(0)
      expect(retentionReport(db).usage.evidenceBytes).toBe(Buffer.byteLength(JSON.stringify(input.requestMeta)) * 2)
      expect(history()).toMatchObject([{ removed: 0, stripped: 2, actor: 'alice' }])
    }
  }
})

it('rolls deletion back on audit failure, keeps the triggering event and recovers at the next check', () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    add()
    add()
    db.exec(`UPDATE retention SET maxEvents=2;
      CREATE TEMP TRIGGER fail BEFORE INSERT ON purges BEGIN SELECT raise(ABORT,'audit failure'); END;`)
    add()
    expect(countEvents()).toBe(3)
    expect(history()).toHaveLength(0)
    expect(retentionReport(db).lastCleanup).toMatchObject({ removed: 0, errorId: expect.stringMatching(/^err_/) })
    db.exec('DROP TRIGGER fail')
    cleanupEvents('hourly')
    expect(history()).toMatchObject([{ removed: 1, trigger: 'hourly' }])
    expect(retentionReport(db).lastCleanup.error).toBeNull()
    expect(countEvents()).toBe(2)
  } finally {
    log.mockRestore()
  }
})

it('records a busy database, then retries without a delayed check replacing the success', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  const writer = new DatabaseSync(db.location())
  try {
    db.exec('PRAGMA busy_timeout=1')
    writer.exec('BEGIN IMMEDIATE')
    const failure = cleanupEvents('hourly')
    expect(failure.check.error).toBe('SQLITE_BUSY')
    expect(retentionReport(db).lastCleanup.errorId).toBe(failure.check.errorId)
    writer.exec('ROLLBACK')
    add()
    await vi.waitFor(() => expect(db.prepare('SELECT count(*) AS n FROM retention_checks').get().n).toBe(2))
    expect(retentionReport(db).lastCleanup.error).toBeNull()
  } finally {
    writer.close()
    log.mockRestore()
    db.exec('PRAGMA busy_timeout=5000')
  }
})

it('answers HTTP follow-ups while queued, drains in order and reports overflow exactly', async () => {
  const server = createDecoyServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const send = async (conversation_id) => {
      const response = await fetch(`http://127.0.0.1:${server.address().port}/api/agents/support`, {
        method: 'POST',
        body: JSON.stringify({ message: 'hello', conversation_id }),
      })
      expect(response.status).toBe(200)
      return response.json()
    }
    requestCompaction(db)
    const gate = Promise.withResolvers()
    const running = runCompaction(() => gate.promise)
    expect(requestCompaction(db)).toBeNull()
    const first = await send()
    const second = await send(first.conversation_id)
    expect(second.step).not.toEqual(first.step)
    for (let i = 0; i < 999; i++) add({ detail: String(i) })
    expect(countEvents()).toBe(0)
    gate.resolve()
    await running
    expect(compaction(db)).toMatchObject({ state: 'finished', dropped: 3 })
    expect(countEvents()).toBe(1000)
    expect(
      db
        .prepare("SELECT detail FROM events WHERE source='test' ORDER BY id")
        .all()
        .map((r) => r.detail),
    ).toEqual(Array.from({ length: 996 }, (_, i) => String(i)))
    expect((await send(first.conversation_id)).step).not.toEqual(second.step)
    expect(countEvents()).toBe(1002)
  } finally {
    server.close()
  }
})

it('runs the actual checkpoint and VACUUM off-thread with measured sizes', async () => {
  add()
  const path = db.location()
  const disk = () => ({ databaseBytes: statSync(path).size, walBytes: statSync(`${path}-wal`).size })
  const before = disk()
  expect(retentionReport(db).disk).toEqual(before)
  requestCompaction(db)
  const running = runCompaction()
  add()
  expect(countEvents()).toBe(1)
  await running
  expect(countEvents()).toBe(2)
  expect(retentionReport(db).disk).toEqual(disk())
  expect(compaction(db)).toMatchObject({ state: 'finished', dropped: 0, before, after: { walBytes: 0 } })
})
