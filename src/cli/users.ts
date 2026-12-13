import { existsSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { hashPassword, PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '../server/password.ts'

export class UserError extends Error {}

function readUsers(database: DatabaseSync) {
  if (!database.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'user'").get()) return []
  return database.prepare('SELECT id, username FROM "user" ORDER BY username').all() as {
    id: string
    username: string | null
  }[]
}

export function listUsers(databasePath: string) {
  if (!existsSync(databasePath)) throw new UserError(`No account database at ${databasePath}.`)
  const database = new DatabaseSync(databasePath, { readOnly: true })
  try {
    return readUsers(database).map((user) => user.username ?? user.id)
  } finally {
    database.close()
  }
}

/** Sets a new password for the operator account and signs out every session. Returns the username. */
export async function resetPassword(options: { databasePath: string; password: string; username?: string }) {
  const { databasePath, password, username } = options
  if (password.length < PASSWORD_MIN_LENGTH) {
    throw new UserError(`The password must be at least ${PASSWORD_MIN_LENGTH} characters.`)
  }
  if (password.length > PASSWORD_MAX_LENGTH) {
    throw new UserError(`The password must be at most ${PASSWORD_MAX_LENGTH} characters.`)
  }
  if (!existsSync(databasePath))
    throw new UserError(`No account database at ${databasePath}. Run pnpm user:create first.`)

  const database = new DatabaseSync(databasePath)
  try {
    database.exec('PRAGMA busy_timeout = 5000;')
    const users = readUsers(database)
    if (users.length === 0) throw new UserError('There is no operator account yet. Run pnpm user:create first.')

    let user = users[0]
    if (username !== undefined) {
      const match = users.find((candidate) => candidate.username === username.toLowerCase())
      if (!match) throw new UserError(`No account named "${username}".`)
      user = match
    } else if (users.length > 1) {
      const names = users.map((candidate) => candidate.username).join(', ')
      throw new UserError(`This database has several accounts (${names}). Pass --username <name>.`)
    }

    const hash = await hashPassword(password)
    const now = new Date().toISOString()
    database.exec('BEGIN IMMEDIATE')
    try {
      const updated = database
        .prepare('UPDATE account SET password = ?, updatedAt = ? WHERE userId = ? AND providerId = ?')
        .run(hash, now, user.id, 'credential')
      if (updated.changes === 0) {
        database
          .prepare(
            'INSERT INTO account (id, accountId, providerId, userId, password, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?)',
          )
          .run(crypto.randomUUID(), user.id, 'credential', user.id, hash, now, now)
      }
      database.prepare('DELETE FROM session WHERE userId = ?').run(user.id)
      database.exec('COMMIT')
    } catch (error) {
      database.exec('ROLLBACK')
      throw error
    }
    return user.username ?? user.id
  } finally {
    database.close()
  }
}
