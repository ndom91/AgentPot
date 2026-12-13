import { closeSync, constants, fchmodSync, fstatSync, mkdirSync, openSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

export function authDatabasePath() {
  return resolve(process.env.AGENTPOT_AUTH_DB || './data/auth.sqlite')
}

export function preparePrivateDatabase(path: string) {
  if (path === ':memory:') return
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  for (const suffix of ['', '-wal', '-shm', '-journal']) {
    const file = path + suffix
    let fd: number
    try {
      fd = openSync(file, constants.O_RDWR | constants.O_NOFOLLOW | (suffix ? 0 : constants.O_CREAT), 0o600)
    } catch (error) {
      if (suffix && (error as NodeJS.ErrnoException).code === 'ENOENT') continue
      throw error
    }
    try {
      const stat = fstatSync(fd)
      if (!stat.isFile() || stat.nlink !== 1) throw new Error(`Expected a private SQLite file: ${file}`)
      if ((stat.mode & 0o777) !== 0o600) fchmodSync(fd, 0o600)
    } finally {
      closeSync(fd)
    }
  }
}
