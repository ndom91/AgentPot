import { chmodSync, mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { preparePrivateDatabase } from './private-db'

it('restricts legacy databases and sidecars without following links', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agentpot-permissions-'))
  try {
    const path = join(dir, 'events.sqlite')
    const files = [path, `${path}-wal`, `${path}-shm`]
    for (const file of files) {
      writeFileSync(file, 'fixture')
      chmodSync(file, 0o644)
    }
    preparePrivateDatabase(path)
    for (const file of files) expect(statSync(file).mode & 0o777).toBe(0o600)
    symlinkSync(path, `${path}-journal`)
    expect(() => preparePrivateDatabase(path)).toThrow()
  } finally {
    rmSync(dir, { recursive: true })
  }
})
