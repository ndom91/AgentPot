import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import { IP_BAN_MS, PAUSE_MS, SignInLimiter } from './sign-in-limit'

it('preserves bans across database reopen, without extending them on blocked attempts', () => {
  const dir = mkdtempSync(join(tmpdir(), 'operator-limit-'))
  const path = join(dir, 'auth.sqlite')
  const address = '192.0.2.1'
  let db = new DatabaseSync(path)
  try {
    const limiter = new SignInLimiter(db)
    for (let n = 0; n < 10; n++) {
      const user = n < 5 ? 'operator' : `unknown${n}`
      expect(limiter.begin(user, address, 0).paused).toBe(false)
      limiter.fail(user, address, 0)
      limiter.finish(user, address)
    }
    db.close()
    db = new DatabaseSync(path)
    const restarted = new SignInLimiter(db)
    expect(restarted.begin('OPERATOR', '192.0.2.2', 1000)).toEqual({ paused: true, retryAfterMs: PAUSE_MS - 1000 })
    expect(restarted.begin('other', address, PAUSE_MS)).toEqual({ paused: true, retryAfterMs: IP_BAN_MS - PAUSE_MS })
    expect(restarted.begin('operator', address, IP_BAN_MS).paused).toBe(false)
  } finally {
    db.close()
    rmSync(dir, { recursive: true })
  }
})

it('bounds concurrent password work and limits attempts independently of failed credentials', () => {
  using db = new DatabaseSync(':memory:')
  const limiter = new SignInLimiter(db)
  const address = '192.0.2.1'
  for (let n = 0; n < 10; n++) {
    expect(limiter.begin('operator', address, 0).paused).toBe(false)
    expect(limiter.begin('another', address, 0).paused).toBe(true)
    expect(limiter.begin('OPERATOR', '192.0.2.2', 0).paused).toBe(true)
    limiter.succeed('operator')
    limiter.finish('operator', address)
  }
  expect(limiter.begin('another', address, 1000)).toEqual({ paused: true, retryAfterMs: 59000 })
  expect(limiter.begin('operator', address, 60000).paused).toBe(false)
})
