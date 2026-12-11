export const MAX_FAILURES_PER_USERNAME = 5
export const MAX_FAILURES_PER_ADDRESS = 10
export const FAILURE_WINDOW_MS = 15 * 60 * 1000
export const PAUSE_MS = 5 * 60 * 1000

type Entry = { failures: number; firstAt: number; pausedUntil: number }

export type LimitStatus = { paused: true; retryAfterMs: number } | { paused: false; remaining: number }

// In-memory, per process. Restarting the operator server clears it, which is acceptable for a loopback-only console.
export class SignInLimiter {
  private entries = new Map<string, Entry>()

  private keys(username: string, address: string) {
    return [
      { key: `u:${username.trim().toLowerCase()}`, max: MAX_FAILURES_PER_USERNAME },
      { key: `a:${address}`, max: MAX_FAILURES_PER_ADDRESS },
    ]
  }

  private entry(key: string, now: number): Entry | undefined {
    const entry = this.entries.get(key)
    if (entry && entry.pausedUntil <= now && now - entry.firstAt > FAILURE_WINDOW_MS) {
      this.entries.delete(key)
      return undefined
    }
    return entry
  }

  check(username: string, address: string, now = Date.now()): LimitStatus {
    let remaining = Number.POSITIVE_INFINITY
    let retryAfterMs = 0
    for (const { key, max } of this.keys(username, address)) {
      const entry = this.entry(key, now)
      if (entry && entry.pausedUntil > now) retryAfterMs = Math.max(retryAfterMs, entry.pausedUntil - now)
      else remaining = Math.min(remaining, max - (entry && entry.pausedUntil === 0 ? entry.failures : 0))
    }
    return retryAfterMs > 0 ? { paused: true, retryAfterMs } : { paused: false, remaining }
  }

  fail(username: string, address: string, now = Date.now()): LimitStatus {
    for (const { key, max } of this.keys(username, address)) {
      let entry = this.entry(key, now)
      if (entry?.pausedUntil !== 0) {
        entry = { failures: 0, firstAt: now, pausedUntil: 0 }
        this.entries.set(key, entry)
      }
      entry.failures += 1
      if (entry.failures >= max) entry.pausedUntil = now + PAUSE_MS
    }
    return this.check(username, address, now)
  }

  succeed(username: string) {
    this.entries.delete(`u:${username.trim().toLowerCase()}`)
  }
}
