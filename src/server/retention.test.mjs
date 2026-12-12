import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { beforeAll, expect, it } from 'vitest'
import { changeRetention, countEvents, getRetentionPolicy, getStorage, listEvents, recordEvent } from './events.mjs'

beforeAll(() => {
  process.env.AGENTPOT_DB = join(mkdtempSync(join(tmpdir(), 'agentpot-policy-')), 'events.sqlite')
})

const add = () =>
  recordEvent({ lure: 'agent', operation: 'message', source: 'test', evidence: { message: '界'.repeat(4096) } })

it('rolls previews back and atomically enforces evidence bytes across policy changes and new inserts', () => {
  for (let i = 0; i < 90; i++) add()
  const bytes = Buffer.byteLength(listEvents()[0].evidence)
  expect(getStorage().evidenceBytes).toBe(bytes * 90)
  const change = { kind: 'limits', limits: { days: 1, maxEvents: 100, maxMiB: 1 } }
  const review = changeRetention(change)
  expect(review.removed).toBe(90 - Math.floor(1048576 / bytes))
  expect(countEvents()).toBe(90)
  expect(getStorage().history).toHaveLength(0)
  expect(getRetentionPolicy().days).toBe(7)
  changeRetention(change, review)
  expect(getRetentionPolicy().days).toBe(1)
  expect(() => changeRetention(change, review)).toThrow('Events changed')
  add()
  expect(getStorage().evidenceBytes).toBe(countEvents() * bytes)
  expect(getStorage().history[0]).toMatchObject({ reason: 'Automatic', removed: 1 })
})

it('deletes only records strictly before the UTC cutoff and requires a fresh confirmation', () => {
  add()
  const db = new DatabaseSync(process.env.AGENTPOT_DB)
  db.exec(`UPDATE events SET timestamp='2001-01-01T00:00:00.000Z';
    UPDATE events SET timestamp='2000-12-31T23:59:59.999Z' WHERE id=(SELECT min(id) FROM events)`)
  db.close()
  const change = { kind: 'before', date: '2001-01-01' }
  const review = changeRetention(change)
  expect(review.removed).toBe(1)
  changeRetention(change, review)
  expect(listEvents().every((row) => row.timestamp === '2001-01-01T00:00:00.000Z')).toBe(true)
  expect(() => changeRetention(change, review)).toThrow('Events changed')
  expect(getStorage().history[0].removed).toBe(1)
})
