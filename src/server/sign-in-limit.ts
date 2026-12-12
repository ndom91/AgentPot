import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'

const minute = 60_000
export const PAUSE_MS = 5 * minute
export const IP_BAN_MS = 60 * minute
const failureWindow = 15 * minute
const maxAttempts = 10
const maxPending = 4

type Counter = { hits: number; expires: number }
type Status = { paused: true; retryAfterMs: number } | { paused: false; remaining: number }

function key(scope: string, value: string) {
  return createHash('sha256').update(`${scope}:${value}`).digest('hex')
}

function usernameKey(username: string) {
  return key('username', username.trim().toLowerCase())
}

export class SignInLimiter {
  private readonly db: DatabaseSync
  private readonly pending = new Set<string>()

  constructor(db: DatabaseSync) {
    this.db = db
    db.exec(`CREATE TABLE IF NOT EXISTS operator_limits (
      bucket TEXT PRIMARY KEY, hits INTEGER NOT NULL, expires INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS operator_limits_expiry ON operator_limits(expires)`)
  }

  private failures(username: string, address: string, now: number, record: boolean): Status {
    const buckets = [
      { id: usernameKey(username), max: 5, duration: PAUSE_MS },
      { id: key('ip', address), max: 10, duration: IP_BAN_MS },
    ]
    let remaining = Infinity
    let retryAfterMs = 0
    for (const { id, max, duration } of buckets) {
      const current = this.db
        .prepare('SELECT hits, expires FROM operator_limits WHERE bucket=? AND expires>?')
        .get(id, now) as Counter | undefined
      let hits = current?.hits ?? 0
      let expires = current?.expires ?? now + failureWindow
      if (record && hits < max) {
        hits++
        if (hits === max) expires = now + duration
        this.db.prepare('INSERT OR REPLACE INTO operator_limits VALUES (?,?,?)').run(id, hits, expires)
      }
      if (hits >= max) retryAfterMs = Math.max(retryAfterMs, expires - now)
      remaining = Math.min(remaining, max - hits)
    }
    return retryAfterMs ? { paused: true, retryAfterMs } : { paused: false, remaining }
  }

  begin(username: string, address: string, now = Date.now()): Status {
    this.db.prepare('DELETE FROM operator_limits WHERE expires <= ?').run(now)
    const status = this.failures(username, address, now, false)
    if (status.paused) return status
    const ip = key('attempt', address)
    const user = usernameKey(username)
    // Reserve both keys before any asynchronous password work in this process.
    if (this.pending.size >= maxPending * 2 || this.pending.has(user) || this.pending.has(ip))
      return { paused: true, retryAfterMs: 1000 }
    const attempts = this.db
      .prepare(`INSERT INTO operator_limits VALUES (?,1,?)
      ON CONFLICT(bucket) DO UPDATE SET hits=min(hits+1,?)
      RETURNING hits, expires`)
      .get(ip, now + minute, maxAttempts + 1) as Counter
    if (attempts.hits > maxAttempts) return { paused: true, retryAfterMs: attempts.expires - now }
    this.pending.add(user)
    this.pending.add(ip)
    return status
  }

  finish(username: string, address: string) {
    this.pending.delete(usernameKey(username))
    this.pending.delete(key('attempt', address))
  }

  fail(username: string, address: string, now = Date.now()) {
    return this.failures(username, address, now, true)
  }

  succeed(username: string) {
    this.db.prepare('DELETE FROM operator_limits WHERE bucket=?').run(usernameKey(username))
  }
}
